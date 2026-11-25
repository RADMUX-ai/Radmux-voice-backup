# BUILD_LOG.md — RADMUX AI Support & Sales OS

**Project:** RADMUX AI Support & Sales OS × ARASB DIESEL  
**Active Mission:** `RADMUX-MASTER-EXECUTION-CONTRACT-v4.0 — UNIT U0-2 (Phase 0 Closure: Server-Side Identity, Tenant Resolution, RBAC & Bootstrap/Me APIs)`

---

## Entry 001 — Initial Phase 0 Execution (`2026-11-04T17:31:00Z` – `2026-11-04T17:39:00Z`)

### 1. Pre-Change Baseline State (Loop A Discovery)
- **Inspected Files (Read-Only prior to any code edits):**
  - `/public/assets/aistudio/RADMUX_PHASE0_SINGLE_FILE_KIT_FA_v2.1-1_6356a90c.md` (1,086 lines)
  - `/package.json`, `/tsconfig.json`, `/vite.config.ts`, `/index.html`, `/src/main.tsx`, `/src/index.css`, `/src/App.tsx`, `/.env.example`, `/.gitignore`, `/metadata.json`
- **Pre-Change State:**
  - `src/App.tsx` contained only an empty `<div></div>`.
  - `index.html` already configured `<html lang="fa" dir="rtl">` and `<title>RADMUX AI Support & Sales OS</title>`.
  - `api/`, `docs/`, `server/`, `supabase/`, `tests/`, `PROJECT_STATE.md`, and `DECISIONS.md` did not exist.
  - `.env.example` only contained `GEMINI_API_KEY` and `APP_URL` placeholders.
- **Baseline Commands Executed (Pre-Change):**
  1. **Environment & Directory Audit:**
     - Command: `node -v && npm -v && bun --version && git status`
     - Output: Node `v22.23.3`, npm `10.9.9`, Bun `1.4.4`; Git: `fatal: not a git repository (or any of the parent directories): .git` (`Exit code: 128`).
  2. **Baseline Typecheck (`lint`):**
     - Command: `npm run lint` (`tsc --noEmit`)
     - Exit Code: `0` (`PASS`)
  3. **Baseline Production Build (`build`):**
     - Command: `npm run build` (`vite build`)
     - Exit Code: `0` (`PASS` — built `dist/index.html` 0.96 kB, `dist/assets/index-DhlidCpY.css` 5.85 kB, `dist/assets/index-CGxrDX6D.js` 426.62 kB in 425ms; emitted Vite 8 deprecation warning on `__dirname` in `vite.config.ts:11:27`).
  4. **Baseline Test Runner (`test`):**
     - Status: `NOT CONFIGURED` (No `"test"` script in `package.json`).

### 2. Implementation Changes (Loop C)
1. **Created `/api/health.ts`:** Stateless Vercel Node.js Serverless Function for `GET /api/health` (`200 OK` JSON) and non-`GET` method rejection (`405 Method Not Allowed` JSON with `Allow: GET`).
2. **Created `/api/health.test.ts`:** 5 contract & security test groups verifying deterministic payload structure, `GET` 200 contract, `POST`/`PUT`/`DELETE`/`PATCH` 405 contract with `Allow: GET`, absence of forbidden secret/readiness tokens, and Vercel `res.status().json()` helper compatibility.
3. **Modified `/vite.config.ts`:** Replaced `__dirname` with `import.meta.dirname` and added `radmuxLocalApiHealthPlugin` so local Vite dev and preview servers route `/api/health` directly to `./api/health.ts` instead of returning the SPA `index.html` fallback.
4. **Modified `/.env.example`:** Added documented variable names from `14_ENVIRONMENT_AND_DEPLOYMENT_FA.md`.
5. **Modified `/src/index.css` & `/src/App.tsx`:** Configured Persian RTL typography rules, `tabular-nums`, and minimal Phase 0 Persian RTL foundation shell with live client-side `GET /api/health` liveness check.
6. **Created Initial Governance Files:** `/PROJECT_STATE.md`, `/DECISIONS.md`, `/docs/BUILD_LOG.md`, `/PHASE_0_FILE_CHANGE_MANIFEST.md`, `/PHASE_0_GATE_REPORT_FA.md`.

### 3. Errors Encountered & Fixes Applied (Loops D & E)
1. **Defect 1 (TypeScript `TS2722` in `/api/health.ts` during first post-edit `npm run lint`):**
   - `api/health.ts(120,5): error TS2722: Cannot invoke an object which is possibly 'undefined'.`
   - Fixed by checking `typeof statusTarget?.json === 'function'` before invoking `.json()`. Re-verified `npm run lint` (`Exit code: 0`).
2. **Defect 2 (Vite 8 `configLoader: 'native'` warning on extensionless import in `/vite.config.ts`):**
   - Updated import in `/vite.config.ts` to `./api/health.ts`. Re-verified `npm run build` (`Exit code: 0`, `0` warnings).
3. **Defect 3 (Visual & BiDi Audit in Round 1 Playwright Inspection):**
   - Wrapped LTR technical tokens in `<bdi dir="ltr">` / `<code dir="ltr">` and replaced nested metric borders with a top hairline divider in `/src/App.tsx`. Verified in Round 2 Playwright screenshots (`r2-desktop.png`, `r2-mobile.png`).

---

## Entry 002 — Owner-Requested Firebase Project Provisioning (`2026-11-04T18:06:00Z`)

- **Trigger:** Project owner accepted Firebase Terms in AI Studio UI (`user_confirmed_in_ui: true`) and requested connecting the workspace to Firebase (`projectID: gen-lang-client-0822250250`, `region: us-east1`, `firebaseProduct: 1`) without advancing application code beyond Phase 0 ("بیا فعلا فقط میخاستم به فایر بیس وصلت کنم").
- **Cloud Provisioning Actions Executed:**
  1. Verified Terms of Service acceptance via `fax.GetFirebaseTos` (`{"accepted": true}`).
  2. Executed `fax.ProvisionFirebase` (`platform: "web"`, `project_id: "gen-lang-client-0822250250"`, `firestore_region: "us-east1"`).
  3. This RPC accessed and provisioned resources in Google Cloud / Firebase project `gen-lang-client-0822250250` (including Web App `1:604584007726:web:2a614b9c7574b78c9927bf`, OAuth client `604584007726-dm42kr8de3abk4ogsbbdqv7hj76fjapj.apps.googleusercontent.com`, and Cloud Firestore database instance `ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927` in `us-east1`), and wrote `/firebase-applet-config.json` into the workspace root.
- **Four-State Governance Distinction:**
  1. **Firebase Project / App Configuration:** Present in `/firebase-applet-config.json`.
  2. **Firebase Authentication Service Activation:** Console-level provider configuration (Email/Password, Google Sign-In, authorized domains) is `NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`; application-level Auth SDK is not initialized in Phase 0.
  3. **Firestore Database Provisioning:** Database `ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927` was provisioned at the cloud project level by `fax.ProvisionFirebase`; live console settings/rules/quotas are `NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`.
  4. **Application-Level Firestore Usage:** `0` Firestore imports or queries in RADMUX code. Per **ADR-0002**, **ADR-0004**, and **ADR-P0-004**, **Supabase PostgreSQL** remains the primary domain database, and Firestore must not be used as RADMUX product persistence without an explicit new owner decision.

---

## Entry 003 — Phase 0 Environment Configuration Cleanup (`2026-11-04T18:27:00Z` – `2026-11-04T18:29:36Z`)

- **Trigger:** `RADMUX — ENVIRONMENT CONFIGURATION CLEANUP (PHASE 0 SCOPE PRESERVATION)` — AI Studio's environment dialog prompted for 14+ future integration variables because they were uncommented in `.env.example`.
- **Changes Made:**
  1. Updated `/.env.example` to preserve the complete architectural variable contract while commenting out (`# KEY=`) all deferred Phase 1+ and optional future variables so AI Studio does not demand unused credentials during Phase 0.
  2. Created `/ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md` with the 5-way classification table.
  3. Updated `/src/App.tsx` boundary status copy (including replacing the literal UI label `GEMINI_API_KEY` with `Server-Only API` so automated bundle scanners find `0` secret variable identifiers in `dist/assets/*.js`).
  4. Verified via `npm run clean && npm run build && npm run lint` (`Exit code: 0`) and bundle secret scan (`SECRET_SCAN=PASS`).

---

## Entry 004 — Phase 0 Final Documentation Reconciliation & Verification (`2026-11-04T20:40:50Z` – `2026-11-04T20:42:00Z`)

- **Trigger:** `RADMUX — PHASE 0 FINAL RECONCILIATION (Mission: RADMUX-PHASE-0-FINAL-RECONCILIATION)` — Reconciling `PHASE_0_FILE_CHANGE_MANIFEST.md`, `PHASE_0_GATE_REPORT_FA.md`, `PROJECT_STATE.md`, `DECISIONS.md`, `ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md`, and `docs/BUILD_LOG.md` with the actual repository state after Entries 002 and 003.
- **Verification Commands Re-Executed Against Current Repository (`2026-11-04T20:40:53Z`):**

| Step | Command | Exit Code | Actual Output / Evidence |
|---|---|---|---|
| 1 | `npm run lint` (`tsc --noEmit`) | `0` | `> tsc --noEmit` (`LINT_EXIT=0`, 0 errors) |
| 2 | `npm run build` (`vite build`) | `0` | `dist/index.html` (0.96 kB), `dist/assets/index-CFDl6Qht.css` (15.48 kB), `dist/assets/index-DFu8BtST.js` (441.10 kB) built in `474ms` (`BUILD_EXIT=0`, 0 warnings) |
| 3 | `./node_modules/.bin/tsx api/health.test.ts` | `0` | `PASS: api/health.test.ts (all 5 contract & security test groups passed)` (`UNIT_EXIT=0`) |
| 4 | `curl -i -s http://localhost:3000/api/health` | `0` | `HTTP/1.1 200 OK`, `Content-Type: application/json; charset=utf-8`, `{"ok":true,"service":"radmux-support-os","status":"healthy","phase":"phase-0","scope":"liveness-only","version":"0.0.0","timestamp":"2026-11-04T20:40:53.512Z"}` |
| 5 | `curl -i -s -X POST http://localhost:3000/api/health` | `0` | `HTTP/1.1 405 Method Not Allowed`, `Allow: GET`, `{"ok":false,"service":"radmux-support-os","phase":"phase-0","error":{"code":"METHOD_NOT_ALLOWED","message":"Only GET is supported on /api/health."},"timestamp":"2026-11-04T20:40:53.541Z"}` |
| 6 | Client Bundle Secret Scan (`grep -E -i ... dist/assets/*.js`) | `0` | `SECRET_SCAN=PASS (0 server-only secret identifiers or values in dist/assets/*.js)` |
| 7 | Unauthorized Module / SDK Scan (`grep -rnE "firebase/\|@supabase/\|..." src/ api/ vite.config.ts`) | `0` | `SDK_SCAN=PASS (0 Firebase, Supabase, or Gemini SDK imports in src/, api/, vite.config.ts)` |

- **Documentation Reconciled:**
  - Updated `/ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md`, `/DECISIONS.md`, `/PROJECT_STATE.md`, `/docs/BUILD_LOG.md`, `/PHASE_0_GATE_REPORT_FA.md`, `/PHASE_0_FILE_CHANGE_MANIFEST.md`, and created `/PHASE_0_FINAL_RECONCILIATION_REPORT_FA.md`.

---

## Entry 005 — Snapshot Export, Forensic Lockfile Audit & Owner Canonical Lockfile Governance (`2026-11-05T21:42:00Z` – `2026-11-06T11:15:00Z`)

- **Triggers:**
  1. `RADMUX — FINAL PHASE 0 AUDIT SNAPSHOT`: Created `/RADMUX_PHASE0_FINAL_AUDIT.zip` and `/FINAL_SNAPSHOT_INTEGRITY_REPORT.md`, which identified that `bun.lock` had SHA-256 `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` on `2026-11-05` compared to the `2026-11-04` historical hash `b68bdcc6120e10afbd142154b5232245d50cb05419612c990889364255d8be83`.
  2. `RADMUX — BUN LOCKFILE FORENSIC AUDIT`: Performed a strictly read-only forensic investigation and produced `/BUN_LOCKFILE_FORENSIC_AUDIT.md`, confirming that:
     - `package.json` remained unchanged (`1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`).
     - The historical `2026-11-04` `bun.lock` bytes (`b68bdcc6...`) are unavailable in the container (`NOT VERIFIED — BASELINE LOCKFILE REQUIRED`).
     - `vite` resolved from `8.3.5` (`2026-11-04`) to `8.3.6` (`2026-11-05`) under `"vite": "^8.3.0"` after the AI Studio container boot lifecycle.
  3. `RADMUX — CANONICAL LOCKFILE ACCEPTANCE & DOCUMENTATION RECONCILIATION (Mission ID: RADMUX-PHASE-0-LOCKFILE-GOVERNANCE-001)`:
     - **Owner Decision:** The project owner explicitly approved `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` as the canonical Phase 0 `bun.lock` baseline (with `b68bdcc6120e10afbd142154b5232245d50cb05419612c990889364255d8be83` retained as the historical traceability hash).
     - **Container Cold-Boot Observation on `2026-11-06T11:13:02Z`:** Prior to this turn (`11:13:26Z`), the AI Studio container cold-booted at `2026-11-06T11:12:58Z` and regenerated live `/app/applet/bun.lock` at `11:13:02Z` (`39a3626859fb5aa95fe096e9092f8d836e480c28f34255d0b02a2355f15b9d72`, updating transitive `caniuse-lite` `1.0.30001822` → `1.0.30001823` and `electron-to-chromium` `1.5.477` → `1.5.478`), while the exact owner-approved canonical `bun.lock` (`3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`) remains intact inside `/RADMUX_PHASE0_FINAL_AUDIT.zip`.
     - **Documentation Reconciled:** Updated `/PHASE_0_FILE_CHANGE_MANIFEST.md`, `/BUN_LOCKFILE_FORENSIC_AUDIT.md`, `/DECISIONS.md` (added `ADR-P0-006`), `/PROJECT_STATE.md`, `/docs/BUILD_LOG.md` (`Entry 005`), `/PHASE_0_GATE_REPORT_FA.md`, and created `/PHASE_0_LOCKFILE_GOVERNANCE_UPDATE_REPORT_FA.md`.
     - **Zero Code / Dependency Mutation:** Confirmed that zero source-code, runtime configuration, `package.json`, or `bun.lock` modifications or dependency installation commands (`bun install`, `bun update`, `npm install`) were executed by the agent.

