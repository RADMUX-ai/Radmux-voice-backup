import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { evaluateV1ApiRequest } from '../v1/api-router';
import v1RouterHandler from '../../api/v1/router';
import { InMemoryV1DomainRepository } from '../v1/domain-repository';
import {
  associateV1CustomerPortalAccount,
  classifyCustomerAuthFailure,
  classifyPublicTenantBrandingFailure,
  CustomerPortalApiError,
  fetchPublicTenantBranding,
  fetchV1CustomerPortalOverview,
  isClientDevSandboxHeaderEnabled,
  PublicTenantBrandingError,
  readSafeJsonApiResponse,
  sanitizeAsciiHeaderValue,
  updateV1CustomerPortalProfile,
  validateStrictBearerToken,
  type V1CustomerPortalAccountDto,
  type V1CustomerPortalOverviewDto,
} from '../../src/lib/api/v1-client';
import {
  CustomerAuthFlightGuard,
  executeCustomerEmailPasswordFlow,
  executeVerifiedPortalSessionFlow,
  type FirebaseAuthUserLike,
} from '../../src/features/auth/customer-registration-flow';
import {
  classifyFirebaseAuthError,
  FIREBASE_FIRESTORE_DISABLED_BY_ADR_0002,
  registerWithEmailPassword,
} from '../../src/lib/firebase/client';

function makeMockOverview(overrides?: Partial<V1CustomerPortalAccountDto>): V1CustomerPortalOverviewDto {
  const account: V1CustomerPortalAccountDto = {
    id: 'portal-acc-test-1',
    tenantId: '00000000-0000-4000-8000-000000000001',
    customerId: 'cust-test-1',
    firebaseUid: 'fb-uid-test-1',
    fullName: 'سارا آزمون',
    email: 'sara.test@example.com',
    phone: '09120001122',
    companyName: 'شرکت آزمون دیزل',
    status: 'active',
    preferredLanguage: 'fa-IR',
    emailVerified: false,
    privacyConsent: false,
    recordingConsent: false,
    deletionRequestedAt: null,
    notificationPreferences: {
      emailAlerts: true,
      smsAlerts: false,
      inAppAlerts: true,
    },
    consentPreferences: {
      aiConversationStorage: false,
      voiceTranscriptStorage: false,
      marketingFollowup: false,
    },
    lastLoginAt: '2026-11-25T10:00:00.000Z',
    createdAt: '2026-11-25T10:00:00.000Z',
    updatedAt: '2026-11-25T10:00:00.000Z',
    ...overrides,
  };
  return {
    account,
    customer: {
      id: account.customerId,
      tenantId: account.tenantId,
      fullName: account.fullName,
      companyName: account.companyName,
      phone: account.phone,
      email: account.email,
      city: 'تهران',
      segment: 'fleet_corporate',
      leadStage: 'new_lead',
      interestedProduct: 'کشنده FAW',
      estimatedFleetSize: 2,
      assignedOwnerName: 'کارشناس فروش',
      tags: [],
      notesSummary: '',
      memories: [],
      openTicketsCount: 0,
      totalConversationsCount: 0,
      lastContactAt: '2026-11-25T10:00:00.000Z',
      createdAt: '2026-11-25T10:00:00.000Z',
    },
    tenantDisplayNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
    supportPhone: '021-44556677',
    supportEmail: 'support@arasbdiesel.ir',
    workingHoursFa: 'شنبه تا چهارشنبه ۸ تا ۱۷',
    tenantBranding: {
      tenantId: account.tenantId,
      tenantSlug: 'arasb-diesel',
      displayNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
      supportPhone: '021-44556677',
      supportEmail: 'support@arasbdiesel.ir',
      workingHoursFa: 'شنبه تا چهارشنبه ۸ تا ۱۷',
    },
    stats: {
      activeConversationsCount: 0,
      openTicketsCount: 0,
      resolvedTicketsCount: 0,
      unreadNotificationsCount: 0,
    },
    recentConversations: [],
    recentTickets: [],
    unreadNotifications: [],
  };
}

function createWebKitSyntaxError(): Error {
  const err = new SyntaxError('The string did not match the expected pattern.');
  err.name = 'SyntaxError';
  return err;
}

function createWebKitDomException(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The string did not match the expected pattern.', 'SyntaxError');
  }
  const err = new Error('The string did not match the expected pattern.') as Error & { code?: number };
  err.name = 'SyntaxError';
  err.code = 12;
  return err;
}

