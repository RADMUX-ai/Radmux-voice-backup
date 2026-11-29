/**
 * RADMUX AI — P0-02 True End-to-End Voice Session Idempotency Test Suite
 *
 * Covers all 12 required scenarios at BOTH repository (SupabaseV1DomainRepository
 * & InMemoryV1DomainRepository) AND HTTP API (/api/v1/voice/sessions &
 * /api/v1/portal/voice/sessions) levels:
 *   1. Deterministic server-calculated 10-field request hash (never trusts client hash)
 *   2. Identical replay returns EXACT same voice_session
 *   3. Concurrent identical requests return EXACT same voice_session
 *   4. Same key + different payload -> HTTP 409 IDEMPOTENCY_CONFLICT (all fields)
 *   5. Lost response + retry -> recovers original session cleanly
 *   6. Existing session recovery with verified resource_id binding
 *   7. Expired reservation replay -> HTTP 409 RESERVATION_EXPIRED
 *   8. Released reservation replay -> HTTP 409 RESERVATION_INACTIVE
 *   9. Cross-tenant key isolation (Tenant A & Tenant B share key independently)
 *  10. Zero duplicate quota reservation
 *  11. Zero duplicate voice_sessions row
 *  12. Zero duplicate welcome transcript (and zero duplicate portal conversation)
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePortalVoiceSessionStartRequestHash,
  computeVoiceSessionStartRequestHash,
  computeVoiceTurnRequestHash,
  InMemoryV1DomainRepository,
  ROLE_PERMISSION_MATRIX,
  SupabaseV1DomainRepository,
} from './domain-repository';
import { evaluateV1ApiRequest } from './api-router';
import type { V1CallerContext } from './types';

const TENANT_A = '00000000-0000-4000-8000-000000000001';
const TENANT_B = '00000000-0000-4000-8000-000000000002';

function makeCaller(tenantId: string, uid = 'fb-voice-idem-owner'): V1CallerContext {
  return {
    tenantId,
    appUserId: '00000000-0000-4000-8000-000000000201',
    firebaseUid: uid,
    firebaseIdToken: 'firebase.user.jwt',
    email: 'owner@arasbdiesel.com',
    displayName: 'مدیر عملیات',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
  };
}

/**
 * Stateful PostgreSQL RPC simulator mirroring public.radmux_start_voice_session_idempotent
 * semantics (tenant-scoped unique binding, request_hash check, status checks, atomic insert).
 */
function createStatefulVoiceIdempotencySupabaseHarness() {
  const voiceSessions = new Map<string, any>();
  const reservations = new Map<
    string,
    {
      reservation_id: string;
      tenant_id: string;
      idempotency_key: string;
      request_hash: string;
      resource_id: string;
      reserved_amount: number;
      status: 'reserved' | 'settled' | 'released' | 'expired';
    }
  >();
  let rpcCallCount = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};

    if (url.includes('/rest/v1/rpc/radmux_start_voice_session_idempotent')) {
      rpcCallCount += 1;
      const tenantId = String(body.p_tenant_id);
      const idemKey = String(body.p_idempotency_key);
      const reqHash = String(body.p_request_hash ?? '');
      const bindingKey = `${tenantId}:voice_minutes:${idemKey}`;

      const existing = reservations.get(bindingKey);
      if (existing) {
        if (existing.request_hash !== reqHash) {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'IDEMPOTENCY_CONFLICT:payload_or_amount_mismatch' }),
            { status: 400 },
          );
        }
        if (existing.status === 'expired') {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'RESERVATION_EXPIRED:idempotency_key_expired' }),
            { status: 400 },
          );
        }
        if (existing.status === 'released') {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'RESERVATION_INACTIVE:idempotency_key_released' }),
            { status: 400 },
          );
        }
        const session = voiceSessions.get(existing.resource_id);
        if (!session) {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'RESERVATION_INACTIVE:bound_voice_session_missing' }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify([
            {
              result_json: {
                idempotent_replay: true,
                session,
                reservation: { ...existing, idempotent_replay: true },
              },
            },
          ]),
          { status: 200 },
        );
      }

      const sessionId = String(body.p_session_id);
      const nowIso = '2026-11-19T14:00:00.000Z';
      const sessionRow = {
        id: sessionId,
        tenant_id: tenantId,
        conversation_id: body.p_conversation_id ?? null,
        customer_id: body.p_customer_id ?? null,
        portal_account_id: body.p_portal_account_id ?? null,
        firebase_uid: body.p_firebase_uid ?? null,
        customer_name: body.p_customer_name,
        customer_phone: body.p_customer_phone,
        direction: body.p_direction,
        status: 'active',
        model_used: 'gemini-3.8-live',
        connection_mode: body.p_connection_mode,
        implementation_status: 'PARTIAL',
        turn_count: 0,
        duration_seconds: 0,
        transcript: body.p_initial_transcript,
        detected_entities: [],
        grounded_citations: [],
        started_at: nowIso,
        ended_at: null,
      };
      voiceSessions.set(sessionId, sessionRow);
      const reservationRow = {
        reservation_id: `res-${reservations.size + 1}`,
        tenant_id: tenantId,
        idempotency_key: idemKey,
        request_hash: reqHash,
        resource_id: sessionId,
        reserved_amount: 1,
        status: 'reserved' as const,
      };
      reservations.set(bindingKey, reservationRow);

      return new Response(
        JSON.stringify([
          {
            result_json: {
              idempotent_replay: false,
              session: sessionRow,
              reservation: { ...reservationRow, idempotent_replay: false },
            },
          },
        ]),
        { status: 200 },
      );
    }

    return new Response('[]', { status: 200 });
  };

  return {
    fetchImpl,
    voiceSessions,
    reservations,
    getRpcCallCount: () => rpcCallCount,
    setReservationStatus: (tenantId: string, idemKey: string, status: 'expired' | 'released') => {
      const row = reservations.get(`${tenantId}:voice_minutes:${idemKey}`);
      if (row) row.status = status;
    },
  };
}

test('P0-02.1 Deterministic 10-field server-side request hash covers every semantic field with canonical normalization', () => {
  const base = {
    tenantId: TENANT_A,
    customerId: 'cust-1',
    portalAccountId: 'pa-1',
    conversationId: 'conv-1',
    customerName: 'علی رضایی',
    customerPhone: '09121112233',
    firebaseUid: 'fb-uid-1',
    direction: 'web_rtc' as const,
    connectionMode: 'partial_text_relay' as const,
  };

  const h1 = computeVoiceSessionStartRequestHash(base);
  const h2 = computeVoiceSessionStartRequestHash({
    ...base,
    customerName: '  علی رضایی  ',
    customerPhone: ' 09121112233 ',
  });
  assert.equal(h1.length, 64);
  assert.equal(h1, h2, 'Canonicalized equivalent inputs must yield identical SHA-256 hash');

  // Changing ANY single semantic field MUST change the hash
  const mutations: Array<[string, Partial<typeof base>]> = [
    ['tenantId', { tenantId: TENANT_B }],
    ['customerId', { customerId: 'cust-2' }],
    ['portalAccountId', { portalAccountId: 'pa-2' }],
    ['conversationId', { conversationId: 'conv-2' }],
    ['customerName', { customerName: 'مشتری دیگر' }],
    ['customerPhone', { customerPhone: '09129998877' }],
    ['firebaseUid', { firebaseUid: 'fb-uid-2' }],
    ['direction', { direction: 'inbound' as any }],
    ['connectionMode', { connectionMode: 'live_webrtc' as any }],
  ];

  for (const [field, patch] of mutations) {
    const mutatedHash = computeVoiceSessionStartRequestHash({ ...base, ...patch });
    assert.notEqual(mutatedHash, h1, `Changing ${field} must produce a distinct SHA-256 fingerprint`);
  }
});

