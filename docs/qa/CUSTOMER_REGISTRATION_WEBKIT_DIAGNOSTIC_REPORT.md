# RADMUX AI — P0 Public Tenant Gateway & Customer Registration WebKit/Safari Diagnostic Report

**Scope:** Remediation of Issue A (Public Tenant Gateway Response) and Issue B (Customer Registration WebKit/Safari `The string did not match the expected pattern` error) following GitHub `main` SHA `062a07dd459fdb49d05110ec429729a76df9d81c`.

**Privacy & Secret Redaction Policy:** This report contains zero emails, passwords, Firebase UIDs, ID tokens, Authorization headers, API keys, service-role keys, private URLs, or personal request payloads.

---

## 1. Issue A — Public Tenant Gateway (`GET /api/v1/public/tenant?slug=arasb-diesel`)

### Empirical Request/Response Comparison

| Dimension | Local Vite Middleware (`http://127.0.0.1:3000`) | External AI Studio Cloud Run Proxy (No Session Cookie / iOS Safari ITP) |
| :--- | :--- | :--- |
| **Canonical Request** | `GET /api/v1/public/tenant?slug=arasb-diesel` | `GET /api/v1/public/tenant?slug=arasb-diesel` |
| **Vite Middleware Reached?** | **Yes** | **No** (intercepted upstream before container) |
| **`evaluateV1ApiRequest` Executed?** | **Yes** | **No** |
| **Response Origin** | `radmux-v1-router` (`X-Radmux-Api-Origin: radmux-v1-router`) | `upstream_proxy_or_unknown` (AI Studio Cloud Run auth gateway) |
| **HTTP Status** | `503 Service Unavailable` | `302 Found` (followed to HTML sign-in / error page in browser) |
| **Content-Type** | `application/json; charset=utf-8` | `text/html` |
| **Body Classification** | `valid_json` (`395 bytes`, `code: "V1_STORAGE_UNAVAILABLE"`) | `html_document` (`192 bytes` redirect HTML) |
| **UI Classification** | `backend_unconfigured` (`V1_STORAGE_UNAVAILABLE`) | `invalid_response` (`isHtmlProxyResponse: true`, `UPSTREAM_HTML_PROXY_RESPONSE`) |

### Obsolete / Unknown Route Proof
- `GET /api/v1/public/tenants/branding?slug=arasb-diesel` -> `HTTP 404 Not Found`, `Content-Type: application/json; charset=utf-8`, `X-Radmux-Api-Origin: radmux-v1-router`, `code: "ENDPOINT_NOT_FOUND"`.
- `GET /api/v1/nonexistent` -> `HTTP 404 Not Found`, `Content-Type: application/json; charset=utf-8`, `X-Radmux-Api-Origin: radmux-v1-router`, `code: "ENDPOINT_NOT_FOUND"`.

### Key Fixes Applied for Issue A
1. **`server/v1/api-router.ts`**: Emits `X-Radmux-Api-Origin: radmux-v1-router` and correlation header `X-Radmux-Request-Id` on every JSON response, with `Access-Control-Expose-Headers: X-Radmux-Api-Origin, X-Radmux-Request-Id`.
2. **`vite.config.ts`**: Guards async middleware dispatchers with `.catch(...)` returning structured JSON `500 INTERNAL_API_DISPATCH_ERROR` (`X-Radmux-Api-Origin: radmux-vite-middleware`) so unhandled rejections never leak HTML.
3. **`src/lib/api/v1-client.ts` & `src/lib/api/portal-diagnostics.ts`**: `fetchPublicTenantBranding()` uses `readSafeJsonApiResponse()` with `Accept: application/json`, `credentials: 'same-origin'`, `cache: 'no-store'`, and cleanly separates structured JSON `503 V1_STORAGE_UNAVAILABLE` (`backend_unconfigured`) from upstream HTML proxy responses (`UPSTREAM_HTML_PROXY_RESPONSE`), `404 TENANT_NOT_FOUND`, malformed JSON, and network errors.

---

## 2. Issue B — Customer Registration WebKit/Safari Failure (`The string did not match the expected pattern`)

### Root Causes Identified
1. **Unguarded `await res.json()` on Customer Portal Endpoints (`src/lib/api/v1-client.ts`):** `associateV1CustomerPortalAccount()` (`POST /api/v1/portal/auth/associate`), `fetchV1CustomerPortalOverview()`, `updateV1CustomerPortalProfile()`, and other `/api/v1/portal/*` helpers parsed responses via raw `await res.json()`. When iOS Safari / AI Studio Preview proxy returned an HTML document or empty body, WebKit's `Response.prototype.json()` threw `SyntaxError: The string did not match the expected pattern.` (unlike Chromium's `Unexpected token '<'`).
2. **Unsanitized HTTP Header Values (`src/lib/api/v1-client.ts`):** `buildCustomerPortalHeaders()` and `buildWorkspaceHeaders()` did not sanitize `tenantSlug`, `tenantId`, or token strings for ISO-8859-1 / CR-LF safety; WebKit's `Headers` / `fetch()` also throws `DOMException` / `SyntaxError: The string did not match the expected pattern.` on invalid header byte sequences.
3. **Raw `err.message` UI Propagation (`src/features/auth/CustomerLoginPage.tsx`):** Catch blocks passed raw `err instanceof Error ? err.message : ...` directly into UI error state.
4. **Unguarded Firebase Web Auth Initialization (`src/lib/firebase/client.ts`):** Six functions called `getFirebaseWebAuth()` outside `try/catch`, allowing initialization or WebKit storage/DOM exceptions to escape unclassified.

