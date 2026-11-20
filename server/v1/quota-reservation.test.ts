import assert from 'node:assert/strict';
import test from 'node:test';
import { ROLE_PERMISSION_MATRIX, SupabaseV1DomainRepository } from './domain-repository';
import type { V1CallerContext } from './types';

function makeCaller(): V1CallerContext {
  return {
    tenantId: '00000000-0000-4000-8000-000000000001',
    appUserId: '00000000-0000-4000-8000-000000000201',
    firebaseUid: 'fb-quota-test',
    firebaseIdToken: 'firebase.user.jwt',
    email: 'owner@arasbdiesel.com',
    displayName: 'مدیر',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
  };
}

test('P0.2 Atomic quota reservation: createConversation reserves once (no double reservation) and settles on success', async () => {
  const rpcLog: Array<{ rpc: string; body: any }> = [];
  const nowIso = '2026-11-19T12:00:00.000Z';

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;

    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      rpcLog.push({ rpc: 'reserve', body });
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: 'res-uuid-1', status: 'reserved', idempotent_replay: false } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_settle_tenant_quota')) {
      rpcLog.push({ rpc: 'settle', body });
      return new Response(JSON.stringify([{ reservation_json: { reservation_id: 'res-uuid-1', status: 'settled' } }]), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/radmux_release_tenant_quota')) {
      rpcLog.push({ rpc: 'release', body });
      return new Response(JSON.stringify([{ reservation_json: { reservation_id: 'res-uuid-1', status: 'released' } }]), { status: 200 });
    }
    if (url.includes('/rest/v1/conversations?id=eq.')) {
      return new Response(
        JSON.stringify([{
          id: 'conv-1',
          tenant_id: '00000000-0000-4000-8000-000000000001',
          customer_name: 'مشتری تست',
          subject: 'سوال فنی',
          channel: 'web_chat',
          status: 'ai_handling',
          priority: 'medium',
          ai_handled: true,
          created_at: nowIso,
          updated_at: nowIso,
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/assistant_configurations')) {
      return new Response(
        JSON.stringify([{
          tenant_id: '00000000-0000-4000-8000-000000000001',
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
          updated_at: nowIso,
        }]),
        { status: 200 },
      );
    }
    if (init?.method === 'GET' || !init?.method) {
      return new Response('[]', { status: 200 });
    }
    return new Response(JSON.stringify([{ id: 'row-1', created_at: nowIso, updated_at: nowIso }]), { status: 201 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl: mockFetch,
  });

  await repo.createConversation(makeCaller(), {
    customerName: 'مشتری تست',
    subject: 'سوال فنی',
    channel: 'web_chat',
    initialMessage: 'قدرت موتور چقدر است؟',
    autoAiReply: true,
  });

  const reserves = rpcLog.filter((e) => e.rpc === 'reserve');
  const settles = rpcLog.filter((e) => e.rpc === 'settle');
  const releases = rpcLog.filter((e) => e.rpc === 'release');
  assert.equal(reserves.length, 1, 'createConversation must reserve quota exactly once even with autoAiReply=true');
  assert.equal(settles.length, 1);
  assert.equal(releases.length, 0);
});

test('P0.2 Atomic quota reservation: releases reserved capacity when downstream provider/write fails', async () => {
  const rpcLog: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      rpcLog.push('reserve');
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: 'res-uuid-fail', status: 'reserved' } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_release_tenant_quota')) {
      rpcLog.push('release');
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: 'res-uuid-fail', status: 'released' } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/assistant_configurations')) {
      return new Response('upstream failure', { status: 503 });
    }
    return new Response('[]', { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl: mockFetch,
  });

  await assert.rejects(() => repo.runAiAssistantQuery(makeCaller(), { queryText: 'سلام' }));
  assert.deepEqual(rpcLog, ['reserve', 'release']);
});

