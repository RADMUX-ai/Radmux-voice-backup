# RADMUX AI — Canonical Vercel Production Environment Variable Contract

**Status:** Authoritative Environment Contract (Supersedes Phase 0 audits and prior Staging project assumptions)  
**Production Target:** Vercel (`radmux-voice-backup`) + Supabase Production (`radmux-platform` / `elsnfkftiyxutdcsswee`) + Firebase Authentication (`gen-lang-client-0822250250`)  
**Preview Environment:** Google AI Studio Preview (code & UI verification only — strictly separated from Production secrets)

---

## 1. Strict Preview vs Production Boundary Policy

1. **No Hosted Supabase Staging Project:** RADMUX does **not** provision a second hosted Supabase Staging project at this stage. Engineering prepares the existing Production architecture directly while enforcing strict separation between Preview and Production.
2. **Google AI Studio Preview Rules:**
   - Preview MUST boot cleanly **without** Production Supabase, Firebase Admin private key, Gemini, worker, or webhook secrets.
   - Server Sandbox (`RADMUX_ENABLE_V1_SANDBOX`) and client Sandbox header (`VITE_ENABLE_SANDBOX_HEADER`) remain **`false`** by default.
   - Client-side sample fixtures (`demoFixturesEnabled`) initialize to **`false`** by default, even in Vite dev/preview mode.
   - Database-backed routes (`/api/v1/public/tenant`, `/api/v1/dashboard/metrics`, `/api/v1/portal/*`, etc.) fail closed with HTTP `503 V1_STORAGE_UNAVAILABLE`, unknown routes return HTTP `404 ENDPOINT_NOT_FOUND`, and `GET /api/v1/diagnostics/env` reports `dataMode: "unconfigured"` with zero leaked secrets.
   - `.env.example` keeps Production cloud secrets commented out so Google AI Studio never prompts developers to paste Production credentials into Preview.
3. **Vercel Production Rules:**
   - All Production secrets are configured exclusively in Vercel Project Environment Variables (Production scope).
   - Never copy Production credentials into Google AI Studio Preview, `.env.example`, client code, or Git commits.
   - Firestore is prohibited by **ADR-0002**. PostgreSQL/Supabase is the sole operational database; Firebase is used strictly for Authentication.

---

## 2. Forbidden Client-Exposed (`VITE_` / `NEXT_PUBLIC_`) Variables

The following secret classes MUST **NEVER** be prefixed with `VITE_` or `NEXT_PUBLIC_` or bundled into `dist/`:

- `SUPABASE_SERVICE_ROLE_KEY` (or any `sb_secret_*` key)
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY` (or any `BEGIN PRIVATE KEY` PEM block)
- `GEMINI_API_KEY`
- `RADMUX_FIRST_OWNER_PROVISIONING_SECRET`
- `RADMUX_WORKER_SECRET` / `CRON_SECRET`
- `RADMUX_WEBHOOK_ENCRYPTION_KEY`
- `SESSION_ENCRYPTION_KEY`

CI enforces automated bundle secret scans over `dist/` on every run.

---

## 3. Complete Repository-Verified Environment Variable Inventory

### 3.1 Runtime, Host & Sandbox Controls

| Variable | Scope | Required / Optional | Primary Consumers | Expected Format | Preview Need | Vercel Production Need | Verification Rule |
|---|---|---|---|---|---|---|---|
| `NODE_ENV` | Server | Platform-set | `server/v1/domain-repository.ts`, `server/config/env-diagnostics.ts`, `vite.config.ts` | `development` \| `test` \| `production` | Managed (`development`) | Managed (`production`) | `GET /api/v1/diagnostics/env` → `runtimeEnvironment.isProduction === true` in Production |
| `APP_URL` | Server | Optional (recommended in Prod) | `server/config/env-diagnostics.ts`, `server/v1/domain-repository.ts` | HTTPS origin (`https://...`) | Not required | Recommended | `runtimeEnvironment.appUrlConfigured === true` |
| `RADMUX_ENABLE_V1_SANDBOX` | Server | Optional (fail-closed) | `server/v1/domain-repository.ts`, `server/v1/api-router.ts` | `'false'` (only `'true'` in explicit local non-prod tests) | **`false`** | **Must NEVER be `'true'`** (hard-blocked when `NODE_ENV=production`) | `diagnostics.sandboxEnabled === false` and `sandboxPolicy === 'disabled_fail_closed'` |
| `VITE_ENABLE_SANDBOX_HEADER` | Client (`VITE_`) | Optional (fail-closed) | `src/lib/api/v1-client.ts`, `src/features/auth/BusinessLoginPage.tsx`, `src/features/auth/CustomerLoginPage.tsx` | `'false'` | **`false`** | **Must NEVER be `'true'`** (hard-blocked when `!import.meta.env.DEV`) | No `x-radmux-dev-sandbox` header sent; sandbox login buttons absent from DOM |
| `RADMUX_DEV_ALLOWED_HOSTS` | Server (Vite dev only) | Optional | `vite.config.ts` | Comma-separated exact hostnames (no wildcards) | Optional (local dev only) | Unused in Production | Checked against exact hostname allowlist; `allowedHosts: true` forbidden |
| `RADMUX_DEFAULT_TENANT_ID` | Server | Optional | `server/v1/api-router.ts` | UUID v4 | Not required | Leave unset for multi-tenant deployments | Only used if single-tenant host fallback is intentionally configured |