test('1. Exact WebKit DOMException / SyntaxError ("The string did not match the expected pattern.") is safely classified and NEVER leaked to UI', async () => {
  const domErr = createWebKitDomException();
  const classifiedDom = classifyCustomerAuthFailure({
    error: domErr,
    stage: 'CUSTOMER_PORTAL_ASSOCIATE',
    operation: 'POST /api/v1/portal/auth/associate',
    correlationId: 'rmx-wk-01',
  });
  assert.equal(classifiedDom.category, 'webkit_dom_syntax_error');
  assert.equal(classifiedDom.safeErrorCode, 'WEBKIT_DOM_SYNTAX_ERROR');
  assert.equal(classifiedDom.userMessageFa.includes('The string did not match the expected pattern'), false);
  assert.ok(classifiedDom.userMessageFa.includes('rmx-wk-01'));

  // Replicate WebKit fetch() throwing DOMException SyntaxError
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw createWebKitDomException();
    };
    await assert.rejects(
      () =>
        associateV1CustomerPortalAccount(
          { fullName: 'مشتری تست' },
          { idToken: 'valid-ascii-token', tenantSlug: 'arasb-diesel', correlationId: 'rmx-wk-02' },
        ),
      (err: unknown) =>
        err instanceof CustomerPortalApiError &&
        err.category === 'webkit_dom_syntax_error' &&
        err.safeErrorCode === 'WEBKIT_FETCH_SYNTAX_ERROR' &&
        !err.userMessageFa.includes('The string did not match the expected pattern'),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Replicate response.text() throwing WebKit SyntaxError
  const fakeBadResponse = {
    status: 200,
    ok: true,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => {
      throw createWebKitSyntaxError();
    },
  } as unknown as Response;

  await assert.rejects(
    () =>
      readSafeJsonApiResponse(fakeBadResponse, {
        correlationId: 'rmx-wk-03',
        stage: 'CUSTOMER_PORTAL_ASSOCIATE',
        operation: 'POST /api/v1/portal/auth/associate',
      }),
    (err: unknown) =>
      err instanceof CustomerPortalApiError &&
      err.category === 'webkit_dom_syntax_error' &&
      !err.userMessageFa.includes('The string did not match the expected pattern'),
  );
});

test('2. Unknown browser errors are safely classified and diagnostic stage records contain ZERO PII or secrets', async () => {
  const sensitiveEmail = 'private.customer@secret-fleet.ir';
  const sensitivePassword = 'SuperSecretPassword!99';
  const sensitiveUid = 'firebase-uid-secret-987654';
  const sensitiveToken = 'eyJhbGciOiJSUzI1NiJ9.SECRET_PAYLOAD.SIGNATURE';

  const result = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: sensitiveEmail,
    password: sensitivePassword,
    fullName: 'علی رضایی',
    phone: '09123456789',
    companyName: 'حمل‌ونقل محرمانه',
    correlationId: 'rmx-pii-check',
    deps: {
      registerWithEmailPasswordFn: async () => ({
        status: 'AUTHENTICATED',
        method: 'email-password',
        user: {
          email: sensitiveEmail,
          displayName: 'علی رضایی',
          getIdToken: async () => sensitiveToken,
        } as unknown as NonNullable<Awaited<ReturnType<typeof registerWithEmailPassword>>['user']>,
        code: 'OK',
        messageFa: 'ok',
        technicalDetail: sensitiveUid,
      }),
      associateAccountFn: async () => {
        throw new Error(`Weird internal error with ${sensitiveEmail} ${sensitiveToken} ${sensitiveUid}`);
      },
    },
  });

  assert.equal(result.ok, false);
  const serialized = JSON.stringify({ error: result.error, trace: result.trace });
  assert.equal(serialized.includes(sensitiveEmail), false);
  assert.equal(serialized.includes(sensitivePassword), false);
  assert.equal(serialized.includes(sensitiveUid), false);
  assert.equal(serialized.includes(sensitiveToken), false);
  assert.equal(serialized.includes('Weird internal error'), false);
  assert.equal(result.error.category, 'portal_association_failure');
});

test('3. CustomerLoginPage.tsx NEVER propagates raw err.message to customer UI', () => {
  const loginPageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/features/auth/CustomerLoginPage.tsx'),
    'utf-8',
  );
  assert.equal(
    /err\s+instanceof\s+Error\s*\?\s*err\.message/.test(loginPageSource),
    false,
    'CustomerLoginPage.tsx must never pass raw err.message into UI state.',
  );
  assert.equal(
    loginPageSource.includes('setErrorMsg('),
    false,
    'CustomerLoginPage.tsx must use typed setClassifiedError / setValidationErrorMsg only.',
  );
  assert.equal(
    /\.json\(\)/.test(loginPageSource),
    false,
    'CustomerLoginPage.tsx must never invoke raw response.json().',
  );
});

