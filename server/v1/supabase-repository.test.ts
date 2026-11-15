import assert from 'node:assert/strict';
import test from 'node:test';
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
