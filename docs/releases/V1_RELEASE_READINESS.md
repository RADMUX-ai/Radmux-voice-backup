# RADMUX AI — V1 Commercial Release Readiness & Existing-Infrastructure Go/No-Go Matrix

> **Authoritative current status (2026-11-30):** [`docs/operations/RELEASE_SNAPSHOT_2026-11-30.md`](../operations/RELEASE_SNAPSHOT_2026-11-30.md). Main `282a929e9b40e49dc4ea69e5b595fa9c63343656` passed full GitHub Actions Run #774 and is deployed to Vercel Production as `dpl_HatkYvmxhum8synYrkr6GpJKHGKT` (READY). Supabase Production has 31/31 migrations applied. Commercial release remains **NO-GO**: all four Arasb knowledge documents are Draft, all 482 chunks lack Gemini Embedding 2 vectors, no Storage objects exist, and nine urgent tickets/nine human handoffs remain unassigned. Gemini Live has partial Production evidence but not full acceptance; Gemini Text round-trip, App Check activation, tenant-domain verification, Widget installation, and channel integrations remain incomplete. The repo remains Public by owner decision; full Git-history/archive secret-scan CI passed.

**Assessment Date:** 2026-11-30  
**GitHub Source of Truth:** `main` in `RADMUX-ai/Radmux-voice-backup`; verify the exact HEAD SHA and CI before each release action.  
**Existing Supabase Production:** `elsnfkftiyxutdcsswee` (`radmux-platform`, PostgreSQL 17.11).  
**Existing Vercel Production:** project `radmux-voice-backup` (`prj_m6NinzdXVVQ2Kj11B6bC0mVWPGLs`), alias `https://radmux-voice-backup.vercel.app`.  
**Historical records:** Earlier sections and the 2026-11-28 snapshot remain preserved for audit traceability; they are not current status.

**Assessment Date:** 2026-11-28 (Current release gate; see authoritative snapshot below)
**GitHub Source of Truth:** `main` in `RADMUX-ai/Radmux-voice-backup`; current HEAD must be re-read before each release action. CI success must be verified against the final HEAD SHA.
**Existing Supabase Target:** `elsnfkftiyxutdcsswee` (`radmux-platform`, PostgreSQL `17.11`, `ACTIVE_HEALTHY`). The project owner has confirmed this is Production. Do not create a replacement project or run Staging fixtures against it.
**Existing Vercel Target:** `radmux-voice-backup` is the existing project connected to this repository. Its current deployment inventory could not be reverified in this session because Vercel access returned 403. Do not create another Vercel project or assume the current deployment is ready.


## 0. Historical Live Snapshot — 2026-11-25 (superseded by 2026-11-28)

This section is retained as a historical record. The authoritative current Cloud, migration, credential and deployment state is in `docs/operations/RELEASE_SNAPSHOT_2026-11-28.md`.

### Release decision

**Application deployment: READY. Commercial Production launch: NO-GO.** The current main build is deployed and smoke-tested on Vercel Production; schema migrations are applied. Knowledge publication/reindex, real provider acceptance, domain verification, and live end-to-end workflows remain incomplete.

### Live cloud inventory

| Layer | Verified state |
|---|---|
| GitHub | `main` advanced to `36872e7afa3e9226137dd0929882181ca8903bd7` at the reconciliation point |
| Current-main CI | Not verified for the latest code change; an empty combined-status response is not a passing CI result |
| Supabase | Production `elsnfkftiyxutdcsswee`, PostgreSQL 17.11, `ACTIVE_HEALTHY` |
| Supabase organization | Free plan; full backup and successful restore not yet proven |
| Public schema | 41 tables; RLS and FORCE RLS enabled on all 41 |
| Private operational schema | 3 tables; RLS disabled on all 3; final private-table hardening migration pending |
| Migration history | 26 local, 20 remote, 12 timestamp mappings to reconcile, exactly 6 pending |
| Storage | Two private buckets; 0 objects observed |
| Extensions | `vector` 0.8.2 installed; `pg_cron` not installed |
| Vercel Production | READY on current main SHA `fdf9be8750409ee1a5b73d98da8659d2f2b07e18` (deployment `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA`) |
| Vercel current `main` | Not deployed; automatic Git deployment remains disabled |
| Vercel SSO | Enabled |
| Production data | 1 tenant; 0 app users, memberships, customers, conversations, messages, tickets, AI runs, voice sessions or widget installations |

