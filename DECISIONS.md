# DECISIONS.md — Architecture & Governance Decision Register

**Project:** RADMUX AI Support & Sales OS × ARASB DIESEL  
**Repository:** `RADMUX-ai/Radmux-voice-backup` (implementation baseline on `main`: `b06ba1b5d8cfa225ae77f60a190033dad5f15239`)  
**Last Updated (UTC):** `2026-11-09T19:49:40Z`  
**Current Phase:** `U0-1/U0-2 DB foundation PASS; Firebase/Supabase client and auth/RLS hardening CI PASS on main (Runs 42685827960, 42686741375); Live Firebase/Supabase E2E SKIPPED; first tenant_owner STOPPED; U0B-1 STOPPED`

---

## Part 1 — Non-Negotiable Core Architectural Decisions (Baseline Reference)

The following core architectural decisions are established in `00_PROJECT_CONTEXT_FA.md`, `02_ARCHITECTURE_FA.md`, `04_REPOSITORY_STRUCTURE_FA.md`, and `14_ENVIRONMENT_AND_DEPLOYMENT_FA.md` and remain strictly binding across all phases unless superseded by an owner-approved ADR:

| ID | Date | Area | Decision Summary | Status | Owner |
|---|---|---|---|---|---|
| **ADR-0001** | Baseline | Identity & DB Integration | **Firebase Authentication** is the primary identity provider (email/password & Google sign-in; NO Phone/SMS Auth in MVP). **Supabase PostgreSQL** accepts Firebase JWTs via official Third-Party Auth integration (`role: authenticated` claim). Internal `app_users.id` (UUID) maps uniquely to `app_users.firebase_uid` (`TEXT`). | `APPROVED` | Project Owner |
| **ADR-0002** | Baseline | Firebase Product Allowlist | Only Firebase Auth, optional App Check, optional FCM, and optional non-PII Google Analytics are permitted. **Firestore, Firebase Realtime DB, Firebase Storage, Firebase Cloud Functions, Firebase Hosting, Firebase App Hosting, and Firebase Phone Auth are strictly prohibited as product persistence/compute.** Never silently enable Blaze billing. | `APPROVED` | Project Owner |
| **ADR-0003** | Baseline | Compute & Hosting Topology | **Vercel** hosts the static React/Vite frontend (`dist/`) and **Stateless Node.js Serverless Functions** (`/api/**`). Permanent `app.listen()` Express servers, persistent Node processes, in-memory job queues, and stateful workers are prohibited. | `APPROVED` | Project Owner |
| **ADR-0004** | Baseline | System of Record & Storage | **Supabase PostgreSQL** is the single source of truth for all relational domain data, events, outbox jobs, and `pgvector` embeddings. **Supabase Storage** (private buckets + RLS) stores files, documents, and recordings. | `APPROVED` | Project Owner |
| **ADR-0005** | Baseline | Multi-Tenant Isolation & RLS | Every business table is scoped by `tenant_id`. Authorization is enforced both in server-side use cases and in Supabase RLS comparing validated JWT `sub` (`auth.jwt()->>'sub'`) to `app_users.firebase_uid` (`TEXT`, never cast to UUID). Never trust `tenant_id` or role from the client. | `APPROVED` | Project Owner |
| **ADR-0006** | Baseline | AI & Gemini Live Architecture | Server-side Gemini APIs for RAG/orchestration. For Voice, prefer direct Gemini Live connection using server-issued ephemeral credentials (or controlled Vercel WebSocket relay only after plan/limit verification). Permanent `GEMINI_API_KEY` must never reach the browser bundle. | `APPROVED` | Project Owner |
| **ADR-0007** | Baseline | Background Jobs & Outbox | Domain mutations and outbox records are written in a single Supabase transaction. Vercel Cron invokes protected `/api/internal/cron/dispatch` (`CRON_SECRET`) claiming bounded batches with leases (`FOR UPDATE SKIP LOCKED`), retries, and idempotency keys. | `APPROVED` | Project Owner |
| **ADR-0008** | Mission 002/003 | Commercial Price Disclosure (`AUTH-DIR-ARASB-002`) | Official circulars `KAM-064` (`DOC-001`), `SAI-081` (`DOC-002`), and `SHA-061` (`DOC-003`) are owner-authorized (`approved_for_customer_display`) for circular-scoped price disclosure with mandatory Circular Date, Circular ID, Currency (`ریال`), Value Type, and Non-Binding Inventory/Validity Disclaimer. | `APPROVED` | Project Owner |