test('P0-02.2 SupabaseV1DomainRepository: identical replay, concurrent calls, lost response recovery, conflict 409, expired 409, released 409, and cross-tenant isolation', async () => {
  const harness = createStatefulVoiceIdempotencySupabaseHarness();
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl: harness.fetchImpl,
  });

  const callerA = makeCaller(TENANT_A);
  const callerB = makeCaller(TENANT_B, 'fb-owner-b');

  const payload = {
    customerName: 'مهندس کریمی',
    customerPhone: '09123334455',
    customerId: '00000000-0000-4000-8000-000000001001',
    conversationId: '00000000-0000-4000-8000-000000002001',
    direction: 'web_rtc' as const,
    connectionMode: 'partial_text_relay' as const,
    idempotencyKey: 'voice-idem-shared-key-001',
  };

  // 1. Initial start + identical sequential replay -> exact same session, 1 DB row, 1 reservation, 1 welcome transcript
  const first = await repo.startVoiceSession(callerA, payload);
  const replay = await repo.startVoiceSession(callerA, payload);
  assert.equal(replay.id, first.id, 'Replay must return the EXACT same voice_session.id');
  assert.equal(replay.startedAt, first.startedAt);
  assert.equal(replay.transcript.length, 1, 'Welcome transcript must not be duplicated on replay');
  assert.equal(harness.voiceSessions.size, 1, 'Exactly one voice_sessions row must exist');
  assert.equal(harness.reservations.size, 1, 'Exactly one quota reservation must exist');
  assert.equal(
    harness.reservations.get(`${TENANT_A}:voice_minutes:voice-idem-shared-key-001`)?.resource_id,
    first.id,
    'Quota reservation resource_id must bind strictly to the created voice_session.id',
  );

  // 2. Concurrent identical requests + lost-response retry -> all return exact same session
  const [c1, c2, c3] = await Promise.all([
    repo.startVoiceSession(callerA, payload),
    repo.startVoiceSession(callerA, payload),
    repo.startVoiceSession(callerA, payload),
  ]);
  assert.equal(c1.id, first.id);
  assert.equal(c2.id, first.id);
  assert.equal(c3.id, first.id);
  assert.equal(harness.voiceSessions.size, 1);
  assert.equal(harness.reservations.size, 1);

  // 3. Same key + different payload -> 409 IDEMPOTENCY_CONFLICT (no new session or reservation)
  await assert.rejects(
    () => repo.startVoiceSession(callerA, { ...payload, customerPhone: '09120009999' }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'IDEMPOTENCY_CONFLICT',
  );
  await assert.rejects(
    () => repo.startVoiceSession(callerA, { ...payload, connectionMode: 'live_webrtc' }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(harness.voiceSessions.size, 1);
  assert.equal(harness.reservations.size, 1);

  // 4. Cross-tenant key isolation: Tenant B uses the EXACT same Idempotency-Key -> gets its own session
  const tenantBSession = await repo.startVoiceSession(callerB, payload);
  assert.notEqual(tenantBSession.id, first.id, 'Cross-tenant idempotency keys must be strictly isolated');
  assert.equal(tenantBSession.tenantId, TENANT_B);
  assert.equal(harness.voiceSessions.size, 2);
  assert.equal(harness.reservations.size, 2);

  // 5. Expired reservation replay -> fail closed 409 RESERVATION_EXPIRED
  harness.setReservationStatus(TENANT_A, 'voice-idem-shared-key-001', 'expired');
  await assert.rejects(
    () => repo.startVoiceSession(callerA, payload),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'RESERVATION_EXPIRED',
  );

  // 6. Released reservation replay -> fail closed 409 RESERVATION_INACTIVE
  harness.setReservationStatus(TENANT_B, 'voice-idem-shared-key-001', 'released');
  await assert.rejects(
    () => repo.startVoiceSession(callerB, payload),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'RESERVATION_INACTIVE',
  );
});

test('P0-02.3 HTTP API level (/api/v1/voice/sessions & /api/v1/portal/voice/sessions): true idempotency, concurrent coalescing, 409 conflict/expired/released, cross-tenant isolation, and zero orphaned portal conversations', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const SANDBOX_ENV = {
    NODE_ENV: 'test',
    RADMUX_ENABLE_V1_SANDBOX: 'true',
  };

  const tenantAHeaders = {
    authorization: `Bearer test_token_${TENANT_A}__tenant_owner__owner-a`,
  };
  const tenantBHeaders = {
    authorization: `Bearer test_token_${TENANT_B}__tenant_owner__owner-b`,
  };

  // 1. Concurrent identical API calls with same Idempotency-Key -> exact same session ID
  const reqBody = {
    customerName: 'شرکت حمل‌ونقل پارس',
    customerPhone: '09125556677',
    direction: 'web_rtc',
    connectionMode: 'live_webrtc',
  };

  const [r1, r2, r3] = await Promise.all([
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/voice/sessions',
        headers: { ...tenantAHeaders, 'idempotency-key': 'http-voice-key-100' },
        body: reqBody,
      },
      { repo, env: SANDBOX_ENV },
    ),
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/voice/sessions',
        headers: { ...tenantAHeaders, 'idempotency-key': 'http-voice-key-100' },
        body: reqBody,
      },
      { repo, env: SANDBOX_ENV },
    ),
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/voice/sessions',
        headers: { ...tenantAHeaders, 'idempotency-key': 'http-voice-key-100' },
        body: reqBody,
      },
      { repo, env: SANDBOX_ENV },
    ),
  ]);

  assert.equal(r1.statusCode, 201);
  assert.equal(r2.statusCode, 201);
  assert.equal(r3.statusCode, 201);
  const s1 = (r1.body as any).session;
  assert.equal((r2.body as any).session.id, s1.id);
  assert.equal((r3.body as any).session.id, s1.id);
  assert.equal(s1.transcript.length, 1, 'Zero duplicate welcome transcript entries');
  assert.equal(repo.countVoiceQuotaReservationsForTest(TENANT_A), 1, 'Zero duplicate quota reservations');

  // Verify GET /api/v1/voice/sessions lists only 1 session for Tenant A
  const listA = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/voice/sessions', headers: tenantAHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (listA.body as any).sessions.filter((s: any) => s.id === s1.id).length,
    1,
    'Zero duplicate voice_sessions rows',
  );

  // 2. Conflicting payload on same key -> HTTP 409 IDEMPOTENCY_CONFLICT (client cannot spoof requestHash)
  const conflictRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/sessions',
      headers: { ...tenantAHeaders, 'idempotency-key': 'http-voice-key-100' },
      body: {
        ...reqBody,
        customerName: 'مشتری کاملاً متفاوت',
        requestHash: 'spoofed-client-hash-must-be-ignored',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(conflictRes.statusCode, 409);
  assert.equal((conflictRes.body as any).code, 'IDEMPOTENCY_CONFLICT');

  // 3. Cross-tenant isolation: Tenant B sends exact same Idempotency-Key -> gets separate session
  const tenantBRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/sessions',
      headers: { ...tenantBHeaders, 'idempotency-key': 'http-voice-key-100' },
      body: reqBody,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(tenantBRes.statusCode, 201);
  assert.notEqual((tenantBRes.body as any).session.id, s1.id);
  assert.equal((tenantBRes.body as any).session.tenantId, TENANT_B);

  // 4. Expired & Released reservation replay -> 409 RESERVATION_EXPIRED / RESERVATION_INACTIVE
  repo.setVoiceIdempotencyStatusForTest(TENANT_A, 'http-voice-key-100', 'expired');
  const expiredRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/sessions',
      headers: { ...tenantAHeaders, 'idempotency-key': 'http-voice-key-100' },
      body: reqBody,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(expiredRes.statusCode, 409);
  assert.equal((expiredRes.body as any).code, 'RESERVATION_EXPIRED');

  repo.setVoiceIdempotencyStatusForTest(TENANT_B, 'http-voice-key-100', 'released');
  const releasedRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/sessions',
      headers: { ...tenantBHeaders, 'idempotency-key': 'http-voice-key-100' },
      body: reqBody,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(releasedRes.statusCode, 409);
  assert.equal((releasedRes.body as any).code, 'RESERVATION_INACTIVE');

  // 5. Customer Portal voice endpoint (/api/v1/portal/voice/sessions):
  //    First request without conversationId MUST create EXACTLY ONE canonical conversation,
  //    bind the voice session to it, and replay the exact same session + conversationId on retry.
  const portalHeaders = {
    authorization:
      'Bearer portal_test_token_tenant-arasb-001__cust-arasb-101__portal-acc-arasb-101',
  };

  const convsBefore = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  const countBefore = (convsBefore.body as any).conversations.length;

  const p1 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-idem-1' },
      body: { connectionMode: 'partial_text_relay' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(p1.statusCode, 201);
  const p1Session = (p1.body as any).session;
  assert.ok(
    typeof p1Session.conversationId === 'string' && p1Session.conversationId.length > 0,
    'First portal voice session without conversationId MUST create and bind a canonical conversationId',
  );

  const convsAfterFirst = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (convsAfterFirst.body as any).conversations.length,
    countBefore + 1,
    'First portal voice request must increase customer conversation count by exactly 1',
  );
  assert.ok(
    (convsAfterFirst.body as any).conversations.some((c: any) => c.id === p1Session.conversationId),
    'Bound conversationId must appear in the customer portal conversations list',
  );

  const p2 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-idem-1' },
      body: { connectionMode: 'partial_text_relay' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(p2.statusCode, 201);
  assert.equal((p2.body as any).session.id, p1Session.id, 'Retry must return exact same session.id');
  assert.equal(
    (p2.body as any).session.conversationId,
    p1Session.conversationId,
    'Retry must return exact same canonical conversationId',
  );
  assert.equal((p2.body as any).session.transcript.length, 1, 'Zero duplicate welcome transcript');

  const convsAfterRetry = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (convsAfterRetry.body as any).conversations.length,
    countBefore + 1,
    'Idempotent portal voice retry must NOT create a second conversation',
  );

  // Portal conflicting payload on same key -> 409 IDEMPOTENCY_CONFLICT and ZERO new conversations
  const pConflict = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-idem-1' },
      body: { connectionMode: 'live_webrtc' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(pConflict.statusCode, 409);
  assert.equal((pConflict.body as any).code, 'IDEMPOTENCY_CONFLICT');
  const convsAfterConflict = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (convsAfterConflict.body as any).conversations.length,
    countBefore + 1,
    'Conflicting portal voice retry must create ZERO conversations',
  );

  // Concurrent identical portal voice starts with a fresh key -> exactly 1 conversation & 1 session
  const [pc1, pc2, pc3] = await Promise.all([
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/portal/voice/sessions',
        headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-concurrent-1' },
        body: { connectionMode: 'partial_text_relay' },
      },
      { repo, env: SANDBOX_ENV },
    ),
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/portal/voice/sessions',
        headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-concurrent-1' },
        body: { connectionMode: 'partial_text_relay' },
      },
      { repo, env: SANDBOX_ENV },
    ),
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/portal/voice/sessions',
        headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-concurrent-1' },
        body: { connectionMode: 'partial_text_relay' },
      },
      { repo, env: SANDBOX_ENV },
    ),
  ]);
  assert.equal(pc1.statusCode, 201);
  assert.equal(pc2.statusCode, 201);
  assert.equal(pc3.statusCode, 201);
  assert.equal((pc2.body as any).session.id, (pc1.body as any).session.id);
  assert.equal((pc3.body as any).session.id, (pc1.body as any).session.id);
  assert.equal((pc2.body as any).session.conversationId, (pc1.body as any).session.conversationId);
  assert.equal((pc3.body as any).session.conversationId, (pc1.body as any).session.conversationId);

  const convsAfterConcurrent = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (convsAfterConcurrent.body as any).conversations.length,
    countBefore + 2,
    'Concurrent portal voice starts must create exactly ONE new conversation total',
  );

  // Spoken turn on portal voice session persists into the canonical linked conversation thread
  const spokenTurn = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalHeaders, 'idempotency-key': 'portal-turn-conv-check-1' },
      body: {
        sessionId: p1Session.id,
        spokenText: 'سلام، شرایط گارانتی کشنده چطور است؟',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(spokenTurn.statusCode, 200);
  const convDetail = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: `/api/v1/portal/conversations?conversationId=${encodeURIComponent(p1Session.conversationId)}`,
      headers: portalHeaders,
    },
    { repo, env: SANDBOX_ENV },
  );
  const linkedConv = (convDetail.body as any).conversations.find(
    (c: any) => c.id === p1Session.conversationId,
  );
  assert.ok(linkedConv, 'Canonical portal voice conversation must exist');
  assert.ok(
    linkedConv.messages.some(
      (m: any) => m.senderType === 'customer' && m.body.includes('شرایط گارانتی کشنده'),
    ),
    'Spoken customer voice turn MUST appear in the canonical linked conversation thread',
  );
});