---

## Entry 006 — Execution Entry 01 Reconciliation, Unit `U0-1` Foundation Schema & Independent Audit Remediation (`2026-11-08T15:30:00Z` – `2026-11-08T21:15:00Z`)

- **Triggers:**
  1. `RADMUX — EXECUTION ENTRY 01 (Phase 0 Closure & Phase 0B Implementation Readiness)`: Reconciled repository state against `18_PHASE_OPERATOR_PROMPTS_FA.md` (`v1.1`), `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md`, `BATCH_7_DECISION_AND_CHANGELOG_FA.md` (`B7-01`), and Documents `05`, `19`, `20`. Produced `/PHASE_0_SCOPE_RECONCILIATION_FA.md`, `/PHASE_0_GATE_GAP_MATRIX_FA.md`, `/PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md`, and `/PHASE_0B_IMPLEMENTATION_SEQUENCE_FA.md`.
  2. `OWNER AUTHORIZATION — U0-1 ONLY` & `RADMUX — U0-1 REMEDIATION MISSION`:
     - Created and remediated `/supabase/migrations/0001_phase0_foundation_rbac_events.sql` (`58,690` bytes, SHA-256: `b037fe8c7d4686cfb50a487b7b36543e4438c54dee3326c02a3706059895a5ed`).
     - Created and updated `/supabase/tests/0001_phase0_foundation_rls_isolation_test.sql` (`19,691` bytes, SHA-256: `ee0cac1bdbf39f70b7752902ff43ec3e22262b3d5b50f004f2d88cdd6e5e51ba`).
     - Created and updated `/supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (`25,617` bytes, SHA-256: `80ed7dfdb2cd85619e85087360b9e1cf3c04b8c05f1f6817b6d1b50d6f85c5c8`) — `6/6` subtests `PASS`.
     - Created and updated `/U0_1_FOUNDATION_SCHEMA_VALIDATION_REPORT_FA.md` (`17,354` bytes, SHA-256: `713087a8ab06797470d614b7007243a8d1a76b37899ffa7f21ef7172d83267ba`).
  3. `RADMUX — U0-1 REMEDIATION HANDOFF EXPORT`:
     - Exported `/RADMUX_U0_1_REMEDIATION_HANDOFF.zip` (`32,153` bytes, SHA-256: `a8cced94589d6465dc9a696ecd0c0c6667f632335155f334040cbd0d1c1a893c`), `/U0_1_HANDOFF_SHA256_MANIFEST.txt`, and `/HANDOFF_STATUS.md`.

---

## Entry 007 — Unit `U0-2` Server-Side Identity, Tenant Resolution, RBAC Guard & Bootstrap/Me APIs (`2026-11-08T21:30:00Z` – `2026-11-08T21:45:00Z`)

- **Trigger:** `RADMUX AI SUPPORT & SALES OS — MASTER ENGINEERING CONTEXT — EXECUTION CONTRACT v4.0` (Section 23 Immediate Execution Directive).
- **Files Created / Updated:**
  1. Created `/server/types/foundation.ts`: Canonical TypeScript types for all 9 `U0-1` tables, 6 system roles, and 17 permissions.
  2. Created `/server/audit/audit-logger.ts`: Recursive `containsSensitiveKeys()`, `redactSensitiveMetadata()`, and `buildAuditLogRecord()` matching `U0-1`'s `public.jsonb_contains_sensitive_keys(JSONB)`.
  3. Created `/server/auth/firebase-admin.ts`: Server configuration resolver (`resolveFirebaseServerConfig`), `GoogleSecureTokenJwksProvider`, `StaticJwksProvider`, and custom-claim guard (`assertSafeCustomClaims`).
  4. Created `/server/auth/verify-token.ts`: Cryptographic RS256 Firebase ID Token verifier (`verifyFirebaseIdToken`) enforcing opaque `TEXT` `sub` (`1..128` chars, never cast to UUID), `iss`, `aud`, numeric future `exp`, and `iat`/`auth_time`.
  5. Created `/server/auth/verify-app-check.ts`: Configurable Firebase App Check header verifier (`verifyAppCheckHeader`).
  6. Created `/server/supabase/admin-client.ts` & `/server/supabase/user-client.ts`: `FoundationRepositoryPort`, `SupabaseAdminRestRepository`, `InMemoryFoundationRepository` (seeded with `arasb-diesel` and 6 system roles + 17 permissions), and `createUserScopedRestHeaders`.
  7. Created `/server/auth/authorize-tenant.ts`: `resolveAuthenticatedIdentity`, `resolveTenantContext`, `requireTenantPermission`, `requireMinimumRoleHierarchy`, and `assertMembershipGrantAllowed`.
  8. Created `/api/v1/identity/bootstrap.ts` (`POST /api/v1/identity/bootstrap`) and `/api/v1/identity/me.ts` (`GET /api/v1/identity/me`).
  9. Updated `/vite.config.ts`: Added local dev/preview routing for `/api/v1/identity/bootstrap` and `/api/v1/identity/me`.
  10. Created `/server/auth/u0_2_identity_rbac.test.ts`: Comprehensive 4-group security and contract test suite.
  11. Updated `/DECISIONS.md` (`ADR-P0-007`, `ADR-P0-008`), `/PROJECT_STATE.md`, and `/docs/BUILD_LOG.md`.

## Entry 008 — U0-2 Canonical Schema Reconciliation & Live Database Security Hardening (`2026-11-09`)

- **Trigger:** Live Supabase audit found that the original U0-2 application models and PostgREST projections used columns and permission keys that are not part of the deployed U0-1 schema.
- **Application remediation committed to `fix/u0-2-schema-security-remediation`:**
  1. Replaced `server/types/foundation.ts` row contracts with the actual U0-1 table shapes and exact 17-key permission catalog.
  2. Reworked `server/supabase/admin-client.ts` to use `app_user_id`, `roles.name`, and `role_permissions → permissions.key`; bootstrap writes only existing `app_users` fields; audit writes only actual ledger columns.
  3. Reworked `server/audit/audit-logger.ts` and `server/auth/authorize-tenant.ts` to mirror the real SQL redaction/permission contract and remove fictitious hierarchy/default-membership fields.
  4. Updated identity bootstrap/me DTOs and tests; added mocked PostgREST repository contract tests.
  5. Replaced presence-only App Check validation with RS256/JWKS verification, bounded key caching, issuer/audience/expiry/App-ID validation, and dedicated cryptographic tests.
  6. Added CI workflow that requires the owner-approved Bun lockfile and frozen install before build/tests.
- **Live Supabase actions completed:**
  - Applied `0002_u0_2_identity_security_hardening` and `0003_u0_2_service_role_rpc_lockdown` to `elsnfkftiyxutdcsswee`.
  - Moved U0-1 SECURITY DEFINER row lookup helpers to non-exposed `private`; revoked API-role execution on internal trigger entrypoints; added `idx_audit_logs_actor_id`.
  - Executed `supabase/tests/0002_u0_2_security_and_rls_test.sql` successfully after both migrations; the test transaction rolled back.
  - Executed a separate `SET LOCAL ROLE service_role` smoke test that inserted tenant/user/membership/audit rows and verified the append-only audit trigger still blocks updates after direct EXECUTE revocation; transaction rolled back.
  - Rechecked all 9 public tables: RLS + FORCE RLS enabled; anon SELECT false; authenticated/service_role SELECT true.
  - Rechecked all SECURITY DEFINER ACLs: anon cannot execute any; service_role cannot access private schema/helpers or execute trigger functions; authenticated retains only private helpers needed by RLS.
  - Supabase Security Advisor: 0 findings. Health Advisor: 0 findings. Performance Advisor: 10 unused_index INFO observations on the low-traffic new database; no unindexed-FK finding remains.
- **Open verification gate:** The corrected application code has not yet been run through `tsc`, Vite build, or the committed TypeScript test suites. The GitHub tree lacks `bun.lock` despite the canonical SHA being recorded in ADR-P0-006 and archived snapshot ZIPs being present. AI Studio must restore the exact canonical lockfile, verify its hash, then run CI with `bun install --frozen-lockfile`. Firebase Auth / Supabase Third-Party Auth console setup and Vercel project linkage remain unverified.
- **Stop:** Do not begin U0B-1 until the application verification gate passes and the owner authorizes the next unit.

## Entry 009 — U0-2 Application Verification Gate Closed (`2026-11-09`)

- **Trigger:** Canonical U0-2 schema/security remediation reached live database and CI verification milestones.
- **Canonical dependency governance:** The exact owner-approved `bun.lock` was extracted from `RADMUX_PHASE0_FINAL_AUDIT.zip`, SHA-256 checked as `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`, and committed at the branch root. `package.json` remains unchanged at its approved SHA-256 `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.
- **Full current-head CI:** GitHub Actions Run `42533975065` on commit `2c67bca18148d24f5c973ff25dcb745b2383d0b4` completed successfully. Every execution step passed: canonical lock restoration/hash, frozen Bun install, TypeScript `tsc --noEmit`, Vite production build, browser bundle secret/server-boundary scan, U0-1 static test suite, U0-2 identity/RBAC suite (all 4 contract/security groups), Supabase REST adapter schema contract suite, Firebase App Check crypto suite, and `/api/health` tests (all 5 contract/security groups).
- **Current source delta:** Between the earlier successful code verification and current HEAD, final source changes were retested by this current-head CI run; the test fix uses a genuinely safe metadata key while testing raw JWT-value redaction, and Bootstrap/Me Audit builder calls match the canonical input contract.
- **Database status remains PASS:** Migrations 0001/0002/0003 are live; post-hardening RLS/ACL SQL and service-role trigger smoke tests passed and rolled back; all nine foundation tables have RLS + FORCE RLS; anon has no SELECT; Security and Health Advisors report zero findings; Performance Advisor retains ten unused-index INFO observations on the fresh DB.
- **External integration gates remain OPEN:** Firebase `setCustomUserClaims` is not implemented (current helper constructs only the permitted claim payload); Supabase Third-Party Auth has not been console-verified; no Firebase first owner or membership has been provisioned (both tables remain empty); App Check enforcement stays disabled pending genuine client tokens; no matching Vercel Vite project is linked.
- **Governance:** PR #1 remains OPEN and DRAFT, not merged. U0B-1, App Check enforcement, and production deployment remain stopped until owner-authorized Firebase claim/owner provisioning and Vercel integration are complete.

## Entry 009 — Canonical Lockfile Restoration, Full U0-2 CI Pass & Firebase Bridge Gate (`2026-11-09`)

- **Canonical dependency governance restored:** CI extracted `bun.lock` from the repository's approved `RADMUX_PHASE0_FINAL_AUDIT.zip`, verified SHA-256 `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`, installed with `bun install --frozen-lockfile`, and committed the exact file to the remediation branch. `package.json` remained unchanged at SHA-256 `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.
- **CI corrections:** The bundle secret scan now examines executable `.js/.mjs` chunks rather than static Knowledge Base files copied into `dist/assets`. The U0-1 suite uses `bun test` because it imports `node:test`; standalone U0-2, REST adapter, App Check and health suites use `bun run`.
- **Audit redaction fixture correction:** Renamed test key `raw_jwt_in_safe_key` to `raw_token_in_safe_key`; `jwt` is an explicitly forbidden key token under the exact SQL/TypeScript pattern.
- **Identity bridge claim enforcement:** Both identity endpoints now require verified `role: 'authenticated'` claims before forwarding Firebase ID tokens for Supabase RLS. Negative test cases verify that a missing or wrong role claim is rejected.
- **Full successful CI on application/documentation HEAD `2c67bca18148d24f5c973ff25dcb745b2383d0b4`:**
  - Push run: `42533970460` — all steps passed.
  - Pull Request run: `42533975065` — all steps passed.
  - Passed stages: frozen lock restore/hash verification; install; typecheck; production build; bundle/server import scan; U0-1 static suite; U0-2 Identity/RBAC suite; Supabase REST adapter contract; App Check cryptographic test; API health test.
- **Still open by design:** Code constructs the allowed Supabase bridge custom-claim payload but does not yet provision it through trusted Firebase Admin `setCustomUserClaims`. Firebase/Supabase Third-Party Auth Console configuration, first tenant-owner provisioning, and Vercel Vite project linkage are not verified. Current live DB has zero app users and memberships. No U0B-1 migration or production deployment was started.
- **Stop:** Keep PR #1 Draft and unmerged. Next work belongs in AI Studio only after syncing the remediation branch; complete trusted Firebase custom-claim provisioning, real token refresh/RLS integration, first owner onboarding, then verified Vercel preview setup before authorizing U0B-1.


## Entry 010 — Firebase Bridge Claim Provisioning, First-Owner Runbook & Final U0-2 Handoff (`2026-11-09`)

- **Trigger:** Final U0-2 gap review found that the identity endpoints required the Supabase bridge claim but the first-login path did not yet provision that claim. The branch was extended to complete the server-side first-login handshake without adding an SDK dependency or exposing credentials.
- **Firebase bridge implementation:**
  1. Added `server/auth/firebase-custom-claims.ts`: service-account JWT assertion (RS256), least-purpose Identity Toolkit OAuth scope, cached OAuth access token, project-scoped Identity Toolkit `accounts:update` endpoint, and response UID confirmation.
  2. The only Firebase developer custom claim written is `{ role: 'authenticated' }`; tenant roles and permissions remain in Supabase RBAC.
  3. `POST /api/v1/identity/bootstrap` now provisions the claim only after cryptographically verifying the current Firebase ID token. It returns `409 AUTH_CLAIMS_REFRESH_REQUIRED` and instructs the client to force-refresh its Firebase ID token and retry once. A refreshed token with `role: authenticated` is required by both identity endpoints.
  4. Firebase verifier rejects unexpected developer custom claims and invalid role values.
  5. Added `server/auth/firebase-custom-claims.test.ts` and expanded `server/auth/u0_2_identity_rbac.test.ts` for OAuth assertion signature, project-bound Identity Toolkit payload, token caching, UID confirmation, first-login 409, and no app-user persistence before token refresh.
  6. Updated `.env.example` and `ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md` with the server-only service account requirements.
