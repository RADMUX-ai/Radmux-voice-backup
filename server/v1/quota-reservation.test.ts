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
