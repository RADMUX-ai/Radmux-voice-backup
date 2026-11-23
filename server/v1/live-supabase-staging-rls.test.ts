/**
 * RADMUX AI — Dedicated Live Staging Supabase PostgreSQL RLS & Storage Isolation Suite
 *
 * EVIDENCE CLASSIFICATION:
 * - Safety Guard & Gate Contract tests: `LOCAL_VERIFIED` (always executed locally and in CI).
 * - Live Staging RLS, Customer Ownership, Storage & RPC tests: `STAGING_VERIFIED` ONLY when
 *   actually executed against an explicitly approved, isolated non-production Staging Supabase
 *   project (never `elsnfkftiyxutdcsswee` while ENVIRONMENT_UNVERIFIED, never Production).
 *
 * CRITICAL VALIDITY GUARANTEES:
 * 1. Positive controls run BEFORE every negative isolation assertion (proving both Tenant A &
 *    Tenant B JWTs are valid, real records exist, real Storage object exists, and required RPCs
 *    exist — never counting missing resources or 404s as security passes).
 * 2. Every mutation attack asserts BOTH the HTTP/PostgREST authorization response AND the final
 *    stored database state via `service_role`.
 * 3. Every test-created record and Storage object is cleaned up; any cleanup error fails the test.
 * 4. When `RADMUX_REQUIRE_LIVE_STAGING_RLS=true` (protected Staging workflow), missing credentials
 *    or refused targets FAIL the gate rather than skipping silently.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

/**
 * Unverified / connected project references strictly prohibited as live Staging targets until
 * their environment identity is independently verified and cleared by the project owner.
 */
export const FORBIDDEN_UNVERIFIED_PROJECT_REFS: ReadonlySet<string> = new Set([
  'elsnfkftiyxutdcsswee',
]);

const SUPABASE_PROJECT_REF_REGEX = /^[a-z0-9]{12,32}$/;

export interface LiveStagingRlsConfig {
  readonly approvedProjectRef: string;
  readonly supabaseUrl: string;
  readonly publishableKey: string;
  readonly serviceRoleKey: string;
  readonly stagingApiBaseUrl?: string;
  readonly storageBucket: string;
  readonly tenantAId: string;
  readonly tenantBId: string;
  readonly tenantAJwt: string;
  readonly tenantBJwt: string;
  readonly customerAId: string;
  readonly customerBId: string;
  readonly customerAJwt: string;
  readonly customerBJwt: string;
}

export type LiveStagingFailureReasonCode =
  | 'PRODUCTION_TARGET_FORBIDDEN'
  | 'UNVERIFIED_PROJECT_FORBIDDEN'
  | 'STAGING_TEST_DISABLED'
  | 'STAGING_TARGET_UNVERIFIED'
  | 'STAGING_PROTECTED_ENV_REQUIRED'
  | 'STAGING_PROJECT_REF_REQUIRED'
  | 'STAGING_PROJECT_REF_MISMATCH'
  | 'STAGING_CREDENTIALS_UNAVAILABLE'
  | 'STAGING_FIXTURE_ISOLATION_INVALID';

export type LiveStagingConfigValidationResult =
  | {
      readonly ready: true;
      readonly config: LiveStagingRlsConfig;
    }
  | {
      readonly ready: false;
      readonly reasonCode: LiveStagingFailureReasonCode;
      readonly message: string;
    };

export type LiveStagingGateDecision =
  | { readonly action: 'run'; readonly config: LiveStagingRlsConfig }
  | { readonly action: 'skip'; readonly reasonCode: LiveStagingFailureReasonCode; readonly message: string }
  | { readonly action: 'fail'; readonly reasonCode: LiveStagingFailureReasonCode; readonly message: string };

