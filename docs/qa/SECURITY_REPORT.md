# RADMUX AI — V1 Security, Privacy & Isolation Verification Report

**Last Updated:** 2026-11-25 (Live Production Security Reconciliation; Section 0A is authoritative)  
**Tested GitHub Commit Reference:** `d52a3994483c257d81aee993a5107e56da2a4d47` (GitHub Actions Run #392: `SUCCESS`)  
**ADR-0002 Compliance:** Verified **ZERO Firestore imports** across `src/`, `server/`, and `api/`.

## 0A. Current Live Production Security Snapshot — 2026-11-25

This section supersedes the earlier November 23 cloud counts. All SQL observations below were read-only.

### Identity, tenancy and public schema
- Supabase project elsnfkftiyxutdcsswee is Production (owner-confirmed), PostgreSQL 17.11 and ACTIVE_HEALTHY.
- 41 public tables were observed; all 41 have both RLS and FORCE RLS enabled.
- One tenant exists, but app_users = 0 and memberships = 0. No first owner has been provisioned in the live database.
- No customers, conversations, messages, tickets, AI runs, voice sessions or widget installations were present.

### Private operational state
- Three private tables now exist: private.privacy_deletion_jobs, private.quota_reservations and private.webhook_outbox_deliveries.
- All three currently have RLS disabled and FORCE RLS disabled. The direct-grant audit returned only the postgres role for those table privileges; no anon/authenticated/service_role direct table grants were observed.
- The final private operational table RLS/ACL migration remains pending. The durable voice-turn table and first-owner/voice-turn RPC family are not present.
- Do not mark this layer LIVE from the absence of direct grants alone; the pending migration and live behavioral tests are still required.

### Storage, extensions and advisors
- Private buckets knowledge-documents and portal-attachments exist; zero storage.objects rows were observed.
- vector 0.8.2 is installed; pg_cron is not installed.
- The live table/catalog audit flags a critical RLS-disabled issue on the three private operational tables; the project Health Advisor returned no health findings. Performance Advisor returned 52 informational unindexed-foreign-key findings.

### Migration risk
- Current inventory: 26 local migration files, 20 remote history rows, 12 server-generated timestamp mappings to reconcile, and exactly six genuinely pending migrations.
- The local migrations 20261119030000, 20261119040000 and 20261119050000 are already represented remotely as 20261125085333, 20261125085352 and 20261125085415. They must not be replayed.
- Six pending migrations: 20261119060000, 20261119070000, 20261120000000, 20261123000000, 20261123010000 and 20261125090000.
- The repair/dry-run procedure is documented in docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md. A complete backup and isolated restore are not yet proven, so no Production history repair or migration push was performed.

### Provider and deployment security
- Vercel Production contains sensitive records for GEMINI_API_KEY, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY, but the API returned metadata only with decrypted=false. Their values, formats and runtime validity are unverified. Do not describe them as empty or valid.
- Sensitive Production-only Vercel secrets RADMUX_WORKER_SECRET, RADMUX_WEBHOOK_ENCRYPTION_KEY and RADMUX_FIRST_OWNER_PROVISIONING_SECRET were provisioned on 2026-11-25 and verified present without decrypting values. CRON_SECRET is not configured because RADMUX_WORKER_SECRET is the preferred worker credential. External scheduler configuration and end-to-end worker invocation remain unverified.
- Production deployment remains on commit 4ee893b63db0c197744761f428c7db79168f1099; automatic Git deployments remain disabled and current main is not deployed.

### Production static-asset surface
- The old Production source commit includes internal AI Studio documents, the ARASB commercial-facts JSON and source corpus under public/assets/aistudio. The previous Vite config used the default public directory behavior. The Vercel project is SSO protected; direct anonymous retrieval was not independently established, so this is a verified build-artifact-surface risk, not a confirmed anonymous exploit.
- Main now includes a production public-asset allowlist that disables Vite automatic publicDir copying and excludes assets/aistudio/** plus ZIP archives while retaining the public widget loader. Unit and CI checks were added. This main-branch asset correction passed the current-main verification workflow (Run #449) but has not been deployed; the emitted artifact still requires inspection after the new deployment.

### Current decision

**Production Security / Release: NO-GO.** Public-table RLS is enabled and forced on all 41 tables, but three private operational tables still lack RLS, no first owner exists, Firebase/Gemini provider values remain unverified, external scheduling and worker execution remain unverified, six migrations and twelve history mappings remain open, the verified backup/restore gate is unmet, and Production still runs an older deployment.

## 0. Latest Verified Snapshot — 2026-11-23

- **Local code / CI:** `LOCAL_VERIFIED`. GitHub Actions [Run #392](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/45178797468) passed on SHA `d52a3994483c257d81aee993a5107e56da2a4d47`: 41/41 main verification steps and 11/11 UI-artifact steps.
- **Database verification:** clean PostgreSQL 17 replay of all 25 local migrations; SQL suites `0002`–`0018`; `supabase db lint --fail-on error` returned no schema errors.
- **UI verification:** 9 desktop/mobile acceptance screens captured with SHA-256 manifest; local browser evidence only, not a deployed production UI.
- **Remote Supabase:** `ENVIRONMENT_UNVERIFIED`; 41/41 public tables have RLS + FORCE RLS, two private Storage buckets exist, one private operational table is currently present, 17 remote migration rows remain recorded, and 8 local migrations are pending.
- **Private queues:** `private.privacy_deletion_jobs` currently has RLS disabled but no direct DML grants to API roles. New local migration #25 enables RLS on the four postgres-owned private operational tables with zero policies and no FORCE RLS; it is not applied to Cloud.
- **Advisor discrepancy:** table-list surfaced an RLS-disabled warning while the separate Security Advisor query returned no entries; catalog flags and ACLs were checked directly.
- **Production:** `NO-GO`. Vercel remains paused, current `main` is not the READY production deployment, and live Firebase/Gemini/Worker credentials plus Staging verification remain incomplete.


---

## 1. Strict Security Evidence Classification

RADMUX strictly classifies every security result as `LOCAL_VERIFIED`, `STAGING_VERIFIED`, `PRODUCTION_VERIFIED`, `BLOCKED`, or `NOT_TESTED`. Local or in-memory tests **never** substitute for live PostgreSQL RLS or live cloud verification:

| Evidence Category | Execution Target | Suites / Artifacts | Classification |
| :--- | :--- | :--- | :--- |
| **1. Vite Dev/Preview Host Security & `dist/` Hygiene** | `server/dev/vite-allowed-hosts.ts`, `vite.config.ts`, live HTTP on Dev (`3000`) & Preview (`4173`) | `server/dev/vite-allowed-hosts.test.ts`, live `curl` checks (`localhost`/`127.0.0.1`/exact AI Studio host `200`; random/malicious `.run.app` `403`; preview `/__dev__/*` `404`), `dist/` hygiene check | **`LOCAL_VERIFIED`** |
| **2. Local Unit Safety Guards (Staging RLS Gate)** | Fail-closed target validator (`elsnfkftiyxutdcsswee` prohibited, Project-Ref hostname pin, protected Staging flag, fail-hard `RADMUX_REQUIRE_LIVE_STAGING_RLS=true`) | `server/v1/live-supabase-staging-rls.test.ts` (guards) | **`LOCAL_VERIFIED`** |
| **3. Local Sandbox / In-Memory API Regression** | `InMemoryV1DomainRepository` + `SANDBOX_ENV` + `evaluateV1ApiRequest` | `server/v1/v1-release-workflows-and-security.test.ts` (10/10), `cross-tenant-security.test.ts`, `customer-privacy-isolation.test.ts`, `widget-security.test.ts` | **`LOCAL_VERIFIED`** *(NOT live PostgreSQL RLS)* |
| **4. Local RS256 Auth & Controlled First-Owner Provisioning Contract** | Real WebCrypto RS256 JWKS + `evaluateBootstrapRequest` + `evaluateIdentityMeRequest` + `provisionInitialTenantOwner` (`RADMUX_ENABLE_V1_SANDBOX=false`) + `FIRST_TENANT_OWNER_PROVISIONING_FA.md` SQL parity | `server/v1/first-owner-bootstrap-lifecycle.test.ts`, `server/identity/first-owner-provisioning.ts` | **`LOCAL_VERIFIED`** *(Live Firebase + Staging DB `BLOCKED`)* |
| **5. Isolated Local PostgreSQL 17 CI Replay** | Ephemeral Docker PG17 (25 migrations + `0002`–`0018` SQL + `supabase db lint`) | `.github/workflows/u0-2-remediation.yml`, Run #392 | **`LOCAL_VERIFIED`** *(41/41 main verification steps passed on tested SHA `d52a3994...`)* |
| **6. Live Staging Supabase PostgreSQL RLS, Customer Ownership, Storage & RPCs** | Dedicated approved Staging Supabase project (NOT `elsnfkftiyxutdcsswee`, NOT Production) with positive + negative controls & mandatory cleanup | `server/v1/live-supabase-staging-rls.test.ts`, `.github/workflows/staging-live-verification.yml` | **`BLOCKED`** *(No approved isolated Staging Supabase project provisioned yet)* |
| **7. Production Verification** | Live Commercial Production (`vercel.json` paused) | Not authorized | **`NOT_TESTED` / `BLOCKED`** |

---

## 2. Vite Dev & Preview Host Allowlist Security Fix (Priority 1)

- **Removed Unrestricted Host Bypass:** Eliminated `allowedHosts: true` from both `server` and `preview` in `vite.config.ts` to protect against DNS rebinding attacks.
- **Explicit Strict Allowlist (`server/dev/vite-allowed-hosts.ts`):**
  - Always permits loopback (`localhost`, `127.0.0.1`, `::1`).
  - Parses explicit exact hostnames from dev-only `RADMUX_DEV_ALLOWED_HOSTS` and exact single-host platform runtime variables (`APP_URL`, `NG_ALLOWED_HOSTS`).
  - Strictly rejects wildcards (`*`, `*.run.app`, `.run.app`, `.googleusercontent.com`, `.com`) and malformed URL/path/userinfo entries with `InvalidViteAllowedHostError`.
  - Production preview (`configurePreviewServer`) explicitly returns `404` for `/__dev__/*` so dev fixtures can never leak in preview.
- **Live HTTP Verification (`LOCAL_VERIFIED`):**
  - Exact allowed hosts active in test environment (no credentials): `localhost`, `127.0.0.1`, `::1`, `ais-dev-m7cjlichqv2twqi4zjbjtl-740293383953.us-east1.run.app`.
  - Dev (`3000`): `localhost` (`200`), `127.0.0.1` (`200`), exact AI Studio host (`200`), `random-untrusted-99421.example.net` (`403`), `evil-attacker.run.app` (`403`), `evil.googleusercontent.com` (`403`), `/__dev__/widget-external-test.html` (`200`).
  - Production Preview (`4173`): `localhost` (`200`), `127.0.0.1` (`200`), exact AI Studio host (`200`), `random-untrusted-99421.example.net` (`403`), `evil-attacker.run.app` (`403`), `/__dev__/widget-external-test.html` (`404`).

---

## 3. Live Staging RLS Positive & Negative Controls (Priority 2)

Rebuilt `server/v1/live-supabase-staging-rls.test.ts` to eliminate every false-pass vector:
1. **Project Identity Pinning:** Explicitly prohibits `elsnfkftiyxutdcsswee` (`UNVERIFIED_PROJECT_FORBIDDEN`) even if `RADMUX_STAGING_TARGET_ENV=staging`; requires `STAGING_APPROVED_PROJECT_REF`, exact `${ref}.supabase.co` hostname match (`STAGING_PROJECT_REF_MISMATCH`), `RADMUX_STAGING_PROTECTED_ENV=true`, and rejects all Production markers (`PRODUCTION_TARGET_FORBIDDEN`).
2. **Positive Controls Before Negative Attacks:** Proves Tenant A and Tenant B JWTs are valid and can query their own tenants AND insert/read back their own uniquely marked test customers before attempting cross-tenant attacks.
3. **Response + Final DB State Checks:** Cross-tenant SELECT, INSERT, UPDATE, and DELETE verify both PostgREST authorization denial AND unchanged database state via `service_role`.
4. **Real Customer Records & Internal Notes:** Creates a real `conversations` row (`createdConversationId`), public message + internal operator note (`INTERNAL_NOTE_SECRET_*`), real `tickets` row (`createdTicketId`), public reply + internal ticket event (`INTERNAL_TICKET_SECRET_*`). Verifies Customer A positive reads, Customer B negative read/POST denials, and zero internal note exposure.
5. **Real Storage Object Positive & Negative Controls:** Uploads a real unique object into the private Staging bucket (`public === false`), verifies Tenant A CAN read it (`200` + exact body), verifies `anon` and Tenant B CANNOT read it, deletes the object, and verifies deletion actually succeeded (`!= 200`).
6. **Privileged RPC Existence & Authorization:** Confirms required RPCs exist via `service_role` first (failing with `BLOCKED_PENDING_MIGRATION` on `404`/`PGRST202` rather than counting missing RPCs as auth enforcement), then verifies `anon` and `authenticated` receive `401`/`403`.
7. **Loud Cleanup & Fail-Hard Staging Gate:** Any cleanup failure fails the test (`CLEANUP_FAILURE`); when `RADMUX_REQUIRE_LIVE_STAGING_RLS=true` (enforced in `.github/workflows/staging-live-verification.yml`), skipped or misconfigured live runs FAIL the Staging gate.

---

## 4. First-Owner Bootstrap & Controlled Provisioning Security (Priority 3)

Verified locally via `server/v1/first-owner-bootstrap-lifecycle.test.ts` + `server/identity/first-owner-provisioning.ts` (**`LOCAL_VERIFIED`** — live Firebase & Staging DB execution **`BLOCKED`**):
- Removed `foundationRepo.seedMembership(...)` simulation from the first-owner lifecycle test.
- Preserves real RS256 JWT verification, audience rejection (`401`), Identity Toolkit claim-provisioning failure/retry (`503` -> `409 AUTH_CLAIMS_REFRESH_REQUIRED`), browser privilege spoofing rejection (`403 CLIENT_IDENTITY_SPOOFING_REJECTED`), idempotent `app_users` upsert, `403 ACCESS_PENDING` prior to authorization, session recovery, logout (`401`) & re-login, and foreign-tenant rejection (`403 TENANT_ACCESS_DENIED`).
- Exercises the controlled, server-only `provisionInitialTenantOwner` workflow (never exposed as an open HTTP endpoint), verifying: out-of-band operator authorization requirement, placeholder rejection (`REPLACE_WITH_*`), refusal before bootstrap, per-tenant concurrency lock serialization (exactly 1 concurrent winner, second fails `TENANT_ALREADY_HAS_ACTIVE_OWNER`), anti-elevation refusal (`EXISTING_NON_OWNER_MEMBERSHIP`), interrupted audit-write recovery, idempotent replay (`created: false`, single `tenant.owner.initial_provision` audit entry), and static SQL parity against `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`.
- **Remaining Live Limitation:** Against live Staging/Production PostgreSQL, initial owner assignment must be executed by an authorized DBA via the transactional `FOR UPDATE` SQL runbook in `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`. No orphaned tenant is ever auto-assigned an owner.

---

## 5. Production Asset Surface, Preview Runtime Hardening & Residual Cloud Gates

- `dist/widget-external-test.html`: **ABSENT (`LOCAL_VERIFIED`)**; `dist/widget/radmux-loader.js`: **PRESENT (`LOCAL_VERIFIED`)**; `dist/assets/aistudio`: **ABSENT (`LOCAL_VERIFIED`)**; `dist/*.zip`: **0 files (`LOCAL_VERIFIED`)**; `dist/assets/*.js`: **0 secrets (`LOCAL_VERIFIED`)**.
- **Preview vs Production Runtime Hardening (`LOCAL_VERIFIED`):** Server Sandbox (`RADMUX_ENABLE_V1_SANDBOX=false`), client Sandbox header (`VITE_ENABLE_SANDBOX_HEADER=false`), and client-side UI Demo Fixtures (`demoFixturesEnabled=false`) are all disabled by default; Supabase repository cache keys use SHA-256 credential fingerprints rather than key length; `admin-client.ts` and `domain-repository.ts` share a single URL/placeholder validator; unknown `/api/v1/*` paths return `404` while DB-backed Preview paths fail closed with `503`; and `RoleGatewayPage` renders a safe no-backend notice without leaking raw browser exceptions or env var names. See `docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md`.
- **Pending Cloud Gates (`BLOCKED`):** Production database `elsnfkftiyxutdcsswee` has `26` local migrations, `20` remote history entries (`8` aligned foundation + `12` server-generated timestamp mappings to reconcile), and **exactly `6` genuinely pending migrations** (`20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, `20261123010000`, `20261125090000`). No migrations were applied, no history was repaired, no Production secrets were modified, and `vercel.json` remains paused.



## 6. One-Time Allowlisted First-Owner Claim for the Pre-Seeded Arasb Diesel Tenant (2026-11-26)

**Implementation status: branch-level change; not yet merged or deployed.** The existing `arasb-diesel` tenant is pre-seeded and the live database had no `app_users` or memberships at the time of implementation. The new onboarding path is deliberately constrained:

- `BusinessLoginPage` completes the Firebase-to-RADMUX identity bootstrap before sending the business-registration request, then requires a second identity handshake and membership readback before opening the Admin Workspace.
- The existing `POST /api/v1/onboarding/register-business` route handles only the configured pre-seeded slug when `RADMUX_FIRST_OWNER_TENANT_SLUG` is set. It requires exact `RADMUX_FIRST_OWNER_EMAIL` match, cryptographically verified Firebase ID token, `email_verified=true`, refreshed `role=authenticated` claim, terms acceptance, and the server-only `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` to be present and sufficiently long.
- The allowlisted branch delegates to the existing server-only `provisionInitialTenantOwner` workflow and the service-role-only transactional RPC. It never creates another tenant, accepts client-supplied tenant ID/UID/role, or sends the operator secret to the browser.
- The database RPC remains the authority for tenant-row locking, first-owner-only membership assignment, anti-elevation, idempotency, and atomic audit recording.
- After the first owner is verified in Production, the temporary `RADMUX_FIRST_OWNER_TENANT_SLUG` and `RADMUX_FIRST_OWNER_EMAIL` variables must be removed and Production redeployed. This closes the one-time onboarding exception.

The added RS256/API lifecycle test covers allowlisted owner success, unlisted email denial, unverified email denial, one membership/audit row, and idempotent replay. These are local contract tests only; Production owner provisioning is not complete until the user completes the browser sign-in/claim action and the resulting live `app_users`, `memberships`, and audit row are verified in Supabase.
