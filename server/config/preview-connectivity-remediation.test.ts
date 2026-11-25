import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  evaluateEnvironmentDiagnostics,
  evaluateEnvironmentDiagnosticsWithProbes,
} from './env-diagnostics';
import {
  getDefaultV1DomainRepository,
  hasSupabaseServerConfig,
  isV1SandboxAllowed,
  isValidSupabaseServerUrl,
  SupabaseV1DomainRepository,
  V1AuthError,
} from '../v1/domain-repository';
import { evaluateV1ApiRequest } from '../v1/api-router';
import { isClientDevSandboxHeaderEnabled } from '../../src/lib/api/v1-client';

test('vite.config.ts NEVER auto-enables RADMUX_ENABLE_V1_SANDBOX in Preview or Dev', () => {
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

test('.env.example documents the V1 Staging contract with fail-closed sandbox flags and zero real credentials', () => {
  const envExample = fs.readFileSync(
    path.resolve(process.cwd(), '.env.example'),
    'utf-8',
  );
  assert.equal(envExample.includes('Current Phase: Phase 0'), false);
  assert.ok(envExample.includes('RADMUX_ENABLE_V1_SANDBOX=false'));
  assert.ok(envExample.includes('VITE_ENABLE_SANDBOX_HEADER=false'));
  assert.ok(envExample.includes('\nSUPABASE_URL='));
  assert.ok(envExample.includes('\nSUPABASE_SERVICE_ROLE_KEY='));
  assert.ok(envExample.includes('\nFIREBASE_CLIENT_EMAIL='));
  assert.ok(envExample.includes('\nFIREBASE_PRIVATE_KEY='));
  assert.ok(envExample.includes('\nGEMINI_API_KEY='));
  assert.ok(envExample.includes('GEMINI_LIVE_MODEL=gemini-3.1-flash-live-preview'));
  assert.equal(envExample.includes('elsnfkftiyxutdcsswee.supabase.co'), false);
  assert.equal(envExample.includes('BEGIN PRIVATE KEY'), false);
});

test('isClientDevSandboxHeaderEnabled requires explicit VITE_ENABLE_SANDBOX_HEADER === "true" opt-in', () => {
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: undefined }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: '' }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: 'false' }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: false, VITE_ENABLE_SANDBOX_HEADER: 'true' }), false);
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true, VITE_ENABLE_SANDBOX_HEADER: 'true' }), true);
});

test('isV1SandboxAllowed fails closed unless NODE_ENV !== production AND RADMUX_ENABLE_V1_SANDBOX === "true"', () => {
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'development' }), false);
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'development', RADMUX_ENABLE_V1_SANDBOX: 'false' }), false);
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'production', RADMUX_ENABLE_V1_SANDBOX: 'true' }), false);
  assert.equal(isV1SandboxAllowed({ NODE_ENV: 'test', RADMUX_ENABLE_V1_SANDBOX: 'true' }), true);
});

test('hasSupabaseServerConfig rejects placeholders and invalid URLs, accepts valid Staging HTTPS URL', () => {
  assert.equal(isValidSupabaseServerUrl(''), false);
  assert.equal(isValidSupabaseServerUrl('YOUR_SUPABASE_URL'), false);
  assert.equal(isValidSupabaseServerUrl('<staging-url>'), false);
  assert.equal(isValidSupabaseServerUrl('http://insecure-remote.supabase.co'), false);
  assert.equal(isValidSupabaseServerUrl('https://staging-demo.supabase.co'), true);
  assert.equal(isValidSupabaseServerUrl('http://127.0.0.1:54321'), true);

  assert.equal(
    hasSupabaseServerConfig({
      SUPABASE_URL: 'https://staging-demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'MY_PLACEHOLDER_KEY',
    }),
    false,
  );
  assert.equal(
    hasSupabaseServerConfig({
      SUPABASE_URL: 'https://staging-demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_staging_test_value_123456',
    }),
    true,
  );
});

test('getDefaultV1DomainRepository fails closed with 503 when Staging config is missing and sandbox is not enabled', () => {
  assert.throws(
    () =>
      getDefaultV1DomainRepository({
        NODE_ENV: 'development',
      }),
    (err: unknown) =>
      err instanceof V1AuthError &&
      err.statusCode === 503 &&
      err.errorCode === 'V1_STORAGE_UNAVAILABLE' &&
      err.message.includes('SUPABASE_URL') &&
      err.message.includes('SUPABASE_SERVICE_ROLE_KEY'),
  );
});

test('getDefaultV1DomainRepository selects SupabaseV1DomainRepository when valid Staging config exists even with sandbox disabled', () => {
  const repo = getDefaultV1DomainRepository({
    NODE_ENV: 'development',
    RADMUX_ENABLE_V1_SANDBOX: 'false',
    SUPABASE_URL: 'https://staging-demo.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_staging_test_value_123456',
  });
  assert.ok(repo instanceof SupabaseV1DomainRepository);
});