test('P0-02.4 SupabaseV1DomainRepository.startCustomerPortalVoiceSession uses atomic radmux_start_portal_voice_session_idempotent RPC for conversation + session binding', async () => {
  const conversations = new Map<string, any>();
  const voiceSessions = new Map<string, any>();
  const reservations = new Map<string, any>();
  let subscriptionStatus = 'active';
  let customerDeletionPending = false;
  let rpcCount = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};

    if (url.includes('/rest/v1/customer_portal_accounts?')) {
      return new Response(
        JSON.stringify([{
          recording_consent: true,
          consent_preferences_json: { voiceTranscriptStorage: true },
        }]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_start_portal_voice_session_idempotent')) {
      rpcCount += 1;
      if (customerDeletionPending) {
        return new Response(JSON.stringify({ code: 'P0001', message: 'CUSTOMER_DELETION_PENDING' }), {
          status: 400,
        });
      }
      if (subscriptionStatus !== 'active') {
        return new Response(JSON.stringify({ code: 'P0001', message: 'SUBSCRIPTION_INACTIVE' }), {
          status: 400,
        });
      }
      const bindingKey = `${body.p_tenant_id}:voice_minutes:${body.p_idempotency_key}`;
      const existing = reservations.get(bindingKey);
      if (existing) {
        if (existing.request_hash !== body.p_request_hash) {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'IDEMPOTENCY_CONFLICT:payload_or_amount_mismatch' }),
            { status: 400 },
          );
        }
        const sess = voiceSessions.get(existing.resource_id);
        return new Response(
          JSON.stringify([
            {
              result_json: {
                idempotent_replay: true,
                conversation_created: false,
                conversation_id: sess.conversation_id,
                session: sess,
                reservation: { ...existing, idempotent_replay: true },
              },
            },
          ]),
          { status: 200 },
        );
      }

      if (body.p_conversation_id && body.p_conversation_id === 'foreign-conv-id') {
        return new Response(
          JSON.stringify({ code: '42501', message: 'CUSTOMER_OWNERSHIP_VIOLATION:conversation_not_owned' }),
          { status: 403 },
        );
      }

      const convId = body.p_conversation_id ?? `conv-atomic-${conversations.size + 1}`;
      if (!body.p_conversation_id) {
        conversations.set(convId, {
          id: convId,
          tenant_id: body.p_tenant_id,
          customer_id: body.p_customer_id,
          channel: 'voice_live',
        });
      }
      const sessRow = {
        id: body.p_session_id,
        tenant_id: body.p_tenant_id,
        conversation_id: convId,
        customer_id: body.p_customer_id,
        portal_account_id: body.p_portal_account_id,
        firebase_uid: body.p_firebase_uid,
        customer_name: body.p_customer_name,
        customer_phone: body.p_customer_phone,
        direction: 'web_rtc',
        status: 'active',
        model_used: 'gemini-3.8-live',
        connection_mode: body.p_connection_mode,
        implementation_status: 'PARTIAL',
        turn_count: 0,
        duration_seconds: 0,
        transcript: body.p_initial_transcript,
        detected_entities: [],
        grounded_citations: [],
        started_at: '2026-11-19T15:00:00.000Z',
        ended_at: null,
      };
      voiceSessions.set(sessRow.id, sessRow);
      const resRow = {
        reservation_id: `res-${reservations.size + 1}`,
        resource_id: sessRow.id,
        request_hash: body.p_request_hash,
        status: 'reserved',
      };
      reservations.set(bindingKey, resRow);
      return new Response(
        JSON.stringify([
          {
            result_json: {
              idempotent_replay: false,
              conversation_created: !body.p_conversation_id,
              conversation_id: convId,
              session: sessRow,
              reservation: { ...resRow, idempotent_replay: false },
            },
          },
        ]),
        { status: 200 },
      );
    }
    return new Response('[]', { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl,
  });

  const portalCaller = {
    tenantId: TENANT_A,
    customerId: '00000000-0000-4000-8000-000000003001',
    portalAccountId: '00000000-0000-4000-8000-000000004001',
    firebaseUid: 'fb-portal-cust-1',
    email: 'buyer@fleet.ir',
    fullName: 'حسین رضایی',
    companyName: 'حمل‌ونقل رضا',
    phone: '09121110000',
    emailVerified: true,
    isSandboxMode: false,
  };

  const expectedHash = computePortalVoiceSessionStartRequestHash({
    tenantId: portalCaller.tenantId,
    customerId: portalCaller.customerId,
    portalAccountId: portalCaller.portalAccountId,
    conversationId: null,
    customerName: portalCaller.fullName,
    customerPhone: portalCaller.phone,
    firebaseUid: portalCaller.firebaseUid,
    connectionMode: 'partial_text_relay',
  });
  assert.equal(expectedHash.length, 64);

  const first = await repo.startCustomerPortalVoiceSession(portalCaller, {
    connectionMode: 'partial_text_relay',
    idempotencyKey: 'supa-portal-idem-1',
  });
  const replay = await repo.startCustomerPortalVoiceSession(portalCaller, {
    connectionMode: 'partial_text_relay',
    idempotencyKey: 'supa-portal-idem-1',
  });

  assert.equal(rpcCount, 2);
  assert.ok(first.conversationId, 'Atomic portal RPC must bind a non-null conversationId');
  assert.equal(replay.id, first.id);
  assert.equal(replay.conversationId, first.conversationId);
  assert.equal(conversations.size, 1, 'Exactly one canonical conversation row created');
  assert.equal(voiceSessions.size, 1, 'Exactly one voice_sessions row created');

  // Conflicting connectionMode -> 409 IDEMPOTENCY_CONFLICT and zero extra conversations
  await assert.rejects(
    () =>
      repo.startCustomerPortalVoiceSession(portalCaller, {
        connectionMode: 'live_webrtc',
        idempotencyKey: 'supa-portal-idem-1',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(conversations.size, 1);

  // Foreign conversationId -> 403 CUSTOMER_OWNERSHIP_VIOLATION
  await assert.rejects(
    () =>
      repo.startCustomerPortalVoiceSession(portalCaller, {
        conversationId: 'foreign-conv-id',
        connectionMode: 'partial_text_relay',
        idempotencyKey: 'supa-portal-idem-2',
      }),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'CUSTOMER_OWNERSHIP_VIOLATION',
  );

  // Fail-closed subscription check BEFORE idempotency replay -> 402 SUBSCRIPTION_INACTIVE
  subscriptionStatus = 'canceled';
  await assert.rejects(
    () =>
      repo.startCustomerPortalVoiceSession(portalCaller, {
        connectionMode: 'partial_text_relay',
        idempotencyKey: 'supa-portal-idem-1',
      }),
    (err: any) => err?.statusCode === 402 && err?.errorCode === 'SUBSCRIPTION_INACTIVE',
  );

  // A queued privacy deletion must surface as an explicit HTTP-domain conflict,
  // not be misreported as a quota or generic repository error.
  subscriptionStatus = 'active';
  customerDeletionPending = true;
  await assert.rejects(
    () =>
      repo.startCustomerPortalVoiceSession(portalCaller, {
        connectionMode: 'partial_text_relay',
        idempotencyKey: 'supa-portal-idem-3',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'CUSTOMER_DELETION_PENDING',
  );
  assert.equal(conversations.size, 1, 'A rejected deletion-pending start must not create another conversation');
});

test('P0-02.5 Fail-closed subscription validation runs BEFORE idempotency replay in InMemoryV1DomainRepository', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const caller = makeCaller(TENANT_A);

  const started = await repo.startVoiceSession(caller, {
    customerName: 'مشتری تست اشتراک',
    connectionMode: 'partial_text_relay',
    idempotencyKey: 'sub-order-key-1',
  });
  const okReplay = await repo.startVoiceSession(caller, {
    customerName: 'مشتری تست اشتراک',
    connectionMode: 'partial_text_relay',
    idempotencyKey: 'sub-order-key-1',
  });
  assert.equal(okReplay.id, started.id);

  // Transition subscription to canceled -> replay MUST fail closed with 402 SUBSCRIPTION_INACTIVE
  repo.setTenantSubscriptionStatusForTest(TENANT_A, 'canceled');
  await assert.rejects(
    () =>
      repo.startVoiceSession(caller, {
        customerName: 'مشتری تست اشتراک',
        connectionMode: 'partial_text_relay',
        idempotencyKey: 'sub-order-key-1',
      }),
    (err: any) => err?.statusCode === 402 && err?.errorCode === 'SUBSCRIPTION_INACTIVE',
  );
});

test('P1-04.1 Deterministic server-side computeVoiceTurnRequestHash covers every semantic voice turn field', () => {
  const base = {
    tenantId: TENANT_A,
    sessionId: '00000000-0000-4000-8000-000000008001',
    spokenText: 'شرایط فروش اقساطی چیست؟',
    audioBase64: undefined as string | undefined,
    audioMimeType: undefined as string | undefined,
    interrupted: false,
    endSession: false,
  };
  const h1 = computeVoiceTurnRequestHash(base);
  const h2 = computeVoiceTurnRequestHash({ ...base, spokenText: '  شرایط فروش اقساطی چیست؟  ' });
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);

  assert.notEqual(computeVoiceTurnRequestHash({ ...base, tenantId: TENANT_B }), h1);
  assert.notEqual(
    computeVoiceTurnRequestHash({ ...base, sessionId: '00000000-0000-4000-8000-000000008002' }),
    h1,
  );
  assert.notEqual(computeVoiceTurnRequestHash({ ...base, spokenText: 'متن متفاوت' }), h1);
  assert.notEqual(computeVoiceTurnRequestHash({ ...base, interrupted: true }), h1);
  assert.notEqual(computeVoiceTurnRequestHash({ ...base, endSession: true }), h1);
  assert.notEqual(
    computeVoiceTurnRequestHash({ ...base, spokenText: '', audioBase64: 'UklGRg==', audioMimeType: 'audio/wav' }),
    h1,
  );
});

/**
 * High-fidelity stateful PostgreSQL transaction & RPC simulator mirroring Migration #23:
 *   - private.voice_turn_idempotency (stages, irreversible_started, lease_token, lease_expires_at, checkpoints)
 *   - public.voice_sessions (row-level lock / delta append / completion check)
 *   - public.messages, public.conversations, public.ai_runs, public.tickets, public.human_handoffs,
 *     public.notifications, public.usage_records, private.quota_reservations
 *   - True all-or-nothing transaction rollback inside radmux_finalize_voice_turn_atomic
 *   - Injectable faults at every stage for deterministic fault-injection testing
 */
function createStatefulVoiceTurnAtomicHarness(options?: {
  readonly autoCreateTicketOnHandoff?: boolean;
  readonly conversationId?: string | null;
}) {
  const sessionId = '00000000-0000-4000-8000-000000009001';
  const conversationId =
    options?.conversationId === undefined
      ? '00000000-0000-4000-8000-000000009002'
      : options.conversationId;
  const startedAt = new Date(Date.now() - 25_000).toISOString();

  type IdemRow = {
    request_hash: string;
    status: 'in_progress' | 'completed' | 'needs_reconciliation';
    stage: 'validating' | 'ai_executing' | 'ai_completed' | 'tts_completed' | 'completed' | 'needs_reconciliation';
    irreversible_started: boolean;
    lease_token: string | null;
    lease_expires_at_ms: number | null;
    max_lease_deadline_ms: number;
    lease_renewals: number;
    spoken_text: string | null;
    ai_result_json: any;
    tts_result_json: any;
    provider_attempt_count: number;
    last_error_code: string | null;
    last_error_message: string | null;
    response_json: any;
    completed_at: string | null;
  };

  let nowMs = Date.now();
  const turnIdempotencyTable = new Map<string, IdemRow>();
  const quotaReservations = new Map<
    string,
    {
      id: string;
      tenant_id: string;
      metric: 'voice_minutes' | 'ai_runs';
      idempotency_key: string;
      resource_id: string | null;
      reserved_amount: number;
      settled_amount: number | null;
      status: 'reserved' | 'settled' | 'released' | 'expired';
      expires_at_ms: number;
    }
  >();

  // Seed initial active voice_minutes reservation
  const voiceResId = '00000000-0000-4000-8000-000000009101';
  quotaReservations.set(voiceResId, {
    id: voiceResId,
    tenant_id: TENANT_A,
    metric: 'voice_minutes',
    idempotency_key: 'voice-start-res-1',
    resource_id: sessionId,
    reserved_amount: 1,
    settled_amount: null,
    status: 'reserved',
    expires_at_ms: nowMs + 180_000,
  });

  const db = {
    session: {
      id: sessionId,
      tenant_id: TENANT_A,
      conversation_id: conversationId,
      customer_name: 'مشتری صوتی',
      customer_phone: '09120000000',
      direction: 'web_rtc',
      status: 'active' as 'active' | 'handoff_queued' | 'completed' | 'failed',
      model_used: 'gemini-3.8-live',
      connection_mode: 'partial_text_relay',
      implementation_status: 'PARTIAL',
      turn_count: 0,
      duration_seconds: 0,
      transcript: [] as any[],
      detected_entities: [] as string[],
      grounded_citations: [] as any[],
      started_at: startedAt,
      ended_at: null as string | null,
    },
    messages: [] as any[],
    aiRuns: [] as any[],
    tickets: [] as any[],
    humanHandoffs: [] as any[],
    notifications: [] as any[],
    usageRecords: [] as any[],
    conversations: new Map<string, any>(
      conversationId
        ? [
            [
              conversationId,
              {
                id: conversationId,
                tenant_id: TENANT_A,
                subject: 'مکالمه صوتی با دستیار هوشمند',
                status: 'ai_handling',
                ai_handled: true,
                handoff_reason: null,
                last_message_preview: '',
                deleted_at: null,
              },
            ],
          ]
        : [],
    ),
  };

  const counters = {
    extendCount: 0,
    aiQuotaReserveCount: 0,
    abortCount: 0,
    abortBlockedCount: 0,
    renewCount: 0,
    checkpointCount: 0,
    finalizeAttempts: 0,
    finalizeCommits: 0,
    leaseCounter: 0,
  };

  // Fault injection controls
  const faults: {
    failNextVoiceExtendQuota?: boolean;
    failNextAiReserveQuota?: boolean;
    failNextFinalizeStep?:
      | null
      | 'messages'
      | 'handoff_ticket'
      | 'voice_sessions'
      | 'usage_records'
      | 'quota_settle'
      | 'lost_http_response_after_commit';
    onBeforeFinalizeCommit?: (() => void) | null;
  } = {};

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;

    if (url.includes('/rest/v1/rpc/radmux_begin_voice_turn_idempotency')) {
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
      const ttlMs = Math.max(15, Math.min(Number(body.p_lease_seconds ?? 120), 600)) * 1000;
      const existing = turnIdempotencyTable.get(key);
      if (existing) {
        if (existing.request_hash !== body.p_request_hash) {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'IDEMPOTENCY_CONFLICT:voice_turn_payload_mismatch' }),
            { status: 400 },
          );
        }
        if (existing.status === 'completed') {
          return new Response(
            JSON.stringify([
              {
                result_json: {
                  outcome: 'replay',
                  stage: 'completed',
                  response_json: existing.response_json,
                  completed_at: existing.completed_at,
                },
              },
            ]),
            { status: 200 },
          );
        }
        if (existing.status === 'needs_reconciliation') {
          return new Response(
            JSON.stringify([
              {
                result_json: {
                  outcome: 'needs_reconciliation',
                  stage: existing.stage,
                  last_error_code: existing.last_error_code,
                  last_error_message: existing.last_error_message,
                  provider_attempt_count: existing.provider_attempt_count,
                },
              },
            ]),
            { status: 200 },
          );
        }
        if (existing.lease_expires_at_ms !== null && existing.lease_expires_at_ms > nowMs) {
          return new Response(
            JSON.stringify([
              {
                result_json: {
                  outcome: 'in_progress',
                  stage: existing.stage,
                  lease_expires_at: new Date(existing.lease_expires_at_ms).toISOString(),
                },
              },
            ]),
            { status: 200 },
          );
        }
        // Expired lease while ai_executing -> fail closed to needs_reconciliation!
        if (existing.stage === 'ai_executing') {
          existing.status = 'needs_reconciliation';
          existing.stage = 'needs_reconciliation';
          existing.lease_token = null;
          existing.lease_expires_at_ms = null;
          existing.last_error_code = existing.last_error_code ?? 'UNCERTAIN_EXTERNAL_AI_OUTCOME';
          return new Response(
            JSON.stringify([
              {
                result_json: {
                  outcome: 'needs_reconciliation',
                  stage: existing.stage,
                  last_error_code: existing.last_error_code,
                  provider_attempt_count: existing.provider_attempt_count,
                },
              },
            ]),
            { status: 200 },
          );
        }
        // Safe stale-lease / yielded-lease recovery from validating / ai_completed / tts_completed
        counters.leaseCounter += 1;
        const newLease = `lease-${counters.leaseCounter}`;
        existing.lease_token = newLease;
        existing.lease_expires_at_ms = nowMs + ttlMs;
        return new Response(
          JSON.stringify([
            {
              result_json: {
                outcome: 'acquired',
                lease_token: newLease,
                stage: existing.stage,
                irreversible_started: existing.irreversible_started,
                spoken_text: existing.spoken_text,
                ai_result_json: existing.ai_result_json,
                tts_result_json: existing.tts_result_json,
                provider_attempt_count: existing.provider_attempt_count,
                recovered_from_stale_lease: true,
              },
            },
          ]),
          { status: 200 },
        );
      }

      counters.leaseCounter += 1;
      const lease = `lease-${counters.leaseCounter}`;
      turnIdempotencyTable.set(key, {
        request_hash: body.p_request_hash,
        status: 'in_progress',
        stage: 'validating',
        irreversible_started: false,
        lease_token: lease,
        lease_expires_at_ms: nowMs + ttlMs,
        max_lease_deadline_ms: nowMs + 600_000,
        lease_renewals: 0,
        spoken_text: null,
        ai_result_json: null,
        tts_result_json: null,
        provider_attempt_count: 0,
        last_error_code: null,
        last_error_message: null,
        response_json: null,
        completed_at: null,
      });
      return new Response(
        JSON.stringify([
          {
            result_json: {
              outcome: 'acquired',
              lease_token: lease,
              stage: 'validating',
              irreversible_started: false,
              spoken_text: null,
              ai_result_json: null,
              tts_result_json: null,
              provider_attempt_count: 0,
              recovered_from_stale_lease: false,
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_renew_voice_turn_lease')) {
      counters.renewCount += 1;
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
      const row = turnIdempotencyTable.get(key);
      if (!row) {
        return new Response(
          JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:idempotency_record_missing' }),
          { status: 403 },
        );
      }
      if (row.status !== 'in_progress' || row.lease_token !== body.p_lease_token) {
        return new Response(
          JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:token_mismatch' }),
          { status: 403 },
        );
      }
      if (row.lease_expires_at_ms === null || row.lease_expires_at_ms <= nowMs) {
        return new Response(
          JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:lease_expired' }),
          { status: 403 },
        );
      }
      if (nowMs >= row.max_lease_deadline_ms || row.lease_renewals >= 10) {
        return new Response(
          JSON.stringify({ code: 'P0001', message: 'VOICE_TURN_MAX_EXECUTION_EXCEEDED' }),
          { status: 400 },
        );
      }
      const extMs = Math.max(15, Math.min(Number(body.p_extend_seconds ?? 90), 300)) * 1000;
      row.lease_expires_at_ms = Math.min(row.max_lease_deadline_ms, nowMs + extMs);
      row.lease_renewals += 1;
      return new Response(
        JSON.stringify([
          {
            result_json: {
              renewed: true,
              stage: row.stage,
              lease_renewals: row.lease_renewals,
              lease_expires_at: new Date(row.lease_expires_at_ms).toISOString(),
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_checkpoint_voice_turn')) {
      counters.checkpointCount += 1;
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
      const row = turnIdempotencyTable.get(key);
      if (!row) {
        return new Response(
          JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:idempotency_record_missing' }),
          { status: 403 },
        );
      }
      if (
        row.status !== 'in_progress' ||
        row.lease_token !== body.p_lease_token ||
        row.lease_expires_at_ms === null ||
        row.lease_expires_at_ms <= nowMs
      ) {
        return new Response(
          JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:checkpoint_rejected' }),
          { status: 403 },
        );
      }
      const nextStage = String(body.p_stage);
      const releaseLease = body.p_release_lease === true;
      const valid =
        nextStage === 'needs_reconciliation' ||
        (releaseLease && row.stage === nextStage && (nextStage === 'ai_completed' || nextStage === 'tts_completed')) ||
        (row.stage === 'validating' && nextStage === 'ai_executing') ||
        (row.stage === 'ai_executing' && nextStage === 'ai_completed') ||
        (row.stage === 'ai_completed' && nextStage === 'tts_completed');
      if (!valid) {
        return new Response(
          JSON.stringify({ code: 'P0001', message: `VOICE_TURN_INVALID_STAGE_TRANSITION:${row.stage}:${nextStage}` }),
          { status: 400 },
        );
      }
      if (nextStage === 'needs_reconciliation') {
        row.status = 'needs_reconciliation';
        row.stage = 'needs_reconciliation';
        row.irreversible_started = true;
        row.lease_token = null;
        row.lease_expires_at_ms = null;
        row.last_error_code = body.p_error_code ?? 'RECONCILIATION_REQUIRED';
        row.last_error_message = body.p_error_message ?? '';
      } else if (releaseLease) {
        row.lease_token = null;
        row.lease_expires_at_ms = null;
        row.last_error_code = body.p_error_code ?? row.last_error_code;
        row.last_error_message = body.p_error_message ?? row.last_error_message;
      } else {
        row.stage = nextStage as IdemRow['stage'];
        row.irreversible_started = true;
        if (nextStage === 'ai_executing') row.provider_attempt_count += 1;
        if (body.p_spoken_text) row.spoken_text = body.p_spoken_text;
        if (body.p_ai_result_json) row.ai_result_json = body.p_ai_result_json;
        if (body.p_tts_result_json) row.tts_result_json = body.p_tts_result_json;
        const extMs = Math.max(15, Math.min(Number(body.p_extend_seconds ?? 90), 300)) * 1000;
        row.lease_expires_at_ms = Math.min(row.max_lease_deadline_ms, nowMs + extMs);
      }
      return new Response(
        JSON.stringify([
          {
            result_json: {
              status: row.status,
              stage: row.stage,
              irreversible_started: row.irreversible_started,
              provider_attempt_count: row.provider_attempt_count,
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_abort_voice_turn_idempotency')) {
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
      const row = turnIdempotencyTable.get(key);
      if (!row || row.status !== 'in_progress' || row.lease_token !== body.p_lease_token) {
        return new Response(JSON.stringify([{ result_json: { aborted: false } }]), { status: 200 });
      }
      if (row.irreversible_started || row.stage !== 'validating') {
        counters.abortBlockedCount += 1;
        return new Response(
          JSON.stringify({
            code: 'P0001',
            message: `VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS:${row.stage}`,
          }),
          { status: 400 },
        );
      }
      counters.abortCount += 1;
      turnIdempotencyTable.delete(key);
      return new Response(JSON.stringify([{ result_json: { aborted: true } }]), { status: 200 });
    }

    if (url.includes('/rest/v1/rpc/radmux_finalize_voice_turn_atomic')) {
      counters.finalizeAttempts += 1;
      const key = body.p_idempotency_key
        ? `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`
        : null;
      const payload = body.p_payload ?? {};

      // Validate idempotency & lease fencing BEFORE touching DB state
      let idemRow: IdemRow | undefined;
      if (key) {
        idemRow = turnIdempotencyTable.get(key);
        if (!idemRow) {
          return new Response(
            JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:idempotency_record_missing' }),
            { status: 403 },
          );
        }
        if (idemRow.request_hash !== body.p_request_hash) {
          return new Response(
            JSON.stringify({ code: 'P0001', message: 'IDEMPOTENCY_CONFLICT:voice_turn_payload_mismatch' }),
            { status: 400 },
          );
        }
        if (idemRow.status === 'completed') {
          return new Response(
            JSON.stringify([
              {
                result_json: {
                  idempotent_replay: true,
                  session: db.session,
                  response_json: idemRow.response_json,
                  completed_at: idemRow.completed_at,
                },
              },
            ]),
            { status: 200 },
          );
        }
        if (idemRow.status !== 'in_progress') {
          return new Response(
            JSON.stringify({ code: 'P0001', message: `VOICE_TURN_NEEDS_RECONCILIATION:${idemRow.status}` }),
            { status: 400 },
          );
        }
        if (idemRow.lease_token !== body.p_lease_token) {
          return new Response(
            JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:token_mismatch' }),
            { status: 403 },
          );
        }
        if (idemRow.lease_expires_at_ms === null || idemRow.lease_expires_at_ms <= nowMs) {
          return new Response(
            JSON.stringify({ code: '42501', message: 'VOICE_TURN_LEASE_LOST:lease_expired' }),
            { status: 403 },
          );
        }
      }

      if (faults.onBeforeFinalizeCommit) {
        const hook = faults.onBeforeFinalizeCommit;
        faults.onBeforeFinalizeCommit = null;
        hook();
      }

      // Take full transaction snapshot for true all-or-nothing rollback on injected step failure!
      const snapSession = structuredClone(db.session);
      const snapMessages = structuredClone(db.messages);
      const snapAiRuns = structuredClone(db.aiRuns);
      const snapTickets = structuredClone(db.tickets);
      const snapHandoffs = structuredClone(db.humanHandoffs);
      const snapNotifications = structuredClone(db.notifications);
      const snapUsage = structuredClone(db.usageRecords);
      const snapQuotas = structuredClone(Array.from(quotaReservations.entries()));
      const snapIdem = idemRow ? structuredClone(idemRow) : null;

      const rollback = () => {
        db.session = snapSession;
        db.messages = snapMessages;
        db.aiRuns = snapAiRuns;
        db.tickets = snapTickets;
        db.humanHandoffs = snapHandoffs;
        db.notifications = snapNotifications;
        db.usageRecords = snapUsage;
        quotaReservations.clear();
        for (const [k, v] of snapQuotas) quotaReservations.set(k, v);
        if (key && snapIdem) turnIdempotencyTable.set(key, snapIdem);
      };

      try {
        const endOnly = Boolean(payload.end_session_only);
        const endSess = Boolean(payload.end_session);
        const durationSec = Math.max(
          db.session.duration_seconds,
          Number(payload.duration_seconds ?? db.session.duration_seconds),
        );

        if (db.session.status === 'completed') {
          if (!endOnly) {
            rollback();
            return new Response(
              JSON.stringify({ code: 'P0001', message: 'VOICE_SESSION_ALREADY_COMPLETED' }),
              { status: 400 },
            );
          }
          const finalResponse = { session_row: structuredClone(db.session), created_ticket_id: null, ai_turn: null };
          if (idemRow) {
            idemRow.status = 'completed';
            idemRow.stage = 'completed';
            idemRow.lease_token = null;
            idemRow.lease_expires_at_ms = null;
            idemRow.spoken_text = null;
            idemRow.ai_result_json = null;
            idemRow.tts_result_json = null;
            idemRow.response_json = finalResponse;
            idemRow.completed_at = new Date(nowMs).toISOString();
          }
          counters.finalizeCommits += 1;
          return new Response(
            JSON.stringify([{ result_json: { idempotent_replay: false, session: db.session, response_json: finalResponse } }]),
            { status: 200 },
          );
        }

        if (endOnly) {
          db.session.status = 'completed';
          db.session.duration_seconds = durationSec;
          db.session.ended_at = db.session.ended_at ?? new Date(nowMs).toISOString();
          if (payload.voice_reservation_id) {
            const vr = quotaReservations.get(payload.voice_reservation_id);
            if (vr && vr.status === 'reserved') {
              vr.status = 'settled';
              vr.settled_amount = Number((durationSec / 60).toFixed(3));
            }
          }
          const finalResponse = { session_row: structuredClone(db.session), created_ticket_id: null, ai_turn: null };
          if (idemRow) {
            idemRow.status = 'completed';
            idemRow.stage = 'completed';
            idemRow.lease_token = null;
            idemRow.lease_expires_at_ms = null;
            idemRow.spoken_text = null;
            idemRow.ai_result_json = null;
            idemRow.tts_result_json = null;
            idemRow.response_json = finalResponse;
            idemRow.completed_at = new Date(nowMs).toISOString();
          }
          counters.finalizeCommits += 1;
          return new Response(
            JSON.stringify([{ result_json: { idempotent_replay: false, session: db.session, response_json: finalResponse } }]),
            { status: 200 },
          );
        }

        const opBase = body.p_idempotency_key
          ? `voice-turn:${body.p_voice_session_id}:${body.p_idempotency_key}`
          : null;

        // Step 5a: Conversation + customer & assistant messages
        if (faults.failNextFinalizeStep === 'messages') {
          faults.failNextFinalizeStep = null;
          throw new Error('SIMULATED_DB_FAILURE_MESSAGES');
        }
        let createdTicketId: string | null = null;
        if (db.session.conversation_id) {
          const custOp = opBase ? `${opBase}:customer` : null;
          if (!custOp || !db.messages.some((m) => m.operation_key === custOp)) {
            db.messages.push({
              tenant_id: body.p_tenant_id,
              conversation_id: db.session.conversation_id,
              sender_type: 'customer',
              body: payload.spoken_text,
              operation_key: custOp,
            });
          }
          const aiOp = opBase ? `${opBase}:assistant` : null;
          if (!aiOp || !db.messages.some((m) => m.operation_key === aiOp)) {
            db.messages.push({
              tenant_id: body.p_tenant_id,
              conversation_id: db.session.conversation_id,
              sender_type: 'ai_assistant',
              body: payload.response_text,
              operation_key: aiOp,
            });
          }
          if (payload.handoff_triggered && payload.create_handoff_ticket) {
            if (faults.failNextFinalizeStep === 'handoff_ticket') {
              faults.failNextFinalizeStep = null;
              throw new Error('SIMULATED_DB_FAILURE_HANDOFF_TICKET');
            }
            const tktOp = opBase ? `${opBase}:ticket` : null;
            if (!tktOp || !db.tickets.some((t) => t.operation_key === tktOp)) {
              createdTicketId = `tkt-${db.tickets.length + 1}`;
              db.tickets.push({
                id: createdTicketId,
                tenant_id: body.p_tenant_id,
                linked_conversation_id: db.session.conversation_id,
                operation_key: tktOp,
              });
            }
          }
        }

        // Step 5b: ai_runs
        if (!db.aiRuns.some((r) => r.id === payload.ai_run_id)) {
          db.aiRuns.push({
            id: payload.ai_run_id,
            tenant_id: body.p_tenant_id,
            conversation_id: db.session.conversation_id,
            query_text: payload.spoken_text,
            response_text: payload.response_text,
          });
        }

        // Step 5c: human_handoffs + notifications
        if (payload.handoff_triggered && db.session.conversation_id) {
          const hoOp = opBase ? `${opBase}:handoff` : null;
          if (!hoOp || !db.humanHandoffs.some((h) => h.operation_key === hoOp)) {
            db.humanHandoffs.push({
              tenant_id: body.p_tenant_id,
              conversation_id: db.session.conversation_id,
              ai_run_id: payload.ai_run_id,
              ticket_id: createdTicketId,
              operation_key: hoOp,
            });
            db.notifications.push({
              tenant_id: body.p_tenant_id,
              category: 'handoff',
              reference_id: db.session.conversation_id,
            });
          }
        }

        // Step 5d: Serialized delta append onto LOCKED voice_sessions row
        if (faults.failNextFinalizeStep === 'voice_sessions') {
          faults.failNextFinalizeStep = null;
          throw new Error('SIMULATED_DB_FAILURE_VOICE_SESSIONS');
        }
        const nextTranscript = [...db.session.transcript];
        if (payload.interrupted && nextTranscript.length > 0) {
          const last = nextTranscript[nextTranscript.length - 1];
          if (last.speaker === 'ai_voice') {
            nextTranscript[nextTranscript.length - 1] = { ...last, interrupted: true };
          }
        }
        nextTranscript.push(payload.customer_turn_entry, payload.ai_turn_entry);
        db.session = {
          ...db.session,
          status: endSess ? 'completed' : payload.handoff_triggered ? 'handoff_queued' : 'active',
          turn_count: db.session.turn_count + 1,
          duration_seconds: durationSec,
          transcript: nextTranscript,
          ended_at: endSess ? (db.session.ended_at ?? new Date(nowMs).toISOString()) : db.session.ended_at,
        };

        // Step 5e: usage_records (operation_key deduplicated)
        if (faults.failNextFinalizeStep === 'usage_records') {
          faults.failNextFinalizeStep = null;
          throw new Error('SIMULATED_DB_FAILURE_USAGE_RECORDS');
        }
        const usageOp = opBase ? `${opBase}:voice` : null;
        if (!usageOp || !db.usageRecords.some((u) => u.operation_key === usageOp)) {
          db.usageRecords.push({
            tenant_id: body.p_tenant_id,
            usage_type: 'voice_session_turn',
            reference_id: body.p_voice_session_id,
            operation_key: usageOp,
          });
        }

        // Step 5f: Quota settlement inside SAME transaction
        if (faults.failNextFinalizeStep === 'quota_settle') {
          faults.failNextFinalizeStep = null;
          throw new Error('SIMULATED_DB_FAILURE_QUOTA_SETTLE');
        }
        if (payload.ai_reservation_id) {
          const ar = quotaReservations.get(payload.ai_reservation_id);
          if (ar && ar.status === 'reserved') {
            ar.status = 'settled';
            ar.settled_amount = 1;
          }
        }
        if (endSess && payload.voice_reservation_id) {
          const vr = quotaReservations.get(payload.voice_reservation_id);
          if (vr && vr.status === 'reserved') {
            vr.status = 'settled';
            vr.settled_amount = Number((durationSec / 60).toFixed(3));
          }
        }

        // Step 5g: Complete idempotency record
        const finalResponse = {
          session_row: structuredClone(db.session),
          created_ticket_id: createdTicketId,
          ai_run_id: payload.ai_run_id,
          ai_turn: payload.ai_turn_snapshot ?? null,
          audio_output_base64_wav: payload.audio_output_base64_wav ?? null,
          audio_mime_type: payload.audio_mime_type ?? 'audio/wav',
        };
        if (idemRow) {
          idemRow.status = 'completed';
          idemRow.stage = 'completed';
          idemRow.irreversible_started = true;
          idemRow.lease_token = null;
          idemRow.lease_expires_at_ms = null;
          idemRow.spoken_text = null;
          idemRow.ai_result_json = null;
          idemRow.tts_result_json = null;
          idemRow.response_json = finalResponse;
          idemRow.completed_at = new Date(nowMs).toISOString();
        }
        counters.finalizeCommits += 1;

        // Fault 10: DB transaction committed cleanly, but HTTP response is lost in transit!
        if (faults.failNextFinalizeStep === 'lost_http_response_after_commit') {
          faults.failNextFinalizeStep = null;
          throw new Error('SIMULATED_NETWORK_DROP_AFTER_COMMIT');
        }

        return new Response(
          JSON.stringify([
            {
              result_json: {
                idempotent_replay: false,
                session: db.session,
                created_ticket_id: createdTicketId,
                response_json: finalResponse,
              },
            },
          ]),
          { status: 200 },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'SIMULATED_NETWORK_DROP_AFTER_COMMIT') {
          // Transaction ALREADY committed — do NOT roll back!
          throw err;
        }
        rollback();
        return new Response(JSON.stringify({ code: 'XX000', message: msg }), { status: 500 });
      }
    }

    if (url.includes('/rest/v1/rpc/radmux_find_active_quota_reservation')) {
      const active = Array.from(quotaReservations.values()).find(
        (r) =>
          r.tenant_id === body.p_tenant_id &&
          r.metric === body.p_metric &&
          r.resource_id === body.p_resource_id &&
          r.status === 'reserved' &&
          r.expires_at_ms > nowMs,
      );
      if (!active) return new Response('[]', { status: 200 });
      return new Response(
        JSON.stringify([
          {
            reservation_json: {
              reservation_id: active.id,
              reserved_amount: active.reserved_amount,
              expires_at: new Date(active.expires_at_ms).toISOString(),
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_extend_tenant_quota')) {
      if (faults.failNextVoiceExtendQuota) {
        faults.failNextVoiceExtendQuota = false;
        return new Response(
          JSON.stringify({ code: 'P0001', message: 'QUOTA_EXCEEDED:voice_minutes:5:5' }),
          { status: 400 },
        );
      }
      counters.extendCount += 1;
      const existing = quotaReservations.get(body.p_reservation_id);
      if (existing) {
        existing.reserved_amount += Number(body.p_additional_amount ?? 0);
      }
      return new Response(
        JSON.stringify([
          {
            reservation_json: {
              reservation_id: body.p_reservation_id,
              reserved_amount: existing?.reserved_amount ?? 1,
              idempotent_replay: false,
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      if (body.p_metric === 'ai_runs' && faults.failNextAiReserveQuota) {
        faults.failNextAiReserveQuota = false;
        return new Response(
          JSON.stringify({ code: 'P0001', message: 'QUOTA_EXCEEDED:ai_runs:10:10' }),
          { status: 400 },
        );
      }
      const existingByKey = Array.from(quotaReservations.values()).find(
        (r) =>
          r.tenant_id === body.p_tenant_id &&
          r.metric === body.p_metric &&
          r.idempotency_key === body.p_idempotency_key,
      );
      if (existingByKey) {
        return new Response(
          JSON.stringify([
            {
              reservation_json: {
                reservation_id: existingByKey.id,
                status: existingByKey.status,
                reserved_amount: existingByKey.reserved_amount,
                idempotent_replay: true,
              },
            },
          ]),
          { status: 200 },
        );
      }
      counters.aiQuotaReserveCount += 1;
      const newId = `00000000-0000-4000-8000-${String(9200 + counters.aiQuotaReserveCount).padStart(12, '0')}`;
      quotaReservations.set(newId, {
        id: newId,
        tenant_id: body.p_tenant_id,
        metric: body.p_metric,
        idempotency_key: body.p_idempotency_key,
        resource_id: body.p_resource_id ?? null,
        reserved_amount: Number(body.p_amount ?? 1),
        settled_amount: null,
        status: 'reserved',
        expires_at_ms: nowMs + 300_000,
      });
      return new Response(
        JSON.stringify([
          {
            reservation_json: {
              reservation_id: newId,
              status: 'reserved',
              reserved_amount: Number(body.p_amount ?? 1),
              idempotent_replay: false,
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_release_tenant_quota')) {
      const r = quotaReservations.get(body.p_reservation_id);
      if (r && r.status === 'reserved') {
        r.status = 'released';
      }
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: body.p_reservation_id, status: 'released' } }]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/voice_sessions?id=eq.') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify([structuredClone(db.session)]), { status: 200 });
    }

    if (url.includes('/rest/v1/conversations?id=eq.') && (!init?.method || init.method === 'GET')) {
      if (!db.session.conversation_id) {
        return new Response('[]', { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            id: db.session.conversation_id,
            tenant_id: db.session.tenant_id,
            customer_id: (db.session as { customer_id?: string | null }).customer_id ?? null,
            customer_name: db.session.customer_name,
            customer_phone: db.session.customer_phone ?? null,
            channel: 'voice',
            status: 'ai_handling',
            priority: 'normal',
            subject: 'نشست صوتی آزمایشی',
            last_message_preview: '',
            handoff_reason: null,
            ai_confidence: null,
            unread_count: 0,
            assigned_to_user_id: null,
            created_at: startedAt,
            updated_at: startedAt,
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/messages?conversation_id=eq.') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify(
          db.messages.map((m) => ({
            id: m.id,
            tenant_id: m.tenant_id,
            conversation_id: m.conversation_id,
            sender_type: m.sender_type,
            sender_name: m.sender_type === 'customer' ? db.session.customer_name : 'دستیار رادموکس',
            body: m.body,
            is_internal_note: false,
            ai_confidence: null,
            citations: [],
            created_at: startedAt,
          })),
        ),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/assistant_configurations')) {
      return new Response(
        JSON.stringify([
          {
            tenant_id: TENANT_A,
            assistant_name: 'دستیار رادموکس',
            persona_instructions: 'پاسخ مستند',
            tone: 'formal_technical',
            primary_language: 'fa-IR',
            text_model: 'gemini-2.5-flash',
            embedding_model: 'gemini-embedding-001',
            voice_model: 'gemini-2.5-flash-native-audio-preview-09-2025',
            confidence_threshold: 0.65,
            strict_grounding_only: true,
            price_disclosure_guardrail: true,
            prompt_injection_shield: true,
            auto_create_ticket_on_handoff: options?.autoCreateTicketOnHandoff ?? false,
            fallback_message: 'نیاز به بررسی کارشناس.',
            escalation_triggers: [],
            updated_at: startedAt,
          },
        ]),
        { status: 200 },
      );
    }

    return new Response('[]', { status: 200 });
  };

  const simulatePrivacyDeletion = () => {
    db.session.customer_name = 'مشتری حذف‌شده';
    db.session.customer_phone = null as any;
    db.session.transcript = [];
    db.session.grounded_citations = [];
    db.session.status = 'completed';
    db.session.ended_at = new Date(nowMs).toISOString();
    for (const k of Array.from(turnIdempotencyTable.keys())) {
      if (k.startsWith(`${TENANT_A}:${sessionId}:`)) {
        turnIdempotencyTable.delete(k);
      }
    }
  };

  return {
    sessionId,
    conversationId,
    voiceResId,
    db,
    counters,
    faults,
    turnIdempotencyTable,
    quotaReservations,
    fetchImpl,
    advanceClockMs: (ms: number) => {
      nowMs += ms;
    },
    simulatePrivacyDeletion,
  };
}

test('P1-04.2 SupabaseV1DomainRepository durable voice-turn idempotency: replay, conflict 409, concurrent coalescing, lost-response endSession recovery, pre-commit abort & atomic persistence', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl: h.fetchImpl,
  });

  const caller = makeCaller(TENANT_A);

  // 1. Pre-commit failure (empty input) aborts lease cleanly with zero quota/AI/message side effects
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: '   ',
        idempotencyKey: 'supa-turn-retryable-1',
      }),
    (err: any) => err?.statusCode === 400 && err?.errorCode === 'EMPTY_VOICE_INPUT',
  );
  assert.equal(h.counters.abortCount, 1, 'Pre-commit failure must abort the in_progress turn idempotency lease');
  assert.equal(h.counters.extendCount, 0, 'Pre-commit failure must consume zero voice quota');
  assert.equal(h.db.messages.length, 0, 'Pre-commit failure must insert zero messages');

  // 2. Retrying with the SAME key and valid payload now succeeds, persists customer + AI messages atomically, and commits
  const [t1, t2] = await Promise.all([
    repo.processVoiceTurn(caller, h.sessionId, {
      spokenText: 'سلام، درباره مشخصات کشنده توضیح دهید',
      idempotencyKey: 'supa-turn-retryable-1',
    }),
    repo.processVoiceTurn(caller, h.sessionId, {
      spokenText: 'سلام، درباره مشخصات کشنده توضیح دهید',
      idempotencyKey: 'supa-turn-retryable-1',
    }),
  ]);
  assert.equal(t2.session.turnCount, 1);
  assert.equal(t1.session.turnCount, 1);
  assert.equal(t2.aiTurn?.responseText, t1.aiTurn?.responseText);
  assert.equal(h.counters.extendCount, 1, 'Concurrent identical voice turn must extend quota once');
  assert.equal(h.db.aiRuns.length, 1, 'Concurrent identical voice turn must persist AI run once');
  assert.equal(h.db.usageRecords.length, 1, 'Usage record must be written once');
  assert.equal(
    h.db.messages.filter((m) => m.sender_type === 'customer').length,
    1,
    'Customer spoken message must be persisted once in canonical conversation',
  );
  assert.equal(
    h.db.messages.filter((m) => m.sender_type === 'ai_assistant').length,
    1,
    'Assistant message must be persisted once in canonical conversation',
  );

  // 3. Sequential identical replay -> zero extra quota, zero extra AI runs, zero extra messages
  const t3 = await repo.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'سلام، درباره مشخصات کشنده توضیح دهید',
    idempotencyKey: 'supa-turn-retryable-1',
  });
  assert.equal(t3.session.turnCount, 1);
  assert.equal(h.counters.extendCount, 1);
  assert.equal(h.db.aiRuns.length, 1);
  assert.equal(h.db.usageRecords.length, 1);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'customer').length, 1);

  // 4. Same key + different spokenText -> 409 IDEMPOTENCY_CONFLICT
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'سوال کاملاً متفاوت',
        idempotencyKey: 'supa-turn-retryable-1',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'IDEMPOTENCY_CONFLICT',
  );

  // 5. Lost-response recovery on an endSession: true spoken turn:
  const endTurn1 = await repo.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'ممنون، مکالمه تمام است',
    endSession: true,
    idempotencyKey: 'supa-turn-end-1',
  });
  assert.equal(endTurn1.session.status, 'completed');
  assert.equal(endTurn1.session.turnCount, 2);

  const endTurnReplay = await repo.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'ممنون، مکالمه تمام است',
    endSession: true,
    idempotencyKey: 'supa-turn-end-1',
  });
  assert.equal(endTurnReplay.session.status, 'completed');
  assert.equal(endTurnReplay.session.turnCount, 2);
  assert.equal(h.db.usageRecords.length, 2, 'Replay of endSession turn must NOT duplicate usage_records');

  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'نوبت جدید پس از اتمام',
        idempotencyKey: 'supa-turn-after-end-2',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'VOICE_SESSION_ALREADY_COMPLETED',
  );
});

// ============================================================================
// Post-CI Green Final Hardening — All 17 Fault-Injection & Crash-Recovery Tests
// ============================================================================

const SUPA_TEST_ENV = {
  SUPABASE_URL: 'https://mock.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
  SUPABASE_PUBLISHABLE_KEY: 'pub-key',
};

test('operator voice turn never promotes browser-originated session display names into CRM customer context', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  h.db.session.customer_name = 'نام ارسالی و تأییدنشده از مرورگر';

  let receivedCustomerContext: unknown;
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceAiOrchestrator: async (input) => {
      receivedCustomerContext = input.customerContext;
      const responseText = 'برای پاسخ دقیق باید اطلاعات تأییدشده بررسی شود.';
      const createdAt = new Date().toISOString();
      return {
        aiRun: {
          id: 'voice-context-test-run',
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          queryText: input.queryText,
          normalizedQuery: input.queryText,
          modelUsed: 'deterministic-fallback',
          providerMode: 'policy_guardrail',
          confidence: null,
          retrievalSimilarityScore: 0,
          groundingStatus: 'abstained',
          executedTools: [],
          abstained: true,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText,
          citations: [],
          createdTicketId: null,
          latencyMs: 0,
          inputTokens: 0,
          outputTokens: 0,
          providerError: null,
          createdAt,
        },
        responseText,
        confidence: null,
        retrievalSimilarityScore: 0,
        groundingStatus: 'abstained',
        executedTools: [],
        abstained: true,
        handoffTriggered: false,
        handoffReason: null,
        promptInjectionDetected: false,
        citations: [],
        providerMode: 'policy_guardrail',
        providerError: null,
        trace: [],
      };
    },
    ttsAdapter: async () => ({
      audioBase64Wav: 'UklGRk9L',
      audioMimeType: 'audio/wav',
      synthesizedBy: 'gemini_tts',
    }),
  });

  await repo.processVoiceTurn(makeCaller(TENANT_A), h.sessionId, {
    spokenText: 'شرایط پشتیبانی این محصول چیست؟',
    idempotencyKey: 'voice-context-untrusted-session-name',
  });

  assert.equal(
    receivedCustomerContext,
    undefined,
    'without a same-tenant CRM relationship, operator voice must receive no customer identity context',
  );
});

test('FI-01 & FI-02 Pre-commit failures (400 empty, 503 transcription unavailable, 402 quota exceeded) abort cleanly with ZERO side effects and allow safe retry on same key', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let transcribeAvailable = false;
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    transcribeAdapter: async () => (transcribeAvailable ? 'شرایط گارانتی خودرو چیست؟' : null),
  });
  const caller = makeCaller(TENANT_A);

  // Case 1a: 400 EMPTY_VOICE_INPUT
  await assert.rejects(
    () => repo.processVoiceTurn(caller, h.sessionId, { spokenText: '', idempotencyKey: 'fi-pre-1' }),
    (e: any) => e?.statusCode === 400 && e?.errorCode === 'EMPTY_VOICE_INPUT',
  );
  // Case 1b: 503 VOICE_TRANSCRIPTION_UNAVAILABLE
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        audioBase64: 'UklGRg==',
        audioMimeType: 'audio/wav',
        idempotencyKey: 'fi-pre-1',
      }),
    (e: any) => e?.statusCode === 503 && e?.errorCode === 'VOICE_TRANSCRIPTION_UNAVAILABLE',
  );
  // Case 2a: 402 QUOTA_EXCEEDED on voice_minutes extend (before AI execution)
  transcribeAvailable = true;
  h.faults.failNextVoiceExtendQuota = true;
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        audioBase64: 'UklGRg==',
        audioMimeType: 'audio/wav',
        idempotencyKey: 'fi-pre-1',
      }),
    (e: any) => e?.statusCode === 402 && e?.errorCode === 'QUOTA_EXCEEDED',
  );
  // Case 2b: 402 QUOTA_EXCEEDED on ai_runs reserve (before AI execution)
  h.faults.failNextAiReserveQuota = true;
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        audioBase64: 'UklGRg==',
        audioMimeType: 'audio/wav',
        idempotencyKey: 'fi-pre-1',
      }),
    (e: any) => e?.statusCode === 402 && e?.errorCode === 'QUOTA_EXCEEDED',
  );

  assert.equal(h.counters.abortCount, 4, 'All 4 pre-commit failures must cleanly abort validating lease');
  assert.equal(h.turnIdempotencyTable.size, 0, 'No poisoned idempotency row remains after pre-commit failure');
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.db.aiRuns.length, 0);
  assert.equal(h.db.usageRecords.length, 0);
  assert.equal(h.db.session.turn_count, 0);

  // Retry with SAME key now succeeds cleanly
  const ok = await repo.processVoiceTurn(caller, h.sessionId, {
    audioBase64: 'UklGRg==',
    audioMimeType: 'audio/wav',
    idempotencyKey: 'fi-pre-1',
  });
  assert.equal(ok.session.turnCount, 1);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'customer').length, 1);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'ai_assistant').length, 1);
  assert.equal(h.db.aiRuns.length, 1);
  assert.equal(h.db.usageRecords.length, 1);
});

