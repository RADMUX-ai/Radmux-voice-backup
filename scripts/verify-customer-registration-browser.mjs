#!/usr/bin/env node
/**
 * RADMUX AI — Dedicated Customer Registration Browser Acceptance Runner
 *
 * Supports `--browser=chromium` (default) and `--browser=webkit` (for GitHub Actions WebKit CI job).
 *
 * Explicitly separates:
 *   1. Real Unmocked Preview HTTP Connectivity Checks (against http://127.0.0.1:3000)
 *      - Verifies GET /api/v1/public/tenant?slug=arasb-diesel -> 503 V1_STORAGE_UNAVAILABLE
 *        with X-Radmux-Api-Origin=radmux-v1-router and echoed X-Radmux-Request-Id
 *      - Verifies POST /api/v1/portal/auth/associate -> 503 V1_STORAGE_UNAVAILABLE
 *        with X-Radmux-Api-Origin=radmux-v1-router and echoed X-Radmux-Request-Id
 *   2. Real `CustomerLoginPage` Registration Form Submit Acceptance (390x844 Mobile Viewport):
 *      - Initial unmocked Preview load at /portal/arasb-diesel/login
 *      - Scenario A: Firebase account creation rejection (EMAIL_EXISTS) -> visible Persian error, no session
 *      - Scenario B: Firebase ID token refresh failure (securetoken 400) -> visible Persian error, no session
 *      - Scenario C: Live unmocked 503 JSON from real Vite middleware (/api/v1/portal/auth/associate)
 *                    with zero PII custom headers and zero sandbox header -> visible Persian error, no session
 *      - Scenario D: Upstream HTML proxy response (200 text/html) -> classified html_proxy_response, no WebKit raw pattern leak, no session
 *      - Scenario E: Malformed JSON response (200 application/json `{bad`) -> classified invalid_json_response, no session
 *      - Scenario F: Controlled full registration success -> verifies minimal Bearer headers + Persian JSON body,
 *                    session established ONLY on full success, transitions to /portal/arasb-diesel/chat
 *   3. Zero unexpected console/page errors, zero horizontal overflow on 390x844, zero raw WebKit pattern text.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function parseBrowserArg(argv) {
  for (const arg of argv) {
    if (arg.startsWith('--browser=')) {
      const val = arg.slice('--browser='.length).trim().toLowerCase();
      if (val === 'chromium' || val === 'webkit') {
        return val;
      }
      throw new Error(`Unsupported --browser value "${val}". Allowed: chromium, webkit.`);
    }
  }
  return 'chromium';
}

const BROWSER = parseBrowserArg(process.argv.slice(2));
const BASE_URL = (process.env.RADMUX_UI_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const OUTPUT_DIR = path.resolve(
  process.cwd(),
  process.env.RADMUX_UI_ARTIFACT_DIR ?? `artifacts/customer-registration-${BROWSER}`,
);
const COMMIT_SHA =
  process.env.GITHUB_SHA?.trim() ||
  process.env.RADMUX_VERIFIED_COMMIT_SHA?.trim() ||
  'workspace-uncommitted';

const SESSION = `radmux_reg_${BROWSER}_${Date.now().toString(36)}`;
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function pw(args) {
  return execFileSync('playwright-cli', [`-s=${SESSION}`, ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

function extractJsonBlock(out) {
  const match = out.match(/### Result\s*([\s\S]*?)(?:### Ran Playwright code|$)/);
  if (!match) return null;
  try {
    return JSON.parse(match[1].trim());
  } catch {
    return null;
  }
}

async function runUnmockedPreviewHttpChecks() {
  const pubReqId = 'reg-acc-pub-503';
  const pubRes = await fetch(`${BASE_URL}/api/v1/public/tenant?slug=arasb-diesel`, {
    headers: { Accept: 'application/json', 'X-Request-Id': pubReqId },
  });
  const pubJson = await pubRes.json();
  if (
    pubRes.status !== 503 ||
    pubRes.headers.get('x-radmux-api-origin') !== 'radmux-v1-router' ||
    pubRes.headers.get('x-radmux-request-id') !== pubReqId ||
    pubJson?.code !== 'V1_STORAGE_UNAVAILABLE'
  ) {
    throw new Error(
      `Unmocked GET /api/v1/public/tenant check failed: status=${pubRes.status} origin=${pubRes.headers.get('x-radmux-api-origin')} reqId=${pubRes.headers.get('x-radmux-request-id')} code=${pubJson?.code}`,
    );
  }

  const assocReqId = 'reg-acc-assoc-503';
  const assocRes = await fetch(`${BASE_URL}/api/v1/portal/auth/associate`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Request-Id': assocReqId,
    },
    body: JSON.stringify({ fullName: 'کاربر تست' }),
  });
  const assocJson = await assocRes.json();
  if (
    assocRes.status !== 503 ||
    assocRes.headers.get('x-radmux-api-origin') !== 'radmux-v1-router' ||
    assocRes.headers.get('x-radmux-request-id') !== assocReqId ||
    assocJson?.code !== 'V1_STORAGE_UNAVAILABLE'
  ) {
    throw new Error(
      `Unmocked POST /api/v1/portal/auth/associate check failed: status=${assocRes.status} origin=${assocRes.headers.get('x-radmux-api-origin')} reqId=${assocRes.headers.get('x-radmux-request-id')} code=${assocJson?.code}`,
    );
  }

  return {
    publicTenant503: {
      status: pubRes.status,
      apiOrigin: pubRes.headers.get('x-radmux-api-origin'),
      requestIdEchoed: pubRes.headers.get('x-radmux-request-id') === pubReqId,
      code: pubJson.code,
    },
    portalAssociate503: {
      status: assocRes.status,
      apiOrigin: assocRes.headers.get('x-radmux-api-origin'),
      requestIdEchoed: assocRes.headers.get('x-radmux-request-id') === assocReqId,
      code: assocJson.code,
    },
  };
}

const unmockedHttp = await runUnmockedPreviewHttpChecks();
console.log(`[Registration Acceptance:${BROWSER}] Phase 1 unmocked HTTP 503 checks passed.`);

try {
  pw(['open', `--browser=${BROWSER}`, `${BASE_URL}/portal/arasb-diesel/login`]);
  pw(['resize', '390', '844']);

  const live503Shot = path.join(OUTPUT_DIR, `reg_${BROWSER}_mobile_live_503.png`);
  const htmlProxyShot = path.join(OUTPUT_DIR, `reg_${BROWSER}_mobile_html_proxy.png`);
  const successChatShot = path.join(OUTPUT_DIR, `reg_${BROWSER}_mobile_success_chat.png`);

  const acceptanceCode = `async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const pageErrors = [];
    const unexpectedConsoleErrors = [];
    const forbiddenHeadersSeen = [];
    const associateRequestsObserved = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Expected HTTP failure logs from intentionally provoked 400/503 scenarios
        if (
          !text.includes('503') &&
          !text.includes('400') &&
          !text.includes('Failed to load resource')
        ) {
          unexpectedConsoleErrors.push(text);
        }
      }
    });

    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('/api/v1/')) {
        const h = req.headers();
        for (const forbidden of [
          'x-radmux-dev-sandbox',
          'x-radmux-portal-name',
          'x-radmux-portal-phone',
          'x-radmux-portal-company',
          'x-radmux-portal-email',
        ]) {
          if (h[forbidden]) {
            forbiddenHeadersSeen.push({ url, header: forbidden });
          }
        }
        if (url.includes('/api/v1/portal/auth/associate')) {
          associateRequestsObserved.push({
            hasAuthorizationBearer: Boolean(h['authorization'] && h['authorization'].startsWith('Bearer ')),
            hasRequestId: Boolean(h['x-request-id']),
            hasForbiddenPiiHeaders: Boolean(
              h['x-radmux-portal-name'] ||
              h['x-radmux-portal-phone'] ||
              h['x-radmux-portal-company'] ||
              h['x-radmux-portal-email'] ||
              h['x-radmux-dev-sandbox']
            ),
            postBody: req.postData() || '',
          });
        }
      }
    });

    function b64url(obj) {
      const json = JSON.stringify(obj);
      const bytes = new TextEncoder().encode(json);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    }

    function makeSyntheticCustomerJwt(uid, email) {
      const now = Math.floor(Date.now() / 1000);
      const header = b64url({ alg: 'RS256', typ: 'JWT', kid: 'synthetic-qa-key' });
      const payload = b64url({
        iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
        aud: 'gen-lang-client-0822250250',
        auth_time: now,
        user_id: uid,
        sub: uid,
        iat: now,
        exp: now + 3600,
        email,
        email_verified: false,
        firebase: { identities: { email: [email] }, sign_in_provider: 'password' },
      });
      return header + '.' + payload + '.synthetic_customer_test_sig';
    }

    // ------------------------------------------------------------------
    // CHECK 1: Initial unmocked Preview load at /portal/arasb-diesel/login
    // ------------------------------------------------------------------
    await page.goto(${JSON.stringify(`${BASE_URL}/portal/arasb-diesel/login`)}, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="customer-login-page"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="customer-login-branding-status"]', { timeout: 10000 });

    const initialLoad = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      const statusEl = document.querySelector('[data-testid="customer-login-branding-status"]');
      return {
        brandingKind: statusEl?.getAttribute('data-status-kind') ?? null,
        brandingErrorCode: statusEl?.getAttribute('data-error-code') ?? null,
        sandboxBtnCount: document.querySelectorAll('[data-testid="customer-dev-sandbox-btn"]').length,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
        hasRawWebKitPatternError: bodyText.includes('The string did not match the expected pattern'),
        hasSession: window.sessionStorage.getItem('radmux.v1.customer_session') !== null,
      };
    });

    // Switch to Register tab and prepare reusable form filler
    await page.locator('[data-testid="customer-mode-register-btn"]').click();
    await page.waitForSelector('[data-testid="customer-register-name"]', { timeout: 5000 });

    async function fillAndSubmitRegistration(emailAddr) {
      await page.evaluate(() => {
        window.sessionStorage.removeItem('radmux.v1.customer_session');
      });
      await page.locator('[data-testid="customer-register-name"]').fill('مشتری تست وب‌کیت');
      await page.locator('[data-testid="customer-register-phone"]').fill('09120001122');
      await page.locator('[data-testid="customer-register-company"]').fill('شرکت حمل‌ونقل آراسب');
      await page.locator('[data-testid="customer-login-email"]').fill(emailAddr);
      await page.locator('[data-testid="customer-login-password"]').fill('StrongPass123!');
      async function acceptConsentCheckbox(testId) {
        const checkbox = page.locator('[data-testid="' + testId + '"]');
        if (await checkbox.isChecked()) return;

        // Safari/WebKit can reject a direct pointer hit on a small native checkbox
        // while the form card is being scrolled. Clicking the associated label
        // is the equivalent, accessible interaction available to real users.
        await checkbox.scrollIntoViewIfNeeded();
        await checkbox.locator('xpath=..').click();

        if (!(await checkbox.isChecked())) {
          throw new Error('Consent checkbox did not become checked: ' + testId);
        }
      }

      await acceptConsentCheckbox('consent-privacy-checkbox');
      await acceptConsentCheckbox('consent-ai-storage-checkbox');
      await page.locator('[data-testid="customer-login-submit-btn"]').click();
    }

    async function inspectVisibleErrorBanner() {
      await page.waitForSelector('[data-testid="customer-auth-error-banner"]', { timeout: 10000 });
      // Allow smooth scrollIntoView to settle on mobile 390x844
      await page.waitForTimeout(450);
      return page.evaluate(() => {
        const el = document.querySelector('[data-testid="customer-auth-error-banner"]');
        const rect = el ? el.getBoundingClientRect() : null;
        const bodyText = document.body.innerText || '';
        const text = el?.textContent?.trim() ?? '';
        const hasPersianText = /[\\u0600-\\u06FF]/.test(text);
        return {
          present: Boolean(el),
          visibleInViewport: Boolean(
            rect &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top >= -4 &&
            rect.bottom <= window.innerHeight + 4
          ),
          category: el?.getAttribute('data-error-category') ?? null,
          stage: el?.getAttribute('data-error-stage') ?? null,
          code: el?.getAttribute('data-error-code') ?? null,
          httpStatus: el?.getAttribute('data-http-status') ?? null,
          correlationId: el?.getAttribute('data-correlation-id') ?? null,
          hasPersianText,
          hasRawWebKitPatternError: bodyText.includes('The string did not match the expected pattern'),
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
          hasSession: window.sessionStorage.getItem('radmux.v1.customer_session') !== null,
        };
      });
    }

    // Controlled Firebase + API scenario switch
    let activeScenario = 'firebase_rejection';
    let scenarioSeq = 0;

    await page.route('**/identitytoolkit.googleapis.com/**', async (route) => {
      const url = route.request().url();
      scenarioSeq += 1;
      const uid = 'synthetic-qa-uid-' + scenarioSeq;
      const bodyObj = JSON.parse(route.request().postData() || '{}');
      const email = bodyObj.email || 'qa-customer@example.com';
      const jwt = makeSyntheticCustomerJwt(uid, email);

      if (url.includes('accounts:signUp')) {
        if (activeScenario === 'firebase_rejection') {
          return route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { code: 400, message: 'EMAIL_EXISTS', errors: [{ message: 'EMAIL_EXISTS' }] },
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            kind: 'identitytoolkit#SignupNewUserResponse',
            idToken: jwt,
            email,
            refreshToken: 'synthetic-refresh-token-' + scenarioSeq,
            expiresIn: '3600',
            localId: uid,
          }),
        });
      }

      if (url.includes('accounts:lookup')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            kind: 'identitytoolkit#GetAccountInfoResponse',
            users: [{
              localId: uid,
              email,
              displayName: 'مشتری تست وب‌کیت',
              emailVerified: false,
              providerUserInfo: [{ providerId: 'password', email, rawId: email }],
            }],
          }),
        });
      }

      if (url.includes('accounts:update')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            localId: uid,
            email,
            displayName: bodyObj.displayName || 'مشتری تست وب‌کیت',
            idToken: jwt,
            refreshToken: 'synthetic-refresh-token-' + scenarioSeq,
            expiresIn: '3600',
          }),
        });
      }

      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.route('**/securetoken.googleapis.com/**', async (route) => {
      if (activeScenario === 'token_refresh_failure') {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 400, message: 'TOKEN_EXPIRED', status: 'INVALID_ARGUMENT' },
          }),
        });
      }
      const uid = 'synthetic-qa-uid-refreshed';
      const jwt = makeSyntheticCustomerJwt(uid, 'qa-customer@example.com');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: jwt,
          expires_in: '3600',
          token_type: 'Bearer',
          refresh_token: 'synthetic-refresh-token-next',
          id_token: jwt,
          user_id: uid,
          project_id: 'gen-lang-client-0822250250',
        }),
      });
    });

    // API route interceptor: passes through to REAL Vite middleware during live_503_associate!
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;

      if (activeScenario === 'live_503_associate') {
        return route.continue();
      }

      if (p === '/api/v1/portal/auth/associate') {
        if (activeScenario === 'html_proxy_response') {
          return route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><html><head><title>Preview Auth</title></head><body>Redirecting...</body></html>',
          });
        }
        if (activeScenario === 'malformed_json_response') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            headers: { 'X-Radmux-Api-Origin': 'radmux-v1-router' },
            body: '{"ok": true, "overview": ',
          });
        }
      }

      if (activeScenario === 'controlled_success') {
        const mockOverview = {
          account: {
            id: 'portal-acc-reg-1',
            tenantId: '00000000-0000-4000-8000-000000000001',
            customerId: 'cust-reg-1',
            firebaseUid: 'synthetic-qa-uid-refreshed',
            fullName: 'مشتری تست وب‌کیت',
            email: 'qa-success@example.com',
            phone: '09120001122',
            companyName: 'شرکت حمل‌ونقل آراسب',
            status: 'active',
            preferredLanguage: 'fa-IR',
            emailVerified: false,
            privacyConsent: true,
            recordingConsent: false,
            deletionRequestedAt: null,
            notificationPreferences: { emailAlerts: true, smsAlerts: false, inAppAlerts: true },
            consentPreferences: { aiConversationStorage: true, voiceTranscriptStorage: false, marketingFollowup: false },
            lastLoginAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
          customer: {
            id: 'cust-reg-1',
            tenantId: '00000000-0000-4000-8000-000000000001',
            fullName: 'مشتری تست وب‌کیت',
            companyName: 'شرکت حمل‌ونقل آراسب',
            phone: '09120001122',
            email: 'qa-success@example.com',
            city: 'تهران',
            segment: 'fleet_corporate',
            leadStage: 'new_lead',
            interestedProduct: 'کشنده FAW J6P',
            estimatedFleetSize: 1,
          },
          tenantDisplayNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
          supportPhone: '021-44556677',
          supportEmail: 'support@arasbdiesel.ir',
          workingHoursFa: 'شنبه تا چهارشنبه ۸ تا ۱۷',
          tenantBranding: {
            tenantId: '00000000-0000-4000-8000-000000000001',
            tenantSlug: 'arasb-diesel',
            displayNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
            supportPhone: '021-44556677',
            supportEmail: 'support@arasbdiesel.ir',
            workingHoursFa: 'شنبه تا چهارشنبه ۸ تا ۱۷',
          },
          stats: { activeConversationsCount: 0, openTicketsCount: 0, resolvedTicketsCount: 0, unreadNotificationsCount: 0 },
          recentConversations: [],
          recentTickets: [],
          unreadNotifications: [],
        };

        const okJson = (payload) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            headers: {
              'X-Radmux-Api-Origin': 'radmux-v1-router',
              'X-Radmux-Request-Id': route.request().headers()['x-request-id'] || 'rmx-reg-ok',
            },
            body: JSON.stringify({ ok: true, ...payload }),
          });

        if (p === '/api/v1/events/stream') {
          return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': keepalive\\n\\n' });
        }
        if (p === '/api/v1/public/tenant') {
          return okJson({ tenant: { ...mockOverview.tenantBranding, customerPortalRegistrationEnabled: true } });
        }
        if (p === '/api/v1/portal/auth/associate' || p === '/api/v1/portal/profile' || p === '/api/v1/portal/me' || p === '/api/v1/portal/overview') {
          return okJson({ overview: mockOverview });
        }
        if (p === '/api/v1/portal/conversations') return okJson({ conversations: [] });
        if (p === '/api/v1/portal/tickets') return okJson({ tickets: [] });
        if (p === '/api/v1/portal/notifications') return okJson({ notifications: [] });
        if (p === '/api/v1/portal/voice/sessions') return okJson({ sessions: [] });
        return okJson({});
      }

      return route.continue();
    });

    // Scenario A: Firebase Rejection
    activeScenario = 'firebase_rejection';
    await fillAndSubmitRegistration('qa-exists@example.com');
    const scenarioA = await inspectVisibleErrorBanner();

    // Scenario B: Token Refresh Failure
    activeScenario = 'token_refresh_failure';
    await fillAndSubmitRegistration('qa-token-fail@example.com');
    const scenarioB = await inspectVisibleErrorBanner();

    // Scenario C: Live unmocked 503 JSON from real Vite middleware
    activeScenario = 'live_503_associate';
    await fillAndSubmitRegistration('qa-live-503@example.com');
    const scenarioC = await inspectVisibleErrorBanner();
    await page.screenshot({ path: ${JSON.stringify(live503Shot)}, fullPage: false });

    // Scenario D: Upstream HTML Proxy Response (200 text/html)
    activeScenario = 'html_proxy_response';
    await fillAndSubmitRegistration('qa-html-proxy@example.com');
    const scenarioD = await inspectVisibleErrorBanner();
    await page.screenshot({ path: ${JSON.stringify(htmlProxyShot)}, fullPage: false });

    // Scenario E: Malformed JSON Response
    activeScenario = 'malformed_json_response';
    await fillAndSubmitRegistration('qa-malformed@example.com');
    const scenarioE = await inspectVisibleErrorBanner();

    // Scenario F: Controlled Full Success -> /portal/arasb-diesel/chat
    activeScenario = 'controlled_success';
    await fillAndSubmitRegistration('qa-success@example.com');
    await page.waitForSelector('[data-testid="customer-portal-application"]', { timeout: 10000 });
    await page.waitForTimeout(600);
    const scenarioF = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      const rawSession = window.sessionStorage.getItem('radmux.v1.customer_session');
      return {
        pathname: window.location.pathname,
        portalRendered: Boolean(document.querySelector('[data-testid="customer-portal-application"]')),
        hasSession: rawSession !== null && rawSession.length > 10,
        hasRawWebKitPatternError: bodyText.includes('The string did not match the expected pattern'),
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    await page.screenshot({ path: ${JSON.stringify(successChatShot)}, fullPage: false });

    await page.unroute('**/api/v1/**');
    await page.unroute('**/identitytoolkit.googleapis.com/**');
    await page.unroute('**/securetoken.googleapis.com/**');

    return {
      initialLoad,
      scenarioA,
      scenarioB,
      scenarioC,
      scenarioD,
      scenarioE,
      scenarioF,
      forbiddenHeadersSeen,
      associateRequestsCount: associateRequestsObserved.length,
      lastAssociateBodyHasPersianProfile:
        associateRequestsObserved.length > 0 &&
        associateRequestsObserved[associateRequestsObserved.length - 1].postBody.includes('مشتری تست وب‌کیت') &&
        associateRequestsObserved[associateRequestsObserved.length - 1].postBody.includes('شرکت حمل‌ونقل آراسب'),
      allAssociateRequestsUsedBearer:
        associateRequestsObserved.length > 0 &&
        associateRequestsObserved.every((r) => r.hasAuthorizationBearer && r.hasRequestId && !r.hasForbiddenPiiHeaders),
      pageErrors,
      unexpectedConsoleErrors,
    };
  }`;

  const runOut = pw(['run-code', acceptanceCode]);
  const res = extractJsonBlock(runOut);
  if (!res) {
    throw new Error(`Could not parse registration acceptance result: ${runOut}`);
  }

  // Strict assertions across all checks
  const failures = [];
  if (res.pageErrors.length > 0) failures.push(`pageErrors=${JSON.stringify(res.pageErrors)}`);
  if (res.unexpectedConsoleErrors.length > 0) {
    failures.push(`unexpectedConsoleErrors=${JSON.stringify(res.unexpectedConsoleErrors)}`);
  }
  if (res.forbiddenHeadersSeen.length > 0) {
    failures.push(`forbiddenHeadersSeen=${JSON.stringify(res.forbiddenHeadersSeen)}`);
  }
  if (!res.allAssociateRequestsUsedBearer) {
    failures.push('Not all /api/v1/portal/auth/associate requests sent Bearer + X-Request-Id with zero PII headers');
  }
  if (!res.lastAssociateBodyHasPersianProfile) {
    failures.push('Persian profile fields were not sent in POST JSON body of /api/v1/portal/auth/associate');
  }

  if (
    res.initialLoad.brandingKind !== 'backend_unconfigured' ||
    res.initialLoad.brandingErrorCode !== 'V1_STORAGE_UNAVAILABLE' ||
    res.initialLoad.sandboxBtnCount !== 0 ||
    res.initialLoad.overflowX ||
    res.initialLoad.hasRawWebKitPatternError ||
    res.initialLoad.hasSession
  ) {
    failures.push(`initialLoad failed: ${JSON.stringify(res.initialLoad)}`);
  }

  const assertFailureScenario = (name, s, expected) => {
    if (!s.present || !s.visibleInViewport) {
      failures.push(`${name}: error banner not visible in 390x844 viewport (${JSON.stringify(s)})`);
    }
    if (!s.hasPersianText) failures.push(`${name}: missing Persian error copy`);
    if (s.hasRawWebKitPatternError) failures.push(`${name}: raw WebKit pattern error leaked`);
    if (s.overflowX) failures.push(`${name}: horizontal overflow on 390x844`);
    if (s.hasSession) failures.push(`${name}: fake customer session was established on failure`);
    if (expected.stage && s.stage !== expected.stage) {
      failures.push(`${name}: expected stage=${expected.stage}, got ${s.stage}`);
    }
    if (expected.category && s.category !== expected.category) {
      failures.push(`${name}: expected category=${expected.category}, got ${s.category}`);
    }
    if (expected.code && s.code !== expected.code) {
      failures.push(`${name}: expected code=${expected.code}, got ${s.code}`);
    }
    if (expected.httpStatus && s.httpStatus !== expected.httpStatus) {
      failures.push(`${name}: expected httpStatus=${expected.httpStatus}, got ${s.httpStatus}`);
    }
  };

  assertFailureScenario('Scenario A (Firebase rejection)', res.scenarioA, {
    stage: 'FIREBASE_CREATE_ACCOUNT',
    category: 'firebase_auth_rejection',
  });
  assertFailureScenario('Scenario B (Token refresh failure)', res.scenarioB, {
    stage: 'FIREBASE_ID_TOKEN_REFRESH',
    category: 'token_refresh_failure',
  });
  assertFailureScenario('Scenario C (Live unmocked 503 JSON)', res.scenarioC, {
    stage: 'CUSTOMER_PORTAL_ASSOCIATE',
    category: 'backend_unconfigured_503',
    code: 'V1_STORAGE_UNAVAILABLE',
    httpStatus: '503',
  });
  assertFailureScenario('Scenario D (HTML proxy response)', res.scenarioD, {
    stage: 'CUSTOMER_PORTAL_ASSOCIATE',
    category: 'html_proxy_response',
    code: 'UPSTREAM_HTML_PROXY_RESPONSE',
  });
  assertFailureScenario('Scenario E (Malformed JSON response)', res.scenarioE, {
    stage: 'CUSTOMER_PORTAL_ASSOCIATE',
    category: 'invalid_json_response',
    code: 'INVALID_JSON_API_RESPONSE',
  });

  if (
    !res.scenarioF.portalRendered ||
    !res.scenarioF.pathname.startsWith('/portal/arasb-diesel/') ||
    !res.scenarioF.hasSession ||
    res.scenarioF.hasRawWebKitPatternError ||
    res.scenarioF.overflowX
  ) {
    failures.push(`Scenario F (Controlled full success) failed: ${JSON.stringify(res.scenarioF)}`);
  }

  const screenshots = [
    { id: 'mobile-live-503', file: path.basename(live503Shot), viewport: '390x844', ...sha256File(live503Shot) },
    { id: 'mobile-html-proxy', file: path.basename(htmlProxyShot), viewport: '390x844', ...sha256File(htmlProxyShot) },
    { id: 'mobile-success-chat', file: path.basename(successChatShot), viewport: '390x844', ...sha256File(successChatShot) },
  ];

  const report = {
    schemaVersion: 1,
    browserEngine: BROWSER,
    classification:
      BROWSER === 'webkit'
        ? 'PLAYWRIGHT_WEBKIT_CONTROLLED_REGISTRATION_VERIFIED'
        : 'PLAYWRIGHT_CHROMIUM_CONTROLLED_REGISTRATION_VERIFIED',
    commitSha: COMMIT_SHA,
    baseUrl: BASE_URL,
    generatedAt: new Date().toISOString(),
    unmockedPreviewHttp: unmockedHttp,
    browserChecks: {
      initialLoad: res.initialLoad,
      scenarioA_firebaseRejection: res.scenarioA,
      scenarioB_tokenRefreshFailure: res.scenarioB,
      scenarioC_liveUnmocked503: res.scenarioC,
      scenarioD_htmlProxyResponse: res.scenarioD,
      scenarioE_malformedJsonResponse: res.scenarioE,
      scenarioF_controlledFullSuccess: res.scenarioF,
      associateRequestsCount: res.associateRequestsCount,
      allAssociateRequestsUsedBearer: res.allAssociateRequestsUsedBearer,
      lastAssociateBodyHasPersianProfile: res.lastAssociateBodyHasPersianProfile,
      forbiddenHeadersCount: res.forbiddenHeadersSeen.length,
      pageErrorsCount: res.pageErrors.length,
      unexpectedConsoleErrorsCount: res.unexpectedConsoleErrors.length,
    },
    screenshots,
    passed: failures.length === 0,
    failures,
  };

  const reportPath = path.join(OUTPUT_DIR, `registration-acceptance-${BROWSER}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  if (failures.length > 0) {
    console.error(`[Registration Acceptance:${BROWSER}] FAILED:\n - ${failures.join('\n - ')}`);
    process.exit(1);
  }

  console.log(
    `[Registration Acceptance:${BROWSER}] PASSED all unmocked HTTP + 6 real-form scenarios (3 mobile screenshots, report: ${reportPath}).`,
  );
} finally {
  try {
    pw(['close']);
  } catch {
    // Ignore close error if session never opened
  }
}