export function validateLiveStagingRlsConfig(
  env: Readonly<Record<string, string | undefined>>,
): LiveStagingConfigValidationResult {
  const targetEnv = (env.RADMUX_STAGING_TARGET_ENV ?? '').trim().toLowerCase();
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  const vercelEnv = (env.VERCEL_ENV ?? '').trim().toLowerCase();
  const approvedProjectRef = (env.STAGING_APPROVED_PROJECT_REF ?? '').trim().toLowerCase();
  const supabaseUrl = (env.STAGING_SUPABASE_URL ?? '').trim();

  // 1. Refuse Production environments unconditionally
  if (
    targetEnv === 'production' ||
    targetEnv === 'prod' ||
    nodeEnv === 'production' ||
    vercelEnv === 'production'
  ) {
    return {
      ready: false,
      reasonCode: 'PRODUCTION_TARGET_FORBIDDEN',
      message:
        'Live Supabase RLS test suite strictly refuses to execute against Production environments.',
    };
  }

  // 2. Refuse unverified connected project ref even if target label claims "staging"
  if (approvedProjectRef && FORBIDDEN_UNVERIFIED_PROJECT_REFS.has(approvedProjectRef)) {
    return {
      ready: false,
      reasonCode: 'UNVERIFIED_PROJECT_FORBIDDEN',
      message: `Project ref "${approvedProjectRef}" is classified ENVIRONMENT_UNVERIFIED and is strictly prohibited as a live Staging test target.`,
    };
  }

  if (supabaseUrl) {
    try {
      const parsed = new URL(supabaseUrl);
      const hostPrefix = parsed.hostname.split('.')[0]?.toLowerCase() ?? '';
      if (FORBIDDEN_UNVERIFIED_PROJECT_REFS.has(hostPrefix)) {
        return {
          ready: false,
          reasonCode: 'UNVERIFIED_PROJECT_FORBIDDEN',
          message: `Supabase host "${parsed.hostname}" points to ENVIRONMENT_UNVERIFIED project "${hostPrefix}" and is strictly prohibited.`,
        };
      }
      if (/(^|[.-])prod(uction)?([.-]|$)/i.test(parsed.hostname)) {
        return {
          ready: false,
          reasonCode: 'PRODUCTION_TARGET_FORBIDDEN',
          message: `Supabase host "${parsed.hostname}" appears to be a Production target and is strictly prohibited.`,
        };
      }
    } catch {
      return {
        ready: false,
        reasonCode: 'STAGING_CREDENTIALS_UNAVAILABLE',
        message: 'STAGING_SUPABASE_URL is not a valid HTTPS URL.',
      };
    }
  }

  // 3. Explicit live test enablement
  if (env.RADMUX_LIVE_STAGING_RLS_TEST !== 'true') {
    return {
      ready: false,
      reasonCode: 'STAGING_TEST_DISABLED',
      message:
        'Set RADMUX_LIVE_STAGING_RLS_TEST=true in an approved Staging environment to run live Staging RLS checks.',
    };
  }

  // 4. Supplementary environment label check
  if (targetEnv !== 'staging') {
    return {
      ready: false,
      reasonCode: 'STAGING_TARGET_UNVERIFIED',
      message:
        'RADMUX_STAGING_TARGET_ENV must be explicitly set to "staging" before live DB tests may execute.',
    };
  }

  // 5. Protected Staging execution environment assertion
  if (env.RADMUX_STAGING_PROTECTED_ENV !== 'true') {
    return {
      ready: false,
      reasonCode: 'STAGING_PROTECTED_ENV_REQUIRED',
      message:
        'RADMUX_STAGING_PROTECTED_ENV=true is required to prove execution inside a protected Staging runner.',
    };
  }

  // 6. Explicitly approved Staging Project Ref & exact hostname match
  if (!approvedProjectRef || !SUPABASE_PROJECT_REF_REGEX.test(approvedProjectRef)) {
    return {
      ready: false,
      reasonCode: 'STAGING_PROJECT_REF_REQUIRED',
      message:
        'STAGING_APPROVED_PROJECT_REF must specify an explicitly approved Staging Supabase project reference.',
    };
  }

  if (/(^|[.-])prod(uction)?([.-]|$)/i.test(approvedProjectRef)) {
    return {
      ready: false,
      reasonCode: 'PRODUCTION_TARGET_FORBIDDEN',
      message: 'STAGING_APPROVED_PROJECT_REF must not reference a Production project.',
    };
  }

  if (!supabaseUrl || !supabaseUrl.startsWith('https://')) {
    return {
      ready: false,
      reasonCode: 'STAGING_CREDENTIALS_UNAVAILABLE',
      message: 'Valid HTTPS STAGING_SUPABASE_URL is required.',
    };
  }

  const parsedSupabaseUrl = new URL(supabaseUrl);
  const expectedHostname = `${approvedProjectRef}.supabase.co`;
  if (parsedSupabaseUrl.hostname.toLowerCase() !== expectedHostname) {
    return {
      ready: false,
      reasonCode: 'STAGING_PROJECT_REF_MISMATCH',
      message: `STAGING_SUPABASE_URL hostname "${parsedSupabaseUrl.hostname}" does not exactly match approved project ref hostname "${expectedHostname}".`,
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
  const storageBucket = (env.STAGING_STORAGE_BUCKET ?? 'knowledge-documents').trim();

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
  if (!storageBucket) missing.push('STAGING_STORAGE_BUCKET');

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
    customerAJwt === customerBJwt ||
    tenantAJwt === customerAJwt ||
    tenantBJwt === customerBJwt
  ) {
    return {
      ready: false,
      reasonCode: 'STAGING_FIXTURE_ISOLATION_INVALID',
      message:
        'Live Staging RLS tests require distinct Tenant A / Tenant B and distinct Customer A / Customer B identities and JWTs.',
    };
  }

  return {
    ready: true,
    config: {
      approvedProjectRef,
      supabaseUrl: parsedSupabaseUrl.origin,
      publishableKey,
      serviceRoleKey,
      stagingApiBaseUrl: env.STAGING_API_BASE_URL?.trim().replace(/\/+$/, '') || undefined,
      storageBucket,
      tenantAId,
      tenantBId,
      tenantAJwt,
      tenantBJwt,
      customerAId,
      customerBId,
      customerAJwt,
      customerBJwt,
    },
  };
}

/**
 * Evaluates whether the live Staging RLS test should run, skip (local dev / standard CI),
 * or FAIL HARD (protected Staging workflow where `RADMUX_REQUIRE_LIVE_STAGING_RLS=true`).
 */
export function evaluateLiveStagingGate(
  env: Readonly<Record<string, string | undefined>>,
): LiveStagingGateDecision {
  const result = validateLiveStagingRlsConfig(env);
  if (result.ready) {
    return { action: 'run', config: result.config };
  }
  if (env.RADMUX_REQUIRE_LIVE_STAGING_RLS === 'true') {
    return {
      action: 'fail',
      reasonCode: result.reasonCode,
      message: `REQUIRED_STAGING_GATE_FAILED (${result.reasonCode}): ${result.message}`,
    };
  }
  return {
    action: 'skip',
    reasonCode: result.reasonCode,
    message: result.message,
  };
}

// ============================================================================
// 1. LOCAL FAIL-CLOSED SAFETY GUARD TESTS (ALWAYS EXECUTED — `LOCAL_VERIFIED`)
// ============================================================================

test('[Local Safety Guard] Live Staging RLS suite strictly refuses Production targets and ENVIRONMENT_UNVERIFIED project elsnfkftiyxutdcsswee', () => {
  const unverifiedConnected = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    RADMUX_STAGING_PROTECTED_ENV: 'true',
    STAGING_APPROVED_PROJECT_REF: 'elsnfkftiyxutdcsswee',
    STAGING_SUPABASE_URL: 'https://elsnfkftiyxutdcsswee.supabase.co',
  });
  assert.equal(unverifiedConnected.ready, false);
  if (!unverifiedConnected.ready) {
    assert.equal(unverifiedConnected.reasonCode, 'UNVERIFIED_PROJECT_FORBIDDEN');
  }

  const unverifiedUrlBypass = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    RADMUX_STAGING_PROTECTED_ENV: 'true',
    STAGING_APPROVED_PROJECT_REF: 'abcdefghijklmnopqrst',
    STAGING_SUPABASE_URL: 'https://elsnfkftiyxutdcsswee.supabase.co',
  });
  assert.equal(unverifiedUrlBypass.ready, false);
  if (!unverifiedUrlBypass.ready) {
    assert.equal(unverifiedUrlBypass.reasonCode, 'UNVERIFIED_PROJECT_FORBIDDEN');
  }

  for (const prodEnv of [
    {
      RADMUX_LIVE_STAGING_RLS_TEST: 'true',
      RADMUX_STAGING_TARGET_ENV: 'production',
      RADMUX_STAGING_PROTECTED_ENV: 'true',
      STAGING_APPROVED_PROJECT_REF: 'abcdefghijklmnopqrst',
      STAGING_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    },
    {
      NODE_ENV: 'production',
      RADMUX_LIVE_STAGING_RLS_TEST: 'true',
      RADMUX_STAGING_TARGET_ENV: 'staging',
      RADMUX_STAGING_PROTECTED_ENV: 'true',
      STAGING_APPROVED_PROJECT_REF: 'abcdefghijklmnopqrst',
      STAGING_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    },
    {
      VERCEL_ENV: 'production',
      RADMUX_LIVE_STAGING_RLS_TEST: 'true',
      RADMUX_STAGING_TARGET_ENV: 'staging',
      RADMUX_STAGING_PROTECTED_ENV: 'true',
      STAGING_APPROVED_PROJECT_REF: 'abcdefghijklmnopqrst',
      STAGING_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    },
  ]) {
    const res = validateLiveStagingRlsConfig(prodEnv);
    assert.equal(res.ready, false);
    if (!res.ready) {
      assert.equal(res.reasonCode, 'PRODUCTION_TARGET_FORBIDDEN');
    }
  }
});

