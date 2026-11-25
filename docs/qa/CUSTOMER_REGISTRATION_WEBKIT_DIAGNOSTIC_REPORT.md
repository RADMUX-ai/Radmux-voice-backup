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
   - `classifyCustomerAuthFailure()` maps every failure across 14 typed categories (`webkit_dom_syntax_error`, `html_proxy_response`, `backend_unconfigured_503`, `endpoint_not_found_404`, `invalid_json_response`, `fetch_network_failure`, `token_refresh_failure`, `firebase_auth_rejection`, `firebase_unauthorized_domain`, `firebase_popup_or_redirect_failure`, `firebase_initialization_failure`, `portal_association_failure`, `profile_update_failure`, `unknown_internal_failure`) into safe Persian copy + correlation ID (`ref=rmx-...`).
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

## 3. Verification Truth Table

| Verification Surface | Status | Evidence |
| :--- | :--- | :--- |
| **Local HTTP (`GET /api/v1/public/tenant`, `POST /api/v1/portal/auth/associate`, 404 routes)** | `VERIFIED_LOCAL` | Live `curl -i` verified `503 application/json` (`V1_STORAGE_UNAVAILABLE`) + `X-Radmux-Api-Origin: radmux-v1-router`, `404 ENDPOINT_NOT_FOUND` on obsolete routes. |
| **Unit & 16-Scenario Regression Suite (`bun test` + `tsx --test`)** | `VERIFIED_LOCAL` | 213 passed, 2 skipped (live Supabase opt-in), 0 failed across 43 test files; includes all 16 WebKit/registration/gateway scenarios. |
| **Headless Chromium Browser Verification (`playwright-cli`, Desktop 1440x900 & Mobile 390x844)** | `VERIFIED_LOCAL` | Passed Phase 1 unmocked Preview gateway (`backend_unconfigured` / `V1_STORAGE_UNAVAILABLE`), Phase 2 App A & App B acceptance, plus Mobile 390x844 registration error (live 503 JSON + simulated HTML proxy) and controlled success -> `/portal/arasb-diesel/chat`. |
| **Playwright WebKit Runtime** | `NOT_TESTED` | Container `/ms-playwright` includes only `chromium_headless_shell`; WebKit binary is not installed and container rules prohibit installing browsers. |
| **Real iOS Safari Device / AI Studio Preview Authenticated Session** | `NOT_TESTED` | Requires real iPhone/iPad Safari testing after syncing to GitHub `main` and opening the authenticated Preview or Vercel deployment. |
| **Production Supabase / Vercel Production Deploy** | `NOT_TESTED` | Intentionally untouched per safety boundaries (zero Production credentials, migrations, seeds, or test users). |
