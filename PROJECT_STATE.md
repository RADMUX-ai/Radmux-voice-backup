# RADMUX AI Support & Sales OS — Current Project State
**Operational snapshot:** 2026-11-09  
**Repository:** `radmehrk1380-rgb/Radmux-voice-backup`  
**Working branch:** `fix/u0-2-schema-security-remediation`  
**Pull Request:** [#1 — U0-2 schema/security remediation](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/pull/1) — OPEN, DRAFT, NOT MERGED  
**Current branch HEAD:** `19090805536200a76109ebfbbbda4ebc439ccdfd`

> This file is the current source of truth for execution gates. The previous pre-remediation state has been preserved at `docs/archive/PROJECT_STATE_PRE_REMEDIATION_2026-11-08.md` and must not be treated as the current U0-2 contract.

## 1. Current gate

<badge>U0-1 database: PASS</badge> <badge>U0-2 code CI: PASS</badge> <badge>U0-2 external integration: OPEN</badge>

U0-2's schema reconciliation, application typecheck, production build, browser-bundle secret scan, automated unit/contract suites, and live Supabase security remediation are verified. **The next unit U0B-1 is still STOPPED** until Firebase identity bridging, first-owner provisioning, and Vercel linkage are deliberately completed and approved.

### CI evidence

- Full successful GitHub Actions run: [42533634298](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42533634298), commit `cae42b56c6ad9cc71e97482454cf345281d427e7`.
- Passed steps: canonical snapshot lock restoration + hash verification, `bun install --frozen-lockfile`, `bun run lint` (`tsc --noEmit`), `bun run build`, browser bundle/server-boundary scan, U0-1 static suite, U0-2 identity/RBAC suite, REST repository contract tests, Firebase App Check cryptographic tests, and API health tests.
- The only difference between that fully tested commit and current HEAD `19090805536200a76109ebfbbbda4ebc439ccdfd` is the restored `bun.lock` file. The current file's SHA-256 was independently checked against the canonical value and matches exactly: `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`.
- `package.json` is unchanged and retains the approved SHA-256 `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.
- A later bot-triggered workflow event has conclusion `action_required` and no job execution; it did not run a second test suite. This does not invalidate the successful full CI run on the identical application source tree.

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
- `api/v1/identity/bootstrap.ts` and `api/v1/identity/me.ts`: map to the deployed user schema; Firebase claims are returned only after cryptographic token verification.
- `server/auth/verify-token.ts` and `server/auth/firebase-admin.ts`: verify Firebase SecureToken RS256 signatures and apply bounded JWKS caching.
- `server/auth/verify-app-check.ts`: verifies Firebase App Check RS256/JWKS, issuer, audience, expiration and configured app ID. `iat` is validated when present. App Check enforcement remains intentionally disabled until frontend token integration is ready.
- Added REST adapter contract tests and App Check cryptographic tests. Full application suites passed in the CI run above.

## 5. External integration and operational gates still OPEN

### Firebase → Supabase Third-Party Auth
`buildSupabaseBridgeCustomClaims()` only constructs the allowed payload `{ role: 'authenticated' }`; the repository does **not** perform the actual Firebase Admin `setCustomUserClaims` operation. The Supabase Third-Party Auth provider/JWT configuration is not verified in the Firebase/Supabase consoles.

Consequently, direct `user-client.ts` requests that forward Firebase ID tokens for Supabase RLS are not yet ready. Do not simulate the role claim, trust client-provided permissions, or place a service-account credential in the frontend. A trusted server-side provisioning/claim assignment flow and token refresh must be implemented and tested before enabling that path.

### First tenant owner
The live foundation has one tenant and its system roles, but no user or membership rows. The initial `tenant_owner` still needs a trusted, explicit server/admin provisioning operation after the first Firebase Auth identity exists. Bootstrap must not grant its caller the owner role and must never enable self-promotion.

### App Check and Vercel
- `FIREBASE_APP_CHECK_ENFORCED=false` remains the safe state until the website client emits genuine App Check tokens and server environment variables are configured.
- No Vercel deployment was attempted. The discovered project `radmux-office` is a separate Next.js project and is not linked to this Vite repository. Create/link the correct Vite project only after environment and integration setup are validated.
- No service-role or private key has been copied into Vite `VITE_*` variables.

## 6. Immediate next sequence for Google AI Studio

1. Synchronize the exact branch `fix/u0-2-schema-security-remediation` / PR #1 into `/app/applet`; verify HEAD `19090805536200a76109ebfbbbda4ebc439ccdfd`.
2. Verify `bun.lock` SHA-256 and `package.json` SHA-256 again; run the same frozen install, lint, build, scan, and test commands locally.
3. Review the Firebase custom-claim and first-owner provisioning gaps with the existing architecture sources. Propose the secure integration design; do not invent credentials or implement public self-service role escalation.
4. Verify Firebase Auth and Supabase Third-Party Auth console configuration, then test an actual refreshed Firebase ID token against Supabase RLS.
5. Define the first tenant-owner provisioning operation with the actual Firebase UID and explicit admin authority.
6. Link/deploy the correct Vercel Vite project only after these gates pass.

**Stop:** Do not start U0B-1, merge PR #1, enable App Check enforcement, change database migrations, or deploy to Vercel until the open integrations above are resolved and separately authorized.