---

## Part 2 — Phase 0 Engineering & Governance Decisions

### ADR-P0-001 — Preserve AI Studio React 19 + Vite 8 + Tailwind v4 Scaffold Without Framework Replacement
- **Date:** `2026-11-04`
- **Status:** `ACCEPTED`
- **Context:**
  Loop A discovery confirmed that the workspace uses React `^19.0.1`, Vite `^8.3.0`, Tailwind CSS `^4.3.3` (`@tailwindcss/vite`), and TypeScript `^7.0.2` with `bun.lock`. `02_ARCHITECTURE_FA.md` and `04_REPOSITORY_STRUCTURE_FA.md` explicitly state: *"Prefer React + TypeScript/Vite frontend with root `/api` Vercel Functions if that is the generated scaffold."*
- **Decision:**
  Preserve the existing React + TypeScript + Vite scaffold and `bun.lock` without modifying `package.json` dependencies or replacing the framework. Build static frontend assets to `dist/` and place stateless Node.js Serverless Functions under root `/api/**`.
- **Consequences:**
  - Zero dependency drift or destructive scaffold churn.
  - Full compatibility with Vercel's native Vite framework preset (`dist/` static output + `/api/**` Node.js Serverless Functions).

### ADR-P0-002 — Stateless `/api/health.ts` Contract & Local Vite Dev/Preview Middleware Delegation
- **Date:** `2026-11-04`
- **Status:** `ACCEPTED`
- **Context:**
  Phase 0 requires a minimal Vercel Node.js Serverless Function at `GET /api/health` that reports process liveness (`ok: true`), rejects non-`GET` methods with HTTP `405` (`Allow: GET`), sets `Cache-Control: no-store`, and leaks zero secrets or environment variables. Additionally, in local Vite development (`vite --port=3000`), unknown paths fall back to `index.html` (SPA fallback) unless `/api/health` is routed to the function handler.
- **Decision:**
  1. Implement `/api/health.ts` as a zero-dependency, stateless Node.js Serverless Function exporting both pure testable functions (`buildHealthPayload`, `evaluateHealthRequest`) and a default `(req, res)` handler supporting both standard Node `IncomingMessage`/`ServerResponse` and Vercel helper methods (`res.status().json()`).
  2. Include `"scope": "liveness-only"` in the `200` response body and explicitly avoid any `ready: true` or external integration claims in Phase 0.
  3. Register a lightweight Vite plugin (`radmuxLocalApiHealthPlugin`) in `vite.config.ts` (`configureServer` and `configurePreviewServer`) that delegates `/api/health` requests directly to `./api/health.ts` during local dev/preview, ensuring `/api/health` returns JSON (`200` / `405`) instead of SPA HTML fallback while never introducing a persistent `app.listen()` server.
- **Consequences:**
  - Identical behavior between Vercel `/api/health` serverless routing and local AI Studio preview on port 3000.
  - Deterministic unit testing via `./node_modules/.bin/tsx api/health.test.ts` and live HTTP verification via `curl` and Playwright.

### ADR-P0-003 — Strict Deferral of Phase 1 Identity, Database, and Domain Modules
- **Date:** `2026-11-04`
- **Status:** `ACCEPTED`
- **Context:**
  `PHASE_0_EXECUTION_PROMPT_FA_v2.0.md` (Section 0) explicitly clarifies the boundary between Phase 0 and Phase 1: Firebase Authentication, Firebase Admin, Supabase Third-Party Auth, RBAC, Tenant Membership, Base Domain Schema, RLS, Migrations, and Identity Bootstrap belong strictly to **Phase 1**.
- **Decision:**
  Do not install or initialize Firebase or Supabase SDKs, do not create database migrations, and do not add mock authentication or domain screens in Phase 0.