### Key Fixes Applied for Issue B
1. **Shared Safe Reader & Error Classifier (`src/lib/api/portal-diagnostics.ts`):**
   - `sanitizeAsciiHeaderValue()` enforces strict ASCII/ISO-8859-1 header hygiene without CR/LF.
   - `readSafeJsonApiResponse()` reads `response.text()` once and classifies `valid_json`, `html_document`, `empty_body`, `malformed_json`, and `non_json_text`.
   - `classifyCustomerAuthFailure()` maps every failure across 15 typed categories (`webkit_dom_syntax_error`, `html_proxy_response`, `backend_unconfigured_503`, `provider_unavailable_503`, `endpoint_not_found_404`, `invalid_json_response`, `fetch_network_failure`, `token_refresh_failure`, `firebase_auth_rejection`, `firebase_unauthorized_domain`, `firebase_popup_or_redirect_failure`, `firebase_initialization_failure`, `portal_association_failure`, `profile_update_failure`, `unknown_internal_failure`) into safe Persian copy + correlation ID (`ref=rmx-...`).
2. **Stage-Instrumented Registration Orchestrator (`src/features/auth/customer-registration-flow.ts`):**
   - Tracks `CUSTOMER_AUTH_INITIALIZATION` -> `FIREBASE_CREATE_ACCOUNT` / `FIREBASE_SIGN_IN` -> `FIREBASE_ID_TOKEN_REFRESH` -> `CUSTOMER_PORTAL_ASSOCIATE` -> `CUSTOMER_PROFILE_UPDATE` -> `CUSTOMER_SESSION_ESTABLISH` using strictly PII-free stage records.
   - `CustomerAuthFlightGuard` deduplicates concurrent submissions and Google redirect recovery.
   - Fail-closed: never establishes a customer session when token refresh, backend association, or profile consent update fails.
3. **Firebase Client Hardening (`src/lib/firebase/client.ts`):**
   - All `getFirebaseWebAuth()` / provider setup calls wrapped in `try/catch`.
   - WebKit/iOS iframe popup-restriction detection routes Google OAuth cleanly to redirect fallback.
   - Zero Firestore imports (ADR-0002 preserved).
4. **Customer Login/Registration UI (`src/features/auth/CustomerLoginPage.tsx`):**
   - Eliminated all raw `err.message` propagation and legacy `setErrorMsg()`.
   - Added auto-scroll (`scrollIntoView`) on `[data-testid="customer-auth-error-banner"]` so mobile users (390x844) immediately see classified Persian errors and safe diagnostic metadata (`stage`, `code`, `http`, `ref`) without manually scrolling back up.

---

## 3. Verification Truth Table (Updated After P0 Finalization & CI Recovery)