test('FI-03 Failure during AI orchestration NEVER aborts row, transitions to needs_reconciliation, writes ZERO DB side effects, and blocks silent duplicate model execution on retry', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let aiInvocations = 0;
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceAiOrchestrator: async () => {
      aiInvocations += 1;
      throw new Error('GEMINI_UPSTREAM_504_UNCERTAIN');
    },
  });
  const caller = makeCaller(TENANT_A);

  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'قیمت کامیون چقدر است؟',
        idempotencyKey: 'fi-ai-fail-3',
      }),
    /GEMINI_UPSTREAM_504_UNCERTAIN/,
  );

  const row = h.turnIdempotencyTable.get(`${TENANT_A}:${h.sessionId}:fi-ai-fail-3`);
  assert.ok(row, 'Idempotency row MUST NOT be deleted after ai_executing started');
  assert.equal(row?.status, 'needs_reconciliation');
  assert.equal(row?.stage, 'needs_reconciliation');
  assert.equal(row?.irreversible_started, true);
  assert.equal(h.counters.abortCount, 0, 'Unsafe abort MUST NOT be called after ai_executing');
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.db.aiRuns.length, 0);
  assert.equal(h.db.usageRecords.length, 0);
  assert.equal(h.db.session.turn_count, 0);

  // Next retry fails closed with 409 VOICE_TURN_NEEDS_RECONCILIATION — zero duplicate AI call!
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'قیمت کامیون چقدر است؟',
        idempotencyKey: 'fi-ai-fail-3',
      }),
    (e: any) => e?.statusCode === 409 && e?.errorCode === 'VOICE_TURN_NEEDS_RECONCILIATION',
  );
  assert.equal(aiInvocations, 1, 'Retry MUST NOT silently fire a duplicate external AI call');
});

