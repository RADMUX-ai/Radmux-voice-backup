# RADMUX AI Support & Sales OS — Current Project State
**Operational snapshot:** 2026-11-28 (The authoritative current state is `docs/operations/RELEASE_SNAPSHOT_2026-11-28.md`; Sections 1–25 are retained as historical snapshots)  
**Repository:** `RADMUX-ai/Radmux-voice-backup` (formerly `radmehrk1380-rgb/Radmux-voice-backup`)  
**Application-code baseline at this snapshot (after PR #34):** `b2389804d70343a606d57aa4040e3029716004b3`  
**Documentation-only reconciliation merged by PR #35:** `c6399d3f53220be46ffddf207f7d6bca70835cf2`  
**AI Studio synchronization policy:** Project owner explicitly selected direct updates on `main`; no Firebase feature branch is required for this workflow.  
**Pull Request #1 (Historical Foundation):** [#1 — U0-2 schema/security remediation](https://github.com/RADMUX-ai/Radmux-voice-backup/pull/1) — MERGED into `main` (`d0dabb6894396be8bb706351d8adbcf81a9aa7b3`, 2026-11-09)  
**Historical full GitHub Actions CI on the earlier Firebase/Supabase implementation baseline:** Run `42686741375` on `b06ba1b5d8cfa225ae77f60a190033dad5f15239` — **SUCCESS**; the preceding security/RLS correction commit also passed Run `42685827960`. Historical incomplete-export failures are documented in Section 10.  
**Historical pre-merge U0-2 CI baseline (preserved for audit traceability):** `160a77f157b2621beda1e1766884877f5d7c3b7b` (Push run `42537178114` and PR run `42537182826`) and `2c76b503eb7d11f22b93a4ba401b069378c8d3d7` (Push run `42586893696` and PR run `42586901267`).

> **Authoritative Reading Rule:** Sections 1–10 preserve the chronological implementation and recovery audit trail. `docs/operations/RELEASE_SNAPSHOT_2026-11-28.md` is the authoritative current state; Sections 1–25 are historical and must not override the latest release snapshot.

## 1. Historical gate (superseded by `docs/operations/RELEASE_SNAPSHOT_2026-11-28.md`)

<badge>U0-1 database: PASS</badge> <badge>GitHub CI (Run 42686741375): PASS</badge> <badge>Auth/RLS hardening: CI VERIFIED</badge> <badge>Live E2E &amp; Supabase RLS: SKIPPED</badge>

Historical note: the first Firebase integration export omitted four client adapter files and failed CI. Those files have since been recovered on `main`; current adapter, TypeScript, build, security-scan, database-replay, and automated contract verification passed the full GitHub workflow. Credential-dependent live E2E and first-owner provisioning remain gated; U0B-1 remains STOPPED.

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

## 10. HISTORICAL RECOVERY & RECONCILIATION STATE — 2026-11-09 (SUPERSEDED BY SECTION 11)

This section records the recovery baseline as it stood before the four adapter files were restored. Section 11 supersedes its branch, SHA, and CI status.

- **Repository:** `RADMUX-ai/Radmux-voice-backup`
- **Post-PR #1 merge lineage:** PR #1 (`bdfc3e64f7781fc8cd0fc8bce2551b91bf5475a3`) merged into `main` at `d0dabb6894396be8bb706351d8adbcf81a9aa7b3`, followed by post-merge handoff baseline `229d83a0b43ecc472c8a84671a5d696659ec03ea`.
- **Current remote `main` HEAD (Recovery Baseline):** `13768b774bf09e6aeb498ab9ab88cb81caa102dd`
- **Target recovery branch for Pull Request into `main`:** `feat/firebase-auth-ui-integration`

### 10.1 Incomplete GitHub Export Audit on `13768b774bf09e6aeb498ab9ab88cb81caa102dd` & CI Run `42651830579` (`FAILURE`)

1. **Nine paths already present on remote `main` (`13768b774bf09e6aeb498ab9ab88cb81caa102dd`):**
   - `package.json` (`SHA-256: 554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4` — verified & preserved)
   - `bun.lock` (`SHA-256: 509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd` — verified & preserved)
   - `.github/workflows/u0-2-remediation.yml` (`SHA-256: 7b09fadf457330595515322a11f6c5b692d6d652cdfc75df2e33b630e4e1c510`)
   - `src/App.tsx` (`SHA-256: db3737cd007e5ede8c03730f826d4c449edaa64957b957f68293487535024ec9`)
   - `src/auth/identity-bootstrap.ts` (`SHA-256: 241b5cd6c45adda1a131505141d648433c8d4e6eb3c47470a37c3865a1a3e6cb`)
   - `src/auth/identity-bootstrap.test.ts` (`SHA-256: b39e40c338f5c242506d5c510d4b3e7a0492155dbdc7da512bfe1746af59d2a2`)
   - `scripts/verify-live-firebase-supabase.ts` (`SHA-256: b59d71a0466c3b0d76596d4bce17946abf8053260e64be8a2d0121948eb0fda4`)
   - `PROJECT_STATE.md`
   - `DECISIONS.md`
2. **Four client adapter & test files omitted from remote `main` during the prior GitHub export:**
   - `src/lib/firebase/client.ts` (`SHA-256: d0892570b95d92bad6b6d736b57249a5ee4eae3be832ce4975fe3fa49e291e97`)
   - `src/lib/firebase/client.test.ts` (`SHA-256: 5ab5e9a95ed28dfdaa4a4935f11307af97bdc3a26e52b02f6792286866f09fbd`)
   - `src/lib/supabase/client.ts` (`SHA-256: 001a312766773db3f3cd194611211653cd38aedb78061231299cc5d47f4b3719`)
   - `src/lib/supabase/client.test.ts` (`SHA-256: 065c8e00922d8b5bf9a016416a92d70f7e91ded3ed53ebf835b7c84d0962220f`)
3. **Why GitHub Actions Run `42651830579` failed (`FAILURE`):**
   - Run `42651830579` passed lockfile/package hash checks (`509c58e1...` and `55403246...`) and `bun install --frozen-lockfile`, then failed at `bun run lint` (`tsc --noEmit`) because `src/lib/firebase/client.ts` and `src/lib/supabase/client.ts` were absent from the remote tree, which also caused two cascading implicit-`any` errors on the callback parameters in `src/App.tsx` (`consumeGoogleRedirectResult().then((redirectAttempt) => ...)` and `subscribeToFirebaseAuthState((currentUser) => ...)`).
   - **GitHub CI status remains `FAILURE` (`42651830579`) until the recovery branch `feat/firebase-auth-ui-integration` containing the four recovered files is exported and its GitHub Actions workflow completes with `success`.** Local Workspace `PASS` results must not be represented as GitHub CI `PASS`.

### 10.2 Recovered Modules & Technical Contracts (Verified Byte-for-Byte in Workspace)

- **`src/lib/firebase/client.ts` (`+ .test.ts`):**
  - Strictly zero `firebase/firestore` imports (`ADR-0002`); strips `firestoreDatabaseId` from `FirebaseOptions`.
  - Resolves public configuration from `VITE_FIREBASE_*` with fallback to `/firebase-applet-config.json`.
  - Implements Google OAuth 2.0 sign-in (`signInWithPopup` with automatic fallback to `signInWithRedirect` on popup restrictions + `consumeGoogleRedirectResult`), Email/Password sign-in (`signInWithEmailAndPassword`), and live Identity Toolkit telemetry (`probeFirebaseProvidersLive`).
  - Preserves live provider status classification (`ACTIVE` vs `BLOCKED` on `PASSWORD_LOGIN_DISABLED` / `auth/operation-not-allowed`).
- **`src/lib/supabase/client.ts` (`+ .test.ts`):**
  - Implements `createFirebaseBackedSupabaseClient` using the official Supabase Third-Party Auth `accessToken` callback (`async () => user.getIdToken(false)`), with zero independent GoTrue session usage and strict runtime rejection of any `sb_secret_` / `service_role` key.
  - Returns an honest `SKIPPED` (`SKIPPED_MISSING_PUBLIC_SUPABASE_ENV`) state when `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE_KEY` is missing.
- **`src/auth/identity-bootstrap.ts` (`+ .test.ts`) & `src/App.tsx`:**
  - Implements `fetchAuthenticatedIdentityMe` (`GET /api/v1/identity/me`) and `completeIdentitySessionHandshake` (5-step sequence with exact `409 AUTH_CLAIMS_REFRESH_REQUIRED` -> `getIdToken(true)` -> single retry) wired to the Persian RTL UI.

### 10.3 Separate Verification Matrices (GitHub CI vs. Local Workspace vs. Live Integration)

1. **GitHub Actions CI Status (Remote Repository `RADMUX-ai/Radmux-voice-backup`):**
   - Latest run on `main` (`13768b774bf09e6aeb498ab9ab88cb81caa102dd`): Run `42651830579` — **`FAILURE`** (missing `src/lib/**` adapters on remote `main`).
   - Recovery branch `feat/firebase-auth-ui-integration` CI: **`PENDING EXPORT & PR RUN`**.
2. **Local Workspace Deterministic Verification (with all 4 `src/lib/**` files present):**
   - `bun install --frozen-lockfile`: **`PASS`** (local workspace).
   - `bun run lint` (`tsc --noEmit` and `tsc --noEmit --noImplicitAny`): **`PASS`** (local workspace; 0 errors, both cascading implicit-`any` errors in `src/App.tsx` resolved).
   - `bun run build` (`vite build`), browser bundle secret scan, server-boundary scan, and `ADR-0002` zero-Firestore scan: **`PASS`** (local workspace).
   - All 10 automated unit/contract test suites (`0001_phase0_foundation_rbac_events.test.ts`, `0004_0008_least_privilege.test.ts`, `u0_2_identity_rbac.test.ts`, `admin-client.test.ts`, `firebase-custom-claims.test.ts`, `identity-bootstrap.test.ts`, `src/lib/firebase/client.test.ts`, `src/lib/supabase/client.test.ts`, `verify-app-check.test.ts`, `api/health.test.ts`): **`PASS`** (local workspace).
3. **Live Public Probe vs. Credential-Dependent Live Integration (`scripts/verify-live-firebase-supabase.ts`):**
   - Live Public Firebase Identity Toolkit Probe (`getProjectConfig`, `google.com` OAuth provider, `password` provider): **`PASS`** (`ACTIVE`).
   - Live End-to-End `POST /api/v1/identity/bootstrap` + `409` claim write + `GET /api/v1/identity/me`: **`SKIPPED`** (requires server-only secrets `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and a live Firebase user token).
   - Live Browser Supabase Third-Party Auth Data API RLS query: **`SKIPPED`** (requires `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, Supabase Console Third-Party Auth binding, and a live Firebase user token).
   - First `tenant_owner` provisioning (`docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`): **`STOPPED / PENDING`** (requires a real user row in `public.app_users` and separate owner authorization).

---

## 11. AUTHORITATIVE MAIN-ONLY FIREBASE/SUPABASE INTEGRATION STATUS — 2026-11-09

This section supersedes any earlier instruction that requires a Firebase feature branch, describes the four client adapters as missing, or reports the current main CI as failed.

### 11.1 Repository and synchronization policy

- Repository: `RADMUX-ai/Radmux-voice-backup`.
- The Project Owner explicitly directed that this phase be advanced directly on `main`, because Google AI Studio is synchronized to `main` and is not consuming the proposed Firebase feature branch.
- For this phase, do not create or require `feat/firebase-auth-ui-integration`. Commit reviewed changes directly to `main` using the current main SHA as the expected parent; do not force-update the branch.
- The prior incomplete export and its failures remain in the historical record below; they are no longer the current repository state.

### 11.2 Main implementation commits and CI evidence

- `627240a57d1231e18ef6a6c2cde60950f629edd4`: restored all four Firebase/Supabase client adapter and test files on `main`.
- `34e3994d5c7de27fe42fd9215fe9deb7825da88f`: serialized the Firebase identity handshake per UID; removed duplicate sign-in-handler handshake calls; sequenced Supabase RLS after successful bootstrap, required token refresh/retry, and GET /me; hardened RLS result verification; rejected legacy encoded `service_role` JWTs; expanded adapter/RLS tests.
- GitHub Actions Run [42685827960](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/42685827960) on `34e3994d5c7de27fe42fd9215fe9deb7825da88f`: **SUCCESS**.
- `b06ba1b5d8cfa225ae77f60a190033dad5f15239`: corrected unsafe Supabase key UI reporting and stale auth/loading state handling.
- GitHub Actions Run [42686741375](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/42686741375) on `b06ba1b5d8cfa225ae77f60a190033dad5f15239`: **SUCCESS**.
- Both successful workflows passed the clean PostgreSQL 17 startup and replay of all eight migrations, SQL security regression tests, Supabase DB lint, canonical package/lock hashes, frozen install, TypeScript, Vite production build, browser secret/server-boundary/Zero-Firestore scans, all ten Unit/Contract suites, App Check tests, and API liveness.
- No migration file was changed by the Firebase/Supabase adapter recovery or auth/RLS hardening commits.

### 11.3 Current client and auth behavior

- `src/lib/firebase/client.ts`, its test, `src/lib/supabase/client.ts`, and its test are present on `main`.
- Firebase Authentication is the sole browser identity source. The Firebase Auth state listener is the single automatic entry point for the identity handshake; direct popup/password handlers do not launch a second concurrent handshake.
- A UID-scoped in-flight guard prevents concurrent Bootstrap/custom-claim writes. Late results from a signed-out or replaced UID are ignored.
- Supabase RLS probing runs only after the Firebase Bootstrap protocol (including the exact 409 → forced token refresh → one retry when required) and GET `/api/v1/identity/me` complete successfully.
- The RLS probe uses the verified membership context from GET `/me` and an unfiltered `tenants` query. PASS requires every returned tenant to belong to an active membership with `tenant.read`, every expected readable tenant to be visible, and no unexpected tenant row. Missing membership, missing permission, missing environment, unsafe key, missing expected row, and capped/inconclusive results are never reported as PASS.
- Browser Supabase keys are restricted to `sb_publishable_*` or legacy JWT keys whose decoded role is `anon`. `sb_secret_*`, literal service-role keys, and legacy JWTs with decoded `role: service_role` are rejected.
- Invalid public Supabase keys are displayed as BLOCKED, not misreported as missing environment variables.

### 11.4 Remaining external/live gates — not covered by the successful CI

The successful GitHub workflow verifies code, SQL replay, static boundaries, and mocked/contract behavior. It does **not** establish that the live Firebase-to-Supabase integration has passed.

1. Configure the Firebase project `gen-lang-client-0822250250` in Supabase Dashboard → Authentication → Third-Party Auth.
2. Configure a dedicated Firebase service account with only `firebaseauth.users.get` and `firebaseauth.users.update`; store its private credentials only in server-side Vercel Preview variables.
3. Configure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only in server-side Preview variables; configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as public Vite variables using a publishable/anon key only.
4. Add the actual Vercel Preview hostname to Firebase Authorized Domains.
5. Sign in with a real Firebase user and verify Bootstrap → bridge-claim provisioning → 409 → forced token refresh → one retry → GET /me.
6. Verify the real refreshed Firebase JWT is accepted by Supabase Data API, then test tenant visibility and cross-tenant denial with a real user holding an active `tenant.read` membership.
7. Keep first `tenant_owner` provisioning stopped until a real verified UID/email and `app_users` row exist and the Project Owner separately authorizes the documented provisioning operation.
8. Keep `FIREBASE_APP_CHECK_ENFORCED=false`; do not deploy Production or start Phase 0B.

### 11.5 Current gate

- Database foundation and eight migrations: **PASS**.
- Firebase/Supabase client integration code and GitHub CI: **PASS**.
- Mock/Contract auth, key-guard, and RLS-probe tests: **PASS**.
- Live Firebase public provider probes: retain their separately reported result; do not infer live E2E success from CI.
- Live Bootstrap/GET /me with real server credentials: **SKIPPED / NOT YET VERIFIED**.
- Live Supabase Third-Party Auth and real-token RLS/tenant-isolation test: **SKIPPED / NOT YET VERIFIED**.
- First real tenant owner: **STOPPED / PENDING**.
- Production, App Check enforcement, and Phase 0B: **NOT AUTHORIZED**.



---

## 12. AUTHORITATIVE LIVE EXECUTION STATUS — 2026-11-14

This section supersedes the operational status and gate claims in Sections 1–11. Historical records remain intact for audit traceability. All observations below were rechecked against the live GitHub, Vercel, and Supabase integrations on 2026-11-14.

### 12.1 GitHub main and deterministic CI

- Repository: `RADMUX-ai/Radmux-voice-backup`; working branch: `main`; no feature branch was created.
- Implementation baseline audited before this documentation-only reconciliation: `8d31dcfb0b7b481b14b8b5566bf5b92f7650c777`.
- GitHub Actions run [43321760991](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/43321760991) completed with conclusion **SUCCESS** on the audited implementation baseline. The `verify` job completed all 29 steps successfully, including clean PostgreSQL 17 migration replay, SQL security regression tests, schema lint, canonical package/lock integrity checks, frozen Bun install, TypeScript, Vite production build, browser/server-boundary and zero-Firestore scans, all identity/RBAC/client contract tests, App Check crypto tests, and API liveness.
- `package.json` remains on the approved Git blob SHA `c3ad0f7f055ba7f0e756bfd122fa764e191a5126`; `bun.lock` remains on Git blob SHA `23cd238fa0f9c893242e7705bff97d955a795e22`. Neither file was changed.
- No application code, dependency, lockfile, database migration, production configuration, or tenant data was changed in this status reconciliation. The new commits from this reconciliation are documentation-only; do not represent those documentation commits as having passed CI until a matching workflow run is confirmed.

### 12.2 Current implementation boundary

- `src/App.tsx` is no longer only the original empty Phase 0 shell: the current main version includes Firebase Auth state subscription, Google and Email/Password entry points, UID-scoped identity handshake orchestration, `POST /api/v1/identity/bootstrap`, `GET /api/v1/identity/me`, and the authenticated Supabase tenant-RLS diagnostic probe.
- The SDK-neutral identity client helper performs the exact `409 AUTH_CLAIMS_REFRESH_REQUIRED` handling, forced ID-token refresh and one retry. The browser Supabase adapter uses the Firebase ID token through the official Third-Party Auth access-token callback and rejects secret/service-role keys.
- Serverless identity routes and server-only Firebase/Supabase adapters are present. `/api/health` is a liveness-only route and does not prove database or identity readiness.
- The existing UI is an integration/diagnostic surface, not yet the finished customer-facing CRM, support inbox, knowledge workspace, or operator dashboard. Those product UI tasks remain in the Google AI Studio workstream after the backend/API handoff is ready.
- Firestore remains prohibited for application persistence under ADR-0002. No Firestore SDK/import or app-level Firestore access is authorized.

### 12.3 Live Supabase database state

- Project: `radmux-platform`; ref `elsnfkftiyxutdcsswee`; region `us-east-1`; status **ACTIVE_HEALTHY**; PostgreSQL `17.11.0.018`.
- Live migration history contains all eight expected migrations: foundation/RBAC/events, identity security hardening, service-role RPC lockdown, authenticated table ACL hardening, anonymous public-function execution revocation, trigger-only function execution restriction, authenticated default-table ACL hardening, and the recorded idempotent PostgreSQL default-privilege hardening migration.
- All nine public foundation tables were re-listed and report RLS enabled:
  - `tenants`: 1 row
  - `tenant_settings`: 1 row
  - `app_users`: 0 rows
  - `roles`: 6 rows
  - `permissions`: 17 rows
  - `role_permissions`: 71 rows
  - `memberships`: 0 rows
  - `audit_logs`: 0 rows
  - `events`: 0 rows
- Current Security Advisor: **0 findings**. Health Advisor: **0 findings**. Performance Advisor: **9 INFO-level unused_index observations** on the low-traffic foundation tables. These are informational only; no index was dropped.
- The database foundation is healthy and its RLS is enabled, but **live Firebase JWT acceptance and tenant authorization are not verified** merely by these database and CI checks.

### 12.4 Vercel deployment and commercial-plan gate

- Existing project: `radmux-voice-backup` (`prj_m6NinzdXVVQ2Kj11B6bC0mVWPGLs`), framework `vite`, configured Node `26.x`.
- The connected Vercel team currently reports the **Hobby** plan. An automatic Git integration unexpectedly created two deployments with target `production` from the two documentation commits (`b853e2c` and `4ee893b`). Both reached READY and were assigned Vercel aliases. No manual deploy/promote action was issued. The project was then paused through the Vercel project control to stop production traffic; Vercel documentation states paused production visitors see an error page. The aliases remain associated with the deployments. Preview SSO protection remains enabled; it was not weakened.
- All 16 currently listed environment-variable records are scoped to **Production**; there are **zero Preview-scoped variables**. Their secret values were not decrypted, copied, or printed. No server secret has been moved into the browser or into repository files.
- **Deployment is intentionally blocked:** Vercel's current Terms of Service restrict the Hobby plan to personal or non-commercial use. RADMUX Support OS is a commercial business application, so a commercial Preview/Production deployment must not be made on this Hobby team. See [Vercel Terms of Service §4 — Hobby Plan](https://vercel.com/legal/terms) and [Vercel plan comparison](https://vercel.com/pricing). The listed Pro starting price is USD 20/month, with usage-based charges/credits governed by the current pricing terms. No plan upgrade, payment, or billing change was made. Two unintended automatic Production deployments were created by Git integration and then the project was paused; see the operational incident record below.
- Before a Vercel deployment can proceed, the project owner must either authorize a suitable commercial Vercel plan for the correct team or approve a different hosting target and its architecture implications. Do not deploy on Hobby as a workaround.

### 12.5 Remaining owner-controlled prerequisites for U0-3

These requirements are documented in `docs/U0-3_PREVIEW_LIVE_VERIFICATION.md`. They cannot be truthfully marked complete through repository CI:

1. Select an eligible commercial hosting plan/target and obtain the exact HTTPS Preview hostname.
2. In Supabase Dashboard → Authentication → Third-Party Auth, register and enable Firebase project `gen-lang-client-0822250250`.
3. In Google Cloud, enable Identity Toolkit API and create a dedicated service account with only `firebaseauth.users.get` and `firebaseauth.users.update`; do not grant Owner or Editor.
4. Add the matching `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`, plus `FIREBASE_PROJECT_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `FIREBASE_APP_CHECK_ENFORCED=false), only to the chosen host's server-side Preview environment. Never use Vite/public variables for private keys or service-role credentials.
5. Configure the public Vite Preview values `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`; only a publishable key or legacy anon key is permitted in browser code.
6. Add the exact Preview hostname to Firebase Authentication → Authorized domains and confirm that the dedicated Email/Password test provider/account is active for the current verifier.
7. Run the live verifier using a dedicated test user with no tenant membership first. A successful no-membership deny-path test does not prove positive tenant reads. Positive access requires a separately approved, non-production test membership and a separate cross-tenant denial test.
8. Keep App Check enforcement disabled until frontend App Check token wiring is implemented and verified.

