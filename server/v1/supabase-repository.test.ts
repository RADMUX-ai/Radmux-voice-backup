import assert from 'node:assert/strict';
import test from 'node:test';
import { createCipheriv } from 'node:crypto';
import { SupabaseV1DomainRepository } from './domain-repository';
import { ROLE_PERMISSION_MATRIX } from './domain-repository';
import type { V1CallerContext } from './types';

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

    if (url.includes('/rest/v1/tenant_subscriptions?tenant_id=')) {
      return new Response(
        JSON.stringify([{
          tenant_id: '00000000-0000-4000-8000-000000000001',
          plan_code: 'growth',
          status: 'active',
          current_period_start: '2026-11-01T00:00:00.000Z',
          current_period_end: '2026-12-01T00:00:00.000Z',
          ai_runs_limit: 5000,
          voice_minutes_limit: 600,
          knowledge_docs_limit: 100,
          seats_limit: 15,
        }]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/ai_runs?tenant_id=') && method === 'GET') {
      return new Response('[]', { status: 200 });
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
      RADMUX_WEBHOOK_ENCRYPTION_KEY: Buffer.alloc(32, 0x42).toString('base64url'),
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
  const webhookEncryptionKey = Buffer.alloc(32, 0x42);
  const webhookSecret = 'whsec_test_original_secret_material';
  const webhookIv = Buffer.alloc(12, 0x24);
  const webhookCipher = createCipheriv('aes-256-gcm', webhookEncryptionKey, webhookIv);
  const webhookCiphertext = Buffer.concat([
    webhookCipher.update(webhookSecret, 'utf8'),
    webhookCipher.final(),
  ]);
  const encryptedWebhookSecret = [
    'v1',
    webhookIv.toString('base64url'),
    webhookCipher.getAuthTag().toString('base64url'),
    webhookCiphertext.toString('base64url'),
  ].join('.');
  let inviteClaimed = false;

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

    if (url.endsWith('/rest/v1/rpc/store_webhook_endpoint_secret') && method === 'POST') {
      return new Response('null', { status: 200 });
    }
    if (url.endsWith('/rest/v1/rpc/get_webhook_endpoint_secret') && method === 'POST') {
      return new Response(JSON.stringify(encryptedWebhookSecret), { status: 200 });
    }
    if (url === 'https://webhook.example.com/hook') {
      return new Response('accepted', { status: 202 });
    }

    // Transactional tenant provisioning RPC
    if (url.endsWith('/rest/v1/rpc/provision_tenant_with_owner') && method === 'POST') {
      return new Response(JSON.stringify({
        id: tenantId,
        name: parsedBody.p_name,
        slug: parsedBody.p_slug,
        status: 'active',
        planId: parsedBody.p_plan_code,
        primaryDomain: parsedBody.p_primary_domain,
        domainVerifiedAt: null,
        displayNameFa: parsedBody.p_name,
        supportPhone: parsedBody.p_support_phone,
        supportEmail: parsedBody.p_support_email,
        workingHoursFa: parsedBody.p_working_hours_fa,
        createdAt: nowIso,
        updatedAt: nowIso,
      }), { status: 200 });
    }

    // Transactional invitation acceptance RPC
    if (url.endsWith('/rest/v1/rpc/accept_team_invitation_atomic') && method === 'POST') {
      if (inviteClaimed) return new Response('{"message":"INVALID_OR_EXPIRED_TEAM_INVITE"}', { status: 403 });
      inviteClaimed = true;
      return new Response(JSON.stringify({
        invitation: {
          id: invId,
          tenantId,
          email: 'agent@arasbdiesel.com',
          fullName: 'کارشناس جدید',
          roleName: 'support_agent',
          departmentFa: 'پشتیبانی',
          status: 'accepted',
          invitedByName: 'مالک تست',
          acceptedByUserId: '00000000-0000-4000-8000-000000000801',
          acceptedAt: nowIso,
          expiresAt: '2099-01-01T00:00:00.000Z',
          createdAt: nowIso,
        },
        member: {
          id: '00000000-0000-4000-8000-000000000901',
          tenantId,
          fullName: 'کارشناس جدید',
          email: 'agent@arasbdiesel.com',
          roleName: 'support_agent',
          roleTitleFa: 'کارشناس پشتیبانی',
          departmentFa: 'پشتیبانی',
          status: 'active',
          permissions: ['tenant.read', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read'],
          activeConversations: 0,
          lastActiveAt: nowIso,
        },
        tenantSlug: 'arasb-diesel',
      }), { status: 200 });
    }

    // Tenant discovery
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
    if (url.includes('/rest/v1/tenants') && method === 'POST') {
      return new Response(JSON.stringify([parsedBody]), { status: 201 });
    }
    if (url.includes('/rest/v1/tenant_settings?tenant_id=eq.') && method === 'PATCH') {
      return new Response(JSON.stringify([{ tenant_id: parsedBody?.tenant_id ?? tenantId }]), { status: 200 });
    }
    if (url.includes('/rest/v1/roles?tenant_id=eq.')) {
      return new Response(JSON.stringify([{ id: '00000000-0000-4000-8000-000000000999', name: 'support_agent', description: 'پشتیبانی' }]), { status: 200 });
    }

    // Team invitations single-use atomic claim
    if (url.includes('/rest/v1/team_invitations?token_hash=')) {
      return new Response(
        JSON.stringify([
          {
            id: invId,
            tenant_id: tenantId,
            email: 'agent@arasbdiesel.com',
            full_name: 'کارشناس جدید',
            role_name: 'support_agent',
            department_fa: 'پشتیبانی',
            status: inviteClaimed ? 'accepted' : 'pending',
            expires_at: '2099-01-01T00:00:00.000Z',
            created_at: nowIso,
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes(`/rest/v1/team_invitations?id=eq.${invId}&status=eq.pending`) && method === 'PATCH') {
      if (inviteClaimed) return new Response('[]', { status: 200 });
      inviteClaimed = true;
      return new Response(JSON.stringify([{ id: invId, status: 'accepted' }]), { status: 200 });
    }
    if (url.includes('/rest/v1/tenants?id=eq.')) {
      return new Response(JSON.stringify([{ id: tenantId, name: 'آراسب', slug: 'arasb-diesel', status: 'active' }]), { status: 200 });
    }

    // Privacy deletion review
    if (url.includes(`/rest/v1/data_privacy_requests?id=eq.${reqId}`) && method === 'PATCH') {
      return new Response(
        JSON.stringify([
          {
            id: reqId,
            tenant_id: tenantId,
            customer_id: custId,
            portal_account_id: portalId,
            request_type: 'deletion',
            status: 'completed',
            reason: 'درخواست کاربر',
            requested_at: nowIso,
            resolved_at: nowIso,
            reviewer_note: 'تایید و ناشناس‌سازی شد',
          },
        ]),
        { status: 200 },
      );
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
            signing_secret_hash: 'secret-hash',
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
            current_period_start: nowIso,
            current_period_end: '2099-01-01T00:00:00.000Z',
            updated_at: nowIso,
          },
        ]),
        { status: 200 },
      );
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
      RADMUX_WEBHOOK_ENCRYPTION_KEY: webhookEncryptionKey.toString('base64url'),
    },
    fetchImpl: mockFetch,
  });
  const caller = makeCaller();

  // 1. Multi-tenant listing across memberships
  const tenants = await repo.listTenantsForCaller(caller);
  assert.equal(tenants.length, 2);

  // 2. Tenant provisioning is delegated to one transaction RPC; Tenant Admin cannot self-promote.
  const provisioned = await repo.createTenantProvisioning(caller, { name: 'آریا دیزل', slug: 'arya-diesel' });
  assert.equal(provisioned.slug, 'arya-diesel');
  const provisioningRpc = calls.find((call) => call.method === 'POST' && call.url.endsWith('/rest/v1/rpc/provision_tenant_with_owner'));
  assert.equal(provisioningRpc?.body?.p_source_tenant_id, caller.tenantId);
  assert.equal(provisioningRpc?.body?.p_actor_app_user_id, caller.appUserId);
  assert.equal(calls.some((call) => call.url.endsWith('/rest/v1/tenants') && call.method === 'POST'), false);

  await assert.rejects(
    () => repo.createTenantProvisioning(makeCaller({ roleName: 'tenant_admin' }), { name: 'نباید ساخته شود', slug: 'must-not-provision' }),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'TENANT_OWNER_REQUIRED',
  );

  // 3. Team invitation acceptance is one transaction RPC using the verified Firebase UID and email.
  const accepted = await repo.acceptTeamInvitation({
    token: 'tinv_valid_raw_token',
    firebaseUid: 'fb-real-agent-uid',
    email: 'agent@arasbdiesel.com',
  });
  assert.equal(accepted.member.roleName, 'support_agent');
  const acceptRpc = calls.find((call) => call.method === 'POST' && call.url.endsWith('/rest/v1/rpc/accept_team_invitation_atomic'));
  assert.equal(acceptRpc?.body?.p_firebase_uid, 'fb-real-agent-uid');
  assert.equal(acceptRpc?.body?.p_email, 'agent@arasbdiesel.com');
  await assert.rejects(
    () => repo.acceptTeamInvitation({ token: 'tinv_valid_raw_token', firebaseUid: 'fb-real-agent-uid', email: 'agent@arasbdiesel.com' }),
    (err: any) => err?.statusCode === 403,
  );

  // 4. Privacy deletion writes resolved_at/reviewer_note and anonymizes customer & portal account
  const reviewed = await repo.reviewDataPrivacyRequest(caller, reqId, { status: 'completed', notes: 'تایید و ناشناس‌سازی شد' });
  assert.equal(reviewed.status, 'completed');
  const custAnon = calls.find((c) => c.method === 'PATCH' && c.url.includes(`/rest/v1/customers?id=eq.${custId}`));
  assert.equal(custAnon?.body?.email, null);
  const portalAnon = calls.find((c) => c.method === 'PATCH' && c.url.includes(`/rest/v1/customer_portal_accounts?id=eq.${portalId}`));
  assert.equal(portalAnon?.body?.status, 'suspended');

  // 5. Channel integration & Webhook secret vault
  await assert.rejects(
    () => repo.createTeamInvitation(
      makeCaller({ roleName: 'tenant_admin' }),
      { email: 'owner-escalation@example.test', fullName: 'Escalation', roleName: 'tenant_owner' },
    ),
    (err: any) => err?.statusCode === 403 && err?.errorCode === 'ROLE_ASSIGNMENT_FORBIDDEN',
  );

  const createdWebhook = await repo.createWebhookEndpoint(caller, {
    name: 'ERP Sync New',
    targetUrl: 'https://hooks.example.com/radmux',
    subscribedEvents: ['ticket.created'],
  });
  assert.ok(createdWebhook.signingSecret.startsWith('whsec_'));
  const endpointPost = calls.find((call) => call.method === 'POST' && call.url.endsWith('/rest/v1/webhook_endpoints'));
  assert.ok(endpointPost?.body?.signing_secret_hash);
  assert.equal(Object.hasOwn(endpointPost?.body ?? {}, 'signing_secret_ciphertext'), false);
  const storeSecretRpc = calls.find((call) => call.method === 'POST' && call.url.endsWith('/rest/v1/rpc/store_webhook_endpoint_secret'));
  assert.equal(storeSecretRpc?.body?.p_webhook_endpoint_id, createdWebhook.endpoint.id);
  assert.match(storeSecretRpc?.body?.p_secret_ciphertext ?? '', /^v1\./);

  await assert.rejects(
    () => repo.createWebhookEndpoint(caller, {
      name: 'Internal target',
      targetUrl: 'https://127.0.0.1/admin',
      subscribedEvents: ['ticket.created'],
    }),
    (err: any) => err?.statusCode === 400 && err?.errorCode === 'WEBHOOK_TARGET_FORBIDDEN',
  );

  const ch = await repo.upsertChannelIntegration(caller, { channelType: 'web_chat', displayNameFa: 'چت وب', configSummary: 'فعال' });
  assert.equal(ch.displayNameFa, 'چت وب');
  const chPost = calls.find((c) => c.method === 'POST' && c.url.includes('channel_integrations?on_conflict=tenant_id,channel_type'));
  assert.equal(chPost?.body?.display_name, 'چت وب');
  assert.deepEqual(chPost?.body?.config_json, { summary: 'فعال' });

  const delivery = await repo.testDispatchWebhook(caller, epId);
  assert.equal(delivery.statusCode, 202);
  const secretRpc = calls.find((c) => c.method === 'POST' && c.url.endsWith('/rest/v1/rpc/get_webhook_endpoint_secret'));
  assert.equal(secretRpc?.body?.p_webhook_endpoint_id, epId);
  assert.equal(delivery.success, true);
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