test('FI-04 Failure during TTS synthesis preserves durable ai_completed checkpoint; retry SKIPS AI (aiCalls=1), retries ONLY TTS, and commits atomically with exact counts=1', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let aiCalls = 0;
  let ttsCalls = 0;
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceAiOrchestrator: async (input) => {
      aiCalls += 1;
      return {
        aiRun: {
          id: 'placeholder',
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          queryText: input.queryText,
          normalizedQuery: input.queryText,
          modelUsed: 'gemini-2.5-flash',
          providerMode: 'gemini_live_api',
          confidence: 0.91,
          retrievalSimilarityScore: 0.91,
          groundingStatus: 'grounded',
          executedTools: ['search_knowledge'],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText: 'پاسخ مستند درباره گارانتی',
          citations: [],
          createdTicketId: null,
          latencyMs: 42,
          inputTokens: 120,
          outputTokens: 60,
          providerError: null,
          createdAt: new Date().toISOString(),
        },
        responseText: 'پاسخ مستند درباره گارانتی',
        confidence: 0.91,
        retrievalSimilarityScore: 0.91,
        groundingStatus: 'grounded',
        executedTools: ['search_knowledge'],
        abstained: false,
        handoffTriggered: false,
        handoffReason: null,
        promptInjectionDetected: false,
        citations: [],
        providerMode: 'gemini_live_api',
        providerError: null,
        trace: [],
      };
    },
    ttsAdapter: async () => {
      ttsCalls += 1;
      if (ttsCalls === 1) throw new Error('TTS_UPSTREAM_503');
      return { audioBase64Wav: 'UklGRkFB', audioMimeType: 'audio/wav', synthesizedBy: 'gemini_tts' };
    },
  });
  const caller = makeCaller(TENANT_A);

  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'گارانتی چقدر است؟',
        idempotencyKey: 'fi-tts-fail-4',
      }),
    /TTS_UPSTREAM_503/,
  );

  // Verify zero DB writes occurred and ai_completed checkpoint survived
  const rowAfterTtsFail = h.turnIdempotencyTable.get(`${TENANT_A}:${h.sessionId}:fi-tts-fail-4`);
  assert.equal(rowAfterTtsFail?.stage, 'ai_completed');
  assert.equal(rowAfterTtsFail?.irreversible_started, true);
  assert.ok(rowAfterTtsFail?.ai_result_json, 'Durable ai_result_json must be preserved');
  assert.equal(h.counters.abortCount, 0);
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.db.aiRuns.length, 0);
  assert.equal(h.db.usageRecords.length, 0);
  assert.equal(h.db.session.turn_count, 0);

  // Retry resumes from ai_completed checkpoint -> skips AI, runs TTS #2, commits atomically!
  const recovered = await repo.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'گارانتی چقدر است؟',
    idempotencyKey: 'fi-tts-fail-4',
  });
  assert.equal(aiCalls, 1, 'Recovery from ai_completed MUST NOT re-execute external AI model');
  assert.equal(ttsCalls, 2);
  assert.equal(recovered.session.turnCount, 1);
  assert.equal(recovered.session.audioOutputBase64Wav, 'UklGRkFB');
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'customer').length, 1);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'ai_assistant').length, 1);
  assert.equal(h.db.aiRuns.length, 1);
  assert.equal(h.db.usageRecords.length, 1);
  assert.equal(h.turnIdempotencyTable.get(`${TENANT_A}:${h.sessionId}:fi-tts-fail-4`)?.status, 'completed');
});

