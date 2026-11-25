import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateV1ApiRequest,
  resetBusinessRegistrationRateLimitsForTest,
} from './api-router';
import {
  computeHonestAiResolutionRatePercent,
  isSimplePersianConversationalTurn,
  normalizeTenantSlugInput,
  validateBusinessRegistrationPayload,
  validateTenantSlug,
} from './business-registration-rules';
import {
  InMemoryV1DomainRepository,
  SupabaseV1DomainRepository,
} from './domain-repository';
import type { verifyFirebaseIdToken } from '../auth/verify-token';

type VerifiedToken = Awaited<ReturnType<typeof verifyFirebaseIdToken>>;

const TEST_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'false',
};

function createMockVerifier(
  tokenMap: Record<string, { sub: string; email?: string; email_verified?: boolean; name?: string }>,
): typeof verifyFirebaseIdToken {
  return async (token: string): Promise<VerifiedToken> => {
    const entry = tokenMap[token];
    if (!entry) {
      throw new Error('INVALID_TOKEN');
    }
    return {
      iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
      aud: 'gen-lang-client-0822250250',
      auth_time: Math.floor(Date.now() / 1000),
      user_id: entry.sub,
      sub: entry.sub,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      email: entry.email,
      email_verified: entry.email_verified,
      name: entry.name,
    } as VerifiedToken;
  };
}

test('Pure business registration rules normalize and validate slugs, reserved words, and honest AI rate', () => {
  assert.equal(normalizeTenantSlugInput('  Pars_Tech!! 2026  '), 'pars-tech-2026');
  assert.equal(validateTenantSlug('pars-industrial').ok, true);
  assert.equal(validateTenantSlug('ab').ok, false);
  assert.equal(validateTenantSlug('admin').error?.code, 'RESERVED_TENANT_SLUG');
  assert.equal(validateTenantSlug('portal').error?.code, 'RESERVED_TENANT_SLUG');
  assert.equal(validateTenantSlug('api').error?.code, 'RESERVED_TENANT_SLUG');
  assert.equal(validateTenantSlug('bad--slug').ok, false);

  const missingTerms = validateBusinessRegistrationPayload({
    ownerFullName: 'علی رضایی',
    companyName: 'شرکت پارس',
    tenantSlug: 'pars-co',
    termsAccepted: false,
    verifiedEmail: 'owner@pars-co.ir',
  });
  assert.equal(missingTerms.ok, false);
  if (!missingTerms.ok) {
    assert.equal(missingTerms.error.code, 'TERMS_ACCEPTANCE_REQUIRED');
  }

  assert.equal(computeHonestAiResolutionRatePercent(0, 0), null);
  assert.equal(computeHonestAiResolutionRatePercent(4, 3), 75);
  assert.equal(isSimplePersianConversationalTurn('سلام وقت بخیر'), true);
  assert.equal(isSimplePersianConversationalTurn('قیمت کامیونت کاما ۶ تن چقدر است؟'), false);
});