| Verification Surface | Status | Evidence |
| :--- | :--- | :--- |
| **Local HTTP (`GET /api/v1/public/tenant`, `POST /api/v1/portal/auth/associate`, 404 routes)** | `VERIFIED_LOCAL` | Live local HTTP checks verified `503 application/json` (`V1_STORAGE_UNAVAILABLE`) + `X-Radmux-Api-Origin: radmux-v1-router` + echoed `X-Radmux-Request-Id`, `404 ENDPOINT_NOT_FOUND` on obsolete routes. |
| **Structured Browser Bundle Secret Scanner (`scripts/scan-browser-bundle-secrets.mjs`)** | `VERIFIED_LOCAL` | Rebuilt `dist/assets` scanned: `2 file(s) scanned; 0 secret leaks (4 verified safe redaction identifier occurrence(s))`. All 5 isolated `os.tmpdir()` negative tests reject synthetic PEM keys, `sb_secret_*`, env-value injections, `service_role` JWTs, and non-redaction env-name leaks. Zero fixtures in `dist/` or repo. |
| **Unit & 18-Scenario P0 Regression Suite (`bun test` + `tsx --test`)** | `VERIFIED_LOCAL` | **220 passed, 2 skipped (live Supabase opt-in), 0 failed across 44 test files**; includes all 18 WebKit/registration/gateway/Request-ID/Firebase-init/minimal-PII scenarios, 5 secret-scanner tests, and 10 Firebase client hardening tests. |
| **Headless Chromium Browser Registration Acceptance (`scripts/verify-customer-registration-browser.mjs --browser=chromium`)** | `VERIFIED_LOCAL` | Passed unmocked HTTP 503 checks + all 6 real `CustomerLoginPage` mobile (`390x844`) registration form scenarios (Firebase rejection, token refresh failure, live unmocked 503 JSON, HTML proxy `200 text/html`, malformed JSON, controlled full success -> `/portal/arasb-diesel/chat`) with 0 forbidden PII/sandbox headers, 0 unexpected console/page errors, 0 horizontal overflow, and visually verified mobile screenshots. |
| **Headless Chromium Full UI Acceptance (`scripts/verify-ui-acceptance.mjs`)** | `VERIFIED_LOCAL` | Passed Phase 1 unmocked Preview gateway (`backend_unconfigured` / `V1_STORAGE_UNAVAILABLE`), zero sandbox buttons, and Phase 2 App A & App B checks (12 screenshots, 0 console/page errors). |
| **Playwright WebKit Runtime** | `NOT_TESTED` (local) / `CI_WORKFLOW_ADDED` | Container `/ms-playwright` includes only `chromium_headless_shell`; WebKit binary is not installed locally. Dedicated `webkit-registration-acceptance` GitHub Actions job (`ubuntu-24.04`, `playwright@1.51.1 install webkit --with-deps`) added to `.github/workflows/u0-2-remediation.yml` to run `scripts/verify-customer-registration-browser.mjs --browser=webkit` on push/PR. |
| **Real iOS Safari Device / AI Studio Preview Authenticated Session** | `NOT_TESTED` | Requires real iPhone/iPad Safari testing after syncing to GitHub `main` and opening the authenticated Preview or Vercel deployment. |
| **Production Supabase / Vercel Production Deploy** | `NOT_TESTED` | Intentionally untouched per safety boundaries (zero Production credentials, migrations, seeds, or test users). |

---

## 4. P0 Finalization & CI Recovery Summary (Post-Run #465)

1. **CI Secret Scanner False Positive Fixed (`scripts/scan-browser-bundle-secrets.mjs`, `.github/workflows/u0-2-remediation.yml`):**
   - Replaced blunt `grep` on `dist/assets` with a structured scanner that unconditionally blocks real credential material (PEM private keys, `sb_secret_*`, `"private_key"` JSON blocks, env-value injections, Gemini key literals, embedded `service_role` JWTs) while allowlisting server-only env-var names *only* inside verified safe client-side redaction regexes/guards.
   - Added isolated `os.tmpdir()` negative test suite (`server/config/browser-bundle-secret-scanner.test.ts`).
2. **Explicit P0 & Scanner CI Steps Added (`.github/workflows/u0-2-remediation.yml`):**
   - Added named steps running `server/config/customer-registration-webkit-remediation.test.ts`, `server/config/preview-connectivity-remediation.test.ts`, and `server/config/browser-bundle-secret-scanner.test.ts`.
   - Added Chromium registration acceptance to `ui-acceptance-artifacts` and a dedicated `webkit-registration-acceptance` CI job.
3. **Global Request-ID & Origin Propagation (`server/v1/api-router.ts`, `api/v1/router.ts`, `vite.config.ts`):**
   - Added `finalizeV1JsonResponse()` so every JSON response (success and error) carries `X-Radmux-Api-Origin: radmux-v1-router`, `X-Radmux-Request-Id`, `Cache-Control: no-store, max-age=0`, and `X-Content-Type-Options: nosniff` while preserving CORS headers and SSE/stream safety (`headersSent`/`writableEnded` guards).
4. **Firebase Init Attribution & Client Hardening (`src/lib/firebase/client.ts`, `src/features/auth/customer-registration-flow.ts`):**
   - Added `ensureFirebaseWebAuthInitialized()` so `CUSTOMER_AUTH_INITIALIZATION` is only marked `succeeded` after real initialization completes and init errors are attributed to `CUSTOMER_AUTH_INITIALIZATION`.
   - Hardened `signOutFirebaseUser()` and `subscribeToFirebaseAuthState()` with typed results and error boundaries.
5. **Minimal PII Headers & Strict Bearer Token Validation (`src/lib/api/v1-client.ts`, `src/features/auth/customer-registration-flow.ts`, `server/v1/api-router.ts`):**
   - Removed PII header duplication (`x-radmux-portal-name`, `x-radmux-portal-phone`, `x-radmux-portal-company`, `x-radmux-portal-email`) from Bearer-authenticated requests (profile data travels in the JSON body; claim token and controlled Sandbox remain supported).
   - Added `validateStrictBearerToken()` to reject CR/LF, control characters, whitespace, or non-ASCII characters in `Authorization` tokens (`INVALID_AUTHORIZATION_TOKEN`) instead of silently rewriting them.

