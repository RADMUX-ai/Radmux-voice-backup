# Google AI Studio Handoff — RADMUX U0-2 Remediation

**Purpose:** Continue the existing RADMUX AI Support & Sales OS project from its verified GitHub state. Do not recreate the foundation or repeat completed work.

## 1. Canonical source to synchronize

- Repository: `radmehrk1380-rgb/Radmux-voice-backup`
- Branch: `fix/u0-2-schema-security-remediation`
- Last fully CI-verified implementation/handoff baseline before this documentation-only reconciliation: `160a77f157b2621beda1e1766884877f5d7c3b7b` (the reconciliation itself adds documentation-only changes; always sync the live branch tip, not this historical baseline).
- Pull Request: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/pull/1
- PR #1 state: MERGED into `main` on 2026-11-09; see authoritative post-merge section at the end of this document.
- The U0-2 merge is complete; Production must remain undeployed until live Firebase/Auth/RLS and Preview gates pass.

**First action:** synchronize the complete branch above into the AI Studio workspace `/app/applet`. Read the live branch HEAD before making changes. If it differs from the expected SHA, report the newer SHA and inspect the intervening commits; never reset, force-push, or overwrite newer work. Do not start from an old ZIP or rebuild the repository from scratch.

## 2. Work already completed — do not redo

### U0-1 / Supabase
- Supabase project `radmux-platform`, ref `elsnfkftiyxutdcsswee`, region `us-east-1`.
- Migrations `0001`, `0002`, and `0003` are already applied to the live database.
- The nine foundation tables have RLS + FORCE RLS; anonymous SELECT is blocked.
- Private RLS helper functions and least-privilege execution grants are in place.
- Post-hardening RLS/ACL test and service-role trigger smoke test passed and rolled back.
- Security Advisor: zero findings. Health Advisor: zero findings. Ten unused-index INFO observations remain on this new, low-traffic schema; do not drop those indexes without workload evidence.
- Canonical business seed: one tenant, six roles, 17 permissions, 71 role-permission bindings. Zero app users and memberships.

### U0-2 application
- TypeScript row contracts and Supabase PostgREST adapter now match the deployed U0-1 schema.
- Identity bootstrap/Me, tenant resolution, RBAC and audit ledger are reconciled to actual columns and permission keys.
- Firebase ID-token verification enforces the generic bridge claim `role: authenticated` and rejects forged top-level `tenant_id`.
- Firebase App Check cryptographic verification is implemented; enforcement remains disabled until genuine client App Check tokens are configured.
- Server-side bridge-claim provisioning uses a service-account JWT/OAuth exchange and the project-scoped Identity Toolkit route `POST /v1/projects/{projectId}/accounts:update`.
- The SDK-neutral client helper `src/auth/identity-bootstrap.ts` now sends only an empty JSON body plus Firebase ID token; only exact `409 AUTH_CLAIMS_REFRESH_REQUIRED` triggers `getIdToken(true)` and one retry. Tests cover success, refresh, unrelated 409, repeated 409 and empty token.
- The helper is deliberately not wired into `src/App.tsx`: the existing UI is the Phase 0 foundation shell, not an Auth UI. Do not add Firebase SDK or login UX unless the next phase explicitly authorizes it.