test('4. Customer association with HTTP 503 JSON (V1_STORAGE_UNAVAILABLE) classifies as backend_unconfigured_503 and NEVER as invalid JSON', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          ok: false,
          code: 'V1_STORAGE_UNAVAILABLE',
          error: {
            code: 'V1_STORAGE_UNAVAILABLE',
            message: 'پایگاه داده عملیاتی در این محیط پیکربندی نشده است.',
          },
        }),
        {
          status: 503,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-radmux-api-origin': 'radmux-v1-router',
            'x-radmux-request-id': 'rmx-srv-503',
          },
        },
      );

    await assert.rejects(
      () =>
        associateV1CustomerPortalAccount(
          { fullName: 'مشتری جدید' },
          { idToken: 'token-503', tenantSlug: 'arasb-diesel' },
        ),
      (err: unknown) =>
        err instanceof CustomerPortalApiError &&
        err.category === 'backend_unconfigured_503' &&
        err.httpStatus === 503 &&
        err.safeErrorCode === 'V1_STORAGE_UNAVAILABLE' &&
        err.bodyClassification === 'valid_json' &&
        err.apiOrigin === 'radmux-v1-router' &&
        err.correlationId === 'rmx-srv-503',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('5. Customer association with HTTP 404 JSON classifies as endpoint_not_found_404', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          ok: false,
          code: 'TENANT_NOT_FOUND',
          error: { code: 'TENANT_NOT_FOUND', message: 'سازمان درخواستی یافت نشد.' },
        }),
        {
          status: 404,
          headers: {
            'content-type': 'application/json',
            'x-radmux-api-origin': 'radmux-v1-router',
          },
        },
      );

    await assert.rejects(
      () =>
        associateV1CustomerPortalAccount(
          { fullName: 'مشتری جدید' },
          { idToken: 'token-404', tenantSlug: 'missing-tenant' },
        ),
      (err: unknown) =>
        err instanceof CustomerPortalApiError &&
        err.category === 'endpoint_not_found_404' &&
        err.httpStatus === 404 &&
        err.safeErrorCode === 'TENANT_NOT_FOUND',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('6. Customer association with HTML proxy response (200/302/403 text/html) classifies as html_proxy_response and NEVER throws raw SyntaxError', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const status of [200, 403, 502]) {
      globalThis.fetch = async () =>
        new Response('<!DOCTYPE html><html><head><title>Sign in</title></head><body>Redirecting...</body></html>', {
          status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });

      await assert.rejects(
        () =>
          associateV1CustomerPortalAccount(
            { fullName: 'مشتری تست' },
            { idToken: 'token-html', tenantSlug: 'arasb-diesel', correlationId: `rmx-html-${status}` },
          ),
        (err: unknown) =>
          err instanceof CustomerPortalApiError &&
          err.category === 'html_proxy_response' &&
          err.bodyClassification === 'html_document' &&
          err.apiOrigin === 'upstream_proxy_or_unknown' &&
          !err.userMessageFa.includes('The string did not match the expected pattern') &&
          !err.userMessageFa.includes('<html'),
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('7. Malformed JSON and empty response bodies classify as invalid_json_response without raw parser errors', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response('{"ok": true, "overview": ', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    await assert.rejects(
      () =>
        fetchV1CustomerPortalOverview({
          idToken: 'token-malformed',
          tenantSlug: 'arasb-diesel',
          correlationId: 'rmx-malformed',
        }),
      (err: unknown) =>
        err instanceof CustomerPortalApiError &&
        err.category === 'invalid_json_response' &&
        err.bodyClassification === 'malformed_json' &&
        !err.userMessageFa.includes('Unexpected') &&
        !err.userMessageFa.includes('The string did not match'),
    );

    globalThis.fetch = async () =>
      new Response('', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    await assert.rejects(
      () =>
        updateV1CustomerPortalProfile(
          { privacyConsent: true },
          { idToken: 'token-empty', tenantSlug: 'arasb-diesel', correlationId: 'rmx-empty' },
        ),
      (err: unknown) =>
        err instanceof CustomerPortalApiError &&
        err.category === 'invalid_json_response' &&
        err.bodyClassification === 'empty_body' &&
        err.safeErrorCode === 'EMPTY_API_RESPONSE',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('8. Network disconnection (Chromium "Failed to fetch" & WebKit "Load failed") classifies as fetch_network_failure', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const msg of ['Failed to fetch', 'Load failed']) {
      globalThis.fetch = async () => {
        throw new TypeError(msg);
      };
      await assert.rejects(
        () =>
          associateV1CustomerPortalAccount(
            { fullName: 'مشتری آفلاین' },
            { idToken: 'token-net', tenantSlug: 'arasb-diesel' },
          ),
        (err: unknown) =>
          err instanceof CustomerPortalApiError &&
          err.category === 'fetch_network_failure' &&
          err.safeErrorCode === 'API_NETWORK_UNREACHABLE' &&
          !err.userMessageFa.includes(msg),
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('9. Firebase account creation failure (auth rejection, unauthorized domain, init failure, WebKit DOMException) returns typed Persian error', async () => {
  assert.equal(FIREBASE_FIRESTORE_DISABLED_BY_ADR_0002, true);

  const webKitFb = classifyFirebaseAuthError(createWebKitDomException(), 'email-password');
  assert.equal(webKitFb.status, 'ERROR');
  assert.equal(webKitFb.code, 'FIREBASE_WEBKIT_SYNTAX_ERROR');
  assert.equal(webKitFb.messageFa.includes('The string did not match'), false);

  const webKitFlowRes = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: 'user@example.com',
    password: 'Password123!',
    fullName: 'کاربر آزمایشی',
    deps: {
      registerWithEmailPasswordFn: async () => ({ ...webKitFb, user: null }),
    },
  });
  assert.equal(webKitFlowRes.ok, false);
  assert.equal(webKitFlowRes.error.category, 'webkit_dom_syntax_error');
  assert.equal(webKitFlowRes.error.safeErrorCode, 'FIREBASE_WEBKIT_SYNTAX_ERROR');

  const domainRes = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: 'user@example.com',
    password: 'Password123!',
    fullName: 'کاربر آزمایشی',
    deps: {
      registerWithEmailPasswordFn: async () => ({
        status: 'BLOCKED',
        method: 'email-password',
        user: null,
        code: 'auth/unauthorized-domain',
        messageFa: 'دامنه فعلی مجاز نیست.',
        technicalDetail: 'auth/unauthorized-domain',
      }),
    },
  });
  assert.equal(domainRes.ok, false);
  assert.equal(domainRes.firebaseUserAuthenticated, false);
  assert.equal(domainRes.error.category, 'firebase_unauthorized_domain');
  assert.equal(domainRes.trace.failingStage, 'FIREBASE_CREATE_ACCOUNT');

  const initRes = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: 'user@example.com',
    password: 'Password123!',
    fullName: 'کاربر آزمایشی',
    deps: {
      registerWithEmailPasswordFn: async () => ({
        status: 'ERROR',
        method: 'email-password',
        user: null,
        code: 'FIREBASE_INIT_ERROR',
        messageFa: 'راه‌اندازی Firebase ناموفق بود.',
        technicalDetail: 'FIREBASE_INIT_ERROR',
      }),
    },
  });
  assert.equal(initRes.ok, false);
  assert.equal(initRes.error.category, 'firebase_initialization_failure');
});

test('10. Firebase ID token refresh failure fails at FIREBASE_ID_TOKEN_REFRESH with token_refresh_failure and establishes NO session', async () => {
  const failingUser: FirebaseAuthUserLike = {
    email: 'token-fail@example.com',
    displayName: 'کاربر تست',
    getIdToken: async () => {
      throw new Error('TOKEN_EXCHANGE_TIMEOUT');
    },
  };

  let associateCalled = 0;
  const result = await executeVerifiedPortalSessionFlow({
    flow: 'register',
    tenantSlug: 'arasb-diesel',
    firebaseUser: failingUser,
    email: 'token-fail@example.com',
    fullName: 'کاربر تست',
    identityKey: 'firebase_email',
    deps: {
      associateAccountFn: async () => {
        associateCalled += 1;
        return makeMockOverview();
      },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(associateCalled, 0);
  assert.equal(result.error.category, 'token_refresh_failure');
  assert.equal(result.trace.failingStage, 'FIREBASE_ID_TOKEN_REFRESH');
  assert.equal(result.firebaseUserAuthenticated, true);
});

test('11. Successful Firebase registration followed by backend-unconfigured 503 records exact stages and establishes NO fake session', async () => {
  const result = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: 'new-customer@example.com',
    password: 'StrongPassword123!',
    fullName: 'حسین محمدی',
    correlationId: 'rmx-reg-503',
    deps: {
      registerWithEmailPasswordFn: async () => ({
        status: 'AUTHENTICATED',
        method: 'email-password',
        user: {
          email: 'new-customer@example.com',
          displayName: 'حسین محمدی',
          getIdToken: async () => 'valid-firebase-jwt-token',
        } as unknown as NonNullable<Awaited<ReturnType<typeof registerWithEmailPassword>>['user']>,
        code: 'OK',
        messageFa: 'ok',
        technicalDetail: 'OK',
      }),
      associateAccountFn: async () => {
        throw new CustomerPortalApiError({
          category: 'backend_unconfigured_503',
          stage: 'CUSTOMER_PORTAL_ASSOCIATE',
          operation: 'POST /api/v1/portal/auth/associate',
          safeErrorCode: 'V1_STORAGE_UNAVAILABLE',
          httpStatus: 503,
          contentType: 'application/json',
          bodyClassification: 'valid_json',
          apiOrigin: 'radmux-v1-router',
          correlationId: 'rmx-reg-503',
          userMessageFa: 'پایگاه داده عملیاتی در این محیط متصل نیست.',
        });
      },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.firebaseUserAuthenticated, true);
  assert.equal(result.error.category, 'backend_unconfigured_503');
  assert.equal(result.trace.failingStage, 'CUSTOMER_PORTAL_ASSOCIATE');
  assert.ok(result.trace.stages.some((s) => s.stage === 'FIREBASE_CREATE_ACCOUNT' && s.status === 'succeeded'));
  assert.ok(result.trace.stages.some((s) => s.stage === 'FIREBASE_ID_TOKEN_REFRESH' && s.status === 'succeeded'));
  assert.ok(result.trace.stages.some((s) => s.stage === 'CUSTOMER_PORTAL_ASSOCIATE' && s.status === 'failed'));
  assert.equal(
    result.trace.stages.some((s) => s.stage === 'CUSTOMER_SESSION_ESTABLISH'),
    false,
  );
});

test('12. Successful complete customer registration in controlled test environment completes all 6 stages and yields verified session', async () => {
  const mockOverview = makeMockOverview({
    fullName: 'مریم کریمی',
    email: 'maryam.karimi@example.com',
    companyName: 'ترابر کریمی',
  });
  let profilePatchReceived: Record<string, unknown> | null = null;

  const result = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: 'maryam.karimi@example.com',
    password: 'StrongPassword123!',
    fullName: 'مریم کریمی',
    phone: '09120001122',
    companyName: 'ترابر کریمی',
    consents: {
      privacyConsent: true,
      recordingConsent: false,
      aiConversationStorage: true,
    },
    correlationId: 'rmx-reg-ok',
    deps: {
      registerWithEmailPasswordFn: async () => ({
        status: 'AUTHENTICATED',
        method: 'email-password',
        user: {
          email: 'maryam.karimi@example.com',
          displayName: 'مریم کریمی',
          getIdToken: async () => 'valid-firebase-jwt-token',
        } as unknown as NonNullable<Awaited<ReturnType<typeof registerWithEmailPassword>>['user']>,
        code: 'OK',
        messageFa: 'ok',
        technicalDetail: 'OK',
      }),
      associateAccountFn: async () => mockOverview,
      updateProfileFn: async (patch) => {
        profilePatchReceived = patch as Record<string, unknown>;
        return {
          ...mockOverview.account,
          privacyConsent: true,
          recordingConsent: false,
        };
      },
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.trace.failingStage, null);
  assert.equal(result.session.customerId, 'cust-test-1');
  assert.equal(result.session.portalUid, 'fb-uid-test-1');
  assert.equal(result.session.tenantSlug, 'arasb-diesel');
  assert.equal(result.session.identityKey, 'firebase_email');
  assert.ok(profilePatchReceived);
  assert.equal((profilePatchReceived as { privacyConsent?: boolean }).privacyConsent, true);

  for (const requiredStage of [
    'CUSTOMER_AUTH_INITIALIZATION',
    'FIREBASE_CREATE_ACCOUNT',
    'FIREBASE_ID_TOKEN_REFRESH',
    'CUSTOMER_PORTAL_ASSOCIATE',
    'CUSTOMER_PROFILE_UPDATE',
    'CUSTOMER_SESSION_ESTABLISH',
  ] as const) {
    assert.ok(
      result.trace.stages.some((s) => s.stage === requiredStage && s.status === 'succeeded'),
      `Expected stage ${requiredStage} to succeed`,
    );
  }
});

test('13. Duplicate submission and duplicate redirect recovery are deduplicated by CustomerAuthFlightGuard', async () => {
  const guard = new CustomerAuthFlightGuard();
  let associateCalls = 0;

  const task = () =>
    executeVerifiedPortalSessionFlow({
      flow: 'register',
      tenantSlug: 'arasb-diesel',
      presetIdToken: 'jwt-dedup',
      email: 'dedup@example.com',
      fullName: 'کاربر تکراری',
      identityKey: 'firebase_email',
      deps: {
        associateAccountFn: async () => {
          associateCalls += 1;
          await new Promise((r) => setTimeout(r, 25));
          return makeMockOverview();
        },
      },
    });

  const [r1, r2] = await Promise.all([guard.runExclusive(task), guard.runExclusive(task)]);
  assert.equal(associateCalls, 1, 'Concurrent duplicate submit MUST invoke backend association only once');
  assert.strictEqual(r1, r2);

  assert.equal(guard.claimRedirectKeyOnce('redirect-key-1'), true);
  assert.equal(guard.claimRedirectKeyOnce('redirect-key-1'), false);
});

test('14. No fake successful session is established when profile consent update fails after association', async () => {
  const result = await executeVerifiedPortalSessionFlow({
    flow: 'register',
    tenantSlug: 'arasb-diesel',
    presetIdToken: 'jwt-profile-fail',
    email: 'profile-fail@example.com',
    fullName: 'مشتری تست',
    identityKey: 'firebase_email',
    applyConsents: true,
    consents: {
      privacyConsent: true,
      recordingConsent: false,
      aiConversationStorage: true,
    },
    deps: {
      associateAccountFn: async () => makeMockOverview(),
      updateProfileFn: async () => {
        throw new CustomerPortalApiError({
          category: 'profile_update_failure',
          stage: 'CUSTOMER_PROFILE_UPDATE',
          operation: 'PATCH /api/v1/portal/profile',
          safeErrorCode: 'HTTP_500',
          httpStatus: 500,
          bodyClassification: 'valid_json',
          apiOrigin: 'radmux-v1-router',
          correlationId: 'rmx-prof-500',
          userMessageFa: 'ذخیره تنظیمات پروفایل ناموفق بود.',
        });
      },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.trace.failingStage, 'CUSTOMER_PROFILE_UPDATE');
  assert.equal(
    result.trace.stages.some((s) => s.stage === 'CUSTOMER_SESSION_ESTABLISH'),
    false,
  );
});

test('15. Zero sandbox headers, minimal PII headers on Bearer requests, strict Bearer rejection (never silently rewritten), and ISO-8859-1 header hygiene', async () => {
  assert.equal(isClientDevSandboxHeaderEnabled({ DEV: true }), false);
  assert.equal(sanitizeAsciiHeaderValue('آراسب دیزل\r\nInjected: bad'), encodeURIComponent('آراسب دیزلInjected: bad'));
  assert.equal(sanitizeAsciiHeaderValue('tok\r\nمعیوب', { encodeNonAscii: false }), 'tok');

  // Strict Bearer token validation: valid token passes; CR/LF, whitespace, or non-ASCII tokens are REJECTED (never rewritten)
  assert.equal(validateStrictBearerToken('valid.jwt.token_123'), 'valid.jwt.token_123');
  assert.throws(
    () => validateStrictBearerToken('valid-jwt-token\r\n'),
    (err: unknown) =>
      err instanceof CustomerPortalApiError &&
      err.safeErrorCode === 'INVALID_AUTHORIZATION_TOKEN',
  );
  assert.throws(
    () => validateStrictBearerToken('jwt-با-کاراکتر-فارسی'),
    (err: unknown) =>
      err instanceof CustomerPortalApiError &&
      err.safeErrorCode === 'INVALID_AUTHORIZATION_TOKEN',
  );
  assert.throws(
    () => validateStrictBearerToken('token with space'),
    (err: unknown) =>
      err instanceof CustomerPortalApiError &&
      err.safeErrorCode === 'INVALID_AUTHORIZATION_TOKEN',
  );

  const capturedHeaders: Record<string, string>[] = [];
  const capturedBodies: string[] = [];
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_input, init) => {
      const h = new Headers(init?.headers);
      const record: Record<string, string> = {};
      h.forEach((val, key) => {
        record[key.toLowerCase()] = val;
      });
      capturedHeaders.push(record);
      capturedBodies.push(typeof init?.body === 'string' ? init.body : '');
      return new Response(JSON.stringify({ ok: true, overview: makeMockOverview() }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-radmux-api-origin': 'radmux-v1-router',
        },
      });
    };

    // Valid Bearer token with Persian profile data: profile travels in JSON body, ZERO PII custom headers emitted
    await associateV1CustomerPortalAccount(
      {
        fullName: 'مشتری فارسی',
        phone: '09120001122',
        companyName: 'شرکت حمل‌ونقل آراسب',
        claimToken: 'claim_valid_abc123',
      },
      {
        idToken: 'valid.jwt.token_abc123',
        tenantSlug: 'آراسب-دیزل\r\nX-Injected: bad',
        email: 'persian@example.com',
        fullName: 'مشتری فارسی',
        phone: '09120001122',
        companyName: 'شرکت حمل‌ونقل آراسب',
        claimToken: 'claim_valid_abc123',
        correlationId: 'rmx-header-safe',
      },
    );

    assert.equal(capturedHeaders.length, 1);
    const hdrs = capturedHeaders[0];
    assert.equal(hdrs['x-radmux-dev-sandbox'], undefined, 'Must NEVER send sandbox header by default');
    assert.equal(hdrs['x-radmux-portal-name'], undefined, 'Must NEVER duplicate fullName into headers');
    assert.equal(hdrs['x-radmux-portal-phone'], undefined, 'Must NEVER duplicate phone into headers');
    assert.equal(hdrs['x-radmux-portal-company'], undefined, 'Must NEVER duplicate companyName into headers');
    assert.equal(hdrs['x-radmux-portal-email'], undefined, 'Must NEVER duplicate email into Bearer request headers');
    assert.equal(hdrs['authorization'], 'Bearer valid.jwt.token_abc123');
    assert.equal(hdrs['x-radmux-portal-claim-token'], 'claim_valid_abc123');
    assert.equal(hdrs['accept'], 'application/json');
    assert.equal(hdrs['x-request-id'], 'rmx-header-safe');

    // Profile fields must remain intact in the JSON POST body
    const parsedBody = JSON.parse(capturedBodies[0]) as Record<string, unknown>;
    assert.equal(parsedBody.fullName, 'مشتری فارسی');
    assert.equal(parsedBody.phone, '09120001122');
    assert.equal(parsedBody.companyName, 'شرکت حمل‌ونقل آراسب');
    assert.equal(parsedBody.claimToken, 'claim_valid_abc123');

    // Verify EVERY outgoing header value is pure ASCII (<= 0x7e) and free of CR/LF
    for (const [k, v] of Object.entries(hdrs)) {
      assert.equal(/[\r\n]/.test(v), false, `Header ${k} contained CR/LF`);
      for (let i = 0; i < v.length; i += 1) {
        assert.ok(v.charCodeAt(i) <= 0x7e, `Header ${k} contained non-ASCII char code ${v.charCodeAt(i)}`);
      }
    }

    // Invalid CR/LF Bearer token must reject BEFORE fetch() is ever invoked
    await assert.rejects(
      () =>
        associateV1CustomerPortalAccount(
          { fullName: 'مشتری فارسی' },
          {
            idToken: 'valid-jwt-token\r\n',
            tenantSlug: 'arasb-diesel',
            correlationId: 'rmx-invalid-token',
          },
        ),
      (err: unknown) =>
        err instanceof CustomerPortalApiError &&
        err.safeErrorCode === 'INVALID_AUTHORIZATION_TOKEN',
    );
    assert.equal(capturedHeaders.length, 1, 'Rejected Authorization token must never reach fetch()');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('16. Issue A: V1 router emits X-Radmux-Api-Origin + X-Radmux-Request-Id, returns 503 JSON when unconfigured, 404 on unknown routes, and distinguishes HTML proxy vs 503 in Public Gateway', async () => {
  // Unconfigured Preview: canonical GET /api/v1/public/tenant?slug=arasb-diesel -> 503 JSON from radmux-v1-router
  const res503 = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/public/tenant?slug=arasb-diesel',
      headers: { 'x-request-id': 'rmx-issue-a-503' },
    },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(res503.statusCode, 503);
  assert.equal(res503.headers['X-Radmux-Api-Origin'], 'radmux-v1-router');
  assert.equal(res503.headers['X-Radmux-Request-Id'], 'rmx-issue-a-503');
  assert.match(res503.headers['Content-Type'] ?? '', /application\/json/i);
  assert.equal((res503.body as { code?: string }).code, 'V1_STORAGE_UNAVAILABLE');

  // Unconfigured Preview: unknown route -> 404 ENDPOINT_NOT_FOUND with origin header
  const res404 = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/public/tenants/branding?slug=arasb-diesel',
      headers: {},
    },
    { env: { NODE_ENV: 'development' } },
  );
  assert.equal(res404.statusCode, 404);
  assert.equal(res404.headers['X-Radmux-Api-Origin'], 'radmux-v1-router');
  assert.equal((res404.body as { code?: string }).code, 'ENDPOINT_NOT_FOUND');

  // Controlled repo: canonical route returns 200 JSON with origin header
  const repo = new InMemoryV1DomainRepository(true);
  const res200 = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=arasb-diesel', headers: {} },
    { repo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(res200.statusCode, 200);
  assert.equal(res200.headers['X-Radmux-Api-Origin'], 'radmux-v1-router');

  // Client fetchPublicTenantBranding distinguishes 503 JSON from HTML proxy
  await assert.rejects(
    () =>
      fetchPublicTenantBranding({
        slug: 'arasb-diesel',
        fetchImpl: async () =>
          new Response(JSON.stringify(res503.body), {
            status: res503.statusCode,
            headers: res503.headers,
          }),
      }),
    (err: unknown) =>
      err instanceof PublicTenantBrandingError &&
      err.kind === 'backend_unconfigured' &&
      err.isHtmlProxyResponse === false &&
      err.apiOrigin === 'radmux-v1-router' &&
      err.safeErrorCode === 'V1_STORAGE_UNAVAILABLE',
  );

  // Client fetchPublicTenantBranding classifies AI Studio Cloud Run HTML redirect/proxy separately
  await assert.rejects(
    () =>
      fetchPublicTenantBranding({
        slug: 'arasb-diesel',
        fetchImpl: async () =>
          new Response('<!doctype html><html><body>Redirecting to login...</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      }),
    (err: unknown) =>
      err instanceof PublicTenantBrandingError &&
      err.kind === 'invalid_response' &&
      err.isHtmlProxyResponse === true &&
      err.bodyClassification === 'html_document' &&
      err.apiOrigin === 'upstream_proxy_or_unknown' &&
      err.safeErrorCode === 'UPSTREAM_HTML_PROXY_RESPONSE',
  );

  // Direct classifier distinction check
  const directHtml = classifyPublicTenantBrandingFailure({
    httpStatus: 302,
    contentType: 'text/html',
    bodyClassification: 'html_document',
  });
  assert.equal(directHtml.isHtmlProxyResponse, true);
  assert.equal(directHtml.safeErrorCode, 'UPSTREAM_HTML_PROXY_RESPONSE');
});

test('17. Global Request-ID & Origin header propagation on BOTH success and failure across all portal/public/unknown routes + HTTP middleware adapter safety', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sandboxEnv = { NODE_ENV: 'test', RADMUX_ENABLE_V1_SANDBOX: 'true' };
  const unconfiguredEnv = { NODE_ENV: 'development' };
  const sandboxPortalHeaders = {
    'x-radmux-dev-sandbox': 'true',
    'x-radmux-portal-uid': 'portal-reqid-user-1',
    'x-radmux-portal-email': 'reqid-user@example.com',
    'x-radmux-tenant-slug': 'arasb-diesel',
  };

  const assertCanonicalHeaders = (
    res: { statusCode: number; headers: Record<string, string> },
    expectedReqId: string | null,
    label: string,
  ) => {
    assert.equal(res.headers['X-Radmux-Api-Origin'], 'radmux-v1-router', `${label}: missing X-Radmux-Api-Origin`);
    assert.equal(res.headers['Cache-Control'], 'no-store, max-age=0', `${label}: missing Cache-Control`);
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff', `${label}: missing X-Content-Type-Options`);
    if (expectedReqId) {
      assert.equal(res.headers['X-Radmux-Request-Id'], expectedReqId, `${label}: did not echo X-Radmux-Request-Id`);
    } else {
      assert.ok(
        typeof res.headers['X-Radmux-Request-Id'] === 'string' && res.headers['X-Radmux-Request-Id'].length >= 6,
        `${label}: did not generate X-Radmux-Request-Id`,
      );
    }
  };

  // 1) GET /api/v1/public/tenant (success 200 + unconfigured 503)
  const pubOk = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=arasb-diesel', headers: { 'x-request-id': 'req-pub-200' } },
    { repo, env: sandboxEnv },
  );
  assert.equal(pubOk.statusCode, 200);
  assertCanonicalHeaders(pubOk, 'req-pub-200', 'GET /api/v1/public/tenant 200');

  const pub503 = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=arasb-diesel', headers: { 'x-request-id': 'req-pub-503' } },
    { env: unconfiguredEnv },
  );
  assert.equal(pub503.statusCode, 503);
  assertCanonicalHeaders(pub503, 'req-pub-503', 'GET /api/v1/public/tenant 503');

  // 2) POST /api/v1/portal/auth/associate (success 200 + unauth 401 + unconfigured 503)
  const assocOk = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: { ...sandboxPortalHeaders, 'x-request-id': 'req-assoc-200' },
      body: { fullName: 'کاربر آزمایشی هدر', phone: '09121234567', companyName: 'شرکت آراسب' },
    },
    { repo, env: sandboxEnv },
  );
  assert.equal(assocOk.statusCode, 200);
  assertCanonicalHeaders(assocOk, 'req-assoc-200', 'POST /api/v1/portal/auth/associate 200');

  const assoc401 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: { 'x-request-id': 'req-assoc-401' },
      body: { fullName: 'کاربر بدون توکن' },
    },
    { repo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(assoc401.statusCode, 401);
  assertCanonicalHeaders(assoc401, 'req-assoc-401', 'POST /api/v1/portal/auth/associate 401');

  const assoc503 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: { 'x-request-id': 'req-assoc-503' },
      body: {},
    },
    { env: unconfiguredEnv },
  );
  assert.equal(assoc503.statusCode, 503);
  assertCanonicalHeaders(assoc503, 'req-assoc-503', 'POST /api/v1/portal/auth/associate 503');

  // 3) GET /api/v1/portal/me (success 200 + unauth 401)
  const meOk = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/me', headers: { ...sandboxPortalHeaders, 'x-request-id': 'req-me-200' } },
    { repo, env: sandboxEnv },
  );
  assert.equal(meOk.statusCode, 200);
  assertCanonicalHeaders(meOk, 'req-me-200', 'GET /api/v1/portal/me 200');

  const me401 = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/me', headers: {} },
    { repo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(me401.statusCode, 401);
  assertCanonicalHeaders(me401, null, 'GET /api/v1/portal/me 401 generated req id');

  // 4) PATCH /api/v1/portal/profile (success 200 + unauth 401)
  const patchOk = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/portal/profile',
      headers: { ...sandboxPortalHeaders, 'x-request-id': 'req-patch-200' },
      body: { privacyConsent: true },
    },
    { repo, env: sandboxEnv },
  );
  assert.equal(patchOk.statusCode, 200);
  assertCanonicalHeaders(patchOk, 'req-patch-200', 'PATCH /api/v1/portal/profile 200');

  const patch401 = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/portal/profile',
      headers: { 'x-request-id': 'req-patch-401' },
      body: { privacyConsent: true },
    },
    { repo, env: { NODE_ENV: 'test' } },
  );
  assert.equal(patch401.statusCode, 401);
  assertCanonicalHeaders(patch401, 'req-patch-401', 'PATCH /api/v1/portal/profile 401');

  // 5) Unknown API route (404)
  const unknown404 = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/does-not-exist-route', headers: { 'x-request-id': 'req-404' } },
    { repo, env: sandboxEnv },
  );
  assert.equal(unknown404.statusCode, 404);
  assertCanonicalHeaders(unknown404, 'req-404', 'GET /api/v1/does-not-exist-route 404');

  // 6) Verify headers survive through HTTP adapter (api/v1/router.ts) AND stream-safety when headersSent=true
  const adapterHeaders: Record<string, string> = {};
  let adapterStatus = 0;
  let adapterBody = '';
  await v1RouterHandler(
    {
      method: 'GET',
      url: '/api/v1/public/tenant?slug=arasb-diesel',
      headers: { 'x-request-id': 'req-adapter-200' },
    },
    {
      setHeader(name: string, value: string) {
        adapterHeaders[name] = value;
      },
      status(code: number) {
        adapterStatus = code;
        return {
          json(payload: unknown) {
            adapterBody = JSON.stringify(payload);
          },
        };
      },
      json(payload: unknown) {
        adapterBody = JSON.stringify(payload);
      },
    },
    { repo, env: sandboxEnv },
  );
  assert.equal(adapterStatus, 200);
  assert.equal(adapterHeaders['X-Radmux-Api-Origin'], 'radmux-v1-router');
  assert.equal(adapterHeaders['X-Radmux-Request-Id'], 'req-adapter-200');
  assert.equal(adapterHeaders['Cache-Control'], 'no-store, max-age=0');
  assert.equal(adapterHeaders['X-Content-Type-Options'], 'nosniff');
  assert.ok(adapterBody.includes('arasb-diesel'));

  // Stream safety: if headersSent is already true (e.g., SSE), adapter must NOT call setHeader or write JSON
  let touchedAfterHeadersSent = false;
  const alreadySentRes = {
    headersSent: true,
    setHeader() {
      touchedAfterHeadersSent = true;
    },
    end() {
      touchedAfterHeadersSent = true;
    },
  };
  await v1RouterHandler(
    {
      method: 'GET',
      url: '/api/v1/public/tenant?slug=arasb-diesel',
      headers: { 'x-request-id': 'req-stream-guard' },
    },
    alreadySentRes as never,
    { repo, env: sandboxEnv },
  );
  assert.equal(touchedAfterHeadersSent, false, 'v1RouterHandler must never mutate an already-sent stream');
});

