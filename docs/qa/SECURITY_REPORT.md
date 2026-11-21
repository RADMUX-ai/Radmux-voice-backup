# RADMUX AI — V1 Security, Privacy & Isolation Verification Report

**Last Updated:** 2026-11-21 (Post-Handoff Hardening Pass)
**ADR-0002 Compliance:** Verified **ZERO Firestore imports** across `src/`, `server/`, and `api/`.

---

## 1. Strict Security Evidence Classification (Priority 3)

RADMUX strictly separates security evidence by execution layer. In-memory or sandbox tests **never** substitute for PostgreSQL RLS or live cloud verification:

| Evidence Category | Execution Target | Suites / Artifacts | Current Status |
| :--- | :--- | :--- | :--- |
| **1. Local Unit Safety Guards** | Pure TypeScript / Fail-Closed Validators | `server/v1/live-supabase-staging-rls.test.ts` (guards), `server/auth/verify-app-check.test.ts`, `src/lib/supabase/client.test.ts` | **PASS (Local)** |
| **2. Local Sandbox / In-Memory API Regression** | `InMemoryV1DomainRepository` + `SANDBOX_ENV` + `evaluateV1ApiRequest` | `server/v1/v1-release-workflows-and-security.test.ts` (10/10), `cross-tenant-security.test.ts`, `customer-privacy-isolation.test.ts`, `widget-security.test.ts` | **PASS (Local — NOT PostgreSQL RLS)** |
| **3. Local Cryptographic RS256 Auth/Bootstrap Contract** | Real WebCrypto RS256 JWKS + `evaluateBootstrapRequest` + `evaluateIdentityMeRequest` + `evaluateV1ApiRequest` (`RADMUX_ENABLE_V1_SANDBOX=false`) | `server/v1/first-owner-bootstrap-lifecycle.test.ts`, `server/auth/u0_2_identity_rbac.test.ts`, `server/v1/auth-and-membership.test.ts` | **PASS (Local Contract — Live Firebase/Supabase BLOCKED)** |
| **4. Isolated Local PostgreSQL 17 CI Replay** | Ephemeral Docker PG17 (`supabase db reset` + `0002`–`0017` SQL + `supabase db lint`) | `.github/workflows/u0-2-remediation.yml` | **PRIOR BASELINE PASS (`194af077...`); PENDING CI RUN ON LATEST MAIN COMMIT** |
| **5. Live Staging Supabase PostgreSQL RLS & Storage** | Authorized non-production Staging Supabase (`RADMUX_LIVE_STAGING_RLS_TEST=true`, `RADMUX_STAGING_TARGET_ENV=staging`) | `server/v1/live-supabase-staging-rls.test.ts` (refuses Production targets) | **`ENVIRONMENT_UNVERIFIED` / SKIPPED (No Staging Creds in Sandbox)** |
| **6. Production Verification** | Live Commercial Production | Not authorized (`vercel.json` paused) | **BLOCKED / NOT EXECUTED** |

---

## 2. Local Sandbox / In-Memory API Security Regression Matrix (10 Controls)

Executed in `server/v1/v1-release-workflows-and-security.test.ts` (**`LOCAL_SANDBOX_API_REGRESSION`** — 10/10 PASS locally; proves application-layer HTTP authorization & sanitization only):

| # | Security Control | Expected Enforcement | Local Sandbox Result |
| :--- | :--- | :--- | :--- |
| **1** | Unauthenticated API access | `401` across protected Admin & Portal endpoints | **PASS (Local Sandbox)** |
| **2** | RBAC on Product Health & CRM Mutations | `support_agent`, `sales_agent`, `viewer` denied `403 PRODUCT_HEALTH_FORBIDDEN`; `tenant_owner`/`tenant_admin`/`operations_manager` allowed with 8-layer schema | **PASS (Local Sandbox)** |
| **3** | Cross-Tenant API Isolation | Tenant B blocked (`403`/`404`) from reading/mutating Tenant A conversations | **PASS (Local Sandbox)** |
| **4** | Cross-Customer Portal Isolation | Customer 102 blocked from listing/messaging/replying to Customer 101 conversations & tickets | **PASS (Local Sandbox)** |
| **5** | Zero Internal Note & Ticket Comment Leakage | `isInternalNote: true` messages and `internal_comment` ticket notes absent from `/api/v1/portal/*` | **PASS (Local Sandbox)** |
| **6** | Draft Knowledge Base Isolation | Unpublished `draft` KB documents never retrieved or cited in customer AI responses | **PASS (Local Sandbox)** |
| **7** | Public Widget Origin Allowlist & CORS | Disallowed origin rejected (`403`); allowlisted origin succeeds (`201`) with sanitized DTO | **PASS (Local Sandbox)** |
| **8** | Prompt Injection & `SRC-SHA-061` Price Guardrail | Adversarial override/pricing prompt blocked and grounded to official inquiry policy | **PASS (Local Sandbox)** |
| **9** | Fail-Closed Binary Knowledge Uploads | Disallowed `.exe` / `application/x-msdownload` rejected with `4xx` before storage persistence | **PASS (Local Sandbox)** |
| **10** | Customer Data Export & Privacy Erasure Request | `/api/v1/portal/account/export` returns bundle; `/api/v1/portal/account/deletion-request` queues deletion job | **PASS (Local Sandbox)** |

