import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProductHealthReadinessMatrix } from './product-readiness';

const baseInput = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  env: {},
  publishedDocs: [],
  totalChunksCount: 0,
  widgetInstallation: null,
  totalConversationsCount: 0,
  totalTicketsCount: 0,
};

test('Product readiness never reports LIVE from configuration or static capability declarations alone', () => {
  const result = buildProductHealthReadinessMatrix({
    ...baseInput,
    runtimeMode: 'live_supabase',
    env: {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-value',
      SUPABASE_PUBLISHABLE_KEY: 'publishable-test-value',
      FIREBASE_PROJECT_ID: 'firebase-project',
      FIREBASE_CLIENT_EMAIL: 'worker@firebase-project.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: 'test-private-key',
      GEMINI_API_KEY: 'test-gemini-key',
    },
  });

  assert.equal(result.counts.live, 0);
  assert.ok(result.capabilities.every((capability) => capability.status !== 'LIVE'));
  assert.ok(result.capabilities.every((capability) => capability.completionPercent === 0));
  assert.equal(result.capabilities.find((item) => item.id === 'mod-widget')?.status, 'NOT_BUILT');
});

test('Product readiness accepts only explicitly supplied trusted live evidence IDs', () => {
  const result = buildProductHealthReadinessMatrix({
    ...baseInput,
    runtimeMode: 'live_supabase',
    env: {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-value',
      SUPABASE_PUBLISHABLE_KEY: 'publishable-test-value',
      FIREBASE_PROJECT_ID: 'firebase-project',
      FIREBASE_CLIENT_EMAIL: 'worker@firebase-project.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: 'test-private-key',
      GEMINI_API_KEY: 'test-gemini-key',
    },
    verifiedCapabilityIds: ['mod-admin-inbox'],
  });

  const inbox = result.capabilities.find((item) => item.id === 'mod-admin-inbox');
  const crm = result.capabilities.find((item) => item.id === 'mod-admin-crm');
  assert.equal(inbox?.status, 'LIVE');
  assert.equal(inbox?.completionPercent, 100);
  assert.equal(crm?.status, 'PARTIAL');
  assert.equal(crm?.completionPercent, 0);
  assert.equal(result.counts.live, 1);
});

test('Sandbox capabilities are DEMO and cannot be promoted to LIVE by supplied evidence IDs', () => {
  const result = buildProductHealthReadinessMatrix({
    ...baseInput,
    runtimeMode: 'sandbox_memory',
    verifiedCapabilityIds: ['mod-admin-inbox', 'mod-admin-crm'],
  });

  assert.equal(result.counts.live, 0);
  assert.equal(result.capabilities.find((item) => item.id === 'mod-admin-inbox')?.status, 'DEMO');
  assert.equal(result.capabilities.find((item) => item.id === 'mod-admin-crm')?.status, 'DEMO');
  assert.ok(result.capabilities.every((capability) => capability.completionPercent === 0));
});

test('HTTP /api/v1/health/product-readiness ignores client-injected verifiedCapabilityIds in query or headers', async () => {
  const { evaluateV1ApiRequest } = await import('./api-router');
  const { InMemoryV1DomainRepository } = await import('./domain-repository');
  const repo = new InMemoryV1DomainRepository(true);

  const res = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/health/product-readiness?verifiedCapabilityIds=mod-admin-inbox,mod-auth-tenancy',
      headers: {
        authorization: 'Bearer test_token_tenant-arasb-001__tenant_owner__owner-1',
        'x-radmux-verified-capabilities': 'mod-admin-inbox,mod-auth-tenancy',
      },
    },
    {
      repo,
      env: { NODE_ENV: 'test', RADMUX_ENABLE_V1_SANDBOX: 'true' },
    },
  );

  assert.equal(res.statusCode, 200);
  const matrix = (res.body as any).matrix;
  assert.equal(matrix.counts.live, 0);
  assert.ok(matrix.modules.every((c: any) => c.status !== 'LIVE'));
});