test('POST /api/v1/onboarding/register-business provisions atomic tenant + tenant_owner, rejects unverified/missing tokens, enforces idempotency and slug uniqueness', async () => {
  resetBusinessRegistrationRateLimitsForTest();
  const repo = new InMemoryV1DomainRepository();
  const verifyToken = createMockVerifier({
    'tok-verified-owner': {
      sub: 'uid-owner-a',
      email: 'owner.a@parsco.ir',
      email_verified: true,
      name: 'مهندس رضایی',
    },
    'tok-unverified-owner': {
      sub: 'uid-owner-unverified',
      email: 'unverified@parsco.ir',
      email_verified: false,
      name: 'کاربر تاییدنشده',
    },
    'tok-second-owner': {
      sub: 'uid-owner-b',
      email: 'owner.b@otherco.ir',
      email_verified: true,
      name: 'مدیر دوم',
    },
  });

  // 1. Missing Authorization token -> 401
  const missingAuthRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: {},
      body: {
        ownerFullName: 'مهندس رضایی',
        companyName: 'گروه صنعتی پارس',
        tenantSlug: 'pars-industrial',
        termsAccepted: true,
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(missingAuthRes.statusCode, 401);

  // 2. Unverified Firebase email -> 403 EMAIL_VERIFICATION_REQUIRED
  const unverifiedRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: { authorization: 'Bearer tok-unverified-owner' },
      body: {
        ownerFullName: 'کاربر تاییدنشده',
        companyName: 'شرکت آزمایشی',
        tenantSlug: 'unverified-co',
        termsAccepted: true,
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(unverifiedRes.statusCode, 403);
  assert.equal((unverifiedRes.body as any).error.code, 'EMAIL_VERIFICATION_REQUIRED');

  // 3. Reserved slug -> 400
  const reservedSlugRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: { authorization: 'Bearer tok-verified-owner' },
      body: {
        ownerFullName: 'مهندس رضایی',
        companyName: 'شرکت ادمین',
        tenantSlug: 'admin',
        termsAccepted: true,
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(reservedSlugRes.statusCode, 400);
  assert.equal((reservedSlugRes.body as any).error.code, 'RESERVED_TENANT_SLUG');

  // 4. Valid registration (even with forged client role/tenantId) -> 201 with server-derived tenant_owner
  const validRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: {
        authorization: 'Bearer tok-verified-owner',
        'idempotency-key': 'idem-pars-001',
      },
      body: {
        ownerFullName: 'مهندس رضایی',
        companyName: 'گروه صنعتی پارس',
        tenantSlug: 'Pars-Industrial',
        supportPhone: '021-88112233',
        termsAccepted: true,
        // Forged fields must be ignored by server
        role: 'super_admin',
        tenantId: 'tenant-arasb-001',
        appUserId: 'forged-user-id',
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(validRes.statusCode, 201);
  const createdBody = validRes.body as any;
  assert.equal(createdBody.ok, true);
  assert.equal(createdBody.tenant.slug, 'pars-industrial');
  assert.equal(createdBody.ownerMembership.roleSlug, 'tenant_owner');
  assert.equal(createdBody.ownerMembership.email, 'owner.a@parsco.ir');
  assert.equal(createdBody.customerPortalRegistrationEnabled, false);
  assert.equal(createdBody.idempotentReplay, false);
  assert.notEqual(createdBody.tenant.id, 'tenant-arasb-001');

  // 5. Idempotent replay with identical key + slug -> 200 without creating duplicate tenant
  const replayRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: {
        authorization: 'Bearer tok-verified-owner',
        'idempotency-key': 'idem-pars-001',
      },
      body: {
        ownerFullName: 'مهندس رضایی',
        companyName: 'گروه صنعتی پارس',
        tenantSlug: 'pars-industrial',
        termsAccepted: true,
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(replayRes.statusCode, 200);
  assert.equal((replayRes.body as any).idempotentReplay, true);
  assert.equal((replayRes.body as any).tenant.id, createdBody.tenant.id);

  // 6. Idempotency key reused with a DIFFERENT slug -> 409 conflict
  const idemConflictRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: {
        authorization: 'Bearer tok-verified-owner',
        'idempotency-key': 'idem-pars-001',
      },
      body: {
        ownerFullName: 'مهندس رضایی',
        companyName: 'شرکت دیگر',
        tenantSlug: 'another-company',
        termsAccepted: true,
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(idemConflictRes.statusCode, 409);

  // 7. Duplicate slug by another verified user -> 409 TENANT_SLUG_CONFLICT
  const dupSlugRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: { authorization: 'Bearer tok-second-owner' },
      body: {
        ownerFullName: 'مدیر دوم',
        companyName: 'شرکت مشابه',
        tenantSlug: 'pars-industrial',
        termsAccepted: true,
      },
    },
    { env: TEST_ENV, repo, verifyToken },
  );
  assert.equal(dupSlugRes.statusCode, 409);
  assert.equal((dupSlugRes.body as any).error.code, 'TENANT_SLUG_CONFLICT');
});

test('POST /api/v1/onboarding/register-business enforces rate limiting per UID', async () => {
  resetBusinessRegistrationRateLimitsForTest();
  const repo = new InMemoryV1DomainRepository();
  const verifyToken = createMockVerifier({
    'tok-rate-limit': {
      sub: 'uid-rate-limited',
      email: 'rl@example.ir',
      email_verified: true,
    },
  });

  let lastStatus = 0;
  for (let i = 0; i < 9; i += 1) {
    const res = await evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/onboarding/register-business',
        headers: { authorization: 'Bearer tok-rate-limit' },
        body: {
          ownerFullName: 'تست محدودیت',
          companyName: `شرکت تست ${i}`,
          tenantSlug: `rate-limit-co-${i}`,
          termsAccepted: true,
        },
      },
      { env: TEST_ENV, repo, verifyToken },
    );
    lastStatus = res.statusCode;
  }
  assert.equal(lastStatus, 429);
  resetBusinessRegistrationRateLimitsForTest();
});

test('SupabaseV1DomainRepository.registerBusinessTenant invokes atomic idempotent Service Role RPC and distributed rate limiter', async () => {
  const rpcCalls: Array<{ url: string; method: string; body: any }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? 'GET';
    const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    rpcCalls.push({ url, method, body: parsedBody });

    if (url.includes('/rest/v1/tenants?select=') && url.includes('slug=eq.')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/rest/v1/rpc/radmux_consume_business_registration_rate_limit')) {
      return new Response(JSON.stringify([{ allowed: true }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/rpc/radmux_create_tenant_with_owner_idempotent')) {
      return new Response(
        JSON.stringify([
          {
            tenant_json: {
              id: '11111111-1111-4111-8111-111111111111',
              slug: 'supabase-pilot-co',
              name: 'شرکت پایلوت سوپابیس',
              status: 'active',
              primary_domain: 'supabase-pilot-co.radmux.ir',
              created_at: '2026-11-25T00:00:00.000Z',
              updated_at: '2026-11-25T00:00:00.000Z',
            },
            owner_membership_json: { roleSlug: 'tenant_owner' },
            idempotent_replay: false,
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.includes('/rest/v1/tenants?id=eq.')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://staging-example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    },
    fetchImpl: fakeFetch,
  });

  const result = await repo.registerBusinessTenant({
    verifiedFirebaseUid: 'fb-uid-sb-owner',
    verifiedEmail: 'owner@pilot.ir',
    appUserId: '33333333-3333-4333-8333-333333333333',
    ownerFullName: 'مالک پایلوت',
    companyName: 'شرکت پایلوت سوپابیس',
    tenantSlug: 'supabase-pilot-co',
    termsAccepted: true,
    customerPortalRegistrationEnabled: false,
    idempotencyKey: 'supabase-test-key-0001',
  });

  assert.equal(result.tenant.id, '11111111-1111-4111-8111-111111111111');
  assert.equal(result.tenant.slug, 'supabase-pilot-co');
  assert.equal(result.ownerMembership.roleSlug, 'tenant_owner');
  assert.equal(result.customerPortalRegistrationEnabled, false);
  const rpcCall = rpcCalls.find((c) => c.url.includes('/rest/v1/rpc/radmux_create_tenant_with_owner_idempotent'));
  assert.ok(rpcCall, 'Expected atomic radmux_create_tenant_with_owner_idempotent RPC call');
  assert.equal(rpcCall.body.p_slug, 'supabase-pilot-co');
  assert.equal(rpcCall.body.p_app_user_id, '33333333-3333-4333-8333-333333333333');
  assert.match(rpcCall.body.p_idempotency_key_hash, /^[a-f0-9]{64}$/);
  assert.match(rpcCall.body.p_request_hash, /^[a-f0-9]{64}$/);
  assert.equal(rpcCall.body.p_settings_json.registrationTerms.accepted, true);

  const limiterResult = await repo.consumeBusinessRegistrationRateLimit('uid:verified-owner');
  assert.equal(limiterResult, true);
  assert.ok(rpcCalls.some((c) => c.url.includes('/rest/v1/rpc/radmux_consume_business_registration_rate_limit')));
});