### 3.2 Operational Database & Storage — Supabase PostgreSQL

| Variable | Scope | Required / Optional | Primary Consumers | Expected Format | Preview Need | Vercel Production Need | Verification Rule |
|---|---|---|---|---|---|---|---|
| `SUPABASE_URL` | Server-only | **Required (Prod)** | `server/supabase/config-validator.ts`, `server/supabase/admin-client.ts`, `server/v1/domain-repository.ts`, `server/config/env-diagnostics.ts`, `server/workers/*` | Valid `https://<project-ref>.supabase.co` URL (rejects placeholders and non-local `http://`) | **Do NOT set** | **Required** | `diagnostics.supabaseDatabase.configured === true` and live HEAD probe returns HTTP 2xx (`LIVE_VERIFIED`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | **Required (Prod)** | `server/supabase/config-validator.ts`, `server/supabase/admin-client.ts`, `server/v1/domain-repository.ts`, `server/workers/*` | Supabase secret/service-role key (non-placeholder) | **Do NOT set** | **Required** | Same-length key rotation invalidates SHA-256 repo cache; never exposed in responses or `dist/` |
| `VITE_SUPABASE_URL` | Client-public (`VITE_`) | Optional (Prod browser RLS probes) | `src/lib/supabase/client.ts`, `server/config/env-diagnostics.ts` | Valid `https://<project-ref>.supabase.co` URL | **Do NOT set** | Optional / Recommended for browser RLS probe | `diagnostics.publicSupabaseClient.urlConfigured === true` (boolean only; URL never echoed by server diagnostics) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Client-public (`VITE_`) | Optional (Prod browser RLS probes) | `src/lib/supabase/client.ts`, `server/config/env-diagnostics.ts` | Supabase publishable (`sb_publishable_*`) or anon key (RLS enforced) | **Do NOT set** | Optional / Recommended for browser RLS probe | `diagnostics.publicSupabaseClient.publishableKeyConfigured === true`; never a service-role/secret key |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client-public compatibility aliases | Optional | `src/lib/supabase/client.ts`, `server/config/env-diagnostics.ts` | Same as `VITE_SUPABASE_*` | **Do NOT set** | Optional fallback aliases only | Recognized in diagnostics boolean checks without leaking values |

### 3.3 Identity & Authentication — Firebase Authentication (Auth Only, Zero Firestore)

| Variable | Scope | Required / Optional | Primary Consumers | Expected Format | Preview Need | Vercel Production Need | Verification Rule |
|---|---|---|---|---|---|---|---|
| `FIREBASE_PROJECT_ID` | Server-only | **Required (Prod)** | `server/auth/firebase-admin.ts`, `server/auth/verify-token.ts`, `server/auth/firebase-custom-claims.ts`, `server/workers/privacy-deletion-worker.ts`, `server/config/env-diagnostics.ts` | Exact project ID: `gen-lang-client-0822250250` | Not required | **Required** | Enables Firebase ID token JWKS verification; alone yields `PARTIAL` until Admin service account vars are also present |
| `FIREBASE_PROJECT_NUMBER` | Server-only | Optional (App Check) | `server/auth/verify-app-check.ts` | Numeric Firebase project number (6–20 digits) | Not required | Required only when enforcement is enabled | Must match the Firebase project number used in App Check JWT issuer/audience |
| `FIREBASE_APP_ID` | Server-only | Optional (App Check) | `server/auth/verify-app-check.ts` | Exact Firebase Web App ID (`1:<project-number>:web:<app-id>`) | Not required | Required only when enforcement is enabled | Must match the Web App registered with Firebase App Check; server-side pin for verified tokens |
| `FIREBASE_CLIENT_EMAIL` | Server-only | **Required (Prod)** | `server/auth/firebase-admin.ts`, `server/auth/firebase-custom-claims.ts`, `server/workers/privacy-deletion-worker.ts`, `server/config/env-diagnostics.ts` | `<name>@gen-lang-client-0822250250.iam.gserviceaccount.com` | **Do NOT set** | **Required** | Required for server-side Supabase bridge Custom Claims (`role: "authenticated"`) and privacy account deletion |
| `FIREBASE_PRIVATE_KEY` | Server-only | **Required (Prod)** | `server/auth/firebase-admin.ts`, `server/auth/firebase-custom-claims.ts`, `server/workers/privacy-deletion-worker.ts`, `server/config/env-diagnostics.ts` | PKCS#8 PEM (`-----BEGIN PRIVATE KEY-----\n...` with `\n` escapes supported) | **Do NOT set** | **Required** | Never logged; presence yields `CONFIGURED_UNVERIFIED` until live login & claim issuance are tested |
| `FIREBASE_APP_CHECK_ENFORCED` | Server-only | Optional | `server/auth/verify-app-check.ts` | `'false'` \| `'true'` | Not required | `'false'` until App Check is enabled & verified | When `'true'`, requires valid `X-Firebase-AppCheck` token |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MEASUREMENT_ID` | Client-public (`VITE_`) | Optional overrides | `src/lib/firebase/client.ts` | Public Firebase Web App config values | Optional (defaults to `firebase-applet-config.json`) | Optional (defaults to `firebase-applet-config.json`) | Must match Firebase project `gen-lang-client-0822250250` |
| `VITE_APP_CHECK_SITE_KEY` | Client-public (`VITE_`) | Optional | `src/lib/firebase/client.ts` | reCAPTCHA v3 site key (the current client provider is `ReCaptchaV3Provider`) | Not required | Optional (only when App Check is enabled) | Browser-public site key only |

### 3.4 AI Orchestration, Embeddings & Persian Gemini Live Voice

| Variable | Scope | Required / Optional | Primary Consumers | Expected Format | Preview Need | Vercel Production Need | Verification Rule |
|---|---|---|---|---|---|---|---|
| `GEMINI_API_KEY` | Server-only | **Required (Prod)** | `server/v1/ai-orchestrator.ts`, `server/v1/gemini-live.ts`, `server/v1/domain-repository.ts`, `server/config/env-diagnostics.ts` | Valid Google Gemini API key (non-placeholder; rejects `MY_GEMINI_API_KEY`) | **Do NOT set** | **Required** | Presence yields `CONFIGURED_UNVERIFIED` (never `LIVE_VERIFIED` without real text/live token verification) |
| `GEMINI_LIVE_MODEL` | Server-only | Optional (defaulted) | `server/v1/gemini-live.ts`, `server/config/env-diagnostics.ts` | Allowlisted model (default: `gemini-3.1-flash-live-preview`) | Not required (default used) | Recommended explicit `gemini-3.1-flash-live-preview` | Invalid/retired models are rejected fail-closed (`GEMINI_LIVE_MODEL_INVALID`) |
| `GEMINI_TEXT_MODEL` | Server-only | Optional (defaulted) | `server/v1/ai-orchestrator.ts`, `server/config/env-diagnostics.ts` | Gemini text model ID (default: `gemini-3.8-flash`) | Not required | Optional | Validated in `diagnostics.geminiAi.textModel` |
`GEMINI_EMBEDDING_MODEL` is not an active runtime variable. The production RAG pipeline pins `gemini-embedding-2` and 1536 dimensions in `server/v1/rag-pipeline.ts`; diagnostics report this fixed implementation model. Do not add an environment override unless the embedding pipeline and vector-space migrations are changed together.

### 3.5 Operational Security, Webhooks & Background Workers

| Variable | Scope | Required / Optional | Primary Consumers | Expected Format | Preview Need | Vercel Production Need | Verification Rule |
|---|---|---|---|---|---|---|---|
| `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` | Server-only | **Required for one-time initial owner setup** | `server/v1/api-router.ts`, `server/supabase/admin-client.ts` | High-entropy random secret (32+ chars) | **Do NOT set** | Required only while allowlisted onboarding claim is enabled, or for trusted operator provisioning | Never sent to browser; the allowlisted onboarding route checks server-side presence and exact email/tenant allowlist before invoking the service-role RPC; remove/rotate after first owner is verified |
| `RADMUX_FIRST_OWNER_TENANT_SLUG` | Server-only allowlist config | **One-time only** | `server/v1/api-router.ts` | Exact existing tenant slug; `arasb-diesel` for this bootstrap | **Do NOT set** | Set temporarily to `arasb-diesel` only after explicit project-owner approval | Must match the submitted slug exactly; server reads the existing tenant and never creates a duplicate; remove immediately after first-owner provisioning |
| `RADMUX_FIRST_OWNER_EMAIL` | Server-only identity allowlist | **One-time only** | `server/v1/api-router.ts` | Exact lower-case verified Firebase email | **Do NOT set** | Set temporarily to `radmuxai@gmail.com` for approved first owner | Must match Firebase-verified email exactly and `email_verified=true`; wrong email receives 403; remove immediately after first-owner provisioning |
| `RADMUX_WORKER_SECRET` | Server-only | **Required (Prod workers)** | `server/v1/api-router.ts` (`/api/v1/internal/workers/*`), `server/config/env-diagnostics.ts` | High-entropy random secret (32+ chars) | **Do NOT set** | **Required** | Authorizes `/api/v1/internal/workers/privacy-deletions` and `/api/v1/internal/workers/webhooks`; scheduler execution remains `NOT_TESTED` until Cron runs |
| `CRON_SECRET` | Server-only | Optional fallback | `server/v1/api-router.ts`, `server/config/env-diagnostics.ts` | Vercel Cron secret (32+ chars) | **Do NOT set** | Optional (used only when `RADMUX_WORKER_SECRET` is unset) | Never treat presence as verified scheduler execution |
| `RADMUX_WEBHOOK_ENCRYPTION_KEY` | Server-only | **Required (Prod webhooks)** | `server/v1/domain-repository.ts`, `server/workers/webhook-dispatcher.ts`, `server/config/env-diagnostics.ts` | 32-byte key (64 hex chars or 32-byte base64) for AES-256-GCM | **Do NOT set** | **Required** | Encrypts tenant outbound webhook signing secrets at rest |
| `RADMUX_WEBHOOK_ALLOWED_HOSTS` | Server-only | Optional (recommended in Prod) | `server/v1/domain-repository.ts`, `server/workers/webhook-dispatcher.ts` | Comma-separated exact hostnames or parent domains | Not required | Recommended | Enforces egress SSRF allowlist in addition to DNS/private-IP blocking |
| `SESSION_ENCRYPTION_KEY` | Server-only | Optional | `server/config/env-diagnostics.ts` | 32-byte random key | **Do NOT set** | Optional | Reported strictly as boolean in `diagnostics.workerScheduling.sessionEncryptionKeyConfigured` |

---

## 4. Production Readiness Verification Checklist (Post-Vercel Secret Entry)

1. Call `GET https://<prod-domain>/api/v1/diagnostics/env` and verify:
   - `runtimeEnvironment.isProduction === true`
   - `sandboxEnabled === false` and `sandboxPolicy === "disabled_fail_closed"`
   - `selectedRepositoryType === "SupabaseV1DomainRepository"` and `dataMode === "live_supabase"`
   - `databaseHealth.status === "healthy"` and `databaseHealth.verificationStatus === "LIVE_VERIFIED"`
   - `storageAvailability.status === "healthy"` (bucket probe `PARTIAL`; execute real signed upload/download test to verify full storage workflow)
   - Zero raw secrets, keys, private keys, or internal URLs appear anywhere in the JSON response.
2. Execute live two-account verification (Business Owner + Customer Portal), persistent conversation/ticket/knowledge workflows, and real Persian Gemini Live ephemeral token + WebSocket test before upgrading any `CONFIGURED_UNVERIFIED` provider to `LIVE_VERIFIED`.
