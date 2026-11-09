## 0. Superseding Operational Status — 2026-11-09

The historical Sections 3–5 below describe the earlier U0-2 implementation snapshot and are superseded for current gate decisions by this status and `docs/U0_2_SCHEMA_RECONCILIATION_AND_SECURITY_REMEDIATION_FA.md`.

- Live Supabase schema: canonical nine-table U0-1 foundation; migrations 0001, 0002, and 0003 are recorded.
- Live PostgreSQL: post-hardening RLS/ACL integration test and service-role trigger smoke test passed; all nine tables have RLS and FORCE RLS; anon has no SELECT; private helper execution is authenticated-only.
- Supabase Security Advisor: 0 findings. Health Advisor: 0 findings. Performance Advisor: 10 `unused_index` INFO observations on the new database; no unindexed-FK warning remains.
- U0-2 application source: corrected in branch `fix/u0-2-schema-security-remediation`; local TypeScript/build/runtime results for this corrected branch are not yet verified.
- CI dependency gate: `bun.lock` is absent from the GitHub tree. The repository contains archived snapshot ZIPs; AI Studio must restore the canonical lockfile and verify SHA-256 `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` before `bun install --frozen-lockfile`.
- Firebase Authentication / Supabase Third-Party Auth and Vercel deployment linkage for this repository are not yet verified. The only discovered Vercel project, `radmux-office`, is a separate Next.js project and was not deployed or modified.

# PROJECT_STATE.md — RADMUX AI Support & Sales OS × ARASB DIESEL

## 1. Execution Metadata
- **Report Timestamp (UTC):** `2026-11-09T00:30:00Z`
- **Mission ID:** `RADMUX-MASTER-EXECUTION-CONTRACT-v4.0 — UNIT U0-2 (Phase 0 Closure: Identity, Tenant Resolution, RBAC & Bootstrap/Me APIs)`
- **Governing Specification:** `MASTER ENGINEERING CONTEXT — EXECUTION CONTRACT v4.0`, `18_PHASE_OPERATOR_PROMPTS_FA.md` (`v1.1`), `05_DATABASE_DATA_MODEL_FA.md`, `20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` (`v1.1`), `PHASE_0_SCOPE_RECONCILIATION_FA.md`, `PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md`, `PHASE_0B_IMPLEMENTATION_SEQUENCE_FA.md`
- **Workspace / Git Status:** Remediation code is committed to GitHub branch `fix/u0-2-schema-security-remediation`. AI Studio `/app/applet` synchronization with that branch is not yet verified.
- **Current Phase:** `Phase 0 Closure — U0-1 live; U0-2 schema/security remediation committed; application verification pending`
- **Gate Status:** `PARTIAL` (All local repository code, SQL migration `U0-1` + remediation, server-side `U0-2` identity/tenant/RBAC modules, `/api/health`, `/api/v1/identity/bootstrap`, `/api/v1/identity/me`, TypeScript typecheck `tsc --noEmit`, Vite production build, bundle secret scan, and automated test suites **PASSED** locally; live PostgreSQL/Supabase migration execution, remote Vercel Preview deployment, and remote Firebase Console inspection remain **BLOCKED / NOT RUN** pending external credentials/console confirmation).
- **Next Authorized Unit / Phase:** `U0-2 application verification in AI Studio; U0B-1 remains blocked pending U0-2 gate and explicit authorization`
- **Next Phase Authorization Status:** `STOPPED AT GATE — AWAITING OWNER AUTHORIZATION`

---