- **Consequences:**
  - Clean, auditable Phase 0 baseline with zero premature or unverified infrastructure code.

### ADR-P0-004 — Governance of Owner-Requested Firebase Provisioning (`gen-lang-client-0822250250`) and Non-Use of Provisioned Firestore Instance
- **Date:** `2026-11-04`
- **Status:** `ACCEPTED`
- **Context:**
  Following initial Phase 0 completion, the project owner accepted Firebase terms in the AI Studio UI (`user_confirmed_in_ui: true`) and explicitly requested connecting the workspace to Firebase project `gen-lang-client-0822250250` (`region: us-east1`). Executing AI Studio's `fax.ProvisionFirebase` RPC provisioned/bound Web App configuration and a Cloud Firestore database instance (`"firestoreDatabaseId": "ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927"`) in project `gen-lang-client-0822250250` and wrote `/firebase-applet-config.json`.
- **Decision:**
  1. Explicitly distinguish four separate states in all project documentation:
     - **Firebase Project / Web App Configuration:** Provisioned in `/firebase-applet-config.json` (`projectId: "gen-lang-client-0822250250"`).
     - **Firebase Authentication Service Activation:** `oAuthClientId` is recorded in `/firebase-applet-config.json`, while exact provider settings (Email/Password, Google Sign-In, authorized domains) in Firebase Console are `NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`. Zero Firebase Auth SDK code is initialized in Phase 0.
     - **Firestore Database Provisioning (Cloud Resource Level):** Database `ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927` was provisioned by AI Studio's `ProvisionFirebase` tool (`us-east1`); its live console configuration/rules/quotas are `NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`. Do not modify or delete any cloud resource from the workspace.
     - **Application-Level Firestore Usage:** Strictly `0` Firestore imports, clients, or queries exist in RADMUX code. Per **ADR-0002** and **ADR-0004**, **Supabase PostgreSQL** remains the primary domain database, and Firestore must **not** be used as RADMUX product persistence without a new explicit owner decision.
- **Consequences:**
  - Full audit honesty regarding the cloud provisioning side-effect of AI Studio's `ProvisionFirebase` tool while preserving RADMUX's non-negotiable architecture (`Firebase Auth` + `Supabase PostgreSQL` + `Vercel Serverless`).

### ADR-P0-005 — Commented Deferred Variables in `.env.example` During Phase 0
- **Date:** `2026-11-04`
- **Status:** `ACCEPTED`
- **Context:**
  Google AI Studio scans uncommented `KEY=` lines in `.env.example` and prompts the user in an Environment Variables dialog. In Phase 0, zero external integration credentials are required to build or run the app.
- **Decision:**
  Keep the full architectural environment variable contract (`VITE_FIREBASE_*`, `VITE_SUPABASE_*`, `FIREBASE_*`, `SUPABASE_*`, `GEMINI_*`, `CRON_SECRET`, `JOB_SIGNING_SECRET`, `SESSION_ENCRYPTION_KEY`) documented in `.env.example` and `ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md`, but comment out (`# KEY=`) all Phase 1+ and Optional future variables during Phase 0 so AI Studio does not prompt for unused credentials.
- **Consequences:**
  - Phase 0 builds and runs cleanly without spurious credential dialogs, while preserving the complete environment contract for Phase 1+.

### ADR-P0-006 — Canonical Phase 0 Lockfile Governance (`bun.lock`) & Frozen-Lockfile Enforcement
- **Date:** `2026-11-06` (Owner Approved in Mission `RADMUX-PHASE-0-LOCKFILE-GOVERNANCE-001`)
- **Status:** `APPROVED` (Project Owner)
- **Context:**
  During the Phase 0 Final Snapshot (`2026-11-05`), `bun.lock` was observed with SHA-256 `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` after the AI Studio container boot lifecycle, compared to the initial `2026-11-04` historical hash `b68bdcc6120e10afbd142154b5232245d50cb05419612c990889364255d8be83` (while `package.json` remained unchanged at `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`). Forensic analysis (`BUN_LOCKFILE_FORENSIC_AUDIT.md`) confirmed that the original `2026-11-04` lockfile bytes are unavailable in the container for a complete byte-level diff (`NOT VERIFIED — BASELINE LOCKFILE REQUIRED`), confirmed `vite` resolved from `8.3.5` to `8.3.6` under `"vite": "^8.3.0"`, and verified 100% compatibility between `package.json` and the `3c6967e1...` lockfile archived in `/RADMUX_PHASE0_FINAL_AUDIT.zip`.