test('evaluateEnvironmentDiagnostics reports all safe operational fields without ever exposing secret values', async () => {
  const secretServiceRole = 'sb_secret_ultra_sensitive_do_not_leak_99999';
  const secretGeminiKey = 'AIzaSy_SUPER_SECRET_KEY_DO_NOT_LEAK';
  const secretPrivateKey = '-----BEGIN PRIVATE KEY-----\nSECRET_KEY_MATERIAL\n-----END PRIVATE KEY-----';
  const secretWorker = 'worker_secret_do_not_leak_42';

  const unconfigured = evaluateEnvironmentDiagnostics({
    NODE_ENV: 'development',
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
  });
  assert.equal(unconfigured.allowDevSandbox, false);
  assert.equal(unconfigured.sandboxEnabled, false);
  assert.equal(unconfigured.sandboxPolicy, 'disabled_fail_closed');
  assert.equal(unconfigured.selectedRepositoryType, 'none');
  assert.equal(unconfigured.dataMode, 'unconfigured');
  assert.equal(unconfigured.supabaseDatabase.configured, false);
  assert.equal(unconfigured.geminiAi.configured, false);
  assert.equal(unconfigured.geminiLiveTokenProvisioning.status, 'unconfigured');
  assert.equal(unconfigured.geminiAi.liveModel, 'gemini-3.1-flash-live-preview');

  const probed = await evaluateEnvironmentDiagnosticsWithProbes(
    {
      NODE_ENV: 'development',
      RADMUX_ENABLE_V1_SANDBOX: 'false',
      SUPABASE_URL: 'https://staging-demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: secretServiceRole,
      FIREBASE_PROJECT_ID: 'gen-lang-client-0822250250',
      FIREBASE_CLIENT_EMAIL: 'svc@gen-lang-client-0822250250.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: secretPrivateKey,
      GEMINI_API_KEY: secretGeminiKey,
      GEMINI_LIVE_MODEL: 'gemini-3.1-flash-live-preview',
      RADMUX_WORKER_SECRET: secretWorker,
      RADMUX_WEBHOOK_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    },
    {
      probeLive: true,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/rest/v1/tenants')) {
          return new Response(null, { status: 200 });
        }
        if (url.includes('/storage/v1/bucket/knowledge-documents')) {
          return new Response(JSON.stringify({ id: 'knowledge-documents', public: false }), {
            status: 200,
          });
        }
        return new Response(null, { status: 404 });
      },
    },
  );

  assert.equal(probed.selectedRepositoryType, 'SupabaseV1DomainRepository');
  assert.equal(probed.dataMode, 'live_supabase');
  assert.equal(probed.sandboxEnabled, false);
  assert.equal(probed.databaseHealth.status, 'healthy');
  assert.equal(probed.storageAvailability.status, 'healthy');
  assert.equal(probed.firebaseAuth.configured, true);
  assert.equal(probed.geminiAi.configured, true);
  assert.equal(probed.geminiLiveTokenProvisioning.status, 'configured_unverified');
  assert.equal(probed.workerScheduling.workerSecretConfigured, true);
  assert.equal(probed.workerScheduling.schedulerStatus, 'not_verified_external');

  const serialized = JSON.stringify(probed);
  assert.equal(serialized.includes(secretServiceRole), false);
  assert.equal(serialized.includes(secretGeminiKey), false);
  assert.equal(serialized.includes('SECRET_KEY_MATERIAL'), false);
  assert.equal(serialized.includes(secretWorker), false);
  assert.equal(serialized.includes('staging-demo.supabase.co'), false);
});

test('HTTP /api/v1/diagnostics/env and /api/v1/dashboard/metrics fail closed with zero silent sandbox fallback', async () => {
  const diagRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/diagnostics/env',
      headers: {},
    },
    {
      env: { NODE_ENV: 'development' },
    },
  );
  assert.equal(diagRes.statusCode, 200);
  const diag = (diagRes.body as { diagnostics: ReturnType<typeof evaluateEnvironmentDiagnostics> })
    .diagnostics;
  assert.equal(diag.allowDevSandbox, false);
  assert.equal(diag.dataMode, 'unconfigured');
  assert.equal(diag.selectedRepositoryType, 'none');

  const metricsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/dashboard/metrics',
      headers: {
        'x-radmux-dev-sandbox': 'true',
      },
    },
    {
      env: { NODE_ENV: 'development' },
    },
  );
  assert.ok(
    metricsRes.statusCode === 401 || metricsRes.statusCode === 503,
    `Expected fail-closed 401 or 503, got ${metricsRes.statusCode}`,
  );
});