### Migration gates

The first three migrations previously counted as pending are now present in Production under Supabase-generated versions:
- `20261119030000` → `20261125085333`
- `20261119040000` → `20261125085352`
- `20261119050000` → `20261125085415`

They must not be replayed. Twelve remote timestamp records (nine earlier + three new) require CLI history reconciliation. The exact six pending migrations, including `20261125090000_pilot_registration_atomicity_and_rate_limits.sql`, and the required dry-run contract are documented in:
- `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`
- `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md`

No history repair or pending migration push was performed in this session. A verified `pg_dump` plus isolated PostgreSQL 17 restore is mandatory before any Production history or schema mutation.

### Provider and Worker gates

Vercel Production has sensitive records named `GEMINI_API_KEY`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`; the API only exposed encrypted metadata, not their values. Their contents and runtime validity are therefore unverified. These variables are Production-targeted only; Preview does not have the same set.

`RADMUX_WORKER_SECRET`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`, and `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` are now configured as sensitive, Production-only Vercel environment variables; presence and target scope were verified without decrypting values. `CRON_SECRET` is not configured because `RADMUX_WORKER_SECRET` is the selected credential. `pg_cron` is not installed; no external scheduler has been configured or observed. Workers remain `BLOCKED`.

### Knowledge and ARASB commercial data

Four ARASB Knowledge documents and 482 deterministic-hybrid-64d chunks exist in PostgreSQL. All four documents remain `draft`, have no Storage path and are not available to published-only customer retrieval. Do not publish them without source review, sales/owner approval and effective validity dates. Dynamic price, stock, delivery and campaign terms must remain guarded.

### Production static-asset hardening

The Production source commit contains internal AI Studio corpus and commercial-facts files under `public/assets/aistudio`; Vite's former default public-directory build behavior copied the public folder into build output. A corrective change has now been committed to `main`: production builds disable automatic public-directory copying and emit only an allowlisted set of public assets, excluding `assets/aistudio/**` and ZIP archives while retaining `widget/radmux-loader.js`. A unit test and CI artifact assertions were added. Current `main` public-asset allowlist checks passed in GitHub Actions Run #449 on SHA `7f93d46dabe8d80e565d873dcb17e8efa8844b3d`. The current Production deployment remains unchanged; its emitted artifact still needs inspection after a controlled deployment.

### Changes made during this reconciliation

- Production public asset allowlisting: commit `9f845bb090f7cd15bf9580b43899e2bad5d4cc86`.
- Build/CI assertions for excluded internal assets: commit `30246f638b4be86e6c651f6be45f67f234d54e30`.
- Production migration-history runbook and matrix corrected: commits `36872e7afa3e9226137dd0929882181ca8903bd7` and `2f87d81c458b428dc8a9926da3d5c204b23549b0`.

Historical note: no Production deployment was performed during the earlier audit represented by this section. Subsequent work applied the two remaining schema migrations and deployed current main to the existing Vercel Production project. No customer-data migration, worker activation, scheduler configuration, or Knowledge Base publication has been performed.

### Mandatory next sequence