---

## 3. First-Owner Bootstrap Security Verification (Priority 4)

Verified locally via `server/v1/first-owner-bootstrap-lifecycle.test.ts` (**`LOCAL_CONTRACT_WITH_REAL_RS256_CRYPTO`** with `RADMUX_ENABLE_V1_SANDBOX=false`):
- Rejects forged / wrong-audience RS256 Firebase ID tokens (`401`).
- Enforces `409 AUTH_CLAIMS_REFRESH_REQUIRED` when `role: authenticated` bridge claim is missing; recovers cleanly from interrupted Identity Toolkit claim-provisioning failures (`503` without partial `app_users` rows -> retry succeeds).
- Rejects browser-supplied privilege fields (`role`, `is_owner`, `tenant_id`, `permissions`) with `403 CLIENT_IDENTITY_SPOOFING_REJECTED` (ADR-0005).
- Creates `app_users` idempotently (`created: true` then `created: false`) with **zero** default admin roles (`403 ACCESS_PENDING` until controlled privileged SQL provisioning per `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`).
- Verifies post-provisioning `tenant_owner` role & permissions, session recovery, logout (`401`) & re-login, and foreign-tenant denial (`403 TENANT_ACCESS_DENIED`).
- **Live Firebase + Live Supabase Owner Onboarding Status:** **`BLOCKED`** until Staging credentials are configured.

---

## 4. Production Asset Surface & Widget Key Audit (Priority 1)

- **Removed Dev/Test Exposure:** Deleted `public/widget-external-test.html` and relocated a neutral non-customer harness to `tests/fixtures/widget-external-host.html`, served strictly in Vite `configureServer` (`NODE_ENV !== 'production'`) at `/__dev__/widget-external-test.html`.
- **Verified Production `dist/` Output:** `dist/widget-external-test.html` is **ABSENT**; `dist/widget/radmux-loader.js` is **PRESENT**; `dist/assets/*.js` has **0** server secret identifiers (`SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_PRIVATE_KEY`, `GEMINI_API_KEY`, `RADMUX_WEBHOOK_SIGNING_SECRET`). CI check added in `.github/workflows/u0-2-remediation.yml`.
- **Widget Key `wdg_arasb_live_v1` Ownership Check:** Repo-wide grep confirms `wdg_arasb_live_v1` appears only in `InMemoryV1DomainRepository` sandbox seeds and unit test files (not in `supabase/migrations/`). Live remote `public.widget_installations` in `elsnfkftiyxutdcsswee` is `ENVIRONMENT_UNVERIFIED`; no key was revoked or rotated. If `wdg_arasb_live_v1` is later found active for a real customer in live DB, perform coordinated zero-downtime key rotation with that customer's explicit notice.
- **Additional Pre-Production Public Asset Observation:** Three historical Phase 0 `.zip` archives (`public/RADMUX_PHASE0_*.zip`, `public/RADMUX_U0_1_REMEDIATION_HANDOFF.zip`) and `public/assets/aistudio/` reference docs pre-date this pass and are still copied into `dist/`. Recommend relocating them out of `public/` before public production launch.

---

## 5. Residual Risks & Pending Cloud Security Gates

1. **Live Supabase Migration Reconciliation & RLS (`ENVIRONMENT_UNVERIFIED`):** Exact 6 pending migrations (`20261119030000`, `20261119040000`, `20261119050000`, `20261119060000`, `20261119070000`, `20261120000000`) have **not** been applied to `elsnfkftiyxutdcsswee`, and the 9 historical MCP timestamp entries (`20261118225317`–`20261118225413`) have **not** yet been reconciled. Execute `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` and then run `server/v1/live-supabase-staging-rls.test.ts` against an authorized Staging target.
2. **Production Sandbox Kill-Switch:** Ensure `RADMUX_ENABLE_V1_SANDBOX=false` (never `'true'`) in all Staging and Production deployments.
3. **Private Storage Bucket ACLs:** Verify `knowledge-documents` and `portal-attachments` deny anonymous access on live Staging Supabase via `live-supabase-staging-rls.test.ts`.