## 2. Discovered Scaffold, Runtime Environment & Dependency Governance Status
| Property | Verified Evidence |
|---|---|
| **Framework** | React `^19.0.0` (resolved `19.3.1`) + React DOM `^19.0.0` (`@vitejs/plugin-react` `^6.0.0`, resolved `6.2.1`) |
| **Build Tool & Output** | Vite `^8.3.0` (resolved `8.3.6` in canonical `bun.lock`), static build output directory `dist/` |
| **Language & Typecheck** | TypeScript `~5.8.2` (resolved `7.0.2`), `tsc --noEmit` (`npm run lint`) |
| **Styling & RTL** | Tailwind CSS v4 (`tailwindcss` `^4.0.0`, `@tailwindcss/vite` `^4.0.0`, resolved `4.3.4`), root `<html lang="fa" dir="rtl">` in `index.html` |
| **Node.js Runtime** | `v22.23.3` |
| **Package Manager & Lockfile** | `bun.lock` (`bun 1.4.4`, `npm 10.9.9` also installed in container) |
| **`package.json` Governance Status** | **UNCHANGED** — SHA-256 `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e` |
| **`bun.lock` Canonical Governance Status (`ADR-P0-006`)** | **CANONICAL & OWNER-APPROVED (`2026-11-06`)** — Approved Canonical SHA-256: `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` (preserved byte-for-byte in `/RADMUX_PHASE0_FINAL_AUDIT.zip`). External CI/Vercel must enforce `bun install --frozen-lockfile`. |
| **Serverless API Layout** | Root `/api/**` Vercel Node.js Serverless Functions (`/api/health.ts`, `/api/v1/identity/bootstrap.ts`, `/api/v1/identity/me.ts`) + shared server-only logic under `/server/**` |

---

## 3. Capabilities Actually Present in the Repository

1. **Persian RTL Foundation Shell (`index.html`, `src/index.css`, `src/App.tsx`):**
   - Document-level `lang="fa"` and `dir="rtl"` with bidirectional (`<bdi dir="ltr">` / `<code dir="ltr">`) isolation for technical identifiers.
   - Displays product identity (`RADMUX AI Support & Sales OS`), live client-side `/api/health` liveness inspector, and honest architectural boundary summary.
   - Strictly zero fake KPIs, zero fabricated metrics, zero mock login/CRM/chat/ticket/voice UI, and zero embedded commercial datasets.
2. **Stateless Vercel Node.js Health Function (`api/health.ts` & `api/health.test.ts`):**
   - `GET /api/health` returns HTTP `200` JSON (`scope: "liveness-only"`). Non-`GET` methods return HTTP `405` with `Allow: GET`.
