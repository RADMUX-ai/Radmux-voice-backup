import assert from 'node:assert/strict';
import test from 'node:test';
import { createCipheriv } from 'node:crypto';
import { SupabaseV1DomainRepository } from './domain-repository';
import { ROLE_PERMISSION_MATRIX } from './domain-repository';
import type { V1CallerContext } from './types';

function currentActiveBillingPeriod(): {
  readonly current_period_start: string;
  readonly current_period_end: string;
} {
  const now = Date.now();
  return {
    current_period_start: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    current_period_end: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
  };
}

function makeCaller(overrides: Partial<V1CallerContext> = {}): V1CallerContext {
  return {
    tenantId: '00000000-0000-4000-8000-000000000001',
    appUserId: '00000000-0000-4000-8000-000000000201',
    firebaseUid: 'fb-uid-live-01',
    firebaseIdToken: 'firebase.user.jwt',
    email: 'owner@arasbdiesel.com',
    displayName: 'مدیر تست',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
    ...overrides,
  };
}

function makeWebhookSecretEnvelope(secret: string, key: Buffer): string {
  const iv = Buffer.alloc(12, 7);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join(':');
}

test('R2 SupabaseV1DomainRepository: uses user-scoped Firebase JWT + Publishable Key headers and issues real PostgREST writes for CRM, Knowledge, AI Runs & Evidence', async () => {
  const recordedCalls: Array<{
    readonly url: string;
    readonly method: string;
    readonly authHeader: string;
    readonly apikeyHeader: string;
    readonly body: unknown;
  }> = [];

  const nowIso = '2026-11-15T10:00:00.000Z';

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    let parsedBody: unknown = null;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    recordedCalls.push({
      url,
      method,
      authHeader: headers.Authorization ?? headers.authorization ?? '',
      apikeyHeader: headers.apikey ?? '',
      body: parsedBody,
    });

    if (url.includes('/rest/v1/tenant_subscriptions?tenant_id=eq.')) {
      return new Response(JSON.stringify([{
        tenant_id: '00000000-0000-4000-8000-000000000001',
        status: 'active',
        ai_runs_limit: 20,
        voice_minutes_limit: 120,
        knowledge_docs_limit: 25,
        seats_limit: 5,
        ...currentActiveBillingPeriod(),
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/radmux_get_tenant_usage')) {
      return new Response(JSON.stringify([{
        ai_runs_used: 0,
        knowledge_docs_used: 1,
        seats_used: 1,
        voice_minutes_used: 0,
      }]), { status: 200 });
    }

    if (url.includes('/rest/v1/customers') && method === 'POST') {
      const b = parsedBody as any;
      return new Response(
        JSON.stringify([
          {
            ...b,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ]),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.includes('/storage/v1/object/knowledge-documents/')) {
      return new Response(JSON.stringify({ Key: 'ok' }), { status: 200 });
    }

    if (url.includes('/rest/v1/knowledge_documents?tenant_id=')) {
      if (!url.includes('code=eq.')) {
        return new Response(
          JSON.stringify([
            {
              id: '00000000-0000-4000-8000-000000000801',
              tenant_id: '00000000-0000-4000-8000-000000000001',
              code: 'ARASB-X5000',
              title: 'کاتالوگ X5000',
              category: 'vehicle_catalog',
              file_type: 'PDF',
              file_size_bytes: 2048,
              storage_path: '00000000-0000-4000-8000-000000000001/ARASB-X5000/v1.0/x5000.pdf',
              version: '1.0',
              status: 'published',
              approval_state: 'published',
              checksum_sha256: 'abc123',
              normalized_content: 'قدرت موتور کشنده شاکمن X5000 معادل 520 اسب بخار است.',
              summary: 'کاتالوگ شاکمن X5000',
              chunk_count: 1,
              embedding_provider: 'deterministic_hybrid_64d',
              embedding_model: 'radmux-hybrid-64d-v1',
              embedding_dimension: 64,
              authoritative_for: ['شاکمن X5000'],
              error_message: null,
              created_at: nowIso,
              updated_at: nowIso,
            },
          ]),
          { status: 200 },
        );
      }
      return new Response('[]', { status: 200 });
    }

    if (
      method !== 'GET' &&
      (url.includes('/rest/v1/knowledge_documents') ||
        url.includes('/rest/v1/knowledge_document_versions') ||
        url.includes('/rest/v1/knowledge_processing_jobs') ||
        url.includes('/rest/v1/knowledge_chunks') ||
        url.includes('/rest/v1/ai_runs') ||
        url.includes('/rest/v1/ai_response_evidence') ||
        url.includes('/rest/v1/usage_records'))
    ) {
      return new Response(
        JSON.stringify(Array.isArray(parsedBody) ? parsedBody : [{ id: 'mock-id' }]),
        { status: 201 },
      );
    }

    if (
      url.includes('/rest/v1/assistant_configurations') ||
      url.includes('/rest/v1/ai_assistant_configs')
    ) {
      return new Response(
        JSON.stringify([
          {
            tenant_id: '00000000-0000-4000-8000-000000000001',
            assistant_name: 'دستیار آراسب',
            persona_instructions: 'پاسخ مستند فارسی',
            tone: 'formal_technical',
            primary_language: 'fa-IR',
            text_model: 'gemini-2.5-flash',
            embedding_model: 'gemini-embedding-001',
            voice_model: 'gemini-2.5-flash-native-audio-preview-09-2025',
            confidence_threshold: 0.65,
            strict_grounding_only: true,
            price_disclosure_guardrail: true,
            prompt_injection_shield: true,
            auto_create_ticket_on_handoff: true,
            fallback_message: 'نیاز به بررسی کارشناس.',
            escalation_triggers: [],
            updated_at: nowIso,
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/knowledge_chunks?tenant_id=')) {
      return new Response(
        JSON.stringify([
          {
            id: '00000000-0000-4000-8000-000000000901',
            tenant_id: '00000000-0000-4000-8000-000000000001',
            document_id: '00000000-0000-4000-8000-000000000801',
            document_code: 'ARASB-X5000',
            document_title: 'کاتالوگ X5000',
            document_version: '1.0',
            chunk_index: 0,
            heading_context: 'موتور',
            content: 'قدرت موتور کشنده شاکمن X5000 معادل ۵۲۰ اسب بخار و گیربکس اتوماتیک FAST است.',
            normalized_content: 'قدرت موتور کشنده شاکمن X5000 معادل 520 اسب بخار و گیربکس اتوماتیک FAST است.',
            token_estimate: 14,
            checksum_sha256: 'abc',
            embedding: Array(64).fill(0.1),
            embedding_provider: 'deterministic_hybrid_64d',
            embedding_model: 'radmux-hybrid-64d-v1',
            embedding_dimension: 64,
            metadata: {
              approval_status: 'published',
              customer_facing_eligible: true,
              publication_scope: 'customer_facing_reference',
            },
            created_at: nowIso,
          },
        ]),
        { status: 200 },
      );
    }

    return new Response('[]', { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: mockFetch,
    modelAdapter: {
      async generateContent() {
        return {
          text: 'قدرت موتور کشنده شاکمن X5000 برابر با ۵۲۰ اسب بخار و مجهز به گیربکس اتوماتیک FAST است [ARASB-X5000].',
          inputTokens: 120,
          outputTokens: 32,
        };
      },
    },
  });

  const caller = makeCaller();

  // 1. Create CRM Customer -> verify user JWT + publishable key used (not service role!)
  const customer = await repo.createCustomer(caller, {
    fullName: 'مهندس ساسان فرهادی',
    phone: '09123334455',
    city: 'شیراز',
  });
  assert.equal(customer.fullName, 'مهندس ساسان فرهادی');
  const custPost = recordedCalls.find(
    (c) => c.method === 'POST' && c.url.endsWith('/rest/v1/customers'),
  );
  assert.ok(custPost);
  assert.equal(custPost.authHeader, 'Bearer firebase.user.jwt');
  assert.equal(custPost.apikeyHeader, 'mock-publishable-key');

  // 2. Run AI Assistant Query -> verify ai_runs + ai_response_evidence + usage_records persisted
  const aiTurn = await repo.runAiAssistantQuery(caller, {
    queryText: 'قدرت موتور شاکمن X5000 چند اسب بخار است؟',
  });
  assert.equal(aiTurn.abstained, false);
  const aiRunPost = recordedCalls.find(
    (c) => c.method === 'POST' && c.url.endsWith('/rest/v1/ai_runs'),
  );
  const evidencePost = recordedCalls.find(
    (c) => c.method === 'POST' && c.url.endsWith('/rest/v1/ai_response_evidence'),
  );
  const usagePost = recordedCalls.find(
    (c) => c.method === 'POST' && c.url.endsWith('/rest/v1/usage_records'),
  );
  assert.ok(aiRunPost);
  assert.ok(evidencePost);
  assert.ok(usagePost);
});

test('R3 SupabaseV1DomainRepository: Phase 1 provisioning, invitations, privacy redaction, channels, webhooks, analytics, and quota checks match canonical SQL schema', async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const nowIso = '2026-11-17T12:00:00.000Z';
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const custId = '00000000-0000-4000-8000-000000000301';
  const portalId = '00000000-0000-4000-8000-000000000401';
  const reqId = '00000000-0000-4000-8000-000000000501';
  const epId = '00000000-0000-4000-8000-000000000601';
  const invId = '00000000-0000-4000-8000-000000000701';
  let inviteAccepted = false;
  const webhookEncryptionKey = Buffer.alloc(32, 7);
  const webhookSecretEnvelope = makeWebhookSecretEnvelope('whsec-test-secret', webhookEncryptionKey);

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    let parsedBody: any = null;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    calls.push({ url, method, body: parsedBody });

    if (url === 'https://webhook.example.com/hook') {
      return new Response('accepted', { status: 202 });
    }

    // Tenant discovery & provisioning
    if (url.includes('/rest/v1/memberships?app_user_id=')) {
      return new Response(
        JSON.stringify([{ tenant_id: tenantId }, { tenant_id: '00000000-0000-4000-8000-000000000002' }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/tenants?id=in.(')) {
      return new Response(
        JSON.stringify([
          { id: tenantId, name: 'آراسب', slug: 'arasb-diesel', status: 'active', primary_domain: 'arasb.ir', created_at: nowIso, updated_at: nowIso },
          { id: '00000000-0000-4000-8000-000000000002', name: 'شعبه دوم', slug: 'branch-2', status: 'active', primary_domain: 'b2.ir', created_at: nowIso, updated_at: nowIso },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_create_tenant_with_owner') && method === 'POST') {
      return new Response(JSON.stringify([{
        tenant_json: {
          id: '00000000-0000-4000-8000-000000000099',
          name: parsedBody.p_name,
          slug: parsedBody.p_slug,
          status: 'active',
          primary_domain: parsedBody.p_primary_domain,
          created_at: nowIso,
          updated_at: nowIso,
        },
      }]), { status: 200 });
    }

    // Team invitation acceptance is persisted in one service-only SQL transaction.
    if (url.includes('/rest/v1/rpc/radmux_accept_team_invitation') && method === 'POST') {
      if (inviteAccepted) return new Response('{"message":"already used"}', { status: 400 });
      inviteAccepted = true;
      return new Response(JSON.stringify([{
        result_json: {
          invitation: {
            id: invId,
            tenant_id: tenantId,
            email: 'agent@arasbdiesel.com',
            full_name: 'کارشناس جدید',
            role_name: 'support_agent',
            department_fa: 'پشتیبانی',
            status: 'accepted',
            invited_by_name: 'مدیر',
            accepted_by_user_id: '00000000-0000-4000-8000-000000000202',
            accepted_at: nowIso,
            expires_at: '2099-01-01T00:00:00.000Z',
            created_at: nowIso,
          },
          member: {
            id: '00000000-0000-4000-8000-000000000702',
            tenant_id: tenantId,
            full_name: 'کارشناس جدید',
            email: 'agent@arasbdiesel.com',
            role_name: 'support_agent',
            role_title_fa: 'پشتیبانی',
            department_fa: 'پشتیبانی',
            status: 'active',
          },
          tenant_slug: 'arasb-diesel',
        },
      }]), { status: 200 });
    }

    // Privacy deletion enters the durable outbox and remains in_review until external cleanup.
    if (url.includes(`/rest/v1/data_privacy_requests?id=eq.${reqId}`) && method === 'GET') {
      return new Response(JSON.stringify([{
        id: reqId,
        tenant_id: tenantId,
        customer_id: custId,
        portal_account_id: portalId,
        firebase_uid: 'fb-customer-privacy',
        request_type: 'deletion',
        status: 'pending',
        reason: 'درخواست کاربر',
        requested_at: nowIso,
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/radmux_queue_customer_deletion') && method === 'POST') {
      return new Response(JSON.stringify([{
        result_json: {
          job_id: '00000000-0000-4000-8000-000000000502',
          job_status: 'queued',
          request_id: reqId,
          request_status: 'in_review',
          queued_at: nowIso,
        },
      }]), { status: 200 });
    }

    // Channels & webhooks
    if (url.includes('/rest/v1/channel_integrations?on_conflict=') && method === 'POST') {
      return new Response(JSON.stringify([{ id: 'ch-1', ...parsedBody, updated_at: nowIso }]), { status: 201 });
    }
    if (url.includes(`/rest/v1/webhook_endpoints?id=eq.${epId}`) && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: epId,
            tenant_id: tenantId,
            name: 'ERP Sync',
            target_url: 'https://webhook.example.com/hook',
            signing_secret_hash: 'legacy-hash-only',
            signing_secret_ciphertext: webhookSecretEnvelope,
            secret_rotation_required: false,
            events: ['ticket.created'],
          },
        ]),
        { status: 200 },
      );
    }

    // Analytics & subscription quota
    if (url.includes('/rest/v1/conversations?tenant_id=')) {
      return new Response(
        JSON.stringify([
          { id: 'c1', tenant_id: tenantId, customer_name: 'مشتری ۱', subject: 'پیگیری', channel: 'web_chat', status: 'ai_handling', priority: 'normal', ai_handled: true, created_at: nowIso, updated_at: nowIso },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/ai_runs?tenant_id=')) {
      return new Response(
        JSON.stringify([
          { id: 'run-1', tenant_id: tenantId, query_text: 'X5000', model_used: 'gemini-2.5-flash', abstained: false, latency_ms: 120, response_text: 'پاسخ', created_at: nowIso },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/ai_response_evidence?tenant_id=')) {
      return new Response(
        JSON.stringify([
          { id: 'ev-1', tenant_id: tenantId, ai_run_id: 'run-1', document_id: 'd1', chunk_id: 'k1', source_code: 'DOC-1', source_title: 'کاتالوگ', excerpt: 'متن', similarity_score: 0.9 },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/tenant_subscriptions?tenant_id=eq.')) {
      return new Response(
        JSON.stringify([
          {
            tenant_id: tenantId,
            plan_code: 'starter',
            status: 'active',
            ai_runs_limit: 1,
            voice_minutes_limit: 120,
            knowledge_docs_limit: 25,
            seats_limit: 5,
            ...currentActiveBillingPeriod(),
            updated_at: nowIso,
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_get_tenant_usage')) {
      return new Response(JSON.stringify([{
        ai_runs_used: 1,
        knowledge_docs_used: 0,
        seats_used: 1,
        voice_minutes_used: 0,
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/messages?tenant_id=')) {
      return new Response(JSON.stringify([{ id: 'msg-existing-1' }]), { status: 200 });
    }

    if (method === 'GET') {
      return new Response('[]', { status: 200 });
    }
    return new Response(JSON.stringify(Array.isArray(parsedBody) ? parsedBody : [{ id: 'ok-1' }]), { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
      NODE_ENV: 'test',
      RADMUX_WEBHOOK_ENCRYPTION_KEY: webhookEncryptionKey.toString('hex'),
    },
    fetchImpl: mockFetch,
  });
  const caller = makeCaller();

  // 1. Multi-tenant listing across memberships
  const tenants = await repo.listTenantsForCaller(caller);
  assert.equal(tenants.length, 2);

  // 2. Tenant provisioning delegates tenant/settings/subscription/owner/audit writes to one SQL transaction.
  const provisioned = await repo.createTenantProvisioning(caller, { name: 'آریا دیزل', slug: 'arya-diesel' });
  assert.equal(provisioned.slug, 'arya-diesel');
  assert.equal(calls.some((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/roles')), false);
  const provisionRpc = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/rpc/radmux_create_tenant_with_owner'));
  assert.equal(provisionRpc?.body?.p_slug, 'arya-diesel');

  // 3. Atomic invitation RPC receives the hashed token and verified identity.
  const accepted = await repo.acceptTeamInvitation({
    token: 'tinv_valid_raw_token',
    firebaseUid: 'fb-real-agent-uid',
    email: 'agent@arasbdiesel.com',
  });
  assert.equal(accepted.member.roleName, 'support_agent');
  const inviteRpc = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/rpc/radmux_accept_team_invitation'));
  assert.equal(inviteRpc?.body?.p_firebase_uid, 'fb-real-agent-uid');
  assert.equal(inviteRpc?.body?.p_email, 'agent@arasbdiesel.com');
  assert.equal(typeof inviteRpc?.body?.p_token_hash, 'string');
  assert.equal(inviteRpc?.body?.p_token_hash?.length, 64);

  // 4. Customer deletion queues work and must remain in_review until Firebase and Storage cleanup is confirmed.
  const reviewed = await repo.reviewDataPrivacyRequest(caller, reqId, { status: 'completed', notes: 'تایید برای پردازش حذف' });
  assert.equal(reviewed.status, 'in_review');
  assert.equal(calls.some((c) => c.method === 'POST' && c.url.includes('/rest/v1/rpc/radmux_queue_customer_deletion')), true);
  assert.equal(calls.some((c) => c.method === 'PATCH' && c.url.includes(`/rest/v1/customers?id=eq.${custId}`)), false);
  assert.equal(calls.some((c) => c.method === 'PATCH' && c.url.includes(`/rest/v1/customer_portal_accounts?id=eq.${portalId}`)), false);

  // 5. Channel integration & Webhook dispatch write canonical SQL columns
  const ch = await repo.upsertChannelIntegration(caller, { channelType: 'web_chat', displayNameFa: 'چت وب', configSummary: 'فعال' });
  assert.equal(ch.displayNameFa, 'چت وب');
  const chPost = calls.find((c) => c.method === 'POST' && c.url.includes('channel_integrations?on_conflict=tenant_id,channel_type'));
  assert.equal(chPost?.body?.display_name, 'چت وب');
  assert.deepEqual(chPost?.body?.config_json, { summary: 'فعال' });

  const delivery = await repo.testDispatchWebhook(caller, epId);
  assert.equal(delivery.statusCode, 202);
  const logPost = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/webhook_delivery_logs'));
  assert.equal(logPost?.body?.webhook_endpoint_id, epId);
  assert.equal(logPost?.body?.http_status, 202);

  // 6. Analytics overview hydrates topCitations, dailySeries & channelBreakdown
  const analytics = await repo.getAnalyticsOverview(caller, { rangeDays: 14 });
  assert.equal(analytics.topCitations[0]?.sourceCode, 'DOC-1');
  assert.equal(analytics.channelBreakdown[0]?.channel, 'web_chat');
  assert.ok(analytics.dailySeries.length >= 1);

  // 7. Subscription quota enforcement fails closed with 402 QUOTA_EXCEEDED
  await assert.rejects(
    () =>
      repo.createConversation(caller, {
        customerName: 'تست سقف',
        subject: 'استعلام قیمت',
        channel: 'web_chat',
        initialMessage: 'سلام',
      }),
    (err: any) => err?.statusCode === 402 && err?.errorCode === 'QUOTA_EXCEEDED',
  );
});

test('R4 SupabaseV1DomainRepository: enforces RBAC role-escalation ceiling, owner immutability, honest voice status, and isolated SSE replay', async () => {
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const ownerMembershipId = '00000000-0000-4000-8000-000000000911';
  const agentMembershipId = '00000000-0000-4000-8000-000000000912';
  const nowIso = '2026-11-19T12:00:00.000Z';

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes(`memberships?id=eq.${ownerMembershipId}`)) {
      return new Response(JSON.stringify([{ id: ownerMembershipId, tenant_id: tenantId, status: 'active', role_id: 'role-owner' }]), { status: 200 });
    }
    if (url.includes(`memberships?id=eq.${agentMembershipId}`)) {
      return new Response(JSON.stringify([{ id: agentMembershipId, tenant_id: tenantId, status: 'active', role_id: 'role-agent' }]), { status: 200 });
    }
    if (url.includes('roles?id=eq.role-owner')) {
      return new Response(JSON.stringify([{ name: 'tenant_owner' }]), { status: 200 });
    }
    if (url.includes('roles?id=eq.role-agent')) {
      return new Response(JSON.stringify([{ name: 'support_agent' }]), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/radmux_start_voice_session_idempotent')) {
      return new Response(
        JSON.stringify([
          {
            result_json: {
              idempotent_replay: false,
              session: {
                id: 'vs-1',
                tenant_id: tenantId,
                customer_name: 'مشتری صوتی',
                customer_phone: '09120000000',
                direction: 'web_rtc',
                status: 'active',
                model_used: 'gemini-3.8-live',
                connection_mode: 'live_webrtc',
                implementation_status: 'PARTIAL',
                turn_count: 0,
                duration_seconds: 0,
                transcript: [],
                detected_entities: [],
                grounded_citations: [],
                started_at: nowIso,
              },
              reservation: {
                reservation_id: 'res-vs-1',
                status: 'reserved',
                reserved_amount: 1,
                resource_id: 'vs-1',
              },
            },
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/voice_sessions')) {
      return new Response(
        JSON.stringify([{
          id: 'vs-1',
          tenant_id: tenantId,
          customer_name: 'مشتری صوتی',
          customer_phone: '09120000000',
          direction: 'web_rtc',
          status: 'active',
          model_used: 'gemini-3.8-live',
          connection_mode: 'live_webrtc',
          implementation_status: 'PARTIAL',
          turn_count: 0,
          duration_seconds: 0,
          transcript: [],
          detected_entities: [],
          grounded_citations: [],
          started_at: nowIso,
        }]),
        { status: 201 },
      );
    }
    if (url.includes('/rest/v1/tenant_subscriptions')) {
      return new Response(
        JSON.stringify([{
          tenant_id: tenantId,
          status: 'active',
          ai_runs_limit: 50,
          voice_minutes_limit: 60,
          knowledge_docs_limit: 20,
          seats_limit: 10,
          ...currentActiveBillingPeriod(),
        }]),
        { status: 200 },
      );
    }
    if (url.includes('/rest/v1/rpc/radmux_get_tenant_usage')) {
      return new Response(JSON.stringify([{ ai_runs_used: 0, knowledge_docs_used: 0, seats_used: 1, voice_minutes_used: 0 }]), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: mockFetch,
  });

  const adminCaller = makeCaller({
    roleName: 'tenant_admin',
    permissions: ROLE_PERMISSION_MATRIX.tenant_admin,
  });

  // 1. tenant_admin cannot invite tenant_owner or tenant_admin via Supabase adapter
  await assert.rejects(
    () =>
      repo.inviteTeamMember(adminCaller, {
        fullName: 'Escalate Owner',
        email: 'escalate@arasbdiesel.com',
        roleName: 'tenant_owner',
      }),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'ROLE_ASSIGNMENT_FORBIDDEN',
  );
  await assert.rejects(
    () =>
      repo.inviteTeamMember(adminCaller, {
        fullName: 'Escalate Admin',
        email: 'escalate2@arasbdiesel.com',
        roleName: 'tenant_admin',
      }),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'ROLE_ASSIGNMENT_FORBIDDEN',
  );

  // 2. tenant_admin cannot promote agent to tenant_owner or suspend tenant_owner
  await assert.rejects(
    () => repo.updateTeamMember(adminCaller, agentMembershipId, { roleName: 'tenant_owner' }),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'ROLE_ASSIGNMENT_FORBIDDEN',
  );
  await assert.rejects(
    () => repo.updateTeamMember(adminCaller, ownerMembershipId, { status: 'suspended' }),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'OWNER_ROLE_IMMUTABLE',
  );

  // 3. Voice session truthfully reports PARTIAL (never LIVE)
  const session = await repo.startVoiceSession(makeCaller(), {
    customerName: 'مشتری صوتی',
    connectionMode: 'live_webrtc',
  });
  assert.equal(session.implementationStatus, 'PARTIAL');

  // 4. Realtime bus replay strictly isolates customer & operatorOnly events
  const { publishTenantRealtimeEvent, getReplayableTenantRealtimeEvents } = await import('./realtime-bus');
  const first = publishTenantRealtimeEvent({
    type: 'conversation.updated',
    tenantId,
    customerId: 'cust-A',
    resourceId: 'conv-1',
  });
  publishTenantRealtimeEvent({
    type: 'conversation.updated',
    tenantId,
    customerId: 'cust-A',
    resourceId: 'conv-1',
    operatorOnly: true,
    summaryFa: 'یادداشت داخلی محرمانه',
  });
  publishTenantRealtimeEvent({
    type: 'conversation.updated',
    tenantId,
    customerId: 'cust-B',
    resourceId: 'conv-2',
  });
  const custAReplay = getReplayableTenantRealtimeEvents({
    tenantId,
    scope: 'customer_portal',
    customerId: 'cust-A',
    lastEventId: first.id,
  });
  assert.equal(custAReplay.length, 0, 'Customer A must not receive operatorOnly or Customer B events on replay');
});

const hasLiveSupabase = Boolean(
  process.env.SUPABASE_URL?.trim() &&
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() &&
    process.env.RADMUX_LIVE_SUPABASE_TEST === 'true',
);

test(
  'R2 Live PostgreSQL/Supabase Persistence Integration (SKIPPED when RADMUX_LIVE_SUPABASE_TEST!=true)',
  { skip: !hasLiveSupabase },
  async () => {
    const repo = new SupabaseV1DomainRepository();
    const caller = makeCaller({
      firebaseIdToken: process.env.RADMUX_LIVE_TEST_FIREBASE_JWT,
    });
    const docs = await repo.listKnowledgeDocuments(caller);
    assert.ok(Array.isArray(docs));
  },
);


test('Supabase tenant resolver applies every supplied identifier and rejects mismatched tenant context', async () => {
  const requestedTenantId = '00000000-0000-4000-8000-000000000001';
  const requestedSlug = 'another-tenant';
  const requestedUrls: string[] = [];
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: async (input) => {
      requestedUrls.push(typeof input === 'string' ? input : input.toString());
      return new Response('[]', { status: 200 });
    },
  });

  await assert.rejects(
    () => repo.resolvePublicTenantBranding({ tenantId: requestedTenantId, slug: requestedSlug }),
    (error: any) => error?.errorCode === 'TENANT_CONTEXT_MISMATCH' && error?.statusCode === 403,
  );

  assert.equal(requestedUrls.length, 1);
  assert.match(requestedUrls[0]!, /id=eq\.00000000-0000-4000-8000-000000000001/);
  assert.match(requestedUrls[0]!, /slug=eq\.another-tenant/);
});


test('Supabase public tenant branding does not invent localhost when no primary domain is configured', async () => {
  const tenantId = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';
  const calls: string[] = [];
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url.includes('/rest/v1/tenants?')) {
        return new Response(JSON.stringify([{
          id: tenantId,
          name: 'آراسب دیزل',
          slug: 'arasb-diesel',
          status: 'active',
          primary_domain: null,
          domain_verified_at: null,
          created_at: '2026-11-01T08:00:00.000Z',
          updated_at: '2026-12-03T10:00:00.000Z',
        }]), { status: 200 });
      }
      if (url.includes('/rest/v1/tenant_settings?')) {
        return new Response(JSON.stringify([{ settings_json: {} }]), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    },
  });

  const branding = await repo.resolvePublicTenantBranding({ slug: 'arasb-diesel' });

  assert.equal(branding.tenantId, tenantId);
  assert.equal(branding.tenantSlug, 'arasb-diesel');
  assert.equal(branding.displayNameFa, 'آراسب دیزل');
  assert.equal(branding.primaryDomain, '', 'An unconfigured primary domain must not be represented as localhost');
  assert.equal(branding.domainVerifiedAt, null, 'No domain verification may be implied');
  assert.equal(calls.length, 2);
  assert.ok(calls[0]?.includes('slug=eq.arasb-diesel'));
  assert.ok(calls[1]?.includes(tenantId));
});

test('Supabase AI context loader scopes tickets and approved customer memories to the conversation customer and excludes internal messages', async () => {
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const customerId = '00000000-0000-4000-8000-000000000301';
  const foreignCustomerId = '00000000-0000-4000-8000-000000000302';
  const conversationId = '00000000-0000-4000-8000-000000000401';
  const calls: Array<{ url: string; method: string; body: any }> = [];
  let modelContents = '';

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: any = null;
    if (typeof init?.body === 'string') {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    calls.push({ url, method, body });

    if (url.includes('/rest/v1/rpc/radmux_reserve_tenant_quota')) {
      return new Response(JSON.stringify([{ reservation_json: {
        reservation_id: 'reservation-customer-context-1',
        reserved_amount: 1,
        idempotent_replay: false,
        status: 'reserved',
      } }]), { status: 200 });
    }
    if (url.includes('/rest/v1/tenant_subscriptions?tenant_id=')) {
      return new Response(JSON.stringify([{
        tenant_id: tenantId,
        status: 'active',
        ai_runs_limit: 100,
        voice_minutes_limit: 100,
        knowledge_docs_limit: 50,
        seats_limit: 10,
        ...currentActiveBillingPeriod(),
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/assistant_configurations?tenant_id=')) {
      return new Response(JSON.stringify([{
        tenant_id: tenantId,
        assistant_name: 'دستیار آراسب',
        persona_instructions: 'فقط از شواهد مجاز استفاده کن.',
        tone: 'formal_technical',
        primary_language: 'fa-IR',
        text_model: 'gemini-2.5-flash',
        embedding_model: 'deterministic-hybrid-64d',
        voice_model: 'gemini-3.8-live',
        confidence_threshold: 0.7,
        strict_grounding_only: true,
        price_disclosure_guardrail: true,
        prompt_injection_shield: true,
        auto_create_ticket_on_handoff: true,
        fallback_message: 'نیاز به بررسی کارشناس.',
        escalation_triggers: [],
        updated_at: '2026-11-28T09:00:00.000Z',
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/conversations?id=eq.')) {
      return new Response(JSON.stringify([{
        id: conversationId,
        tenant_id: tenantId,
        customer_id: customerId,
        customer_name: 'نام نمایشی مکالمه',
        customer_company: 'شرکت مشتری',
        subject: 'پیگیری درخواست پشتیبانی',
        channel: 'web_chat',
        status: 'ai_handling',
        priority: 'medium',
        assigned_agent_name: 'دستیار',
        ai_handled: true,
        unread_count: 0,
        tags: [],
        last_message_preview: 'وضعیت تیکت من چیست؟',
        last_message_at: '2026-11-28T09:00:00.000Z',
        created_at: '2026-11-27T09:00:00.000Z',
        updated_at: '2026-11-28T09:00:00.000Z',
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/messages?conversation_id=')) {
      return new Response(JSON.stringify([
        {
          id: 'message-visible-1',
          tenant_id: tenantId,
          conversation_id: conversationId,
          sender_type: 'customer',
          sender_name: 'مشتری',
          body: 'وضعیت تیکت من چیست؟',
          is_internal_note: false,
          created_at: '2026-11-28T09:00:00.000Z',
        },
        {
          id: 'message-private-1',
          tenant_id: tenantId,
          conversation_id: conversationId,
          sender_type: 'operator',
          sender_name: 'کارشناس',
          body: 'PRIVATE_OPERATOR_NOTE_DO_NOT_SEND_TO_AI',
          is_internal_note: true,
          created_at: '2026-11-28T09:01:00.000Z',
        },
        {
          id: 'message-system-1',
          tenant_id: tenantId,
          conversation_id: conversationId,
          sender_type: 'system_note',
          sender_name: 'system',
          body: 'SYSTEM_NOTE_DO_NOT_SEND_TO_AI',
          is_internal_note: false,
          created_at: '2026-11-28T09:02:00.000Z',
        },
      ]), { status: 200 });
    }
    if (url.includes('/rest/v1/customers?id=eq.')) {
      return new Response(JSON.stringify([{
        id: customerId,
        tenant_id: tenantId,
        full_name: 'مشتری تأییدشده',
        company_name: 'شرکت مشتری',
        interested_product: 'فیلتر روغن',
      }]), { status: 200 });
    }
    if (url.includes('/rest/v1/tickets?tenant_id=eq.')) {
      return new Response(JSON.stringify([
        {
          id: 'ticket-own-1',
          tenant_id: tenantId,
          customer_id: customerId,
          ticket_code: 'TKT-1405-1111',
          title: 'پیگیری گارانتی فیلتر',
          category: 'warranty',
          status: 'in_progress',
          created_at: '2026-11-27T10:00:00.000Z',
          updated_at: '2026-11-28T08:00:00.000Z',
          deleted_at: null,
        },
        {
          id: 'ticket-foreign-customer',
          tenant_id: tenantId,
          customer_id: foreignCustomerId,
          ticket_code: 'TKT-1405-9999',
          title: 'FOREIGN_CUSTOMER_TICKET_MUST_NOT_LEAK',
          category: 'warranty',
          status: 'closed',
          created_at: '2026-11-27T10:00:00.000Z',
          updated_at: '2026-11-28T08:00:00.000Z',
          deleted_at: null,
        },
        {
          id: 'ticket-foreign-tenant',
          tenant_id: '00000000-0000-4000-8000-000000000099',
          customer_id: customerId,
          ticket_code: 'TKT-1405-8888',
          title: 'FOREIGN_TENANT_TICKET_MUST_NOT_LEAK',
          category: 'warranty',
          status: 'closed',
          created_at: '2026-11-27T10:00:00.000Z',
          updated_at: '2026-11-28T08:00:00.000Z',
          deleted_at: null,
        },
      ]), { status: 200 });
    }
    if (url.includes('/rest/v1/customer_memory_ai_context?tenant_id=eq.')) {
      return new Response(JSON.stringify([
        {
          id: 'memory-approved-1',
          tenant_id: tenantId,
          customer_id: customerId,
          memory_type: 'preference',
          content: 'مشتری ترجیح می‌دهد تماس‌های پیگیری عصر انجام شوند.',
          source_conversation_id: conversationId,
          source_message_id: 'message-visible-1',
          source_type: 'customer_stated',
          verification_status: 'customer_confirmed',
          approval_state: 'approved',
          sensitivity: 'normal',
          is_active: true,
          confidence: 0.97,
          approved_at: '2026-11-27T09:00:00.000Z',
          expires_at: null,
          updated_at: '2026-11-27T09:00:00.000Z',
        },
        {
          id: 'memory-pending',
          tenant_id: tenantId,
          customer_id: customerId,
          memory_type: 'fact',
          content: 'PENDING_MEMORY_MUST_NOT_LEAK',
          source_type: 'agent_inferred',
          verification_status: 'unverified',
          approval_state: 'pending_review',
          sensitivity: 'normal',
          is_active: true,
          confidence: 0.5,
          approved_at: null,
          expires_at: null,
          updated_at: '2026-11-27T09:00:00.000Z',
        },
        {
          id: 'memory-sensitive',
          tenant_id: tenantId,
          customer_id: customerId,
          memory_type: 'fact',
          content: 'SENSITIVE_MEMORY_MUST_NOT_LEAK',
          source_type: 'staff_entered',
          verification_status: 'staff_verified',
          approval_state: 'approved',
          sensitivity: 'sensitive',
          is_active: true,
          confidence: 1,
          approved_at: '2026-11-27T09:00:00.000Z',
          expires_at: null,
          updated_at: '2026-11-27T09:00:00.000Z',
        },
        {
          id: 'memory-foreign',
          tenant_id: tenantId,
          customer_id: foreignCustomerId,
          memory_type: 'fact',
          content: 'FOREIGN_CUSTOMER_MEMORY_MUST_NOT_LEAK',
          source_type: 'staff_entered',
          verification_status: 'staff_verified',
          approval_state: 'approved',
          sensitivity: 'normal',
          is_active: true,
          confidence: 1,
          approved_at: '2026-11-27T09:00:00.000Z',
          expires_at: null,
          updated_at: '2026-11-27T09:00:00.000Z',
        },
      ]), { status: 200 });
    }
    if (url.includes('/rest/v1/tenants?id=eq.')) {
      return new Response(JSON.stringify([{ id: tenantId, name: 'آراسب دیزل', slug: 'arasb-diesel' }]), { status: 200 });
    }
    if (url.includes('/rest/v1/tenant_settings?tenant_id=')) {
      return new Response(JSON.stringify([{ tenant_id: tenantId, settings_json: {} }]), { status: 200 });
    }
    if (url.includes('/rest/v1/knowledge_documents?tenant_id=')) {
      return new Response('[]', { status: 200 });
    }
    if (url.includes('/rest/v1/knowledge_chunks?tenant_id=')) {
      return new Response('[]', { status: 200 });
    }
    if (method === 'POST' || method === 'PATCH') {
      return new Response(JSON.stringify(Array.isArray(body) ? body : [{ id: 'saved-1', ...body }]), { status: 201 });
    }
    return new Response('[]', { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: mockFetch,
    modelAdapter: {
      generateContent: async ({ contents }) => {
        modelContents = contents;
        return { text: 'تیکت شما در حال پیگیری است.', inputTokens: 50, outputTokens: 12 };
      },
    },
  });

  const caller = makeCaller();
  const turn = await repo.runAiAssistantQuery(caller, {
    conversationId,
    queryText: 'وضعیت تیکت TKT-1405-1111 من چیست و قبلاً گفتم چه زمانی تماس پیگیری را ترجیح می‌دهم؟',
  });

  assert.equal(turn.abstained, false);
  assert.equal(turn.citations.some((citation) => citation.sourceCode === 'CRM-CUSTOMER-TICKET:TKT-1405-1111'), true);
  assert.equal(turn.citations.some((citation) => citation.sourceCode === 'CRM-CUSTOMER-MEMORY'), true);
  assert.equal(modelContents.includes('TKT-1405-1111'), true);
  assert.equal(modelContents.includes('FOREIGN_CUSTOMER_TICKET_MUST_NOT_LEAK'), false);
  assert.equal(modelContents.includes('FOREIGN_TENANT_TICKET_MUST_NOT_LEAK'), false);
  assert.equal(modelContents.includes('PRIVATE_OPERATOR_NOTE_DO_NOT_SEND_TO_AI'), false);
  assert.equal(modelContents.includes('SYSTEM_NOTE_DO_NOT_SEND_TO_AI'), false);
  assert.equal(modelContents.includes('PENDING_MEMORY_MUST_NOT_LEAK'), false);
  assert.equal(modelContents.includes('SENSITIVE_MEMORY_MUST_NOT_LEAK'), false);
  assert.equal(modelContents.includes('FOREIGN_CUSTOMER_MEMORY_MUST_NOT_LEAK'), false);
  assert.equal(modelContents.includes('مشتری ترجیح می‌دهد تماس‌های پیگیری عصر انجام شوند.'), true);

  const ticketQuery = calls.find((call) => call.url.includes('/rest/v1/tickets?tenant_id=eq.'));
  const memoryQuery = calls.find((call) => call.url.includes('/rest/v1/customer_memory_ai_context?tenant_id=eq.'));
  assert.ok(ticketQuery);
  assert.ok(memoryQuery);
  assert.ok(ticketQuery.url.includes('tenant_id=eq.' + tenantId));
  assert.ok(ticketQuery.url.includes('customer_id=eq.' + customerId));
  assert.match(ticketQuery.url, /deleted_at=is.null/);
  assert.doesNotMatch(ticketQuery.url, /select=.*description|assignee|resolution_summary/);
  assert.ok(memoryQuery.url.includes('tenant_id=eq.' + tenantId));
  assert.ok(memoryQuery.url.includes('customer_id=eq.' + customerId));
  assert.match(memoryQuery.url, /is_active=eq.true/);
  assert.match(memoryQuery.url, /memory_type/);
  assert.match(memoryQuery.url, /verification_status/);
  assert.match(memoryQuery.url, /source_conversation_id/);
  assert.match(memoryQuery.url, /source_message_id/);
  assert.match(memoryQuery.url, /source_type/);
  assert.match(memoryQuery.url, /sensitivity/);
  assert.match(memoryQuery.url, /expires_at/);
});


test('R4 Supabase customer memory workflow is tenant-scoped, append-only, and approval-gated', async () => {
  const calls: Array<{ url: string; method: string; body: any; authorization: string; apikey: string }> = [];
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const customerId = '00000000-0000-4000-8000-000000000301';
  const memoryId = '00000000-0000-4000-8000-000000000901';
  const sourceConversationId = '00000000-0000-4000-8000-000000000801';
  const sourceMessageId = '00000000-0000-4000-8000-000000000802';
  let reviewState = 'pending_review';
  let verificationStatus = 'unverified';
  let approvedAt: string | null = null;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    let body: any = null;
    if (typeof init?.body === 'string') {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    calls.push({
      url,
      method,
      body,
      authorization: headers.Authorization ?? headers.authorization ?? '',
      apikey: headers.apikey ?? '',
    });

    if (url.includes('/rest/v1/customers?id=eq.')) {
      return new Response(JSON.stringify([{ id: customerId, tenant_id: tenantId }]), { status: 200 });
    }
    if (url.includes('/rest/v1/conversations?id=eq.')) {
      return new Response(JSON.stringify([{ id: sourceConversationId, tenant_id: tenantId, customer_id: customerId }]), { status: 200 });
    }
    if (url.includes('/rest/v1/messages?id=eq.')) {
      return new Response(JSON.stringify([{ id: sourceMessageId, conversation_id: sourceConversationId, sender_type: 'human_agent', body: 'کارشناس فروش پیگیری سفارش را تأیید کرده است.' }]), { status: 200 });
    }
    if (url.endsWith('/rest/v1/customer_memories') && method === 'POST') {
      return new Response(JSON.stringify([{
        id: memoryId,
        tenant_id: tenantId,
        customer_id: customerId,
        memory_type: body.memory_type,
        content: body.content,
        confidence: body.confidence,
        source_conversation_id: body.source_conversation_id,
        source_message_id: body.source_message_id,
        source_type: body.source_type,
        sensitivity: body.sensitivity,
        created_by_user_id: body.created_by_user_id,
        created_at: '2026-11-28T10:00:00.000Z',
      }]), { status: 201 });
    }
    if (url.includes('/rest/v1/rpc/radmux_review_customer_memory') && method === 'POST') {
      reviewState = body.p_review_state;
      verificationStatus = body.p_verification_status;
      approvedAt = reviewState === 'approved' ? '2026-11-28T11:00:00.000Z' : null;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.includes('/rest/v1/customer_memory_review_queue?')) {
      return new Response(JSON.stringify([{
        id: memoryId,
        tenant_id: tenantId,
        customer_id: customerId,
        memory_type: 'preference',
        content: 'مشتری ترجیح می‌دهد تماس پیگیری عصر انجام شود.',
        confidence: 0.9,
        source_conversation_id: sourceConversationId,
        source_message_id: sourceMessageId,
        source_type: 'staff_entered',
        verification_status: verificationStatus,
        approval_state: reviewState,
        sensitivity: 'normal',
        approved_by_user_id: reviewState === 'approved' ? '00000000-0000-4000-8000-000000000201' : null,
        approved_at: approvedAt,
        expires_at: null,
        is_active: reviewState === 'approved',
        created_by_user_id: '00000000-0000-4000-8000-000000000201',
        created_at: '2026-11-28T10:00:00.000Z',
        updated_at: approvedAt ?? '2026-11-28T10:00:00.000Z',
      }]), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: mockFetch,
  });
  const caller = makeCaller();

  const created = await repo.createCustomerMemory(caller, customerId, {
    memoryType: 'preference',
    content: 'مشتری ترجیح می‌دهد تماس پیگیری عصر انجام شود.',
    sourceConversationId,
    sourceMessageId,
  });
  assert.equal(created.approvalState, 'pending_review');
  assert.equal(created.isActive, false);

  const readerCaller = makeCaller({
    permissions: caller.permissions.filter((permission) => permission !== 'tenant.settings.manage'),
  });
  assert.ok(readerCaller.permissions.includes('conversations.read'));
  assert.ok(!readerCaller.permissions.includes('tenant.settings.manage'));
  const queue = await repo.listCustomerMemories(readerCaller, customerId);
  assert.equal(queue.length, 1);
  assert.equal(queue[0]?.approvalState, 'pending_review');

  const approved = await repo.reviewCustomerMemory(caller, customerId, memoryId, {
    reviewState: 'approved',
    verificationStatus: 'staff_verified',
    decisionReason: 'پیام منبع با ترجیح اعلام‌شده مشتری سازگار است.',
  });
  assert.equal(approved.approvalState, 'approved');
  assert.equal(approved.verificationStatus, 'staff_verified');
  assert.equal(approved.isActive, true);

  const insert = calls.find((call) => call.method === 'POST' && call.url.endsWith('/rest/v1/customer_memories'));
  const review = calls.find((call) => call.method === 'POST' && call.url.includes('/rest/v1/rpc/radmux_review_customer_memory'));
  assert.ok(insert);
  assert.ok(review);
  assert.equal(insert.authorization, 'Bearer firebase.user.jwt');
  assert.equal(insert.apikey, 'mock-publishable-key');
  assert.equal(insert.body.source_type, 'staff_entered');
  assert.equal(insert.body.source_conversation_id, sourceConversationId);
  assert.equal(insert.body.source_message_id, sourceMessageId);
  assert.ok(calls.some((call) => call.url.includes(`/rest/v1/messages?id=eq.${sourceMessageId}`) && call.url.includes('sender_type=in.(customer,human_agent)')));
  assert.equal(insert.body.sensitivity, 'normal');
  assert.equal(insert.body.created_by_user_id, caller.appUserId);
  assert.equal(review.body.p_tenant_id, tenantId);
  assert.equal(review.body.p_customer_id, customerId);
  assert.equal(review.body.p_memory_id, memoryId);
  assert.equal(review.body.p_reviewer_user_id, undefined);
  assert.equal(review.body.p_verification_status, 'staff_verified');
  assert.equal(review.body.p_decision_reason, 'پیام منبع با ترجیح اعلام‌شده مشتری سازگار است.');
  assert.ok(calls.some((call) => call.url.includes('/rest/v1/customer_memory_review_queue?tenant_id=eq.')));
});


test('R4 Gemini semantic reindex is tenant/document scoped, batched, and persists 1536d vectors', async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const documentId = '00000000-0000-4000-8000-000000000801';
  const chunkIds = [
    '00000000-0000-4000-8000-000000000901',
    '00000000-0000-4000-8000-000000000902',
  ];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: any = null;
    if (typeof init?.body === 'string') {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    calls.push({ url, method, body });

    if (url.includes('/rest/v1/knowledge_documents?id=eq.')) {
      return new Response(JSON.stringify([{ id: documentId, tenant_id: tenantId, title: 'کاتالوگ فنی آراسب' }]), { status: 200 });
    }
    if (url.includes('/rest/v1/knowledge_chunks?') && url.includes('semantic_embedding=is.null') && !url.includes('select=id&limit=1000')) {
      return new Response(JSON.stringify([
        { id: chunkIds[0], normalized_content: 'مشخصات موتور شاکمن X5000', heading_context: 'موتور', chunk_index: 1 },
        { id: chunkIds[1], normalized_content: 'شرایط گارانتی شاکمن X5000', heading_context: 'گارانتی', chunk_index: 2 },
      ]), { status: 200 });
    }
    if (
      url.includes('/rest/v1/knowledge_chunks?') &&
      url.includes('semantic_embedding=not.is.null') &&
      url.includes('select=id&limit=1000')
    ) {
      return new Response(JSON.stringify([{ id: chunkIds[0] }, { id: chunkIds[1] }]), { status: 200 });
    }
    if (
      url.includes('/rest/v1/knowledge_chunks?') &&
      url.includes('semantic_embedding=is.null') &&
      url.includes('select=id&limit=1000')
    ) {
      return new Response('[]', { status: 200 });
    }
    if (url.includes('/rest/v1/knowledge_chunks?id=eq.') && method === 'PATCH') {
      return new Response(null, { status: 204 });
    }
    return new Response('[]', { status: 200 });
  };
  const dimensions: number[] = [];
  const embeddingInputs: string[] = [];
  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: mockFetch,
    embedAdapter: {
      async embedText({ text, dimension }) {
        dimensions.push(dimension);
        embeddingInputs.push(text);
        return Array.from({ length: dimension }, (_, index) => (index % 13) + 1);
      },
    },
  });

  const progress = await repo.reindexKnowledgeDocumentEmbeddings(makeCaller(), documentId, 0, 2);
  assert.equal(progress.processed, 2);
  assert.equal(progress.nextOffset, 3);
  assert.equal(progress.remaining, 0);
  assert.equal(progress.complete, true);
  assert.deepEqual(dimensions, [1536, 1536]);
  assert.deepEqual(embeddingInputs, [
    'title: کاتالوگ فنی آراسب | text: موتور | مشخصات موتور شاکمن X5000',
    'title: کاتالوگ فنی آراسب | text: گارانتی | شرایط گارانتی شاکمن X5000',
  ]);
  const documentRead = calls.find((call) => call.url.includes('/rest/v1/knowledge_documents?id=eq.'));
  const chunkRead = calls.find((call) => call.url.includes('/rest/v1/knowledge_chunks?') && call.url.includes('semantic_embedding=is.null') && !call.url.includes('select=id&limit=1000'));
  assert.ok(documentRead?.url.includes('select=id,title'));
  assert.ok(chunkRead?.url.includes('select=id,normalized_content,chunk_index,heading_context'));

  const patches = calls.filter((call) => call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_chunks?id=eq.'));
  assert.equal(patches.length, 2);
  for (const patch of patches) {
    assert.equal(patch.body.semantic_embedding_model, 'gemini-embedding-2');
    assert.equal(patch.body.semantic_embedding_dimension, 1536);
    assert.match(patch.body.semantic_embedding, /^\[/);
    assert.equal(patch.url.includes(`tenant_id=eq.${tenantId}`), true);
    assert.equal(patch.url.includes(`document_id=eq.${documentId}`), true);
  }
  const documentPatch = calls.find((call) => call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_documents?id=eq.'));
  assert.ok(documentPatch);
  assert.equal(documentPatch.body.semantic_embedding_model, 'gemini-embedding-2');
  assert.equal(documentPatch.body.semantic_embedding_dimension, 1536);
  assert.equal(documentPatch.body.semantic_embedding_count, 2);
  const usageCall = calls.find((call) => call.method === 'POST' && call.url.endsWith('/rest/v1/usage_records'));
  assert.ok(usageCall);
  assert.equal(usageCall.body.usage_type, 'knowledge_embedding');
  assert.equal(usageCall.body.model_name, 'gemini-embedding-2');
  assert.equal(usageCall.body.units_consumed, 2);
});


test('R4 Supabase customer voice transcript consent fails closed when lookup is missing or unavailable', async () => {
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const customerId = '00000000-0000-4000-8000-000000000301';
  const portalAccountId = '00000000-0000-4000-8000-000000000401';
  const sessionId = '00000000-0000-4000-8000-000000000501';
  const portalCaller = {
    tenantId,
    customerId,
    portalAccountId,
    firebaseUid: 'fb-customer-consent',
    email: 'customer@example.test',
    emailVerified: true,
    phone: '',
    fullName: 'Customer',
    isSandboxMode: false,
  } as any;
  const session = { id: sessionId, tenantId, customerId, portalAccountId, connectionMode: 'partial_text_relay' } as any;

  const scenarios = [
    {
      name: 'service-role consent lookup failure',
      status: 503,
      body: 'consent store unavailable',
      expected: true,
    },
    {
      name: 'no matching portal account row',
      status: 200,
      body: '[]',
      expected: true,
    },
    {
      name: 'explicitly disabled transcript consent',
      status: 200,
      body: JSON.stringify([{ recording_consent: false, consent_preferences_json: { voiceTranscriptStorage: false } }]),
      expected: true,
    },
    {
      name: 'explicit transcript-storage consent',
      status: 200,
      body: JSON.stringify([{ recording_consent: false, consent_preferences_json: { voiceTranscriptStorage: true } }]),
      expected: false,
    },
    {
      name: 'legacy recording consent does not override explicit transcript-storage opt-out',
      status: 200,
      body: JSON.stringify([{ recording_consent: true, consent_preferences_json: { voiceTranscriptStorage: false } }]),
      expected: true,
    },
    {
      name: 'explicit redaction request overrides stored consent',
      status: 200,
      body: JSON.stringify([{ recording_consent: true, consent_preferences_json: { voiceTranscriptStorage: true } }]),
      expected: true,
      redact: true,
    },
  ] as const;

  for (const scenario of scenarios) {
    let capturedInput: any = null;
    const repo = new SupabaseV1DomainRepository({
      overrideEnv: {
        SUPABASE_URL: 'https://mock-project.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
        SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
      },
      fetchImpl: async () => new Response(scenario.body, { status: scenario.status }),
    });
    (repo as any).listVoiceSessions = async () => [session];
    (repo as any).processVoiceTurn = async (_caller: unknown, _id: string, input: any) => {
      capturedInput = input;
      return { session };
    };

    await repo.processCustomerPortalVoiceTurn(portalCaller, sessionId, {
      spokenText: 'customer private voice content',
      redactTranscriptByConsent: (scenario as any).redact,
    });
    assert.equal(
      capturedInput?.redactTranscriptByConsent,
      scenario.expected,
      scenario.name,
    );
  }
});


test('R5 Supabase Customer Portal requires explicit recording consent before Live WebRTC session, token, or audio turn', async () => {
  const tenantId = '00000000-0000-4000-8000-000000000011';
  const customerId = '00000000-0000-4000-8000-000000000311';
  const portalAccountId = '00000000-0000-4000-8000-000000000411';
  const sessionId = '00000000-0000-4000-8000-000000000511';
  const portalCaller = {
    tenantId,
    customerId,
    portalAccountId,
    firebaseUid: 'fb-customer-recording-consent',
    email: 'customer@example.test',
    emailVerified: true,
    phone: '',
    fullName: 'Customer',
    isSandboxMode: false,
  } as any;
  const deniedConsent = JSON.stringify([{
    recording_consent: false,
    consent_preferences_json: { voiceTranscriptStorage: true },
  }]);
  const makeRepo = () => new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
      SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
    },
    fetchImpl: async () => new Response(deniedConsent, { status: 200 }),
  });

  const startRepo = makeRepo();
  await assert.rejects(
    () => startRepo.startCustomerPortalVoiceSession(portalCaller, {
      connectionMode: 'live_webrtc',
      idempotencyKey: 'recording-consent-start-denied',
    }),
    (error: any) => error?.statusCode === 403 && error?.errorCode === 'VOICE_RECORDING_CONSENT_REQUIRED',
  );

  const tokenRepo = makeRepo();
  await assert.rejects(
    () => tokenRepo.createCustomerPortalVoiceLiveToken(portalCaller, { sessionId }),
    (error: any) => error?.statusCode === 403 && error?.errorCode === 'VOICE_RECORDING_CONSENT_REQUIRED',
  );

  const turnRepo = makeRepo();
  let processVoiceTurnCalled = false;
  (turnRepo as any).listVoiceSessions = async () => [{
    id: sessionId,
    tenantId,
    customerId,
    portalAccountId,
    connectionMode: 'live_webrtc',
    status: 'active',
  }];
  (turnRepo as any).processVoiceTurn = async () => {
    processVoiceTurnCalled = true;
    return { session: { id: sessionId } };
  };
  await assert.rejects(
    () => turnRepo.processCustomerPortalVoiceTurn(portalCaller, sessionId, {
      spokenText: 'private voice content',
    }),
    (error: any) => error?.statusCode === 403 && error?.errorCode === 'VOICE_RECORDING_CONSENT_REQUIRED',
  );
  assert.equal(processVoiceTurnCalled, false, 'No audio turn may be processed after consent is denied');
});

test('R6 Supabase knowledge publication persists every eligible chunk before publishing the parent document', async () => {
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const documentId = '00000000-0000-4000-8000-000000000801';
  const caller = makeCaller({ tenantId });
  const timestamp = '2026-12-03T15:00:00.000Z';
  const baseDocument = {
    id: documentId,
    tenant_id: tenantId,
    code: 'DOC-PUBLISH-001',
    title: 'سند انتشار',
    category: 'general',
    file_type: 'MD',
    file_size_bytes: 100,
    storage_path: null,
    version: '1.0.0',
    status: 'draft',
    approval_state: 'pending_review',
    checksum_sha256: 'doc-checksum',
    normalized_content: 'محتوای آزمون انتشار',
    summary: 'سند آزمون',
    chunk_count: 2,
    embedding_provider: 'deterministic_hybrid_64d',
    embedding_model: 'deterministic-hybrid-64d',
    embedding_dimension: 64,
    semantic_embedding_model: null,
    semantic_embedding_dimension: null,
    semantic_embedding_count: 0,
    authoritative_for: [],
    error_message: null,
    created_at: timestamp,
    updated_at: timestamp,
  };
  const baseChunks = [
    {
      id: '00000000-0000-4000-8000-000000000901',
      content: 'مشخصات موتور X5000 در سند ثبت شده است.',
      metadata: {},
    },
    {
      id: '00000000-0000-4000-8000-000000000902',
      content: 'شرایط گارانتی محصول در سند ثبت شده است.',
      metadata: {},
    },
  ];

  async function runPublication(
    chunkWriteMode: 'success' | 'empty',
    initiallyPublished = false,
  ) {
    const sourceDocument = {
      ...baseDocument,
      status: initiallyPublished ? 'published' : 'draft',
      approval_state: initiallyPublished ? 'published' : 'pending_review',
    };
    const calls: Array<{ url: string; method: string; body: any; prefer: string | null }> = [];
    const repo = new SupabaseV1DomainRepository({
      overrideEnv: {
        SUPABASE_URL: 'https://mock-project.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
        SUPABASE_PUBLISHABLE_KEY: 'mock-publishable-key',
      },
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = (init?.method ?? 'GET').toUpperCase();
        let body: any = null;
        if (typeof init?.body === 'string') body = JSON.parse(init.body);
        const prefer = new Headers(init?.headers).get('Prefer');
        calls.push({ url, method, body, prefer });

        if (url.includes('/rest/v1/knowledge_documents?id=eq.') && method === 'GET') {
          return new Response(JSON.stringify([sourceDocument]), { status: 200 });
        }
        if (url.includes('/rest/v1/knowledge_chunks?tenant_id=eq.') && method === 'GET') {
          return new Response(JSON.stringify(baseChunks), { status: 200 });
        }
        if (url.includes('/rest/v1/knowledge_chunks?id=eq.') && method === 'PATCH') {
          if (chunkWriteMode === 'empty') return new Response('[]', { status: 200 });
          const updatedId = new URL(url).searchParams.get('id')?.replace(/^eq\./, '') ?? '';
          return new Response(JSON.stringify([{ id: updatedId, ...body }]), { status: 200 });
        }
        if (url.includes('/rest/v1/knowledge_documents?id=eq.') && method === 'PATCH') {
          return new Response(JSON.stringify([{
            ...sourceDocument,
            ...body,
            status: body.status,
            approval_state: body.approval_state,
          }]), { status: 200 });
        }
        return new Response('[]', { status: 200 });
      },
    });
    try {
      const result = await repo.updateKnowledgeDocumentState(caller, documentId, {
        status: 'published',
        approvalState: 'published',
      });
      return { result, calls, error: null as unknown };
    } catch (error) {
      return { result: null, calls, error };
    }
  }

  const successful = await runPublication('success');
  assert.equal(successful.error, null);
  const chunkPatches = successful.calls.filter((call) =>
    call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_chunks?id=eq.'),
  );
  const documentPatchIndex = successful.calls.findIndex((call) =>
    call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_documents?id=eq.'),
  );
  assert.equal(chunkPatches.length, 2);
  assert.ok(chunkPatches.every((call) => call.prefer === 'return=representation'));
  assert.ok(chunkPatches.every((call) => call.body.metadata.approval_status === 'published'));
  assert.ok(chunkPatches.every((call) => call.body.metadata.customer_facing_eligible === true));
  assert.ok(documentPatchIndex > Math.max(
    ...successful.calls.map((call, index) =>
      call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_chunks?id=eq.') ? index : -1,
    ),
  ));
  assert.equal(successful.result?.status, 'published');
  assert.equal(successful.result?.approvalState, 'published');

  // Legacy Published documents must also reconcile missing/incomplete chunk metadata.
  const legacyPublished = await runPublication('success', true);
  assert.equal(legacyPublished.error, null);
  assert.equal(
    legacyPublished.calls.filter((call) =>
      call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_chunks?id=eq.'),
    ).length,
    2,
  );
  assert.equal(
    legacyPublished.calls.some((call) =>
      call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_documents?id=eq.'),
    ),
    true,
  );

  const failed = await runPublication('empty');
  assert.equal((failed.error as any)?.errorCode, 'KNOWLEDGE_PUBLICATION_PERSISTENCE_FAILED');
  assert.equal(
    failed.calls.some((call) => call.method === 'PATCH' && call.url.includes('/rest/v1/knowledge_documents?id=eq.')),
    false,
    'The parent document must remain Draft when a chunk write is filtered or unconfirmed',
  );
});
