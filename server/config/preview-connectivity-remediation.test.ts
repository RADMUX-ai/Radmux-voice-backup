import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  evaluateEnvironmentDiagnostics,
  evaluateEnvironmentDiagnosticsWithProbes,
} from './env-diagnostics';
import {
  computeSupabaseRepoCacheFingerprint,
  hasSupabaseServerConfig as hasSharedSupabaseServerConfig,
  isValidSupabaseServerUrl as isSharedValidSupabaseServerUrl,
} from '../supabase/config-validator';
import {
  resolveSupabaseAdminConfig,
  SupabaseConfigError,
} from '../supabase/admin-client';
import {
  getDefaultV1DomainRepository,
  hasSupabaseServerConfig,
  InMemoryV1DomainRepository,
  isV1SandboxAllowed,
  isValidSupabaseServerUrl,
  resetSharedV1DomainRepositoryCacheForTests,
  SupabaseV1DomainRepository,
  V1AuthError,
} from '../v1/domain-repository';
import { evaluateV1ApiRequest } from '../v1/api-router';
import {
  classifyPublicTenantBrandingFailure,
  fetchPublicTenantBranding,
  isClientDevSandboxHeaderEnabled,
  PublicTenantBrandingError,
} from '../../src/lib/api/v1-client';
import {
  getInitialDemoFixturesEnabled,
  resolveEffectiveDemoFixturesEnabled,
} from '../../src/utils/workspace-domain';

test('1. vite.config.ts NEVER auto-enables RADMUX_ENABLE_V1_SANDBOX in Preview or Dev', () => {
  const viteConfigSource = fs.readFileSync(
    path.resolve(process.cwd(), 'vite.config.ts'),
    'utf-8',
  );
  assert.equal(
    /RADMUX_ENABLE_V1_SANDBOX\s*=\s*['"]true['"]/.test(viteConfigSource),
    false,
    'vite.config.ts must never assign RADMUX_ENABLE_V1_SANDBOX = "true" automatically.',
  );
});

test('2. .env.example is AI-Studio-Preview-safe (Production secrets commented out, fail-closed sandbox flags active, canonical Production doc referenced)', () => {
  const envExample = fs.readFileSync(
    path.resolve(process.cwd(), '.env.example'),
    'utf-8',
  );
  assert.equal(envExample.includes('Current Phase: Phase 0'), false);
  assert.ok(envExample.includes('RADMUX_ENABLE_V1_SANDBOX=false'));
  assert.ok(envExample.includes('VITE_ENABLE_SANDBOX_HEADER=false'));
  assert.ok(envExample.includes('docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md'));
  // Production secrets MUST be commented out in .env.example so AI Studio Preview does not prompt for them
  assert.equal(/^SUPABASE_URL=/m.test(envExample), false);
  assert.equal(/^SUPABASE_SERVICE_ROLE_KEY=/m.test(envExample), false);
  assert.equal(/^FIREBASE_PRIVATE_KEY=/m.test(envExample), false);
  assert.equal(/^GEMINI_API_KEY=/m.test(envExample), false);
  assert.equal(/^RADMUX_WORKER_SECRET=/m.test(envExample), false);
  assert.equal(/^RADMUX_WEBHOOK_ENCRYPTION_KEY=/m.test(envExample), false);
  assert.equal(envExample.includes('elsnfkftiyxutdcsswee.supabase.co'), false);
  assert.equal(envExample.includes('BEGIN PRIVATE KEY'), false);
  assert.ok(
    fs.existsSync(
      path.resolve(process.cwd(), 'docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md'),
    ),
  );
});

test('3. Client sandbox header and login sandbox buttons require explicit DEV + VITE_ENABLE_SANDBOX_HEADER === "true"', () => {
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: undefined }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: '' }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: 'false' }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: false, VITE_ENABLE_SANDBOX_HEADER: 'true' }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: 'true' }), true);
});

test('4. Server Sandbox fails closed unless NODE_ENV !== production AND RADMUX_ENABLE_V1_SANDBOX === "true"', () => {
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'development' }), false);
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'development', RADMUX_ENABLE_V1_SANDBOX: 'false' }), false);
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'production', RADMUX_ENABLE_V1_SANDBOX: 'true' }), false);
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'test', RADMUX_ENABLE_V1_SANDBOX: 'true' }), true);
});

