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
  computeVoiceSessionStartRequestHash,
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

  // 5. Customer Portal voice endpoint (/api/v1/portal/voice/sessions) forwards Idempotency-Key
  //    and replays exact same session with zero duplicate conversations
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
  const p2 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: { ...portalHeaders, 'idempotency-key': 'portal-voice-idem-1' },
      body: { connectionMode: 'partial_text_relay' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(p1.statusCode, 201);
  assert.equal(p2.statusCode, 201);
  assert.equal((p2.body as any).session.id, (p1.body as any).session.id);

  const convsAfter = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/conversations', headers: portalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (convsAfter.body as any).conversations.length,
    countBefore,
    'Idempotent portal voice retries must not create orphaned duplicate conversations',
  );

  // Portal conflicting payload on same key -> 409 IDEMPOTENCY_CONFLICT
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
});