- **Decision:**
  1. **Approved Canonical Lockfile SHA-256:** Accept `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` as the authoritative, owner-approved canonical Phase 0 `bun.lock` baseline for the repository snapshot.
  2. **Historical Traceability Hash:** Retain `b68bdcc6120e10afbd142154b5232245d50cb05419612c990889364255d8be83` in governance documentation strictly for historical traceability; do not attempt to restore or fabricate the unavailable historical lockfile.
  3. **Reason for Acceptance:** The `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` lockfile is 100% compatible with the unchanged `package.json`, passed all Phase 0 build, lint, unit test, and runtime checks, and is preserved intact inside `/RADMUX_PHASE0_FINAL_AUDIT.zip`.
  4. **Restriction Against Unreviewed Dependency Resolution Changes:** Any unreviewed dependency resolution changes, unauthorized `bun install` / `bun update` / `npm install` executions, or unapproved dependency upgrades/downgrades are prohibited.
  5. **Mandatory CI & Deployment Requirement:** All future CI/CD workflows and Vercel deployment pipelines must enforce deterministic dependency installation using:
     ```bash
     bun install --frozen-lockfile
     ```
- **Consequences:**
  - Establishes an auditable, owner-approved lockfile baseline (`3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`) while protecting external Git/CI builds from container cold-boot caret drift via `bun install --frozen-lockfile`.

### ADR-P0-007 — Phase 0 Closure Foundation Schema (`U0-1`) & Independent Audit Remediation
- **Date:** `2026-11-08`
- **Status:** `ACCEPTED`
- **Context:**
  Reconciliation in `PHASE_0_SCOPE_RECONCILIATION_FA.md` (`CONF-ARCH-01`, `CONF-ARCH-02`) confirmed that `Phase 0B` reliability tables (`outbox_events`, `outbox_jobs`, `cron_leases`, `idempotency_keys`) require foreign keys and RLS helper functions from the Phase 0 foundation schema (`tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`). Following owner authorization for `U0-1` and subsequent independent audit remediation, `/supabase/migrations/0001_phase0_foundation_rbac_events.sql` was implemented and hardened.
- **Decision:**
  1. Adopt the canonical 9-table foundation schema in `/supabase/migrations/0001_phase0_foundation_rbac_events.sql` with composite `(tenant_id, id)` uniqueness and foreign keys, opaque `TEXT` `app_users.firebase_uid` (`1..128` chars, never cast to UUID), and read-only compatibility views `user_profiles` and `tenant_memberships` (`security_invoker = true`).
  2. Enforce strict non-overridable Firebase project verification (`public.expected_firebase_project_id()` reading `pg_catalog.pg_db_role_setting`, `public.is_expected_firebase_project()` requiring numeric future `exp > now()` and string `sub`/`iss`/`aud`/`role`), explicit JWT vs. `service_role` context checks (`public.is_jwt_authenticated_context()`), and type-guarded recursive secret detection (`public.jsonb_contains_sensitive_keys(JSONB)`).
  3. Enforce least-privilege RLS (`tenant.read` required for `tenant_settings`, `roles.read` required for `roles`/`role_permissions`, self-escalation and unheld-permission checks on `memberships`).
- **Consequences:**
  - Satisfies all database schema and RLS prerequisites for `U0-2` and `Phase 0B` with `6/6` automated validation suites passing.