test('FI-05, FI-06, FI-07, FI-08, FI-09 Failures inside atomic DB finalization (messages, handoff ticket, voice_sessions, usage_records, quota settle) roll back ALL DB writes; retry skips AI & TTS and commits once', async () => {
  const failureSteps: Array<'messages' | 'handoff_ticket' | 'voice_sessions' | 'usage_records' | 'quota_settle'> = [
    'messages',
    'handoff_ticket',
    'voice_sessions',
    'usage_records',
    'quota_settle',
  ];

  for (const step of failureSteps) {
    const h = createStatefulVoiceTurnAtomicHarness({ autoCreateTicketOnHandoff: true });
    let aiCalls = 0;
    let ttsCalls = 0;
    const repo = new SupabaseV1DomainRepository({
      overrideEnv: SUPA_TEST_ENV,
      fetchImpl: h.fetchImpl,
      voiceAiOrchestrator: async (input) => {
        aiCalls += 1;
        return {
          aiRun: {
            id: 'placeholder',
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            queryText: input.queryText,
            normalizedQuery: input.queryText,
            modelUsed: 'deterministic-fallback',
            providerMode: 'policy_guardrail',
            confidence: null,
            retrievalSimilarityScore: 0,
            groundingStatus: 'abstained',
            executedTools: ['search_knowledge'],
            abstained: true,
            handoffTriggered: true,
            handoffReason: 'درخواست مستقیم کارشناس انسانی',
            promptInjectionDetected: false,
            responseText: 'درخواست شما به کارشناس ارجاع شد.',
            citations: [],
            createdTicketId: null,
            latencyMs: 12,
            inputTokens: 0,
            outputTokens: 0,
            providerError: null,
            createdAt: new Date().toISOString(),
          },
          responseText: 'درخواست شما به کارشناس ارجاع شد.',
          confidence: null,
          retrievalSimilarityScore: 0,
          groundingStatus: 'abstained',
          executedTools: ['search_knowledge'],
          abstained: true,
          handoffTriggered: true,
          handoffReason: 'درخواست مستقیم کارشناس انسانی',
          promptInjectionDetected: false,
          citations: [],
          providerMode: 'policy_guardrail',
          providerError: null,
          trace: [],
        };
      },
      ttsAdapter: async () => {
        ttsCalls += 1;
        return { audioBase64Wav: 'UklGRlRU', audioMimeType: 'audio/wav', synthesizedBy: 'gemini_tts' };
      },
    });
    const caller = makeCaller(TENANT_A);

    h.faults.failNextFinalizeStep = step;
    await assert.rejects(
      () =>
        repo.processVoiceTurn(caller, h.sessionId, {
          spokenText: 'لطفاً به کارشناس وصل کنید',
          endSession: step === 'quota_settle',
          idempotencyKey: `fi-atomic-${step}`,
        }),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        (err as { statusCode?: number }).statusCode === 502 &&
        (err as { errorCode?: string }).errorCode === 'SUPABASE_REST_ERROR',
    );

    // Atomic rollback proof: ZERO partial writes anywhere in DB!
    assert.equal(h.db.messages.length, 0, `[${step}] rollback must leave 0 messages`);
    assert.equal(h.db.aiRuns.length, 0, `[${step}] rollback must leave 0 ai_runs`);
    assert.equal(h.db.tickets.length, 0, `[${step}] rollback must leave 0 tickets`);
    assert.equal(h.db.humanHandoffs.length, 0, `[${step}] rollback must leave 0 human_handoffs`);
    assert.equal(h.db.notifications.length, 0, `[${step}] rollback must leave 0 notifications`);
    assert.equal(h.db.usageRecords.length, 0, `[${step}] rollback must leave 0 usage_records`);
    assert.equal(h.db.session.turn_count, 0, `[${step}] rollback must leave turn_count=0`);
    assert.equal(h.db.session.transcript.length, 0, `[${step}] rollback must leave empty transcript`);
    assert.equal(h.counters.abortCount, 0, `[${step}] post-side-effect failure must NOT abort row`);
    assert.equal(
      h.turnIdempotencyTable.get(`${TENANT_A}:${h.sessionId}:fi-atomic-${step}`)?.stage,
      'tts_completed',
      `[${step}] durable tts_completed checkpoint must be preserved`,
    );

    // Retry skips BOTH AI and TTS and commits all DB side effects atomically ONCE
    const res = await repo.processVoiceTurn(caller, h.sessionId, {
      spokenText: 'لطفاً به کارشناس وصل کنید',
      endSession: step === 'quota_settle',
      idempotencyKey: `fi-atomic-${step}`,
    });
    assert.equal(aiCalls, 1, `[${step}] retry must reuse ai_completed checkpoint (aiCalls=1)`);
    assert.equal(ttsCalls, 1, `[${step}] retry must reuse tts_completed checkpoint (ttsCalls=1)`);
    assert.equal(res.session.turnCount, 1);
    assert.equal(h.db.messages.filter((m) => m.sender_type === 'customer').length, 1);
    assert.equal(h.db.messages.filter((m) => m.sender_type === 'ai_assistant').length, 1);
    assert.equal(h.db.aiRuns.length, 1);
    assert.equal(h.db.tickets.length, 1);
    assert.equal(h.db.humanHandoffs.length, 1);
    assert.equal(h.db.notifications.length, 1);
    assert.equal(h.db.usageRecords.length, 1);
    assert.equal(h.db.session.transcript.length, 2);
    if (step === 'quota_settle') {
      assert.equal(h.quotaReservations.get(h.voiceResId)?.status, 'settled');
    }
  }
});

