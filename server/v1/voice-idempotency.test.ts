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
  let rpcCount = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};

    if (url.includes('/rest/v1/rpc/radmux_start_portal_voice_session_idempotent')) {
      rpcCount += 1;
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

test('P1-04.2 SupabaseV1DomainRepository durable voice-turn idempotency: replay, conflict 409, concurrent coalescing, lost-response endSession recovery, pre-commit abort & customer message persistence', async () => {
  const sessionId = '00000000-0000-4000-8000-000000009001';
  const conversationId = '00000000-0000-4000-8000-000000009002';
  const startedAt = new Date(Date.now() - 25_000).toISOString();

  const turnIdempotencyTable = new Map<
    string,
    { request_hash: string; status: 'in_progress' | 'completed'; lease_token: string | null; response_json: any }
  >();
  const insertedMessages: any[] = [];
  const usageRecords: any[] = [];
  let extendCount = 0;
  let aiRunCount = 0;
  let abortCount = 0;
  let sessionState: any = {
    id: sessionId,
    tenant_id: TENANT_A,
    conversation_id: conversationId,
    customer_name: 'مشتری صوتی',
    customer_phone: '09120000000',
    direction: 'web_rtc',
    status: 'active',
    model_used: 'gemini-3.8-live',
    connection_mode: 'partial_text_relay',
    implementation_status: 'PARTIAL',
    turn_count: 0,
    duration_seconds: 0,
    transcript: [],
    detected_entities: [],
    grounded_citations: [],
    started_at: startedAt,
    ended_at: null,
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;

    if (url.includes('/rest/v1/rpc/radmux_begin_voice_turn_idempotency')) {
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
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
            JSON.stringify([{ result_json: { outcome: 'replay', response_json: existing.response_json } }]),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify([{ result_json: { outcome: 'in_progress' } }]), { status: 200 });
      }
      const lease = `lease-${turnIdempotencyTable.size + 1}`;
      turnIdempotencyTable.set(key, {
        request_hash: body.p_request_hash,
        status: 'in_progress',
        lease_token: lease,
        response_json: null,
      });
      return new Response(
        JSON.stringify([{ result_json: { outcome: 'acquired', lease_token: lease } }]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_complete_voice_turn_idempotency')) {
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
      const row = turnIdempotencyTable.get(key);
      if (row) {
        row.status = 'completed';
        row.lease_token = null;
        row.response_json = body.p_response_json;
      }
      return new Response(
        JSON.stringify([{ result_json: { status: 'completed', completed_at: new Date().toISOString() } }]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_abort_voice_turn_idempotency')) {
      abortCount += 1;
      const key = `${body.p_tenant_id}:${body.p_voice_session_id}:${body.p_idempotency_key}`;
      const row = turnIdempotencyTable.get(key);
      if (row && row.status === 'in_progress' && row.lease_token === body.p_lease_token) {
        turnIdempotencyTable.delete(key);
      }
      return new Response(JSON.stringify([{ result_json: { aborted: true } }]), { status: 200 });
    }

    if (url.includes('/rest/v1/rpc/radmux_find_active_quota_reservation')) {
      return new Response(
        JSON.stringify([
          {
            reservation_json: {
              reservation_id: 'voice-res-turn-1',
              reserved_amount: 1,
              expires_at: new Date(Date.now() + 180_000).toISOString(),
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_extend_tenant_quota')) {
      extendCount += 1;
      return new Response(
        JSON.stringify([
          { reservation_json: { reservation_id: 'voice-res-turn-1', reserved_amount: 1, idempotent_replay: false } },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      aiRunCount += 1;
      return new Response(
        JSON.stringify([
          {
            reservation_json: {
              reservation_id: `ai-res-${aiRunCount}`,
              status: 'reserved',
              reserved_amount: 1,
              idempotent_replay: false,
            },
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/radmux_settle_tenant_quota')) {
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: body.p_reservation_id, status: 'settled' } }]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/voice_sessions?id=eq.') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify([sessionState]), { status: 200 });
    }

    if (url.includes('/rest/v1/voice_sessions?id=eq.') && init?.method === 'PATCH') {
      sessionState = {
        ...sessionState,
        status: body.status,
        turn_count: body.turn_count ?? sessionState.turn_count,
        duration_seconds: body.duration_seconds ?? sessionState.duration_seconds,
        transcript: body.transcript ?? sessionState.transcript,
        grounded_citations: body.grounded_citations ?? sessionState.grounded_citations,
        ended_at: body.ended_at ?? sessionState.ended_at,
      };
      return new Response(JSON.stringify([sessionState]), { status: 200 });
    }

    if (url.includes('/rest/v1/messages') && init?.method === 'POST') {
      insertedMessages.push(body);
      return new Response(JSON.stringify([body]), { status: 201 });
    }

    if (url.includes('/rest/v1/usage_records') && init?.method === 'POST') {
      usageRecords.push(body);
      return new Response(JSON.stringify([body]), { status: 201 });
    }

    if (url.includes('/rest/v1/assistant_configurations')) {
      return new Response(
        JSON.stringify([
          {
            tenant_id: TENANT_A,
            assistant_name: 'دستیار',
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
            auto_create_ticket_on_handoff: false,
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

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl,
  });

  const caller = makeCaller(TENANT_A);

  // 1. Pre-commit failure (empty input) aborts lease cleanly with zero quota/AI/message side effects
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, sessionId, {
        spokenText: '   ',
        idempotencyKey: 'supa-turn-retryable-1',
      }),
    (err: any) => err?.statusCode === 400 && err?.errorCode === 'EMPTY_VOICE_INPUT',
  );
  assert.equal(abortCount, 1, 'Pre-commit failure must abort the in_progress turn idempotency lease');
  assert.equal(extendCount, 0, 'Pre-commit failure must consume zero voice quota');
  assert.equal(insertedMessages.length, 0, 'Pre-commit failure must insert zero messages');

  // 2. Retrying with the SAME key and valid payload now succeeds, persists customer + AI messages, and commits
  const [t1, t2] = await Promise.all([
    repo.processVoiceTurn(caller, sessionId, {
      spokenText: 'سلام، درباره مشخصات کشنده توضیح دهید',
      idempotencyKey: 'supa-turn-retryable-1',
    }),
    repo.processVoiceTurn(caller, sessionId, {
      spokenText: 'سلام، درباره مشخصات کشنده توضیح دهید',
      idempotencyKey: 'supa-turn-retryable-1',
    }),
  ]);
  assert.equal(t2.session.turnCount, 1);
  assert.equal(t1.session.turnCount, 1);
  assert.equal(t2.aiTurn?.responseText, t1.aiTurn?.responseText);
  assert.equal(extendCount, 1, 'Concurrent identical voice turn must extend quota once');
  assert.equal(aiRunCount, 1, 'Concurrent identical voice turn must execute AI once');
  assert.equal(usageRecords.length, 1, 'Usage record must be written once');
  const customerMsgs = insertedMessages.filter((m) => m.sender_type === 'customer');
  assert.equal(customerMsgs.length, 1, 'Customer spoken message must be persisted once in canonical conversation');

  // 3. Sequential identical replay -> zero extra quota, zero extra AI runs, zero extra messages
  const t3 = await repo.processVoiceTurn(caller, sessionId, {
    spokenText: 'سلام، درباره مشخصات کشنده توضیح دهید',
    idempotencyKey: 'supa-turn-retryable-1',
  });
  assert.equal(t3.session.turnCount, 1);
  assert.equal(extendCount, 1);
  assert.equal(aiRunCount, 1);
  assert.equal(usageRecords.length, 1);
  assert.equal(insertedMessages.filter((m) => m.sender_type === 'customer').length, 1);

  // 4. Same key + different spokenText -> 409 IDEMPOTENCY_CONFLICT
  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, sessionId, {
        spokenText: 'سوال کاملاً متفاوت',
        idempotencyKey: 'supa-turn-retryable-1',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'IDEMPOTENCY_CONFLICT',
  );

  // 5. Lost-response recovery on an endSession: true spoken turn:
  //    First call commits and marks session completed; identical retry recovers committed result;
  //    a NEW key on the completed session fails closed with 409 VOICE_SESSION_ALREADY_COMPLETED.
  const endTurn1 = await repo.processVoiceTurn(caller, sessionId, {
    spokenText: 'ممنون، مکالمه تمام است',
    endSession: true,
    idempotencyKey: 'supa-turn-end-1',
  });
  assert.equal(endTurn1.session.status, 'completed');
  assert.equal(endTurn1.session.turnCount, 2);

  const endTurnReplay = await repo.processVoiceTurn(caller, sessionId, {
    spokenText: 'ممنون، مکالمه تمام است',
    endSession: true,
    idempotencyKey: 'supa-turn-end-1',
  });
  assert.equal(endTurnReplay.session.status, 'completed');
  assert.equal(endTurnReplay.session.turnCount, 2);
  assert.equal(usageRecords.length, 2, 'Replay of endSession turn must NOT duplicate usage_records');

  await assert.rejects(
    () =>
      repo.processVoiceTurn(caller, sessionId, {
        spokenText: 'نوبت جدید پس از اتمام',
        idempotencyKey: 'supa-turn-after-end-2',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'VOICE_SESSION_ALREADY_COMPLETED',
  );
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
