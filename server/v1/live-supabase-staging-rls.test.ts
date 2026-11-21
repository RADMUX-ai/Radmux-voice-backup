/**
 * RADMUX AI — Dedicated Live Staging Supabase PostgreSQL RLS & Storage Isolation Suite
 *
 * EVIDENCE CLASSIFICATION:
 * - Guard & validation tests: `LOCAL_UNIT_GUARD` (always executed; proves fail-closed safety).
 * - Live RLS & Storage tests: `LIVE_STAGING_SUPABASE_RLS` (executes ONLY when explicitly enabled
 *   against a verified non-production Staging target with two independent tenants and two
 *   independent customer identities).
 *
 * HARD SAFETY INVARIANT:
 * - Strictly REFUSES to execute against any target classified as Production
 *   (`RADMUX_STAGING_TARGET_ENV=production`, `NODE_ENV=production`, or production URL markers).
 * - Fails safely (skipped with explicit diagnostic code) when staging credentials are absent.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

export interface LiveStagingRlsConfig {
  readonly supabaseUrl: string;
  readonly publishableKey: string;
  readonly serviceRoleKey: string;
  readonly stagingApiBaseUrl?: string;
  readonly tenantAId: string;
  readonly tenantBId: string;
  readonly tenantAJwt: string;
  readonly tenantBJwt: string;
  readonly customerAId: string;
  readonly customerBId: string;
  readonly customerAJwt: string;
  readonly customerBJwt: string;
  readonly storageObjectPathTenantA?: string;
}

export type LiveStagingConfigValidationResult =
  | {
      readonly ready: true;
      readonly config: LiveStagingRlsConfig;
    }
  | {
      readonly ready: false;
      readonly reasonCode:
        | 'PRODUCTION_TARGET_FORBIDDEN'
        | 'STAGING_TEST_DISABLED'
        | 'STAGING_TARGET_UNVERIFIED'
        | 'STAGING_CREDENTIALS_UNAVAILABLE'
        | 'STAGING_FIXTURE_ISOLATION_INVALID';
      readonly message: string;
    };

export function validateLiveStagingRlsConfig(
  env: Readonly<Record<string, string | undefined>>,
): LiveStagingConfigValidationResult {
  const targetEnv = (env.RADMUX_STAGING_TARGET_ENV ?? '').trim().toLowerCase();
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  const supabaseUrl = (env.STAGING_SUPABASE_URL ?? '').trim();

  if (
    targetEnv === 'production' ||
    targetEnv === 'prod' ||
    nodeEnv === 'production' ||
    env.VERCEL_ENV === 'production'
  ) {
    return {
      ready: false,
      reasonCode: 'PRODUCTION_TARGET_FORBIDDEN',
      message:
        'Live Supabase RLS test suite strictly refuses to execute against Production targets.',
    };
  }

  if (env.RADMUX_LIVE_STAGING_RLS_TEST !== 'true') {
    return {
      ready: false,
      reasonCode: 'STAGING_TEST_DISABLED',
      message:
        'Set RADMUX_LIVE_STAGING_RLS_TEST=true and RADMUX_STAGING_TARGET_ENV=staging to run live Staging RLS checks.',
    };
  }

  if (targetEnv !== 'staging') {
    return {
      ready: false,
      reasonCode: 'STAGING_TARGET_UNVERIFIED',
      message:
        'RADMUX_STAGING_TARGET_ENV must be explicitly set to "staging" before live DB tests may execute.',
    };
  }

  if (
    !supabaseUrl ||
    !supabaseUrl.startsWith('https://') ||
    /(^|[.-])prod(uction)?([.-]|$)/i.test(new URL(supabaseUrl).hostname)
  ) {
    return {
      ready: false,
      reasonCode:
        supabaseUrl && /(^|[.-])prod(uction)?([.-]|$)/i.test(supabaseUrl)
          ? 'PRODUCTION_TARGET_FORBIDDEN'
          : 'STAGING_CREDENTIALS_UNAVAILABLE',
      message: 'Valid non-production HTTPS STAGING_SUPABASE_URL is required.',
    };
  }

  const publishableKey = (env.STAGING_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  const serviceRoleKey = (env.STAGING_SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const tenantAId = (env.STAGING_TENANT_A_ID ?? '').trim();
  const tenantBId = (env.STAGING_TENANT_B_ID ?? '').trim();
  const tenantAJwt = (env.STAGING_TENANT_A_JWT ?? '').trim();
  const tenantBJwt = (env.STAGING_TENANT_B_JWT ?? '').trim();
  const customerAId = (env.STAGING_CUSTOMER_A_ID ?? '').trim();
  const customerBId = (env.STAGING_CUSTOMER_B_ID ?? '').trim();
  const customerAJwt = (env.STAGING_CUSTOMER_A_JWT ?? '').trim();
  const customerBJwt = (env.STAGING_CUSTOMER_B_JWT ?? '').trim();

  const missing: string[] = [];
  if (!publishableKey) missing.push('STAGING_SUPABASE_PUBLISHABLE_KEY');
  if (!serviceRoleKey) missing.push('STAGING_SUPABASE_SERVICE_ROLE_KEY');
  if (!tenantAId) missing.push('STAGING_TENANT_A_ID');
  if (!tenantBId) missing.push('STAGING_TENANT_B_ID');
  if (!tenantAJwt) missing.push('STAGING_TENANT_A_JWT');
  if (!tenantBJwt) missing.push('STAGING_TENANT_B_JWT');
  if (!customerAId) missing.push('STAGING_CUSTOMER_A_ID');
  if (!customerBId) missing.push('STAGING_CUSTOMER_B_ID');
  if (!customerAJwt) missing.push('STAGING_CUSTOMER_A_JWT');
  if (!customerBJwt) missing.push('STAGING_CUSTOMER_B_JWT');

  if (missing.length > 0) {
    return {
      ready: false,
      reasonCode: 'STAGING_CREDENTIALS_UNAVAILABLE',
      message: `Missing required Staging RLS test variables: ${missing.join(', ')}`,
    };
  }

  if (
    tenantAId === tenantBId ||
    tenantAJwt === tenantBJwt ||
    customerAId === customerBId ||
    customerAJwt === customerBJwt
  ) {
    return {
      ready: false,
      reasonCode: 'STAGING_FIXTURE_ISOLATION_INVALID',
      message:
        'Live Staging RLS tests require two distinct tenants and two distinct customer identities.',
    };
  }

  return {
    ready: true,
    config: {
      supabaseUrl: supabaseUrl.replace(/\/+$/, ''),
      publishableKey,
      serviceRoleKey,
      stagingApiBaseUrl: env.STAGING_API_BASE_URL?.trim().replace(/\/+$/, '') || undefined,
      tenantAId,
      tenantBId,
      tenantAJwt,
      tenantBJwt,
      customerAId,
      customerBId,
      customerAJwt,
      customerBJwt,
      storageObjectPathTenantA: env.STAGING_STORAGE_OBJECT_PATH_TENANT_A?.trim() || undefined,
    },
  };
}

// ============================================================================
// 1. LOCAL FAIL-CLOSED SAFETY GUARD TESTS (ALWAYS EXECUTED)
// ============================================================================

test('[Local Safety Guard] Live Staging RLS suite strictly refuses Production targets', () => {
  const prodByTarget = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'production',
    STAGING_SUPABASE_URL: 'https://example.supabase.co',
  });
  assert.equal(prodByTarget.ready, false);
  if (!prodByTarget.ready) {
    assert.equal(prodByTarget.reasonCode, 'PRODUCTION_TARGET_FORBIDDEN');
  }

  const prodByNodeEnv = validateLiveStagingRlsConfig({
    NODE_ENV: 'production',
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    STAGING_SUPABASE_URL: 'https://example.supabase.co',
  });
  assert.equal(prodByNodeEnv.ready, false);
  if (!prodByNodeEnv.ready) {
    assert.equal(prodByNodeEnv.reasonCode, 'PRODUCTION_TARGET_FORBIDDEN');
  }

  const prodByVercelEnv = validateLiveStagingRlsConfig({
    VERCEL_ENV: 'production',
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    STAGING_SUPABASE_URL: 'https://example.supabase.co',
  });
  assert.equal(prodByVercelEnv.ready, false);
  if (!prodByVercelEnv.ready) {
    assert.equal(prodByVercelEnv.reasonCode, 'PRODUCTION_TARGET_FORBIDDEN');
  }
});

test('[Local Safety Guard] Live Staging RLS suite fails safely when credentials are unavailable or tenants/customers are not distinct', () => {
  const disabled = validateLiveStagingRlsConfig({});
  assert.equal(disabled.ready, false);
  if (!disabled.ready) {
    assert.equal(disabled.reasonCode, 'STAGING_TEST_DISABLED');
  }

  const missingCreds = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    STAGING_SUPABASE_URL: 'https://staging-project.supabase.co',
  });
  assert.equal(missingCreds.ready, false);
  if (!missingCreds.ready) {
    assert.equal(missingCreds.reasonCode, 'STAGING_CREDENTIALS_UNAVAILABLE');
  }

  const duplicateTenants = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    STAGING_SUPABASE_URL: 'https://staging-project.supabase.co',
    STAGING_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    STAGING_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test',
    STAGING_TENANT_A_ID: '00000000-0000-4000-8000-000000000001',
    STAGING_TENANT_B_ID: '00000000-0000-4000-8000-000000000001',
    STAGING_TENANT_A_JWT: 'jwt-a',
    STAGING_TENANT_B_JWT: 'jwt-b',
    STAGING_CUSTOMER_A_ID: 'cust-a',
    STAGING_CUSTOMER_B_ID: 'cust-b',
    STAGING_CUSTOMER_A_JWT: 'cust-jwt-a',
    STAGING_CUSTOMER_B_JWT: 'cust-jwt-b',
  });
  assert.equal(duplicateTenants.ready, false);
  if (!duplicateTenants.ready) {
    assert.equal(duplicateTenants.reasonCode, 'STAGING_FIXTURE_ISOLATION_INVALID');
  }
});

// ============================================================================
// 2. LIVE STAGING SUPABASE POSTGRESQL RLS & STORAGE ISOLATION TESTS
//    (GATED BY EXPLICIT STAGING-ONLY ENV VARIABLES)
// ============================================================================

const liveCheck = validateLiveStagingRlsConfig(process.env);

async function postgrestRequest(
  cfg: LiveStagingRlsConfig,
  pathWithQuery: string,
  options: {
    readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    readonly jwt?: string;
    readonly useServiceRole?: boolean;
    readonly body?: unknown;
    readonly prefer?: string;
  } = {},
): Promise<{ status: number; json: unknown; text: string }> {
  const headers: Record<string, string> = {
    apikey: options.useServiceRole ? cfg.serviceRoleKey : cfg.publishableKey,
    Accept: 'application/json',
  };
  if (options.useServiceRole) {
    headers.Authorization = `Bearer ${cfg.serviceRoleKey}`;
  } else if (options.jwt) {
    headers.Authorization = `Bearer ${options.jwt}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.prefer) {
    headers.Prefer = options.prefer;
  }
  const res = await fetch(`${cfg.supabaseUrl}${pathWithQuery}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

test(
  '[LIVE STAGING RLS] Cross-tenant SELECT/INSERT/UPDATE/DELETE, customer ownership, privileged RPC EXECUTE, private Storage & internal-note isolation',
  {
    skip: !liveCheck.ready
      ? `SKIPPED (${liveCheck.reasonCode}): ${liveCheck.message}`
      : false,
  },
  async () => {
    assert.equal(liveCheck.ready, true);
    const cfg = liveCheck.config;
    const marker = `staging-rls-${Date.now()}`;
    let createdCustomerId: string | null = null;
    let createdConversationId: string | null = null;

    try {
      // 1. Tenant A inserts a customer row into Tenant A (allowed under RLS)
      const insertA = await postgrestRequest(cfg, '/rest/v1/customers', {
        method: 'POST',
        jwt: cfg.tenantAJwt,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          full_name: `RLS Probe ${marker}`,
          phone: '09120009988',
          lifecycle_status: 'lead',
        },
      });
      assert.equal(insertA.status, 201, `Tenant A INSERT expected 201, got ${insertA.status}: ${insertA.text}`);
      createdCustomerId = Array.isArray(insertA.json) ? (insertA.json[0] as any)?.id : null;
      assert.ok(createdCustomerId, 'Expected created customer ID');

      // 2. Cross-tenant SELECT: Tenant B MUST see 0 rows for Tenant A's customer
      const crossSelect = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(createdCustomerId)}&select=id,tenant_id`,
        { method: 'GET', jwt: cfg.tenantBJwt },
      );
      assert.equal(crossSelect.status, 200);
      assert.deepEqual(crossSelect.json, [], 'Cross-tenant SELECT leaked Tenant A row to Tenant B!');

      // 3. Cross-tenant INSERT: Tenant B MUST be rejected inserting into Tenant A
      const crossInsert = await postgrestRequest(cfg, '/rest/v1/customers', {
        method: 'POST',
        jwt: cfg.tenantBJwt,
        body: {
          tenant_id: cfg.tenantAId,
          full_name: `Cross Tenant Attack ${marker}`,
          phone: '09120007766',
        },
      });
      assert.ok(
        crossInsert.status === 401 || crossInsert.status === 403,
        `Cross-tenant INSERT must fail closed with 401/403, got ${crossInsert.status}`,
      );

      // 4. Cross-tenant UPDATE: Tenant B MUST update 0 rows on Tenant A's customer
      const crossUpdate = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(createdCustomerId)}`,
        {
          method: 'PATCH',
          jwt: cfg.tenantBJwt,
          prefer: 'return=representation',
          body: { full_name: 'Tampered By Tenant B' },
        },
      );
      assert.ok(
        crossUpdate.status === 403 ||
          (crossUpdate.status === 200 && Array.isArray(crossUpdate.json) && crossUpdate.json.length === 0),
        `Cross-tenant UPDATE must affect 0 rows or 403, got ${crossUpdate.status}: ${crossUpdate.text}`,
      );

      // 5. Cross-tenant DELETE: Tenant B MUST be denied deleting Tenant A's customer (authenticated DELETE revoked + RLS)
      const crossDelete = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(createdCustomerId)}`,
        { method: 'DELETE', jwt: cfg.tenantBJwt, prefer: 'return=representation' },
      );
      assert.ok(
        crossDelete.status === 403 ||
          (crossDelete.status === 200 && Array.isArray(crossDelete.json) && crossDelete.json.length === 0),
        `Cross-tenant DELETE must fail closed, got ${crossDelete.status}`,
      );

      // 6. Customer ownership isolation: Customer B cannot read Customer A's conversations or tickets
      const crossCustomerConvs = await postgrestRequest(
        cfg,
        `/rest/v1/conversations?customer_id=eq.${encodeURIComponent(cfg.customerAId)}&select=id`,
        { method: 'GET', jwt: cfg.customerBJwt },
      );
      assert.equal(crossCustomerConvs.status, 200);
      assert.deepEqual(
        crossCustomerConvs.json,
        [],
        'Cross-customer RLS leak: Customer B read Customer A conversations!',
      );

      const crossCustomerTickets = await postgrestRequest(
        cfg,
        `/rest/v1/tickets?customer_id=eq.${encodeURIComponent(cfg.customerAId)}&select=id`,
        { method: 'GET', jwt: cfg.customerBJwt },
      );
      assert.equal(crossCustomerTickets.status, 200);
      assert.deepEqual(
        crossCustomerTickets.json,
        [],
        'Cross-customer RLS leak: Customer B read Customer A tickets!',
      );

      // 7. Privileged service_role-only RPC EXECUTE denial for authenticated & anon
      for (const rpcName of [
        'radmux_claim_privacy_deletion_job',
        'radmux_finalize_voice_turn_atomic',
      ]) {
        const authRpcRes = await postgrestRequest(cfg, `/rest/v1/rpc/${rpcName}`, {
          method: 'POST',
          jwt: cfg.tenantAJwt,
          body: {},
        });
        assert.ok(
          authRpcRes.status === 401 || authRpcRes.status === 403 || authRpcRes.status === 404,
          `Authenticated role MUST NOT execute privileged RPC ${rpcName}, got ${authRpcRes.status}`,
        );

        const anonRpcRes = await postgrestRequest(cfg, `/rest/v1/rpc/${rpcName}`, {
          method: 'POST',
          body: {},
        });
        assert.ok(
          anonRpcRes.status === 401 || anonRpcRes.status === 403 || anonRpcRes.status === 404,
          `Anon role MUST NOT execute privileged RPC ${rpcName}, got ${anonRpcRes.status}`,
        );
      }

      // 8. Private Storage isolation: Tenant B and anon cannot fetch Tenant A's private object
      const probePath =
        cfg.storageObjectPathTenantA ?? `${cfg.tenantAId}/rls-probe-nonpublic-check.txt`;
      const anonStorageRes = await fetch(
        `${cfg.supabaseUrl}/storage/v1/object/knowledge-documents/${probePath}`,
        { headers: { apikey: cfg.publishableKey } },
      );
      assert.ok(
        anonStorageRes.status === 400 || anonStorageRes.status === 401 || anonStorageRes.status === 403 || anonStorageRes.status === 404,
        `Anonymous storage read must be blocked, got ${anonStorageRes.status}`,
      );

      const crossTenantStorageRes = await fetch(
        `${cfg.supabaseUrl}/storage/v1/object/authenticated/knowledge-documents/${probePath}`,
        {
          headers: {
            apikey: cfg.publishableKey,
            Authorization: `Bearer ${cfg.tenantBJwt}`,
          },
        },
      );
      assert.ok(
        crossTenantStorageRes.status === 400 ||
          crossTenantStorageRes.status === 401 ||
          crossTenantStorageRes.status === 403 ||
          crossTenantStorageRes.status === 404,
        `Cross-tenant storage read must be blocked, got ${crossTenantStorageRes.status}`,
      );

      // 9. Customer-visible API response MUST NEVER expose internal notes (when STAGING_API_BASE_URL provided)
      if (cfg.stagingApiBaseUrl) {
        const portalConvRes = await fetch(`${cfg.stagingApiBaseUrl}/api/v1/portal/conversations`, {
          headers: { Authorization: `Bearer ${cfg.customerAJwt}` },
        });
        assert.equal(portalConvRes.status, 200);
        const portalJson = (await portalConvRes.json()) as {
          conversations?: Array<{ messages?: Array<{ isInternalNote?: boolean; senderType?: string }> }>;
        };
        for (const conv of portalJson.conversations ?? []) {
          for (const msg of conv.messages ?? []) {
            assert.notEqual(msg.isInternalNote, true, 'Internal note exposed in Staging Portal API!');
            assert.notEqual(msg.senderType, 'internal_note', 'Internal note senderType exposed!');
          }
        }
      }
    } finally {
      // Service-role cleanup of temporary staging probe records
      if (createdConversationId) {
        await postgrestRequest(
          cfg,
          `/rest/v1/conversations?id=eq.${encodeURIComponent(createdConversationId)}`,
          { method: 'DELETE', useServiceRole: true },
        ).catch(() => {});
      }
      if (createdCustomerId) {
        await postgrestRequest(
          cfg,
          `/rest/v1/customers?id=eq.${encodeURIComponent(createdCustomerId)}`,
          { method: 'DELETE', useServiceRole: true },
        ).catch(() => {});
      }
    }
  },
);