Keep all secrets inside the hosting provider's secure environment-variable UI. Do not send private keys, service-role keys, Firebase passwords, ID tokens, or OAuth credentials through chat or AI Studio.

### 12.6 Strict progression gate

- U0-1 database and eight-migration foundation: **PASS**.
- U0-2 code, SQL replay, deterministic tests, TypeScript and production build on audited implementation baseline: **PASS**.
- Live Vercel Preview deployment: **BLOCKED — commercial plan/host decision and Preview configuration required**.
- Live Firebase service-account claim bridge: **NOT VERIFIED — owner-controlled IAM and server secrets required**.
- Supabase Firebase Third-Party Auth binding: **NOT VERIFIED — Dashboard configuration required**.
- Real Firebase JWT → bootstrap → claim refresh → `/me` → Supabase Data API RLS: **NOT RUN**.
- First real `tenant_owner` membership: **STOPPED**; requires a real authenticated user record and separate owner authorization.
- U0B-1 and later Phase 0B work: **STOPPED** until the live U0-3 identity and RLS gates pass.
- Production release and App Check enforcement: **NOT AUTHORIZED**.

No migration or seed data should be added to bypass these gates. The next engineering action after owner prerequisites are completed is to deploy a protected Preview, run the full U0-3 verifier, record its exact evidence, and only then begin U0B in the prescribed sequence.


### 12.7 Vercel automatic-production-deployment incident and containment

- During documentation-only commits to `main`, the connected Vercel Git integration automatically created two deployments with `target=production`:
  - `dpl_4BafRg5us483gWdcQPYVn8m4SfSU` from `b853e2ce529a08b2c5204e2ca2eeacc27ec3cd99`.
  - `dpl_284tm1Y4SKYhfbPygmEA4UY9mcK2` from `4ee893b63db0c197744761f428c7db79168f1099`.