### ADR-P0-008 — Zero-Lockfile-Churn Server-Side Identity, Tenant Context, RBAC & Bootstrap/Me Implementation (`U0-2`)
- **Date:** `2026-11-08`
- **Status:** `ACCEPTED`
- **Context:**
  Unit `U0-2` requires server-side Firebase ID token verification (`server/auth/verify-token.ts`, `server/auth/firebase-admin.ts`), optional App Check verification (`server/auth/verify-app-check.ts`), user-scoped and service-role Supabase repository adapters (`server/supabase/user-client.ts`, `server/supabase/admin-client.ts`), multi-tenant RBAC & anti-self-escalation guards (`server/auth/authorize-tenant.ts`), recursive audit redaction (`server/audit/audit-logger.ts`), and stateless Vercel Serverless Functions `POST /api/v1/identity/bootstrap` and `GET /api/v1/identity/me` (`20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` §2–§4), while preserving `package.json` (`1dde28ec...`) and `bun.lock` (`3c6967e1...`) per Section 19 of Master Execution Contract v4.0.
- **Decision:**
  1. Implement cryptographic RS256 JWT verification in `/server/auth/verify-token.ts` using standard Web Crypto (`globalThis.crypto.subtle`) against Google SecureToken JWKs (`GoogleSecureTokenJwksProvider`) and injectable `JwksProviderPort` (`StaticJwksProvider`), validating `alg === 'RS256'`, `kid`, RS256 signature, opaque `TEXT` `sub` (`1..128` chars, never cast to UUID), `iss`, `aud`, numeric future `exp`, and `iat`/`auth_time`.
  2. Implement `FoundationRepositoryPort` with both `SupabaseAdminRestRepository` (native `fetch` PostgREST adapter reading server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`) and `InMemoryFoundationRepository` (pre-seeded with the `U0-1` `arasb-diesel` tenant shell, 6 system roles, and 17 permissions) alongside `createUserScopedRestHeaders` forwarding verified Firebase ID tokens for RLS enforcement.
  3. Implement stateless Vercel Serverless Functions at `/api/v1/identity/bootstrap.ts` (`POST`) and `/api/v1/identity/me.ts` (`GET`) with strict rejection of client-supplied identity/privilege fields (`403 CLIENT_IDENTITY_SPOOFING_REJECTED`), cross-tenant access (`403 TENANT_ACCESS_DENIED`), and self-escalation (`403 SELF_ESCALATION_FORBIDDEN`).
- **Consequences:**
  - Delivers the complete `U0-2` vertical slice under `/server/**` and `/api/v1/identity/**` with zero dependency or lockfile churn and 100% compatibility with `tsc --noEmit` (`npm run lint`).

### ADR-P0-009 — Canonical U0-1 Schema Reconciliation, Private RLS Helpers & Service-Role RPC Lockdown
- **Date:** `2026-11-09`
- **Status:** `ACCEPTED — DATABASE SECURITY AND APPLICATION CI VERIFIED; EXTERNAL INTEGRATION GATES OPEN`
- **Context:**
  Live inspection of Supabase project `radmux-platform` confirmed the deployed U0-1 nine-table schema differs materially from the initial U0-2 TypeScript assumptions. In particular, `memberships.app_user_id`, `roles.name`, `role_permissions.permission_id`, `audit_logs.actor_id/resource_type/metadata_redacted`, and the exact 17-key permission catalog are canonical. The initial code referenced nonexistent fields such as `email_verified`, `avatar_url`, `memberships.user_id`, `is_default`, `hierarchy_level`, and `role_permissions.permission_key`.
- **Decision:**
  1. Treat `supabase/migrations/0001_phase0_foundation_rbac_events.sql` as the deployed source of truth. Align U0-2 row types, REST projections, writes, DTOs, audit records, and RBAC checks to it; do not expand the foundation schema simply to preserve unsupported U0-2 fields.
  2. Select the default active tenant deterministically by oldest active membership because U0-1 does not persist an `is_default` flag. Role-grant privilege containment uses held-permission subset checks; no `hierarchy_level` is assumed.
  3. Move row-dependent `SECURITY DEFINER` helpers to the non-exposed `private` schema; permit only `authenticated` to execute the helpers required by RLS. Revoke direct execution on trigger functions from `anon`, `authenticated`, and `service_role`.
  4. Keep `service_role` out of the private schema and revoke direct helper/trigger execution from it. PostgreSQL trigger invocation is validated separately under `SET ROLE service_role`.
  5. Implement actual Firebase App Check token verification (Google JWKS, RS256, issuer/audience/exp/iat and configured App ID); enforcement remains opt-in via server environment flags.
  6. Do not advance to U0B-1 until the corrected application code passes frozen-lockfile installation, typecheck, production build, REST adapter tests, identity/RBAC tests, App Check tests, and bundle scanning.
- **Consequences:**
  Live migrations `0002_u0_2_identity_security_hardening` and `0003_u0_2_service_role_rpc_lockdown` are applied; post-hardening SQL and trigger smoke tests pass; Security and Health Advisors report zero findings. The canonical `bun.lock` has been restored and verified byte-for-byte. Full GitHub CI on the corrected application source passed on code-validation commit `856343cbfceebc01bd554f75bdfeb107d34e870b`: Push Run `42534926265` and Pull Request Run `42534930240`. Both passed canonical lock hash verification, frozen install, `tsc --noEmit`, Vite production build, browser bundle/server-boundary scans, U0-1/U0-2 suites, REST adapter contract tests, Firebase custom-claim provisioning tests, App Check cryptographic tests, and API health tests. Firebase custom-claim provisioning, Supabase Third-Party Auth console setup, first tenant-owner provisioning, and correct Vercel project linkage remain open before U0B-1.


### ADR-P0-010 — Firebase Supabase Bridge Claim Bootstrap & Controlled First Tenant Owner Provisioning
- **Date:** `2026-11-09`
- **Status:** `ACCEPTED — CODE AND MOCKED CRYPTOGRAPHIC TESTS PASS; LIVE FIREBASE/SUPABASE CONSOLE INTEGRATION REQUIRED`
- **Context:**
  U0-2 identity endpoints must forward Firebase ID tokens to Supabase PostgREST with the generic `role: authenticated` claim so Supabase assigns the `authenticated` Postgres role and evaluates RLS. Firebase ID tokens do not contain this claim by default. U0-1 intentionally stores tenant roles and permission grants only in Supabase, and the live `arasb-diesel` tenant currently has no app users or memberships.
- **Decision:**
  1. Implement first-login bridge claim provisioning only in server-side `server/auth/firebase-custom-claims.ts`, using a service-account JWT assertion, Google OAuth exchange, and the official project-scoped Identity Toolkit route `POST /v1/projects/{targetProjectId}/accounts:update`. The request body contains only `localId` and `customAttributes`; the response `localId` must exactly match the cryptographically verified Firebase UID. The server adds only the generic bridge claim `{ role: 'authenticated' }` to the currently stored developer-claim object. It first uses `POST /v1/projects/{projectId}/accounts:lookup` with `firebaseauth.users.get`, parses and preserves unrelated claims, rejects malformed/oversized documents or a conflicting existing `role`, and then uses `accounts:update` only if the bridge claim is missing. No top-level `tenant_id`, business role name, or permission list is permitted in Firebase developer claims.
  2. `POST /api/v1/identity/bootstrap` validates the incoming Firebase ID token signature and standard claims first. If the generic bridge role is absent, it provisions the claim and responds `409 AUTH_CLAIMS_REFRESH_REQUIRED`. The browser must force-refresh the Firebase ID token and retry the request exactly once. The server must never manufacture/accept a client-supplied role claim.
  3. Both identity endpoints require the refreshed `role: authenticated` claim before processing identity/tenant authorization. Supabase RLS and server-side RBAC remain authoritative.
  4. Keep `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` strictly server-only. The service account needs `firebaseauth.users.get` and `firebaseauth.users.update` on Firebase project `gen-lang-client-0822250250`; Identity Toolkit API must be enabled. This read/modify/write path must be the coordinated custom-claim writer for a given UID; independent concurrent claim writers can race because the REST API flow has no compare-and-swap token. Supabase Dashboard must separately configure Authentication → Third-Party Auth for that Firebase project.
  5. Do not grant `tenant_owner` from public Bootstrap or Firebase claims. The first owner is provisioned only after a real verified Firebase UID/email and a corresponding active `app_users` row exist, by an explicitly privileged operation documented in `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`.
  6. Keep App Check enforcement disabled until the web client emits genuine Firebase App Check tokens. Do not start U0B-1 or deploy Production until live Firebase/Supabase validation, first-owner provisioning, and correct Vercel Vite project linkage pass.
- **Consequences:**
  The server code path, first-login retry protocol, custom-claim cryptographic/REST tests, tenant-claim rejection tests, SDK-neutral client bootstrap/refresh helper and its bounded-retry tests, and first-owner runbook are committed and covered by successful CI. The helper is not yet wired to a Firebase sign-in UI; no Firebase SDK dependency has been added in Phase 0. The owner runbook was exercised twice in a rollback-only live PostgreSQL transaction using synthetic data; it created one membership and one audit record idempotently, then rolled back with zero test rows remaining. Real Firebase OAuth/Identity Toolkit execution, Console setup, real token refresh against Supabase RLS, first owner assignment, and Vercel Preview deployment remain operational gates requiring owner-controlled configuration and actual Firebase identity data.

### ADR-P0-011 — Post-Merge Firebase Web SDK (`13.2.0`) & Supabase JS (`2.119.0`) Pinned Lockfile Update, RTL Auth Handshake Integration & Four-File Adapter Recovery (`13768b774bf09e6aeb498ab9ab88cb81caa102dd`)
- **Date:** `2026-11-09`
- **Status:** `HISTORICAL RECOVERY RECORD — SUPERSEDED BY ADR-P0-012; FOUR ADAPTER FILES RESTORED ON main; GITHUB CI PASS ON SUBSEQUENT HARDENING COMMITS; LIVE E2E & SUPABASE RLS STILL SKIPPED`
- **Context:**
  Following the merge of PR #1 into `main` (`d0dabb6894396be8bb706351d8adbcf81a9aa7b3` / `229d83a0b43ecc472c8a84671a5d696659ec03ea`), the project owner explicitly authorized installing exact range-free versions of `firebase` (`13.2.0`) and `@supabase/supabase-js` (`2.119.0`), updating `package.json`, `bun.lock`, and `.github/workflows/u0-2-remediation.yml`, implementing the zero-Firestore Firebase client adapter and Supabase Third-Party Auth browser adapter, extending `src/auth/identity-bootstrap.ts` with `GET /api/v1/identity/me`, and wiring the Persian RTL UI in `src/App.tsx`.
  During the subsequent export to `RADMUX-ai/Radmux-voice-backup` (`main` commit `13768b774bf09e6aeb498ab9ab88cb81caa102dd`), nine updated files (`package.json`, `bun.lock`, `.github/workflows/u0-2-remediation.yml`, `src/App.tsx`, `src/auth/identity-bootstrap.ts`, `src/auth/identity-bootstrap.test.ts`, `scripts/verify-live-firebase-supabase.ts`, `PROJECT_STATE.md`, `DECISIONS.md`) were committed to `main`, but the four newly created adapter/test files under `src/lib/**` (`src/lib/firebase/client.ts`, `src/lib/firebase/client.test.ts`, `src/lib/supabase/client.ts`, `src/lib/supabase/client.test.ts`) were omitted from the export. As a result, GitHub Actions Run `42651830579` passed lockfile/package SHA-256 verification but failed during `bun run lint` (`tsc --noEmit`) with missing module errors and two cascading implicit-`any` errors in `src/App.tsx`.
- **Decision:**
  1. Treat remote `main` commit `13768b774bf09e6aeb498ab9ab88cb81caa102dd` on `RADMUX-ai/Radmux-voice-backup` as the recovery baseline and preserve the verified `package.json` (`554032468cdaea83ab3a7d74661a9eb90deae39cbe37fce7614724f0363f9ec4`) and `bun.lock` (`509c58e1f0cad6b5dbbc5d1d25902abafd5cb60a9c5b6da9baff2d28233a47bd`) hashes unchanged.
  2. Recover the exact four missing files from the verified Workspace implementation with their original SHA-256 digests:
     - `src/lib/firebase/client.ts`: `d0892570b95d92bad6b6d736b57249a5ee4eae3be832ce4975fe3fa49e291e97`
     - `src/lib/firebase/client.test.ts`: `5ab5e9a95ed28dfdaa4a4935f11307af97bdc3a26e52b02f6792286866f09fbd`
     - `src/lib/supabase/client.ts`: `001a312766773db3f3cd194611211653cd38aedb78061231299cc5d47f4b3719`
     - `src/lib/supabase/client.test.ts`: `065c8e00922d8b5bf9a016416a92d70f7e91ded3ed53ebf835b7c84d0962220f`
  3. Enforce `ADR-0002` (zero `firebase/firestore` imports and stripped `firestoreDatabaseId`) in `src/lib/firebase/client.ts`, unit tests, and the CI bundle/source boundary check.
  4. Strictly separate **GitHub CI status** (`FAILURE` on Run `42651830579` until the recovery branch `feat/firebase-auth-ui-integration` is exported and passes CI), **Local Workspace verification** (`PASS` across `tsc --noEmit`, `vite build`, bundle/boundary scans, and all 10 unit/contract suites), and **Credential-dependent Live E2E & Supabase RLS tests** (`SKIPPED` until server secrets and a real Firebase user token are tested).
- **Consequences:**
  - Restoring the four `src/lib/**` files resolves all missing-module and cascading implicit-`any` errors in `src/App.tsx` and `scripts/verify-live-firebase-supabase.ts`, preparing the workspace for clean export to branch `feat/firebase-auth-ui-integration` and Pull Request verification against `main`.

### ADR-P0-012 — Main-Only Auth Handshake Serialization, Supabase Tenant RLS Verification & Browser Key Hardening
- **Date:** `2026-11-09`
- **Status:** `ACCEPTED — IMPLEMENTATION AND GITHUB CI VERIFIED ON main; LIVE THIRD-PARTY AUTH/RLS STILL OPEN`
- **Context:**
  Google AI Studio consumes the repository's `main` branch as its active synchronization source. The Project Owner explicitly directed that this phase continue directly on `main`, rather than waiting for a separate feature branch. The first Firebase integration export had omitted four client adapter files; those files were subsequently restored. A code review also identified duplicate identity-handshake entry points, concurrent execution of the RLS probe before token refresh/GET /me, an overly permissive RLS PASS condition, and incomplete rejection of legacy Supabase service-role JWTs.
- **Decision:**
  1. Use the Firebase Auth state listener as the single automatic identity-handshake entry point. Deduplicate in-flight work by Firebase UID and ignore late results from a replaced/signed-out UID. Explicit sign-in handlers must not launch an additional Bootstrap sequence.
  2. Run Supabase RLS probing only after the identity handshake completes, including the exact 409 → `getIdToken(true)` → one retry path when required and a successful GET `/api/v1/identity/me`.
  3. Perform an unfiltered tenant query and compare every returned tenant against the verified active memberships carrying `tenant.read`. PASS requires every expected readable tenant to be visible and no unexpected tenant to be returned. Missing context, no read permission, missing expected rows, missing configuration, unsafe keys, and capped results must not be reported as PASS.
  4. Accept only Supabase `sb_publishable_*` keys or legacy JWT keys with decoded role `anon` in browser code. Reject `sb_secret_*`, literal `service_role` keys, and legacy JWTs whose decoded role is `service_role`.
  5. Continue this integration phase with reviewed commits directly on `main` using expected-SHA ref updates, because that is the Project Owner's chosen Google AI Studio synchronization path. This does not authorize Production deployment, App Check enforcement, first-owner provisioning, or Phase 0B.
- **Consequences:**
  - Auth handshake duplication and race windows between token claim refresh and the RLS probe are closed in the browser flow.
  - RLS telemetry now checks real tenant visibility against the authenticated user's verified membership context and cannot label an empty/missing/inconclusive result as PASS.
  - GitHub Actions Runs `42685827960` (commit `34e3994d5c7de27fe42fd9215fe9deb7825da88f`) and `42686741375` (commit `b06ba1b5d8cfa225ae77f60a190033dad5f15239`) both completed successfully, including PostgreSQL 17 clean migration replay, SQL security regression tests, TypeScript, Vite build, browser security scans, all configured Unit/Contract suites, and API liveness.
  - Credential-dependent live Firebase Bootstrap/GET /me, Supabase Third-Party Auth, and real-token tenant-isolation checks remain open; successful CI is not evidence that those external integrations have passed.

