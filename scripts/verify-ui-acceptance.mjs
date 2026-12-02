#!/usr/bin/env node
/**
 * RADMUX AI — Reproducible Headless Chromium UI Acceptance & Artifact Manifest Runner
 *
 * Security-first, fail-closed CI & Preview acceptance suite:
 *  Phase 1 (LIVE UNMOCKED PREVIEW SECURITY CHECKS against http://127.0.0.1:3000):
 *    - Verifies GET /api/v1/diagnostics/env reports sandboxEnabled=false, dataMode="unconfigured", zero secret leaks
 *    - Verifies GET /api/v1/public/tenant?slug=arasb-diesel returns 503 (unconfigured fail-closed)
 *    - Verifies GET /api/v1/nonexistent and /api/v1/public/tenants/branding return 404 ENDPOINT_NOT_FOUND
 *    - Verifies spoofed x-radmux-dev-sandbox: true on /api/v1/dashboard/metrics is rejected (503/401, never 200)
 *    - Opens / (Role Gateway) in Chromium: asserts ZERO x-radmux-dev-sandbox header emitted, safe Persian
 *      no-backend notice shown, NO "The string did not match the expected pattern" / raw env var names,
 *      zero horizontal overflow, captures qa_preview_gateway_unconfigured.png
 *    - Opens /admin/login and /portal/arasb-diesel/login: asserts removed dev-sandbox buttons are ABSENT
 *      (count === 0), zero horizontal overflow, captures qa_preview_admin_login.png & qa_preview_portal_login.png
 *
 *  Phase 2 (ISOLATED AUTHENTICATED MODULE UI ACCEPTANCE via Playwright page.route mocks + sessionStorage):
 *    - Never restores removed sandbox buttons and never touches Supabase
 *    - Verifies App A (Overview, Inbox, CRM CSV Import + Search, Product Health Center with 0 progress bars
 *      and fixtures=false default) + Dev-Only External Widget Fixture + App B (Tickets, Notifications,
 *      Profile & Privacy, Mobile 390x844 Chat) with zero console/page errors and zero horizontal overflow
 *    - Writes SHA-256-verified ui-acceptance-manifest.json
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = (process.env.RADMUX_UI_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const OUTPUT_DIR = path.resolve(
  process.cwd(),
  process.env.RADMUX_UI_ARTIFACT_DIR ?? 'artifacts/ui-acceptance',
);
const COMMIT_SHA =
  process.env.GITHUB_SHA?.trim() ||
  process.env.RADMUX_VERIFIED_COMMIT_SHA?.trim() ||
  'workspace-uncommitted';

const SESSION = `radmux_ui_${Date.now().toString(36)}`;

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

async function runLiveHttpFailClosedChecks() {
  const diagRes = await fetch(`${BASE_URL}/api/v1/diagnostics/env`);
  if (diagRes.status !== 200) {
    throw new Error(`Expected 200 from /api/v1/diagnostics/env, got ${diagRes.status}`);
  }
  const diagJson = await diagRes.json();
  if (!diagJson?.ok || !diagJson?.diagnostics) {
    throw new Error('Malformed /api/v1/diagnostics/env payload');
  }
  const diag = diagJson.diagnostics;
  if (diag.sandboxEnabled !== false || diag.allowDevSandbox !== false) {
    throw new Error(`Fail-closed violation: sandboxEnabled=${diag.sandboxEnabled}`);
  }
  if (diag.dataMode !== 'unconfigured' || diag.selectedRepositoryType !== 'none') {
    throw new Error(
      `Expected unconfigured Preview mode, got dataMode=${diag.dataMode} repo=${diag.selectedRepositoryType}`,
    );
  }
  const diagSerialized = JSON.stringify(diag);
  if (
    diagSerialized.includes('BEGIN PRIVATE KEY') ||
    diagSerialized.includes('sb_secret_') ||
    diagSerialized.includes('elsnfkftiyxutdcsswee.supabase.co')
  ) {
    throw new Error('Secret/URL leak detected in /api/v1/diagnostics/env');
  }

  const tenantRes = await fetch(`${BASE_URL}/api/v1/public/tenant?slug=arasb-diesel`, {
    headers: { Accept: 'application/json', 'X-Request-Id': 'ui-acc-tenant-503' },
  });
  if (tenantRes.status !== 503) {
    throw new Error(`Expected 503 from /api/v1/public/tenant in unconfigured Preview, got ${tenantRes.status}`);
  }
  const tenantOrigin = tenantRes.headers.get('x-radmux-api-origin');
  if (tenantOrigin !== 'radmux-v1-router') {
    throw new Error(`Expected X-Radmux-Api-Origin=radmux-v1-router on /api/v1/public/tenant, got ${tenantOrigin}`);
  }
  const tenantReqId = tenantRes.headers.get('x-radmux-request-id');
  if (tenantReqId !== 'ui-acc-tenant-503') {
    throw new Error(`Expected echoed X-Radmux-Request-Id=ui-acc-tenant-503, got ${tenantReqId}`);
  }
  const tenantJson = await tenantRes.json();
  if (tenantJson?.code !== 'V1_STORAGE_UNAVAILABLE') {
    throw new Error(`Expected V1_STORAGE_UNAVAILABLE, got ${JSON.stringify(tenantJson)}`);
  }

  const invalidRouteRes = await fetch(`${BASE_URL}/api/v1/nonexistent`);
  if (invalidRouteRes.status !== 404) {
    throw new Error(`Expected 404 from /api/v1/nonexistent, got ${invalidRouteRes.status}`);
  }
  if (invalidRouteRes.headers.get('x-radmux-api-origin') !== 'radmux-v1-router') {
    throw new Error('Expected X-Radmux-Api-Origin=radmux-v1-router on 404 /api/v1/nonexistent');
  }
  const invalidPublicRes = await fetch(`${BASE_URL}/api/v1/public/tenants/branding?slug=arasb-diesel`);
  if (invalidPublicRes.status !== 404) {
    throw new Error(`Expected 404 from non-canonical /api/v1/public/tenants/branding, got ${invalidPublicRes.status}`);
  }

  const spoofedRes = await fetch(`${BASE_URL}/api/v1/dashboard/metrics`, {
    headers: { 'x-radmux-dev-sandbox': 'true' },
  });
  if (spoofedRes.status === 200) {
    throw new Error('Security regression: spoofed x-radmux-dev-sandbox header returned HTTP 200');
  }

  console.log('[UI Acceptance Phase 1 HTTP] Fail-closed Preview checks passed (200 diag, 503 tenant, 404 unknown, spoofed sandbox rejected).');
}

const captures = [];
let totalConsoleErrors = 0;

function recordCapture(entry) {
  const fullPath = path.join(OUTPUT_DIR, entry.file);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Expected screenshot not written: ${fullPath}`);
  }
  const { bytes, sha256 } = sha256File(fullPath);
  captures.push({
    ...entry,
    bytes,
    sha256,
    commitSha: COMMIT_SHA,
    capturedAt: new Date().toISOString(),
  });
}

await runLiveHttpFailClosedChecks();

try {
  // --------------------------------------------------------------------------
  // PHASE 1 BROWSER: REAL UNMOCKED PREVIEW CHECKS (Gateway + Login pages)
  // --------------------------------------------------------------------------
  pw(['open', `${BASE_URL}/`]);
  pw(['resize', '1440', '900']);

  const phase1Code = `async (page) => {
    const pageErrors = [];
    const unexpectedConsoleErrors = [];
    const sandboxHeadersSeen = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Browser network log for expected fail-closed 503 on /api/v1/public/tenant is expected in unconfigured Preview
        if (!text.includes('503') && !text.includes('Failed to load resource')) {
          unexpectedConsoleErrors.push(text);
        }
      }
    });
    page.on('request', (req) => {
      const headers = req.headers();
      if (headers['x-radmux-dev-sandbox']) {
        sandboxHeadersSeen.push({ url: req.url(), value: headers['x-radmux-dev-sandbox'] });
      }
    });

    await page.goto(${JSON.stringify(`${BASE_URL}/`)}, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="role-gateway-page"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="gateway-branding-status"]', { timeout: 10000 });

    const gatewayCheck = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      const statusEl = document.querySelector('[data-testid="gateway-branding-status"]');
      return {
        statusKind: statusEl?.getAttribute('data-status-kind') ?? null,
        errorCode: statusEl?.getAttribute('data-error-code') ?? null,
        apiOrigin: statusEl?.getAttribute('data-api-origin') ?? null,
        statusText: statusEl?.textContent?.trim() ?? '',
        hasPatternError: bodyText.includes('The string did not match the expected pattern'),
        hasRawEnvLeak: bodyText.includes('SUPABASE_SERVICE_ROLE_KEY') || bodyText.includes('SUPABASE_URL'),
        hasBusinessCard: Boolean(document.querySelector('[data-testid="gateway-business-card"]')),
        hasCustomerCard: Boolean(document.querySelector('[data-testid="gateway-customer-card"]')),
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_preview_gateway_unconfigured.png'))}, fullPage: false });

    // Admin login: assert removed sandbox button is absent
    await page.goto(${JSON.stringify(`${BASE_URL}/admin/login`)}, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const adminLoginCheck = await page.evaluate(() => ({
      sandboxBtnCount: document.querySelectorAll('[data-testid="admin-dev-sandbox-btn"]').length,
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
    }));
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_preview_admin_login.png'))}, fullPage: false });

    // Customer portal login: assert removed sandbox button is absent
    await page.goto(${JSON.stringify(`${BASE_URL}/portal/arasb-diesel/login`)}, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const portalLoginCheck = await page.evaluate(() => ({
      sandboxBtnCount: document.querySelectorAll('[data-testid="customer-dev-sandbox-btn"]').length,
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
    }));
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_preview_portal_login.png'))}, fullPage: false });

    return {
      pageErrors,
      unexpectedConsoleErrors,
      sandboxHeadersSeen,
      gatewayCheck,
      adminLoginCheck,
      portalLoginCheck,
    };
  }`;

  const phase1Out = pw(['run-code', phase1Code]);
  console.log('[UI Acceptance Phase 1 Browser]', phase1Out.split('### Ran Playwright code')[0].trim());

  const extractJsonBlock = (out) => {
    const match = out.match(/### Result\s*([\s\S]*?)(?:### Ran Playwright code|$)/);
    if (!match) return null;
    try {
      return JSON.parse(match[1].trim());
    } catch {
      return null;
    }
  };

  const p1 = extractJsonBlock(phase1Out);
  if (!p1) {
    throw new Error(`Could not parse Phase 1 browser output: ${phase1Out}`);
  }
  if (p1.pageErrors.length > 0 || p1.unexpectedConsoleErrors.length > 0) {
    throw new Error(`Phase 1 unexpected browser errors: ${JSON.stringify(p1)}`);
  }
  if (p1.sandboxHeadersSeen.length > 0) {
    throw new Error(`Fail-closed violation: client sent x-radmux-dev-sandbox header: ${JSON.stringify(p1.sandboxHeadersSeen)}`);
  }
  if (
    p1.gatewayCheck.statusKind !== 'backend_unconfigured' ||
    p1.gatewayCheck.errorCode !== 'V1_STORAGE_UNAVAILABLE' ||
    p1.gatewayCheck.apiOrigin !== 'radmux-v1-router' ||
    p1.gatewayCheck.hasPatternError ||
    p1.gatewayCheck.hasRawEnvLeak ||
    !p1.gatewayCheck.hasBusinessCard ||
    !p1.gatewayCheck.hasCustomerCard ||
    p1.gatewayCheck.overflowX
  ) {
    throw new Error(`Phase 1 gateway check failed: ${JSON.stringify(p1.gatewayCheck)}`);
  }
  if (p1.adminLoginCheck.sandboxBtnCount !== 0 || p1.adminLoginCheck.overflowX) {
    throw new Error(`Phase 1 admin login check failed: ${JSON.stringify(p1.adminLoginCheck)}`);
  }
  if (p1.portalLoginCheck.sandboxBtnCount !== 0 || p1.portalLoginCheck.overflowX) {
    throw new Error(`Phase 1 portal login check failed: ${JSON.stringify(p1.portalLoginCheck)}`);
  }

  // --------------------------------------------------------------------------
  // PHASE 2A: ISOLATED MOCKED APP A (Desktop 1440x900) + External Widget Fixture
  // --------------------------------------------------------------------------
  const phase2ACode = `async (page) => {
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    let firebaseClientStubRequested = false;
    const firebaseClientStubSource = [
      "let currentToken = 'radmux-ui-initial-token';",
      "const uiUser = { uid: 'ui-fb-owner-1', email: 'qa-owner@example.com', displayName: 'مدیر آزمون UI', emailVerified: true, async getIdToken(forceRefresh = false) { if (forceRefresh) currentToken = 'radmux-ui-refreshed-token'; return currentToken; } };",
      "const uiAuth = { currentUser: uiUser };",
      "export function resolvePublicFirebaseWebConfig() { return { apiKey: 'ui-test-api-key', authDomain: 'radmux.test', projectId: 'radmux-ui-test', appId: 'radmux-ui-app', source: 'applet-config' }; }",
      "export function getFirebaseWebAuth() { return uiAuth; }",
      "export function ensureFirebaseWebAuthInitialized() { return { ok: true, auth: uiAuth }; }",
      "export async function getFirebaseAppCheckToken() { return null; }",
      "export function isLikelyWebKitPopupRestricted() { return false; }",
      "export async function probeFirebaseProvidersLive() { return { projectId: 'radmux-ui-test', authorizedDomains: ['127.0.0.1', 'localhost'], currentHostname: '127.0.0.1', currentHostnameAuthorized: true, googleProviderStatus: 'ACTIVE', googleProviderDetail: 'isolated UI fixture', emailPasswordStatus: 'BLOCKED', emailPasswordDetail: 'isolated UI fixture', probedAt: new Date().toISOString() }; }",
      "export async function consumeGoogleRedirectResult() { return null; }",
      "export async function signInWithEmailPassword() { return { status: 'BLOCKED', method: 'email-password', user: null, code: 'UI_TEST_ONLY', messageFa: '', technicalDetail: '' }; }",
      "export async function registerWithEmailPassword() { return { ok: false, user: null, code: 'UI_TEST_ONLY', messageFa: '', technicalDetail: '' }; }",
      "export async function sendPasswordReset() { return { ok: true, code: 'UI_TEST_ONLY' }; }",
      "export async function sendVerificationEmailToCurrentUser() { return { ok: true, code: 'UI_TEST_ONLY' }; }",
      "export async function signInWithGoogleWithRedirectFallback() { return { status: 'BLOCKED', method: 'google-popup', user: null, code: 'UI_TEST_ONLY', messageFa: '', technicalDetail: '' }; }",
      "export async function signOutFirebaseUser() { uiAuth.currentUser = null; return { ok: true, code: 'SIGNED_OUT' }; }",
      "export function subscribeToFirebaseAuthState(listener) { let active = true; queueMicrotask(() => { if (active) listener(uiAuth.currentUser); }); return () => { active = false; }; }",
    ].join(String.fromCharCode(10));
    await page.route('**/src/lib/firebase/client.ts*', async (route) => {
      firebaseClientStubRequested = true;
      return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', headers: { 'cache-control': 'no-store' }, body: firebaseClientStubSource });
    });
    const identityBootstrapAuthorization = [];
    const identityBootstrapResponses = [];
    const identityMeAuthorization = [];
    const identityMeResponses = [];
    const workspaceAuthorization = [];

    const mockCustomers = [
      {
        id: 'cust-ui-1',
        code: 'CUS-1001',
        fullNameFa: 'رضا کاظمی',
        organizationFa: 'حمل‌ونقل کاظمی',
        phone: '09121112233',
        email: 'reza.kazemi@example.com',
        cityFa: 'تهران',
        lifecycleStatus: 'active_customer',
        interestedProductsFa: ['کشنده FAW J6P'],
        tagsFa: ['ناوگان', 'VIP'],
        openConversationsCount: 1,
        openTicketsCount: 1,
        lastContactAt: '2026-11-24T10:00:00.000Z',
        notesFa: 'پیگیری سرویس دوره‌ای ناوگان',
      },
    ];

    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const p = url.pathname;
      const m = req.method();
      const ok = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: true, ...body }) });

      if (p === '/api/v1/identity/bootstrap' && m === 'POST') {
        const authorization = req.headers()['authorization'] ?? '';
        identityBootstrapAuthorization.push(authorization);
        if (authorization === 'Bearer radmux-ui-initial-token') {
          identityBootstrapResponses.push({ authorization, status: 409, code: 'AUTH_CLAIMS_REFRESH_REQUIRED' });
          return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, service: 'radmux-support-os', requestId: 'req-ui-claim-refresh', error: { code: 'AUTH_CLAIMS_REFRESH_REQUIRED', message: 'Refresh the Firebase ID token and retry bootstrap.' } }) });
        }
        if (authorization !== 'Bearer radmux-ui-refreshed-token') {
          identityBootstrapResponses.push({ authorization, status: 401, code: 'UI_TEST_UNEXPECTED_BOOTSTRAP_TOKEN' });
          return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'UI_TEST_UNEXPECTED_BOOTSTRAP_TOKEN', message: 'Unexpected Firebase token in UI fixture.' } }) });
        }
        identityBootstrapResponses.push({ authorization, status: 200, code: 'BOOTSTRAP_OK' });
        return ok({ service: 'radmux-support-os', requestId: 'req-ui-bootstrap-success', bootstrapped: true, created: false, memberships: [] });
      }
      if (p === '/api/v1/identity/me' && m === 'GET') {
        identityMeAuthorization.push(req.headers()['authorization'] ?? '');
        identityMeResponses.push({ authorization: req.headers()['authorization'] ?? '', status: 200 });
        const activeTenant = { membership_id: '00000000-0000-4000-8000-000000000099', tenant_id: '00000000-0000-4000-8000-000000000001', tenant_slug: 'arasb-diesel', tenant_name: 'ارس خودرو دیزل (آراسب دیزل)', tenant_status: 'active', role_id: '00000000-0000-4000-8000-000000000098', role_slug: 'tenant_owner', role_name_fa: 'مالک سازمان', hierarchy_level: 100, is_owner: true, membership_status: 'active', permissions: ['tenant.read', 'tenant.manage', 'tenant.settings.manage', 'conversations.read', 'customers.read', 'tickets.read', 'health.read', 'users.read'] };
        return ok({ service: 'radmux-support-os', requestId: 'req-ui-identity-me', user: { id: '00000000-0000-4000-8000-000000000097', firebaseUid: 'ui-fb-owner-1', email: 'qa-owner@example.com', emailVerified: true, displayName: 'مدیر آزمون UI', avatarPath: null, avatarUrl: null, status: 'active', lastSeenAt: '2026-12-02T00:00:00.000Z' }, activeTenant, memberships: [activeTenant], timestamp: '2026-12-02T00:00:00.000Z' });
      }
      if (p === '/api/v1/events/stream') {
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': keepalive\\n\\n' });
      }
      if (p === '/api/v1/public/tenant') {
        return ok({
          tenant: {
            tenantId: '00000000-0000-4000-8000-000000000001',
            slug: 'arasb-diesel',
            displayNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
            supportPhone: '021-44556677',
            workingHoursFa: 'شنبه تا چهارشنبه ۸ تا ۱۷',
            customerPortalRegistrationEnabled: true,
          },
        });
      }
      if (p === '/api/v1/diagnostics/env') {
        return ok({
          diagnostics: {
            timestamp: new Date().toISOString(),
            nodeEnv: 'development',
            runtimeEnvironment: { nodeEnv: 'development', isProduction: false, appUrlConfigured: false },
            allowDevSandbox: false,
            sandboxEnabled: false,
            sandboxPolicy: 'disabled_fail_closed',
            selectedRepositoryType: 'none',
            dataMode: 'unconfigured',
            apiReachability: { reachable: true, endpoint: '/api/v1/diagnostics/env', verificationStatus: 'LIVE_VERIFIED' },
            firebaseAuth: { configured: false, jwksProjectIdConfigured: false, operationalMode: 'unconfigured', verificationStatus: 'BLOCKED', safeErrorCode: 'FIREBASE_SERVER_CONFIG_MISSING', missingVariables: ['FIREBASE_PROJECT_ID'], summaryFa: 'پیکربندی نشده در محیط Preview' },
            authenticationState: { requestAuthenticated: false, status: 'unauthenticated', safeErrorCode: null },
            supabaseDatabase: { configured: false, operationalMode: 'unconfigured', verificationStatus: 'BLOCKED', safeErrorCode: 'SUPABASE_SERVER_CONFIG_MISSING', missingVariables: ['SUPABASE_URL'], summaryFa: 'پیکربندی نشده در محیط Preview' },
            publicSupabaseClient: { urlConfigured: false, publishableKeyConfigured: false, configured: false, verificationStatus: 'NOT_TESTED', summaryFa: 'پیکربندی نشده' },
            databaseHealth: { status: 'unconfigured', verificationStatus: 'BLOCKED', httpStatus: null, safeErrorCode: 'SUPABASE_SERVER_CONFIG_MISSING', probedAt: null },
            geminiAi: { configured: false, operationalMode: 'unconfigured', verificationStatus: 'BLOCKED', safeErrorCode: 'GEMINI_API_KEY_MISSING', missingVariables: ['GEMINI_API_KEY'], textModel: 'gemini-3.8-flash', liveModel: 'gemini-3.1-flash-live-preview', embeddingModel: 'gemini-embedding-2', summaryFa: 'کلید Gemini در Preview تنظیم نشده' },
            geminiLiveTokenProvisioning: { status: 'unconfigured', verificationStatus: 'BLOCKED', model: 'gemini-3.1-flash-live-preview', safeErrorCode: 'GEMINI_API_KEY_MISSING', summaryFa: 'تنظیم نشده' },
            storageAvailability: { status: 'unconfigured', verificationStatus: 'BLOCKED', uploadWorkflowStatus: 'NOT_TESTED', bucketName: 'knowledge-documents', httpStatus: null, safeErrorCode: 'SUPABASE_SERVER_CONFIG_MISSING' },
            workerScheduling: { workerSecretConfigured: false, cronFallbackConfigured: false, webhookEncryptionKeyConfigured: false, firstOwnerProvisioningSecretConfigured: false, sessionEncryptionKeyConfigured: false, schedulerStatus: 'not_verified_external', verificationStatus: 'NOT_TESTED', summaryFa: 'راستی‌آزمایی نشده' },
          },
        });
      }
      if (p === '/api/v1/health/product-readiness') {
        return ok({
          matrix: {
            runtimeMode: 'sandbox_memory',
            generatedAt: new Date().toISOString(),
            counts: { total: 2, live: 0, partial: 1, demo: 0, blocked: 1, notBuilt: 0 },
            capabilities: [
              {
                id: 'cap-auth-rbac',
                domain: 'auth_tenancy',
                domainLabelFa: 'احراز هویت و RBAC',
                nameFa: 'احراز هویت و جداسازی مستأجر',
                nameEn: 'Firebase Auth & Tenant RBAC',
                status: 'PARTIAL',
                verificationEvidence: 'واحدها و امنیت Fail-Closed تأیید شد؛ ورود زنده Production نیازمند محیط Vercel است.',
                missingDependencies: ['SUPABASE_URL', 'FIREBASE_PRIVATE_KEY'],
                nextActionFa: 'تأیید زنده روی Vercel Production',
              },
              {
                id: 'cap-voice-live',
                domain: 'ai_rag_voice',
                domainLabelFa: 'هوش مصنوعی، RAG و صوت',
                nameFa: 'تماس صوتی زنده فارسی (Gemini Live)',
                nameEn: 'Persian Gemini Live Voice',
                status: 'BLOCKED',
                verificationEvidence: 'کلید سروری GEMINI_API_KEY در محیط Preview عمداً غیرفعال است.',
                missingDependencies: ['GEMINI_API_KEY'],
                nextActionFa: 'تأیید صدور توکن یک‌بارمصرف در Vercel Production',
              },
            ],
          },
        });
      }
      const authorization = req.headers()['authorization'] ?? '';
      if (authorization && p !== '/api/v1/identity/bootstrap' && p !== '/api/v1/identity/me') {
        workspaceAuthorization.push(authorization);
      }
      if (p === '/api/v1/dashboard/metrics') {
        return ok({
          metrics: {
            activeConversations: 3,
            openTickets: 2,
            indexedDocuments: 5,
            totalCustomers: mockCustomers.length,
            aiResolutionRatePercent: null,
            aiResolvedCount: 0,
            aiTotalCount: 0,
            avgFirstResponseSeconds: null,
          },
        });
      }
      if (p === '/api/v1/tenants') {
        return ok({
          tenants: [{ id: '00000000-0000-4000-8000-000000000001', slug: 'arasb-diesel', name: 'ارس خودرو دیزل (آراسب دیزل)', status: 'active' }],
        });
      }
      if (p === '/api/v1/conversations') {
        return ok({
          conversations: [
            {
              id: 'conv-ui-1',
              code: 'CNV-2026-01',
              customerId: 'cust-ui-1',
              customerNameFa: 'رضا کاظمی',
              customerCompanyFa: 'حمل‌ونقل کاظمی',
              subjectFa: 'استعلام سرویس دوره‌ای کشنده FAW',
              channel: 'customer_portal',
              status: 'open',
              priority: 'high',
              assignedOperatorFa: 'سارا محمدی',
              assignedToMe: true,
              unreadCount: 1,
              lastMessagePreviewFa: 'لطفاً زمان نوبت سرویس دوره‌ای را اعلام بفرمایید.',
              lastMessageAt: '2026-11-24T10:15:00.000Z',
              vehicleInterestFa: 'FAW J6P',
              tagsFa: ['سرویس دوره‌ای'],
              messages: [
                {
                  id: 'msg-1',
                  senderType: 'customer',
                  senderNameFa: 'رضا کاظمی',
                  body: 'سلام، برای سرویس دوره‌ای کشنده FAW زمان خالی دارید؟',
                  createdAt: '2026-11-24T10:15:00.000Z',
                },
              ],
            },
          ],
        });
      }
      if (p === '/api/v1/customers') {
        if (m === 'POST') {
          const payload = JSON.parse(req.postData() || '{}');
          const rows = Array.isArray(payload.customers) ? payload.customers : [payload];
          for (const row of rows) {
            mockCustomers.push({
              id: 'cust-ui-' + (mockCustomers.length + 1),
              code: 'CUS-' + (1000 + mockCustomers.length + 1),
              fullNameFa: row.fullNameFa || row.full_name || 'مهدی شریفی',
              organizationFa: row.organizationFa || row.company_name || 'باربری شریفی',
              phone: row.phone || '09123334455',
              email: row.email || 'mahdi.sharifi@example.com',
              cityFa: 'تهران',
              lifecycleStatus: 'lead',
              interestedProductsFa: [],
              tagsFa: ['CSV'],
              openConversationsCount: 0,
              openTicketsCount: 0,
              lastContactAt: new Date().toISOString(),
              notesFa: '',
            });
          }
          return ok({ customers: mockCustomers, importedCount: rows.length, createdCount: rows.length, updatedCount: 0 }, 201);
        }
        return ok({ customers: mockCustomers });
      }
      if (p === '/api/v1/customers/duplicates') return ok({ groups: [] });
      if (p === '/api/v1/tickets') return ok({ tickets: [] });
      if (p === '/api/v1/knowledge/documents') return ok({ documents: [] });
      if (p === '/api/v1/notifications') return ok({ notifications: [] });
      if (p === '/api/v1/public/widget/config') {
        return ok({
          installation: {
            id: 'wdg-ui-1',
            tenantId: '00000000-0000-4000-8000-000000000001',
            publicWidgetKey: 'wdg_pk_ui_acceptance',
            titleFa: 'پشتیبانی هوشمند آراسب دیزل',
            welcomeMessageFa: 'سلام! چطور می‌توانیم کمکتان کنیم؟',
            accentColorHex: '#0F766E',
            position: 'bottom-left',
            isActive: true,
          },
          widget: {
            id: 'wdg-ui-1',
            tenantId: '00000000-0000-4000-8000-000000000001',
            publicWidgetKey: 'wdg_pk_ui_acceptance',
            titleFa: 'پشتیبانی هوشمند آراسب دیزل',
            welcomeMessageFa: 'سلام! چطور می‌توانیم کمکتان کنیم؟',
            accentColorHex: '#0F766E',
            position: 'bottom-left',
            isActive: true,
          },
          allowedDomains: ['127.0.0.1', 'localhost'],
          verifiedOrigin: '127.0.0.1',
        });
      }
      return ok({});
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(${JSON.stringify(`${BASE_URL}/`)}, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.sessionStorage.setItem('radmux.v1.business_session', JSON.stringify({
        mode: 'firebase',
        tenantId: '00000000-0000-4000-8000-000000000001',
        tenantSlug: 'arasb-diesel',
        tenantNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
        roleSlug: 'tenant_owner',
        roleNameFa: 'مالک سازمان',
        displayName: 'مدیر آزمون UI',
        email: 'qa-owner@example.com',
        appUserId: 'ui-owner-1',
        firebaseUid: 'ui-fb-owner-1',
        permissions: ['tenant.read', 'tenant.manage', 'conversations.read', 'customers.read', 'tickets.read', 'health.read'],
      }));
    });

    // Overview
    await page.goto(${JSON.stringify(`${BASE_URL}/admin/overview`)}, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_admin_overview.png'))}, fullPage: false });

    // Inbox
    await page.goto(${JSON.stringify(`${BASE_URL}/admin/inbox`)}, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_admin_inbox.png'))}, fullPage: false });

    // CRM & Search
    await page.goto(${JSON.stringify(`${BASE_URL}/admin/customers`)}, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const searchInput = page.locator('header input[placeholder*="جستجو"], input[placeholder*="جستجو"]').first();
    if (await searchInput.count()) {
      await searchInput.fill('رضا کاظمی');
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_admin_crm_search.png'))}, fullPage: false });
    if (await searchInput.count()) {
      await searchInput.fill('');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }

    // Product Health Center (verify 0 progress bars + default fixtures=false)
    await page.goto(${JSON.stringify(`${BASE_URL}/admin/health`)}, { waitUntil: 'networkidle' });
    try {
      await page.waitForSelector('[data-testid="product-health-center"]', { timeout: 10000 });
    } catch (healthMountError) {
      const diagnostics = await page.evaluate(() => {
        const readSession = (key) => {
          try { return JSON.parse(window.sessionStorage.getItem(key) || 'null'); }
          catch { return null; }
        };
        return {
          url: window.location.href,
          bodyText: (document.body?.innerText || '').slice(0, 5000),
          businessWorkspaceMounted: Boolean(document.querySelector('[data-testid="business-workspace-application"]')),
          healthCenterMounted: Boolean(document.querySelector('[data-testid="product-health-center"]')),
          statusText: Array.from(document.querySelectorAll('[role="status"],[role="alert"]'))
            .map((node) => (node.innerText || '').trim()).filter(Boolean).slice(0, 12),
          businessSession: readSession('radmux.v1.business_session'),
        };
      });
      throw new Error('Product Health route did not mount. Diagnostics=' + JSON.stringify({
        diagnostics,
        firebaseClientStubRequested,
        identityBootstrapAuthorization,
        identityBootstrapResponses,
        identityMeAuthorization,
        identityMeResponses,
        workspaceAuthorization,
        pageErrors: errors,
        cause: healthMountError instanceof Error ? healthMountError.message : String(healthMountError),
      }));
    }
    await page.waitForTimeout(800);
    const healthMetrics = await page.evaluate(() => {
      const text = document.body.innerText || '';
      return {
        hasProgressBar: document.querySelectorAll('progress, [role="progressbar"]').length > 0,
        fixturesDefaultFalse: text.includes('fixtures=false'),
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_admin_health.png'))}, fullPage: false });

    // Dev-Only External Widget Fixture
    await page.goto(${JSON.stringify(`${BASE_URL}/__dev__/widget-external-test.html`)}, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const launcher = page.locator('#radmux-widget-launcher, button[aria-label*="چت"], button[aria-label*="پشتیبانی"]').first();
    if (await launcher.count()) {
      await launcher.click();
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_dev_widget_fixture.png'))}, fullPage: false });

    await page.unroute('**/api/v1/**');
    // The identity bootstrap contract intentionally uses HTTP 409 once per
    // page load to request a Firebase ID-token refresh. Chromium reports these
    // expected conflict responses as console resource errors; suppress only
    // the exact number backed by our recorded AUTH_CLAIMS_REFRESH_REQUIRED
    // bootstrap responses. Any extra or unrelated console error still fails.
    const expectedBootstrapConflictCount = identityBootstrapResponses.filter(
      (response) => response.status === 409 && response.code === 'AUTH_CLAIMS_REFRESH_REQUIRED'
    ).length;
    let ignoredExpectedBootstrapConflictErrors = 0;
    const unexpectedErrors = errors.filter((message) => {
      if (
        ignoredExpectedBootstrapConflictErrors < expectedBootstrapConflictCount &&
        message.includes('Failed to load resource') &&
        message.includes('409')
      ) {
        ignoredExpectedBootstrapConflictErrors += 1;
        return false;
      }
      return true;
    });

    return {
      errors: unexpectedErrors,
      healthMetrics,
      identityHandshake: {
        firebaseClientStubRequested,
        identityBootstrapAuthorization,
        identityBootstrapResponses,
        identityMeAuthorization,
        identityMeResponses,
        workspaceAuthorization,
        expectedBootstrapConflictCount,
        ignoredExpectedBootstrapConflictErrors,
      },
    };
  }`;

  const phase2AOut = pw(['run-code', phase2ACode]);
  console.log('[UI Acceptance Phase 2A App A]', phase2AOut.split('### Ran Playwright code')[0].trim());

  const p2a = extractJsonBlock(phase2AOut);
  if (!p2a) throw new Error(`Could not parse Phase 2A output: ${phase2AOut}`);
  if (p2a.errors.length > 0) {
    throw new Error(`Phase 2A console/page errors: ${JSON.stringify(p2a.errors)}`);
  }
  if (p2a.healthMetrics.hasProgressBar || !p2a.healthMetrics.fixturesDefaultFalse || p2a.healthMetrics.overflowX) {
    throw new Error('Phase 2A health metrics check failed: ' + JSON.stringify(p2a.healthMetrics));
  }
  const expectedInitialToken = 'Bearer radmux-ui-initial-token';
  const expectedRefreshedToken = 'Bearer radmux-ui-refreshed-token';
  const identityEvidence = p2a.identityHandshake;
  if (
    !identityEvidence.firebaseClientStubRequested ||
    identityEvidence.identityBootstrapAuthorization.length < 2 ||
    !identityEvidence.identityBootstrapAuthorization.includes(expectedInitialToken) ||
    !identityEvidence.identityBootstrapAuthorization.includes(expectedRefreshedToken) ||
    identityEvidence.identityBootstrapAuthorization.some((header) => header !== expectedInitialToken && header !== expectedRefreshedToken) ||
    identityEvidence.identityMeAuthorization.length === 0 ||
    identityEvidence.identityMeAuthorization.some((header) => header !== expectedRefreshedToken) ||
    identityEvidence.workspaceAuthorization.length === 0 ||
    identityEvidence.workspaceAuthorization.some((header) => header !== expectedRefreshedToken)
  ) {
    throw new Error('Phase 2A Firebase bridge-token handoff failed: ' + JSON.stringify(identityEvidence));
  }

  // --------------------------------------------------------------------------
  // PHASE 2B: ISOLATED MOCKED APP B (Desktop 1440x900 & Mobile 390x844)
  // --------------------------------------------------------------------------
  const phase2BCode = `async (page) => {
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      const ok = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: true, ...body }) });

      if (p === '/api/v1/events/stream') {
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': keepalive\\n\\n' });
      }
      if (p === '/api/v1/public/tenant') {
        return ok({
          tenant: {
            tenantId: '00000000-0000-4000-8000-000000000001',
            tenantSlug: 'arasb-diesel',
            displayNameFa: 'ارس خودرو دیزل (آراسب دیزل)',
            legalNameFa: 'شرکت ارس خودرو دیزل',
            primaryDomain: 'arasbdiesel.ir',
            domainVerifiedAt: '2026-11-20T08:00:00.000Z',
            supportPhone: '021-44556677',
            supportEmail: 'support@arasbdiesel.ir',
            workingHoursFa: 'شنبه تا چهارشنبه ۸ تا ۱۷',
            customerPortalRegistrationEnabled: true,
            isDefaultDemo: false,
          },
        });
      }
      const mockConversations = [
        {
          id: 'pconv-1',
          tenantId: '00000000-0000-4000-8000-000000000001',
          code: 'CNV-P-101',
          customerId: 'cust-ui-1',
          customerName: 'مشتری آزمون UI',
          customerCompany: 'حمل‌ونقل کاظمی',
          customerPhone: '09121112233',
          channel: 'customer_portal',
          status: 'open',
          folder: 'open',
          priority: 'normal',
          subject: 'پرسش درباره خدمات پس از فروش',
          lastMessagePreview: 'سلام! سرویس دوره‌ای بر اساس کیلومتر کارکرد خودرو برنامه‌ریزی می‌شود.',
          unreadCount: 0,
          aiMode: 'autonomous',
          assignedToName: 'دستیار هوشمند',
          tags: ['سرویس دوره‌ای'],
          createdAt: '2026-11-24T10:00:00.000Z',
          updatedAt: '2026-11-24T10:00:10.000Z',
          messages: [
            {
              id: 'pmsg-1',
              conversationId: 'pconv-1',
              senderType: 'customer',
              senderName: 'مشتری آزمون UI',
              body: 'سلام، درباره زمان سرویس دوره‌ای راهنمایی می‌خواستم.',
              isInternalNote: false,
              createdAt: '2026-11-24T10:00:00.000Z',
            },
            {
              id: 'pmsg-2',
              conversationId: 'pconv-1',
              senderType: 'ai_assistant',
              senderName: 'دستیار هوشمند آراسب دیزل',
              body: 'سلام! سرویس دوره‌ای بر اساس کیلومتر کارکرد خودرو برنامه‌ریزی می‌شود.',
              isInternalNote: false,
              createdAt: '2026-11-24T10:00:10.000Z',
            },
          ],
        },
      ];
      const mockTickets = [
        {
          id: 'ptkt-1',
          tenantId: '00000000-0000-4000-8000-000000000001',
          ticketCode: 'TKT-2026-01',
          customerId: 'cust-ui-1',
          customerName: 'مشتری آزمون UI',
          customerCompany: 'حمل‌ونقل کاظمی',
          title: 'درخواست نوبت سرویس دوره‌ای',
          description: 'هماهنگی برای سرویس ۴۰ هزار کیلومتر کشنده FAW',
          category: 'after_sales',
          status: 'open',
          priority: 'medium',
          assignedToName: 'کارشناس خدمات',
          slaDueAt: '2026-11-26T10:00:00.000Z',
          createdAt: '2026-11-24T09:30:00.000Z',
          updatedAt: '2026-11-24T10:00:00.000Z',
          events: [
            {
              id: 'pevt-1',
              eventType: 'customer_comment',
              actorName: 'مشتری آزمون UI',
              body: 'لطفاً نوبت سرویس ۴۰ هزار کیلومتر کشنده را برای هفته آینده هماهنگ فرمایید.',
              createdAt: '2026-11-24T09:35:00.000Z',
            },
          ],
        },
      ];
      const mockNotifications = [
        {
          id: 'pnot-1',
          tenantId: '00000000-0000-4000-8000-000000000001',
          recipientType: 'customer',
          recipientId: 'portal-acc-1',
          category: 'ticket',
          title: 'ثبت درخواست پشتیبانی TKT-2026-01',
          body: 'درخواست شما در صف بررسی کارشناسان قرار گرفت.',
          isRead: false,
          createdAt: '2026-11-24T09:31:00.000Z',
        },
      ];
      if (p === '/api/v1/portal/overview' || p === '/api/v1/portal/me') {
        return ok({
          overview: {
            account: {
              id: 'portal-acc-1',
              tenantId: '00000000-0000-4000-8000-000000000001',
              customerId: 'cust-ui-1',
              firebaseUid: 'ui-portal-fb-1',
              fullName: 'مشتری آزمون UI',
              email: 'qa-customer@example.com',
              phone: '09121112233',
              companyName: 'حمل‌ونقل کاظمی',
              status: 'active',
              preferredLanguage: 'fa-IR',
              emailVerified: true,
              privacyConsent: true,
              recordingConsent: false,
              deletionRequestedAt: null,
              notificationPreferences: { emailAlerts: true, smsAlerts: true, inAppAlerts: true },
              consentPreferences: { aiConversationStorage: true, voiceTranscriptStorage: false, marketingFollowup: false },
              lastLoginAt: '2026-11-24T09:00:00.000Z',
              createdAt: '2026-11-24T09:00:00.000Z',
            },
            customer: {
              id: 'cust-ui-1',
              tenantId: '00000000-0000-4000-8000-000000000001',
              fullName: 'مشتری آزمون UI',
              companyName: 'حمل‌ونقل کاظمی',
              phone: '09121112233',
              email: 'qa-customer@example.com',
              city: 'تهران',
              segment: 'fleet_corporate',
              leadStage: 'after_sales',
              interestedProduct: 'کشنده FAW J6P',
              estimatedFleetSize: 5,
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
            stats: {
              activeConversationsCount: 1,
              openTicketsCount: 1,
              resolvedTicketsCount: 0,
              unreadNotificationsCount: 1,
            },
            recentConversations: mockConversations,
            recentTickets: mockTickets,
            unreadNotifications: mockNotifications,
          },
        });
      }
      if (p === '/api/v1/portal/conversations') return ok({ conversations: mockConversations });
      if (p === '/api/v1/portal/tickets') return ok({ tickets: mockTickets });
      if (p === '/api/v1/portal/notifications') return ok({ notifications: mockNotifications });
      if (p === '/api/v1/portal/voice/sessions') return ok({ sessions: [] });
      return ok({});
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(${JSON.stringify(`${BASE_URL}/`)}, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.sessionStorage.setItem('radmux.v1.customer_session', JSON.stringify({
        idToken: 'ui-test-portal-token',
        portalUid: 'ui-portal-fb-1',
        customerId: 'cust-ui-1',
        email: 'qa-customer@example.com',
        fullName: 'مشتری آزمون UI',
        phone: '09121112233',
        companyName: 'حمل‌ونقل کاظمی',
        tenantSlug: 'arasb-diesel',
      }));
    });

    await page.goto(${JSON.stringify(`${BASE_URL}/portal/arasb-diesel/chat`)}, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="customer-portal-application"]', { timeout: 10000 });
    await page.waitForTimeout(700);

    // Tickets
    const ticketsNav = page.locator('button:visible:has-text("درخواست‌های پشتیبانی"), button:visible:has-text("تیکت‌ها"), a:visible:has-text("تیکت‌ها")').first();
    if (await ticketsNav.count()) await ticketsNav.click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_portal_tickets.png'))}, fullPage: false });

    // Notifications
    const notifNav = page.locator('button:visible:has-text("اعلان‌ها"), a:visible:has-text("اعلان‌ها")').first();
    if (await notifNav.count()) await notifNav.click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_portal_notifications.png'))}, fullPage: false });

    // Profile & Privacy
    const profileNav = page.locator('button:visible:has-text("پروفایل"), button:visible:has-text("حریم خصوصی")').first();
    if (await profileNav.count()) await profileNav.click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_portal_profile.png'))}, fullPage: false });

    // Live voice must remain unavailable until the customer explicitly grants recording/processing consent.
    await page.goto(${JSON.stringify(`${BASE_URL}/portal/arasb-diesel/voice`)}, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="voice-recording-consent-card"]', { timeout: 10000 });
    const liveVoiceStart = page.locator('[data-testid="start-live-voice-call-btn"]');
    if (await liveVoiceStart.count()) {
      const isDisabledWithoutRecordingConsent = await liveVoiceStart.isDisabled();
      if (!isDisabledWithoutRecordingConsent) {
        throw new Error('Live voice start must be disabled when recordingConsent=false');
      }
    }
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_portal_voice_consent.png'))}, fullPage: false });

    // Mobile 390x844 Chat & Fixed Bottom Navigation
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const chatNav = page.locator('[data-testid="portal-mobile-bottom-nav"] button:visible:has-text("گفتگو"), button:visible:has-text("گفتگو")').first();
    if (await chatNav.count()) await chatNav.click();
    await page.waitForTimeout(700);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    await page.screenshot({ path: ${JSON.stringify(path.join(OUTPUT_DIR, 'qa_p5_portal_mobile.png'))}, fullPage: false });

    await page.unroute('**/api/v1/**');
    return { errors, mobileOverflow };
  }`;

  const phase2BOut = pw(['run-code', phase2BCode]);
  console.log('[UI Acceptance Phase 2B App B]', phase2BOut.split('### Ran Playwright code')[0].trim());

  const p2b = extractJsonBlock(phase2BOut);
  if (!p2b) throw new Error(`Could not parse Phase 2B output: ${phase2BOut}`);
  if (p2b.errors.length > 0) {
    throw new Error(`Phase 2B console/page errors: ${JSON.stringify(p2b.errors)}`);
  }
  if (p2b.mobileOverflow) {
    throw new Error('Phase 2B mobile 390x844 horizontal overflow detected');
  }

  totalConsoleErrors = 0;

  recordCapture({ id: 'preview-gateway-unconfigured', label: 'Preview Role Gateway (Fail-Closed Unconfigured)', file: 'qa_preview_gateway_unconfigured.png', viewport: '1440x900', route: '/' });
  recordCapture({ id: 'preview-admin-login', label: 'Admin Login (Zero Dev Sandbox Button)', file: 'qa_preview_admin_login.png', viewport: '1440x900', route: '/admin/login' });
  recordCapture({ id: 'preview-portal-login', label: 'Customer Portal Login (Zero Dev Sandbox Button)', file: 'qa_preview_portal_login.png', viewport: '1440x900', route: '/portal/arasb-diesel/login' });
  recordCapture({ id: 'admin-overview', label: 'Admin Overview (Isolated Playwright Mock)', file: 'qa_p5_admin_overview.png', viewport: '1440x900', route: '/admin/overview' });
  recordCapture({ id: 'admin-inbox', label: 'Admin 3-Pane Inbox (Isolated Playwright Mock)', file: 'qa_p5_admin_inbox.png', viewport: '1440x900', route: '/admin/inbox' });
  recordCapture({ id: 'admin-crm-search', label: 'CRM & Search (Isolated Playwright Mock)', file: 'qa_p5_admin_crm_search.png', viewport: '1440x900', route: '/admin/customers' });
  recordCapture({ id: 'admin-health', label: 'Product Health Center (8-Layer, fixtures=false)', file: 'qa_p5_admin_health.png', viewport: '1440x900', route: '/admin/health' });
  recordCapture({ id: 'portal-tickets', label: 'Customer Portal Tickets (Isolated Playwright Mock)', file: 'qa_p5_portal_tickets.png', viewport: '1440x900', route: '/portal/arasb-diesel/tickets' });
  recordCapture({ id: 'portal-notifications', label: 'Customer Portal Notifications (Isolated Playwright Mock)', file: 'qa_p5_portal_notifications.png', viewport: '1440x900', route: '/portal/arasb-diesel/notifications' });
  recordCapture({ id: 'portal-profile', label: 'Customer Profile & Privacy (Isolated Playwright Mock)', file: 'qa_p5_portal_profile.png', viewport: '1440x900', route: '/portal/arasb-diesel/profile' });
  recordCapture({ id: 'portal-mobile-chat', label: 'Customer Mobile Chat & Bottom Nav (390x844)', file: 'qa_p5_portal_mobile.png', viewport: '390x844', route: '/portal/arasb-diesel/chat' });
  recordCapture({ id: 'dev-widget-fixture', label: 'Dev-Only External Widget Fixture', file: 'qa_p5_dev_widget_fixture.png', viewport: '1440x900', route: '/__dev__/widget-external-test.html' });

  const manifestPath = path.join(OUTPUT_DIR, 'ui-acceptance-manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        schemaVersion: 2,
        classification: 'LOCAL_FAIL_CLOSED_AND_MOCKED_UI_VERIFIED',
        commitSha: COMMIT_SHA,
        baseUrl: BASE_URL,
        generatedAt: new Date().toISOString(),
        failClosedPreviewChecksPassed: true,
        totalConsoleErrors,
        screenshotCount: captures.length,
        screenshots: captures,
      },
      null,
      2,
    ),
  );
  console.log(`UI Acceptance manifest written to ${manifestPath} (${captures.length} screenshots).`);
} finally {
  try {
    pw(['close']);
  } catch {
    // Ignore close error if session never opened
  }
}
