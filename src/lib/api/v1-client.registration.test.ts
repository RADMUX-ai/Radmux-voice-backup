import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { registerV1BusinessAccountApi } from './v1-client';

const registrationInput = {
  ownerFullName: 'Radmehr',
  companyName: 'آراسب دیزل',
  tenantSlug: 'arasb-diesel',
  termsAccepted: true,
  customerPortalRegistrationEnabled: false,
  idempotencyKey: 'business-owner-claim-test-0001',
};

async function withMockFetch(
  mock: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('business owner claim posts to the onboarding route and accepts the V1 JSON success contract', async () => {
  const expected = {
    tenant: { id: 'tenant-test-1', name: 'آراسب دیزل', slug: 'arasb-diesel' },
    ownerMembership: {
      id: 'membership-test-1',
      tenantId: 'tenant-test-1',
      email: 'radmuxai@gmail.com',
      fullName: 'Radmehr',
      roleName: 'tenant_owner',
      status: 'active',
    },
    customerPortalRegistrationEnabled: false,
    idempotentReplay: false,
  };
  let requestedUrl = '';
  let requestedInit: RequestInit | undefined;

  await withMockFetch(async (input, init) => {
    requestedUrl = String(input);
    requestedInit = init;
    return new Response(JSON.stringify({ ok: true, result: expected }), {
      status: 201,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-radmux-api-origin': 'radmux-v1-router',
        'x-radmux-request-id': 'rmx-test-claim-001',
      },
    });
  }, async () => {
    const result = await registerV1BusinessAccountApi(registrationInput, 'verified-firebase-test-token');
    assert.equal(result.tenant.slug, 'arasb-diesel');
    assert.equal(result.ownerMembership.roleName, 'tenant_owner');
    assert.equal(requestedUrl, '/api/v1/onboarding/register-business');
    assert.equal(requestedInit?.method, 'POST');
    const headers = requestedInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer verified-firebase-test-token');
    assert.equal(headers['Idempotency-Key'], registrationInput.idempotencyKey);
    assert.deepEqual(JSON.parse(String(requestedInit?.body)), registrationInput);
  });
});

test('business owner claim converts a Vercel plain-text 404 into a typed routing error, not JSON.parse SyntaxError', async () => {
  await withMockFetch(async () => new Response('The page could not be found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  }), async () => {
    let caught: unknown;
    try {
      await registerV1BusinessAccountApi(registrationInput, 'verified-firebase-test-token');
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof Error);
    const failure = caught as Error & { code?: string; status?: number; correlationId?: string };
    assert.equal(failure.name, 'Error');
    assert.equal(failure.code, 'API_ROUTE_NOT_FOUND');
    assert.equal(failure.status, 404);
    assert.ok(failure.correlationId?.startsWith('rmx-business-'));
    assert.match(failure.message, /مسیر API فعال‌سازی مالک سازمان در Vercel پیدا نشد/);
    assert.doesNotMatch(failure.message, /Unexpected token|The page could not be found/);
  });
});

test('business owner claim preserves structured server error codes and HTTP status', async () => {
  await withMockFetch(async () => new Response(JSON.stringify({
    ok: false,
    error: {
      code: 'FIRST_OWNER_CLAIM_NOT_CONFIGURED',
      message: 'تنظیمات امن مالک اولیه در سرور کامل نشده است.',
    },
  }), {
    status: 503,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-radmux-api-origin': 'radmux-v1-router',
      'x-radmux-request-id': 'rmx-test-claim-503',
    },
  }), async () => {
    let caught: unknown;
    try {
      await registerV1BusinessAccountApi(registrationInput, 'verified-firebase-test-token');
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof Error);
    const failure = caught as Error & { code?: string; status?: number; correlationId?: string };
    assert.equal(failure.code, 'FIRST_OWNER_CLAIM_NOT_CONFIGURED');
    assert.equal(failure.status, 503);
    assert.equal(failure.correlationId, 'rmx-test-claim-503');
    assert.equal(failure.message, 'تنظیمات امن مالک اولیه در سرور کامل نشده است.');
  });
});

test('Vercel rewrites preserve API route captures under reserved query keys without shadowing business tenant identifiers', () => {
  const configPath = path.resolve(process.cwd(), 'vercel.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
    rewrites?: Array<{ source?: string; destination?: string }>;
  };
  const apiRouterRules = (config.rewrites ?? []).filter(
    (rule) => (rule.destination ?? '').startsWith('/api/v1/router?'),
  );
  const onboardingRule = apiRouterRules.find((rule) =>
    (rule.source ?? '').includes('onboarding'),
  );
  const businessAliasRule = apiRouterRules.find((rule) =>
    (rule.source ?? '').includes('business'),
  );
  const publicTenantRuleIndex = apiRouterRules.findIndex((rule) =>
    rule.source === '/api/v1/public/:path*',
  );
  const publicTenantRule = apiRouterRules[publicTenantRuleIndex];
  const genericDomainRuleIndex = apiRouterRules.findIndex((rule) =>
    (rule.source ?? '').includes(':domain('),
  );
  const exactNamespaceRule = apiRouterRules.find((rule) =>
    (rule.source ?? '').includes('(customers|conversations|tickets|notifications)'),
  );

  assert.ok(onboardingRule, 'onboarding route must be included in the Vercel API rewrite allowlist');
  assert.ok(businessAliasRule, 'business compatibility route must be included in the Vercel API rewrite allowlist');
  assert.ok(publicTenantRule, 'public routes must have a dedicated rewrite with no tenant-domain capture');
  assert.ok(exactNamespaceRule, 'exact namespace aliases must be included in the Vercel API rewrite allowlist');
  assert.ok(publicTenantRuleIndex < genericDomainRuleIndex, 'the public-specific route must run before generic :domain capture');

  assert.match(publicTenantRule.source ?? '', /:path\*/);
  assert.doesNotMatch(publicTenantRule.source ?? '', /:domain/);
  assert.match(publicTenantRule.destination ?? '', /[?&]__radmuxRoutePath=:path\*/);
  assert.doesNotMatch(publicTenantRule.destination ?? '', /__radmuxRouteDomain|[?&]domain=/);

  for (const rule of [onboardingRule, businessAliasRule]) {
    assert.match(rule.source ?? '', /:path\*/);
    assert.match(rule.destination ?? '', /[?&]__radmuxRouteDomain=:domain/);
    assert.match(rule.destination ?? '', /[?&]__radmuxRoutePath=:path\*/);
    assert.doesNotMatch(rule.destination ?? '', /[?&]domain=:domain/);
  }
  assert.match(exactNamespaceRule.destination ?? '', /[?&]__radmuxRouteDomain=:domain/);
  assert.doesNotMatch(exactNamespaceRule.destination ?? '', /[?&]domain=:domain/);
});