test('5. Client-side UI Demo Fixtures default to false even in Vite Dev/Preview and are strictly impossible in Production', () => {
  assert.equal(getInitialDemoFixturesEnabled(true), false);
  assert.equal(getInitialDemoFixturesEnabled(false), false);
  assert.equal(resolveEffectiveDemoFixturesEnabled(true, false), false);
  assert.equal(resolveEffectiveDemoFixturesEnabled(true, true), true);
  assert.equal(resolveEffectiveDemoFixturesEnabled(false, true), false);

  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
  assert.equal(
    /useState<boolean>\(\s*isDevRuntime\s*\)/.test(appSource),
    false,
    'App.tsx must NEVER initialize demoFixturesEnabled to isDevRuntime.',
  );
});

test('6. Shared validator unifies server/supabase/admin-client.ts and server/v1/domain-repository.ts URL & placeholder rules', () => {
  assert.equal(isValidSupabaseServerUrl(''), false);
  assert.equal(isValidSupabaseServerUrl('YOUR_SUPABASE_URL'), false);
  assert.equal(isValidSupabaseServerUrl('<project-url>'), false);
  assert.equal(isValidSupabaseServerUrl('http://insecure-remote.supabase.co'), false);
  assert.equal(isValidSupabaseServerUrl('https://demo-project.supabase.co'), true);
  assert.equal(isValidSupabaseServerUrl('http://127.0.0.1:54321'), true);
  assert.equal(isValidSupabaseServerUrl('https://demo-project.supabase.co'), isSharedValidSupabaseServerUrl('https://demo-project.supabase.co'));

  const invalidCases: Record<string, string | undefined>[] = [
    { SUPABASE_URL: 'http://insecure.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'RADMUX_LOCAL_SUPABASE_SERVER_MARKER_0001' },
    { SUPABASE_URL: 'https://demo-project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'MY_PLACEHOLDER_KEY' },
    { SUPABASE_URL: 'YOUR_SUPABASE_URL', SUPABASE_SERVICE_ROLE_KEY: 'RADMUX_LOCAL_SUPABASE_SERVER_MARKER_0001' },
    { SUPABASE_URL: 'https://demo-project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '<replace-me>' },
  ];

  for (const envCase of invalidCases) {
    assert.equal(hasSupabaseServerConfig(envCase), false);
    assert.equal(hasSharedSupabaseServerConfig(envCase), false);
    assert.throws(
      () => resolveSupabaseAdminConfig(envCase),
      (err: unknown) => err instanceof SupabaseConfigError && err.statusCode === 503,
    );
  }

  const validEnv = {
    SUPABASE_URL: 'https://demo-project.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'RADMUX_LOCAL_SUPABASE_SERVER_MARKER_0001',
  };
  assert.equal(hasSupabaseServerConfig(validEnv), true);
  const resolved = resolveSupabaseAdminConfig(validEnv);
  assert.equal(resolved.supabaseUrl, 'https://demo-project.supabase.co');
  assert.equal(resolved.serviceRoleKey, 'RADMUX_LOCAL_SUPABASE_SERVER_MARKER_0001');
});

test('7. Same-length Supabase service-role key rotation invalidates cached SupabaseV1DomainRepository using SHA-256 fingerprint', () => {
  resetSharedV1DomainRepositoryCacheForTests();
  const keyA = 'RADMUX_LOCAL_SUPABASE_ROTATION_MARKER_ALPHA_0001';
  const keyB = 'RADMUX_LOCAL_SUPABASE_ROTATION_MARKER_BRAVO_0002';
  assert.equal(keyA.length, keyB.length, 'Test keys must have identical length');

  const fpA = computeSupabaseRepoCacheFingerprint('https://demo-project.supabase.co', keyA);
  const fpB = computeSupabaseRepoCacheFingerprint('https://demo-project.supabase.co', keyB);
  assert.notEqual(fpA, fpB);
  assert.equal(fpA.includes(keyA), false);
  assert.equal(fpB.includes(keyB), false);

  const repoA1 = getDefaultV1DomainRepository({
    NODE_ENV: 'development',
    RADMUX_ENABLE_V1_SANDBOX: 'false',
    SUPABASE_URL: 'https://demo-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: keyA,
  });
  const repoA2 = getDefaultV1DomainRepository({
    NODE_ENV: 'development',
    RADMUX_ENABLE_V1_SANDBOX: 'false',
    SUPABASE_URL: 'https://demo-project.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: keyA,
  });
  assert.ok(repoA1 instanceof SupabaseV1DomainRepository);
  assert.strictEqual(repoA1, repoA2, 'Identical normalized URL + key should reuse cached repo');

  const repoB = getDefaultV1DomainRepository({
    NODE_ENV: 'development',
    RADMUX_ENABLE_V1_SANDBOX: 'false',
    SUPABASE_URL: 'https://demo-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: keyB,
  });
  assert.ok(repoB instanceof SupabaseV1DomainRepository);
  assert.notStrictEqual(repoA1, repoB, 'Same-length rotated service-role key MUST create a fresh repository instance');
});

test('8. Preview without Supabase fails closed with 503 V1_STORAGE_UNAVAILABLE on DB-backed routes and NEVER leaks raw env var names', () => {
  assert.throws(
    () =>
      getDefaultV1DomainRepository({
        NODE_ENV: 'development',
      }),
    (err: unknown) =>
      err instanceof V1AuthError &&
      err.statusCode === 503 &&
      err.errorCode === 'V1_STORAGE_UNAVAILABLE' &&
      !err.message.includes('SUPABASE_SERVICE_ROLE_KEY'),
  );
});

test('9. Canonical /api/v1/public/tenant returns 503 when unconfigured, 200 for existing tenant, 404 for unknown slug, and invalid routes ALWAYS return 404', async () => {
  // Unconfigured Preview -> canonical public tenant route returns 503 V1_STORAGE_UNAVAILABLE
  const unconfiguredTenantRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=arasb-diesel', headers: {} },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(unconfiguredTenantRes.statusCode, 503);
  assert.equal((unconfiguredTenantRes.body as { code?: string }).code, 'V1_STORAGE_UNAVAILABLE');

  // Unconfigured Preview -> unknown routes MUST return 404 ENDPOINT_NOT_FOUND (NEVER 503!)
  const unknownV1Res = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/nonexistent', headers: {} },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(unknownV1Res.statusCode, 404);
  assert.equal((unknownV1Res.body as { code?: string }).code, 'ENDPOINT_NOT_FOUND');

  const nonCanonicalPublicRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenants/branding?slug=arasb-diesel', headers: {} },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(nonCanonicalPublicRes.statusCode, 404);
  assert.equal((nonCanonicalPublicRes.body as { code?: string }).code, 'ENDPOINT_NOT_FOUND');

  const unknownPortalRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/does-not-exist', headers: {} },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(unknownPortalRes.statusCode, 404);
  assert.equal((unknownPortalRes.body as { code?: string }).code, 'PORTAL_ENDPOINT_NOT_FOUND');

  // Configured/injected repo -> canonical public tenant returns 200 for arasb-diesel and 404 for unknown slug
  const testRepo = new InMemoryV1DomainRepository(true);
  const foundRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=arasb-diesel', headers: {} },
    { repo: testRepo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(foundRes.statusCode, 200);
  assert.equal((foundRes.body as { ok?: boolean; tenant?: { tenantSlug?: string } }).tenant?.tenantSlug, 'arasb-diesel');

  // Vercel route captures must be forwarded under reserved names. They are not
  // business identifiers such as the actual domain query field.
  const rewrittenFoundRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/public/tenant?slug=arasb-diesel&__radmuxRouteDomain=public&__radmuxRoutePath=tenant',
      headers: {},
    },
    { repo: testRepo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(rewrittenFoundRes.statusCode, 200);
  assert.equal(
    (rewrittenFoundRes.body as { ok?: boolean; tenant?: { tenantSlug?: string } }).tenant?.tenantSlug,
    'arasb-diesel',
  );

  const notFoundRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=unknown-org-xyz', headers: {} },
    { repo: testRepo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(notFoundRes.statusCode, 404);
});

test('10. Public tenant branding client safely classifies 503, 404, non-JSON HTML proxy, Safari pattern SyntaxError, and network failures without raw browser error leakage', async () => {
  const err503 = classifyPublicTenantBrandingFailure({ httpStatus: 503, safeErrorCode: 'V1_STORAGE_UNAVAILABLE' });
  assert.equal(err503.kind, 'backend_unconfigured');
  assert.equal(err503.userMessageFa.includes('SUPABASE_SERVICE_ROLE_KEY'), false);

  const err404 = classifyPublicTenantBrandingFailure({ httpStatus: 404, safeErrorCode: 'TENANT_NOT_FOUND' });
  assert.equal(err404.kind, 'tenant_not_found');

  const errSafari = classifyPublicTenantBrandingFailure({
    httpStatus: 200,
    contentType: 'text/html; charset=utf-8',
    invalidJson: true,
    rawError: new SyntaxError('The string did not match the expected pattern.'),
  });
  assert.equal(errSafari.kind, 'invalid_response');
  assert.equal(errSafari.userMessageFa.includes('The string did not match the expected pattern'), false);

  const errNet = classifyPublicTenantBrandingFailure({
    rawError: new TypeError('Failed to fetch'),
  });
  assert.equal(errNet.kind, 'network_unreachable');
  assert.equal(errNet.userMessageFa.includes('Failed to fetch'), false);

  // Live fetch stub returning HTML error page (reproduces the WebKit SyntaxError vector)
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response('<!doctype html><html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      });

    await assert.rejects(
      () => fetchPublicTenantBranding({ slug: 'arasb-diesel' }),
      (err: unknown) =>
        err instanceof PublicTenantBrandingError &&
        err.kind === 'invalid_response' &&
        !err.userMessageFa.includes('The string did not match the expected pattern') &&
        !err.userMessageFa.includes('<html>'),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('11. Evidence-based environment diagnostics NEVER claim LIVE from key presence alone, report publicSupabaseClient, distinguish skipped vs failed probes, and leak zero secrets', async () => {
  const secretServiceRole = 'sb_secret_ultra_sensitive_do_not_leak_99999';
  const secretGeminiKey = 'AIzaSy_SUPER_SECRET_KEY_DO_NOT_LEAK';
  const secretPrivateKey = '-----BEGIN PRIVATE KEY-----\nSECRET_KEY_MATERIAL\n-----END PRIVATE KEY-----';
  const secretWorker = 'worker_secret_do_not_leak_42';
  const publicPublishableKey = 'sb_publishable_public_browser_key_12345';

  // 1) Unconfigured Preview
  const unconfigured = evaluateEnvironmentDiagnostics({
    NODE_ENV: 'development',
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
  });
  assert.equal(unconfigured.allowDevSandbox, false);
  assert.equal(unconfigured.sandboxEnabled, false);
  assert.equal(unconfigured.sandboxPolicy, 'disabled_fail_closed');
  assert.equal(unconfigured.selectedRepositoryType, 'none');
  assert.equal(unconfigured.dataMode, 'unconfigured');
  assert.equal(unconfigured.supabaseDatabase.verificationStatus, 'BLOCKED');
  assert.equal(unconfigured.geminiAi.verificationStatus, 'BLOCKED');
  assert.equal(unconfigured.firebaseAuth.verificationStatus, 'BLOCKED');
  assert.equal(unconfigured.publicSupabaseClient.configured, false);

  const configuredEnv = {
    NODE_ENV: 'production',
    RADMUX_ENABLE_V1_SANDBOX: 'false',
    SUPABASE_URL: 'https://demo-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: secretServiceRole,
    VITE_SUPABASE_URL: 'https://demo-project.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: publicPublishableKey,
    FIREBASE_PROJECT_ID: 'gen-lang-client-0822250250',
    FIREBASE_CLIENT_EMAIL: 'svc@gen-lang-client-0822250250.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: secretPrivateKey,
    GEMINI_API_KEY: secretGeminiKey,
    GEMINI_LIVE_MODEL: 'gemini-3.1-flash-live-preview',
    RADMUX_WORKER_SECRET: secretWorker,
    RADMUX_WEBHOOK_ENCRYPTION_KEY: 'a'.repeat(64),
  };

  // 2) Configured WITHOUT probe (probeLive: false) -> MUST NOT claim LIVE_VERIFIED!
  const unprobed = await evaluateEnvironmentDiagnosticsWithProbes(configuredEnv, { probeLive: false });
  assert.equal(unprobed.supabaseDatabase.verificationStatus, 'CONFIGURED_UNVERIFIED');
  assert.equal(unprobed.databaseHealth.status, 'not_probed');
  assert.equal(unprobed.databaseHealth.verificationStatus, 'NOT_TESTED');
  assert.equal(unprobed.storageAvailability.status, 'not_probed');
  assert.equal(unprobed.storageAvailability.verificationStatus, 'NOT_TESTED');
  assert.equal(unprobed.geminiAi.verificationStatus, 'CONFIGURED_UNVERIFIED');
  assert.equal(unprobed.geminiAi.operationalMode, 'configured_unverified');
  assert.equal(unprobed.firebaseAuth.verificationStatus, 'CONFIGURED_UNVERIFIED');
  assert.equal(unprobed.publicSupabaseClient.configured, true);
  assert.equal(unprobed.workerScheduling.verificationStatus, 'NOT_TESTED');

  // 3) Configured WITH successful live probe -> DB becomes LIVE_VERIFIED, Storage stays PARTIAL (upload workflow NOT_TESTED), Gemini & Firebase stay CONFIGURED_UNVERIFIED!
  const probedOk = await evaluateEnvironmentDiagnosticsWithProbes(configuredEnv, {
    probeLive: true,
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/rest/v1/tenants')) return new Response(null, { status: 200 });
      if (url.includes('/storage/v1/bucket/knowledge-documents')) {
        return new Response(JSON.stringify({ id: 'knowledge-documents', public: false }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    },
  });
  assert.equal(probedOk.databaseHealth.status, 'healthy');
  assert.equal(probedOk.databaseHealth.verificationStatus, 'LIVE_VERIFIED');
  assert.equal(probedOk.supabaseDatabase.verificationStatus, 'LIVE_VERIFIED');
  assert.equal(probedOk.storageAvailability.status, 'healthy');
  assert.equal(probedOk.storageAvailability.verificationStatus, 'PARTIAL');
  assert.equal(probedOk.storageAvailability.uploadWorkflowStatus, 'NOT_TESTED');
  assert.equal(probedOk.geminiAi.verificationStatus, 'CONFIGURED_UNVERIFIED');
  assert.equal(probedOk.firebaseAuth.verificationStatus, 'CONFIGURED_UNVERIFIED');

  // 4) Configured WITH failed live probe -> unreachable & BLOCKED
  const probedFail = await evaluateEnvironmentDiagnosticsWithProbes(configuredEnv, {
    probeLive: true,
    fetchImpl: async () => new Response(null, { status: 502 }),
  });
  assert.equal(probedFail.databaseHealth.status, 'unreachable');
  assert.equal(probedFail.databaseHealth.verificationStatus, 'BLOCKED');
  assert.equal(probedFail.storageAvailability.status, 'unreachable');
  assert.equal(probedFail.storageAvailability.verificationStatus, 'BLOCKED');

  // 5) Zero secret or URL leaks in serialized diagnostics
  const serialized = JSON.stringify(probedOk);
  assert.equal(serialized.includes(secretServiceRole), false);
  assert.equal(serialized.includes(secretGeminiKey), false);
  assert.equal(serialized.includes('SECRET_KEY_MATERIAL'), false);
  assert.equal(serialized.includes(secretWorker), false);
  assert.equal(serialized.includes(publicPublishableKey), false);
  assert.equal(serialized.includes('demo-project.supabase.co'), false);
});

test('12. HTTP /api/v1/diagnostics/env and spoofed x-radmux-dev-sandbox on /api/v1/dashboard/metrics fail closed', async () => {
  const diagRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/diagnostics/env', headers: {} },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(diagRes.statusCode, 200);
  const diag = (diagRes.body as { diagnostics: ReturnType<typeof evaluateEnvironmentDiagnostics> }).diagnostics;
  assert.equal(diag.allowDevSandbox, false);
  assert.equal(diag.dataMode, 'unconfigured');
  assert.equal(diag.selectedRepositoryType, 'none');

  const metricsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/dashboard/metrics',
      headers: { 'x-radmux-dev-sandbox': 'true' },
    },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(metricsRes.statusCode, 503);
  assert.equal((metricsRes.body as { code?: string }).code, 'V1_STORAGE_UNAVAILABLE');
});
