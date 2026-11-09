# Google AI Studio Handoff — RADMUX U0-2 Remediation

**Purpose:** Continue the existing RADMUX AI Support & Sales OS project from its verified GitHub state. Do not recreate the foundation or repeat completed work.

## 1. Canonical source to synchronize

- Repository: `radmehrk1380-rgb/Radmux-voice-backup`
- Branch: `fix/u0-2-schema-security-remediation`
- Last fully CI-verified implementation/handoff baseline before this documentation-only reconciliation: `160a77f157b2621beda1e1766884877f5d7c3b7b` (the reconciliation itself adds documentation-only changes; always sync the live branch tip, not this historical baseline).
- Pull Request: https://github.com/radmehrk1380-rgb/Radmux-voice-backup/pull/1
- PR state: OPEN / DRAFT / NOT MERGED
- Main must remain unmerged and production must remain undeployed.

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
- Do not merge PR #1, deploy Production, start U0B-1, add a new Firebase SDK, or change the dependency lockfile without explicit phase authorization.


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

Keep PR #1 OPEN / DRAFT. Do not merge, deploy Production, enable App Check enforcement, provision a synthetic/placeholder owner, or start U0B-1 without the separately required approvals and live integration evidence.