### Validation
- Canonical `bun.lock` SHA-256: `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`.
- `package.json` SHA-256: `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.
- Push CI on baseline `160a77f157b2621beda1e1766884877f5d7c3b7b`: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537178114 — PASS.
- PR CI on baseline `160a77f157b2621beda1e1766884877f5d7c3b7b`: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537182826 — PASS.
- Both runs were executed on exact branch commit `160a77f157b2621beda1e1766884877f5d7c3b7b` and passed frozen install, TypeScript, Vite build, bundle/server boundary scan, U0-1 tests, U0-2 identity/RBAC tests, Supabase adapter tests, Firebase custom-claim lookup/merge/preservation tests, client bootstrap handshake tests, App Check cryptographic tests, and API health tests. The full CI must also pass on the live branch tip created by this documentation-only reconciliation.

## 3. Critical external gates — still open

1. **Firebase custom claims require coordinated writes.** The Identity Toolkit `accounts:update` call replaces the complete developer custom-claims object. The current provisioner calls `accounts:lookup` first, preserves existing unrelated claims, adds only `{ role: "authenticated" }`, rejects a conflicting role or malformed/oversized claim object, and updates only when needed. Its service account requires both `firebaseauth.users.get` and `firebaseauth.users.update`. Because the REST read/modify/write sequence has no compare-and-swap control, this provisioner must be the coordinated claim writer for each UID; do not run another claim writer concurrently. Latest implementation reference at the last fully verified baseline is branch commit `160a77f157b2621beda1e1766884877f5d7c3b7b`. Official references: https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/lookup and https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/update
2. Verify Firebase Auth providers and enable Identity Toolkit API on the intended Firebase project.
3. Provision a dedicated server-only service account with the minimum required IAM permissions (`firebaseauth.users.get` and `firebaseauth.users.update`). Store `FIREBASE_CLIENT_EMAIL` and PKCS#8 `FIREBASE_PRIVATE_KEY` only in Vercel server environment variables. Never place service credentials in AI Studio prompts, Git, browser source, or `VITE_*` variables.
4. Configure Supabase Dashboard → Authentication → Third-Party Auth for the Firebase project; validate a real refreshed Firebase ID token against Supabase RLS.
5. Integrate `src/auth/identity-bootstrap.ts` into the approved sign-in flow only after Firebase SDK/client Auth work is authorized; enforce the exactly-once 409 → force-refresh → retry sequence.
6. After a real user signs in and an active `app_users` row exists, use the privileged runbook `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` with the verified UID/email. Never grant `tenant_owner` from public bootstrap.
7. Link a dedicated Vite project to Vercel and configure server/public environment variables. The existing `radmux-office` Vercel project is a separate Next.js project and must not be reused. Preview only first; no Production deployment in this task.

## 4. Required AI Studio actions now

1. Sync the full branch and report the actual local Git/remote status and HEAD. Do not overwrite or rebase any unexpected work silently.
2. Verify the canonical lockfile and package hashes listed above, run `bun install --frozen-lockfile`, then execute the same CI checks. Do not regenerate the lockfile or change `package.json`.
3. Review the current source tree for accidental duplicate implementations, stale TODOs, missing imports and inconsistent documentation. Fix only demonstrable defects; preserve the deployed Schema and ADR decisions.
4. Confirm no independent service writes Firebase developer claims concurrently for the same UID; the provisioner already performs a read-before-write merge. Review any existing conflicting `role` key and resolve it manually. Do not provision a real account until the owner approves the IAM/service-account setup.
5. Verify the client helper contract and document the exact integration point for the later Auth UI. Do not invent a login page or alter the Phase 0 shell unless the owner authorizes Phase 1.
6. Return an evidence-based report with exact commands, test outputs, changed files and any blocker. A claim of PASS requires actual command output.

## 5. Hard stop rules

- Do not apply new database migrations or change the nine-table foundation.
- Do not run first-owner SQL with placeholders, synthetic or unverified real identities.
- Do not modify real Firebase custom claims before checking existing claims and receiving explicit approval.
- Do not enable App Check enforcement.
- PR #1 is already merged. Do not re-open or recreate it. Do not deploy Production or start U0B-1 without the next explicit phase authorization.


## 6. Latest Supabase/Git synchronization (2026-11-09)

The database owner-side work has been continued by the Supabase/GitHub operator. Sync this exact latest branch before any further work:

- Current branch HEAD at this handoff update: `0332b7ddd10397b08f8950ffa907f5bcd710242c`
- Live Supabase history and Git now contain six matching timestamped migrations, `20261108222538` through `20261109074515`.
- New migrations 0004-0006 harden authenticated table ACL, anonymous public function grants, and direct API execution of two trigger-only functions.
- The workflow includes `bun test supabase/tests/0004_0006_least_privilege.test.ts`.
- Full Push CI [42583199880](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42583199880) and PR CI [42583208298](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42583208298) passed on this exact commit.
- Live SQL regression tests `0002_u0_2_security_and_rls_test.sql` and `0004_0006_least_privilege_test.sql` executed successfully in rollback-bounded transactions.

### Current residuals — do not erase or misstate

1. `supabase_admin` default ACL remains broad and cannot be altered from the `postgres` SQL session; no current public application table is owned by that role. Do not grant role membership or superuser to bypass this.
2. There is no `supabase/config.toml` yet, so a clean local Supabase CLI replay/reset has not been verified.
3. Firebase Auth / Identity Toolkit service-account IAM and a real claim update remain unverified. Supabase Firebase Third-Party Auth and a real refreshed Firebase ID token against RLS remain unverified.
4. The browser identity helper remains not wired into a real Firebase Auth UI. This stays in the Google AI Studio work boundary; do not add UI/SDK here.
5. No real Firebase user or first-owner membership exists. Do not run the owner runbook until a verified real UID/email is available.
6. The dedicated Vite Vercel project and Preview deployment remain unconfigured. Do not touch the separate `radmux-office` Next.js project.

PR #1 has already been merged into `main`. Continue only the Firebase/Auth/UI/Preview tasks listed below. Do not deploy Production, enable App Check enforcement, provision a synthetic/placeholder owner, or start U0B-1 without the separately required approvals and live integration evidence.

---

# 7. Authoritative handoff update — 2026-11-09 (supersedes earlier status above)

**Important:** Earlier sections in this handoff contain historical snapshots from the six-migration stage. They are not the current state. Always read the live branch ref before syncing; never treat a SHA written in an older section as the current tip.

## 7.1 Current source of truth

- Repository: `radmehrk1380-rgb/Radmux-voice-backup`
- Feature branch: `fix/u0-2-schema-security-remediation`
- Pull request: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/pull/1
- PR #1 has since been merged into `main`. Query the live `main` HEAD before any sync; the merge commit is recorded in the authoritative post-merge section at the end of this document.
- Latest full Push CI on code/test snapshot: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42586893696 — PASS.
- Latest full PR CI on code/test snapshot: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42586901267 — PASS.

## 7.2 Supabase work completed — do not redo or change casually

The linked Supabase project is `radmux-platform` / `elsnfkftiyxutdcsswee`, PostgreSQL 17.11, region `us-east-1`.

The branch and live Supabase history now contain eight matching timestamped migrations:

1. `20261108222538_phase0_foundation_rbac_events.sql`
2. `20261108225141_u0_2_identity_security_hardening.sql`
3. `20261108225356_u0_2_service_role_rpc_lockdown.sql`
4. `20261109012245_authenticated_table_acl_least_privilege.sql`
5. `20261109012332_revoke_anonymous_public_function_execution.sql`
6. `20261109074515_restrict_trigger_only_function_execution.sql`
7. `20261109082213_authenticated_default_table_acl_least_privilege.sql`
8. `20261109082544_u0_2_postgres_default_table_privilege_hardening.sql`

Migrations 0007 and 0008 deliberately repeat the same idempotent revoke because both versions are separately present in live migration history. Do not delete migration history rows or omit either file.

A clean local Supabase/PostgreSQL 17 reset successfully replayed all eight migrations. The U0-2 SQL isolation test and the 0004-0008 least-privilege SQL test passed; `supabase db lint --fail-on error` returned no schema errors. Push and PR CI also passed frozen Bun 1.4.4 install, TypeScript, Vite production build, browser/server-boundary scan, all U0-1/U0-2, REST, claim-provisioner, client handshake, App Check crypto and API health tests.

Fresh live DB audit:
- 9/9 public application tables have RLS and FORCE RLS.
- All 9 are owned by `postgres`; anonymous SELECT is denied on all.
- `authenticated` retains CRUD and has no `TRUNCATE`, `REFERENCES`, `TRIGGER`, or `MAINTAIN`.
- Dangerous `postgres` future-table defaults for `authenticated`: zero.
- Anonymous future table/sequence defaults: zero.
- Trigger-only functions have one and four trigger attachments respectively, and no direct EXECUTE for `anon`, `authenticated`, or `service_role`.
- Security Advisor: 0; Health Advisor: 0; Performance Advisor: 9 INFO unused-index observations (do not drop them without workload evidence).
- `app_users=0`; `memberships=0`. No real Firebase user or first owner exists yet.

Residual: `supabase_admin` default ACL remains platform-owned. The connected `postgres` session cannot change it and no current public application table belongs to `supabase_admin`. Do not grant superuser or role membership to bypass this. No additional Supabase migration is assigned to AI Studio for this residual.

## 7.3 Your assigned scope — Firebase / Google AI Studio / Vercel

Work only on the following external integration tasks. Do not redo the completed Supabase migration/security work:

1. **Firebase Auth console:** Verify or enable Email/Password and Google sign-in for Firebase project `gen-lang-client-0822250250`; confirm authorized domains. Enable the Identity Toolkit API. Do not enable Firestore or use it for product persistence.
2. **Service-account IAM:** Select a server-only service account and grant the minimum required `firebaseauth.users.get` and `firebaseauth.users.update` permissions. Configure the service account credentials only as Vercel server environment variables. Never paste private key material into AI Studio chat, GitHub, browser/client code, or a `VITE_*` variable.
3. **Supabase Third-Party Auth console:** In Supabase Dashboard → Authentication → Third-Party Auth, configure Firebase project `gen-lang-client-0822250250`. Do not create a second database or switch product data to Firestore.
4. **Real Auth UI wiring:** Integrate the existing `src/auth/identity-bootstrap.ts` helper with the actual Firebase Auth User/sign-in flow. Preserve the exact protocol: call bootstrap; if and only if it returns `409 AUTH_CLAIMS_REFRESH_REQUIRED`, force-refresh with `getIdToken(true)`, then retry exactly once. Do not let the browser submit user IDs, tenant IDs, roles or permissions.
5. **Live identity/RLS verification:** Use a genuine Firebase test account and refreshed Firebase ID token. Verify `POST /api/v1/identity/bootstrap`, then `GET /api/v1/identity/me`; verify Supabase accepts the token as `authenticated` and tenant isolation/RLS rejects cross-tenant access. Capture sanitized evidence only.
6. **First owner:** Only after a real verified Firebase UID/email and a corresponding `app_users` row exist, follow `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` with owner approval. Never grant `tenant_owner` in public bootstrap, Firebase claims or browser code.
7. **Vercel:** Create/link a dedicated Vite project for this repository. Do not reuse `radmux-office` (a different Next.js app). Configure Preview environment variables; deploy Preview only; validate the full identity/RLS flow before any Production action.
8. **App Check:** Keep `FIREBASE_APP_CHECK_ENFORCED=false` until the browser sends genuine Firebase App Check tokens and server verification succeeds. Do not enable enforcement as a placeholder.

## 7.4 Boundaries and hard stops

- Supabase/PostgreSQL schema and migration work for U0-2 is complete. Do not create or edit migrations unless the owner authorizes a new DB-specific task.
- Do not add Firestore, Firebase Realtime Database, Firebase Storage, Firebase Cloud Functions or Firebase Hosting as product persistence/compute. Supabase PostgreSQL remains the system of record; Vercel remains the serverless execution/hosting target.
- Do not run first-owner SQL with placeholder, synthetic or unverified identities.
- Do not add unreviewed independent Firebase custom-claim writers. The current provisioner performs a read/merge/write sequence without compare-and-swap; coordinate it as the single writer per UID.
- Do not change `package.json` or regenerate `bun.lock` without explicit phase approval. The canonical lockfile is intentionally frozen.
- Do not start Phase 0B. Its four tables are specified in `PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md` and require a separate authorized implementation unit.
- PR #1 is already merged. Do not create another merge for U0-2. AI Studio may work from `main` and should submit subsequent Firebase/UI/Preview changes on a dedicated feature branch with a reviewed PR. Do not enable App Check enforcement or deploy Production until the live gates pass.
- Always report current remote branch SHA, changed files, exact test commands/results, live-vs-mocked verification, and any external-console action still outstanding. Never claim that mocked cryptographic tests prove live Firebase integration.


## 8. AUTHORITATIVE POST-MERGE INSTRUCTIONS — 2026-11-09

This section supersedes every earlier statement in this file that says PR #1 is open/draft, that main must remain unmerged, or that PR #1 must not be merged.

### Canonical repository state

- Repository: `radmehrk1380-rgb/Radmux-voice-backup`
- Canonical branch: `main`
- PR #1: MERGED (not open, not draft)
- Merge commit: `d0dabb6894396be8bb706351d8adbcf81a9aa7b3`
- Merge time: `2026-11-09T13:47:56Z`
- U0-2 implementation baseline included in main: `bdfc3e64f7781fc8cd0fc8bce2551b91bf5475a3`
- After this handoff correction is committed, AI Studio must sync the newest `main` HEAD again before editing; do not rely on a previously imported snapshot.

### Scope assigned to Google AI Studio now

The U0-2 Supabase/PostgreSQL schema, ACL/RLS remediation, eight migrations, local PostgreSQL 17 clean replay, SQL regression tests, and database lint are complete. **Do not recreate or alter these migrations as part of Firebase integration.**

Continue with these tasks, in order:

1. Inspect the current `main` tree and keep the existing Phase 0 shell intact until the real Firebase integration is proven. Confirm the existing files `src/auth/identity-bootstrap.ts`, `api/v1/identity/bootstrap.ts`, `api/v1/identity/me.ts`, and `server/auth/firebase-custom-claims.ts` before implementing anything; reuse them rather than creating duplicate auth flows.
2. In Firebase project `gen-lang-client-0822250250`, verify Email/Password and Google providers, authorized domains, and Identity Toolkit API. Record evidence of each console state.
3. Configure one dedicated server-only service account with only `firebaseauth.users.get` and `firebaseauth.users.update`. Store credentials only in server-side Vercel environment variables. Never place the private key in AI Studio prompts, Git, browser code, or any `VITE_*` variable.
4. Configure Supabase Dashboard → Authentication → Third-Party Auth for the same Firebase project. Do not switch domain data to Firestore or create a second product database.
5. Wire the existing bootstrap helper into the real Firebase Auth SDK/sign-in flow. Preserve this exact protocol: call bootstrap; on only `409 AUTH_CLAIMS_REFRESH_REQUIRED`, refresh with `getIdToken(true)`; retry once. The browser must never submit UID, tenant ID, role, or permission fields.
6. Verify using a genuine Firebase test account and real refreshed Firebase ID token. Check `POST /api/v1/identity/bootstrap`, then `GET /api/v1/identity/me`, Supabase Data API authentication, RLS tenant isolation, and negative cross-tenant access. Keep evidence sanitized.
7. Do not create a real `tenant_owner` membership until the owner approves and the verified Firebase UID/email exists. Then use `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` exactly; no public bootstrap path may grant tenant_owner.
8. Create/link the dedicated Vite Vercel project (not the separate `radmux-office` Next.js project), configure Preview-only environment variables, deploy Preview and verify the complete Auth/RLS flow.
9. Keep `FIREBASE_APP_CHECK_ENFORCED=false` until genuine browser App Check tokens are received and server verification succeeds.

### Git workflow for AI Studio changes

- Sync the newest `main` first.
- Create a dedicated branch such as `feat/firebase-auth-ui-integration`; do not commit directly to `main`.
- Do not change `supabase/migrations/**`, `supabase/config.toml`, `package.json`, or `bun.lock` unless a new explicit task requires it.
- Add tests for the live Firebase integration boundary; distinguish mocked tests from real console/token evidence.
- Open a new PR back to `main`; report changed files, current HEAD, test commands, live-vs-mocked evidence, and any console action still outstanding.

### Hard boundaries

- No Production deployment.
- No App Check enforcement until genuine client-token validation is proven.
- No placeholder/synthetic first owner.
- No Phase 0B tables or U0B-1 work in this Firebase integration task.
- No Firestore as the product system of record; Supabase PostgreSQL remains authoritative.

The owner has deliberately chosen **merge-first, Firebase-integration-second**. Do not reinstate the superseded pre-merge stop rule.