- Both deployment records reported `READY`. The second deployment was assigned the aliases `radmux-voice-backup.vercel.app`, `radmux-voice-backup-git-main-rohanbhatt20051-1523s-projects.vercel.app`, and `radmux-voice-backup-rohanbhatt20051-1523s-projects.vercel.app`. The first deployment currently has no aliases.
- The project was paused using the Vercel project pause control. **This blocks production traffic and visitors see an error page while paused**; it is not a substitute for a clean Preview workflow. Reference: [Vercel project pause documentation](https://vercel.com/docs/cli/project).
- Added root `vercel.json` at commit `a70a396a164d11fb7b60ea0c773dc53274a63246` with `git.deploymentEnabled=false`, disabling automatic Git deployments for all branches. This preserves direct-main Google AI Studio synchronization while requiring deliberate manual deployment actions.
- Manual Preview deployment is still not authorized until the owner chooses a commercial host/plan and configures Preview-only secrets. Do not unpause or promote the existing deployments.
- Existing deployment aliases remain mapped; no alias deletion API was available through the connected Vercel tools. Do not claim the aliases were deleted.

---

## 13. PHASE 0 & PHASE 1 STABILIZATION, PERSISTENCE AUDIT & CI RECONCILIATION — 2026-11-17

This section records the Phase 0 & Phase 1 backend stabilization, schema-to-repository reconciliation, and security hardening pass completed on the V1 multi-tenant SaaS architecture while preserving **ADR-0002** and the **CI Hash Lock Guard**.

### 13.1 Governance & Lockfile Integrity
- `package.json` SHA-256: `554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4` (unmodified).
- `bun.lock` SHA-256: `509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd` (unmodified).
- **ADR-0002 Compliance:** Zero `firebase/firestore` imports across `src/`, `server/`, and `api/`. Supabase PostgreSQL remains the sole canonical application persistence store; Firebase is strictly Identity/Auth.
- Production deployment remains stopped/unmodified (`vercel.json` disables auto-Git deployments; no migrations executed against live Supabase).

### 13.2 Database Migrations & Persistence Reconciliation
- Canonical ordered migration chain now stands at **14 files** (`20261108222538` through `20261117010000_v1_phase1_stabilization_and_rls_hardening.sql`), covering all 41 canonical `public` tables and 2 private Storage buckets (`knowledge-documents`, `portal-attachments`; voice sessions store transcripts & metadata in `public.voice_sessions`, with no `voice-recordings` bucket).
- **Stabilization Fixes Applied:**
  - `bootstrap_new_tenant_defaults()` seeds `tenant_settings`, 9 canonical system roles, and `tenant_subscriptions` automatically; `createTenantProvisioning` patches triggered settings, upserts subscription (`on_conflict=tenant_id`), attaches active `tenant_owner` membership, and logs `audit_logs`.
  - Portal default tenant resolution in `SupabaseV1DomainRepository` mode resolves a real active tenant UUID instead of passing sandbox slug `'tenant-arasb-001'`.
  - `acceptTeamInvitation` performs atomic single-use `status=eq.pending` claim, rejects replay (`403`), binds the verified `firebaseUid` (never synthetic `invited:*`), activates membership, and writes `audit_logs`.
  - `data_privacy_requests` writes `firebase_uid`, `resolved_at`, `reviewer_user_id`, and `reviewer_note`, and anonymizes `customers` & suspends/anonymizes `customer_portal_accounts` upon completed deletion.
  - `channel_integrations`, `webhook_endpoints`, `webhook_delivery_logs`, `tenant_subscriptions`, `analytics/overview`, `ai_runs` citations, `notifications` persistence, and `402 QUOTA_EXCEEDED` enforcement are aligned 1:1 with PostgreSQL columns and CHECK constraints.
  - `customer_claim_invitations` replaces `FOR ALL` with explicit `SELECT`/`INSERT`/`UPDATE` policies; `storage.objects` policies enforce strict RFC-4122 UUID regex, `..` traversal rejection, explicit UPDATE `WITH CHECK`, and zero authenticated `DELETE` policies.

### 13.3 Verification Boundaries (Honest Status)
- **PASS locally:** TypeScript check (`tsc --noEmit`), Vite production build, bundle secret/server-boundary/ADR-0002 scans, SHA-256 lockfile verification, and all 23 deterministic unit/contract TypeScript test suites (`api/`, `server/`, `src/`, `supabase/tests/*.test.ts`).
- **BLOCKED locally (environment prerequisites absent in container):** Git commit ancestry check (`.git` absent), local Docker/PostgreSQL 17/`supabase db reset` + SQL execution (`0002`, `0004_0008`, `0009`, `0010`), `supabase db lint`, and live cloud credentials (`SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_PRIVATE_KEY`, `GEMINI_API_KEY`). These SQL & CI gates are configured in `.github/workflows/u0-2-remediation.yml` for GitHub Actions execution.
- Detailed migration, persistence matrix, and security evidence is recorded in `docs/PHASE_0_1_PERSISTENCE_AUDIT.md`.

---

## 14. Live V1 Database Deployment & Mainline Backend Hardening — 2026-11-19

This section supersedes earlier statements in Sections 9, 12 and 13 that the V1 migrations had not been applied to the live Supabase project. It records the actual state as inspected after applying the repository migrations.

### Live Supabase target and verified schema

- **Project:** `radmux-platform` — ref `elsnfkftiyxutdcsswee`, region `us-east-1`, PostgreSQL `17.11.0.018`, status `ACTIVE_HEALTHY`.
- **Migration execution:** the nine V1 migrations listed in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` were applied sequentially through the Supabase migration API after an all-in-one transaction/rollback syntax preflight.
- **Observed schema:** 41/41 public base tables have RLS enabled; two Radmux Storage buckets (`knowledge-documents`, `portal-attachments`) exist and are private; pgvector `0.8.2` is installed; the existing tenant has one seeded subscription row.
- **Observed data counts:** tenants 1; app_users 0; memberships 0; customers 0; conversations 0; tickets 0; subscriptions 1; privacy deletion jobs 0. No synthetic customers or operational conversations/tickets were inserted.
- **Supabase Advisors:** Security = 0 findings; Health = 0 findings. Performance returns INFO findings (including 51 unindexed foreign keys and unused indexes) on an effectively empty application dataset. Do not create/drop indexes blindly; prioritize with query plans after representative workload exists.

### Migration history reconciliation — required before CLI deploy/replay

The Supabase MCP `apply_migration` endpoint assigned server-generated history timestamps instead of the repository filename timestamps. The SQL has been applied, but the remote history currently contains nine server-generated versions and the repo contains the corresponding nine file versions. This is a **history-only mismatch**, not permission to reapply SQL.

Exact version mapping and the safe Supabase CLI v3 repair procedure are documented in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`. Verify the mapping with `supabase migration list --remote`, repair only history records with `supabase migration repair`, then re-run the list and a dry-run. Never edit `supabase_migrations.schema_migrations` with raw SQL, never use `db reset`, and never replay the nine migrations.

### Mainline code changes

- Legacy `/api/v1/team/memberships` create/update adapter methods now enforce `INVITABLE_ROLE_MATRIX`; tenant-owner roles cannot be reassigned or suspended through the legacy route. Regression coverage was added.
- Product Health now treats environment-variable presence and static test references as insufficient for `LIVE`; a trusted server-side `verifiedCapabilityIds` input is required. Sandbox remains `DEMO`; an unconfigured widget is `NOT_BUILT`; unverified completion percentages are zero.
- GitHub Actions now runs the new RBAC and Product Health evidence-gating tests.

### Verification boundaries and outstanding production gates

- Live SQL suites `0010`, `0011`, `0012`, and `0013` were executed against the migrated project and completed without PostgreSQL exceptions; they use rollback-scoped fixtures.
- GitHub status for the latest mainline commits was not available through the current connector response; do not mark the newly added TypeScript tests CI-PASS until a real Actions run on the current main SHA is inspected.
- The privacy deletion outbox and enqueue RPC exist, but there is not yet a trusted worker that performs Firebase Auth deletion, attachment cleanup, full PII erasure, retries and finalization. Requests must remain `in_review` until that worker verifies every required external and database step.
- Quota checks are period-aware but a concurrency-safe reservation/settlement flow has not yet been established.
- Firebase service-account integration, positive real-user identity/RLS verification, and first real `tenant_owner` provisioning remain incomplete. Current app_users and memberships are zero.
- Vercel remains untouched; `vercel.json` keeps Git auto-deployment disabled. No preview or production deployment was performed.
- `package.json` and `bun.lock` were not modified by this work; ADR-0002 remains in force (zero Firestore).

---

## 15. MAINLINE BACKEND CLOSURE, DUAL-PORTAL UI PARITY & VERIFICATION — 2026-11-19

This section records the Phase 2 backend closure and dual-portal UI hardening implemented directly on the `main` workspace while preserving **ADR-0002**, the **CI Hash Lock Guard**, and the **41-public-table invariant**.

### 15.1 Additive Local Migrations (20 Total Ordered Migrations; 3 New in `private` Schema)
All internal queue/outbox/reservation tables were placed strictly in the non-exposed `private` schema (`REVOKE ALL FROM PUBLIC, anon, authenticated, service_role`) with `service_role`-only `SECURITY DEFINER` RPCs using pure PostgreSQL 17 `pg_catalog` built-ins (`gen_random_uuid()`, `pg_catalog.sha256`), keeping `public` table count strictly at **41**:
1. `supabase/migrations/20261119030000_privacy_deletion_worker_rpcs.sql` — Lease locking (`FOR UPDATE SKIP LOCKED`), retry backoff, legal-hold guard, stage checkpoints (`firebase_deleted_at`, `storage_cleaned_at`), atomic multi-table PII redaction & finalization (`radmux_claim_privacy_deletion_job`, `radmux_record_privacy_deletion_stage`, `radmux_complete_privacy_deletion_job`, `radmux_fail_privacy_deletion_job`).
2. `supabase/migrations/20261119040000_atomic_subscription_quota_reservations.sql` — Concurrency-safe `private.quota_reservations` with `tenant_subscriptions FOR UPDATE` serialization, idempotency keys, stale TTL expiry, and settlement/release (`radmux_reserve_tenant_quota`, `radmux_settle_tenant_quota`, `radmux_release_tenant_quota`).
3. `supabase/migrations/20261119050000_webhook_event_outbox_dispatcher.sql` — Durable `private.webhook_outbox_deliveries` fan-out (active non-legacy encrypted endpoints only), `FOR UPDATE SKIP LOCKED` claim, backoff retries, dead-letter operator alert, and `webhook_delivery_logs` persistence (`radmux_enqueue_webhook_event`, `radmux_claim_webhook_delivery`, `radmux_complete_webhook_delivery`).

> **Live DB Notice:** These 3 new migrations (`20261119030000`–`20261119050000`) and their rollback-scoped SQL regression tests (`0014`–`0016`) are added locally and wired into `.github/workflows/u0-2-remediation.yml`. They have **NOT** been applied to the live Supabase project (`elsnfkftiyxutdcsswee`) yet (no Supabase CLI / live credentials in this container), and the prior 9-migration remote history repair documented in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` remains required before CLI push.

### 15.2 Backend Closure Implemented
- **Durable Privacy Deletion Worker (`server/v1/privacy-deletion-worker.ts`):** Zero-dependency Web Crypto RS256 service-account JWT client calling Firebase Identity Toolkit `accounts:delete` (fail-closed `FIREBASE_DELETE_IAM_MISSING` on 401/403, idempotent on `USER_NOT_FOUND`), recursive Supabase Storage cleanup under `portal-attachments/{tenantId}/{customerId}/`, and 3-stage completion gating exposed via `POST /api/v1/internal/workers/privacy-deletions` (protected by constant-time `timingSafeEqual` against `RADMUX_WORKER_SECRET` / `CRON_SECRET`).
- **Atomic Quota Reservations (`server/v1/domain-repository.ts`):** Wired `reserveTenantQuota` / `settleTenantQuota` / `releaseTenantQuota` across all 4 metered metrics (`ai_runs` in `createConversation` without double-reserving + `runAiAssistantQuery`, `knowledge_docs` in `ingestKnowledgeDocument`, `voice_minutes` in `startVoiceSession`, `seats` in `createTeamInvitation`), with clean `P0001 -> HTTP 402` mapping and rollback release on failure.
- **Durable Webhook Outbox, Dispatcher & Secret Rotation (`server/v1/webhook-dispatcher.ts`, `domain-repository.ts`, `api-router.ts`):** Domain mutations (`createCustomer`, `createConversation`, `createTicket`, `updateTicket`, AI handoff) enqueue outbox deliveries; `POST /api/v1/internal/workers/webhooks` decrypts AES-256-GCM secrets, signs timestamped HMAC-SHA256 (`t=...,v1=...`), enforces DNS-pinned SSRF-safe HTTPS delivery, and schedules retries/dead-letter alerts; `POST /api/v1/integrations/webhooks/rotate-secret` rotates secrets without endpoint recreation.
- **Voice Honesty & Real-Time SSE Replay (`server/v1/realtime-bus.ts`, `api/v1/events/stream.ts`, `domain-repository.ts`):** Replaced synthetic `+18s` voice increments with wall-clock elapsed seconds; removed synthetic `live_sess_...` token and fake `LIVE` voice status (now truthfully `PARTIAL` / `server_relay_webrtc` / `ephemeralToken: null`); added bounded per-tenant `Last-Event-ID` replay strictly isolating tenants, customers, and `operatorOnly` internal notes.

### 15.3 Dual-Portal UI Parity & Browser-Verified Fixes
- Re-skinned `src/features/health/ProductHealthCenterSection.tsx` into the dark-first Business Workspace design system, dynamically displaying total capabilities (`11`), `runtimeMode`, `summaryFa`, `41-Table RLS`, and honest `0 LIVE` evidence gating.
- Wired `rotateV1WebhookSecretApi` and the **"چرخش کلید"** signing-secret rotation control in `src/features/team/TeamAndSettingsSection.tsx`; distinguished queued `in_review` privacy deletion requests (`در صف پاک‌سازی (Firebase + Storage)`) from unreviewed `pending` requests.
- Fixed `/portal/login` and `/portal/chat` shorthand routing in `src/app/routing/useAppRouter.ts` (previously misparsed `"login"` as `tenantSlug` causing a 404 on `/api/v1/public/tenant?slug=login`), and refined mobile header layout (`390x844`) in `src/features/auth/CustomerLoginPage.tsx`.

### 15.4 Verification Boundaries (Honest Status)
- **PASS locally:** Hash lock verification (`package.json` & `bun.lock` exact match), `compile_applet` (`vite build`) + `lint_applet` (`tsc --noEmit`), 100% deterministic test suite (`99 pass, 1 live-env skip, 0 fail` across 26 files + `api/health.test.ts`), browser bundle secret / server-boundary / zero-Firestore scans, and 2 rounds of headless Chromium Playwright verification across desktop (`1440x900`) and mobile (`390x844`) with 0 console errors.
- **BLOCKED locally (NOT claimed LIVE):** Remote Supabase migration history repair & live application of migrations `20261119030000`–`20261119050000`, live PostgreSQL 17 execution of SQL tests `0014`–`0016`, live GitHub Actions workflow execution (no `.git`/GitHub connector), live Firebase Admin (`firebaseauth.users.delete` IAM) + Supabase Third-Party Auth + first real `tenant_owner` bootstrap, live Gemini / Gemini Live bidirectional WebSocket audio, live WhatsApp/Telegram/Email transport, and Vercel Preview/Production deployment (paused/untouched).

---

## 16. PHASE 2.5 CORRECTIVE ENGINEERING HARDENING — 2026-11-19

This section records the Phase 2.5 corrective hardening pass implemented directly on `main` while preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), the **20-migration count** (all 17 applied cloud migrations untouched; all SQL hardening confined to the 3 pending migrations `20261119030000`–`20261119050000`), the **41-public-table invariant**, and the Vercel production freeze.

### 16.1 Concrete P0 & P1 Hardening Delivered
1. **Privacy Deletion Storage Cleanup (P0 — `server/v1/privacy-deletion-worker.ts`):** Replaced single-page `limit: 100, offset: 0` & silent depth `> 4` truncation in `SupabasePortalStorageCleaner` with complete offset pagination, stall protection, explicit fail-closed safety limits (`maxDepth = 12`, `maxObjects = 5000`, throwing `STORAGE_CLEANUP_LIMIT_EXCEEDED`), strict `<tenantId>/<customerId>` scope validation (`STORAGE_CLEANUP_INVALID_SCOPE`), batched deletion (100/batch), and mandatory post-deletion residual verification (`STORAGE_CLEANUP_INCOMPLETE`) before `storage_cleaned` can be recorded.
2. **Complete PII Redaction & Cross-Tenant Firebase Identity Guard (P0 — `supabase/migrations/20261119030000_privacy_deletion_worker_rpcs.sql`, `server/v1/privacy-deletion-worker.ts`):** Added cross-tenant/operator Firebase sharing detection (`firebase_delete_allowed`, `firebase_shared_reason`) to `radmux_claim_privacy_deletion_job` so shared Firebase Auth identities are detached for the requesting tenant only (`action: 'detached_tenant_only'`) without deleting global accounts still active in another tenant or operator membership. Expanded `radmux_complete_privacy_deletion_job` to redact every customer-linked table (`customers`, `customer_memories`, `customer_portal_accounts` including `full_name`/`company_name`, `customer_claim_invitations`, `conversations`, `messages`, `conversation_notes`, `widget_sessions`, `tickets`, `ticket_events`, `voice_sessions`, customer & referenced operator `notifications`, `data_privacy_requests`) plus zero-PII append-only `audit_logs`.
3. **Atomic Voice-Minute Quota Lifecycle (P0 — `supabase/migrations/20261119040000_atomic_subscription_quota_reservations.sql`, `server/v1/domain-repository.ts`):** Removed premature settlement from `startVoiceSession` (reserves 1 minute bound to `resource_id = session.id`); added `radmux_find_active_quota_reservation` and `radmux_extend_tenant_quota` to extend reservations atomically during multi-minute `processVoiceTurn` calls, block with `402 QUOTA_EXCEEDED` at cap (including parallel sessions), and settle exact wall-clock elapsed minutes when the session ends.
4. **Stable Quota Idempotency Keys (P0 — `20261119040000`, `server/v1/domain-repository.ts`, `server/v1/api-router.ts`):** Propagated validated caller `Idempotency-Key` / `x-idempotency-key` headers bound to `(tenant_id, metric, idempotency_key)` + SHA-256 `request_hash`; conflicting payload/amount replays fail closed with `409 IDEMPOTENCY_CONFLICT`, and expired/released keys fail closed with `409 RESERVATION_EXPIRED` / `RESERVATION_INACTIVE`.
5. **Durable Transactional Webhook Outbox (P0 — `supabase/migrations/20261119050000_webhook_event_outbox_dispatcher.sql`, `server/v1/domain-repository.ts`):** Added internal `private.enqueue_webhook_outbox_internal` (`REVOKE ALL FROM PUBLIC, anon, authenticated, service_role`) and same-transaction `AFTER INSERT OR UPDATE` triggers on `customers`, `conversations`, `messages` (strictly suppressing `is_internal_note = true` and `system_note`), `tickets`, and `data_privacy_requests` covering the full canonical event catalog (`customer.*`, `conversation.*`, `conversation.handoff`, `handoff.requested`, `message.created`, `operator.reply`, `ticket.*`, `privacy.deletion_requested`). Fixed `enqueueWebhookOutboxEvent` so outbox RPC errors propagate `503 WEBHOOK_OUTBOX_UNAVAILABLE` instead of being silently swallowed.
6. **Migration History Governance (P1 — `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`):** Reconciled runbook for `20` local migrations vs `17` registered cloud migrations (exact 9-to-9 history repair for applied V1 migrations + `3` expected pending Phase 2 / 2.5 migrations `20261119030000`–`20261119050000`).
7. **Distributed Realtime Transport (P1 — `server/v1/realtime-bus.ts`, `api/v1/events/stream.ts`, `server/v1/product-readiness.ts`):** Added pluggable `V1DistributedRealtimeTransport`, `SupabaseRealtimeBroadcastTransport` (`radmux:tenant:<tenantId>`), multi-instance `V1RealtimeBus` with strict tenant/customer/`operatorOnly` isolation and `Last-Event-ID` replay, and explicit `PARTIAL` readiness reporting (`mod-realtime-transport`) until verified on a live distributed broker.
8. **Production Worker Scheduling Contract (`docs/operations/WORKER_SCHEDULING_RUNBOOK.md`):** Documented `RADMUX_WORKER_SECRET` / `CRON_SECRET`, schedule intervals, bounded batch sizes, HTTP/lease timeouts, retries, dead-letter alerting, ban on serverless `setInterval`, the paused `vercel.json` routing prerequisite (`internal` not yet in rewrite allowlist), and explicit notice that workers are **NOT operational** until migrations are applied, routed, scheduled, and observed live.

### 16.2 Verification Status (Honest Boundaries)
- **PASS locally:** Hash lock verification (`package.json` & `bun.lock`), migration count (`20`), `compile_applet` (`vite build`), `lint_applet` (`tsc --noEmit`), ADR-0002 zero-Firestore / server-boundary / browser bundle secret scans, and full deterministic unit/contract suite (`107 pass, 1 live-env skip, 0 fail` across 27 files including `realtime-distributed.test.ts` + `api/health.test.ts`).
- **BLOCKED locally (executed in CI / owner-provisioned environments):** Clean PostgreSQL 17 migration replay (`supabase db reset`), live execution of SQL regression tests `0002`–`0016` (including expanded `0014`, `0015`, `0016`), remote Supabase CLI migration history repair & cloud push of the 3 pending migrations, live GitHub Actions workflow execution, live Supabase Realtime Broadcast multi-instance delivery, and live worker scheduler execution.

---

## 17. PHASE 2.5 ENGINEERING CLOSURE — 2026-11-19

This section records the Phase 2.5 Engineering Closure pass closing every remaining P0/P1 defect while strictly preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), **zero edits to any of the 20 existing migration files**, the **41-public-table invariant**, and the **Vercel production pause** (`vercel.json` untouched).

### 17.1 Additive Migration `21` (`20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`) & SQL Test `0017`
1. **Zero Raw `firebase_uid` Retention on Completed Jobs (P0-01.1):** Altered `private.privacy_deletion_jobs.firebase_uid` to drop `NOT NULL` with lifecycle check constraint `privacy_deletion_jobs_uid_lifecycle_check` enforcing `(status = 'completed' AND firebase_uid IS NULL) OR (status <> 'completed' AND firebase_uid IS NOT NULL)`. Unfinished/retrying jobs retain `firebase_uid`; `radmux_complete_privacy_deletion_job` atomically scrubs `firebase_uid = NULL` and sanitizes `stage_checkpoints_json` upon completion while preserving job/tenant/request metadata and zero-PII `audit_logs`.
2. **Schema Bug Fix in `radmux_claim_privacy_deletion_job` (P0-01.1b):** Fixed the operator-membership check join from `m.user_id` (non-existent) to `m.app_user_id = au.id` (actual column in `public.memberships`).
3. **Strict Verified Ownership for `voice_sessions` Redaction (P0-01.2):** Removed broad `OR firebase_uid = v_job.firebase_uid` from `radmux_complete_privacy_deletion_job`; redacts ONLY verified sessions matching `(customer_id = v_job.customer_id OR portal_account_id = v_job.portal_account_id OR conversation_id = ANY(v_conv_ids)) AND (customer_id IS NULL OR customer_id = v_job.customer_id)`. Unowned legacy sessions referencing the same UID are conservatively preserved and flagged via an operator security notification (`unowned_legacy_voice_sessions_flagged`) instead of risking cross-customer deletion.
4. **Full 14-Table PII Redaction Audit (P0-01.3):** Extended `radmux_complete_privacy_deletion_job` to also scrub `conversations.tags`, `conversation_assignments.reason`, `data_privacy_requests.reviewer_note`, and ALL `data_privacy_requests` for `(tenant_id, customer_id)` (including historical export requests).
5. **Atomic End-to-End Voice Session Idempotency RPC (P0-02):** Added `service_role`-only `SECURITY DEFINER` RPC `public.radmux_start_voice_session_idempotent(...)` that locks `public.tenant_subscriptions FOR UPDATE`, reclaims expired reservations, checks `(tenant_id, 'voice_minutes', idempotency_key)` + `request_hash` (`IDEMPOTENCY_CONFLICT`, `RESERVATION_EXPIRED`, `RESERVATION_INACTIVE`), returns the exact stored `public.voice_sessions` row on identical replay (`idempotent_replay: true`), and atomically inserts BOTH `public.voice_sessions` AND `private.quota_reservations` inside one transaction on fresh keys.
6. **Rollback-Scoped SQL Regression Test (`supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql`):** Added adversarial PG17 tests covering all P0-01 & P0-02 database invariants and wired `0017` into `.github/workflows/u0-2-remediation.yml` and `supabase/tests/0004_0008_least_privilege.test.ts`.

### 17.2 Backend & Realtime Closure
1. **Voice Session Idempotency & Quota Hardening (`server/v1/domain-repository.ts`, `server/v1/api-router.ts`, `server/v1/voice-idempotency.test.ts`, `server/v1/quota-reservation.test.ts`):**
   - Added canonical 10-field server-calculated SHA-256 fingerprint `computeVoiceSessionStartRequestHash` (never trusting client hashes).
   - Wired `SupabaseV1DomainRepository.startVoiceSession` to `rpc/radmux_start_voice_session_idempotent`, added concurrent in-flight coalescing & durable idempotency bindings to `InMemoryV1DomainRepository.startVoiceSession`, and forwarded `Idempotency-Key` on Customer Portal voice endpoints (`/api/v1/portal/voice/sessions`, `/api/v1/portal/voice/turns`) without creating orphaned duplicate conversations on retries.
   - Hardened `processVoiceTurn` in both repositories so `endSession: true` retries on completed sessions are idempotent (zero drifted `duration_seconds` re-patch) while new spoken turns on completed sessions fail closed with `409 VOICE_SESSION_ALREADY_COMPLETED`.
2. **Distributed Realtime Honesty & Observability (`server/v1/realtime-bus.ts`, `api/v1/events/stream.ts`, `server/v1/product-readiness.ts`, `server/v1/realtime-distributed.test.ts`):**
   - Replaced hardcoded `multiInstanceReady = true` on `SupabaseRealtimeBroadcastTransport` with explicit `publishReady`, `subscribeReady`, `multiInstanceReady = publishReady && subscribeReady`, `liveStagingVerified = false`, `missingSubscriberReason`, `lastPublishError`, and `lastSubscribeError`.
   - Made missing `channelBridge` and publish/subscribe errors explicitly observable (`onSubscribeError` / `onPublishError`), enforced duplicate event ID suppression on local & remote dispatch, added idempotent double-unsubscribe, exposed all readiness fields on SSE `connected`, and kept `mod-realtime-transport` strictly `PARTIAL`.
3. **Migration Inventory Reconciled:** `21` total ordered local migrations (`17` applied cloud migrations untouched + `4` expected pending Phase 2 / 2.5 migrations `20261119030000`–`20261119060000`, `41` `public` tables preserved). Updated `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` and `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`.

### 17.3 Honest Verification Boundaries
- **PASS locally:** Hash lock verification (`package.json` & `bun.lock`), migration count (`21`, zero edits to prior 20 files), `compile_applet` (`vite build`), `lint_applet` (`tsc --noEmit`), ADR-0002 / server-boundary / browser bundle secret scans, and all deterministic TypeScript test suites (28 files + `api/health.test.ts`, including `voice-idempotency.test.ts`, expanded `quota-reservation.test.ts`, expanded `realtime-distributed.test.ts`, and `0004_0008_least_privilege.test.ts`).
- **BLOCKED / NOT RUN locally (require CI or operator-provisioned staging/cloud credentials):** Git push & live GitHub Actions workflow execution (`.git` absent in container), local Docker/PostgreSQL 17 clean replay (`supabase db reset`) & live SQL execution of `0002`–`0017` (`supabase`/`psql`/`docker` absent), remote Supabase CLI migration history repair & cloud push of the 4 pending migrations, live Supabase Realtime Broadcast multi-instance staging verification, and live external worker scheduling.

---

## 18. PHASE 2.5 CI FAILURE REMEDIATION, PORTAL VOICE CONVERSATION BINDING & VOICE-TURN IDEMPOTENCY — 2026-11-20

This section records the Phase 2.5 CI remediation and targeted closure pass built on commit `5fac4469151486dcbf826e3cf2e6d5c2616d7879` while preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), **zero edits to all 21 prior sequential migrations**, the **41-public-table invariant**, and the **Vercel production pause** (`vercel.json` untouched).

### 18.1 PostgreSQL 17 CI Failure Remediation (SQL Suites `0002`–`0017`)
1. **Root Cause Fixed (`supabase/tests/0014_privacy_deletion_worker_and_redaction.sql`):** Replaced non-existent `public_key, allowed_origins` columns in `INSERT INTO public.widget_installations` with canonical columns `public_widget_key, allowed_domains` (`ARRAY['example.test']::TEXT[]`), resolving GitHub Actions Run `44693283226` / Job `136143953132`.
2. **Proactive Hidden `service_role` Privilege-Violation Fix (`0015`, `0016`, `0017`):** Migration `20261108225356` revoked `USAGE ON SCHEMA private FROM service_role`, and migrations `20261119020000`/`040000`/`050000` revoked all `private.*` table privileges from `service_role`. Direct `SELECT`/`UPDATE` test-harness statements on `private.quota_reservations` (`0015`), `private.webhook_outbox_deliveries` (`0016`), and `private.privacy_deletion_jobs` (`0017`) while `SET LOCAL ROLE service_role` was active would have failed in PG17 CI once `0014` passed. Wrapped all test-harness `private.*` inspections/mutations in `RESET ROLE; ... SET LOCAL ROLE service_role;` without weakening production least privilege.

### 18.2 Additive Migration `22` (`20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`)
1. **Atomic Portal Voice Session + Canonical Conversation Binding (P1 — Section 3):** Added `service_role`-only `SECURITY DEFINER` RPC `public.radmux_start_portal_voice_session_idempotent(...)` that locks `public.tenant_subscriptions FOR UPDATE`, validates subscription fail-closed BEFORE replay, verifies portal account & optional conversation ownership, creates **EXACTLY ONE** canonical `public.conversations` + opening `public.messages` row when `p_conversation_id IS NULL`, binds `public.voice_sessions.conversation_id`, and records `private.quota_reservations` in one atomic transaction.
2. **Durable Tenant-and-Session-Scoped Voice-Turn Idempotency (P1 — Section 4):** Created `private.voice_turn_idempotency` (`REVOKE ALL FROM PUBLIC, anon, authenticated, service_role`) with `service_role`-only `SECURITY DEFINER` RPCs `radmux_begin_voice_turn_idempotency`, `radmux_complete_voice_turn_idempotency`, and `radmux_abort_voice_turn_idempotency`.
3. **Privacy Erasure Integrity for Cached Voice-Turn Payloads:** Updated `public.radmux_complete_privacy_deletion_job` to also `DELETE FROM private.voice_turn_idempotency` for redacted voice sessions so zero spoken-turn PII survives after erasure.

### 18.3 Backend Repository & Test Suite Closure
- **Portal Voice Conversation Binding (`server/v1/domain-repository.ts`):** Removed the `!options?.idempotencyKey?.trim()` shortcut in BOTH `InMemoryV1DomainRepository.startCustomerPortalVoiceSession` and `SupabaseV1DomainRepository.startCustomerPortalVoiceSession`. First portal voice request without `conversationId` always creates exactly one canonical conversation bound to the voice session under the same tenant-scoped idempotency operation; retries & concurrent calls converge on the exact original `conversationId` + `session.id`; conflicting retries return `409 IDEMPOTENCY_CONFLICT` with zero new records.
- **End-to-End Voice-Turn Idempotency & Spoken Message Persistence (`server/v1/domain-repository.ts`):** Added deterministic server-derived `computePortalVoiceSessionStartRequestHash` and `computeVoiceTurnRequestHash`; wired durable turn idempotency across `processVoiceTurn` & `processCustomerPortalVoiceTurn` (replay check runs BEFORE `existing.status === 'completed'` for lost-response recovery of `endSession: true` turns; pre-commit validation/transcription failures abort cleanly without consuming quota or poisoning the key); added customer spoken message persistence into `public.messages` inside `SupabaseV1DomainRepository.processVoiceTurn`.
- **Fail-Closed Subscription Validation Ordering (Section 6):** Verified and tested in both PostgreSQL (`0017`) and TypeScript (`voice-idempotency.test.ts`) that `tenant_subscriptions` status/period validation runs fail-closed BEFORE idempotency replay (`402 SUBSCRIPTION_INACTIVE`).
- **Inventory Reconciled:** `22` total local migrations (`17` applied cloud migrations untouched + `5` expected pending Phase 2 / 2.5 migrations `20261119030000`–`20261119070000`, `41` `public` tables preserved). Updated `supabase/tests/0004_0008_least_privilege.test.ts` (Test 22), `server/v1/product-readiness.ts`, `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`, and `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`.

### 18.4 Honest Verification Status
- **PASS locally:** Hash lock verification (`package.json` & `bun.lock`), migration count (`22`), `compile_applet` (`vite build`), `lint_applet` (`tsc --noEmit`), ADR-0002 / server-boundary / browser bundle secret scans, static SQL schema/column audit across all 22 migrations & `0002`–`0017`, and all deterministic TypeScript test suites.
- **BLOCKED locally (require push to `RADMUX-ai/Radmux-voice-backup` `main` and GitHub Actions / local PG17 runtime):** Clean PostgreSQL 17 replay (`supabase db start`/`reset`/`lint`), live SQL execution of `0002`–`0017` against PG17, GitHub Actions `"U0-2 identity and schema remediation"` run on the resulting commit SHA (container lacks `.git`, `supabase`, `docker`, `psql`, `gh`), remote cloud migration repair/push, and live staging verification.

---

## 19. POST-CI GREEN FINAL HARDENING: ATOMIC VOICE-TURN FINALIZATION, CRASH RECOVERY & MULTI-INSTANCE CONCURRENCY — 2026-11-20

This section records the post-CI green final hardening pass built on verified green baseline commit `4887a2288285b646b48a374f581c862c7eb63c58` (GitHub Actions Run `44719248648`, `"U0-2 identity and schema remediation"` — **PASSED**) while preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), **zero edits to all 22 prior sequential migrations**, the **41-public-table invariant**, and the **Vercel production pause** (`vercel.json` untouched).

### 19.1 Additive Migration `23` (`20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`)
1. **Durable Checkpoint State Machine (`private.voice_turn_idempotency`):** Added `status IN ('in_progress', 'completed', 'needs_reconciliation')`, `stage IN ('validating', 'ai_executing', 'ai_completed', 'tts_completed', 'completed', 'needs_reconciliation')`, `irreversible_started`, bounded `lease_renewals` + `max_lease_deadline`, `spoken_text`, `ai_result_json`, `tts_result_json`, `provider_attempt_count`, `last_error_code`, and `last_error_message`.
2. **DB-Enforced Operation-Key Uniqueness (0 New Public Tables):** Added nullable `operation_key` + partial unique indexes (`WHERE operation_key IS NOT NULL`) on existing `public.messages`, `public.usage_records`, `public.human_handoffs`, and `public.tickets`.
3. **Single Atomic Database Finalization Boundary (`public.radmux_finalize_voice_turn_atomic`):** `service_role`-only `SECURITY DEFINER` RPC locking `public.voice_sessions FOR UPDATE` first (eliminating same-session transcript/turn_count overwrites and deadlocks), validating `idempotency_key`/`request_hash`/active `lease_token`, committing customer & assistant `messages`, `conversations`, `ai_runs`, `ai_response_evidence`, optional handoff `tickets` + `ticket_events` + `human_handoffs` + operator `notifications` + `handoff.requested` webhook outbox, serialized delta append onto locked `voice_sessions.transcript`, `usage_records`, `ai_runs`/`voice_minutes` quota settlements, and `private.voice_turn_idempotency` completion (scrubbing working checkpoint columns) in **ONE atomic PostgreSQL transaction**. External Gemini AI/TTS calls remain strictly outside database transactions.
4. **Safe Abort Fencing, Lease Renewal & Crash Recovery RPCs:** Hardened `radmux_abort_voice_turn_idempotency` to raise `P0001 VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS` whenever `irreversible_started = true` or `stage <> 'validating'`; added `radmux_renew_voice_turn_lease` (bounded max 10 renewals / `max_lease_deadline`, fences stale `lease_token` with `42501 VOICE_TURN_LEASE_LOST`) and `radmux_checkpoint_voice_turn` (enforces monotonic transitions and supports safe lease yield `p_release_lease = true` at `ai_completed`/`tts_completed`); hardened `radmux_begin_voice_turn_idempotency` to fail closed into `needs_reconciliation` (`UNCERTAIN_EXTERNAL_AI_OUTCOME`) on expired `ai_executing` leases instead of silently re-firing external model calls.
5. **Privacy Erasure Compatibility:** Updated `public.radmux_complete_privacy_deletion_job` to redact `public.ai_runs` (`query_text`, `normalized_query`, `response_text`, `handoff_reason`), clear `operation_key` on redacted `messages`/`tickets`, and purge ALL `private.voice_turn_idempotency` rows (including `in_progress`/`needs_reconciliation` checkpoints) in the same lock order (`voice_sessions` -> `voice_turn_idempotency`).

### 19.2 Backend Repository, External Provider Honesty & Multi-Instance Concurrency
- **Checkpoint-Driven Orchestration (`server/v1/domain-repository.ts`):** Refactored `SupabaseV1DomainRepository.processVoiceTurn` to separate pure read-only external AI orchestration (`executePureVoiceAiOrchestration`, zero DB writes) and TTS synthesis from the single atomic finalization call `radmux_finalize_voice_turn_atomic`; added awaited `radmux_renew_voice_turn_lease` before TTS (no `setInterval`), pre-commit-only abort, safe lease yield on transient TTS/finalization failures, and `409 VOICE_TURN_LEASE_LOST` / `409 VOICE_TURN_IN_PROGRESS` / `409 VOICE_TURN_NEEDS_RECONCILIATION` error mapping. Also hardened `InMemoryV1DomainRepository.processVoiceTurn` to re-read latest session state before appending turns.
- **External Provider Honesty:** Explicitly documented that `@google/genai` `models.generateContent` (transcription, text generation, TTS) has **no** native provider-level idempotency key; DB-owned writes are strictly atomic/idempotent while mid-AI crashes transition fail-closed to `needs_reconciliation` rather than falsely claiming provider-level exactly-once execution.
- **Multi-Instance Semantics:** `voiceTurnInFlight` coalesces strictly within the same Node/Bun process; cross-instance duplicates observe `in_progress` in PostgreSQL, perform bounded polling, and return `409 VOICE_TURN_IN_PROGRESS` when still active. Two different idempotency keys on the same session serialize under `voice_sessions FOR UPDATE` and append deltas without overwriting each other.
- **Test & Governance Updates:** Added all 17 deterministic fault-injection scenarios (`FI-01`–`FI-17`) in `server/v1/voice-idempotency.test.ts` backed by a stateful PostgreSQL transaction/rollback simulator; extended `supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql` with `P0-05` adversarial SQL tests; updated `supabase/tests/0004_0008_least_privilege.test.ts` (`23` migrations + Test 23), `server/v1/product-readiness.ts`, `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` (`23` local = `17` applied + `6` pending), and `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`.

### 19.3 Final Hardening Corrections After First PostgreSQL Replay

1. **Non-Sliding Absolute Voice-Turn Deadline:** `radmux_begin_voice_turn_idempotency` now checks `max_lease_deadline` before returning an apparently active lease and before stale-lease recovery. Recovery no longer advances the absolute deadline; a recovered lease is capped with `LEAST(max_lease_deadline, requested_lease_expiry)`. Once the absolute deadline is reached, the operation is fenced into `needs_reconciliation`; an expired `ai_executing` stage is reported as `UNCERTAIN_EXTERNAL_AI_OUTCOME`. SQL test `0017` covers both sliding-deadline prevention and expiry of an otherwise active lease.
2. **Privacy-Deletion / Voice Finalization Lock Order:** `radmux_complete_privacy_deletion_job` now locks the customer row and its portal-account rows before enumerating and locking that customer’s voice sessions; it then removes the corresponding private voice-turn checkpoints before mutating conversations/messages. The effective order is customer -> portal account -> voice session -> voice-turn idempotency -> conversation/message. This aligns deletion with the finalizer’s voice-session-first lock order and fences in-flight turns.
3. **Voice-Start Eligibility During Deletion:** The original service-role-only `radmux_start_voice_session_idempotent` and `radmux_start_portal_voice_session_idempotent` implementations are preserved behind restricted internal delegates. Both public RPC names are now service-role-only wrappers that use the shared customer/portal eligibility guard, lock and validate the customer identity, reject deleted or inactive records, and refuse a new voice session while a deletion request is `pending` or `in_review`. SQL test `0017` independently asserts that both the generic and dedicated Customer Portal voice-start paths reject a queued deletion.
4. **Canonical SQL Test Contracts:** Corrected P0-05 test calls to match the existing quota-reservation and privacy-deletion RPC signatures/return-column names. The test changes do not weaken production grants or least-privilege rules.

### 19.4 Governance Invariants

- **23 sequential local migrations**; Migration #23 is additive. All 22 prior migration files remain unchanged.
- **41 public tables preserved**; Migration #23 adds no new public tables. Additional operational state remains in `private`.
- `package.json` and `bun.lock` remain untouched by this hardening pass; CI Hash Lock Guard passes.
- ADR-0002 remains enforced: zero Firestore imports in the browser/server application paths.
- `vercel.json` remains unchanged with production deployment paused. No production deploy, worker scheduling, secret mutation, remote migration repair, or remote migration push was performed.

### 19.5 Verified GitHub Actions Evidence

- **Exact verified `main` SHA:** `194af077ca7126c8c004346b15236bd7ab480556`.
- **Workflow:** [U0-2 identity and schema remediation — Run 44770107254](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/44770107254) — **SUCCESS, 40/40 steps**.
- The exact head commit cleanly started isolated PostgreSQL 17, replayed all 23 migrations from an empty local database, executed SQL security regression suites `0002`–`0017` (including the P0-05 absolute-lease, privacy-deletion and both voice-start-guard assertions), and completed `supabase db lint --fail-on error` with `No schema errors found`.
- CI passed the package/lock hash guard, frozen dependency installation, TypeScript contract check, production build, zero-Firestore/server-boundary/browser-secret scans, and all configured application test suites (identity/RBAC, persistence, privacy deletion, quota, voice idempotency, webhook outbox, distributed realtime, widget, RAG/AI, sandbox E2E, adversarial multi-tenancy, product-readiness, frontend routing, and API health).
- The final API verification also passed the PostgREST error mapping path: queued customer deletion is surfaced as `409 CUSTOMER_DELETION_PENDING`, inactive/unavailable portal identities are mapped to the appropriate authorization/domain errors, and the repository test asserts that a rejected Portal voice start creates no new conversation.
- Earlier intermediate CI runs correctly caught malformed dollar delimiters and a missing `service_role` grant on the generic guarded voice-start wrapper. Both were corrected; the final run above is the authoritative verification result.

### 19.6 Remaining Release Gates

- **Supabase Cloud:** The six migrations `20261119030000` through `20261120000000` remain pending according to the migration-history runbook. Do not infer they are applied remotely from the green local-PG17 CI replay.
- **Staging/live providers:** Live Gemini voice/audio, actual external scheduler execution, distributed realtime delivery across deployed instances, and full browser E2E against a live staging deployment are not verified by this CI run.
- **Production:** Remote migration-history repair/push, worker route activation/scheduling, secrets changes, and Vercel deployment remain paused pending a separately approved release window.

---

## 20. V1 COMMERCIAL RELEASE COMPLETION, DUAL-APP UX, EXTERNAL WIDGET & QA CERTIFICATION — 2026-11-21

This section is the authoritative current operational snapshot built atop verified CI baseline `194af077ca7126c8c004346b15236bd7ab480556` while preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), **zero edits to all 23 sequential migrations**, the **41-public-table invariant**, and the **Vercel production pause** (`vercel.json` untouched).

### 20.1 Completed V1 Application & Product Deliverables
1. **Gate 1 Cloud & Migration Audits:** Created `docs/operations/CLOUD_READINESS_REPORT.md` (documenting `ENVIRONMENT_UNVERIFIED`, static SQL audit of `private.privacy_deletion_jobs`, PITR, and paused Vercel posture) and `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md` (complete 23-migration reconciliation matrix: 17 applied / 6 pending + preflight SQL).
2. **Section 7 Product Health Center (8-Layer Evidence, RBAC, Zero Percentages):** Upgraded `server/v1/product-readiness.ts`, `server/v1/api-router.ts`, `src/lib/api/v1-client.ts`, and `src/features/health/ProductHealthCenterSection.tsx` to expose 12 capabilities across 8 explicit operational layers (`ui`, `api`, `database`, `authRls`, `storage`, `provider`, `worker`, `deployment`), restricted `/api/v1/health/product-readiness` to `super_admin | tenant_owner | tenant_admin | operations_manager` (`403 PRODUCT_HEALTH_FORBIDDEN` for lower roles), and removed all percentages and progress bars from the UI.
3. **App A — Business Admin & Operator Workspace (`/admin/*`):**
   - Visually distinct Dark Obsidian executive workspace with zero raw route leaks (`BusinessLoginPage.tsx` header updated; `RoleGatewayPage.tsx` split dark App A vs warm light App B).
   - Built & mounted 4-step Guided Business Onboarding Wizard (`src/features/onboarding/BusinessOnboardingWizard.tsx` in `OverviewSection.tsx`).
   - Replaced static global search in `src/App.tsx` with null-safe live backend search across conversations, customers, tickets, and KB documents.
   - Added real CRM CSV Import modal (`CustomersCrmSection.tsx`) with file upload/paste, preview table, duplicate detection, and `POST /api/v1/customers` persistence.
4. **App B — Customer Portal (`/portal/:tenantSlug/*`):**
   - Complete warm light-first redesign (`.rmx-customer-portal`, `#F8FAFC` canvas, `#FFFFFF` cards, `#0F766E` deep teal accents) across `CustomerLoginPage.tsx`, `CustomerPortalView.tsx`, `CustomerLiveVoicePage.tsx`, plus new `CustomerHomePanel.tsx` and `CustomerNotificationsPanel.tsx`.
   - Added responsive 5-tab fixed mobile bottom navigation bar (`data-testid="portal-mobile-bottom-nav"`) and fixed narrow mobile header badge wrapping (`390×844`).
5. **External Non-React HTML Website Widget (`/widget/radmux-loader.js`):**
   - Created standalone zero-React host test page `/public/widget-external-test.html` embedding `/widget/radmux-loader.js` (`wdg_arasb_live_v1`).
   - Fixed canonical V1 config field normalization (`widgetTitle`, `welcomeMessage`, `primaryColor`) inside `public/widget/radmux-loader.js` so dynamic launcher copy, welcome message, chat, and ticket tab all hydrate and execute cleanly.
6. **Section 8 Mandatory 10-Point Security Suite & Section 12 Release Documentation:**
   - Added `server/v1/v1-release-workflows-and-security.test.ts` (10/10 pass covering 401 unauth, 403 RBAC, cross-tenant denial, cross-customer isolation, zero internal note/comment leakage, draft KB isolation, widget origin CORS allowlist, prompt injection + `SRC-SHA-061` price guardrail, fail-closed binary upload rejection, and privacy export + erasure request).
   - Produced `docs/qa/UI_ACCEPTANCE_REPORT.md`, `docs/qa/E2E_REPORT.md`, `docs/qa/SECURITY_REPORT.md`, and `docs/releases/V1_RELEASE_READINESS.md`.

### 20.2 Verified Local Evidence vs. Blocked Cloud Gates
- **VERIFIED locally:** `compile_applet` + `lint_applet` pass, `bun test` (**136 pass, 1 live-env skipped, 0 fail** across 23 files), ADR-0002 zero-Firestore scan, `dist/` browser secret scan, `package.json` & `bun.lock` SHA-256 lockfile invariants, and 6 real headless Chromium desktop/mobile/external-widget QA captures (`.aistudio/artifacts/computer_use/qa_*.png`) with 0 console errors.
- **ENVIRONMENT_UNVERIFIED / BLOCKED (Release Decision: GO for Staging / NO-GO for Commercial Production):** Live Supabase migration push (`elsnfkftiyxutdcsswee`, 6 pending migrations), live Firebase Auth verification, live `GEMINI_API_KEY` / Gemini Live audio streaming, private Cloud Storage bucket ACLs, multi-instance Staging Realtime, external Cron worker deployment, and Vercel Staging/Production unpause (`vercel.json` remains paused). Also note `.git` / `git` binary is absent in this container, so changes exist in the workspace ready for synchronization to `main`.

---

## 21. POST-HANDOFF ENGINEERING HARDENING, PRODUCTION ASSET HYGIENE & STAGING EXECUTION — 2026-11-21

This section is the **authoritative current operational snapshot**, continuing from verified GitHub `main` handoff baseline `38ea1289874c448b21d94af27396bb7189ecde93` while preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), **zero edits to all 23 sequential migrations**, the **41-public-table invariant**, and the **Vercel production pause** (`vercel.json` untouched).

### 21.1 Completed Post-Handoff Hardening (Priorities 0–7)
1. **Priority 0 — Baseline & CI Workflow Wiring:**
   - **Honest Baseline / CI Status:** Live GitHub remote `main` (`38ea1289874c448b21d94af27396bb7189ecde93`) and GitHub Actions run status **cannot be queried from inside this container** (`.git/` metadata and `gh` CLI are absent). Therefore, current-commit GitHub Actions CI status is explicitly `PENDING_SYNC_TO_MAIN`.
   - Hardened `.github/workflows/u0-2-remediation.yml` to enforce production `dist/` asset hygiene (`test ! -e dist/widget-external-test.html` and `test -f dist/widget/radmux-loader.js`) and execute the newly hardened suites (`server/v1/v1-release-workflows-and-security.test.ts`, `server/v1/live-supabase-staging-rls.test.ts`, and `server/v1/first-owner-bootstrap-lifecycle.test.ts`) inside the `verify` job.
2. **Priority 1 — Release-Blocking Production Asset Exposure Removed:**
   - Deleted `/public/widget-external-test.html` so it can never be emitted into `dist/` or deployed publicly.
   - Created neutral non-customer dev/test fixture `/tests/fixtures/widget-external-host.html` (outside `public/`, accepts `?key=`) and mounted it in `vite.config.ts` strictly inside `configureServer` when `process.env.NODE_ENV !== 'production'` at `/__dev__/widget-external-test.html` (`Cache-Control: no-store`, never mounted in preview/production).
   - Updated `server/v1/product-readiness.ts` widget evidence metadata to point to `tests/fixtures/widget-external-host.html` / `/__dev__/widget-external-test.html`.
   - Verified production build output: `dist/widget-external-test.html` is **ABSENT**, while `dist/widget/radmux-loader.js` (`20,987` bytes) remains **PRESENT**.
   - Audited `wdg_arasb_live_v1`: exists ONLY in local `InMemoryV1DomainRepository` sandbox seeds (`server/v1/domain-repository.ts`) and test suites (`0` occurrences in `supabase/migrations/`). Live remote `public.widget_installations` is `ENVIRONMENT_UNVERIFIED` — no remote key was blindly rotated/revoked. Flagged 3 pre-existing Phase 0 `.zip` archive files in `public/` (`RADMUX_PHASE0_*.zip`, `RADMUX_U0_1_REMEDIATION_HANDOFF.zip`) for pre-production operator cleanup.
3. **Priority 2 — Migration Release Documentation Reconciled:**
   - Reconciled all authoritative docs (`docs/releases/V1_RELEASE_READINESS.md`, `docs/qa/SECURITY_REPORT.md`, `docs/operations/CLOUD_READINESS_REPORT.md`, `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md`, `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`, `PROJECT_STATE.md`) to one consistent fact set: **23 local migrations**, **17 previously recorded remote entries** (`8` timestamp-aligned + `9` MCP timestamp drift), **exact 6 genuinely pending migrations** (`20261119030000`, `20261119040000`, `20261119050000`, `20261119060000`, `20261119070000`, `20261120000000`), history **NOT YET REPAIRED**, and mandatory dry-run gate (`supabase db push --dry-run` must propose **ONLY** those 6). Zero stale `20261118000000` references remain.
4. **Priority 3 — Strict Evidence Tiering & Staging-Gated Live RLS Suite:**
   - Relabeled `server/v1/v1-release-workflows-and-security.test.ts` explicitly as `[Local Sandbox API]` (`LOCAL_SANDBOX_API_REGRESSION`) — never conflated with live PostgreSQL RLS.
   - Added `server/v1/live-supabase-staging-rls.test.ts`: enforces fail-closed Production target refusal (`PRODUCTION_TARGET_FORBIDDEN` when `RADMUX_STAGING_TARGET_ENV=production`, `NODE_ENV=production`, or `VERCEL_ENV=production`), rejects duplicate tenant/customer test fixtures, skips cleanly without false pass when Staging credentials are absent (`STAGING_CREDENTIALS_UNAVAILABLE`), and verifies live PostgREST cross-tenant SELECT/INSERT/UPDATE/DELETE, cross-customer isolation, `service_role`-only RPC denial, private Storage bucket isolation, and internal-note API checks against Staging.
5. **Priority 4 — First Owner Bootstrap 10-Point RS256 Lifecycle Contract:**
   - Added `server/v1/first-owner-bootstrap-lifecycle.test.ts` exercising real WebCrypto RS256 JWT signing + `StaticJwksProvider` + `evaluateBootstrapRequest` + `evaluateIdentityMeRequest` + `evaluateV1ApiRequest` (`RADMUX_ENABLE_V1_SANDBOX=false`) across all 10 scenarios (invalid `aud` `401`, interrupted claim provision `503` + retry `409 AUTH_CLAIMS_REFRESH_REQUIRED`, browser privilege spoofing `403 CLIENT_IDENTITY_SPOOFING_REJECTED`, idempotent `app_users` upsert with 0 memberships -> `403 ACCESS_PENDING`, privileged `tenant_owner` membership + permissions, session recovery, logout `401` + re-login, and foreign-tenant `403 TENANT_ACCESS_DENIED`). Live Firebase/Supabase execution remains `BLOCKED`.
6. **Priority 5 — Expanded Current-Build Headless Chromium QA:**
   - Executed fresh real headless Chromium QA (`playwright-cli`) against the hardened build across Desktop `1440×900` and Mobile `390×844` (`0` console errors, `0` horizontal overflow), inspecting and saving accessible screenshots under `.aistudio/artifacts/computer_use/qa_p5_*.png`: Admin Overview + 4-step Onboarding, 3-Pane Admin Inbox + reply, CRM CSV Import (`مهدی شریفی`) + Live Global Search, Product Health Center (`0` `%` signs, `0` progress bars), Dev-Only Widget Fixture `/__dev__/widget-external-test.html`, Portal Tickets empty + populated Ticket Detail (`TKT-1405-339`), Notifications, Profile & Privacy, and Mobile `390×844` Chat & 5-tab bottom nav.
7. **Priorities 6 & 7 — Staging Blueprint & Executable Acceptance Sequence (A–S):**
   - Documented complete Staging Environment Blueprint (isolated Staging Supabase + Firebase + Vercel Preview/Staging + private Storage + non-prod Gemini + cron workers + secret matrix) and step-by-step executable Staging Release Acceptance Sequence (Steps A–S with exact commands, pass conditions, and abort criteria) inside `docs/releases/V1_RELEASE_READINESS.md`.

### 21.2 Release Decision & Remaining Cloud Blockers
- **Local Verification:** `compile_applet`, `lint_applet`, full `bun test` suite (25 files), `dist/` asset hygiene, lockfile SHA-256 invariance, ADR-0002 zero-Firestore scan, and expanded headless Chromium QA — **PASS (Local)**.
- **GitHub Actions CI (Current Workspace Changes):** **PENDING_SYNC_TO_MAIN** (must be pushed to `main` and verified green in `U0-2 identity and schema remediation` before Staging deploy).
- **Staging / Live Cloud Gates:** **BLOCKED / ENVIRONMENT_UNVERIFIED** until an isolated Staging environment is provisioned and Steps A–S in `docs/releases/V1_RELEASE_READINESS.md` pass cleanly.
- **Commercial Production Verdict:** **NO-GO** until CI is green on the resulting commit SHA, Staging Steps A–S pass 100%, and a separately approved Production release window executes migration history repair, dry-run verification (exact 6 pending), migration push, worker activation, and Vercel unpause.

---

## 22. FINAL SECURITY HARDENING, LIVE TEST VALIDITY & STAGING GATE — 2026-11-21

This section is the **authoritative current operational snapshot**, continuing from verified GitHub `main` baseline `ba0b4be30342e48205fbd7fdfcd59914f5fab939` while preserving **ADR-0002** (zero Firestore), the **CI Hash Lock Guard** (`package.json` & `bun.lock` untouched), **zero edits to all 23 sequential migrations**, the **41-public-table invariant**, and the **Vercel production pause** (`vercel.json` untouched).

### 22.1 Strict Evidence Classification & Remote Baseline Status
- **GitHub `main` HEAD & Remote CI Status (`BLOCKED` inside container):** Expected baseline commit is `ba0b4be30342e48205fbd7fdfcd59914f5fab939`. Because `.git/` metadata and the `gh` CLI are absent in this container, live remote `main` HEAD verification and remote GitHub Actions run IDs/statuses cannot be queried from here and are classified **`BLOCKED`** until workspace changes are synchronized to `main` and evaluated by GitHub Actions.
- **Target Remote Supabase Project (`elsnfkftiyxutdcsswee`) (`BLOCKED` / `ENVIRONMENT_UNVERIFIED`):** Kept strictly closed — `23` local migrations, `17` previously recorded remote entries (`8` aligned + `9` MCP drift), exact `6` genuinely pending (`20261119030000`–`20261120000000`), history **NOT repaired**. Zero remote migrations applied, zero secret mutations, zero worker activations, zero paid infrastructure created, `vercel.json` remains paused.

### 22.2 Concrete Hardening Delivered (Priorities 1–5 — `LOCAL_VERIFIED`)
1. **Priority 1 — Vite `allowedHosts` Security Fix (`LOCAL_VERIFIED`):**
   - Created `server/dev/vite-allowed-hosts.ts` (`parseAndValidateAllowedHostname`, `resolveViteAllowedHosts`, `InvalidViteAllowedHostError`) and `server/dev/vite-allowed-hosts.test.ts` (4/4 unit & static guard tests PASS).
   - Removed unrestricted `allowedHosts: true` from both `server` and `preview` in `vite.config.ts`; replaced with explicit validated hostname resolution (`localhost`, `127.0.0.1`, `::1`, plus exact single hostnames from `RADMUX_DEV_ALLOWED_HOSTS`, `APP_URL`, and `NG_ALLOWED_HOSTS`). Rejects `*`, `.run.app`, `.googleusercontent.com`, `.com`, wildcard suffixes, paths, userinfo, and bare labels.
   - Added explicit `404` blocker for `/__dev__` and `/__dev__/*` in `vite.config.ts` `configurePreviewServer`, and documented commented `# RADMUX_DEV_ALLOWED_HOSTS=` in `.env.example`.
   - Verified via live HTTP probes against Dev (`3000`) and Preview (`4173`): loopback + exact AI Studio preview host `200`, untrusted hosts (`random-untrusted-99421.example.net`, `evil-attacker.run.app`, `evil.googleusercontent.com`) `403`, `/__dev__/widget-external-test.html` returns `200` on Dev and `404` on Preview.
2. **Priority 2 — Valid Positive & Negative Live Staging RLS Suite (`LOCAL_VERIFIED` guards / `BLOCKED` live Staging):**
   - Rebuilt `server/v1/live-supabase-staging-rls.test.ts` to prohibit `elsnfkftiyxutdcsswee` (`FORBIDDEN_UNVERIFIED_PROJECT_REFS`) and Production, pin `STAGING_APPROVED_PROJECT_REF` + exact `${ref}.supabase.co` hostname, require `RADMUX_STAGING_PROTECTED_ENV=true`, and **fail hard (never skip)** when `RADMUX_REQUIRE_LIVE_STAGING_RLS=true`.
   - Runs **positive controls** for Tenant A and Tenant B before negative cross-tenant SELECT/INSERT/UPDATE/DELETE attacks (verifying both HTTP denial and unchanged `service_role` DB state).
   - Provisions real Customer A conversation, public + internal messages, ticket, and public + internal `ticket_events` so positive own-access, negative cross-customer denial, and zero internal-note leak are proven on real non-empty rows.
   - Uploads a real Staging Storage object, proves Tenant A `200` read, proves `anon` and Tenant B denial, deletes object, and verifies deletion.
   - Confirms privileged RPC existence via `service_role` first (fails `BLOCKED_PENDING_MIGRATION` on `404`/`PGRST202` instead of treating `404` as pass) and fails loudly if cleanup fails.
3. **Priority 3 — Controlled Server-Only Initial-Owner Provisioning (`LOCAL_VERIFIED` contract / `BLOCKED` live Staging):**
   - Created server-only `server/identity/first-owner-provisioning.ts` (`provisionInitialTenantOwner`, `FirstOwnerProvisioningError`, `FirstOwnerProvisioningRepositoryPort`) matching every invariant of `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` (strictly server-only; never exposed as an open HTTP route).
   - Implemented `FirstOwnerProvisioningRepositoryPort` (with per-tenant lock serialization modeling `SELECT ... FOR UPDATE`) on `InMemoryFoundationRepository` in `server/supabase/admin-client.ts`.
   - Upgraded `server/v1/first-owner-bootstrap-lifecycle.test.ts`: eliminated all `foundationRepo.seedMembership(...)` usage; preserves all RS256/aud/claim-retry/spoofing/`ACCESS_PENDING`/recovery/logout/foreign-tenant tests and adds tests for placeholder refusal, pre-bootstrap refusal, concurrent provisioning race (`1` winner + `1` `TENANT_ALREADY_HAS_ACTIVE_OWNER`), anti-elevation refusal, interrupted audit-write recovery, idempotent replay, and static SQL runbook parity on `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`.
   - Explicitly notes live Staging PostgreSQL provisioning executes `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` directly over privileged SQL (PostgREST cannot open multi-statement `FOR UPDATE` transactions without adding a migration).
4. **Priority 4 — CI & Protected Staging Workflows (`LOCAL_VERIFIED` YAML / `BLOCKED` live run until push):**
   - Updated `.github/workflows/u0-2-remediation.yml` to guard against `allowedHosts: true`, run `server/dev/vite-allowed-hosts.test.ts`, and execute a new `ui-acceptance-artifacts` job that runs `scripts/verify-ui-acceptance.mjs` and uploads `radmux-ui-acceptance-${{ github.sha }}` (90-day retention) via pinned `actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02`.
   - Created separate protected manual workflow `.github/workflows/staging-live-verification.yml` (`workflow_dispatch`, `environment: staging`, `RADMUX_REQUIRE_LIVE_STAGING_RLS: "true"`, explicit refusal of `elsnfkftiyxutdcsswee` and Production).
5. **Priority 5 — Reproducible 9-Screen UI Acceptance Runner & Retained Manifest (`LOCAL_VERIFIED`):**
   - Created `scripts/verify-ui-acceptance.mjs` and executed it against the hardened local dev server: captured all 9 required screens (`1440×900` & `390×844`) with `totalConsoleErrors: 0`, `hasProgressBar: false`, `overflowX: false`, `mobileOverflow: false`, and SHA-256 manifest at `.aistudio/artifacts/computer_use/ui-acceptance-manifest.json`.

### 22.3 Release Decision
- **Local Verification:** **`LOCAL_VERIFIED`** (`compile_applet`, `lint_applet`, full `bun test` suite 146 pass / 2 live-env skipped / 0 fail across 26 files, live Vite Dev/Preview Host allowlist + dev-only fixture HTTP probes, 9-screen Chromium UI acceptance + SHA-256 manifest, `dist/` asset hygiene, ADR-0002 zero-Firestore, lockfile SHA-256 invariance).
- **Staging Verification:** **`BLOCKED`** (requires pushing changes to `main`, green `u0-2-remediation.yml` CI on exact SHA, provisioning an isolated Staging Supabase/Firebase/Vercel environment distinct from `elsnfkftiyxutdcsswee`, and running `.github/workflows/staging-live-verification.yml` + Steps A–S).
- **Production Release Decision:** **`NO-GO`** (`PRODUCTION_VERIFIED` not met).





## 23. CURRENT MAIN / CI CLOSURE & PRIVATE OPERATIONAL RLS HARDENING — 2026-11-23

### 23.1 Verified GitHub and CI Baseline
- **Tested code SHA:** `d52a3994483c257d81aee993a5107e56da2a4d47`.
- **GitHub Actions Run #392:** [SUCCESS](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/45178797468).
- Main verification job: **41/41 steps passed**. Local UI acceptance/artifact job: **11/11 steps passed**.
- Clean PostgreSQL 17 replay: all **25 local migrations** applied to isolated CI database.
- SQL security suites: `0002`–`0018`; `supabase db lint --fail-on error`: no schema errors.
- TypeScript, Production Build, dependency lock/hash guard, ADR-0002 zero-Firestore scan, browser/server boundary scan, API/domain regression, widget security, Gemini Live browser/session, privacy/multitenancy and configured E2E contract suites passed.
- UI acceptance captured 9 desktop/mobile screens and uploaded a SHA-256 manifest. This is local browser evidence, not live Vercel deployment.

### 23.2 Engineering Changes Delivered
1. **Gemini Live reconnect idempotency:** removed duplicate `onReconnect` emission on GOAWAY; `resume()` owns the single reconnect notification. Commit `5926c774b8d3d6b2ce9baa0f4677ce242acc4006`.
2. **CI browser runner compatibility:** pinned Playwright 1.51.1 UI acceptance to `ubuntu-24.04`. Commit `fb5730e6887e77679d4eb0e0515a7a3300ba27b9`.
3. **Private operational table security:** added migration `20261123010000_private_operational_tables_rls_hardening.sql` and SQL regression `0018_private_operational_tables_rls_hardening.sql`. Enables RLS on four private operational tables with zero policies and no FORCE RLS; revokes direct DML grants from `PUBLIC`, `anon`, `authenticated`, and `service_role`. It checks existence, postgres ownership and absence of prior policies before changing anything.
4. **CI coverage:** migration inventory is now 25 files; clean replay and SQL test 0018 are part of `.github/workflows/u0-2-remediation.yml`.

### 23.3 Read-Only Cloud Snapshot — No Remote Mutation
- Supabase project `elsnfkftiyxutdcsswee` / `radmux-platform`: `ACTIVE_HEALTHY`, PostgreSQL 17.11; environment role remains `ENVIRONMENT_UNVERIFIED`.
- Remote history: 17 entries (8 aligned foundation + 9 MCP timestamp drift); 25 local files; 8 pending migrations #18–#25.
- Public schema: 41 tables, all 41 with RLS and FORCE RLS.
- Private schema: only `private.privacy_deletion_jobs` currently exists; quota, webhook and voice-turn tables/RPCs remain absent remotely until migrations #19/#20/#22 and dependent migrations are applied.
- Storage: `knowledge-documents` and `portal-attachments`, both private. `vector` exists; `pg_cron` is absent.
- Current row counts: 1 tenant; 0 app users; 0 memberships; 0 customers; 0 conversations; 0 tickets.
- No migration-history repair, remote `db push`, Storage mutation, Firebase mutation, secret update, scheduler activation or Vercel deployment was performed.
- Private-table RLS warning and Advisor inconsistency are documented in `docs/operations/CLOUD_READINESS_REPORT.md`.

### 23.4 Vercel / Provider / Release Posture
- Vercel project `radmux-voice-backup` remains on an older READY production deployment; current `main` is not confirmed deployed.
- `vercel.json` intentionally retains `deploymentEnabled: false`; V1/internal rewrites in source are not active until a deliberate deployment.
- Vercel environment inventory: 21 variables, Production-targeted only; no Preview-specific variables. Firebase Admin service-account values, `GEMINI_API_KEY`, first-owner operator secret, worker/cron secret, and webhook encryption key are absent.
- Firebase Console configuration is delegated to Google AI Studio for Firebase project `gen-lang-client-0822250250`; no Firebase fix is claimed here.
- Worker activation, live Gemini text/audio, live widget/portal round-trip, live Staging RLS workflow and Production deployment remain blocked.
- **Release decision: local code/CI PASS; live Staging BLOCKED; Commercial Production NO-GO.**

Historical Sections 1–22 above are retained as engineering checkpoints. Section 23 is the current authoritative snapshot for 2026-11-23.


---

## 24. CURRENT AUTHORITATIVE SNAPSHOT — LIVE PRODUCTION RECONCILIATION & PUBLIC-ASSET HARDENING (2026-11-25)

**This section supersedes earlier operational, migration-count, credentials, and deployment statements in Sections 1–23.** Older entries remain as chronological history, not as current instructions.

### 24.1 Exact Baseline and Work Committed

- Repository: `RADMUX-ai/Radmux-voice-backup`, default branch `main`.
- Latest main head at this snapshot: `93344863b02c6a7b5eb97eb499f0c617d64aba13`.
- Production static-asset allowlist implementation: `9f845bb090f7cd15bf9580b43899e2bad5d4cc86`.
- CI asset-leak assertions + asset helper regression test inclusion: `30246f638b4be86e6c651f6be45f67f234d54e30`.
- Production migration runbook correction: `36872e7afa3e9226137dd0929882181ca8903bd7`.
- Current cloud/readiness documentation refresh: `fa42f51ccd050b67388d52493eaf12708e48718d`, `2f87d81c458b428dc8a9926da3d5c204b23549b0`, `c9156a59ab1e5fe926ab6c0123f40ebfa4b859fb`, and `93344863b02c6a7b5eb97eb499f0c617d64aba13`.
- Current-head CI is **NOT VERIFIED** in this session. The combined-status query for the latest code/documentation head returned no status entries; this is not a passing test result and not evidence of failure.

### 24.2 Production Identity and Recovery Gate

- Supabase project: `radmux-platform`, ref `elsnfkftiyxutdcsswee`, PostgreSQL 17.11, `ACTIVE_HEALTHY`.
- The project owner explicitly confirmed this connected project is Production. Do not call it Staging and do not point Staging destructive fixtures at it.
- Supabase organization plan is Free.
- A full recoverable PostgreSQL backup and successful isolated restore were not proven. The current tool container did not have Supabase CLI or `pg_dump`; no attempt to bypass this was made.
- **No Production migration repair, pending migration push, DDL, owner provisioning, seed write, Storage mutation, secret mutation, scheduler activation, or deployment was performed by this session.**

### 24.3 Corrected Live Migration Inventory

| Item | Live count |
|---|---:|
| Local migration files | 25 |
| Remote Supabase history entries | 20 |
| Aligned foundation entries | 8 |
| Previously applied local V1 migrations with 9 server timestamps | 9 |
| Newly applied migrations with server-generated timestamps | 3 |
| Remote history entries to reconcile | 12 |
| Genuinely pending local migrations | **5** |

Three migrations that older November 23 documents incorrectly listed as pending are now represented in Production:
- local `20261119030000` → remote `20261125085333` / `privacy_deletion_worker_rpcs`
- local `20261119040000` → remote `20261125085352` / `atomic_subscription_quota_reservations`
- local `20261119050000` → remote `20261125085415` / `webhook_event_outbox_dispatcher`

They must **not** be replayed. Exactly five local migrations remain pending: `20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, and `20261123010000`.

There are 12 remote-generated timestamps (the earlier nine plus the three above) to reconcile by Supabase CLI. The canonical procedure is in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`. Its post-repair dry run must propose exactly the five pending migrations and nothing else.

### 24.4 Supabase Schema, Storage and Data

- Public schema: 41 tables; all 41 have RLS and FORCE RLS enabled.
- Private schema currently has three operational tables: `privacy_deletion_jobs`, `quota_reservations`, and `webhook_outbox_deliveries`. All three currently have RLS disabled; direct-grant audit returned only `postgres` for table privileges. Final hardening migration #25 remains pending.
- `private.voice_turn_idempotency`, the voice-turn/finalization RPC family, and initial-owner provisioning RPC are absent from Production.
- Storage buckets `knowledge-documents` and `portal-attachments` are private; `storage.objects` count was 0 at the read-only audit.
- `vector` 0.8.2 is installed; `pg_cron` is not installed.
- Security Advisor and Health Advisor returned no findings. Performance Advisor returned 52 informational unindexed-FK findings.

Production data counts at the read-only audit:
- 1 tenant (`arasb-diesel` / آراسب دیزل), 1 tenant settings row.
- 0 app users, 0 memberships, 0 customers, 0 conversations, 0 messages, 0 tickets.
- 4 knowledge sources, 4 knowledge documents, 4 document versions, 482 knowledge chunks.
- 0 processing jobs, 0 AI runs, 0 AI evidence rows, 0 voice sessions, 0 widget installations, 0 channel integrations, 0 usage records, 0 Storage objects.

All four ARASB documents remain `draft` with no `storage_path`. All 482 chunks have deterministic-hybrid-64d 64D vectors, not native Gemini semantic embeddings. The current hybrid retrieval implementation uses the same provider/vector space and lexical matching, but relevance must still be evaluated with approved content. Do not publish these Draft documents or pending commercial facts without owner/sales approval and effective dates.

### 24.5 AI, Voice, Gemini and Firebase

- The current source implements grounded text orchestration, Gemini Live ephemeral-token provisioning, browser PCM audio capture/playback, TTS (`gemini-3.8-flash-lite-tts`) and audio transcription (`gemini-3.5-transcribe`). Live provider round-trips are not verified.
- Gemini Live model is configured in source as `gemini-3.8-live`; text model as `gemini-3.8-flash`. Model identifiers in code do not prove credentials or runtime success.
- Vercel Production secret records exist for `GEMINI_API_KEY`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`; the Vercel API returned encrypted metadata only (`decrypted=false`) and did not reveal values. The value fields were not available to validate. Earlier wording that called these values empty or valid is not supported; current status is `PRESENT_BUT_VALUE_UNVERIFIED`.
- Those secrets are Production-targeted only; Preview does not have the same set.
- The following Worker/operator secret records were not found: `RADMUX_WORKER_SECRET` / `CRON_SECRET`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`, and `RADMUX_FIRST_OWNER_PROVISIONING_SECRET`.
- No live user or tenant Owner exists yet; first-owner provisioning remains blocked by the absent RPC and live identity/transaction test.

### 24.6 Vercel and Deployment

- Vercel project: `radmux-voice-backup`; framework Vite; SSO protection enabled; automatic Git deployment disabled.
- Current READY Production deployment still runs SHA `4ee893b63db0c197744761f428c7db79168f1099`.
- Latest observed Preview deployment remains on an older SHA (`3b298394...`); it is not a current staging environment with validated secrets.
- `main` changes described in 24.1 are not deployed. No Vercel deployment was initiated.

### 24.7 Production Static-Asset Exposure Mitigation

The older Production source commit includes internal AI Studio source corpus, uploaded-document registry, comprehensive ARASB knowledge corpus, Batch 7 commercial-facts JSON and engineering prompts under `public/assets/aistudio`. The old `vite.config.ts` used Vite's default public directory behavior. The project is SSO-protected, and direct anonymous retrieval of the old artifact was not independently verified in this session; treat it as a release-blocking artifact-surface risk rather than claiming an unauthenticated leak was proven.

A corrective source change now:
- sets `publicDir: false` for production builds;
- uses a production-only public-asset allowlist plugin;
- excludes `assets/aistudio/**` and public ZIP archive files;
- continues to emit `widget/radmux-loader.js`;
- fails closed on public-asset symlinks and output path collisions;
- adds deterministic unit tests and CI checks for the absence of `dist/assets/aistudio` and `*.zip` files.

The correction remains `CODE_COMMITTED / CI_NOT_YET_VERIFIED / NOT_DEPLOYED` until current-main CI passes, the artifact is inspected, and a controlled deployment is made.

### 24.8 Current Release Decision and Next Sequence

**Commercial Production release: NO-GO.**

Required next sequence:
1. Obtain a full logical Production backup, export Storage bytes and prove an isolated PostgreSQL 17 restore.
2. Run Supabase CLI migration history reconciliation for exactly the twelve mapped server-generated timestamps.
3. Require `supabase db push --dry-run --remote` to show exactly the five pending migrations.
4. Obtain explicit Production authorization, apply and verify those five migrations.
5. Provision the first Owner transactionally using valid Firebase identity and run the identity/membership/RLS workflow.
6. Validate Gemini/Firebase secret correctness in a controlled runtime without printing values; pass real text, Live, TTS and transcription provider probes.
7. Configure missing Worker/operator secrets and a scheduler; verify protected worker endpoints, leases, retries and webhook delivery.
8. Move source corpus files into private Storage, review/approve the four Draft documents and publish only approved, time-valid facts.
9. Pass current-main CI, controlled Preview and end-to-end workflows A–S before a deliberate Production deployment.

End of authoritative snapshot. Older sections above remain historical and must not be used as current operational instructions.


### 24.9 Production Follow-up — 2026-11-25 (supersedes 24.3–24.8 for live counts and operational secret state)

**Execution branch:** `fix/privacy-safe-pilot-registration-20261125` / PR #7  
**Production database:** `elsnfkftiyxutdcsswee` — PostgreSQL 17.11 — `ACTIVE_HEALTHY`  
**Release state:** `NO-GO`; no Production schema or migration-history mutation was made in this follow-up.

#### Current migration inventory

- Repository `main` contains 26 ordered migration files; Production history still contains 20 records.
- Eight foundation migrations are aligned. Twelve prior local migrations are already applied under Supabase-generated remote timestamps and must be reconciled by CLI history repair only; never replay their SQL.
- Six local migrations remain genuinely pending: `20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, `20261123010000`, and `20261125090000`.
- `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` and `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md` have been updated to six pending migrations. The required backup/restore and exact CLI dry-run gates remain in force.

#### Database security snapshot

- All 41 public tables have RLS enabled and FORCE RLS.
- The three existing private operational tables — `privacy_deletion_jobs`, `quota_reservations`, and `webhook_outbox_deliveries` — still have RLS disabled and FORCE RLS disabled. The live table/catalog listing exposed a Critical RLS-disabled warning; direct table ACL inspection showed no direct DML grants to anon, authenticated, or service_role, but this does not replace the dedicated hardening migration.
- `private.voice_turn_idempotency`, business-registration idempotency/rate-limit tables, initial-owner RPC, and durable voice-turn RPC family are not present in Production because their migrations are pending.
- One tenant exists, no real app user or owner membership exists, and the four existing knowledge documents remain Draft. Do not publish them or seed production business/customer data.

#### DB code hardening in PR #7

- The pending pilot-registration migration now stores only SHA-256 Firebase UID digests in the business-registration idempotency ledger instead of raw UIDs.
- Privacy deletion removes that digest and the UID-derived rate-limit digest only when the worker has verified that global Firebase identity deletion is permitted; shared identities that still have an active operator/portal relationship retain their business idempotency binding.
- NULL rate-limit configuration is rejected explicitly.
- SQL regressions cover the shared-identity and fully-erased-identity branches, atomic tenant+owner registration, replay behavior, conflicting payloads, and service-role-only access.
- Run #452 passed its `verify` job on commit `c7bbeafe3671cf12da8b7aff9862e48e5191201f`; its UI acceptance/artifact stage was still in progress at the last check. The current PR head has advanced since that run; do not treat PR #7 as fully CI-verified until checks on the latest head complete successfully.

#### Vercel Production operations

- Added sensitive, Production-only environment records for `RADMUX_WORKER_SECRET`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`, and `RADMUX_FIRST_OWNER_PROVISIONING_SECRET`. Their presence, sensitivity and Production-only targets were verified with decryption disabled; values are intentionally not recorded here.
- `CRON_SECRET` was not created; `RADMUX_WORKER_SECRET` is the selected worker credential.
- `vercel.json` on current `main` already includes the `internal` API route allowlist and rewrites it to `/api/v1/router`. The current Production deployment is still on older commit `4ee893b63db0c197744761f428c7db79168f1099`; the route will not be live until a later deployment.
- External scheduler is not configured or observed; workers remain disabled. First owner has not been provisioned. Firebase/Gemini secret contents and actual runtime round trips remain unverified.
- Production-only sandbox flags were set to `false` in Vercel in the preceding hardening step; they take effect only on a future deployment.

#### Changes deliberately not made

- No Production DDL, schema mutation, migration push, migration-history repair, data seed, Storage mutation, owner provisioning, scheduler deployment, worker activation, Vercel deployment/promotion, alias change, or SSO change.
- The project's Production backup/restore gate remains unmet. Do not remove it or bypass it when applying remote schema/history changes.

---

## 25. Authoritative Snapshot — Master Preview Connectivity, Runtime & Production Readiness Remediation (2026-11-25)

This section supersedes Sections 1–24 for runtime environment architecture, Preview fail-closed behavior, CI UI acceptance, diagnostics truthfulness, and migration inventory counts.

### 25.1 Infrastructure & Environment Boundary Decision
- **No new hosted Supabase Staging project:** RADMUX continues preparing the existing Production infrastructure (`radmux-platform` / `elsnfkftiyxutdcsswee`, Vercel `radmux-voice-backup`, Firebase `gen-lang-client-0822250250`) without creating a second hosted Staging database.
- **Strict Preview vs Vercel Production separation:**
  - **Google AI Studio Preview** is strictly a code/UI verification environment. It boots cleanly without Production secrets, keeps `RADMUX_ENABLE_V1_SANDBOX=false`, `VITE_ENABLE_SANDBOX_HEADER=false`, and client-side `demoFixturesEnabled=false`, and fails closed (`503 V1_STORAGE_UNAVAILABLE`) on DB-backed API routes while displaying a calm, clear no-backend notice on the Role Gateway.
  - **`.env.example`** is AI-Studio-Preview-safe (Production cloud secrets remain commented out so AI Studio does not prompt for unused Production credentials).
  - **`docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md`** is the single canonical source of truth for all Vercel Production server-only and public environment variables, scopes, formats, and verification rules.

### 25.2 Code, Security & Diagnostics Remediations Implemented
1. **Preview Gateway Error & 404/503 Route Separation:**
   - Replaced eager repository creation in `server/v1/api-router.ts` with lazy `getRepo()` + canonical route sets so unknown routes (`/api/v1/nonexistent`, `/api/v1/public/tenants/branding`) always return `404 ENDPOINT_NOT_FOUND` even when Preview has no Supabase configuration, while canonical DB-backed routes (`/api/v1/public/tenant`, `/api/v1/dashboard/metrics`) fail closed with `503 V1_STORAGE_UNAVAILABLE`.
   - Hardened `fetchPublicTenantBranding` (`src/lib/api/v1-client.ts`) and `RoleGatewayPage.tsx` with `PublicTenantBrandingError` / `classifyPublicTenantBrandingFailure` so non-JSON proxy HTML, WebKit/Safari `SyntaxError: The string did not match the expected pattern`, network failures, `404`, and `503` render calm Persian user notices and never leak raw browser exceptions or backend env var names.
2. **Default-Off Client Demo Fixtures:**
   - Changed `src/App.tsx` so `demoFixturesEnabled` initializes via `getInitialDemoFixturesEnabled(isDevRuntime)` (`false` even in Vite Dev/Preview) and opt-in is gated through `resolveEffectiveDemoFixturesEnabled(isDevRuntime, true)` (impossible in Production).
   - Updated `ProductHealthCenterSection.tsx` to explicitly distinguish live backend data, explicit local fixtures, unconfigured backend, and failed API requests.
3. **SHA-256 Supabase Repository Cache Fingerprint & Shared Validator:**
   - Added `server/supabase/config-validator.ts` unifying URL and placeholder validation between `server/supabase/admin-client.ts` and `server/v1/domain-repository.ts`.
   - Replaced key-length caching (`${url}::${key.length}`) with one-way SHA-256 credential fingerprinting (`computeSupabaseRepoCacheFingerprint`) so same-length service-role key rotation immediately invalidates stale repository instances without leaking secrets.
4. **Evidence-Based Diagnostics (`server/config/env-diagnostics.ts`):**
   - Replaced secret-presence `live` labels with explicit `verificationStatus` (`LIVE_VERIFIED`, `CONFIGURED_UNVERIFIED`, `PARTIAL`, `BLOCKED`, `SANDBOX_ONLY`, `NOT_TESTED`), added `publicSupabaseClient` boolean presence checks, separated skipped probes (`NOT_TESTED`) from failed probes (`BLOCKED`), and kept Storage upload workflow honestly marked `NOT_TESTED` even when bucket metadata probe succeeds (`PARTIAL`).
5. **CI UI Acceptance Repaired (`scripts/verify-ui-acceptance.mjs`):**
   - Removed dependency on the deleted `[data-testid="admin-dev-sandbox-btn"]` and `[data-testid="customer-dev-sandbox-btn"]` buttons that caused CI Run `45697901806` to fail.
   - Phase 1 verifies live fail-closed Preview HTTP + Chromium gateway/login pages (asserting sandbox buttons are absent, zero `x-radmux-dev-sandbox` header emitted, zero raw error text, zero horizontal overflow).
   - Phase 2 verifies App A + App B + external widget fixture via isolated Playwright `page.route` mocks and `sessionStorage` without touching Supabase or restoring sandbox buttons, writing SHA-256 `ui-acceptance-manifest.json`.

### 25.3 Reconciled Migration Inventory & Release Gate (Read-Only — Unchanged Remotely)
- **Live Production DB (`elsnfkftiyxutdcsswee`):** **26 local migrations / 20 remote history records / 8 aligned foundation / 12 server-generated timestamp mappings to reconcile / exactly 6 genuinely pending migrations** (`20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, `20261123010000`, `20261125090000`).
- **No Production mutation performed:** No Production DB DDL, migration repair, seeding, Vercel deploy, secret copy, or Firestore usage.
- **Commercial Production Release Verdict:** Still **`NO-GO`** pending Production backup/restore proof, CLI migration history repair + 6-migration push, first-owner provisioning, live Firebase/Gemini/Storage/Worker verification on Vercel Production, and owner release approval.