3. **Unit `U0-1` — Phase 0 Foundation Schema, RLS & Audit Remediation (`supabase/migrations/0001_phase0_foundation_rbac_events.sql`):**
   - Implements the 9 canonical tables (`tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`) plus compatibility views (`user_profiles`, `tenant_memberships` with `security_invoker = true`).
   - Enforces opaque `TEXT` `app_users.firebase_uid` (`1..128` chars, never cast to UUID), non-overridable `public.expected_firebase_project_id()`, strict `public.is_expected_firebase_project()` (`exp > now()` mandatory), `public.is_jwt_authenticated_context()`, type-guarded `public.jsonb_contains_sensitive_keys(JSONB)`, append-only `audit_logs`/`events` triggers, and least-privilege RLS (`tenant.read` on `tenant_settings`, `roles.read` on `roles`/`role_permissions`, anti-self-escalation on `memberships`).
   - Verified by `/supabase/tests/0001_phase0_foundation_rls_isolation_test.sql` and `/supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (`6/6` test groups `PASS`).
4. **Unit `U0-2` — Server-Side Firebase Token Verification, Tenant Context Resolution, RBAC Guard, Audit Redaction & Identity Endpoints (`server/**` & `api/v1/identity/**`):**
   - `/server/types/foundation.ts`: Canonical TypeScript domain types for all 9 `U0-1` tables, 6 system roles, and 17 permissions.
   - `/server/audit/audit-logger.ts`: TypeScript parity with `U0-1` `jsonb_contains_sensitive_keys(JSONB)` (`containsSensitiveKeys`, `redactSensitiveMetadata`, `buildAuditLogRecord`).
   - `/server/auth/firebase-admin.ts` & `/server/auth/verify-token.ts`: Cryptographic RS256 JWT verification via Web Crypto (`crypto.subtle`) against Google SecureToken JWKs (`GoogleSecureTokenJwksProvider`) and deterministic `StaticJwksProvider`, enforcing opaque `TEXT` `sub` (`1..128` chars, never cast to UUID), `iss`, `aud`, numeric future `exp`, and `{ role: 'authenticated' }` custom-claim discipline (`assertSafeCustomClaims`).
   - `/server/auth/verify-app-check.ts`: Configurable Firebase App Check header verifier (`X-Firebase-AppCheck`).
   - `/server/supabase/admin-client.ts` & `/server/supabase/user-client.ts`: `FoundationRepositoryPort` with `SupabaseAdminRestRepository` (server-only `SUPABASE_SERVICE_ROLE_KEY`), `InMemoryFoundationRepository` (seeded with `arasb-diesel` and all 6 system roles + 17 permissions), and `createUserScopedRestHeaders` (forwarding verified Firebase JWT for PostgreSQL RLS enforcement).
   - `/server/auth/authorize-tenant.ts`: Enforces `resolveAuthenticatedIdentity`, `resolveTenantContext`, `requireTenantPermission`, `requireMinimumRoleHierarchy`, and `assertMembershipGrantAllowed` (rejecting cross-tenant access, self-escalation, non-owner `tenant_owner` grants, and unheld-permission grants).
   - `/api/v1/identity/bootstrap.ts` (`POST /api/v1/identity/bootstrap`) & `/api/v1/identity/me.ts` (`GET /api/v1/identity/me`): Stateless Vercel Serverless Functions with local Vite dev/preview routing in `/vite.config.ts` and full positive/negative test coverage in `/server/auth/u0_2_identity_rbac.test.ts`.
5. **Frozen Arasb Diesel Business Knowledge Assets (`/.aistudio/artifacts/brain/cded4df6-b2ba-4848-abf1-aed83d7f3927/`):**
   - Preserved intact (`21`, `22`, `24`, `25 v1.2`, catalogs `v1.1`, `ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.1.md`, `ARASB_CANONICAL_ARTIFACT_MANIFEST_v1.0.json`).

---

## 4. Verification & Test Status Summary (`2026-11-08T21:42:00Z`)
| Verification Check | Command Executed | Exit Code | Status |
|---|---|---|---|
| TypeScript Typecheck (`lint`) | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** |
| Production Frontend Build | `npm run build` (`vite build`) | `0` | **PASS** (0 warnings) |
| `/api/health` Contract Tests | `./node_modules/.bin/tsx api/health.test.ts` | `0` | **PASS** (5/5 test groups) |
| `U0-1` Foundation Schema & RLS Simulator Tests | `./node_modules/.bin/tsx --test supabase/tests/0001_phase0_foundation_rbac_events.test.ts` | `0` | **PASS** (6/6 subtests) |
| `U0-2` Server Identity, Tenant Isolation, RBAC & Bootstrap/Me Tests | `./node_modules/.bin/tsx server/auth/u0_2_identity_rbac.test.ts` | `0` | **PASS** (4/4 test groups) |
| Client Bundle Secret & Server-Import Scan | `grep` scan on `dist/assets/*.js` and `src/**` | `0` | **PASS** (`0` secrets or `server/` imports in browser code) |
| Live PostgreSQL Migration Execution | Not executed (no `psql` / live Supabase DB in container) | N/A | **BLOCKED / NOT RUN** |
| Remote Vercel Preview Deployment | Not executed (no linked external Vercel project) | N/A | **NOT RUN** |
| Remote Firebase Console Inspection | Not accessible from container environment | N/A | **NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED** |

---

## 5. Explicit Stop State
- **Completed Units:** `Phase 0 Foundation`, `EXECUTION ENTRY 01 (Scope Reconciliation & Phase 0B Contract)`, `U0-1 (Foundation Schema & Remediation)`, `U0-2 (Server-Side Identity, Tenant Context, RBAC & Bootstrap/Me APIs)`.
- **Next Single Highest-Priority Deliverable:** `Unit U0B-1` (`supabase/migrations/0002_phase0b_reliability_primitives.sql` + `server/reliability/types.ts` implementing the 4 distinct `B7-01` reliability tables: `outbox_events`, `outbox_jobs`, `cron_leases`, `idempotency_keys`).
- **Next Phase Authorization Status:** `STOPPED AT GATE — WAIT FOR OWNER APPROVAL`.