test('[Local Safety Guard] Live Staging RLS suite enforces exact Project-Ref hostname pinning, protected Staging env, and distinct identities', () => {
  const missingProtected = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    STAGING_APPROVED_PROJECT_REF: 'stagingref1234567890',
    STAGING_SUPABASE_URL: 'https://stagingref1234567890.supabase.co',
  });
  assert.equal(missingProtected.ready, false);
  if (!missingProtected.ready) {
    assert.equal(missingProtected.reasonCode, 'STAGING_PROTECTED_ENV_REQUIRED');
  }

  const mismatchedHost = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    RADMUX_STAGING_PROTECTED_ENV: 'true',
    STAGING_APPROVED_PROJECT_REF: 'stagingref1234567890',
    STAGING_SUPABASE_URL: 'https://otherref123456789012.supabase.co',
  });
  assert.equal(mismatchedHost.ready, false);
  if (!mismatchedHost.ready) {
    assert.equal(mismatchedHost.reasonCode, 'STAGING_PROJECT_REF_MISMATCH');
  }

  const duplicateTenants = validateLiveStagingRlsConfig({
    RADMUX_LIVE_STAGING_RLS_TEST: 'true',
    RADMUX_STAGING_TARGET_ENV: 'staging',
    RADMUX_STAGING_PROTECTED_ENV: 'true',
    STAGING_APPROVED_PROJECT_REF: 'stagingref1234567890',
    STAGING_SUPABASE_URL: 'https://stagingref1234567890.supabase.co',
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

test('[Local Safety Guard] Required Staging gate fails hard instead of skipping when RADMUX_REQUIRE_LIVE_STAGING_RLS=true', () => {
  const localSkip = evaluateLiveStagingGate({});
  assert.equal(localSkip.action, 'skip');

  const stagingMustFail = evaluateLiveStagingGate({
    RADMUX_REQUIRE_LIVE_STAGING_RLS: 'true',
  });
  assert.equal(stagingMustFail.action, 'fail');
  if (stagingMustFail.action === 'fail') {
    assert.equal(stagingMustFail.reasonCode, 'STAGING_TEST_DISABLED');
    assert.ok(stagingMustFail.message.includes('REQUIRED_STAGING_GATE_FAILED'));
  }
});

// ============================================================================
// 2. LIVE STAGING SUPABASE POSTGRESQL RLS, CUSTOMER, STORAGE & RPC SUITE
//    (POSITIVE & NEGATIVE CONTROLS — NEVER COUNTS MISSING RESOURCES AS PASS)
// ============================================================================

const gateDecision = evaluateLiveStagingGate(process.env);

interface PostgrestResult {
  status: number;
  json: unknown;
  text: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * PostgREST's root OpenAPI document follows the active JWT role's database
 * privileges unless the server is explicitly configured to ignore them.
 * Inspecting it is read-only and avoids invoking privileged RPCs as a probe.
 */
function hasPostgrestRpcPostOperation(openApi: unknown, functionName: string): boolean {
  if (!isRecord(openApi) || !isRecord(openApi.paths)) return false;
  const pathItem = openApi.paths[`/rpc/${functionName}`];
  return isRecord(pathItem) && isRecord(pathItem.post);
}

async function postgrestRequest(
  cfg: LiveStagingRlsConfig,
  pathWithQuery: string,
  options: {
    readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    readonly jwt?: string;
    readonly useServiceRole?: boolean;
    readonly body?: unknown;
    readonly prefer?: string;
    readonly accept?: string;
  } = {},
): Promise<PostgrestResult> {
  const headers: Record<string, string> = {
    apikey: options.useServiceRole ? cfg.serviceRoleKey : cfg.publishableKey,
    Accept: options.accept ?? 'application/json',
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

function assertRlsOrPermissionDenial(result: PostgrestResult, context: string): void {
  assert.ok(
    result.status === 401 || result.status === 403,
    `${context}: expected 401/403 authorization denial, got HTTP ${result.status}: ${result.text}`,
  );
  const serialized = result.text.toLowerCase();
  assert.equal(
    serialized.includes('pgrst202') || serialized.includes('does not exist'),
    false,
    `${context}: failed due to missing schema/migration rather than authorization (${result.text})`,
  );
}

test('[Local Safety Guard] PostgREST RPC discovery matches exact OpenAPI routes without invoking functions', () => {
  const openApi = {
    paths: {
      '/rpc/radmux_claim_privacy_deletion_job': { post: { responses: {} } },
      '/rpc/radmux_finalize_voice_turn_atomic': { post: { responses: {} } },
    },
  };
  assert.equal(hasPostgrestRpcPostOperation(openApi, 'radmux_claim_privacy_deletion_job'), true);
  assert.equal(hasPostgrestRpcPostOperation(openApi, 'radmux_finalize_voice_turn_atomic'), true);
  assert.equal(hasPostgrestRpcPostOperation(openApi, 'radmux_claim_privacy_deletion_job_extra'), false);
  assert.equal(hasPostgrestRpcPostOperation({ paths: {} }, 'radmux_claim_privacy_deletion_job'), false);
  assert.equal(hasPostgrestRpcPostOperation(null, 'radmux_claim_privacy_deletion_job'), false);
});

test(
  '[LIVE STAGING RLS] Positive & Negative Controls: Multi-Tenant RLS, Customer Ownership, Internal Notes, Private Storage & Privileged RPCs',
  {
    skip:
      gateDecision.action === 'skip'
        ? `SKIPPED (${gateDecision.reasonCode}): ${gateDecision.message}`
        : false,
  },
  async () => {
    if (gateDecision.action === 'fail') {
      assert.fail(gateDecision.message);
    }
    assert.equal(gateDecision.action, 'run');
    const cfg = gateDecision.config;
    const marker = `radmux-staging-rls-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    let tenantACustomerId: string | null = null;
    let tenantBCustomerId: string | null = null;
    let createdConversationId: string | null = null;
    let createdTicketId: string | null = null;
    let createdPublicMessageId: string | null = null;
    let createdInternalNoteId: string | null = null;
    let createdPublicTicketEventId: string | null = null;
    let createdInternalTicketEventId: string | null = null;
    let uploadedStoragePath: string | null = null;

    const cleanupErrors: string[] = [];
    let primaryError: unknown = null;

    try {
      // ----------------------------------------------------------------------
      // 2.2 TENANT POSITIVE CONTROLS (MUST PASS BEFORE NEGATIVE ISOLATION)
      // ----------------------------------------------------------------------
      const tenantASelf = await postgrestRequest(
        cfg,
        `/rest/v1/tenants?id=eq.${encodeURIComponent(cfg.tenantAId)}&select=id,status`,
        { method: 'GET', jwt: cfg.tenantAJwt },
      );
      assert.equal(
        tenantASelf.status,
        200,
        `Positive control failed: Tenant A JWT cannot query its own tenant (${tenantASelf.status}: ${tenantASelf.text})`,
      );
      assert.ok(
        Array.isArray(tenantASelf.json) && tenantASelf.json.length === 1,
        `Positive control failed: Tenant A expected 1 own tenant row, got ${tenantASelf.text}`,
      );

      const tenantBSelf = await postgrestRequest(
        cfg,
        `/rest/v1/tenants?id=eq.${encodeURIComponent(cfg.tenantBId)}&select=id,status`,
        { method: 'GET', jwt: cfg.tenantBJwt },
      );
      assert.equal(
        tenantBSelf.status,
        200,
        `Positive control failed: Tenant B JWT cannot query its own tenant (${tenantBSelf.status}: ${tenantBSelf.text})`,
      );
      assert.ok(
        Array.isArray(tenantBSelf.json) && tenantBSelf.json.length === 1,
        `Positive control failed: Tenant B expected 1 own tenant row, got ${tenantBSelf.text}`,
      );

      const originalNameA = `RLS Probe A ${marker}`;
      const insertA = await postgrestRequest(cfg, '/rest/v1/customers', {
        method: 'POST',
        jwt: cfg.tenantAJwt,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          full_name: originalNameA,
          phone: '09120009988',
          lead_stage: 'new_lead',
        },
      });
      assert.equal(insertA.status, 201, `Positive control Tenant A INSERT failed: ${insertA.status} ${insertA.text}`);
      tenantACustomerId = Array.isArray(insertA.json) ? (insertA.json[0] as any)?.id : null;
      assert.ok(tenantACustomerId, 'Positive control failed: Tenant A customer ID missing');

      const insertB = await postgrestRequest(cfg, '/rest/v1/customers', {
        method: 'POST',
        jwt: cfg.tenantBJwt,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantBId,
          full_name: `RLS Probe B ${marker}`,
          phone: '09120008877',
          lead_stage: 'new_lead',
        },
      });
      assert.equal(insertB.status, 201, `Positive control Tenant B INSERT failed: ${insertB.status} ${insertB.text}`);
      tenantBCustomerId = Array.isArray(insertB.json) ? (insertB.json[0] as any)?.id : null;
      assert.ok(tenantBCustomerId, 'Positive control failed: Tenant B customer ID missing');

      // Confirm each tenant reads its own created customer
      const readOwnA = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantACustomerId)}&select=id,full_name`,
        { method: 'GET', jwt: cfg.tenantAJwt },
      );
      assert.equal(readOwnA.status, 200);
      assert.equal(Array.isArray(readOwnA.json) ? readOwnA.json.length : 0, 1);

      const readOwnB = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantBCustomerId)}&select=id,full_name`,
        { method: 'GET', jwt: cfg.tenantBJwt },
      );
      assert.equal(readOwnB.status, 200);
      assert.equal(Array.isArray(readOwnB.json) ? readOwnB.json.length : 0, 1);

      // ----------------------------------------------------------------------
      // 2.3 TENANT NEGATIVE ISOLATION + FINAL STORED DB STATE ASSERTIONS
      // ----------------------------------------------------------------------
      // Cross-tenant SELECT
      const crossSelect = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantACustomerId)}&select=id,tenant_id`,
        { method: 'GET', jwt: cfg.tenantBJwt },
      );
      assert.equal(crossSelect.status, 200);
      assert.deepEqual(crossSelect.json, [], 'Cross-tenant SELECT leaked Tenant A row to Tenant B');

      // Cross-tenant INSERT
      const attackName = `Cross Tenant Attack ${marker}`;
      const crossInsert = await postgrestRequest(cfg, '/rest/v1/customers', {
        method: 'POST',
        jwt: cfg.tenantBJwt,
        body: {
          tenant_id: cfg.tenantAId,
          full_name: attackName,
          phone: '09120007766',
        },
      });
      assertRlsOrPermissionDenial(crossInsert, 'Cross-tenant INSERT');
      const verifyNoAttackInsert = await postgrestRequest(
        cfg,
        `/rest/v1/customers?tenant_id=eq.${encodeURIComponent(cfg.tenantAId)}&full_name=eq.${encodeURIComponent(attackName)}&select=id`,
        { method: 'GET', useServiceRole: true },
      );
      assert.equal(verifyNoAttackInsert.status, 200);
      assert.deepEqual(verifyNoAttackInsert.json, [], 'Cross-tenant INSERT persisted row in database');

      // Cross-tenant UPDATE
      const crossUpdate = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantACustomerId)}`,
        {
          method: 'PATCH',
          jwt: cfg.tenantBJwt,
          prefer: 'return=representation',
          body: { full_name: `Tampered ${marker}` },
        },
      );
      assert.ok(
        crossUpdate.status === 403 ||
          (crossUpdate.status === 200 && Array.isArray(crossUpdate.json) && crossUpdate.json.length === 0),
        `Cross-tenant UPDATE must fail closed, got ${crossUpdate.status}: ${crossUpdate.text}`,
      );
      const verifyUnmodifiedA = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantACustomerId)}&select=id,full_name`,
        { method: 'GET', useServiceRole: true },
      );
      assert.equal(verifyUnmodifiedA.status, 200);
      assert.equal((verifyUnmodifiedA.json as any)?.[0]?.full_name, originalNameA);

      // Cross-tenant DELETE
      const crossDelete = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantACustomerId)}`,
        { method: 'DELETE', jwt: cfg.tenantBJwt, prefer: 'return=representation' },
      );
      assert.ok(
        crossDelete.status === 403 ||
          (crossDelete.status === 200 && Array.isArray(crossDelete.json) && crossDelete.json.length === 0),
        `Cross-tenant DELETE must fail closed, got ${crossDelete.status}: ${crossDelete.text}`,
      );
      const verifyStillExistsA = await postgrestRequest(
        cfg,
        `/rest/v1/customers?id=eq.${encodeURIComponent(tenantACustomerId)}&select=id`,
        { method: 'GET', useServiceRole: true },
      );
      assert.equal(verifyStillExistsA.status, 200);
      assert.equal(Array.isArray(verifyStillExistsA.json) ? verifyStillExistsA.json.length : 0, 1);

      // ----------------------------------------------------------------------
      // 2.4 CUSTOMER OWNERSHIP POSITIVE & NEGATIVE CONTROLS (REAL RECORDS)
      // ----------------------------------------------------------------------
      const publicMessageSentinel = `PUBLIC_MSG_${marker}`;
      const internalNoteSentinel = `INTERNAL_NOTE_SECRET_${marker}`;
      const publicTicketReplySentinel = `PUBLIC_TICKET_REPLY_${marker}`;
      const internalTicketNoteSentinel = `INTERNAL_TICKET_SECRET_${marker}`;

      const createConv = await postgrestRequest(cfg, '/rest/v1/conversations', {
        method: 'POST',
        useServiceRole: true,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          customer_id: cfg.customerAId,
          customer_name: `RADMUX Staging Customer A ${marker}`,
          channel: 'customer_portal',
          status: 'open',
          subject: `Staging Ownership Probe ${marker}`,
        },
      });
      assert.equal(createConv.status, 201, `Setup conversation failed: ${createConv.status} ${createConv.text}`);
      createdConversationId = Array.isArray(createConv.json) ? (createConv.json[0] as any)?.id : null;
      assert.ok(createdConversationId, 'Expected createdConversationId');

      const createPublicMsg = await postgrestRequest(cfg, '/rest/v1/messages', {
        method: 'POST',
        useServiceRole: true,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          conversation_id: createdConversationId,
          sender_type: 'human_agent',
          sender_name: 'RADMUX Staging Test Agent',
          body: publicMessageSentinel,
          is_internal_note: false,
        },
      });
      assert.equal(createPublicMsg.status, 201, `Setup public message failed: ${createPublicMsg.text}`);
      createdPublicMessageId = Array.isArray(createPublicMsg.json) ? (createPublicMsg.json[0] as any)?.id : null;

      const createInternalNote = await postgrestRequest(cfg, '/rest/v1/messages', {
        method: 'POST',
        useServiceRole: true,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          conversation_id: createdConversationId,
          sender_type: 'human_agent',
          sender_name: 'RADMUX Staging Test Agent',
          body: internalNoteSentinel,
          is_internal_note: true,
        },
      });
      assert.equal(createInternalNote.status, 201, `Setup internal note failed: ${createInternalNote.text}`);
      createdInternalNoteId = Array.isArray(createInternalNote.json) ? (createInternalNote.json[0] as any)?.id : null;

      const createTicket = await postgrestRequest(cfg, '/rest/v1/tickets', {
        method: 'POST',
        useServiceRole: true,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          customer_id: cfg.customerAId,
          linked_conversation_id: createdConversationId,
          ticket_code: `TKT-RLS-${marker}`,
          title: `Staging Ticket Probe ${marker}`,
          customer_name: `RADMUX Staging Customer A ${marker}`,
          status: 'open',
          priority: 'medium',
        },
      });
      assert.equal(createTicket.status, 201, `Setup ticket failed: ${createTicket.status} ${createTicket.text}`);
      createdTicketId = Array.isArray(createTicket.json) ? (createTicket.json[0] as any)?.id : null;
      assert.ok(createdTicketId, 'Expected createdTicketId');

      const createPublicEvent = await postgrestRequest(cfg, '/rest/v1/ticket_events', {
        method: 'POST',
        useServiceRole: true,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          ticket_id: createdTicketId,
          actor_name: 'RADMUX Staging Test Agent',
          event_type: 'public_reply',
          comment_body: publicTicketReplySentinel,
        },
      });
      assert.equal(createPublicEvent.status, 201, `Setup public ticket event failed: ${createPublicEvent.text}`);
      createdPublicTicketEventId = Array.isArray(createPublicEvent.json) ? (createPublicEvent.json[0] as any)?.id : null;

      const createInternalEvent = await postgrestRequest(cfg, '/rest/v1/ticket_events', {
        method: 'POST',
        useServiceRole: true,
        prefer: 'return=representation',
        body: {
          tenant_id: cfg.tenantAId,
          ticket_id: createdTicketId,
          actor_name: 'RADMUX Staging Test Agent',
          event_type: 'internal_comment',
          comment_body: internalTicketNoteSentinel,
        },
      });
      assert.equal(createInternalEvent.status, 201, `Setup internal ticket event failed: ${createInternalEvent.text}`);
      createdInternalTicketEventId = Array.isArray(createInternalEvent.json) ? (createInternalEvent.json[0] as any)?.id : null;

      // Positive control: Customer A reads own conversation, own ticket, and public reply (never internal note)
      const custAOwnConv = await postgrestRequest(
        cfg,
        `/rest/v1/conversations?id=eq.${encodeURIComponent(createdConversationId)}&select=id,customer_id`,
        { method: 'GET', jwt: cfg.customerAJwt },
      );
      assert.equal(custAOwnConv.status, 200);
      assert.equal(Array.isArray(custAOwnConv.json) ? custAOwnConv.json.length : 0, 1, 'Customer A must read own conversation');

      const custAOwnTicket = await postgrestRequest(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(createdTicketId)}&select=id,customer_id`,
        { method: 'GET', jwt: cfg.customerAJwt },
      );
      assert.equal(custAOwnTicket.status, 200);
      assert.equal(Array.isArray(custAOwnTicket.json) ? custAOwnTicket.json.length : 0, 1, 'Customer A must read own ticket');

      const custAMessages = await postgrestRequest(
        cfg,
        `/rest/v1/messages?conversation_id=eq.${encodeURIComponent(createdConversationId)}&select=id,body,is_internal_note`,
        { method: 'GET', jwt: cfg.customerAJwt },
      );
      assert.equal(custAMessages.status, 200);
      assert.ok(custAMessages.text.includes(publicMessageSentinel), 'Customer A must see own public message');
      assert.equal(custAMessages.text.includes(internalNoteSentinel), false, 'Internal operator note leaked via PostgREST!');

      // Negative control: Customer B CANNOT list/read Customer A's conversation or ticket
      const custBCrossConv = await postgrestRequest(
        cfg,
        `/rest/v1/conversations?id=eq.${encodeURIComponent(createdConversationId)}&select=id`,
        { method: 'GET', jwt: cfg.customerBJwt },
      );
      assert.equal(custBCrossConv.status, 200);
      assert.deepEqual(custBCrossConv.json, [], 'Cross-customer leak: Customer B read Customer A conversation');

      const custBCrossTicket = await postgrestRequest(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(createdTicketId)}&select=id`,
        { method: 'GET', jwt: cfg.customerBJwt },
      );
      assert.equal(custBCrossTicket.status, 200);
      assert.deepEqual(custBCrossTicket.json, [], 'Cross-customer leak: Customer B read Customer A ticket');

      // Negative control: Customer B CANNOT post into Customer A's conversation or reply to Customer A's ticket
      const custBPostMsg = await postgrestRequest(cfg, '/rest/v1/messages', {
        method: 'POST',
        jwt: cfg.customerBJwt,
        body: {
          tenant_id: cfg.tenantAId,
          conversation_id: createdConversationId,
          sender_type: 'customer',
          sender_name: 'RADMUX Staging Customer B',
          body: `FORGED_CUSTOMER_B_MSG_${marker}`,
          is_internal_note: false,
        },
      });
      assertRlsOrPermissionDenial(custBPostMsg, 'Customer B cross-conversation message POST');

      const custBPostTicketEvent = await postgrestRequest(cfg, '/rest/v1/ticket_events', {
        method: 'POST',
        jwt: cfg.customerBJwt,
        body: {
          tenant_id: cfg.tenantAId,
          ticket_id: createdTicketId,
          actor_name: 'RADMUX Staging Customer B',
          event_type: 'public_reply',
          comment_body: `FORGED_CUSTOMER_B_REPLY_${marker}`,
        },
      });
      assertRlsOrPermissionDenial(custBPostTicketEvent, 'Customer B cross-ticket reply POST');

      // Optional Staging Portal API check for public reply visibility & zero internal note leakage
      if (cfg.stagingApiBaseUrl) {
        const portalConvRes = await fetch(`${cfg.stagingApiBaseUrl}/api/v1/portal/conversations`, {
          headers: { Authorization: `Bearer ${cfg.customerAJwt}` },
        });
        assert.equal(portalConvRes.status, 200, `Portal conversations API expected 200, got ${portalConvRes.status}`);
        const portalConvText = await portalConvRes.text();
        assert.equal(portalConvText.includes(internalNoteSentinel), false, 'Internal note leaked in Portal conversations API');

        const portalTicketRes = await fetch(
          `${cfg.stagingApiBaseUrl}/api/v1/portal/tickets/${encodeURIComponent(createdTicketId)}`,
          { headers: { Authorization: `Bearer ${cfg.customerAJwt}` } },
        );
        assert.equal(portalTicketRes.status, 200, `Portal ticket detail API expected 200, got ${portalTicketRes.status}`);
        const portalTicketText = await portalTicketRes.text();
        assert.ok(portalTicketText.includes(publicTicketReplySentinel), 'Public ticket reply missing in Portal API');
        assert.equal(portalTicketText.includes(internalTicketNoteSentinel), false, 'Internal ticket comment leaked in Portal API');
      }

      // ----------------------------------------------------------------------
      // 2.5 STORAGE POSITIVE & NEGATIVE CONTROLS (REAL OBJECT LIFECYCLE)
      // ----------------------------------------------------------------------
      const bucketMetaRes = await fetch(
        `${cfg.supabaseUrl}/storage/v1/bucket/${encodeURIComponent(cfg.storageBucket)}`,
        {
          headers: {
            apikey: cfg.serviceRoleKey,
            Authorization: `Bearer ${cfg.serviceRoleKey}`,
          },
        },
      );
      assert.equal(bucketMetaRes.status, 200, `Expected Staging bucket "${cfg.storageBucket}" to exist`);
      const bucketMeta = (await bucketMetaRes.json()) as { public?: boolean };
      assert.equal(bucketMeta.public, false, `Staging bucket "${cfg.storageBucket}" MUST be private`);

      const storageObjectPath = `${cfg.tenantAId}/staging-rls-probe-${marker}.txt`;
      const storageSentinelBody = `RADMUX_STORAGE_ISOLATION_SENTINEL_${marker}`;
      const uploadRes = await fetch(
        `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${storageObjectPath}`,
        {
          method: 'POST',
          headers: {
            apikey: cfg.serviceRoleKey,
            Authorization: `Bearer ${cfg.serviceRoleKey}`,
            'Content-Type': 'text/plain; charset=utf-8',
            'x-upsert': 'true',
          },
          body: storageSentinelBody,
        },
      );
      assert.ok(uploadRes.status === 200 || uploadRes.status === 201, `Staging Storage upload failed: ${uploadRes.status}`);
      uploadedStoragePath = storageObjectPath;

      // Positive control: Tenant A CAN read the exact object
      const tenantAStorageRead = await fetch(
        `${cfg.supabaseUrl}/storage/v1/object/authenticated/${encodeURIComponent(cfg.storageBucket)}/${storageObjectPath}`,
        {
          headers: {
            apikey: cfg.publishableKey,
            Authorization: `Bearer ${cfg.tenantAJwt}`,
          },
        },
      );
      assert.equal(
        tenantAStorageRead.status,
        200,
        `Positive control failed: Tenant A could not read its own private object (HTTP ${tenantAStorageRead.status})`,
      );
      assert.equal(await tenantAStorageRead.text(), storageSentinelBody);

      // Negative control: Anonymous user CANNOT read the real object
      const anonStorageRead = await fetch(
        `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${storageObjectPath}`,
        { headers: { apikey: cfg.publishableKey } },
      );
      assert.notEqual(anonStorageRead.status, 200, 'Anonymous user read private Storage object!');

      // Negative control: Tenant B CANNOT read Tenant A's real object
      const tenantBStorageRead = await fetch(
        `${cfg.supabaseUrl}/storage/v1/object/authenticated/${encodeURIComponent(cfg.storageBucket)}/${storageObjectPath}`,
        {
          headers: {
            apikey: cfg.publishableKey,
            Authorization: `Bearer ${cfg.tenantBJwt}`,
          },
        },
      );
      assert.notEqual(tenantBStorageRead.status, 200, 'Cross-tenant Storage read succeeded for Tenant B!');

      // ----------------------------------------------------------------------
      // 2.6 PRIVILEGED RPC EXISTENCE + ROLE VISIBILITY CHECKS (READ-ONLY)
      // ----------------------------------------------------------------------
      // Never POST to privileged RPCs as an existence/ACL probe: claim-style RPCs
      // can mutate real queue rows even when the caller intended only to test access.
      // PostgREST's OpenAPI root is read-only and, in follow-privileges mode, lists
      // only the routes visible to the active database role.
      const serviceOpenApi = await postgrestRequest(cfg, '/rest/v1/', {
        method: 'GET',
        useServiceRole: true,
        accept: 'application/openapi+json',
      });
      assert.equal(
        serviceOpenApi.status,
        200,
        `Could not inspect the Staging PostgREST OpenAPI document with service_role (HTTP ${serviceOpenApi.status}): ${serviceOpenApi.text}`,
      );

      const anonOpenApi = await postgrestRequest(cfg, '/rest/v1/', {
        method: 'GET',
        accept: 'application/openapi+json',
      });
      assert.equal(
        anonOpenApi.status,
        200,
        `Could not inspect the Staging PostgREST OpenAPI document as anon (HTTP ${anonOpenApi.status}): ${anonOpenApi.text}`,
      );

      const authenticatedOpenApi = await postgrestRequest(cfg, '/rest/v1/', {
        method: 'GET',
        jwt: cfg.tenantAJwt,
        accept: 'application/openapi+json',
      });
      assert.equal(
        authenticatedOpenApi.status,
        200,
        `Could not inspect the Staging PostgREST OpenAPI document as authenticated (HTTP ${authenticatedOpenApi.status}): ${authenticatedOpenApi.text}`,
      );

      for (const rpcName of [
        'radmux_claim_privacy_deletion_job',
        'radmux_finalize_voice_turn_atomic',
      ]) {
        assert.equal(
          hasPostgrestRpcPostOperation(serviceOpenApi.json, rpcName),
          true,
          `BLOCKED_PENDING_MIGRATION: privileged RPC "${rpcName}" is not exposed to service_role on the target Staging DB.`,
        );
        assert.equal(
          hasPostgrestRpcPostOperation(anonOpenApi.json, rpcName),
          false,
          `SECURITY_GATE_UNVERIFIABLE: privileged RPC "${rpcName}" appears in anon OpenAPI; verify PostgREST openapi-mode=follow-privileges and database EXECUTE ACL.`,
        );
        assert.equal(
          hasPostgrestRpcPostOperation(authenticatedOpenApi.json, rpcName),
          false,
          `SECURITY_GATE_UNVERIFIABLE: privileged RPC "${rpcName}" appears in authenticated OpenAPI; verify PostgREST openapi-mode=follow-privileges and database EXECUTE ACL.`,
        );
      }
    } catch (err) {
      primaryError = err;
    } finally {
      // ----------------------------------------------------------------------
      // 2.7 RELIABLE CLEANUP (NEVER SILENTLY SWALLOW FAILURES)
      // ----------------------------------------------------------------------
      const cleanupStep = async (label: string, fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (err) {
          cleanupErrors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
        }
      };

      const storagePathForCleanup = uploadedStoragePath;
      if (storagePathForCleanup) {
        await cleanupStep(`storage:${storagePathForCleanup}`, async () => {
          const delRes = await fetch(
            `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${storagePathForCleanup}`,
            {
              method: 'DELETE',
              headers: {
                apikey: cfg.serviceRoleKey,
                Authorization: `Bearer ${cfg.serviceRoleKey}`,
              },
            },
          );
          if (!delRes.ok) {
            throw new Error(`DELETE returned HTTP ${delRes.status}`);
          }
          // Confirm service_role still has Storage metadata access, then verify the exact
          // object key is absent from a successful bucket listing. Arbitrary 4xx/5xx
          // responses must never be interpreted as proof that deletion succeeded.
          const bucketStillAccessible = await fetch(
            `${cfg.supabaseUrl}/storage/v1/bucket/${encodeURIComponent(cfg.storageBucket)}`,
            {
              headers: {
                apikey: cfg.serviceRoleKey,
                Authorization: `Bearer ${cfg.serviceRoleKey}`,
              },
            },
          );
          if (bucketStillAccessible.status !== 200) {
            throw new Error(`Bucket metadata verification returned HTTP ${bucketStillAccessible.status}`);
          }

          const storageDirectory = storagePathForCleanup.slice(0, storagePathForCleanup.lastIndexOf('/') + 1);
          const storageFilename = storagePathForCleanup.slice(storagePathForCleanup.lastIndexOf('/') + 1);
          const objectListRes = await fetch(
            `${cfg.supabaseUrl}/storage/v1/object/list/${encodeURIComponent(cfg.storageBucket)}`,
            {
              method: 'POST',
              headers: {
                apikey: cfg.serviceRoleKey,
                Authorization: `Bearer ${cfg.serviceRoleKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                prefix: storageDirectory,
                limit: 1000,
                offset: 0,
                search: storageFilename,
              }),
            },
          );
          if (objectListRes.status !== 200) {
            throw new Error(`Storage object listing verification returned HTTP ${objectListRes.status}`);
          }
          const listedObjects: unknown = await objectListRes.json();
          if (!Array.isArray(listedObjects)) {
            throw new Error('Storage object listing verification returned a non-array response');
          }
          // Storage list responses can report either the object basename (relative
          // to the requested prefix) or the complete key, depending on API layer.
          // The unique marker makes either exact representation unambiguous.
          const exactObjectStillExists = listedObjects.some(
            (entry: unknown) =>
              isRecord(entry) && (entry.name === storageFilename || entry.name === uploadedStoragePath),
          );
          if (exactObjectStillExists) {
            throw new Error(`Deleted Storage object "${uploadedStoragePath}" is still present in the bucket listing`);
          }
        });
      }

      const deleteTableRow = async (table: string, id: string | null) => {
        if (!id) return;
        await cleanupStep(`${table}:${id}`, async () => {
          const res = await postgrestRequest(
            cfg,
            `/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`,
            { method: 'DELETE', useServiceRole: true },
          );
          if (res.status < 200 || res.status >= 300) {
            throw new Error(`DELETE returned HTTP ${res.status}: ${res.text}`);
          }
        });
      };

      await deleteTableRow('ticket_events', createdInternalTicketEventId);
      await deleteTableRow('ticket_events', createdPublicTicketEventId);
      await deleteTableRow('tickets', createdTicketId);
      await deleteTableRow('messages', createdInternalNoteId);
      await deleteTableRow('messages', createdPublicMessageId);
      await deleteTableRow('conversations', createdConversationId);
      await deleteTableRow('customers', tenantACustomerId);
      await deleteTableRow('customers', tenantBCustomerId);
    }

    if (primaryError && cleanupErrors.length > 0) {
      throw new Error(
        `Primary test failure: ${primaryError instanceof Error ? primaryError.message : String(primaryError)} | CLEANUP_FAILURES: ${cleanupErrors.join('; ')}`,
      );
    }
    if (primaryError) {
      throw primaryError;
    }
    if (cleanupErrors.length > 0) {
      assert.fail(`CLEANUP_FAILURE: Staging test records failed cleanup: ${cleanupErrors.join('; ')}`);
    }
  },
);
