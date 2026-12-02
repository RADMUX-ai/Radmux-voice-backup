import {
  bootstrapIdentityWithClaimRefresh,
  completeIdentitySessionHandshake,
  fetchAuthenticatedIdentityMe,
  IdentityBootstrapHttpError,
  IdentityHandshakeEpoch,
  type FirebaseIdTokenUserPort,
} from './identity-bootstrap.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`IDENTITY_BOOTSTRAP_CLIENT_TEST_FAILED: ${message}`);
}

function response(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function successPayload(): Record<string, unknown> {
  return {
    ok: true,
    service: 'radmux-support-os',
    requestId: 'req-client-test-01',
    bootstrapped: true,
    created: true,
    memberships: [],
  };
}

function meSuccessPayload(): Record<string, unknown> {
  return {
    ok: true,
    service: 'radmux-support-os',
    requestId: 'req-client-me-01',
    user: {
      id: '22222222-2222-4222-8222-222222222222',
      firebaseUid: 'firebase_opaque_uid_99',
      email: 'operator@arasb.ir',
      emailVerified: true,
      displayName: 'اپراتور آرسب دیزل',
      avatarPath: null,
      avatarUrl: null,
      status: 'active',
      lastSeenAt: '2026-11-09T12:00:00.000Z',
    },
    activeTenant: {
      membership_id: '33333333-3333-4333-8333-333333333333',
      tenant_id: '11111111-1111-4111-8111-111111111111',
      tenant_slug: 'arasb-diesel',
      tenant_name: 'آرسب دیزل',
      tenant_status: 'active',
      role_id: '44444444-4444-4444-8444-444444444444',
      role_slug: 'tenant_owner',
      role_name_fa: 'مالک مستأجر',
      hierarchy_level: 100,
      is_owner: true,
      membership_status: 'active',
      permissions: ['tenant.read', 'tenant.manage', 'users.read'],
    },
    memberships: [
      {
        membership_id: '33333333-3333-4333-8333-333333333333',
        tenant_id: '11111111-1111-4111-8111-111111111111',
        tenant_slug: 'arasb-diesel',
        tenant_name: 'آرسب دیزل',
        tenant_status: 'active',
        role_id: '44444444-4444-4444-8444-444444444444',
        role_slug: 'tenant_owner',
        role_name_fa: 'مالک مستأجر',
        hierarchy_level: 100,
        is_owner: true,
        membership_status: 'active',
        permissions: ['tenant.read', 'tenant.manage', 'users.read'],
      },
    ],
    timestamp: '2026-11-09T12:00:00.000Z',
  };
}

function refreshRequiredPayload(): Record<string, unknown> {
  return {
    ok: false,
    service: 'radmux-support-os',
    requestId: 'req-client-test-409',
    error: {
      code: 'AUTH_CLAIMS_REFRESH_REQUIRED',
      message: 'Refresh the Firebase ID token and retry bootstrap.',
    },
  };
}

function fakeUser(tokens: string[], calls: Array<boolean | undefined>): FirebaseIdTokenUserPort {
  return {
    async getIdToken(forceRefresh?: boolean): Promise<string> {
      calls.push(forceRefresh);
      const token = tokens.shift();
      if (token === undefined) throw new Error('No test token available.');
      return token;
    },
  };
}

async function expectBootstrapError(
  operation: () => Promise<unknown>,
  status: number,
  code: string,
): Promise<IdentityBootstrapHttpError> {
  try {
    await operation();
  } catch (error) {
    assert(error instanceof IdentityBootstrapHttpError, 'expected typed bootstrap HTTP error');
    assert(error.httpStatus === status, 'HTTP status preserved');
    assert(error.apiCode === code, 'API error code preserved');
    return error;
  }
  throw new Error('IDENTITY_BOOTSTRAP_CLIENT_TEST_FAILED: expected bootstrap error');
}

async function run(): Promise<void> {
  // 1) An already-bridged user bootstraps without an unnecessary forced refresh.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const requests: Request[] = [];
    const user = fakeUser(['already-bridged-token'], tokenCalls);
    const result = await bootstrapIdentityWithClaimRefresh(user, {
      fetcher: async (input, init) => {
        requests.push(new Request(new URL(String(input), 'https://radmux.test'), init));
        return response(200, successPayload());
      },
    });

    assert(result.ok === true && result.created === true, 'success payload returned');
    assert(tokenCalls.length === 1 && tokenCalls[0] === undefined, 'only ordinary token requested');
    assert(requests.length === 1, 'one HTTP request for already-bridged user');
    assert(requests[0].method === 'POST', 'bootstrap uses POST');
    assert(requests[0].url.endsWith('/api/v1/identity/bootstrap'), 'default endpoint used');
    assert(await requests[0].text() === '{}', 'no client identity or privilege fields are sent');
    assert(requests[0].headers.get('authorization') === 'Bearer already-bridged-token', 'Firebase ID token sent as bearer');
    assert(requests[0].cache === 'no-store', 'response caching disabled');
  }

  // 2) Exact 409 provisions no client role: force-refresh once and retry once.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const authHeaders: string[] = [];
    const bodies: string[] = [];
    let requestCount = 0;
    const user = fakeUser(['old-id-token', 'new-id-token-with-bridge-claim'], tokenCalls);

    const result = await bootstrapIdentityWithClaimRefresh(user, {
      fetcher: async (input, init) => {
        requestCount += 1;
        const request = new Request(new URL(String(input), 'https://radmux.test'), init);
        authHeaders.push(request.headers.get('authorization') ?? '');
        bodies.push(await request.text());
        return requestCount === 1
          ? response(409, refreshRequiredPayload())
          : response(200, successPayload());
      },
    });

    assert(result.ok === true, 'retry success returned');
    assert(requestCount === 2, 'exactly two HTTP attempts made');
    assert(tokenCalls.length === 2 && tokenCalls[0] === undefined && tokenCalls[1] === true, 'one forced token refresh');
    assert(authHeaders[0] === 'Bearer old-id-token', 'first token used for first attempt');
    assert(authHeaders[1] === 'Bearer new-id-token-with-bridge-claim', 'fresh token used for retry');
    assert(bodies.every((body) => body === '{}'), 'identity and role never originate from request body');
  }

  // 3) A different 409 response must not trigger a token refresh.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const user = fakeUser(['one-token'], tokenCalls);
    let requestCount = 0;
    await expectBootstrapError(
      () => bootstrapIdentityWithClaimRefresh(user, {
        fetcher: async () => {
          requestCount += 1;
          return response(409, {
            ok: false,
            error: { code: 'MEMBERSHIP_CONFLICT', message: 'Different conflict.' },
          });
        },
      }),
      409,
      'MEMBERSHIP_CONFLICT',
    );
    assert(requestCount === 1, 'unrelated 409 does not retry');
    assert(tokenCalls.length === 1, 'unrelated 409 does not force-refresh');
  }

  // 4) A repeated bridge 409 after the forced refresh must fail closed without a third attempt.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const user = fakeUser(['old-token', 'fresh-token'], tokenCalls);
    let requestCount = 0;
    await expectBootstrapError(
      () => bootstrapIdentityWithClaimRefresh(user, {
        fetcher: async () => {
          requestCount += 1;
          return response(409, refreshRequiredPayload());
        },
      }),
      409,
      'AUTH_CLAIMS_REFRESH_REQUIRED',
    );
    assert(requestCount === 2, 'no third attempt after repeated 409');
    assert(tokenCalls.length === 2 && tokenCalls[1] === true, 'only one forced refresh allowed');
  }

  // 5) Missing token fails before any HTTP request.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const user = fakeUser([''], tokenCalls);
    let requestCount = 0;
    await expectBootstrapError(
      () => bootstrapIdentityWithClaimRefresh(user, {
        fetcher: async () => {
          requestCount += 1;
          return response(200, successPayload());
        },
      }),
      401,
      'FIREBASE_ID_TOKEN_MISSING',
    );
    assert(requestCount === 0, 'no API request without an ID token');
  }

  // 6) fetchAuthenticatedIdentityMe calls GET /api/v1/identity/me with Bearer token and optional tenant headers.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const requests: Request[] = [];
    const user = fakeUser(['me-bearer-token'], tokenCalls);

    const meResult = await fetchAuthenticatedIdentityMe(user, {
      tenantSlug: 'arasb-diesel',
      fetcher: async (input, init) => {
        requests.push(new Request(new URL(String(input), 'https://radmux.test'), init));
        return response(200, meSuccessPayload());
      },
    });

    assert(meResult.ok === true, 'GET /api/v1/identity/me succeeded');
    assert(meResult.user.firebaseUid === 'firebase_opaque_uid_99', 'opaque firebaseUid preserved');
    assert(meResult.activeTenant?.tenant_slug === 'arasb-diesel', 'activeTenant resolved');
    assert(requests.length === 1, 'exactly one GET request');
    assert(requests[0].method === 'GET', 'uses GET method');
    assert(requests[0].url.endsWith('/api/v1/identity/me'), 'targets /api/v1/identity/me');
    assert(requests[0].headers.get('authorization') === 'Bearer me-bearer-token', 'sends Bearer token');
    assert(requests[0].headers.get('x-tenant-slug') === 'arasb-diesel', 'forwards x-tenant-slug');
  }

  // 7) completeIdentitySessionHandshake executes full 5-step sequence with 409 refresh + single retry + GET /me.
  {
    const tokenCalls: Array<boolean | undefined> = [];
    const callLog: Array<{ method: string; path: string; auth: string; appCheck: string }> = [];
    const user = fakeUser(
      ['initial-token-no-claim', 'refreshed-token-with-claim', 'refreshed-token-with-claim'],
      tokenCalls,
    );
    let propagatedIdToken: string | null = null;

    const handshake = await completeIdentitySessionHandshake(user, {
      tenantSlug: 'arasb-diesel',
      appCheckTokenProvider: async () => 'app-check-test-token',
      onFirebaseIdToken: (token) => {
        propagatedIdToken = token;
      },
      fetcher: async (input, init) => {
        const req = new Request(new URL(String(input), 'https://radmux.test'), init);
        const urlObj = new URL(req.url);
        callLog.push({
          method: req.method,
          path: urlObj.pathname,
          auth: req.headers.get('authorization') ?? '',
          appCheck: req.headers.get('x-firebase-appcheck') ?? '',
        });

        if (urlObj.pathname === '/api/v1/identity/bootstrap' && callLog.length === 1) {
          return response(409, refreshRequiredPayload());
        }
        if (urlObj.pathname === '/api/v1/identity/bootstrap' && callLog.length === 2) {
          return response(200, successPayload());
        }
        if (urlObj.pathname === '/api/v1/identity/me' && callLog.length === 3) {
          return response(200, meSuccessPayload());
        }
        return response(500, { ok: false });
      },
    });

    assert(
      callLog.filter((entry) => entry.path === '/api/v1/identity/bootstrap')
        .every((entry) => entry.appCheck === 'app-check-test-token'),
      'App Check token is sent on initial bootstrap and the one bounded retry',
    );
    assert(handshake.claimRefreshPerformed === true, 'records that 409 claim refresh occurred');
    assert(handshake.bootstrap.ok === true, 'bootstrap payload returned');
    assert(handshake.me.user.email === 'operator@arasb.ir', 'me profile returned');
    assert(
      propagatedIdToken === 'refreshed-token-with-claim',
      'only the refreshed token that completed the successful bootstrap and /me handshake is handed to the workspace',
    );
    assert(handshake.steps.length === 5, 'all 5 handshake steps recorded');
    assert(handshake.steps.every((s) => s.status === 'PASS'), 'all 5 steps passed on first-login 409 path');
    assert(
      tokenCalls.length === 3 &&
        tokenCalls[0] === undefined &&
        tokenCalls[1] === true &&
        tokenCalls[2] === undefined,
      'token call sequence matches initial -> forceRefresh(true) -> me',
    );
  }

  // 8) Delayed handshakes are invalidated across logout, account, and tenant changes.
  {
    const guard = new IdentityHandshakeEpoch();
    const accountA = guard.begin('firebase-user-a', 'arasb-diesel');
    assert(guard.isCurrent(accountA, 'firebase-user-a', 'arasb-diesel'), 'new attempt is current');

    guard.invalidate();
    assert(!guard.isCurrent(accountA, null, 'arasb-diesel'), 'logout invalidates in-flight work');

    const accountB = guard.begin('firebase-user-b', 'arasb-diesel');
    assert(!guard.isCurrent(accountA, 'firebase-user-b', 'arasb-diesel'), 'previous account cannot commit into next account');
    assert(guard.isCurrent(accountB, 'firebase-user-b', 'arasb-diesel'), 'new account attempt is current');
    assert(!guard.isCurrent(accountB, 'firebase-user-b', 'another-tenant'), 'previous tenant scope is rejected');

    const newerAttempt = guard.begin('firebase-user-b', 'another-tenant');
    assert(!guard.isCurrent(accountB, 'firebase-user-b', 'another-tenant'), 'new attempt supersedes pending work');
    assert(guard.isCurrent(newerAttempt, 'firebase-user-b', 'another-tenant'), 'new tenant attempt is current');
  }

  console.log('PASS: client Firebase → identity bootstrap & /me handshake (success, exact 409 refresh, bounded retry, /me resolution, fail-closed handling, and stale-attempt fencing).');
}

void run();
