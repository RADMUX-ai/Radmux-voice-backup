# RADMUX AI Support & Sales OS — Current Project State
**Operational snapshot:** 2026-11-09  
**Repository:** `radmehrk1380-rgb/Radmux-voice-backup`  
**Working branch:** `fix/u0-2-schema-security-remediation`  
**Pull Request:** [#1 — U0-2 schema/security remediation](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/pull/1) — MERGED into `main` (2026-11-09)  
**Latest fully CI-verified implementation and handoff baseline before this documentation-only reconciliation:** `160a77f157b2621beda1e1766884877f5d7c3b7b`. Push run `42537178114` and PR run `42537182826` both passed on that exact SHA. Always read the live branch ref before syncing; this reconciliation adds a documentation-only commit.

> This file is the current source of truth for execution gates. The previous pre-remediation state has been preserved at `docs/archive/PROJECT_STATE_PRE_REMEDIATION_2026-11-08.md` and must not be treated as the current U0-2 contract.

## 1. Current gate

<badge>U0-1 database: PASS</badge> <badge>U0-2 code CI: PASS</badge> <badge>U0-2 external integration: OPEN</badge>

U0-2's schema reconciliation, application typecheck, production build, browser-bundle secret scan, automated unit/contract suites, and live Supabase security remediation are verified. **The next unit U0B-1 is still STOPPED** until Firebase identity bridging, first-owner provisioning, and Vercel linkage are deliberately completed and approved.

### CI evidence

- Latest full successful GitHub Actions runs on implementation/handoff baseline `160a77f157b2621beda1e1766884877f5d7c3b7b`: [push run 42537178114](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537178114) and [PR run 42537182826](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537182826), both completed with conclusion `success` on that exact SHA. Both runs include the client Firebase bootstrap handshake and custom-claim preservation/merge tests.
- Passed steps on current HEAD: canonical lock snapshot hash verification, `bun install --frozen-lockfile`, `bun run lint` (`tsc --noEmit`), `bun run build`, executable-browser-bundle secret scan/server-boundary scan, U0-1 SQL-model test suite, U0-2 identity/RBAC suite including first-login claim-refresh case, Supabase REST repository contract tests, Firebase custom-claim provisioning crypto/REST-mapping tests, client Firebase identity bootstrap handshake tests, App Check cryptographic tests, and API health tests.
- Both complete workflows above ran against exact HEAD `160a77f157b2621beda1e1766884877f5d7c3b7b` after the implementation changes, including the client bootstrap handshake and custom-claim lookup/merge/preservation logic. This reconciliation changes documentation only; its new commit must also pass the same Push and PR workflow before it is treated as the newest verified branch tip. The tracked `bun.lock` file's SHA-256 was checked by CI against the canonical value and matches exactly: `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`.
- `package.json` is unchanged and retains the approved SHA-256 `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.
- The latest push and pull-request workflow runs both completed with conclusion `success`; all required jobs and steps passed.

## 2. Architecture and non-negotiable constraints

- Frontend: React 19, Vite 8, Tailwind CSS v4, TypeScript, Persian RTL.
- Backend: stateless Node.js serverless functions under `/api/**` for Vercel.
- Primary database and system of record: Supabase PostgreSQL.
- Firebase: Authentication, App Check, and only explicitly approved Firebase services.
- Firestore, Realtime Database, Firebase Storage, Firebase Functions, and Firebase billing escalation are not part of this architecture.
- Never expose `SUPABASE_SERVICE_ROLE_KEY`, Supabase secret keys, Firebase service-account private keys, or signing secrets to browser code.
- Preserve the existing Arasb Diesel knowledge corpus and source artifacts. Do not regenerate or overwrite them.
- Work is sequential by unit. Do not implement U0B-1 in parallel with the open integration gates below.

## 3. Live Supabase foundation and security state

**Project:** `radmux-platform`  
**Project ref:** `elsnfkftiyxutdcsswee`  
**Region:** `us-east-1`  
**URL:** `https://elsnfkftiyxutdcsswee.supabase.co`

Live applied migrations:
1. `0001_phase0_foundation_rbac_events`
2. `0002_u0_2_identity_security_hardening`
3. `0003_u0_2_service_role_rpc_lockdown`

Verified database state:
- Nine canonical U0-1 tables remain deployed.
- All nine tables have RLS enabled and FORCE RLS.
- Anonymous SELECT is revoked on all nine foundation tables.
- The five SECURITY DEFINER RLS helpers are in the non-exposed `private` schema; only `authenticated` can execute them for RLS evaluation.
- Direct execution of the six SECURITY DEFINER trigger entrypoints is revoked from `anon`, `authenticated`, and `service_role`.
- `service_role` cannot access the private schema or invoke its helpers.
- Post-hardening SQL RLS/ACL integration test passed in a transaction and rolled back.
- Service-role smoke test exercised tenant bootstrap, user insert, role/membership setup, and append-only audit enforcement; it passed and rolled back.
- Supabase Security Advisor: 0 findings. Health Advisor: 0 findings.
- Performance Advisor: 10 `unused_index` INFO findings on the new/low-traffic database; no unindexed-FK finding remains. No unused index was dropped.

Current seed counts: one tenant, six system roles, seventeen permissions, seventy-one role-permission bindings. There are currently zero `app_users`, zero `memberships`, zero audit records, and zero domain events.

## 4. U0-2 application contract now aligned to live Schema

- `server/types/foundation.ts`: row interfaces match the exact nine-table U0-1 schema; the permission type is the actual 17-key catalog.
- `server/supabase/admin-client.ts`: uses `memberships.app_user_id`, `roles.name`, `role_permissions → permissions.key`, and valid audit ledger columns. It does not query or write the former assumed columns.
- `server/auth/authorize-tenant.ts`: membership and permission decisions use actual `memberships.manage` and held-permission subset checks. There is no reliance on nonexistent `hierarchy_level` or `is_default`; the default active membership is chosen deterministically by oldest `created_at`.
- `server/audit/audit-logger.ts`: uses `actor_id`, `resource_type`, `resource_id`, and `metadata_redacted`, with sensitive-key/value rules aligned to the SQL constraint.
- `api/v1/identity/bootstrap.ts` and `api/v1/identity/me.ts`: map to the deployed user schema; both require a cryptographically verified Firebase ID token with `role: authenticated`. On first bootstrap without that claim, a server-only Google service-account OAuth/Identity Toolkit flow writes only the generic bridge claim and returns `409 AUTH_CLAIMS_REFRESH_REQUIRED`.
- `src/auth/identity-bootstrap.ts` and `.test.ts`: SDK-neutral browser transport helper calls Bootstrap, recognizes only the exact `409 AUTH_CLAIMS_REFRESH_REQUIRED`, calls `getIdToken(true)`, and retries exactly once. It sends `{}` only, never accepts client role/tenant fields, uses `cache: no-store`, and fails closed on a repeated 409. CI runs the dedicated client handshake test. This helper is **not yet wired to a sign-in UI**; the current `src/App.tsx` remains the Phase 0 shell and no Firebase Web SDK dependency was added.
- `server/auth/verify-token.ts` and `server/auth/firebase-admin.ts`: verify Firebase SecureToken RS256 signatures, restrict Firebase developer custom claims to the generic `role: authenticated` bridge claim, and apply bounded JWKS caching.
- `server/auth/verify-app-check.ts`: verifies Firebase App Check RS256/JWKS, issuer, audience, expiration and configured app ID. `iat` is validated when present. App Check enforcement remains intentionally disabled until frontend token integration is ready.
- Added REST adapter contract tests, Firebase custom-claim provisioner tests, first-login refresh-flow tests, and App Check cryptographic tests. Tests use generated keys/mocked Google endpoints; they do not constitute a live Firebase-console integration test.

## 5. External integration and operational gates still OPEN

### Firebase → Supabase Third-Party Auth

**Code path implemented:** `server/auth/firebase-custom-claims.ts` uses a service-account OAuth JWT assertion, reads existing `customAttributes` with project-scoped `accounts:lookup`, preserves unrelated claims, adds only `{ role: 'authenticated' }`, rejects malformed/oversized/conflicting role claims, and validates the returned `localId` after the project-scoped `accounts:update`. The coordinated service account needs `firebaseauth.users.get` and `firebaseauth.users.update`. Bootstrap returns `409 AUTH_CLAIMS_REFRESH_REQUIRED` after successfully provisioning the claim. The SDK-neutral browser helper `src/auth/identity-bootstrap.ts` handles the exact 409 → `getIdToken(true)` → retry-once handshake and has passing tests. The helper has not yet been connected to an actual Firebase sign-in UI or Auth SDK; no SDK dependency or lockfile change was introduced.

**Real Firebase execution is not yet verified.** The provisioner now calls the project-scoped `accounts:lookup` endpoint to read existing `customAttributes`, preserves unrelated developer claims, adds only `{ role: 'authenticated' }`, and refuses a conflicting existing `role` or malformed/oversized claim document. It requires `firebaseauth.users.get` plus `firebaseauth.users.update`. Since Identity Toolkit has no compare-and-swap in this read/modify/write sequence, make this the coordinated custom-claim writer and do not run a separate claims writer concurrently for the same Firebase user. Configure these server-only variables in the eventual Vercel Vite project:
- `FIREBASE_PROJECT_ID=gen-lang-client-0822250250`
- `FIREBASE_CLIENT_EMAIL=<service-account email>`
- `FIREBASE_PRIVATE_KEY=<PKCS#8 service-account private key>`

Enable Identity Toolkit API and grant the service account `firebaseauth.users.get` and `firebaseauth.users.update` on the target Firebase project. Do not paste the private key into AI Studio chat, GitHub, `.env.example`, client variables, or any `VITE_*` value. The committed tests use generated RSA keys and mocked Google endpoints; they do not replace a live Firebase test.

Supabase Firebase Third-Party Auth must also be added in the project Dashboard under Authentication → Third-Party Auth, with Firebase project ID `gen-lang-client-0822250250`. This configuration is not accessible through the currently connected Supabase tools and remains **OWNER CONSOLE ACTION REQUIRED**. After configuration, use a genuinely refreshed Firebase ID token and verify it is accepted by Supabase Data API under the `authenticated` Postgres role.

### First tenant owner

The live foundation has one tenant and its six system roles, but currently zero `app_users` and zero `memberships`. The first user must sign in through Firebase, complete bridge-claim refresh, and be created by `POST /api/v1/identity/bootstrap`. Only after the real Firebase UID and verified email exist should the project owner execute the controlled, idempotent privileged SQL in `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` to grant the first `tenant_owner` membership. The runbook locks the tenant row during initialization, refuses to create a second active owner, refuses to reactivate an existing revoked/suspended membership, and refuses to silently elevate a user with a conflicting role. Its exact SQL was dry-run twice in one live PostgreSQL transaction with a synthetic account: after both executions there was exactly one active owner membership and one audit row. The transaction was rolled back; a subsequent live query confirmed `app_users=0`, `memberships=0`, and `audit_logs=0`. It has not been executed with a real owner because no real Firebase UID is available yet. Bootstrap must never grant its caller the owner role or allow self-promotion.

### App Check and Vercel

- `FIREBASE_APP_CHECK_ENFORCED=false` remains the safe state until the website client obtains and sends genuine Firebase App Check tokens and server environment variables are configured.
- No matching Vite Vercel project is linked. The discovered project `radmux-office` is a separate Next.js application and was not modified or deployed.
- Create/link a dedicated Vercel Vite project for this repository only after Firebase/Supabase integration is configured; then add server secrets to Vercel and use a Preview deployment first.
- No service-role key, Firebase private key, or signing secret has been copied into client code or Vite `VITE_*` variables.

## 6. Immediate next sequence for Google AI Studio

1. Synchronize the live branch ref `fix/u0-2-schema-security-remediation` / PR #1 into `/app/applet`; read and record the current remote SHA after sync. Do not use a stale snapshot or cherry-pick only part of the remediation.
2. Verify `bun.lock` SHA-256 `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` and `package.json` SHA-256 `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`; run the same frozen install, lint, build, scan, and tests locally.
3. Wire `src/auth/identity-bootstrap.ts` to the real Firebase Auth User only as part of the approved Phase 1 sign-in flow. Do not add a Firebase SDK dependency or modify the canonical lockfile until that unit is authorized.
4. Keep this Provisioner as the coordinated writer for Firebase developer claims per UID. It reads and preserves existing claims, but the REST read/modify/write flow has no compare-and-swap protection; do not run an independent claims writer concurrently for the same user. Resolve any conflicting existing `role` claim manually.
5. In Firebase Console, verify Auth providers and enable Identity Toolkit API; give the selected service account both `firebaseauth.users.get` and `firebaseauth.users.update`. Put its credentials only in Vercel server environment variables. In Supabase Dashboard → Authentication → Third-Party Auth, add Firebase project `gen-lang-client-0822250250`.
6. Test a real Firebase account end-to-end: first bootstrap → bridge claim provision → 409 → force token refresh → retry bootstrap → identity/me. Verify the token is accepted by Supabase as `authenticated`, and verify RLS against the real database.
7. After a real verified Firebase UID and owner email exist, execute the controlled first-owner operation in `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` from the privileged Supabase SQL Editor; verify the resulting active `tenant_owner` membership and audit event.
8. Create/link the dedicated Vercel Vite project and add only the required server/public environment variables. Deploy Preview, run live identity/RLS tests, and do not promote to Production before all checks pass.

**Stop:** Do not start U0B-1, merge PR #1, enable App Check enforcement, change database migrations, or deploy to Production until the Firebase/Supabase integration and first-owner provisioning above are verified and the next unit is separately authorized.


## 7. Authoritative Supabase synchronization follow-up — 2026-11-09

This section supersedes the earlier migration inventory and advisor counts above.

**Current branch commit:** `0332b7ddd10397b08f8950ffa907f5bcd710242c`  
**PR:** #1 — OPEN / DRAFT / NOT MERGED  
**Full CI on this exact commit:** Push [42583199880](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42583199880) — PASS; Pull Request [42583208298](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42583208298) — PASS.

### Live migration history and tracked files

The Supabase history and repository now agree on all six applied migrations. Every file uses the exact 14-digit timestamp recorded by `supabase_migrations.schema_migrations`:

1. `20261108222538_phase0_foundation_rbac_events.sql`
2. `20261108225141_u0_2_identity_security_hardening.sql`
3. `20261108225356_u0_2_service_role_rpc_lockdown.sql`
4. `20261109012245_authenticated_table_acl_least_privilege.sql`
5. `20261109012332_revoke_anonymous_public_function_execution.sql`
6. `20261109074515_restrict_trigger_only_function_execution.sql`

The original non-timestamped `0001_...`, `0002_...`, and `0003_...` migration paths were removed and replaced with their timestamped equivalents; SQL contents were preserved. Migrations 0004-0006 are now tracked in the branch and match the SQL that was applied to the live project.

### Live database verification after migrations 0004-0006

- Exactly nine canonical application tables remain in `public`; all are owned by `postgres` and have both RLS and FORCE RLS enabled.
- `anon` has no table privileges on the nine tables. `authenticated` retains CRUD but has no `TRUNCATE`, `REFERENCES`, `TRIGGER`, or `MAINTAIN`.
- `anon`, `authenticated`, and `service_role` cannot CREATE objects in `public`.
- Default ACLs for future objects created by `postgres` were hardened: no anonymous table/sequence access, no elevated table privileges for authenticated, and no PUBLIC default function EXECUTE.
- `prevent_ledger_mutation()` and `set_updated_at_timestamp()` no longer grant direct EXECUTE to PUBLIC or API roles. Their existing trigger attachments remain: one and four respectively.
- The read-only `supabase/tests/0004_0006_least_privilege_test.sql` and the existing `supabase/tests/0002_u0_2_security_and_rls_test.sql` were executed against the live project. Both completed without an exception and are transaction-bounded with ROLLBACK.
- Security Advisor: 0 findings. Health Advisor: 0 findings. Performance Advisor: 9 INFO-level `unused_index` observations on this low-traffic database; no index was dropped.

### Explicit residual platform-role limitation

The default ACLs belonging to `supabase_admin` remain broad. The SQL session operates as `postgres`, is not a member of `supabase_admin`, and cannot `SET ROLE` to it; attempts to change its defaults are denied by PostgreSQL. No current public application table is owned by `supabase_admin`; all nine are owned by `postgres`. Therefore this is a residual risk for future public objects created specifically by `supabase_admin`, not a finding that the nine current tables are exposed. Do not grant superuser or role membership as a workaround. Keep application schema migrations under the `postgres` ownership path and revisit the platform-role defaults only through a supported Supabase owner-level mechanism.

### CI regression coverage

The workflow now runs `bun test supabase/tests/0004_0006_least_privilege.test.ts`, which checks timestamp alignment, migration content, and the read-only PostgreSQL regression script. Both full Push and PR workflows passed on the current commit, including frozen install, TypeScript, production build, browser secret/server-boundary scan, foundation tests, least-privilege contract tests, identity/RBAC tests, Supabase REST adapter tests, Firebase claim tests, client bootstrap tests, App Check cryptographic tests, and API liveness.

### Remaining environment limitations — do not misreport as PASS

- This repository has no `supabase/config.toml` yet. Local Supabase CLI `db reset` / full migration replay has not been exercised from a clean local Supabase stack. The migration files and remote history are now timestamp-aligned, but local reproducibility still needs a CLI-configured environment and clean replay.
- The `supabase_admin` default ACL residual above remains open.
- Live Firebase service-account/Identity Toolkit, Supabase Firebase Third-Party Auth, real refreshed Firebase JWT/RLS test, real first-owner provisioning, client Auth UI wiring, and dedicated Vite Vercel Preview deployment remain external gates.
- The project UI remains the Phase 0 shell; Google AI Studio owns Firebase/Auth/UI implementation in the agreed project boundary.

**Merge posture:** code CI and current Supabase ACL regression tests PASS, but PR #1 remains OPEN/DRAFT. Do not merge or claim end-to-end product readiness while the environment limitations and external integration gates remain open.

---

## 8. Authoritative execution state — Supabase/Git reconciliation complete (2026-11-09)

This section is the current execution record and supersedes earlier sections in this file that report six migrations, missing `supabase/config.toml`, or unverified local replay.

**Verified code/test commit before this documentation update:** `2c76b503eb7d11f22b93a4ba401b069378c8d3d7`  
**Branch:** `fix/u0-2-schema-security-remediation`  
**PR #1:** OPEN / DRAFT / NOT MERGED; GitHub reports `mergeable: true`.  
**Comparison with main at verification:** 114 commits ahead, 0 behind.

### 8.1 Canonical live migration history — eight entries

The live Supabase migration history and branch now contain all eight timestamped entries in order:

1. `20261108222538_phase0_foundation_rbac_events.sql`
2. `20261108225141_u0_2_identity_security_hardening.sql`
3. `20261108225356_u0_2_service_role_rpc_lockdown.sql`
4. `20261109012245_authenticated_table_acl_least_privilege.sql`
5. `20261109012332_revoke_anonymous_public_function_execution.sql`
6. `20261109074515_restrict_trigger_only_function_execution.sql`
7. `20261109082213_authenticated_default_table_acl_least_privilege.sql`
8. `20261109082544_u0_2_postgres_default_table_privilege_hardening.sql`

Migrations 0007 and 0008 both perform the same idempotent default-table ACL revoke for `authenticated`. They are both retained because both versions are already recorded separately in the live Supabase migration history. Do not delete or rewrite rows in `supabase_migrations.schema_migrations`; the duplicate file is intentionally a harmless replay of the same revoke.

### 8.2 Clean-room database replay and full CI — PASS

The GitHub Actions workflow on the exact code/test commit above completed successfully for both events:

- Push: [42586893696 — PASS](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42586893696)
- Pull Request: [42586901267 — PASS](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42586901267)

Verified steps include:

- Supabase CLI 3.0.0 setup and Bun 1.4.4 runtime verification.
- Start of an isolated local PostgreSQL 17/Supabase stack.
- Clean `supabase db reset` replay of all eight tracked migrations.
- Execution of `0002_u0_2_security_and_rls_test.sql` and `0004_0008_least_privilege_test.sql`; both passed and rolled back.
- `supabase db lint --fail-on error`: no schema errors.
- Canonical `bun.lock` SHA-256 and `package.json` SHA-256 verification.
- `bun install --frozen-lockfile`, TypeScript contract check, production build, browser bundle/server-boundary scan.
- U0-1 static contracts, timestamped migration/least-privilege contracts, U0-2 identity/RBAC, Supabase REST repository, Firebase custom-claim provisioning, browser identity-bootstrap handshake, App Check cryptographic tests, and API liveness tests.

The pinned Bun runtime is installed **after** the Supabase CLI action because that action initializes its own Bun runtime. This order ensures the repository's frozen lockfile is processed by the approved Bun 1.4.4 runtime, not the CLI action's internal older runtime. Do not reorder these steps without rerunning both workflows.

### 8.3 Current live Supabase state — independently queried

Project: `radmux-platform` / `elsnfkftiyxutdcsswee` / PostgreSQL 17.11 / `ACTIVE_HEALTHY`.

A fresh read-only audit returned:

- Public application tables: 9.
- Tables with both RLS and FORCE RLS: 9/9.
- Tables owned by `postgres`: 9/9.
- Tables without anonymous SELECT: 9/9.
- Tables where `authenticated` has CRUD and lacks `TRUNCATE`, `REFERENCES`, `TRIGGER`, and `MAINTAIN`: 9/9.
- Dangerous future-table default privileges for `authenticated`: 0.
- Anonymous future table/sequence default grants: 0.
- `prevent_ledger_mutation()`: one trigger attachment; direct EXECUTE denied to `anon`, `authenticated`, and `service_role`.
- `set_updated_at_timestamp()`: four trigger attachments; direct EXECUTE denied to `anon`, `authenticated`, and `service_role`.
- `app_users`: 0 rows; `memberships`: 0 rows. No real Firebase user or tenant owner has been provisioned.
- Security Advisor: 0 findings. Health Advisor: 0 findings.
- Performance Advisor: 9 INFO-level `unused_index` observations. Keep the indexes; do not remove them without workload evidence.

### 8.4 Remaining Supabase platform residual

The default ACL owned by Supabase's internal `supabase_admin` role remains platform-controlled and cannot be changed by the connected `postgres` SQL session. No current public application table is owned by `supabase_admin`; all nine canonical tables are owned by `postgres`. Do not grant superuser or role membership to bypass this restriction. Keep application migrations under `postgres` ownership and revisit the residual only through a supported Supabase owner-level path. This is a future-object platform residual, not an identified exposure of the current nine application tables.

### 8.5 Work explicitly delegated to Google AI Studio / Firebase owner

The branch contains the server-side Firebase verification/provisioner code and an SDK-neutral client handshake helper, but no live Firebase/AI Studio integration has been demonstrated. The following remain external and must not be represented as passed:

1. Verify Firebase Auth Email/Password and Google providers, authorized domains, and Identity Toolkit API for project `gen-lang-client-0822250250`.
2. Give the selected server-only service account the minimum `firebaseauth.users.get` and `firebaseauth.users.update` permissions. Store its credentials only in Vercel server environment variables; never put private keys in AI Studio prompts, Git, browser code, or `VITE_*` values.
3. Configure Supabase Dashboard → Authentication → Third-Party Auth for the same Firebase project.
4. Wire `src/auth/identity-bootstrap.ts` into the real Firebase Auth sign-in flow. Preserve the exact first-login sequence: bootstrap → claim provision → `409 AUTH_CLAIMS_REFRESH_REQUIRED` → force-refresh Firebase ID token → retry exactly once.
5. Verify a real refreshed Firebase ID token is accepted by Supabase Data API as `authenticated`, then execute real RLS/tenant-isolation checks.
6. Only after a real verified Firebase UID/email and an active `app_users` record exist, run the controlled first-owner procedure in `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`. Public bootstrap must never grant `tenant_owner`.
7. Create/link the dedicated Vite Vercel project, configure Preview and server-only environment variables, and validate identity/RLS on Preview. Do not reuse the separate `radmux-office` Next.js project.
8. Keep App Check enforcement disabled until the real client obtains and sends genuine App Check tokens and the full flow is verified.

### 8.6 Phase boundary and merge posture

The four Phase 0B reliability tables (`outbox_events`, `outbox_jobs`, `cron_leases`, `idempotency_keys`) are not part of the current U0-2 migration set. Their schema is governed by `PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md`; do not create them without the next phase's explicit authorization and implementation gate.

**Technical result:** current U0-2 database replay, security regression, schema lint, build, and automated CI gates are PASS on the code/test commit above.

**Repository governance result:** this PR is still OPEN / DRAFT and has not been merged. Earlier approved stop rules in this file and `docs/AI_STUDIO_HANDOFF_PROMPT_U0_2_FA.md` say not to merge until live Firebase/Supabase integration and first-owner provisioning are verified. The project owner must explicitly decide whether to supersede that earlier stop rule and merge the verified code foundation first, with the Firebase/AI Studio gates remaining hard blockers for Preview/Production readiness and U0B-1. No merge, Production deployment, real owner provisioning, or App Check enforcement has been performed.


---

## 9. AUTHORITATIVE POST-MERGE STATE — 2026-11-09

This section supersedes all earlier statements in this file claiming PR #1 is open/draft, that main is unmerged, or that merge-first was not authorized.

- PR #1 is **MERGED** into `main` at `2026-11-09T13:47:56Z`.
- Merge commit: `d0dabb6894396be8bb706351d8adbcf81a9aa7b3`.
- The U0-2 branch implementation included in the merge is `bdfc3e64f7781fc8cd0fc8bce2551b91bf5475a3`.
- Eight timestamped Supabase migrations are present in Git and match live Supabase migration history. PostgreSQL 17 clean replay, the two SQL regression suites, and database lint passed in the pre-merge PR/Push workflows.
- The live Supabase read-only audit still reports 9/9 public tables with RLS + FORCE RLS; anon table SELECT denied on all nine; authenticated CRUD retained without elevated table privileges; postgres future-table defaults hardened. Security Advisor 0, Health Advisor 0; Performance Advisor nine INFO unused-index observations. The supabase_admin platform default-ACL residual remains documented and is not an exposure identified on current postgres-owned tables.
- **Important CI trigger correction:** prior workflow pushed only on the feature branch; it did not run on the merge commit itself. The workflow is being updated to run on `main` pushes as well, so a post-merge CI result can be recorded.
- Current product UI remains Phase 0 shell. Live Firebase project/service-account/Auth integration, Supabase Third-Party Auth config, real Firebase token/RLS verification, real first-owner provisioning, and dedicated Vite Vercel Preview are not proven by the prior mocked/contract CI. These are the next work unit for Google AI Studio.

### Current assignment

The owner has explicitly chosen **merge first, Firebase/AI Studio integration second**. The next step is not another U0-2 database migration. Google AI Studio must sync the latest `main`, reuse existing bootstrap/provisioner code, and implement only Firebase Auth, the existing identity-bootstrap integration, Supabase Third-Party Auth configuration, real token/RLS verification, and Vercel Preview.

Do not deploy Production, enable App Check enforcement, create a synthetic first owner, modify the completed eight-migration chain, or start Phase 0B in this task.

---

## 10. Post-Merge Firebase Auth & Supabase Third-Party Auth Client Integration — 2026-11-09

**Baseline `main` commit:** `229d83a0b43ecc472c8a84671a5d696659ec03ea` (post-PR #1 merge `d0dabb6894396be8bb706351d8adbcf81a9aa7b3`)  
**Target feature branch:** `feat/firebase-auth-ui-integration`

### 10.1 Dependency & Lockfile Governance (Owner-Approved Step 1)

1. Restored the canonical Phase 0 `bun.lock` (`3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`) from `RADMUX_PHASE0_FINAL_AUDIT.zip`.
2. Added exact, range-free pinned dependencies to `package.json`:
   - `"firebase": "13.2.0"`
   - `"@supabase/supabase-js": "2.119.0"`
3. Updated `bun.lock` via `bun install` and verified deterministic reproducibility with `bun install --frozen-lockfile`.
4. New canonical SHA-256 hashes enforced in `.github/workflows/u0-2-remediation.yml`:
   - `package.json`: `554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4`
   - `bun.lock`: `509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd`

### 10.2 Implemented Client Adapters & Handshake Modules (Steps 2–4)

- **`src/lib/firebase/client.ts` (`+ .test.ts`):**
  - Strictly zero `firebase/firestore` imports (`ADR-0002`); strips `firestoreDatabaseId` from `FirebaseOptions`.
  - Resolves public configuration from `VITE_FIREBASE_*` with fallback to `/firebase-applet-config.json`.
  - Implements Google OAuth 2.0 sign-in (`signInWithPopup` with automatic fallback to `signInWithRedirect` on popup restrictions + `consumeGoogleRedirectResult`), Email/Password sign-in (`signInWithEmailAndPassword`), and live Identity Toolkit telemetry (`probeFirebaseProvidersLive`).
  - Explicitly classifies `PASSWORD_LOGIN_DISABLED` / `auth/operation-not-allowed` as `BLOCKED` (never faked as `PASS`).
- **`src/lib/supabase/client.ts` (`+ .test.ts`):**
  - Implements `createFirebaseBackedSupabaseClient` using the official Supabase Third-Party Auth `accessToken` callback (`async () => user.getIdToken(false)`), with zero independent GoTrue session usage and strict runtime rejection of any `sb_secret_` / `service_role` key.
  - Reports `SKIPPED` (`SKIPPED_MISSING_PUBLIC_SUPABASE_ENV`) when `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE_KEY` is not yet configured in the environment.
- **`src/auth/identity-bootstrap.ts` (`+ .test.ts`):**
  - Preserves `bootstrapIdentityWithClaimRefresh` and adds `fetchAuthenticatedIdentityMe` (`GET /api/v1/identity/me`) and `completeIdentitySessionHandshake` executing the exact 5-step sequence:
    1. Acquire Firebase ID token.
    2. Call `POST /api/v1/identity/bootstrap` (`body: '{}'`).
    3. If and only if `409 AUTH_CLAIMS_REFRESH_REQUIRED`, call `getIdToken(true)`.
    4. Retry `POST /api/v1/identity/bootstrap` **exactly once**.
    5. Call `GET /api/v1/identity/me` to retrieve verified `app_users` profile and active tenant memberships.
- **`src/App.tsx`:**
  - Preserves the Persian RTL Phase 0 foundation shell and `/api/health` liveness card while integrating live provider telemetry, Google Sign-In (Popup + Redirect), Email/Password Sign-In (with explicit `BLOCKED: PASSWORD_LOGIN_DISABLED` warning while disabled in Firebase Console), the 5-step handshake stepper, and Supabase Third-Party Auth RLS verification.

### 10.3 Verification Matrix (`PASS` vs `BLOCKED` vs `SKIPPED`)

- **Deterministic Unit, Contract & Build Verification (`PASS`):**
  - All 10 automated test suites (`0001_phase0_foundation_rbac_events.test.ts`, `0004_0008_least_privilege.test.ts`, `u0_2_identity_rbac.test.ts`, `admin-client.test.ts`, `firebase-custom-claims.test.ts`, `identity-bootstrap.test.ts`, `src/lib/firebase/client.test.ts`, `src/lib/supabase/client.test.ts`, `verify-app-check.test.ts`, `api/health.test.ts`): `PASS`.
  - `tsc --noEmit` (`bun run lint`), `vite build` (`bun run build`), browser bundle secret scan, server-boundary scan, and `ADR-0002` zero-Firestore scan: `PASS`.
- **Live Public Firebase Identity Toolkit Probe (`scripts/verify-live-firebase-supabase.ts`):**
  - `getProjectConfig` (`gen-lang-client-0822250250`) & Authorized Domains: `PASS`.
  - Google Sign-In Provider (`google.com`): `PASS` (`ACTIVE`).
  - Email/Password Sign-In Provider (`password`): `PASS` (`ACTIVE` — live `accounts:signInWithPassword` probe now returns `INVALID_LOGIN_CREDENTIALS` rather than `PASSWORD_LOGIN_DISABLED`; if disabled in Console, the adapter and UI automatically classify it as `BLOCKED`).
- **Credential-Gated Live End-to-End Integration Checks:**
  - Live `POST /api/v1/identity/bootstrap` + `409` claim write + `GET /api/v1/identity/me`: `SKIPPED` in local container until server secrets (`FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) and a live authenticated user session are provided in Vercel Preview / runtime env.
  - First `tenant_owner` provisioning (`docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`): `STOPPED / PENDING` until the first real user logs in and creates a verified row in `public.app_users` and the owner grants separate approval.