1. Secure full backup + successful isolated restore.
2. Reconcile the 12 history timestamps via Supabase CLI.
3. Require dry-run to propose **exactly six** pending migrations (`20261119060000`–`20261125090000`).
4. Obtain explicit release approval, apply and verify the six migrations.
5. Provision the first Owner transactionally and test Firebase → Supabase identity/RLS.
6. Verify Gemini/Firebase secret values in runtime without disclosure; complete real text/Live/TTS/transcription tests.
7. Configure a scheduler for the provisioned Worker secrets, and verify authenticated worker execution and delivery.
8. Review and store source files in private Storage; approve/publish only safe knowledge.
9. Pass current-main CI (including fail-closed UI acceptance), controlled verification, and final Production Go/No-Go before deliberate Vercel Production deployment. (No separate hosted Supabase Staging project is created; Google AI Studio Preview remains unconfigured/fail-closed per `docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md`.)


## Current Verified Snapshot — 2026-11-23

This snapshot supersedes the earlier migration/CI counts in this document.

- Tested code SHA: `d52a3994483c257d81aee993a5107e56da2a4d47`.
- [GitHub Actions Run #392](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/45178797468): SUCCESS — main verification 41/41; UI artifact job 11/11.
- Local PostgreSQL 17 replay: 25 migrations; SQL regression suites `0002`–`0018`; `supabase db lint --fail-on error` clean.
- Local UI evidence: 9 desktop/mobile acceptance screens and SHA-256 manifest. It is not a live production deployment.
- Remote Supabase: 17 migration-history rows, 8 pending migrations #18–#25; environment remains `ENVIRONMENT_UNVERIFIED`. No remote migration was applied.
- Vercel remains intentionally paused; Firebase Console work is delegated to Google AI Studio; required Firebase Admin, Gemini and Worker secrets remain incomplete.
- Release decision: local code/CI PASS; live Staging BLOCKED; Commercial Production NO-GO.

---

## 1. Executive Release Verdict

| Release Scope | Decision | Evidence Category & Rationale |
| :--- | :--- | :--- |
| **Application Codebase, Asset Hygiene, Local Security/Bootstrap Contracts & Browser QA** | **GO (Ready for Authorized Staging Setup)** | Production build excludes dev widget fixture (`dist/widget-external-test.html` absent; `dist/widget/radmux-loader.js` present), TypeScript lint passes (`0` errors), local automated suite passes (`0` failures), and fresh current-build Chromium QA captures pass across Admin, Portal (Desktop & Mobile), and Dev Widget Harness with `0` console errors. |
| **Staging Verification** | **PENDING INFRASTRUCTURE & CREDENTIALS** | Use the connected Firebase project `gen-lang-client-0822250250` and existing Vercel project. Supabase `elsnfkftiyxutdcsswee` is active but remains `ENVIRONMENT_UNVERIFIED`; do not treat it as Staging or Production without owner confirmation. The live RLS fixture suite intentionally refuses this ref. If no isolated Staging Supabase project is available, provisioning one requires explicit owner approval; no paid resource is created automatically. |
| **Application Deployment** | **READY** | Current main SHA is deployed to the existing Vercel Production project and HTTP smoke tests passed. |
| **Commercial Production Launch** | **NO-GO (Hard Blocked)** | Remaining gates: Knowledge Base facts individually approved and published through the authenticated owner workflow; Storage upload/download; Gemini Embedding 2 reindex; live Gemini Text/Live round-trips; verified Arasb tenant domain; customer, Widget, Voice, Webhook, worker and privacy end-to-end tests. The prior backup/restore gate was explicitly waived by the owner; no backup or restore proof exists. |

---

## 2. Historical Nov-23 Migration Inventory (Superseded by Section 0: 26 local / 20 remote / 12 mappings / 6 pending)

> **Superseding Notice:** The 25-local / 17-remote / 8-pending inventory below reflects the historical November 23 audit. For the authoritative live Production inventory (**26 local / 20 remote / 12 timestamp mappings / 6 pending**), always follow **Section 0** above and `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`.

- **25 local sequential migration files** in `supabase/migrations/` (`20261108222538` through `20261123010000`) — zero edits to historical files.
- **17 previously recorded remote entries** on `elsnfkftiyxutdcsswee`:
  - **8 aligned foundation migrations** (`20261108222538`–`20261109082544`).
  - **9 historical timestamp differences** (`20261115000000`–`20261119020000` local vs MCP-generated remote `20261118225317`–`20261118225413`; SQL already applied).
- **8 genuinely pending migrations** (NOT applied, NOT marked applied):
  1. `20261119030000` — `20261119030000_privacy_deletion_worker_rpcs.sql`
  2. `20261119040000` — `20261119040000_atomic_subscription_quota_reservations.sql`
  3. `20261119050000` — `20261119050000_webhook_event_outbox_dispatcher.sql`
  4. `20261119060000` — `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`
  5. `20261119070000` — `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`
  6. `20261120000000` — `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`
  7. `20261123000000` — `20261123000000_first_owner_operator_api.sql`
  8. `20261123010000` — `20261123010000_private_operational_tables_rls_hardening.sql`
- **History Reconciliation Status:** **NOT YET REPAIRED / NOT EXECUTED.**
- **Dry-Run Acceptance Condition:** After repairing ONLY the 9 local/MCP historical pairs per `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`, `supabase db push --dry-run --remote` MUST propose **EXACTLY AND ONLY** the 8 pending migrations above (`20261119030000` through `20261123010000`). If any other migration is proposed or omitted, STOP immediately.

---

## 3. Gate-by-Gate Evidence Classification Matrix

| Gate | Evidence Category | Classification | Concrete Evidence |
| :--- | :--- | :--- | :--- |
| **Vite Dev/Preview Host Allowlist Security** | Unit + Live HTTP (`3000` & `4173`) + CI Guard | **`LOCAL_VERIFIED`** | `allowedHosts: true` removed; `server/dev/vite-allowed-hosts.ts` enforces explicit exact allowlist (`localhost`, `127.0.0.1`, `::1`, exact AI Studio host, `RADMUX_DEV_ALLOWED_HOSTS`; rejects `.run.app`/wildcards); Preview returns `404` for `/__dev__/*` |
| **Production Build & Asset Surface Hygiene** | Local Build + CI Guard | **`LOCAL_VERIFIED`** | `dist/widget-external-test.html` absent; `dist/widget/radmux-loader.js` present (`20,987` bytes); `0` secrets in `dist/assets/*.js`; CI check in `.github/workflows/u0-2-remediation.yml` |
| **Dual-App UI Acceptance & Artifact Retention** | Local Chromium Visual QA + CI Artifact Job | **`LOCAL_VERIFIED`** | `scripts/verify-ui-acceptance.mjs` + `ui-acceptance-manifest.json` (9 screens × SHA-256 + commit SHA + viewport) + 90-day `actions/upload-artifact` job in `.github/workflows/u0-2-remediation.yml` |
| **Application Auth, RBAC, Isolation & Guardrails** | Local Sandbox / In-Memory API | **`LOCAL_VERIFIED`** | `server/v1/v1-release-workflows-and-security.test.ts` (10/10 pass; explicitly labeled non-RLS) |
| **First-Owner Bootstrap & Controlled Provisioning** | Protected Firebase-authenticated operator API + transaction-bound service-role RPC | **`PARTIAL`** *(implementation and CI contract verified in Run #392; live Firebase/Cloud execution blocked)* | `server/identity/first-owner-provisioning.ts`, `server/supabase/admin-client.ts`, `server/v1/api-router.ts`, `supabase/migrations/20261123000000_first_owner_operator_api.sql`; live use remains blocked until Migration #24 and the private operator secret are configured |
| **Live Staging RLS Safety Guards & Fail-Hard Gate** | Local Unit Guard | **`LOCAL_VERIFIED`** | `server/v1/live-supabase-staging-rls.test.ts` prohibits `elsnfkftiyxutdcsswee` & Production, enforces Project-Ref hostname pin, and fails hard when `RADMUX_REQUIRE_LIVE_STAGING_RLS=true` |
| **Clean PG17 Replay + SQL Suites `0002`–`0018`** | GitHub Actions PG17 CI | **`LOCAL_VERIFIED`** | GitHub Actions Run #392 passed on tested SHA `d52a3994...`: 41/41 verify steps, 25-migration clean PostgreSQL 17 replay, SQL suites `0002`–`0018`, `supabase db lint`, TypeScript and Production Build |
| **Live Staging Supabase RLS, Customer Ownership, Storage & RPCs** | Protected Staging Workflow (`staging-live-verification.yml`) | **`BLOCKED`** | Positive + negative controls rebuilt in `live-supabase-staging-rls.test.ts`; requires an isolated approved Staging Supabase project (NEVER `elsnfkftiyxutdcsswee`) |
| **Live Firebase Auth, Gemini API, Cron Workers & Multi-Instance Realtime** | Live Staging Providers & Runtime | **`BLOCKED`** | Requires Staging secrets & Vercel Preview/Staging deployment (no paid infra provisioned without owner approval) |
| **Commercial Production Release** | Live Production | **`NOT_TESTED` / `BLOCKED`** | Hard blocked until CI green on final SHA, dedicated Staging passes Steps A–S, and owner approves Production window |

---

## 4. Existing Connected Infrastructure — Required Production Configuration

> **Existing-services-only rule:** Continue using Supabase `elsnfkftiyxutdcsswee`, Firebase `gen-lang-client-0822250250`, and the existing Vercel project `radmux-voice-backup`. Do not create replacement projects. Supabase is healthy but its environment role is still unverified; before a live migration push or customer-facing deployment, the owner must confirm it is the intended launch database and approve a fresh backup/rollback point. Until then, preparation and CI continue without mutating remote schema or customer data.

| Component | Existing Project Configuration | Production Safety Rule |
| :--- | :--- | :--- |
| **Existing Supabase** | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server-only), and optional browser-safe public URL/publishable key (`VITE_SUPABASE_*` / `NEXT_PUBLIC_SUPABASE_*`). Local repository has **26 migrations** (**20** remote, **12** history mappings, **6** genuinely pending per Section 0). See `docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md`. | Never expose Service Role/Secret keys in the browser; never copy Production credentials into AI Studio Preview; do not run destructive fixtures against Production |
| **Existing Firebase Auth** | Use project `gen-lang-client-0822250250`. Configure Vercel server-only `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`; verify Email/Password and Google providers as required, and authorize the existing Vercel domain. | Never expose service-account private key in `VITE_*`; do not create another Firebase project; zero Firestore (ADR-0002) |
| **Existing Vercel Project** | `radmux-voice-backup` / `radmux-voice-backup.vercel.app`; keep `RADMUX_ENABLE_V1_SANDBOX=false` and `VITE_ENABLE_SANDBOX_HEADER=false`. `vercel.json` remains paused until release approval. | Do not create a second Vercel project or enable auto-deploy before release gates pass |
| **Gemini Models** | `GEMINI_API_KEY` (server-only); default text model `gemini-3.8-flash`; default Live voice model `gemini-3.1-flash-live-preview`; embedding model `gemini-embedding-001`. Key presence yields `CONFIGURED_UNVERIFIED`, never `LIVE_VERIFIED` without real live round-trip. | Never expose `GEMINI_API_KEY` to browser (`VITE_*`) |
| **Worker & Cron** | `RADMUX_WORKER_SECRET` (32+ random bytes) or `CRON_SECRET` for `/api/v1/internal/workers/privacy-deletions` and `/api/v1/internal/workers/webhooks`; the connected project currently has no `pg_cron`/`cron.job`, so scheduler activation is still blocked pending selection of an already-available scheduler capability. | Do not activate workers before migrations #18–#25, a tested scheduler and an authorized release window |
| **Webhook Encryption** | `RADMUX_WEBHOOK_ENCRYPTION_KEY` (32-byte hex/base64 AES-256-GCM key) is required before webhook endpoint secrets are stored or workers activated. | Keep the key server-only; do not use placeholders |
| **Private Storage Buckets** | Private buckets `knowledge-documents` & `portal-attachments` (`public = false`) with path-scoped RLS (`<tenantId>/...`) | Block anonymous direct object URLs; serve short-lived signed URLs only |
| **Scheduler** | Schedule `/api/v1/internal/workers/webhooks` (every 1 min) and `/api/v1/internal/workers/privacy-deletions` (every 5 min) only after confirming the existing Vercel plan supports the required cadence or an already-connected scheduler is available. | No new paid scheduler/project without owner approval |
| **Cross-Instance Realtime** | `RADMUX_REALTIME_TRANSPORT=supabase_broadcast` + two independent Staging worker/browser instances subscribing to the same tenant channel | Verify `publishReady` and `subscribeReady` across 2 separate instances before promoting beyond `PARTIAL` |

### Staging Pre-Production Asset Hygiene Note
- `public/widget-external-test.html` has been **removed** from the production asset surface and moved to dev-only `tests/fixtures/widget-external-host.html`.
- Three historical Phase 0 archive files remain in `public/` (`RADMUX_PHASE0_FINAL_AUDIT.zip`, `RADMUX_PHASE0_GOVERNANCE_UPDATED_SNAPSHOT.zip`, `RADMUX_U0_1_REMEDIATION_HANDOFF.zip`) along with `public/assets/aistudio/` docs from earlier commits. They were left untouched per scope discipline, and should be relocated out of `public/` in a separately authorized cleanup commit before opening public production traffic.
- Widget key `wdg_arasb_live_v1` exists in `InMemoryV1DomainRepository` sandbox seeds locally; live `public.widget_installations` in `elsnfkftiyxutdcsswee` is `ENVIRONMENT_UNVERIFIED` and must be checked by the owner before any rotation (do **not** revoke/rotate an active customer key blindly).

---

## 5. Priority 7 — Executable Staging Release Acceptance Sequence (A–S)

A workflow is classified **`LIVE`** ONLY after executing and passing against the existing connected services with real credentials and approved test identities. Keep local CI evidence separate from live API/browser evidence. Do not run destructive multi-tenant fixtures against Production; prove database policies in clean PostgreSQL 17 CI and use read-only live privilege/schema checks until a safe test target is approved.

| Step | Staging Acceptance Test | Execution Method / Endpoint / Command | Pass Criterion |
| :--- | :--- | :--- | :--- |
| **A** | **Owner Login & Tenant Bootstrap** | Sign in via real Firebase on Staging `/admin/login` -> `POST /api/v1/identity/bootstrap` (expect `409 AUTH_CLAIMS_REFRESH_REQUIRED` -> `getIdToken(true)` -> `200`) -> call protected operator API `POST /api/v1/internal/identity/provision-first-owner` (Migration #24 + `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` required; SQL runbook is emergency fallback) -> `GET /api/v1/identity/me` | Single `app_users` row, `tenant_owner` active membership, audit log written, reload & logout/re-login recover session |
| **B** | **Customer Registration / Verified Invitation** | Register new customer on Staging `/portal/:slug/login` (Firebase Email/Google + consent flags) or redeem claim invitation | `customer_portal_accounts` row created scoped to tenant & customer |
| **C** | **CRM Creation & Persistence** | Create customer manually & via CSV Import on `/admin/customers`, hard-reload page | Persisted in Staging PostgreSQL `public.customers` and discoverable via Global Search |
| **D** | **Customer Conversation Creation** | Start conversation in Staging `/portal/:slug/chat` | Persisted in `public.conversations` & `public.messages` |
| **E** | **AI Response with Approved Tenant Knowledge** | Ask question covered by a `published` KB doc AND test a `draft` KB doc | Live Gemini response cites published doc; zero draft content leaked; `SRC-SHA-061` price guardrail enforced |
| **F** | **Same Conversation in Admin Inbox** | Open Staging `/admin/inbox` as owner/agent | Identical conversation & message history visible immediately |
| **G** | **Operator Reply Visible to Correct Customer** | Send public reply from Admin Inbox | Customer A sees reply in Portal; Customer B never sees it |
| **H** | **Internal Notes Remain Private** | Post `isInternalNote: true` message & `internal_comment` ticket note | Visible in Admin Inbox; **zero** occurrence in Customer Portal API payload or DOM |
| **I** | **Ticket Creation & Lifecycle** | Create ticket in Portal -> triage/assign/reply/resolve in Admin -> customer reopens | All status transitions & timeline events persisted in `public.tickets` & `public.ticket_events` |
| **J** | **External Website Widget Installation** | Embed `<script src="https://<staging>/widget/radmux-loader.js" data-radmux-key="<staging-key>">` on an allowlisted external staging origin AND a disallowed origin | Allowlisted origin creates session (`201`), chats & submits ticket; disallowed origin gets `403` |
| **K** | **Private Document Upload & RAG Retrieval** | Upload real PDF/DOCX/MD via `/api/v1/knowledge/ingest` | Stored in private `knowledge-documents` bucket (anon URL denied), chunked, retrieved on publish |
| **L** | **Real Browser Voice Round-Trip** | Open Staging `/portal/:slug/voice` in real browser with microphone | Real audio capture -> Gemini Live/transcription -> grounded spoken reply -> transcript & messages saved atomically |
| **M** | **Quota Reservation & Accounting** | Run voice turns & AI runs and inspect `private.quota_reservations`, `public.usage_records`, and `radmux_get_tenant_usage` | Atomic reservation, settlement, and idempotent retry without double-charging |
| **N** | **Privacy Deletion Lifecycle** | Submit customer deletion request -> trigger `POST /api/v1/internal/workers/privacy-deletions` | Paginated storage cleanup verified empty -> 14-table PII redaction -> `firebase_uid` scrubbed -> voice start blocked (`409 CUSTOMER_DELETION_PENDING`) |
| **O** | **Webhook Outbox Processing** | Register Staging webhook endpoint -> trigger domain event -> run `POST /api/v1/internal/workers/webhooks` | Encrypted secret decrypted, valid HMAC-SHA256 signature received, internal notes suppressed |
| **P** | **Worker Lease & Retry Behavior** | Simulate 5xx webhook target & concurrent worker invocations | Exponential backoff scheduled; lease prevents duplicate concurrent delivery |
| **Q** | **Multi-Instance Realtime Delivery** | Open two distinct Staging server/browser instances on same tenant | Event published on Instance A arrives live on Instance B without leaking to Tenant B or exposing internal notes |
| **R** | **Two-Tenant Security Isolation (CI PostgreSQL 17 + Read-Only Remote Review)** | Run cross-tenant/cross-customer SQL policies in the clean PostgreSQL 17 CI database; check live project RLS flags, role grants, RPC ACLs and private bucket configuration using read-only queries. Do not bypass the live-test project guard. | Positive tenant/customer/storage/RPC controls pass first; all cross-tenant, cross-customer, internal-note, private Storage, privileged RPC & mandatory cleanup assertions pass (0 skipped) |
| **S** | **Customer Data Export & Deletion** | Call `GET /api/v1/portal/account/export` and `POST /api/v1/portal/account/deletion-request` as Staging Customer B | Valid JSON export downloaded; deletion job completes cleanly without affecting Customer A |


## Current production deployment addendum — 2026-11-28

The application deployment and commercial launch are separate gates. The current main commit is live on Vercel Production (deployment `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA`, READY). Root, liveness, and environment-diagnostics smoke tests passed; the Supabase database probe is LIVE_VERIFIED and Storage bucket metadata is reachable. Firebase/Gemini remain CONFIGURED_UNVERIFIED, Storage upload/download NOT_TESTED, and voice/provider round-trips NOT_TESTED. Four Knowledge Base documents remain Draft with no Storage objects or semantic vectors. The Arasb tenant has no verified primary domain. The app is deployed; commercial launch is not approved by engineering evidence yet.