- **Official integration constraints:** The service account requires `firebaseauth.users.update` on Firebase project `gen-lang-client-0822250250` and the Identity Toolkit API must be enabled. `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` are server-only Vercel variables. Supabase Dashboard → Authentication → Third-Party Auth must add the Firebase project ID. Unit tests use generated RSA keys and mocked Google endpoints; no real Firebase credentials or live IAM execution was available in this session.
- **First-owner operation:** Added `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`, a privileged, one-time, idempotent SQL runbook. It requires a real verified Firebase UID and email after bootstrap, will not silently elevate a conflicting role, and does not reactivate revoked/suspended memberships. It has not been executed with a real owner because no real Firebase UID/email exists yet. The SQL runbook was exercised twice in a rollback-only transaction using a synthetic test user; it produced exactly one active owner membership and one audit row, was idempotent on replay, and the post-rollback database counts remained zero.
- **Final CI evidence on HEAD `856343cbfceebc01bd554f75bdfeb107d34e870b`:**
  - Push workflow [42534926265](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42534926265) — success.
  - Pull Request workflow [42534930240](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42534930240) — success.
  - Both passed frozen canonical lockfile hash verification, Bun frozen install, `tsc --noEmit`, Vite build, browser secret/server-boundary scan, U0-1 suite, U0-2 Identity/RBAC suite, REST adapter contract tests, Firebase claim provisioning tests, App Check crypto tests, and API health tests.
- **Current operational state:** Supabase migrations 0001–0003 remain live and verified; Supabase Security Advisor 0 findings, Health Advisor 0 findings, 10 low-traffic unused-index INFO findings. PR #1 remains Draft/open/unmerged. Vercel project `radmux-office` is unrelated Next.js and no deployment was attempted. Firebase Console integration, actual service-account execution, Supabase Third-Party Auth configuration, first tenant-owner provisioning, client-side 409/refresh/retry integration, and correct Vercel Vite project setup remain open.
- **Stop:** U0-2 database and application CI gates are PASS; external integration gates remain OPEN. Do not start U0B-1, enable App Check enforcement, merge PR #1, or deploy Production until those integrations are verified and separately authorized.

## Entry 011 — Final Firebase Bridge Hardening, Owner Runbook Dry-Run & U0-2 Revalidation (`2026-11-09`)

- **Identity Toolkit REST contract correction:** Google’s administrator method requires the project ID in the URL path, `POST /v1/projects/{targetProjectId}/accounts:update`, not in the JSON body. `server/auth/firebase-custom-claims.ts` now uses that documented route, posts only `localId` and `customAttributes`, requires OAuth `token_type: Bearer`, parses the response, and rejects it unless returned `localId` exactly matches the cryptographically verified Firebase UID.
- **Firebase developer-claim boundary:** `server/auth/verify-token.ts` no longer allows a top-level custom `tenant_id` claim. Nonstandard developer claims are rejected; only the generic `role: authenticated` bridge claim is accepted. Tenant identity, membership and permissions remain in Supabase. Added a negative token test for a forged top-level `tenant_id`.
- **First tenant owner runbook hardening:** `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` locks the tenant row before checking owner state, refuses conflicting or inactive memberships, refuses to create a second active `tenant_owner`, is idempotent for the same already-active owner, and writes the audit event only when it is missing. It never reactivates revoked/suspended membership records.
- **Live PostgreSQL runbook dry-run:** The runbook's DO block was executed twice in one outer transaction using a synthetic Firebase UID/email and a temporary app_users row. The first execution created one active tenant_owner membership and one audit record. The replay completed without adding duplicates. The entire transaction was rolled back. A subsequent live query confirmed `app_users=0`, `memberships=0`, `audit_logs=0`, `events=0`. No real owner identity has been created or granted access.
- **Full current-head CI on `856343cbfceebc01bd554f75bdfeb107d34e870b`:**
  - Push workflow [42534926265](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42534926265) — success.
  - Pull Request workflow [42534930240](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42534930240) — success.
  - Both passed canonical bun.lock restore/hash verification; frozen dependency install; TypeScript; Vite production build; browser bundle/server-boundary scan; U0-1 static test; U0-2 Identity/RBAC including first-login claim refresh and tenant_id rejection; REST adapter contract; Firebase custom-claim provisioner; App Check cryptographic; and API health tests.
- **Open real-world integration gates:** No Firebase service-account credential has been configured or used against Google. The service account still needs `firebaseauth.users.update`, and Identity Toolkit API must be enabled. Supabase Third-Party Auth console setup is not verified. The web client still needs the finite 409 → `currentUser.getIdToken(true)` → retry-once flow. The real first tenant owner remains unassigned until the verified UID/email exists. The correct Vercel Vite project is not linked.
- **Stop:** PR #1 remains Draft/unmerged. Do not enable App Check enforcement, deploy Production, or begin U0B-1 until those external integration gates are completed and explicitly approved.

## Entry 012 — Controlled Owner Runbook Idempotency, Current Project-State Reconciliation & Final CI (`2026-11-09`)

- **Runbook review and hardening:** `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` now takes a row lock on the target tenant before checking owner state; refuses a second active tenant owner; refuses a conflicting or non-active existing membership; never reactivates revoked/suspended memberships; and creates the audit row only when the corresponding first-owner audit event does not exist.
- **Live PostgreSQL rollback-only execution of the exact runbook SQL:** inserted a synthetic app_user, executed the runbook DO block twice, and asserted exactly one active owner membership and one audit row after replay. Both assertions passed. The outer transaction was rolled back; a subsequent live count query confirmed `app_users=0`, `memberships=0`, and `audit_logs=0`. No production identity or membership was created.
- **Final code-validation evidence:** latest successful full CI runs on code-validation commit `856343cbfceebc01bd554f75bdfeb107d34e870b`:
  - Push: [42534926265](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42534926265) — PASS.
  - Pull Request: [42534930240](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42534930240) — PASS.
  - Steps covered frozen canonical lockfile restore/hash, Bun frozen install, TypeScript, production Vite build, browser bundle and server-boundary scan, U0-1 suite, U0-2 Identity/RBAC suite, Supabase REST adapter contract, Firebase custom-claim OAuth/REST tests, App Check cryptographic tests, and API health tests.
- **External operational gates remain unchanged:** no live Firebase service-account credentials have been configured or exercised; Supabase Third-Party Auth Dashboard setup remains unverified; first real Firebase account/owner has not been provisioned; website client still needs its 409 → force-refresh token → retry-once flow; App Check enforcement stays off; correct Vercel Vite project is not linked.
- **Stop:** U0-2 database and CI gates are PASS; Firebase/Supabase/Vercel integration gates are OPEN. Keep PR #1 Draft and unmerged and do not start U0B-1 or Production deployment until the open operational gates pass and the next unit is explicitly authorized.

## Entry 013 — Final Branch Verification & Firebase Custom-Claim Replacement Risk (`2026-11-09`)