test('FI-10 Failure AFTER finalization commits in DB (lost HTTP response): catch block does NOT corrupt completed row; next retry replays exact committed response with ZERO extra calls', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let aiCalls = 0;
  let ttsCalls = 0;
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceAiOrchestrator: async (input) => {
      aiCalls += 1;
      return {
        aiRun: {
          id: 'placeholder',
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          queryText: input.queryText,
          normalizedQuery: input.queryText,
          modelUsed: 'deterministic-fallback',
          providerMode: 'deterministic_fallback',
          confidence: null,
          retrievalSimilarityScore: 0.7,
          groundingStatus: 'grounded',
          executedTools: ['search_knowledge'],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText: 'پاسخ ثبت‌شده در دیتابیس',
          citations: [],
          createdTicketId: null,
          latencyMs: 5,
          inputTokens: 0,
          outputTokens: 0,
          providerError: null,
          createdAt: new Date().toISOString(),
        },
        responseText: 'پاسخ ثبت‌شده در دیتابیس',
        confidence: null,
        retrievalSimilarityScore: 0.7,
        groundingStatus: 'grounded',
        executedTools: ['search_knowledge'],
        abstained: false,
        handoffTriggered: false,
        handoffReason: null,
        promptInjectionDetected: false,
        citations: [],
        providerMode: 'deterministic_fallback',
        providerError: null,
        trace: [],
      };
    },
    ttsAdapter: async () => {
      ttsCalls += 1;
      return { audioBase64Wav: 'UklGRk9L', audioMimeType: 'audio/wav', synthesizedBy: 'gemini_tts' };
    },
  });
  const caller = makeCaller(TENANT_A);

  h.faults.failNextFinalizeStep = 'lost_http_response_after_commit';
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'وضعیت ارسال قطعات؟',
        idempotencyKey: 'fi-lost-resp-10',
      }),
    /SIMULATED_NETWORK_DROP_AFTER_COMMIT/,
  );

  // DB already committed cleanly!
  assert.equal(h.turnIdempotencyTable.get(`${TENANT_A}:${h.sessionId}:fi-lost-resp-10`)?.status, 'completed');
  assert.equal(h.db.session.turn_count, 1);

  // Retry recovers exact committed result with zero extra AI/TTS/finalize calls
  const replay = await repo.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'وضعیت ارسال قطعات؟',
    idempotencyKey: 'fi-lost-resp-10',
  });
  assert.equal(replay.session.turnCount, 1);
  assert.equal(replay.aiTurn?.responseText, 'پاسخ ثبت‌شده در دیتابیس');
  assert.equal(replay.session.audioOutputBase64Wav, 'UklGRk9L');
  assert.equal(aiCalls, 1);
  assert.equal(ttsCalls, 1);
  assert.equal(h.counters.finalizeCommits, 1);
  assert.equal(h.db.messages.length, 2);
  assert.equal(h.db.usageRecords.length, 1);
});

test('FI-11 & FI-12 Worker crash after AI succeeds + stale worker lease expiry fencing (old worker rejected with 409 VOICE_TURN_LEASE_LOST while recovering worker resumes from ai_completed without re-running AI)', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let aiCalls = 0;
  let ttsCalls = 0;

  let releaseStaleWorker!: () => void;
  const staleWorkerPaused = new Promise<void>((r) => {
    releaseStaleWorker = r;
  });
  let worker1EnteredTts!: () => void;
  const worker1ReachedTts = new Promise<void>((r) => {
    worker1EnteredTts = r;
  });

  const makeWorkerRepo = (pauseOnTts: boolean) =>
    new SupabaseV1DomainRepository({
      overrideEnv: SUPA_TEST_ENV,
      fetchImpl: h.fetchImpl,
      voiceTurnLeaseSeconds: 30,
      voiceAiOrchestrator: async (input) => {
        aiCalls += 1;
        return {
          aiRun: {
            id: 'placeholder',
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            queryText: input.queryText,
            normalizedQuery: input.queryText,
            modelUsed: 'gemini-2.5-flash',
            providerMode: 'gemini_live_api',
            confidence: 0.88,
            retrievalSimilarityScore: 0.88,
            groundingStatus: 'grounded',
            executedTools: ['search_knowledge'],
            abstained: false,
            handoffTriggered: false,
            handoffReason: null,
            promptInjectionDetected: false,
            responseText: 'پاسخ بازیابی‌شده از چک‌پوینت',
            citations: [],
            createdTicketId: null,
            latencyMs: 10,
            inputTokens: 50,
            outputTokens: 30,
            providerError: null,
            createdAt: new Date().toISOString(),
          },
          responseText: 'پاسخ بازیابی‌شده از چک‌پوینت',
          confidence: 0.88,
          retrievalSimilarityScore: 0.88,
          groundingStatus: 'grounded',
          executedTools: ['search_knowledge'],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          citations: [],
          providerMode: 'gemini_live_api',
          providerError: null,
          trace: [],
        };
      },
      ttsAdapter: async () => {
        ttsCalls += 1;
        if (pauseOnTts) {
          worker1EnteredTts();
          await staleWorkerPaused;
        }
        return { audioBase64Wav: 'UklGRlJF', audioMimeType: 'audio/wav', synthesizedBy: 'gemini_tts' };
      },
    });

  const caller = makeCaller(TENANT_A);
  const worker1 = makeWorkerRepo(true);
  const worker2 = makeWorkerRepo(false);

  // Worker 1 executes AI, checkpoints ai_completed, then stalls inside TTS!
  const w1Promise = worker1.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'سوال تست انقضای اجاره',
    idempotencyKey: 'fi-stale-lease-11-12',
  });
  await worker1ReachedTts;

  // Advance DB clock past Worker 1's 30s lease
  h.advanceClockMs(35_000);

  // Worker 2 (separate instance) recovers stale lease at ai_completed -> skips AI, finishes TTS & commits!
  const w2Result = await worker2.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'سوال تست انقضای اجاره',
    idempotencyKey: 'fi-stale-lease-11-12',
  });
  assert.equal(aiCalls, 1, 'Recovering Worker 2 must reuse ai_completed checkpoint without re-calling AI');
  assert.equal(w2Result.session.turnCount, 1);

  // Now stale Worker 1 wakes up and tries to checkpoint/finalize with old lease_token -> fenced with 409!
  releaseStaleWorker();
  await assert.rejects(
    () => w1Promise,
    (e: any) => e?.statusCode === 409 && e?.errorCode === 'VOICE_TURN_LEASE_LOST',
  );

  // Final DB invariants strictly preserved (exact counts = 1)
  assert.equal(h.db.session.turn_count, 1);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'customer').length, 1);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'ai_assistant').length, 1);
  assert.equal(h.db.aiRuns.length, 1);
  assert.equal(h.db.usageRecords.length, 1);
  assert.equal(h.counters.finalizeCommits, 1);
  assert.equal(ttsCalls, 2);
});

test('FI-13 Worker crash mid-AI (stage=ai_executing) and lease expiry transitions row to needs_reconciliation instead of silently firing duplicate model call', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let aiCalls = 0;

  // Seed a crashed worker stuck in ai_executing with an expired lease
  let workerCrashed!: () => void;
  const reachedAi = new Promise<void>((r) => {
    workerCrashed = r;
  });

  const worker1 = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceTurnLeaseSeconds: 30,
    voiceAiOrchestrator: async () => {
      aiCalls += 1;
      workerCrashed();
      // Simulate worker process dying silently (never resolves)
      return new Promise(() => {});
    },
  });

  const worker2 = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceTurnLeaseSeconds: 30,
    voiceAiOrchestrator: async () => {
      aiCalls += 1;
      throw new Error('SHOULD_NEVER_RE_RUN_AI');
    },
  });

  const caller = makeCaller(TENANT_A);
  // Launch worker 1 (intentionally unawaited since process crashed mid-call)
  void worker1.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'پرسش میانی کرش‌شده',
    idempotencyKey: 'fi-crash-mid-ai-13',
  });
  await reachedAi;

  // Lease expires
  h.advanceClockMs(35_000);

  // Worker 2 attempts retry -> PostgreSQL detects expired ai_executing and fails closed to needs_reconciliation
  await assert.rejects(
    () =>
      worker2.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'پرسش میانی کرش‌شده',
        idempotencyKey: 'fi-crash-mid-ai-13',
      }),
    (e: any) => e?.statusCode === 409 && e?.errorCode === 'VOICE_TURN_NEEDS_RECONCILIATION',
  );
  assert.equal(aiCalls, 1, 'Worker 2 MUST NOT silently fire a duplicate AI call after mid-AI crash');
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.db.session.turn_count, 0);
});

test('FI-14 Multi-instance concurrent duplicate with SAME key returns 409 VOICE_TURN_IN_PROGRESS while active, then exact replay once Instance A commits', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let aiCalls = 0;
  let releaseInstanceA!: () => void;
  const holdInstanceA = new Promise<void>((r) => {
    releaseInstanceA = r;
  });
  let instanceAStarted!: () => void;
  const instanceAReachedAi = new Promise<void>((r) => {
    instanceAStarted = r;
  });

  const instanceA = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceTurnInProgressPollAttempts: 2,
    voiceTurnInProgressPollDelayMs: 5,
    voiceAiOrchestrator: async (input) => {
      aiCalls += 1;
      instanceAStarted();
      await holdInstanceA;
      return {
        aiRun: {
          id: 'placeholder',
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          queryText: input.queryText,
          normalizedQuery: input.queryText,
          modelUsed: 'deterministic-fallback',
          providerMode: 'deterministic_fallback',
          confidence: null,
          retrievalSimilarityScore: 0.8,
          groundingStatus: 'grounded',
          executedTools: ['search_knowledge'],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText: 'پاسخ چندنمونه‌ای هماهنگ',
          citations: [],
          createdTicketId: null,
          latencyMs: 10,
          inputTokens: 0,
          outputTokens: 0,
          providerError: null,
          createdAt: new Date().toISOString(),
        },
        responseText: 'پاسخ چندنمونه‌ای هماهنگ',
        confidence: null,
        retrievalSimilarityScore: 0.8,
        groundingStatus: 'grounded',
        executedTools: ['search_knowledge'],
        abstained: false,
        handoffTriggered: false,
        handoffReason: null,
        promptInjectionDetected: false,
        citations: [],
        providerMode: 'deterministic_fallback',
        providerError: null,
        trace: [],
      };
    },
  });

  // Separate repository instance = separate serverless instance (does NOT share voiceTurnInFlight!)
  const instanceB = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceTurnInProgressPollAttempts: 2,
    voiceTurnInProgressPollDelayMs: 5,
  });

  const caller = makeCaller(TENANT_A);
  const pA = instanceA.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'پرسش هم‌زمان دو نمونه',
    idempotencyKey: 'fi-multi-inst-14',
  });
  await instanceAReachedAi;

  // Instance B polls briefly, then returns 409 VOICE_TURN_IN_PROGRESS
  await assert.rejects(
    () =>
      instanceB.processVoiceTurn(caller, h.sessionId, {
        spokenText: 'پرسش هم‌زمان دو نمونه',
        idempotencyKey: 'fi-multi-inst-14',
      }),
    (e: any) => e?.statusCode === 409 && e?.errorCode === 'VOICE_TURN_IN_PROGRESS',
  );

  releaseInstanceA();
  const resA = await pA;
  assert.equal(resA.session.turnCount, 1);

  // Once Instance A commits, Instance B retries and gets exact replay
  const resB = await instanceB.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'پرسش هم‌زمان دو نمونه',
    idempotencyKey: 'fi-multi-inst-14',
  });
  assert.equal(resB.session.turnCount, 1);
  assert.equal(resB.aiTurn?.responseText, resA.aiTurn?.responseText);
  assert.equal(aiCalls, 1);
  assert.equal(h.db.messages.length, 2);
  assert.equal(h.db.usageRecords.length, 1);
});