test('18. Firebase initialization failure is attributed strictly to CUSTOMER_AUTH_INITIALIZATION (never pre-marked succeeded)', async () => {
  let registerCalled = false;
  const initFailResult = await executeCustomerEmailPasswordFlow({
    mode: 'register',
    tenantSlug: 'arasb-diesel',
    email: 'init-fail@example.com',
    password: 'StrongPassword123!',
    fullName: 'مشتری خطای مقداردهی',
    consents: {
      privacyConsent: true,
      recordingConsent: false,
      aiConversationStorage: true,
    },
    deps: {
      initializeFirebaseAuthFn: async () => ({
        ok: false as const,
        code: 'FIREBASE_INIT_ERROR',
        messageFa: 'راه‌اندازی سرویس احراز هویت با خطا مواجه شد.',
      }),
      registerWithEmailPasswordFn: async () => {
        registerCalled = true;
        return {
          status: 'AUTHENTICATED',
          method: 'email-password',
          code: 'OK',
          messageFa: 'ok',
          technicalDetail: 'mocked',
          user: null,
        };
      },
    },
  });

  assert.equal(initFailResult.ok, false);
  assert.equal(registerCalled, false, 'registerFn must not run when Firebase init fails');
  assert.equal(initFailResult.trace.failingStage, 'CUSTOMER_AUTH_INITIALIZATION');
  assert.equal(initFailResult.error.stage, 'CUSTOMER_AUTH_INITIALIZATION');
  assert.equal(initFailResult.error.category, 'firebase_initialization_failure');
  const initStages = initFailResult.trace.stages.filter(
    (s) => s.stage === 'CUSTOMER_AUTH_INITIALIZATION',
  );
  assert.equal(
    initStages.some((s) => s.status === 'succeeded'),
    false,
    'CUSTOMER_AUTH_INITIALIZATION must NEVER be marked succeeded when initialization failed',
  );
  assert.equal(
    initStages.some((s) => s.status === 'failed'),
    true,
    'CUSTOMER_AUTH_INITIALIZATION must record failed status',
  );
});