test('P0.2 Atomic quota reservation: maps QUOTA_EXCEEDED and SUBSCRIPTION_PERIOD_EXPIRED RPC errors to 402', async () => {
  const makeRepoWithRpcError = (errBody: string) =>
    new SupabaseV1DomainRepository({
      overrideEnv: {
        SUPABASE_URL: 'https://mock.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
        SUPABASE_PUBLISHABLE_KEY: 'pub-key',
      },
      fetchImpl: async () => new Response(JSON.stringify({ code: 'P0001', message: errBody }), { status: 400 }),
    });

  await assert.rejects(
    () => makeRepoWithRpcError('QUOTA_EXCEEDED:ai_runs:5000:5000').runAiAssistantQuery(makeCaller(), { queryText: 'تست' }),
    (err: any) => err?.statusCode === 402 && err?.errorCode === 'QUOTA_EXCEEDED',
  );

  await assert.rejects(
    () => makeRepoWithRpcError('SUBSCRIPTION_PERIOD_EXPIRED').runAiAssistantQuery(makeCaller(), { queryText: 'تست' }),
    (err: any) => err?.statusCode === 402 && err?.errorCode === 'SUBSCRIPTION_PERIOD_EXPIRED',
  );
});

test('P0.2 Phase 2.5 Voice-minute quota lifecycle: atomic start RPC (no premature settle), mid-session extend, cap block, actual duration settle, and idempotent endSession replay', async () => {
  const rpcCalls: Array<{ rpc: string; body: any }> = [];
  const startedAt = new Date(Date.now() - 135_000).toISOString(); // 2.25 minutes elapsed
  let activeReservedAmount = 1;
  let blockNextExtend = false;
  let voiceSessionId = '';
  let sessionStatus: 'active' | 'completed' = 'active';
  let settledDurationSeconds = 135;
  let patchCalls = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;

    if (url.includes('/rest/v1/rpc/radmux_start_voice_session_idempotent')) {
      rpcCalls.push({ rpc: 'start_voice_idempotent', body });
      voiceSessionId = body.p_session_id;
      return new Response(
        JSON.stringify([
          {
            result_json: {
              idempotent_replay: false,
              session: {
                id: voiceSessionId,
                tenant_id: body.p_tenant_id,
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
                started_at: startedAt,
                ended_at: null,
              },
              reservation: {
                reservation_id: 'voice-res-1',
                status: 'reserved',
                reserved_amount: 1,
                resource_id: voiceSessionId,
                idempotent_replay: false,
              },
            },
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_begin_voice_turn_idempotency')) {
      rpcCalls.push({ rpc: 'begin_voice_turn', body });
      return new Response(
        JSON.stringify([{ result_json: { outcome: 'acquired', lease_token: 'turn-lease-1', stage: 'validating', irreversible_started: false } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_checkpoint_voice_turn')) {
      rpcCalls.push({ rpc: 'checkpoint_voice_turn', body });
      return new Response(
        JSON.stringify([{ result_json: { status: 'in_progress', stage: body.p_stage, irreversible_started: true } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_renew_voice_turn_lease')) {
      rpcCalls.push({ rpc: 'renew_voice_turn', body });
      return new Response(
        JSON.stringify([{ result_json: { renewed: true, lease_renewals: 1 } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_finalize_voice_turn_atomic')) {
      rpcCalls.push({ rpc: 'finalize_voice_turn', body });
      const payload = body.p_payload ?? {};
      const wasCompleted = sessionStatus === 'completed';
      if (!wasCompleted) {
        patchCalls += 1;
        if (payload.end_session_only || payload.end_session) {
          sessionStatus = 'completed';
          settledDurationSeconds = payload.duration_seconds ?? settledDurationSeconds;
        }
      }
      if ((payload.end_session_only || payload.end_session) && payload.voice_reservation_id && !wasCompleted) {
        rpcCalls.push({
          rpc: 'settle',
          body: {
            p_reservation_id: payload.voice_reservation_id,
            p_actual_amount: Number((settledDurationSeconds / 60).toFixed(3)),
          },
        });
      }
      if (payload.ai_reservation_id) {
        rpcCalls.push({
          rpc: 'settle',
          body: { p_reservation_id: payload.ai_reservation_id, p_actual_amount: 1 },
        });
      }
      const sessionRow = {
        id: voiceSessionId,
        tenant_id: '00000000-0000-4000-8000-000000000001',
        customer_name: 'مشتری صوتی',
        customer_phone: '09120000000',
        direction: 'web_rtc',
        status: sessionStatus,
        model_used: 'gemini-3.8-live',
        connection_mode: 'partial_text_relay',
        implementation_status: 'PARTIAL',
        turn_count: payload.end_session_only ? 1 : 2,
        duration_seconds: settledDurationSeconds,
        transcript: payload.end_session_only ? [] : [payload.customer_turn_entry, payload.ai_turn_entry],
        detected_entities: [],
        grounded_citations: [],
        started_at: startedAt,
        ended_at: sessionStatus === 'completed' ? new Date().toISOString() : null,
      };
      return new Response(
        JSON.stringify([{
          result_json: {
            idempotent_replay: false,
            session: sessionRow,
            response_json: {
              session_row: sessionRow,
              ai_turn: payload.ai_turn_snapshot ?? null,
              audio_output_base64_wav: payload.audio_output_base64_wav ?? null,
              audio_mime_type: payload.audio_mime_type ?? 'audio/wav',
            },
          },
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_complete_voice_turn_idempotency')) {
      rpcCalls.push({ rpc: 'complete_voice_turn', body });
      return new Response(
        JSON.stringify([{ result_json: { status: 'completed', completed_at: new Date().toISOString() } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_abort_voice_turn_idempotency')) {
      rpcCalls.push({ rpc: 'abort_voice_turn', body });
      return new Response(
        JSON.stringify([{ result_json: { aborted: true } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      rpcCalls.push({ rpc: 'reserve', body });
      const resId = body.p_metric === 'voice_minutes' ? 'voice-res-fallback' : `ai-res-${rpcCalls.length}`;
      return new Response(
        JSON.stringify([{
          reservation_json: {
            reservation_id: resId,
            status: 'reserved',
            reserved_amount: body.p_amount,
            idempotent_replay: false,
          },
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_find_active_quota_reservation')) {
      rpcCalls.push({ rpc: 'find_active', body });
      if (sessionStatus === 'completed') {
        return new Response('[]', { status: 200 });
      }
      return new Response(
        JSON.stringify([{
          reservation_json: {
            reservation_id: 'voice-res-1',
            reserved_amount: activeReservedAmount,
            expires_at: new Date(Date.now() + 120_000).toISOString(),
          },
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_extend_tenant_quota')) {
      rpcCalls.push({ rpc: 'extend', body });
      if (blockNextExtend) {
        return new Response(
          JSON.stringify({ code: 'P0001', message: 'QUOTA_EXCEEDED:voice_minutes:3:3' }),
          { status: 400 },
        );
      }
      activeReservedAmount += Number(body.p_additional_amount ?? 0);
      return new Response(
        JSON.stringify([{
          reservation_json: {
            reservation_id: 'voice-res-1',
            reserved_amount: activeReservedAmount,
            idempotent_replay: false,
          },
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_settle_tenant_quota')) {
      rpcCalls.push({ rpc: 'settle', body });
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: body.p_reservation_id, status: 'settled', settled_amount: body.p_actual_amount } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/voice_sessions?id=eq.') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify([{
          id: voiceSessionId,
          tenant_id: '00000000-0000-4000-8000-000000000001',
          customer_name: 'مشتری صوتی',
          customer_phone: '09120000000',
          direction: 'web_rtc',
          status: sessionStatus,
          model_used: 'gemini-3.8-live',
          connection_mode: 'partial_text_relay',
          implementation_status: 'PARTIAL',
          turn_count: 1,
          duration_seconds: settledDurationSeconds,
          transcript: [],
          detected_entities: [],
          grounded_citations: [],
          started_at: startedAt,
          ended_at: sessionStatus === 'completed' ? new Date().toISOString() : null,
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/voice_sessions?id=eq.') && init?.method === 'PATCH') {
      patchCalls += 1;
      if (body.status === 'completed') {
        sessionStatus = 'completed';
        settledDurationSeconds = body.duration_seconds;
      }
      return new Response(
        JSON.stringify([{
          id: voiceSessionId,
          tenant_id: '00000000-0000-4000-8000-000000000001',
          customer_name: 'مشتری صوتی',
          status: body.status,
          turn_count: body.turn_count ?? 1,
          duration_seconds: body.duration_seconds,
          transcript: body.transcript ?? [],
          grounded_citations: [],
          started_at: startedAt,
          ended_at: body.ended_at ?? null,
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/assistant_configurations')) {
      return new Response(
        JSON.stringify([{
          tenant_id: '00000000-0000-4000-8000-000000000001',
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
        }]),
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
    fetchImpl: mockFetch,
  });

  // 1. startVoiceSession uses atomic radmux_start_voice_session_idempotent and MUST NOT settle immediately
  const session = await repo.startVoiceSession(makeCaller(), {
    customerName: 'مشتری صوتی',
    idempotencyKey: 'client-voice-start-001',
  });
  const startCalls = rpcCalls.filter((c) => c.rpc === 'start_voice_idempotent');
  assert.equal(startCalls.length, 1);
  assert.equal(startCalls[0]?.body?.p_idempotency_key, 'client-voice-start-001');
  assert.equal(startCalls[0]?.body?.p_session_id, session.id);
  assert.equal(startCalls[0]?.body?.p_request_hash?.length, 64, '64-hex SHA-256 request_hash required');
  assert.equal(
    rpcCalls.filter((c) => c.rpc === 'settle').length,
    0,
    'startVoiceSession must NOT settle quota prematurely on session start',
  );

  // 2. Active turn at 135s (~3rd minute) extends reservation atomically by +2 minutes (1 -> 3)
  await repo.processVoiceTurn(makeCaller(), session.id, {
    spokenText: 'سلام، درباره شرایط فروش توضیح دهید',
    idempotencyKey: 'client-voice-turn-002',
  });
  const extendCall = rpcCalls.find((c) => c.rpc === 'extend');
  assert.ok(extendCall, 'processVoiceTurn must extend active voice reservation before consuming additional minutes');
  assert.equal(extendCall.body.p_additional_amount, 2);
  assert.equal(extendCall.body.p_extend_idempotency_key, 'client-voice-turn-002');
  assert.equal(activeReservedAmount, 3);

  // 3. When tenant cap is reached during extension, turn is blocked with 402 QUOTA_EXCEEDED
  blockNextExtend = true;
  await assert.rejects(
    () => repo.processVoiceTurn(makeCaller(), session.id, { spokenText: 'نوبت اضافه' }),
    (err: any) => err?.statusCode === 402 && err?.errorCode === 'QUOTA_EXCEEDED',
  );

  // 4. Ending session settles actual wall-clock elapsed minutes (~2.25) instead of 1 or 3
  blockNextExtend = false;
  const ended = await repo.processVoiceTurn(makeCaller(), session.id, { endSession: true });
  assert.equal(ended.session.status, 'completed');
  const voiceSettle = rpcCalls.find(
    (c) => c.rpc === 'settle' && c.body?.p_reservation_id === 'voice-res-1',
  );
  assert.ok(voiceSettle, 'Ending voice session must settle the active voice reservation');
  assert.ok(
    voiceSettle.body.p_actual_amount >= 2.2 && voiceSettle.body.p_actual_amount <= 2.5,
    `Expected settled actual elapsed minutes ~2.25, got ${voiceSettle.body.p_actual_amount}`,
  );

  // 5. P0-03: Idempotent endSession retry on already-completed session does NOT re-patch duration or fail
  const patchCountBeforeRetry = patchCalls;
  const endRetry = await repo.processVoiceTurn(makeCaller(), session.id, { endSession: true });
  assert.equal(endRetry.session.status, 'completed');
  assert.equal(endRetry.session.durationSeconds, ended.session.durationSeconds);
  assert.equal(patchCalls, patchCountBeforeRetry, 'Idempotent endSession retry must not re-patch completed session');

  // 6. P0-03: Submitting a new spoken turn to an already-completed session fails closed with 409
  await assert.rejects(
    () => repo.processVoiceTurn(makeCaller(), session.id, { spokenText: 'پیام بعد از اتمام نشست' }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'VOICE_SESSION_ALREADY_COMPLETED',
  );
});

test('P0-03 Voice quota lifecycle edge case: expired reservation TTL recovers via incremental reserve and settles cleanly', async () => {
  const rpcCalls: Array<{ rpc: string; body: any }> = [];
  const startedAt = new Date(Date.now() - 125_000).toISOString();
  const sessionId = '00000000-0000-4000-8000-000000009999';

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;

    if (url.includes('/rest/v1/rpc/radmux_find_active_quota_reservation')) {
      rpcCalls.push({ rpc: 'find_active', body });
      // Simulate expired TTL: no active reservation found
      return new Response('[]', { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      rpcCalls.push({ rpc: 'reserve', body });
      return new Response(
        JSON.stringify([{
          reservation_json: {
            reservation_id: body.p_metric === 'voice_minutes' ? 'voice-res-recovered' : 'ai-res-1',
            status: 'reserved',
            reserved_amount: body.p_amount,
            idempotent_replay: false,
          },
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_settle_tenant_quota')) {
      rpcCalls.push({ rpc: 'settle', body });
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: body.p_reservation_id, status: 'settled' } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_finalize_voice_turn_atomic')) {
      rpcCalls.push({ rpc: 'finalize_voice_turn', body });
      const payload = body.p_payload ?? {};
      if (payload.end_session && payload.voice_reservation_id) {
        rpcCalls.push({
          rpc: 'settle',
          body: {
            p_reservation_id: payload.voice_reservation_id,
            p_actual_amount: Number(((payload.duration_seconds ?? 125) / 60).toFixed(3)),
          },
        });
      }
      if (payload.ai_reservation_id) {
        rpcCalls.push({
          rpc: 'settle',
          body: { p_reservation_id: payload.ai_reservation_id, p_actual_amount: 1 },
        });
      }
      const sessionRow = {
        id: sessionId,
        tenant_id: '00000000-0000-4000-8000-000000000001',
        customer_name: 'مشتری صوتی',
        customer_phone: '09120000000',
        direction: 'web_rtc',
        status: payload.end_session ? 'completed' : 'active',
        model_used: 'gemini-3.8-live',
        connection_mode: 'partial_text_relay',
        implementation_status: 'PARTIAL',
        turn_count: 2,
        duration_seconds: payload.duration_seconds ?? 125,
        transcript: [payload.customer_turn_entry, payload.ai_turn_entry],
        detected_entities: [],
        grounded_citations: [],
        started_at: startedAt,
        ended_at: payload.end_session ? new Date().toISOString() : null,
      };
      return new Response(
        JSON.stringify([{
          result_json: {
            idempotent_replay: false,
            session: sessionRow,
            response_json: {
              session_row: sessionRow,
              ai_turn: payload.ai_turn_snapshot ?? null,
              audio_output_base64_wav: payload.audio_output_base64_wav ?? null,
              audio_mime_type: payload.audio_mime_type ?? 'audio/wav',
            },
          },
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/voice_sessions?id=eq.') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify([{
          id: sessionId,
          tenant_id: '00000000-0000-4000-8000-000000000001',
          customer_name: 'مشتری صوتی',
          customer_phone: '09120000000',
          direction: 'web_rtc',
          status: 'active',
          model_used: 'gemini-3.8-live',
          connection_mode: 'partial_text_relay',
          implementation_status: 'PARTIAL',
          turn_count: 1,
          duration_seconds: 60,
          transcript: [],
          detected_entities: [],
          grounded_citations: [],
          started_at: startedAt,
          ended_at: null,
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/voice_sessions?id=eq.') && init?.method === 'PATCH') {
      return new Response(
        JSON.stringify([{
          id: sessionId,
          tenant_id: '00000000-0000-4000-8000-000000000001',
          customer_name: 'مشتری صوتی',
          status: body.status,
          turn_count: body.turn_count,
          duration_seconds: body.duration_seconds,
          transcript: body.transcript ?? [],
          grounded_citations: [],
          started_at: startedAt,
          ended_at: body.ended_at ?? null,
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/assistant_configurations')) {
      return new Response(
        JSON.stringify([{
          tenant_id: '00000000-0000-4000-8000-000000000001',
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
        }]),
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
    fetchImpl: mockFetch,
  });

  const turnRes = await repo.processVoiceTurn(makeCaller(), sessionId, {
    spokenText: 'ادامه مکالمه پس از انقضای TTL و پایان',
    endSession: true,
  });
  assert.equal(turnRes.session.status, 'completed');
  const voiceReserve = rpcCalls.find((c) => c.rpc === 'reserve' && c.body?.p_metric === 'voice_minutes');
  assert.ok(voiceReserve, 'Expired reservation TTL must reserve incremental voice budget before continuing');
  assert.equal(voiceReserve.body.p_resource_id, sessionId);
  const voiceSettle = rpcCalls.find((c) => c.rpc === 'settle' && c.body?.p_reservation_id === 'voice-res-recovered');
  assert.ok(voiceSettle, 'Recovered voice reservation must be settled on endSession=true');
});

test('P0.2 Phase 2.5 Stable idempotency keys: propagates caller key + request_hash and maps IDEMPOTENCY_CONFLICT / RESERVATION_EXPIRED / RESERVATION_INACTIVE to 409', async () => {
  const capturedBodies: any[] = [];
  const makeRepoWithError = (errMessage: string) =>
    new SupabaseV1DomainRepository({
      overrideEnv: {
        SUPABASE_URL: 'https://mock.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
        SUPABASE_PUBLISHABLE_KEY: 'pub-key',
      },
      fetchImpl: async (_url, init) => {
        if (typeof init?.body === 'string') capturedBodies.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ code: 'P0001', message: errMessage }), { status: 400 });
      },
    });

  await assert.rejects(
    () =>
      makeRepoWithError('IDEMPOTENCY_CONFLICT:payload_or_amount_mismatch').runAiAssistantQuery(makeCaller(), {
        queryText: 'سوال جدید',
        idempotencyKey: 'stable-client-key-42',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(capturedBodies[0]?.p_idempotency_key, 'stable-client-key-42');
  assert.equal(typeof capturedBodies[0]?.p_request_hash, 'string');
  assert.equal(capturedBodies[0]?.p_request_hash.length, 64);

  await assert.rejects(
    () =>
      makeRepoWithError('RESERVATION_EXPIRED:idempotency_key_expired').runAiAssistantQuery(makeCaller(), {
        queryText: 'سوال تکراری منقضی',
        idempotencyKey: 'expired-client-key-99',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'RESERVATION_EXPIRED',
  );

  await assert.rejects(
    () =>
      makeRepoWithError('RESERVATION_INACTIVE:idempotency_key_released').runAiAssistantQuery(makeCaller(), {
        queryText: 'سوال آزادشده',
        idempotencyKey: 'released-client-key-77',
      }),
    (err: any) => err?.statusCode === 409 && err?.errorCode === 'RESERVATION_INACTIVE',
  );

  // Invalid idempotency key format rejected before hitting RPC (400)
  await assert.rejects(
    () =>
      makeRepoWithError('unused').runAiAssistantQuery(makeCaller(), {
        queryText: 'تست',
        idempotencyKey: 'bad key with spaces; drop table',
      }),
    (err: any) => err?.statusCode === 400 && err?.errorCode === 'INVALID_IDEMPOTENCY_KEY',
  );
});