test('FI-15 Concurrent turns with TWO DIFFERENT keys on the SAME voice session serialize cleanly at finalization with ZERO transcript or turnCount overwrites', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  const makeInstance = () =>
    new SupabaseV1DomainRepository({
      overrideEnv: SUPA_TEST_ENV,
      fetchImpl: h.fetchImpl,
      ttsAdapter: async () => ({
        audioBase64Wav: 'UklGRjE1',
        audioMimeType: 'audio/wav',
        synthesizedBy: 'gemini_tts',
      }),
    });

  const inst1 = makeInstance();
  const inst2 = makeInstance();
  const caller = makeCaller(TENANT_A);

  // Both instances start concurrently against turn_count=0 with two distinct keys
  const [r1, r2] = await Promise.all([
    inst1.processVoiceTurn(caller, h.sessionId, {
      spokenText: 'پرسش اول هم‌زمان',
      idempotencyKey: 'fi-same-sess-key-A',
    }),
    inst2.processVoiceTurn(caller, h.sessionId, {
      spokenText: 'پرسش دوم هم‌زمان',
      idempotencyKey: 'fi-same-sess-key-B',
    }),
  ]);

  assert.ok(r1.session.turnCount >= 1 && r2.session.turnCount >= 1);
  assert.equal(h.db.session.turn_count, 2, 'Both distinct turns MUST increment turn_count to 2');
  assert.equal(h.db.session.transcript.length, 4, 'Both customer+AI turn pairs (4 entries) must survive in transcript');
  assert.ok(h.db.session.transcript.some((e) => e.text === 'پرسش اول هم‌زمان'));
  assert.ok(h.db.session.transcript.some((e) => e.text === 'پرسش دوم هم‌زمان'));
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'customer').length, 2);
  assert.equal(h.db.messages.filter((m) => m.sender_type === 'ai_assistant').length, 2);
  assert.equal(h.db.aiRuns.length, 2);
  assert.equal(h.db.usageRecords.length, 2);
});

test('FI-16 Session termination (endSession: true) racing with an active spoken turn fails the late spoken turn closed with 409 VOICE_SESSION_ALREADY_COMPLETED and ZERO partial writes', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let spokenTurnPaused!: () => void;
  const resumeSpokenTurn = new Promise<void>((r) => {
    spokenTurnPaused = r;
  });
  let spokenEnteredAi!: () => void;
  const spokenReachedAi = new Promise<void>((r) => {
    spokenEnteredAi = r;
  });

  const instSpoken = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceAiOrchestrator: async (input) => {
      spokenEnteredAi();
      await resumeSpokenTurn;
      return {
        aiRun: {
          id: 'placeholder',
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          queryText: input.queryText,
          normalizedQuery: input.queryText,
          modelUsed: 'deterministic-fallback',
          providerMode: 'deterministic_fallback',
          confidence: null,
          retrievalSimilarityScore: 0.7,
          groundingStatus: 'grounded',
          executedTools: ['search_knowledge'],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText: 'پاسخ نوبت دیرهنگام',
          citations: [],
          createdTicketId: null,
          latencyMs: 5,
          inputTokens: 0,
          outputTokens: 0,
          providerError: null,
          createdAt: new Date().toISOString(),
        },
        responseText: 'پاسخ نوبت دیرهنگام',
        confidence: null,
        retrievalSimilarityScore: 0.7,
        groundingStatus: 'grounded',
        executedTools: ['search_knowledge'],
        abstained: false,
        handoffTriggered: false,
        handoffReason: null,
        promptInjectionDetected: false,
        citations: [],
        providerMode: 'deterministic_fallback',
        providerError: null,
        trace: [],
      };
    },
  });
  const instEnd = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
  });

  const caller = makeCaller(TENANT_A);
  const spokenPromise = instSpoken.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'نوبت در حال اجرا حین اتمام نشست',
    idempotencyKey: 'fi-race-spoken-16',
  });
  await spokenReachedAi;

  // Concurrent endSession commits first
  const endRes = await instEnd.processVoiceTurn(caller, h.sessionId, {
    endSession: true,
    idempotencyKey: 'fi-race-end-16',
  });
  assert.equal(endRes.session.status, 'completed');
  assert.equal(h.quotaReservations.get(h.voiceResId)?.status, 'settled');

  // Now the late spoken turn finishes AI/TTS and attempts atomic finalization -> fails closed!
  spokenTurnPaused();
  await assert.rejects(
    () => spokenPromise,
    (e: any) => e?.statusCode === 409 && e?.errorCode === 'VOICE_SESSION_ALREADY_COMPLETED',
  );
  assert.equal(h.db.session.status, 'completed');
  assert.equal(h.db.session.turn_count, 0);
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.db.usageRecords.length, 0);
});

test('FI-17 Privacy deletion racing with an active voice turn purges turn checkpoints and fences the in-flight worker with 409 VOICE_TURN_LEASE_LOST (ZERO resurrected PII)', async () => {
  const h = createStatefulVoiceTurnAtomicHarness();
  let resumeTurn!: () => void;
  const holdTurn = new Promise<void>((r) => {
    resumeTurn = r;
  });
  let reachedAi!: () => void;
  const aiStarted = new Promise<void>((r) => {
    reachedAi = r;
  });

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: SUPA_TEST_ENV,
    fetchImpl: h.fetchImpl,
    voiceAiOrchestrator: async (input) => {
      reachedAi();
      await holdTurn;
      return {
        aiRun: {
          id: 'placeholder',
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          queryText: input.queryText,
          normalizedQuery: input.queryText,
          modelUsed: 'deterministic-fallback',
          providerMode: 'deterministic_fallback',
          confidence: null,
          retrievalSimilarityScore: 0.7,
          groundingStatus: 'grounded',
          executedTools: ['search_knowledge'],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText: 'متن محرمانه مشتری که نباید بازگردد',
          citations: [],
          createdTicketId: null,
          latencyMs: 5,
          inputTokens: 0,
          outputTokens: 0,
          providerError: null,
          createdAt: new Date().toISOString(),
        },
        responseText: 'متن محرمانه مشتری که نباید بازگردد',
        confidence: null,
        retrievalSimilarityScore: 0.7,
        groundingStatus: 'grounded',
        executedTools: ['search_knowledge'],
        abstained: false,
        handoffTriggered: false,
        handoffReason: null,
        promptInjectionDetected: false,
        citations: [],
        providerMode: 'deterministic_fallback',
        providerError: null,
        trace: [],
      };
    },
  });

  const caller = makeCaller(TENANT_A);
  const turnPromise = repo.processVoiceTurn(caller, h.sessionId, {
    spokenText: 'شماره ملی من ۱۲۳۴۵۶۷۸۹۰ است',
    idempotencyKey: 'fi-privacy-race-17',
  });
  await aiStarted;

  // Privacy deletion completes while turn is in flight: redacts voice_sessions and deletes private.voice_turn_idempotency!
  h.simulatePrivacyDeletion();
  assert.equal(h.turnIdempotencyTable.size, 0, 'Privacy deletion must purge active voice_turn_idempotency checkpoint');

  // Active turn resumes and tries to checkpoint ai_completed -> fenced immediately with 409 VOICE_TURN_LEASE_LOST!
  resumeTurn();
  await assert.rejects(
    () => turnPromise,
    (e: any) => e?.statusCode === 409 && e?.errorCode === 'VOICE_TURN_LEASE_LOST',
  );

  // Verify ZERO PII resurrected into voice_sessions, messages, ai_runs, or voice_turn_idempotency
  assert.equal(h.db.session.status, 'completed');
  assert.equal(h.db.session.transcript.length, 0);
  assert.equal(h.db.messages.length, 0);
  assert.equal(h.db.aiRuns.length, 0);
  assert.equal(h.turnIdempotencyTable.size, 0);
});

test('P1-04.3 HTTP API voice-turn idempotency (/api/v1/voice/turns & /api/v1/portal/voice/turns): replay, 409 conflict, coalescing, pre-commit retry safety, and cross-customer isolation', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const SANDBOX_ENV = {
    NODE_ENV: 'test',
    RADMUX_ENABLE_V1_SANDBOX: 'true',
  };

  const portalCustAHeaders = {
    authorization:
      'Bearer portal_test_token_tenant-arasb-001__cust-arasb-101__portal-acc-arasb-101',
  };
  const portalCustBHeaders = {
    authorization:
      'Bearer portal_test_token_tenant-arasb-001__cust-arasb-102__portal-acc-arasb-102',
  };

  // Start portal voice session for Customer A (creates canonical linked conversation)
  const startRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: { ...portalCustAHeaders, 'idempotency-key': 'http-turn-suite-start-1' },
      body: { connectionMode: 'partial_text_relay' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(startRes.statusCode, 201);
  const sessionId = (startRes.body as any).session.id;
  const conversationId = (startRes.body as any).session.conversationId;
  assert.ok(conversationId);

  // 1. Pre-commit 400 EMPTY_VOICE_INPUT does NOT poison the Idempotency-Key
  const emptyRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-1' },
      body: { sessionId, spokenText: '' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(emptyRes.statusCode, 400);
  assert.equal((emptyRes.body as any).code, 'EMPTY_VOICE_INPUT');

  // 2. Concurrent identical turn requests with the same key coalesce into ONE turn & ONE message pair
  const [tr1, tr2, tr3] = await Promise.all([
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/portal/voice/turns',
        headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-1' },
        body: { sessionId, spokenText: 'لطفاً خدمات پس از فروش را توضیح دهید' },
      },
      { repo, env: SANDBOX_ENV },
    ),
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/portal/voice/turns',
        headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-1' },
        body: { sessionId, spokenText: 'لطفاً خدمات پس از فروش را توضیح دهید' },
      },
      { repo, env: SANDBOX_ENV },
    ),
    evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/portal/voice/turns',
        headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-1' },
        body: { sessionId, spokenText: 'لطفاً خدمات پس از فروش را توضیح دهید' },
      },
      { repo, env: SANDBOX_ENV },
    ),
  ]);
  assert.equal(tr1.statusCode, 200);
  assert.equal(tr2.statusCode, 200);
  assert.equal(tr3.statusCode, 200);
  assert.equal((tr1.body as any).session.turnCount, 1);
  assert.equal((tr2.body as any).session.turnCount, 1);
  assert.equal((tr3.body as any).session.turnCount, 1);
  assert.equal((tr2.body as any).aiTurn.responseText, (tr1.body as any).aiTurn.responseText);

  // Verify zero duplicate customer/AI messages in canonical conversation
  const convRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalCustAHeaders },
    { repo, env: SANDBOX_ENV },
  );
  const conv = (convRes.body as any).conversations.find((c: any) => c.id === conversationId);
  assert.equal(
    conv.messages.filter((m: any) => m.body.includes('خدمات پس از فروش')).length,
    1,
    'Identical turn retries must create ZERO duplicate customer messages',
  );

  // 3. Same key + different spokenText -> HTTP 409 IDEMPOTENCY_CONFLICT
  const conflictTurn = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-1' },
      body: { sessionId, spokenText: 'متن متفاوت برای تست تعارض' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(conflictTurn.statusCode, 409);
  assert.equal((conflictTurn.body as any).code, 'IDEMPOTENCY_CONFLICT');

  // 4. Cross-customer ownership isolation -> Customer B cannot submit or replay Customer A's session/key
  const crossCustTurn = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalCustBHeaders, 'idempotency-key': 'http-portal-turn-1' },
      body: { sessionId, spokenText: 'لطفاً خدمات پس از فروش را توضیح دهید' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(crossCustTurn.statusCode, 403);
  assert.equal((crossCustTurn.body as any).code, 'CUSTOMER_OWNERSHIP_VIOLATION');

  // 5. Lost-response retry of endSession: true turn returns 200; new key after completion returns 409
  const endTurn1 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-end-1' },
      body: { sessionId, spokenText: 'سپاسگزارم، خداحافظ', endSession: true },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(endTurn1.statusCode, 200);
  assert.equal((endTurn1.body as any).session.status, 'completed');

  const endTurnRetry = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-end-1' },
      body: { sessionId, spokenText: 'سپاسگزارم، خداحافظ', endSession: true },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(endTurnRetry.statusCode, 200);
  assert.equal((endTurnRetry.body as any).session.turnCount, (endTurn1.body as any).session.turnCount);

  const afterCompleted = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { ...portalCustAHeaders, 'idempotency-key': 'http-portal-turn-after-end' },
      body: { sessionId, spokenText: 'پیام پس از اتمام' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(afterCompleted.statusCode, 409);
  assert.equal((afterCompleted.body as any).code, 'VOICE_SESSION_ALREADY_COMPLETED');
});
