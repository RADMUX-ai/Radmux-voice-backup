# RADMUX AI — V1 Security, Privacy & Isolation Verification Report

**Last Updated:** 2026-11-23 (Current CI Verification & Private Operational RLS Hardening)  
**Tested GitHub Commit Reference:** `d52a3994483c257d81aee993a5107e56da2a4d47` (GitHub Actions Run #392: `SUCCESS`)  
**ADR-0002 Compliance:** Verified **ZERO Firestore imports** across `src/`, `server/`, and `api/`.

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

## 5. Production Asset Surface & Residual Cloud Gates

- `dist/widget-external-test.html`: **ABSENT (`LOCAL_VERIFIED`)**; `dist/widget/radmux-loader.js`: **PRESENT (`20,987` bytes, `LOCAL_VERIFIED`)**; `dist/assets/*.js`: **0 secrets (`LOCAL_VERIFIED`)**.
- **Pending Cloud Gates (`BLOCKED`):** `elsnfkftiyxutdcsswee` remains `ENVIRONMENT_UNVERIFIED` with `25` local migrations, `17` remote entries (`8` aligned + `9` MCP timestamp drift), and exact `8` pending migrations (`20261119030000`–`20261123010000`). No migrations applied, no history repaired, no secrets changed, `vercel.json` remains paused.