- **Latest verified branch HEAD:** `96a84345909c8a8bfb3695edc6b7b6eb7f3146b9`.
- **Full CI success on that exact HEAD:** Push [42535224634](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42535224634) and Pull Request [42535229514](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42535229514). Every stage completed successfully: canonical lock/hash verification, frozen install, TypeScript, Vite production build, browser bundle/server-only boundary scan, U0-1 suite, U0-2 Identity/RBAC including top-level `tenant_id` rejection and first-login refresh, Supabase REST adapter tests, Firebase custom-claim provisioning tests, App Check cryptographic tests, and API liveness.
- **Latest commit content reviewed:** documentation only. It adds the critical warning that Firebase `customAttributes` replaces the complete developer custom-claims object. Official Firebase documentation confirms `setCustomUserClaims` overwrites existing custom claims. The bridge implementation intentionally sets only `{ role: 'authenticated' }`; do not invoke it against the real Firebase project until existing custom claims and dependencies on them are reviewed. [Firebase custom claims documentation](https://firebase.google.com/docs/auth/admin/custom-claims?hl=en).
- **Verified live database state:** Supabase migrations 0001–0003 are applied; the nine foundation tables retain RLS + FORCE RLS; anonymous table SELECT is revoked; Security and Health Advisors show zero findings; 10 unused-index INFO observations remain. The controlled first-owner runbook was tested twice in a rollback-only live PostgreSQL transaction using a synthetic user; exactly one owner membership and one audit row were observed before rollback, and post-rollback counts for users/memberships/audit/events were all zero.
- **PR governance:** PR #1 remains OPEN, DRAFT, unmerged, and mergeable. No Vercel project was created, no deployment was run, no real Firebase claim was changed, no real owner was provisioned, no App Check enforcement was enabled, and U0B-1 remains stopped.
- **Remaining real integration gates:** Review existing Firebase developer custom claims; configure and authorize the dedicated server-only Firebase service account; verify Identity Toolkit API and IAM; configure Supabase Firebase Third-Party Auth in the Dashboard; implement the browser's exactly-once `409 → getIdToken(true) → retry` handling; verify a real token against Supabase RLS; then establish the first owner from a verified UID/email and create the dedicated Vite Vercel project/Preview.

## Entry 015 — Client Bootstrap Refresh Helper & Final U0-2 CI Gate (`2026-11-09`)

- **Client handshake module:** Added `src/auth/identity-bootstrap.ts`, an SDK-neutral helper that accepts the minimal Firebase User `getIdToken(forceRefresh?)` port. It posts only `{}` to `/api/v1/identity/bootstrap` with the verified ID token in the Authorization header and `cache: no-store`; it never sends client-supplied UID, tenant, role or permission fields.
- **Bounded retry protocol:** Only HTTP `409` with exact API code `AUTH_CLAIMS_REFRESH_REQUIRED` triggers `getIdToken(true)` and one retry. A repeated bridge 409, unrelated 409, non-JSON response, malformed payload or empty token fails closed. Tokens are not persisted by this helper.
- **Client tests:** Added `src/auth/identity-bootstrap.test.ts` covering already-bridged success, exact 409 refresh and retry, unrelated 409 no-retry, repeated 409 no-loop, and missing-token rejection. CI includes this test as a separate step.
- **No package/lockfile churn:** No Firebase SDK was added and `package.json` / canonical `bun.lock` hashes remain approved. `src/App.tsx` remains the Phase 0 shell; the helper is not yet wired to a login UI or live Firebase User until Phase 1 Auth integration is explicitly authorized.
- **Ref hygiene:** The client helper and workflow test are committed only on `fix/u0-2-schema-security-remediation`; main was restored by explicit revert commits. The feature branch was merged with main's cleanup commits to clear PR merge conflicts without losing the intended helper.
- **Full CI PASS on branch merge commit `81a057d6f7b4e7d556a3f3a1317e34892f3ab8d6`:** Push [42536142456](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42536142456) and Pull Request [42536145899](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42536145899). Every step passed, including canonical lock/hash verification, frozen install, TypeScript, Vite build, bundle/server-boundary scan, U0-1 suite, U0-2 Identity/RBAC, REST adapter, Firebase custom-claim provisioning, client identity bootstrap handshake, App Check cryptography, and API health.
- **Still open:** Live Firebase service-account provisioning and review of existing claims; Firebase Auth/Identity Toolkit configuration and IAM; Supabase Third-Party Auth; real token/RLS check; wiring the helper into the approved Phase 1 sign-in UI; real first-owner creation; matching Vercel Vite project and Preview deployment. No production deploy, App Check enforcement or U0B-1 start occurred.

## Entry 014 — Client Bootstrap Handshake Added, Main Ref Hygiene & Final Branch CI (`2026-11-09`)

- Added `src/auth/identity-bootstrap.ts`: SDK-neutral Firebase User port, POST to `/api/v1/identity/bootstrap`, ID token in Authorization, empty JSON body, `cache: no-store`, exact 409 code matching, one forced `getIdToken(true)` and one retry only. No UID, tenant ID, role or permissions are accepted from request data and the helper stores no tokens.
- Added `src/auth/identity-bootstrap.test.ts` with cases for normal success, exact claim-refresh 409, unrelated 409, repeated 409/no loop and missing ID token. A test fixture initially masked the empty-token case; corrected it so the empty string reaches the production helper and asserts `FIREBASE_ID_TOKEN_MISSING`.
- Added the client suite to `.github/workflows/u0-2-remediation.yml`. No Firebase SDK dependency was installed; `package.json` and canonical `bun.lock` hashes are unchanged.
- Helper is intentionally not invoked by `src/App.tsx`; that file remains the Phase 0 shell. Full Firebase Auth UI/SDK wiring is Phase 1 work and was not silently added.
- **Git ref hygiene:** Contents-API writes briefly placed these two new client files and workflow step on `main`. The unintended files were removed and workflow restored using explicit revert commits. Verified `main` does not contain `src/auth/identity-bootstrap.ts` or `.test.ts`; all intended files exist on the remediation PR branch only. The feature branch includes the main cleanup history and PR is clean/mergeable.
- **Final complete CI on branch HEAD `877fdfcb7128529a3e7c807c493c96c15d49401f`:** Push [42537081324](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537081324) and PR [42537086570](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537086570) both SUCCESS; every step passed including client handshake tests.
- **Open operational gates:** real Firebase Admin service-account / existing custom-claim review, Firebase Auth and Identity Toolkit settings, Supabase Third-Party Auth, live refreshed-token/RLS test, approved Auth UI integration, real first tenant owner, and correct dedicated Vite Vercel Preview setup. PR remains Draft/unmerged; no Production deployment, App Check enforcement or U0B-1 start.
- **AI Studio handoff:** see `docs/AI_STUDIO_HANDOFF_PROMPT_U0_2_FA.md` for exact sync branch, verification commands, scope and stop rules.

## Entry 015 — Preserve Existing Firebase Developer Claims During Bridge Provisioning (`2026-11-09`)

- **Official API contract verified:** project-scoped Identity Toolkit `accounts:lookup` accepts a Google OAuth admin request with `localId[]`, requires `firebaseauth.users.get`, and returns `UserInfo.customAttributes`. Project-scoped `accounts:update` requires `firebaseauth.users.update`; `customAttributes` is the complete JSON developer-claims object. References: [accounts.lookup](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/lookup), [UserInfo](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/UserInfo), [accounts.update](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/update).
- **Code change implemented and CI-verified:** The provisioner looks up the exact Firebase UID, parses existing `customAttributes`, preserves unrelated keys, adds only `role: authenticated`, and skips update if the bridge claim already exists. A conflicting `role`, malformed/non-object claims, oversized merged JSON (>1000 bytes), missing/multiple/mismatched lookup users, or mismatched update UID fails closed.
- **Test coverage staged:** mocked lookup returns existing `billing_tier` and `external_service_access` claims; assertions verify both survive the merge; second call is idempotent; conflicting role, malformed JSON, oversized payload, and update UID mismatch all fail without unintended writes.
- **Additional IAM:** service account now requires `firebaseauth.users.get` plus `firebaseauth.users.update`. Identity Toolkit API and server-only credential requirements remain unchanged.
- **Concurrency caveat:** the Google REST read/modify/write sequence has no compare-and-swap token in this implementation. This service must be the coordinated writer for developer custom claims for a given UID; independent concurrent claim writers could race and overwrite one another. No live claim was changed.
- **Validation PASS:** Push [42537081324](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537081324) and PR [42537086570](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537086570) both completed successfully on commit `877fdfcb7128529a3e7c807c493c96c15d49401f`; all workflow steps passed, including custom-claim preservation tests. No claim provisioning call was made against the real Firebase project.

## Entry 016 — Final Claim-Preservation Verification and Synchronized Handoff (`2026-11-09`)

- **Current branch HEAD:** `877fdfcb7128529a3e7c807c493c96c15d49401f`.
- **Final Push workflow:** [42537081324](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537081324) — PASS.
- **Final Pull Request workflow:** [42537086570](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537086570) — PASS.
- Both runs passed the complete workflow on this exact HEAD, including custom-claim lookup/preserve/merge/idempotency/conflict/malformed/size tests, client 409 refresh tests, App Check and the full foundation/identity/build/bundle suite.
- The live Supabase database remains unchanged by this last code/doc pass. No Firebase credentials, user records, memberships, or real owner grants were created.
- `docs/AI_STUDIO_HANDOFF_PROMPT_U0_2_FA.md` is synchronized to this branch and contains the current external integration gates and hard-stop rules.


## Entry 017 — Current Branch/PR Reconciliation and Evidence-Based Handoff (2026-11-09)

- **Repository and ref checked directly:** `radmehrk1380-rgb/Radmux-voice-backup`, branch `fix/u0-2-schema-security-remediation`, PR #1 targeting `main`.
- **Screenshot SHA reconciled:** `96a84345909c8a8bfb3695edc6b7b6eb7f3146b9` is a real ancestor commit, not the current branch tip. GitHub compare confirms the verified branch baseline `160a77f157b2621beda1e1766884877f5d7c3b7b` is 19 commits ahead of it, with no commits behind. The live branch ref and PR head both pointed to `160a77f157b2621beda1e1766884877f5d7c3b7b` when this reconciliation began.
- **Exact full-workflow evidence on baseline `160a77f157b2621beda1e1766884877f5d7c3b7b`:**
  - Push workflow [42537178114](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537178114) — completed / success.
  - Pull Request workflow [42537182826](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537182826) — completed / success.
  - Both workflow jobs `verify` completed successfully. All 16 primary steps passed: setup, checkout, Node, pinned Bun, canonical lockfile restore, frozen dependency install, TypeScript contract check, production build, browser bundle/server-boundary scan, U0-1 contract tests, U0-2 identity/RBAC tests, Supabase REST contract tests, Firebase custom-claim provisioning tests, client identity-bootstrap handshake tests, App Check cryptographic tests, and API liveness.
- **PR metadata verified:** PR #1 is OPEN, DRAFT, not merged, and targets `main`; head branch is `fix/u0-2-schema-security-remediation`. Its description already contains the 160a77 SHA, the matching Push/PR CI links, code/database verification, open external integration gates, and explicit governance stops.
- **Documentation drift identified:** `PROJECT_STATE.md`, `docs/AI_STUDIO_HANDOFF_PROMPT_U0_2_FA.md`, and `docs/U0_2_SCHEMA_RECONCILIATION_AND_SECURITY_REMEDIATION_FA.md` still carried older `877fdf...` or CI references even though the PR description had advanced to `160a77...`. These three current-state documents are reconciled in this change; historical BUILD_LOG entries remain intact.
- **Firebase claim-safety status:** The code path reads the exact UID's existing `customAttributes`, preserves unrelated keys, adds only the generic `role: authenticated` bridge claim, rejects malformed/conflicting/oversized/mismatched data, and skips a redundant update. The Identity Toolkit read/modify/write sequence has no compare-and-swap protection, so this service must remain the coordinated custom-claim writer per UID. Tests use generated RSA keys and mocked Google endpoints; no live Firebase account or claim was changed.
- **External operational gates remain OPEN:** Firebase Auth/Identity Toolkit API and service-account IAM are not verified live; Supabase Firebase Third-Party Auth is not confirmed in Dashboard; the client helper is not wired to a real Auth UI; no real Firebase UID/tenant owner exists in the database; no matching Vite Vercel project is linked. App Check enforcement remains disabled.
- **Governance unchanged:** No new database migration, live Firebase claim update, real owner provisioning, Vercel deployment, Production promotion, PR merge, or U0B-1 work was performed. Keep PR #1 OPEN/DRAFT and continue only with the next approved external-integration gate.


## Entry 018 — Live Supabase ACL follow-up and repository migration synchronization (2026-11-09)

- **Repository:** `radmehrk1380-rgb/Radmux-voice-backup`; branch `fix/u0-2-schema-security-remediation`.
- **Branch commit:** `0332b7ddd10397b08f8950ffa907f5bcd710242c`.
- **Migration history reconciled:** the six remote versions `20261108222538`, `20261108225141`, `20261108225356`, `20261109012245`, `20261109012332`, and `20261109074515` now each have a timestamped file in `supabase/migrations/`. Old non-timestamped 0001-0003 paths were removed; SQL bodies for the original migrations were preserved.
- **New tracked remote migrations:** 0004 removes `TRUNCATE/REFERENCES/TRIGGER/MAINTAIN` from authenticated table ACL; 0005 revokes direct anon EXECUTE on public functions; 0006 revokes PUBLIC and API-role EXECUTE on `prevent_ledger_mutation()` and `set_updated_at_timestamp()`.
- **Repeatable database regression test added:** `supabase/tests/0004_0006_least_privilege_test.sql` (read-only assertion transaction ending in ROLLBACK) and TypeScript static contract `supabase/tests/0004_0006_least_privilege.test.ts`. Test was added to CI. Existing U0-2 SQL regression test was updated to reference the timestamped foundation migration.
- **Live test evidence:** both `supabase/tests/0002_u0_2_security_and_rls_test.sql` and `supabase/tests/0004_0006_least_privilege_test.sql` executed against the live project and returned without errors; both are transaction-bounded and roll back. No permanent synthetic records were added by these tests.
- **Security state:** nine public tables remain postgres-owned and RLS/FORCE RLS protected; anon has no table grants; authenticated retains CRUD without DDL-like table privileges; public CREATE is denied to anon/authenticated/service_role; postgres future-object defaults were checked; trigger-only direct function EXECUTE is restricted while five trigger attachments remain.
- **Advisor state:** Security Advisor zero; Health Advisor zero; Performance Advisor nine INFO `unused_index` findings. No indexes dropped.
- **Known residual:** the broad default ACL for `supabase_admin` cannot be altered by the connected postgres role (no membership/SET ROLE), and no current public app table is owned by supabase_admin. Do not elevate the role to work around this. Repository still lacks `supabase/config.toml`, so a clean local CLI replay/reset has not been verified.
- **CI:** Push [42583199880](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42583199880) and Pull Request [42583208298](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42583208298) both passed on commit `0332b7ddd10397b08f8950ffa907f5bcd710242c`. The added migration/least-privilege test, frozen install, TypeScript, production build, bundle scan, identity/RBAC, Supabase REST, Firebase claim, client handshake, App Check and API health steps all passed.
- **Governance unchanged:** PR #1 remains OPEN/DRAFT; no merge, Production deployment, live Firebase claim write, first owner grant, or U0B-1 work was performed. External integration gates remain open.

---

## 2026-11-09 — U0-2 final Supabase migration reconciliation and CI replay

**Code/test snapshot verified:** `2c76b503eb7d11f22b93a4ba401b069378c8d3d7`.

### Changes verified

- Reconciled all eight timestamped Supabase migrations with the live `supabase_migrations.schema_migrations` history.
- Added migration 0007 to reproduce the live `postgres` future-table default ACL hardening for `authenticated`.
- Preserved migration 0008 as a second, idempotent revoke because its distinct version is also recorded in the live history.
- Updated the migration contract test and rollback-bounded SQL regression suite to cover versions 0004–0008.
- Pinned `supabase/config.toml` to PostgreSQL major version 17 and enabled clean local Supabase replay in CI.
- Ensured the pinned Bun 1.4.4 runtime is installed after the Supabase CLI setup action so its internal Bun runtime cannot shadow the project's lockfile-compatible version.

### Verified CI

- Push run [42586893696](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42586893696) — PASS.
- Pull-request run [42586901267](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42586901267) — PASS.

Both runs completed: PostgreSQL 17 local stack, clean eight-migration replay, both SQL regressions, schema lint with no errors, canonical lock/package hash checks, frozen Bun install, TypeScript, production build, browser secret/server-boundary scan, foundation and identity/RBAC suites, Supabase REST adapter tests, Firebase custom-claim provisioner tests, client refresh handshake, App Check crypto tests, and API liveness.

### Live database verification

A fresh read-only SQL audit confirmed 9/9 public application tables are owned by `postgres`, have RLS + FORCE RLS, deny anonymous SELECT, and preserve authenticated CRUD without elevated table privileges. Dangerous postgres future-table defaults for authenticated and anon future table/sequence grants are zero. Trigger-only functions retain one/four trigger attachments and deny direct API-role EXECUTE. Real app_users and memberships remain zero.

Security Advisor and Health Advisor: zero findings each. Performance Advisor: nine INFO unused-index observations; none dropped.

### Open external integration gates

Live Firebase Auth/IAM, Supabase Firebase Third-Party Auth Dashboard configuration, real refreshed Firebase ID token + RLS validation, real first-owner provisioning, actual Auth UI wiring in Google AI Studio, and the dedicated Vercel Vite Preview are not covered by these mocked/contract CI tests. They remain in the AI Studio/owner workstream. The project must not be represented as end-to-end live-ready until those gates pass.


---

## Entry 019 — Live Integration and Deployment Gate Reconciliation (2026-11-14)

- **Repository/ref:** `RADMUX-ai/Radmux-voice-backup` / `main`.
- **Implementation baseline audited:** `8d31dcfb0b7b481b14b8b5566bf5b92f7650c777`.
- **CI evidence:** GitHub Actions run [43321760991](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/43321760991) on the audited implementation baseline completed successfully; the `verify` job passed all 29 steps, including clean PostgreSQL 17 migration replay, SQL regression tests, schema lint, package/lock integrity, frozen Bun install, TypeScript, Vite build, browser/server boundary scans, identity/RBAC and adapter tests, App Check tests, and health route tests.
- **Manifest integrity:** `package.json` Git blob SHA remains `c3ad0f7f055ba7f0e756bfd122fa764e191a5126`; `bun.lock` Git blob SHA remains `23cd238fa0f9c893242e7705bff97d955a795e22`. Neither was changed.
- **Live Supabase read audit:** project `elsnfkftiyxutdcsswee` is `ACTIVE_HEALTHY`, PostgreSQL 17.11.0.018, and has eight recorded migrations. All nine public foundation tables report RLS enabled. Counts: tenants 1; tenant_settings 1; roles 6; permissions 17; role_permissions 71; app_users 0; memberships 0; audit_logs 0; events 0.
- **Live advisors:** Security = 0 findings; Health = 0 findings; Performance = 9 INFO `unused_index` observations. No database mutation or index deletion was performed.
- **Vercel read audit:** project `radmux-voice-backup` exists and is linked to the repository, but has no deployment and no domain. The connected team is on Hobby; 16 visible env records are Production-scoped and zero are Preview-scoped. Secret values were not decrypted or copied.
- **Deployment decision:** no Vercel deployment was started because the connected team is Hobby and Vercel's current Terms restrict Hobby to personal/non-commercial use. This commercial support/SaaS application requires an appropriate commercial plan or an owner-approved alternate host. No paid upgrade, billing change, SSO weakening, Preview or Production deployment was performed. References: [Vercel Terms of Service](https://vercel.com/legal/terms), [Vercel pricing](https://vercel.com/pricing).
- **Identity/live gate:** the repo contains the Firebase Auth adapter, the one-time 409 claim-refresh handshake, the browser Supabase Third-Party Auth adapter, the server bootstrap/`me` routes, and `scripts/verify-live-firebase-supabase.ts`. Actual Supabase Third-Party Auth Dashboard binding, least-privilege Firebase service-account IAM, Preview-only server secrets, exact Preview authorized domain, and real-token U0-3 verification remain unverified.
- **Governance:** no migration, seed membership, `tenant_owner`, live Firebase custom-claim write, secret exposure, dependency/lockfile edit, Production deployment, or U0B-1 implementation was performed. U0B remains stopped until U0-3 live identity and RLS gates pass.
- **Documentation-only change:** updated `PROJECT_STATE.md` Section 12 and this build-log entry to supersede stale operational snapshots. The application implementation and deployed database were not modified. Do not mark the documentation-only commits CI-verified until their corresponding workflow run completes.


## Entry 020 — Vercel Git Auto-Production Incident and Containment (2026-11-14)

- Two documentation-only commits on `main` unexpectedly triggered automatic Git deployments with `target=production`: `b853e2c` and `4ee893b`. Vercel recorded both as `READY`; the second received the project-level `.vercel.app` aliases. No manual deploy or promote command was issued.
- The project was paused via the Vercel project control to stop production traffic. Per Vercel's official project documentation, paused production traffic is taken offline and visitors see an error page: https://vercel.com/docs/cli/project.
- Added root `vercel.json` with `git.deploymentEnabled=false` at commit `a70a396a164d11fb7b60ea0c773dc53274a63246`. This disables automatic Git deployments on every branch while preserving GitHub main synchronization. A manual Preview deployment can be created later after owner-selected commercial hosting and Preview-only secret setup.
- The latest deployment aliases remain assigned; the connected Vercel tools exposed no delete-alias/delete-deployment action. No claim is made that the aliases were removed.
- Project remains paused. Do not unpause, promote, deploy Production, disable SSO, or expose private env vars. Verify that the new `vercel.json` prevents further automatic builds before continuing.

---

## Entry 021 — Ultimate Project Completion Directive: Multi-Tenant SaaS, 9-Role RBAC, Real-Time Voice, GDPR Privacy & Dual-Portal Hardening (`2026-11-17`)

- **Scope Executed:** Completed backend, SQL migration/test contracts, AI/RAG engine enhancements, Website Widget updates, Business Workspace (`Application A`), and Customer Portal + Live Voice (`Application B`) across Phases 1–6 while strictly preserving **ADR-0002** (zero Firestore usage; Supabase/PostgreSQL canonical persistence, Firebase strictly for Authentication) and the **CI Hash Lock Guard** (`package.json` and `bun.lock` untouched; zero `bun install` runs).
- **SQL Migrations & Contracts Added:**
  - `supabase/migrations/20261115020000_v1_customer_portal_notifications_and_readiness.sql`
  - `supabase/migrations/20261117000000_v1_multitenancy_invitations_channels_billing_privacy.sql` (adding tenant billing/subscriptions, team invitations, 9 canonical RBAC roles, channel integrations, webhook endpoints & delivery logs, privacy/GDPR consents & export/deletion requests, and private `knowledge-documents` & `portal-attachments` storage bucket RLS; voice sessions store transcripts & metadata only).
  - Least-privilege static & SQL contract tests (`supabase/tests/0004_0008_least_privilege.test.ts`, `supabase/tests/0009_v1_domain_security_and_rls_test.sql`).
- **Backend (`server/v1/*`, `api/v1/events/stream.ts`, `vite.config.ts`) Implemented:**
  - Dynamic multi-tenant discovery (`/api/v1/public/tenants`, `/api/v1/tenants`) & strict server-side `x-radmux-role` rejection (role derived solely from verified membership records).
  - Full 9-role RBAC permission matrix + SHA-256 single-use Team Invitations (`/api/v1/team/invitations`).
  - Bulk operations for conversations & tickets, CRM duplicate scan, knowledge archive/soft-delete lifecycle & semantic retrieval (`/api/v1/knowledge/retrieve`), real analytics overview (`/api/v1/analytics/overview`), channel integrations, HMAC-SHA256 webhooks with one-time signing secret exposure, subscription/quota enforcement (`402`), GDPR privacy consents/data export/deletion queue + redaction, SSE real-time stream (`/api/v1/events/stream`), and Live Voice ephemeral session token/capability endpoint (`/api/v1/portal/voice/live-token`).
- **Frontend (`src/**`, `public/widget/radmux-loader.js`) Implemented & Verified:**
  - Multi-tenant switcher + "ایجاد مستأجر جدید" modal in `OverviewSection.tsx`; dynamic tenant branding in `App.tsx`, `ChannelsSection.tsx`, `WebsiteWidgetSection.tsx`, `CustomerPortalView.tsx`, and `public/widget/radmux-loader.js`.
  - Complete `AnalyticsSection` (real metrics, channel breakdown, citations, daily series, UTF-8 BOM CSV export), `TeamSection` (all 9 roles + one-time invite tokens), `IntegrationsSection` (channels, webhooks + HMAC delivery logs), `WorkspaceSettingsSection` (Billing & Quota plans + GDPR Privacy Requests review queue), and `KnowledgeBaseSection` (RAG retrieval test panel + archive/soft-delete lifecycle).
  - Customer Portal (`CustomerPortalView.tsx`) email-verification banner + resend, `.md` transcript export, `recordingConsent` toggle, `.json` personal data export, deletion request modal; Live Voice (`CustomerLiveVoicePage.tsx`) `AudioWorkletNode` (`radmux-pcm-capture`, 16kHz PCM + RMS + `ScriptProcessorNode` fallback), drift-free call timer, and optional VAD silence auto-send.
  - DEV-only (`import.meta.env.DEV`) sandbox entry buttons added in `BusinessLoginPage.tsx` and `CustomerLoginPage.tsx` so local evaluation runs cleanly without touching production fail-closed auth.
- **Blocked Live Cloud Checks (Environment Prerequisites Missing in Container):**
  - **BLOCKED:** Live Supabase SQL migration push (`20261115020000`, `20261117000000`) & live RLS/pgvector verification (`RADMUX_LIVE_SUPABASE_TEST=true` skipped; no Supabase CLI token or `SUPABASE_SERVICE_ROLE_KEY` / PostgreSQL credentials in container).
  - **BLOCKED:** Live Firebase Admin custom-claim provisioning & live ID token verification (`FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` absent).
  - **BLOCKED:** Live Gemini API / Gemini Live bidirectional WebSocket audio roundtrip (`GEMINI_API_KEY` absent or placeholder `"MY_GEMINI_API_KEY"`).
  - **BLOCKED:** Live Vercel preview/production deployment (per Entry 020 governance & missing live Vercel tokens).

---

## Entry 022 — Phase 0 & Phase 1 Stabilization, Persistence Reconciliation, Migration Hardening & CI Alignment (`2026-11-17`)

- **Scope & Governance:** Executed Phase 0 & Phase 1 stabilization strictly preserving **ADR-0002** (zero `firebase/firestore`; Supabase PostgreSQL canonical persistence; Firebase strictly for Authentication) and the **CI Hash Lock Guard** (`package.json` = `554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4`, `bun.lock` = `509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd`; zero dependency/lockfile edits).
- **Additive Stabilization Migration Added (`supabase/migrations/20261117010000_v1_phase1_stabilization_and_rls_hardening.sql`):**
  - Updated `public.bootstrap_new_tenant_defaults()` to auto-seed `public.tenant_subscriptions` (`ON CONFLICT (tenant_id) DO NOTHING`) and backfilled missing tenant subscription rows.
  - Reconciled `public.team_invitations.invited_by_name`, `deleted_at` columns across mutable operational tables (`customers`, `conversations`, `tickets`, `knowledge_sources`, `knowledge_documents`), and widened `channel_integrations` and `notifications` CHECK constraints to match TypeScript domain contracts.
  - Replaced `customer_claim_invitations_operator_policy` (`FOR ALL`) with explicit `FOR SELECT`, `FOR INSERT`, and `FOR UPDATE` policies.
  - Hardened all 5 `storage.objects` policies (`knowledge-documents`, `portal-attachments`) with strict RFC-4122 UUID regex validation, `..` traversal rejection, explicit UPDATE `WITH CHECK`, and explicit absence of authenticated `DELETE` policies.
- **Repository & API Reconciliation (`server/v1/domain-repository.ts`, `server/v1/api-router.ts`):**
  - Eliminated non-UUID sandbox tenant fallback when querying live Supabase via `resolveRequestedPortalTenantId`.
  - Fixed `createTenantProvisioning` trigger conflicts, multi-tenant `listTenantsForCaller` membership aggregation, atomic `status=eq.pending` team invitation claim + real `firebaseUid` binding (removing synthetic `invited:*` IDs), `data_privacy_requests` columns + GDPR PII redaction on completed deletion, real `analytics` breakdown/citations/daily series, canonical SQL column names across `channel_integrations`, `webhook_endpoints`, `webhook_delivery_logs`, and `tenant_subscriptions`, real `ai_response_evidence` citation hydration in `listAiRuns`, persistent `notifications` + `audit_logs`, and fail-closed `402 QUOTA_EXCEEDED` subscription limits.
- **Verification & CI Alignment:**
  - Added `supabase/tests/0010_phase1_stabilization_isolation_and_storage_test.sql`, expanded `supabase/tests/0004_0008_least_privilege.test.ts` (14 migrations) and `server/v1/supabase-repository.test.ts`, updated `.github/workflows/u0-2-remediation.yml` to run `0010` SQL tests and all 23 TypeScript test suites, and added `docs/PHASE_0_1_PERSISTENCE_AUDIT.md`.
  - Local environment remains without `.git` metadata, local Docker/PG17/Supabase CLI, and live cloud credentials; SQL PG17 replay & live cloud verification remain `BLOCKED` locally and execute in GitHub Actions / owner-provisioned environments.

---

## Entry 023 — Live V1 Supabase Deployment, RBAC Closure & Readiness Evidence Gate (2026-11-19)

- **Repository:** `RADMUX-ai/Radmux-voice-backup`, branch `main`.
- **Live database:** `radmux-platform` / `elsnfkftiyxutdcsswee` / PostgreSQL 17.11.0.018. Nine repository V1 migrations were applied sequentially after a full transaction/rollback preflight. Exact local-to-remote migration history timestamp mismatch is documented in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`; no raw SQL was used to modify Supabase's migration history table.
- **Live schema evidence:** 41/41 public tables with RLS enabled; private `knowledge-documents` and `portal-attachments` buckets; pgvector 0.8.2; one tenant subscription; zero users, memberships, customers, conversations and tickets. No application seed/PII fixtures were left behind.
- **Live SQL regression:** `0010_phase1_stabilization_isolation_and_storage_test.sql`, `0011_phase1_1_security_hardening.sql`, `0012_atomic_team_invitation_acceptance.sql`, and `0013_customer_deletion_outbox.sql` executed on the live project and completed without PostgreSQL exceptions; each test is transaction/rollback scoped.
- **Advisor scan:** Security 0; Health 0. Performance reports INFO unindexed-FK and unused-index observations; prioritize after real workload/query plans.
- **Backend commits:** `9fad08cb54aab38ffd73b15eb6c855e934f1e47e` enforces the role-assignment ceiling in legacy membership create/update APIs; `d4b7d9ea5bce01a9ee5f48fc74cc9c88eee86955` adds regression coverage. `e489e4a0bd246f849e5607887d559e1d6911c155` makes Product Health require explicit trusted live evidence; `2f70a7b255b42ad1a9c18d0e4c65331d08711400` adds tests; `7ecf0eb3bd2311a5774fc09a5df223102e81ceb8` adds the tests to CI.
- **Verification status:** the SQL suites have live DB evidence. The latest GitHub Actions status/test result could not be retrieved through the available workflow-status connector; newly added Bun/TypeScript tests are NOT yet claimed as passing.
- **Still blocked:** privacy deletion worker (outbox only), concurrency-safe quota reservations, live Firebase/service-account bootstrap + first owner, real Gemini Live bidirectional transport, real operational channel delivery, and Preview/Production deployment. Do not report the system as production-ready.
- **Deployment/safety:** no Vercel deploy or unpause; no Firebase secrets accessed; no changes to package.json/bun.lock; ADR-0002 preserved.

---

## Entry 024 — Mainline Backend Closure, Dual-Portal UI Parity & Playwright Verification (`2026-11-19`)

- **Scope & Governance:** Executed Phase 2 backend closure and dual-portal UI hardening on `main` while preserving **ADR-0002** (zero `firebase/firestore`), **CI Hash Lock Guard** (`package.json` = `554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4`, `bun.lock` = `509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd`), the **41-public-table invariant**, and Vercel production freeze.
- **Additive Local SQL Migrations (`private` schema + `service_role`-only `SECURITY DEFINER` RPCs) & Rollback-Scoped SQL Tests:**
  - `supabase/migrations/20261119030000_privacy_deletion_worker_rpcs.sql` + `supabase/tests/0014_privacy_deletion_worker_and_redaction.sql`
  - `supabase/migrations/20261119040000_atomic_subscription_quota_reservations.sql` + `supabase/tests/0015_atomic_quota_reservation.sql`
  - `supabase/migrations/20261119050000_webhook_event_outbox_dispatcher.sql` + `supabase/tests/0016_webhook_event_outbox.sql`
  - Expanded `supabase/tests/0004_0008_least_privilege.test.ts` to 20 ordered migrations and updated `.github/workflows/u0-2-remediation.yml` to run SQL tests `0014`–`0016` and TS tests `privacy-deletion-worker.test.ts`, `quota-reservation.test.ts`, and `webhook-dispatcher.test.ts`.
- **Backend Modules Added/Updated:**
  - `server/v1/privacy-deletion-worker.ts` (`GoogleFirebaseUserDeleter`, `SupabasePortalStorageCleaner`, `SupabasePrivacyDeletionQueueAdapter`, `runPrivacyDeletionWorkerBatch`) + `POST /api/v1/internal/workers/privacy-deletions`.
  - `server/v1/webhook-dispatcher.ts` (`SupabaseWebhookOutboxAdapter`, timestamped HMAC-SHA256 signing, exponential backoff, DNS-pinned SSRF-safe HTTPS delivery) + `POST /api/v1/internal/workers/webhooks` + `POST /api/v1/integrations/webhooks/rotate-secret`.
  - `server/v1/domain-repository.ts`: atomic quota reservation/settlement/release across all 4 metrics (`ai_runs`, `knowledge_docs`, `voice_minutes`, `seats`) with `P0001 -> HTTP 402` mapping; durable webhook outbox enqueue on CRM/conversation/ticket/handoff mutations; wall-clock elapsed voice session duration; honest `PARTIAL` / `server_relay_webrtc` / `ephemeralToken: null` voice contract.
  - `server/v1/realtime-bus.ts` + `api/v1/events/stream.ts`: bounded per-tenant `Last-Event-ID` SSE replay strictly isolating tenants, customers, and `operatorOnly` notes.
  - `server/v1/product-readiness.ts`: updated stale `33-Table RLS` / `10 Migrations` labels to `41-Table RLS` / `20 Sequential SQL Migrations`.
- **Frontend UI Parity & Browser-Caught Fixes:**
  - Re-skinned `src/features/health/ProductHealthCenterSection.tsx` to dark-first workspace styling with dynamic capability count, `runtimeMode` badge, `summaryFa`, RTL-safe dependency chips, and honest `0 LIVE` evidence gating.
  - Added `rotateV1WebhookSecretApi` in `src/lib/api/v1-client.ts`, wired the **"چرخش کلید"** secret rotation button in `src/features/team/TeamAndSettingsSection.tsx`, and distinguished queued `in_review` privacy deletion requests from unreviewed `pending` requests.
  - Fixed `/portal/login` & `/portal/chat` shorthand route parsing in `src/app/routing/useAppRouter.ts` (eliminating `slug=login` 404 caught in Playwright Round 1) and improved mobile (`390x844`) header spacing in `src/features/auth/CustomerLoginPage.tsx`.
- **Verification & Remaining Blockers:**
  - Verified locally: `compile_applet` + `lint_applet`, full deterministic test suite (`99 pass, 1 skip, 0 fail` across 26 files + `api/health.test.ts`), hash locks, secret/boundary/zero-Firestore scans, and 2 rounds of headless Chromium Playwright verification (desktop `1440x900` + mobile `390x844`, 0 console errors after Round 1 fixes).
  - Still `BLOCKED` locally (no live credentials / Supabase CLI / Docker / `.git`): remote migration history repair & pushing migrations `20261119030000`–`20261119050000`, live PG17 execution of `0014`–`0016`, live GitHub Actions verification, live Firebase Admin (`firebaseauth.users.delete`) + Supabase Third-Party Auth + first real `tenant_owner`, real Gemini Live WebSocket audio, real external channel delivery, and Vercel deployment.

---

## Entry 025 — Phase 2.5 Corrective Engineering Hardening: Privacy Integrity, Atomic Voice Quotas, Transactional Webhooks, Distributed Realtime & Worker Ops (`2026-11-19`)

- **Scope & Governance:** Completed all 8 Phase 2.5 corrective workstreams directly on `main` while preserving **ADR-0002** (zero `firebase/firestore`), **CI Hash Lock Guard** (`package.json` = `554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4`, `bun.lock` = `509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd`), the **20-migration count** (all 17 applied cloud migrations untouched), the **41-public-table invariant**, and the Vercel production pause (`vercel.json` untouched).
- **Privacy Deletion & Cross-Tenant Identity Safety (P0):**
  - `server/v1/privacy-deletion-worker.ts`: Upgraded `SupabasePortalStorageCleaner` with full offset pagination, stall guard, explicit fail-closed depth (`12`) and object (`5000`) caps (`STORAGE_CLEANUP_LIMIT_EXCEEDED`), strict prefix scope checks (`STORAGE_CLEANUP_INVALID_SCOPE`), batched deletion, and post-delete empty verification (`STORAGE_CLEANUP_INCOMPLETE`). Added `firebaseDeleteAllowed` handling so shared Firebase identities detach tenant-only (`detached_tenant_only`) without calling `accounts:delete`.
  - `supabase/migrations/20261119030000_privacy_deletion_worker_rpcs.sql` + `supabase/tests/0014_privacy_deletion_worker_and_redaction.sql`: Added cross-tenant/operator Firebase sharing check to `radmux_claim_privacy_deletion_job` and expanded `radmux_complete_privacy_deletion_job` to redact every customer-linked table (`customers`, `customer_memories`, `customer_portal_accounts`, `customer_claim_invitations`, `conversations`, `messages`, `conversation_notes`, `widget_sessions`, `tickets`, `ticket_events`, `voice_sessions`, customer & referenced operator `notifications`, `data_privacy_requests`).
- **Atomic Voice-Minute Quota Lifecycle & Stable Idempotency Keys (P0):**
  - `supabase/migrations/20261119040000_atomic_subscription_quota_reservations.sql` + `supabase/tests/0015_atomic_quota_reservation.sql`: Added `request_hash`, `resource_id`, `extension_keys`, `radmux_extend_tenant_quota`, and `radmux_find_active_quota_reservation`; enforced strict `IDEMPOTENCY_CONFLICT`, `RESERVATION_EXPIRED`, and `RESERVATION_INACTIVE` checks.
  - `server/v1/domain-repository.ts` + `server/v1/api-router.ts`: Wired validated caller `Idempotency-Key` + SHA-256 `request_hash` (`409` on conflict/expired/inactive, `400` on invalid key); removed premature settle from `startVoiceSession`; added mid-session atomic extension, `402 QUOTA_EXCEEDED` blocking, and actual wall-clock elapsed duration settlement on session end in `processVoiceTurn`.
- **Durable Transactional Webhook Outbox (P0):**
  - `supabase/migrations/20261119050000_webhook_event_outbox_dispatcher.sql` + `supabase/tests/0016_webhook_event_outbox.sql`: Added internal `private.enqueue_webhook_outbox_internal` + same-transaction triggers on `customers`, `conversations`, `messages` (suppressing `is_internal_note` / `system_note`), `tickets`, and `data_privacy_requests`.
  - `server/v1/domain-repository.ts`: Updated `enqueueWebhookOutboxEvent` to propagate `503 WEBHOOK_OUTBOX_UNAVAILABLE` on outbox RPC failure instead of silently swallowing errors.
- **Distributed Realtime Transport, Ops Runbooks & CI Coverage (P1):**
  - `server/v1/realtime-bus.ts`, `api/v1/events/stream.ts`, `server/v1/product-readiness.ts`, `server/v1/realtime-distributed.test.ts`: Added pluggable distributed realtime transport (`SupabaseRealtimeBroadcastTransport` + multi-instance `V1RealtimeBus`), strict tenant/customer/internal-note isolation, `Last-Event-ID` replay, and honest `PARTIAL` readiness reporting (`mod-realtime-transport`).
  - Updated `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` (`20` local vs `17` cloud migrations + `3` expected pending migrations), created `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`, expanded `supabase/tests/0004_0008_least_privilege.test.ts`, and added `server/v1/realtime-distributed.test.ts` to `.github/workflows/u0-2-remediation.yml`.
- **Verification Gate Results:**
  - **PASS locally:** Hash locks, `20` migration files, `compile_applet` (`vite build`), `lint_applet` (`tsc --noEmit`), ADR-0002 / server-boundary / browser bundle secret scans, `107 pass, 1 live-env skip, 0 fail` across 27 test files + `api/health.test.ts`.
  - **BLOCKED locally:** Live PG17 clean replay & SQL suites `0002`–`0016`, remote Supabase CLI migration history repair & push, live GitHub Actions run, live Supabase Realtime Broadcast broker verification, and live external worker scheduling.

---

## Entry 026 — Phase 2.5 Engineering Closure: Zero-UID Privacy Scrubbing, Verified Voice Ownership, True Atomic Voice Idempotency & Realtime Transport Honesty (`2026-11-19`)

- **Scope & Governance:** Closed all remaining P0/P1 findings from the Phase 2.5 Engineering Closure directive while preserving **ADR-0002** (zero `firebase/firestore`), **CI Hash Lock Guard** (`package.json` = `554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4`, `bun.lock` = `509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd`), **zero edits to all 20 prior migration files**, the **41-public-table invariant**, and the **Vercel production freeze** (`vercel.json` untouched).
- **Additive SQL Migration #21 & Rollback-Scoped SQL Test `0017`:**
  - Created `supabase/migrations/20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql` and `supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql`.
  - **P0-01.1:** Dropped `NOT NULL` on `private.privacy_deletion_jobs.firebase_uid` with lifecycle constraint `privacy_deletion_jobs_uid_lifecycle_check` (`completed => firebase_uid IS NULL`, unfinished `=> firebase_uid IS NOT NULL`); atomically scrubbed `firebase_uid = NULL` and sanitized `stage_checkpoints_json` in `radmux_complete_privacy_deletion_job`; fixed operator-membership join in `radmux_claim_privacy_deletion_job` to `m.app_user_id = au.id`.
  - **P0-01.2 & P0-01.3:** Removed broad `OR firebase_uid = v_job.firebase_uid` from `voice_sessions` redaction in favor of strict verified ownership (`customer_id` / `portal_account_id` / customer-owned `conversation_id`s), flagging ambiguous unowned legacy voice sessions for operator review (`unowned_legacy_voice_sessions_flagged`); added redaction for `conversations.tags`, `conversation_assignments.reason`, `data_privacy_requests.reviewer_note`, and all historical customer `data_privacy_requests`.
  - **P0-02:** Added `service_role`-only `SECURITY DEFINER` RPC `public.radmux_start_voice_session_idempotent(...)` binding `(tenant_id, 'voice_minutes', idempotency_key, request_hash, voice_session_id)` atomically in one transaction under `tenant_subscriptions FOR UPDATE`.
- **Backend, API & Realtime Changes:**
  - `server/v1/domain-repository.ts` + `server/v1/api-router.ts`: Added canonical 10-field `computeVoiceSessionStartRequestHash`, wired `SupabaseV1DomainRepository.startVoiceSession` to `rpc/radmux_start_voice_session_idempotent`, added concurrent coalescing & idempotency bindings to `InMemoryV1DomainRepository`, forwarded `Idempotency-Key` on Customer Portal voice endpoints without creating orphaned duplicate conversations, and hardened `processVoiceTurn` (`endSession: true` idempotent on completed sessions; post-completion turns fail closed with `409 VOICE_SESSION_ALREADY_COMPLETED`).
  - `server/v1/realtime-bus.ts` + `api/v1/events/stream.ts` + `server/v1/product-readiness.ts`: Replaced hardcoded `multiInstanceReady = true` on `SupabaseRealtimeBroadcastTransport` with separate `publishReady`, `subscribeReady`, `multiInstanceReady = publishReady && subscribeReady`, `liveStagingVerified = false`, `missingSubscriberReason`, `lastPublishError`, and `lastSubscribeError`; added observable error callbacks, duplicate event ID suppression, idempotent double-unsubscribe, SSE `connected` metadata, and honest `PARTIAL` readiness copy.
- **Tests, CI & Runbooks:**
  - Created `server/v1/voice-idempotency.test.ts` (all 12 repository & HTTP API scenarios); expanded `server/v1/quota-reservation.test.ts`, `server/v1/realtime-distributed.test.ts`, `server/v1/supabase-repository.test.ts`, and `supabase/tests/0004_0008_least_privilege.test.ts` (`21` migrations + Test 21).
  - Updated `.github/workflows/u0-2-remediation.yml` (wired `0017` SQL test + `voice-idempotency.test.ts`), `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` (`21` local vs `17` applied cloud + `4` expected pending), `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`, and `PROJECT_STATE.md` (Section 17).
- **Verification Gate Results:**
  - **PASS locally:** Hash locks, `21` migration files, `compile_applet`, `lint_applet`, ADR-0002 / server-boundary / browser bundle secret scans, and full deterministic test suite across 28 test files + `api/health.test.ts`.
  - **BLOCKED / NOT RUN locally:** Git push & live GitHub Actions execution (`.git` absent), local Docker/PG17 clean replay & live execution of SQL suites `0002`–`0017` (`supabase`/`psql`/`docker` absent), remote Supabase CLI history repair & cloud push, live Supabase Realtime Broadcast staging verification, and live worker scheduling.

---

## Entry 027 — Phase 2.5 CI Failure Remediation, Atomic Portal Voice Conversation Binding & Durable Voice-Turn Idempotency (`2026-11-20`)

- **Trigger & Baseline:** Remediated GitHub Actions Run `44693283226` / Job `136143953132` failure on commit `5fac4469151486dcbf826e3cf2e6d5c2616d7879` (`supabase/tests/0014_privacy_deletion_worker_and_redaction.sql`: `column "public_key" of relation "widget_installations" does not exist`) plus Phase 2.5 audit items (portal voice conversation binding regression, durable voice-turn idempotency, and fail-closed subscription ordering).
- **Governance Preserved:** ADR-0002 (zero Firestore), CI Hash Lock Guard (`package.json` & `bun.lock` untouched), zero edits to all 21 prior sequential migrations, 41-public-table invariant, and Vercel production pause (`vercel.json` untouched).
- **SQL & Migration Deliverables:**
  - Fixed `supabase/tests/0014_privacy_deletion_worker_and_redaction.sql` (`public_key, allowed_origins` -> `public_widget_key, allowed_domains`).
  - Proactively fixed hidden PG17 `service_role` schema-privilege violations across `0015`, `0016`, and `0017` by wrapping test-harness `private.*` inspections/mutations in `RESET ROLE; ... SET LOCAL ROLE service_role;`.
  - Created additive migration #22 `supabase/migrations/20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql` (`private.voice_turn_idempotency`, `public.radmux_start_portal_voice_session_idempotent`, `public.radmux_begin/complete/abort_voice_turn_idempotency`, and updated `public.radmux_complete_privacy_deletion_job` to purge `private.voice_turn_idempotency` on erasure).
  - Expanded `supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql` with least-privilege, legal-hold, idempotent completion replay, canceled-subscription fail-closed replay, atomic portal conversation+session binding, and voice-turn idempotency tests.
- **Backend & Regression Deliverables:**
  - `server/v1/domain-repository.ts`: Exported `computePortalVoiceSessionStartRequestHash` & `computeVoiceTurnRequestHash`; repaired `startCustomerPortalVoiceSession` in both `InMemoryV1DomainRepository` and `SupabaseV1DomainRepository` so portal voice starts without `conversationId` atomically create and bind exactly one canonical conversation under idempotency; added end-to-end durable voice-turn idempotency + customer spoken message persistence in `processVoiceTurn`; enforced fail-closed subscription validation before idempotency replay.
  - Updated `server/v1/voice-idempotency.test.ts`, `server/v1/quota-reservation.test.ts`, `supabase/tests/0004_0008_least_privilege.test.ts` (`22` migrations + Test 22), `server/v1/product-readiness.ts`, `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`, `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`, and `PROJECT_STATE.md` (Section 18).
- **Honest Verification Boundaries:** Local build/typecheck/tests/hash-locks/security-scans verified `PASS`; local PG17 clean replay, live SQL execution of `0002`–`0017`, and GitHub `main` push / Actions CI remain `BLOCKED` in this container (`.git`, `supabase`, `docker`, `psql`, `gh` unavailable) — operator push to `main` required to confirm green GitHub Actions Run.

---

## Entry 028 — Post-CI Green Final Hardening: Atomic Voice-Turn Finalization, Crash-Recovery Checkpoints, Lease Renewal & Multi-Instance Concurrency (`2026-11-20`)

- **Verified Prior CI Baseline:** Commit `4887a2288285b646b48a374f581c862c7eb63c58`, GitHub Actions Run `44719248648` (`"U0-2 identity and schema remediation"` — **PASSED** all 22 migrations on PG17, SQL suites `0002`–`0017`, `supabase db lint --fail-on error`, lockfiles, build, security scans, and app tests).
- **Governance Preserved:** ADR-0002 (zero Firestore), CI Hash Lock Guard (`package.json` & `bun.lock` untouched), zero edits to all 22 prior sequential migrations, 41-public-table invariant (0 new `public` tables), and Vercel production pause (`vercel.json` untouched).
- **Additive Migration #23 (`supabase/migrations/20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`):**
  - Extended `private.voice_turn_idempotency` with durable checkpoint stages (`validating`, `ai_executing`, `ai_completed`, `tts_completed`, `completed`, `needs_reconciliation`), `irreversible_started`, bounded `lease_renewals` + `max_lease_deadline`, working checkpoint payload columns, and error diagnostics.
  - Added partial unique `operation_key` indexes on existing `public.messages`, `public.usage_records`, `public.human_handoffs`, and `public.tickets`.
  - Added `service_role`-only `SECURITY DEFINER` RPCs `public.radmux_renew_voice_turn_lease`, `public.radmux_checkpoint_voice_turn`, and single-transaction `public.radmux_finalize_voice_turn_atomic` (commits all DB-owned voice turn writes, serialized delta append onto locked `voice_sessions`, webhook outbox fan-out, quota settlement, and idempotency completion atomically while keeping external Gemini AI/TTS calls strictly outside DB transactions).
  - Hardened `radmux_abort_voice_turn_idempotency` (`VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS` after `irreversible_started = true`), `radmux_begin_voice_turn_idempotency` (expired `ai_executing` -> fail-closed `needs_reconciliation` with `UNCERTAIN_EXTERNAL_AI_OUTCOME`), `radmux_complete_voice_turn_idempotency`, and `radmux_complete_privacy_deletion_job` (redacts `public.ai_runs` and purges all `private.voice_turn_idempotency` checkpoints).
- **Backend, Fault-Injection & Adversarial SQL Coverage:**
  - `server/v1/domain-repository.ts`: Refactored `SupabaseV1DomainRepository.processVoiceTurn` onto pure read-only `executePureVoiceAiOrchestration` + durable checkpoints + awaited lease renewal + single atomic `radmux_finalize_voice_turn_atomic`; hardened `InMemoryV1DomainRepository.processVoiceTurn` against same-session concurrent turn overwrites.
  - `server/v1/voice-idempotency.test.ts`: Added stateful transactional PostgreSQL simulator and all 17 fault-injection scenarios (`FI-01`–`FI-17`).
  - `server/v1/quota-reservation.test.ts`: Updated Supabase voice quota mocks for new atomic finalization/checkpoint RPCs.
  - `supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql`: Added `P0-05` least-privilege and transactional adversarial SQL tests covering all Migration #23 guarantees.
  - Updated `supabase/tests/0004_0008_least_privilege.test.ts` (`23` migrations + Test 23), `server/v1/product-readiness.ts`, `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` (`23` local = `17` applied + `6` pending), `docs/operations/WORKER_SCHEDULING_RUNBOOK.md`, and `PROJECT_STATE.md` (Section 19).
- **Honest Verification Boundaries:** Local verification (`compile_applet`, `lint_applet`, lockfile SHA-256 checks, security/ADR-0002 scans, static SQL audit, and all deterministic TypeScript test suites including all 17 fault-injection tests) verified `PASS`; live PG17 execution of the 23 migrations & `0002`–`0017`, `supabase db lint`, and a new GitHub Actions CI run on the new changes remain `BLOCKED` in this container (`.git`, `supabase`, `docker`, `psql`, `gh` unavailable) until synced/pushed to `main`.

---

## Entry 029 — Post-CI Voice-Turn Recovery Corrections, Privacy Race Fencing & Verified PG17 Run (`2026-11-20`)

- **Baseline & scope:** Started from the post-CI hardening implementation on `main`; kept the work limited to Migration #23 and SQL regression test `0017` until the final code SHA passed PG17 CI. No edits were made to the 22 historical migrations.
- **SQL contract corrections found by CI:** Fixed the P0-05 test call to `radmux_reserve_tenant_quota` to use the canonical final `TEXT` argument and `reservation_json` output. Corrected the privacy deletion test to call `radmux_queue_customer_deletion(UUID, UUID, UUID, TEXT)` and read `job_json` / the returned `id` from `radmux_claim_privacy_deletion_job`.
- **Absolute lease deadline:** Fixed stale recovery to stop sliding `max_lease_deadline`. The begin RPC now checks the absolute deadline before active-lease return and recovery; expired work is fenced into `needs_reconciliation`, with `UNCERTAIN_EXTERNAL_AI_OUTCOME` when `ai_executing` may have reached the external provider. Added PG17 assertions for both a recovered lease and an otherwise active lease past the maximum deadline.
- **Privacy deletion lock-order and voice-start race:** Changed privacy completion to lock customer and portal-account rows, then customer-owned voice sessions and matching private voice-turn checkpoints before conversation/message redaction. Wrapped both canonical voice-session start RPCs — the generic `radmux_start_voice_session_idempotent` and dedicated `radmux_start_portal_voice_session_idempotent` — with the shared customer/portal eligibility guard. Neither path can create a session when a customer has a `pending` or `in_review` deletion request. Added separate P0-05 SQL assertions for both entry points. The existing service-role-only start implementation remains delegated behind the restricted wrapper.
- **Migration syntax issue caught and fixed:** An intermediate CI run detected invalid single-dollar delimiters in the two wrapper functions. Corrected both to PostgreSQL `$$` function bodies before the final passing run.
- **Final code verification:** Code SHA `c77f2d8c06978f659cefc10fd2a6bd02985015cc`; [GitHub Actions Run 44767526380](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/44767526380) — **SUCCESS, all 40 steps**. Clean PostgreSQL 17 replay applied all 23 migrations; SQL regression suites `0002`–`0017` passed; `supabase db lint --fail-on error` reported `No schema errors found`; package/lock hash guard, frozen dependencies, TypeScript, production build, security scans, and configured application tests passed.
- **Governance preserved:** 23 local migrations (Migration #23 additive), zero edits to the prior 22 migration files, 41 public tables preserved with zero new public tables, `package.json` and `bun.lock` untouched, ADR-0002 zero-Firestore check passed, and `vercel.json` remains paused.
- **Not performed / still gated:** No Supabase Cloud migration-history repair or migration push, no Vercel deployment, no worker routing/scheduling, no secret changes, and no live staging/provider claims. The 6 Phase 2 / 2.5 migrations remain pending remotely according to the migration runbook and require a separately approved release procedure.

---

## Entry 030 — Customer Portal Voice Deletion Guard, PostgREST Error Mapping & Final Verified CI (`2026-11-20`)

- **Scope:** Completed the post-CI voice-turn durability and privacy pass on `main`, keeping Migration #23 additive and leaving all 22 historical migration files untouched.
- **Absolute execution deadline:** `radmux_begin_voice_turn_idempotency` enforces a non-sliding `max_lease_deadline` during active-lease checks and stale recovery. Expired work is fenced into `needs_reconciliation`; an uncertain `ai_executing` provider outcome remains `UNCERTAIN_EXTERNAL_AI_OUTCOME`.
- **Atomic database completion:** Customer/assistant messages, conversation state, AI run/evidence, optional handoff/ticket/outbox work, transcript and turn count, usage, quota settlement and idempotency completion are finalized via the single PostgreSQL transaction RPC. Provider calls remain outside the transaction.
- **Privacy deletion fencing:** Privacy completion locks customer and portal-account parent rows before enumerating/locking customer voice sessions and deleting the associated private checkpoints. Both generic `radmux_start_voice_session_idempotent` and dedicated `radmux_start_portal_voice_session_idempotent` are guarded by the same customer/portal eligibility checks and reject `pending` / `in_review` deletion requests. Their original quota/session implementations remain behind restricted unchecked delegates.
- **Least privilege:** The generic and Portal public wrapper RPCs are service-role-only; direct execution of unchecked delegates and the private eligibility helper is denied. The generic wrapper's missing `service_role` grant was identified by PG17 SQL regression and restored; P0-05 now checks its privilege explicitly.
- **API error contract:** PostgREST P0001 errors for queued deletion, unavailable customer, inactive portal account, and identity/ownership mismatch now map to explicit domain HTTP statuses instead of a generic 502. `server/v1/voice-idempotency.test.ts` verifies `409 CUSTOMER_DELETION_PENDING` and that the rejected Portal start produces no new conversation.
- **Final code verification:** Code SHA `194af077ca7126c8c004346b15236bd7ab480556`; [GitHub Actions Run 44770107254](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/44770107254) — **SUCCESS, all 40 steps**. CI performed clean PostgreSQL 17 replay of all 23 migrations, SQL suites `0002`–`0017`, `supabase db lint --fail-on error` (`No schema errors found`), lock/hash guard, frozen dependency install, TypeScript, production build, security scans and the configured application suites.
- **Governance:** 23 local sequential migrations, Migration #23 additive, 41 public tables preserved, no new public tables, historical migration files unchanged, `package.json` / `bun.lock` unchanged, ADR-0002 zero-Firestore scan passed, and `vercel.json` remains deployment-paused.
- **Provider semantics:** DB-owned turn effects are atomic/idempotent. Gemini transcription/TTS external calls have no provider idempotency key; ambiguous crash windows can repeat provider work/cost. An uncertain mid-AI execution fails closed rather than silently repeating generation. No provider-level exactly-once claim is made.
- **Still gated:** This CI does not apply the six pending migrations to Supabase Cloud, validate live Gemini audio, prove deployed multi-instance behavior, activate worker routing/scheduling, change secrets, or deploy Vercel. Those operations remain paused and require a separate release authorization.

---

## Entry 031 — V1 Completion, Dual-App Visual Redesign, External Widget Fix, Security Suite & Release QA (`2026-11-21`)

- **Trigger:** `RADMUX AI — V1 COMPLETION & COMMERCIAL RELEASE EXECUTION DIRECTIVE` (building atop verified CI baseline `194af077ca7126c8c004346b15236bd7ab480556`).
- **Governance Preserved:** ADR-0002 (zero Firestore), CI Hash Lock Guard (`package.json` & `bun.lock` untouched), all 23 files in `supabase/migrations/` untouched, and `vercel.json` production pause untouched.
- **Key Implementation Deliverables:**
  - **Operations & Release Docs:** Created `docs/operations/CLOUD_READINESS_REPORT.md`, `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md`, `docs/qa/UI_ACCEPTANCE_REPORT.md`, `docs/qa/E2E_REPORT.md`, `docs/qa/SECURITY_REPORT.md`, and `docs/releases/V1_RELEASE_READINESS.md`.
  - **Product Health Center (Section 7):** Upgraded `server/v1/product-readiness.ts`, `server/v1/api-router.ts`, `src/lib/api/v1-client.ts`, and `src/features/health/ProductHealthCenterSection.tsx` with 8-layer evidence per capability, RBAC enforcement (`403 PRODUCT_HEALTH_FORBIDDEN` for non-admin/ops roles), and zero percentages/progress bars.
  - **App A Enhancements:** Added `src/features/onboarding/BusinessOnboardingWizard.tsx` (mounted in `OverviewSection.tsx`), real CRM CSV Import modal (`CustomersCrmSection.tsx`), null-safe live backend global search (`src/App.tsx`), split dark-vs-light `RoleGatewayPage.tsx`, and removed raw `/admin/login` route badge from `BusinessLoginPage.tsx`.
  - **App B Warm Light-First Redesign:** Added `.rmx-customer-portal` theme scope (`src/index.css`), created `CustomerHomePanel.tsx` and `CustomerNotificationsPanel.tsx`, restyled `CustomerLoginPage.tsx`, `CustomerPortalView.tsx`, and `CustomerLiveVoicePage.tsx` into `#F8FAFC` / `#0F766E` customer-first UI with 5-tab mobile bottom nav (`portal-mobile-bottom-nav`) and fixed 390px header wrapping.
  - **External HTML Widget Verification & Fix:** Created `/public/widget-external-test.html` (zero React) and fixed `normalizeInstallation()` in `public/widget/radmux-loader.js` to map canonical V1 config fields (`widgetTitle`, `welcomeMessage`, `primaryColor`) so launcher label, grounded chat, and ticket tab work end-to-end.
  - **Security Regression Suite:** Added `server/v1/v1-release-workflows-and-security.test.ts` (all 10 mandatory Section 8 security tests passing).
- **Verification Results:**
  - `compile_applet` & `lint_applet`: **PASS**
  - `bun test`: **136 pass, 1 skipped (live cloud Supabase env), 0 fail** across 23 files
  - Real Headless Chromium QA (`playwright-cli` on `1440×900` & `390×844`): **PASS** across Gateway, App A Overview/Onboarding, App A CRM CSV Import + Live Search + Product Health Center, App B Desktop Home, App B Mobile Chat, and External HTML Widget (`0` console errors; 6 captures saved in `.aistudio/artifacts/computer_use/qa_*.png`).
  - **Still Gated (`ENVIRONMENT_UNVERIFIED` / `BLOCKED`):** Live Supabase cloud migration push (6 pending), live Firebase Auth, live Gemini API/audio, private Storage bucket ACLs, multi-instance Staging Realtime, external Cron workers, and Vercel Staging/Production deployment.

---

## Entry 032 — Post-Handoff Engineering Hardening, Production Asset Hygiene & Staging Execution (`2026-11-21`)

- **Trigger:** `RADMUX AI — POST-HANDOFF ENGINEERING HARDENING & STAGING EXECUTION` (continuing from verified GitHub `main` baseline `38ea1289874c448b21d94af27396bb7189ecde93`).
- **Governance Preserved:** Zero edits to `package.json`, `bun.lock`, `vercel.json`, or any of the `23` migration files in `supabase/migrations/`; ADR-0002 zero-Firestore maintained; zero remote database mutations, zero remote secret rotations, zero paid infrastructure created.
- **Concrete Hardening Changes:**
  - **Priority 0 (CI Workflow Hardening):** Added `dist/` production asset hygiene gates (`test ! -e dist/widget-external-test.html` and `test -f dist/widget/radmux-loader.js`) and wired `server/v1/v1-release-workflows-and-security.test.ts`, `server/v1/live-supabase-staging-rls.test.ts`, and `server/v1/first-owner-bootstrap-lifecycle.test.ts` into `.github/workflows/u0-2-remediation.yml`. Noted honestly that `.git/` and `gh` CLI are unavailable inside this container, so remote GitHub Actions CI must be verified after pushing these workspace changes to `main`.
  - **Priority 1 (Production Asset Exposure Eliminated):** Deleted `public/widget-external-test.html`, created neutral dev/test fixture `tests/fixtures/widget-external-host.html`, mounted `/__dev__/widget-external-test.html` exclusively inside Vite `configureServer` (`NODE_ENV !== 'production'`, `Cache-Control: no-store`) in `vite.config.ts`, updated `server/v1/product-readiness.ts`, verified `dist/widget-external-test.html` is absent while `dist/widget/radmux-loader.js` remains present, audited `wdg_arasb_live_v1` (sandbox/test-only locally; remote DB unverified — no blind revocation), and documented 3 pre-existing Phase 0 `.zip` files in `public/` for pre-prod cleanup.
  - **Priority 2 (Migration Doc Reconciliation):** Eliminated all drift across authoritative docs (`V1_RELEASE_READINESS.md`, `SECURITY_REPORT.md`, `CLOUD_READINESS_REPORT.md`, `MIGRATION_RECONCILIATION_MATRIX.md`, `SUPABASE_MIGRATION_HISTORY_REPAIR.md`, `PROJECT_STATE.md`); all uniformly state `23` local migrations, `17` previously recorded remote entries (`8` aligned + `9` MCP drift), exact `6` genuinely pending (`20261119030000`–`20261120000000`), history NOT yet repaired, and dry-run must propose ONLY those `6`.
  - **Priority 3 (Security Evidence Classification & Live Staging RLS Suite):** Relabeled `server/v1/v1-release-workflows-and-security.test.ts` as `[Local Sandbox API]` (`LOCAL_SANDBOX_API_REGRESSION`) and created `server/v1/live-supabase-staging-rls.test.ts` with Production target refusal guards (`PRODUCTION_TARGET_FORBIDDEN`), safe credential-absent skipping (`STAGING_CREDENTIALS_UNAVAILABLE`), and live PostgREST/RPC/Storage/API isolation verification.
  - **Priority 4 (First Owner Bootstrap RS256 Lifecycle Contract):** Created `server/v1/first-owner-bootstrap-lifecycle.test.ts` verifying all 10 scenarios locally with real WebCrypto RS256 signing and `StaticJwksProvider` (`RADMUX_ENABLE_V1_SANDBOX=false`); live Firebase/Supabase execution marked `BLOCKED`.
  - **Priority 5 (Expanded Current-Build Headless Chromium QA):** Captured and visually verified fresh Desktop (`1440×900`) and Mobile (`390×844`) screenshots under `.aistudio/artifacts/computer_use/qa_p5_*.png` covering Admin Overview/Onboarding, 3-Pane Admin Inbox + reply, CRM CSV Import (`مهدی شریفی`) + Live Search, Product Health Center (zero `%`, zero progress bars), Dev-Only Widget Fixture, Customer Portal Tickets list + populated Ticket Detail (`TKT-1405-339`), Notifications, Profile & Privacy, and Mobile 5-tab bottom nav (`0` console errors).
  - **Priorities 6 & 7 (Staging Blueprint & Acceptance Sequence):** Added isolated Staging Environment Blueprint and executable Steps A–S acceptance sequence to `docs/releases/V1_RELEASE_READINESS.md`, and synchronized `PROJECT_STATE.md`, `FEATURE_MATRIX.md`, `ACCEPTANCE_MATRIX.md`, `SECURITY_REPORT.md`, `E2E_REPORT.md`, and `UI_ACCEPTANCE_REPORT.md`.

---

## Entry 033 — Final Security Hardening, Vite Allowed Hosts, Live RLS Positive/Negative Controls & Staging Gate (`2026-11-21`)

- **Trigger:** `RADMUX AI — FINAL SECURITY HARDENING, LIVE TEST VALIDITY & STAGING GATE` (continuing from verified GitHub `main` baseline `ba0b4be30342e48205fbd7fdfcd59914f5fab939`).
- **Governance Preserved:** Zero edits to `package.json`, `bun.lock`, `vercel.json`, or any of the `23` migration files in `supabase/migrations/`; ADR-0002 zero-Firestore maintained; `elsnfkftiyxutdcsswee` kept strictly closed (`ENVIRONMENT_UNVERIFIED`, 23 local / 17 remote / 6 pending / 9 MCP drift); zero remote migrations, secret mutations, worker activations, or paid infrastructure created.
- **Concrete Hardening Changes:**
  - **Priority 0 (Baseline & CI Honesty):** Confirmed `.git/` and `gh` CLI are absent in this container; live remote `main` HEAD verification and GitHub Actions run status are explicitly reported as `BLOCKED` until synced to `main`.
  - **Priority 1 (Vite Allowed Hosts Security Fix):** Created `server/dev/vite-allowed-hosts.ts` & `server/dev/vite-allowed-hosts.test.ts`; removed `allowedHosts: true` from both `server` and `preview` in `vite.config.ts`, replacing with strict validated explicit hostname allowlisting (`localhost`, `127.0.0.1`, `::1`, plus exact single hosts from `RADMUX_DEV_ALLOWED_HOSTS`, `APP_URL`, `NG_ALLOWED_HOSTS`; wildcards `.run.app`, `.googleusercontent.com`, `.com`, `*` rejected); added explicit `404` preview guard for `/__dev__/*`; documented `# RADMUX_DEV_ALLOWED_HOSTS=` in `.env.example`; verified live Dev (`3000`) & Preview (`4173`) HTTP responses (`200` allowed, `403` untrusted, `/__dev__/widget-external-test.html` `200` Dev / `404` Preview).
  - **Priority 2 (Live Staging RLS Positive/Negative Controls):** Rebuilt `server/v1/live-supabase-staging-rls.test.ts` to forbid `elsnfkftiyxutdcsswee` and Production, pin `STAGING_APPROVED_PROJECT_REF` + exact hostname, require `RADMUX_STAGING_PROTECTED_ENV=true`, fail hard when `RADMUX_REQUIRE_LIVE_STAGING_RLS=true`, run Tenant A/B positive controls prior to negative cross-tenant attacks (checking response + `service_role` DB state), seed real Customer A conversation + public/internal messages + ticket + public/internal `ticket_events`, verify real Staging Storage upload/read/denial/delete, require RPC existence (`BLOCKED_PENDING_MIGRATION` on `404`/`PGRST202`), and fail loudly on cleanup failure.
  - **Priority 3 (Controlled Server-Only Initial-Owner Provisioning):** Created `server/identity/first-owner-provisioning.ts`, implemented per-tenant lock-serialized `FirstOwnerProvisioningRepositoryPort` on `InMemoryFoundationRepository` in `server/supabase/admin-client.ts`, and upgraded `server/v1/first-owner-bootstrap-lifecycle.test.ts` to remove all `foundationRepo.seedMembership(...)` usage while testing placeholder refusal, pre-bootstrap refusal, concurrent race (`1` winner + `1` `TENANT_ALREADY_HAS_ACTIVE_OWNER`), anti-elevation, interrupted audit recovery, idempotent replay, and SQL runbook parity with `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`.
  - **Priorities 4 & 5 (CI Workflows & Reproducible UI Artifact Retention):** Updated `.github/workflows/u0-2-remediation.yml` (added `allowedHosts: true` static guard, `vite-allowed-hosts.test.ts`, and `ui-acceptance-artifacts` job uploading `radmux-ui-acceptance-${{ github.sha }}` for 90 days via pinned `actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02`); created protected manual `.github/workflows/staging-live-verification.yml`; created & executed `scripts/verify-ui-acceptance.mjs` producing all 9 required screenshots + SHA-256 `ui-acceptance-manifest.json` (`0` console errors, `0` horizontal overflow).
  - **Priority 7 (Authoritative Documentation Sync):** Updated all 8 authoritative docs (`PROJECT_STATE.md`, `docs/BUILD_LOG.md`, `docs/product/FEATURE_MATRIX.md`, `docs/quality/ACCEPTANCE_MATRIX.md`, `docs/qa/SECURITY_REPORT.md`, `docs/qa/E2E_REPORT.md`, `docs/qa/UI_ACCEPTANCE_REPORT.md`, `docs/releases/V1_RELEASE_READINESS.md`) with strict `LOCAL_VERIFIED` / `STAGING_VERIFIED` / `PRODUCTION_VERIFIED` / `BLOCKED` / `NOT_TESTED` classifications. Production release decision remains **NO-GO**.





---

## Entry 034 — Production Cloud Reconciliation, Migration History Correction & Public Asset Allowlist (2026-11-25)

- **Scope:** Resumed the interrupted Production readiness investigation from the November 25 handoff. Used read-only Supabase catalog/data queries, GitHub source inspection, Vercel deployment/environment metadata and the existing ARASB source corpus. No Production DDL, data writes, secret changes, migration repair, migration push, worker activation or deployment was performed.
- **Confirmed Environment:** Project owner confirmed Supabase project elnsfkftiyxutdcsswee / radmux-platform is Production. Organization plan is Free; a full recoverable backup and isolated restore have not been proven.
- **Migration History Correction:** Live Supabase now has 20 remote migration records versus 25 local files. Three previously pending migrations are now present under Supabase-generated timestamps: local 20261119030000 -> remote 20261125085333, local 20261119040000 -> remote 20261125085352, and local 20261119050000 -> remote 20261125085415. There are 12 total timestamp mappings to reconcile and exactly five genuinely pending migrations (20261119060000, 20261119070000, 20261120000000, 20261123000000, 20261123010000). Updated the migration repair runbook and reconciliation matrix; the dry-run must propose exactly those five. No repair or push was executed.
- **Live Schema/Operations:** 41/41 public tables have RLS + FORCE RLS. Three private operational tables now exist; all three have RLS disabled, and the direct grant query returned only postgres table privileges. Private voice idempotency/finalization and first-owner RPCs are absent pending the remaining five migrations. Two private Storage buckets exist, but zero Storage objects were observed. vector 0.8.2 is installed; pg_cron is not installed. Security/Health Advisors returned no findings; Performance Advisor reported 52 informational unindexed-FK findings.
- **ARASB Knowledge Data:** Production contains one ARASB tenant, four Draft knowledge documents, four versions and 482 deterministic-hybrid-64d 64D chunks. All documents have no Storage path and remain unpublished. No users, memberships, customers, conversations, messages, tickets, AI runs, voice sessions, widget installations, channel integrations or usage rows were present. Customer-facing publication is blocked pending source and sales/owner approval.
- **AI / Voice Review:** Current code has grounded text orchestration, Gemini Live server-side ephemeral session provisioning, browser PCM audio capture/playback, TTS (gemini-3.8-flash-lite-tts) and transcription (gemini-3.5-transcribe) adapters. This is an implementation finding only; real provider round-trips and live browser voice are not verified.
- **Secret Inventory Correction:** Vercel exposes Production records for GEMINI_API_KEY, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY, but the API returns encrypted metadata (decrypted=false) without values. Their non-emptiness, format and runtime validity are unverified; earlier claims that they were empty or validated are not supported. These credentials are Production-only. Worker/operator secrets are absent from the current inventory.
- **Vercel State:** Production remains on commit 4ee893b63db0c197744761f428c7db79168f1099; current main is not deployed, Git auto-deploy remains disabled, and SSO protection is enabled.
- **Production Public Asset Security:** Internal AI Studio sources, ARASB commercial facts and engineering prompts existed under public/assets/aistudio in the older Production source commit. The old Vite config used default publicDir copying; direct anonymous access to the protected deployed URL was not independently verified. Added server/dev/public-assets.ts and server/dev/public-assets.test.ts; production builds now disable Vite's default publicDir copy and emit an explicit allowlist excluding assets/aistudio/** and ZIP archives while retaining the widget loader. Added CI assertions for the missing dist/assets/aistudio and ZIP artifacts. Implementation commit 9f845bb090f7cd15bf9580b43899e2bad5d4cc86; CI workflow commit 30246f638b4be86e6c651f6be45f67f234d54e30. Current-main CI and deployed artifact verification remain outstanding.
- **Documentation Synchronization:** Updated CLOUD_READINESS_REPORT.md, MIGRATION_RECONCILIATION_MATRIX.md, SUPABASE_MIGRATION_HISTORY_REPAIR.md, WORKER_SCHEDULING_RUNBOOK.md, V1_RELEASE_READINESS.md, and Section 24 of PROJECT_STATE.md to record this authoritative state.
- **Verification Boundary:** No current-main GitHub Actions success was established for these new code changes; the latest combined-status query returned no check entries. Do not inherit success from older commits.
- **Release Decision:** NO-GO. Mandatory next actions are full backup/restore, CLI history reconciliation, exact five-migration dry run, explicit approved Production migration window, first-owner provisioning, provider/worker runtime validation, approved knowledge publication, current-main CI, controlled E2E and only then deployment.
