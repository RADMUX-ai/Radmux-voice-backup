# RADMUX AI — V1 Commercial Release Readiness, Staging Preparation & Go/No-Go Matrix

**Assessment Date:** 2026-11-21 (Final Security Hardening, Live Test Validity & Staging Gate Pass)
**Verified GitHub Baseline Reference:** `ba0b4be30342e48205fbd7fdfcd59914f5fab939` (local container has no `.git`/`gh` CLI; live GitHub Actions verification on this commit and subsequent workspace edits is `BLOCKED` until synced/verified on GitHub)
**Connected Supabase Project Ref:** `elsnfkftiyxutdcsswee` (`radmux-platform`, PostgreSQL `17.11`) — **`ENVIRONMENT_UNVERIFIED`** (strictly prohibited as a live Staging test target in `live-supabase-staging-rls.test.ts` and `.github/workflows/staging-live-verification.yml`)
**Deployment Guard:** `vercel.json` remains untouched (`"git": { "deploymentEnabled": false }`). Production deployment remains **PAUSED**.

---

## 1. Executive Release Verdict

| Release Scope | Decision | Evidence Category & Rationale |
| :--- | :--- | :--- |
| **Application Codebase, Asset Hygiene, Local Security/Bootstrap Contracts & Browser QA** | **GO (Ready for Authorized Staging Setup)** | Production build excludes dev widget fixture (`dist/widget-external-test.html` absent; `dist/widget/radmux-loader.js` present), TypeScript lint passes (`0` errors), local automated suite passes (`0` failures), and fresh current-build Chromium QA captures pass across Admin, Portal (Desktop & Mobile), and Dev Widget Harness with `0` console errors. |
| **Staging Verification** | **PENDING INFRASTRUCTURE & CREDENTIALS** | Requires an explicitly authorized Staging Supabase project (or confirmed Staging classification + backup of `elsnfkftiyxutdcsswee`), Staging Firebase config, Staging Vercel Preview env vars, and execution of the A–S Staging Acceptance Sequence below. |
| **Commercial Production Launch** | **NO-GO (Hard Blocked)** | Blocked until: (1) current commit passes GitHub Actions CI on `main`, (2) migration history reconciliation & dry-run prove **only** the 6 pending migrations, (3) all A–S Staging acceptance checks pass LIVE, and (4) owner approves unpausing `vercel.json`. |

---

## 2. Canonical Migration Inventory & Reconciliation Status (Priority 2)

All migration documents (`docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`, `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md`, `docs/operations/CLOUD_READINESS_REPORT.md`, `docs/qa/SECURITY_REPORT.md`) are reconciled to the exact verified inventory:

- **23 local sequential migration files** in `supabase/migrations/` (`20261108222538` through `20261120000000`) — zero edits to historical files.
- **17 previously recorded remote entries** on `elsnfkftiyxutdcsswee`:
  - **8 aligned foundation migrations** (`20261108222538`–`20261109082544`).
  - **9 historical timestamp differences** (`20261115000000`–`20261119020000` local vs MCP-generated remote `20261118225317`–`20261118225413`; SQL already applied).
- **6 genuinely pending migrations** (NOT applied, NOT marked applied):
  1. `20261119030000` — `20261119030000_privacy_deletion_worker_rpcs.sql`
  2. `20261119040000` — `20261119040000_atomic_subscription_quota_reservations.sql`
  3. `20261119050000` — `20261119050000_webhook_event_outbox_dispatcher.sql`
  4. `20261119060000` — `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`
  5. `20261119070000` — `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`
  6. `20261120000000` — `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`
- **History Reconciliation Status:** **NOT YET REPAIRED / NOT EXECUTED.**
- **Dry-Run Acceptance Condition:** After repairing ONLY the 9 local/MCP historical pairs per `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`, `supabase db push --dry-run --remote` MUST propose **EXACTLY AND ONLY** the 6 pending migrations above (`20261119030000` through `20261120000000`). If any other migration is proposed or omitted, STOP immediately.

---

## 3. Gate-by-Gate Evidence Classification Matrix

| Gate | Evidence Category | Classification | Concrete Evidence |
| :--- | :--- | :--- | :--- |
| **Vite Dev/Preview Host Allowlist Security** | Unit + Live HTTP (`3000` & `4173`) + CI Guard | **`LOCAL_VERIFIED`** | `allowedHosts: true` removed; `server/dev/vite-allowed-hosts.ts` enforces explicit exact allowlist (`localhost`, `127.0.0.1`, `::1`, exact AI Studio host, `RADMUX_DEV_ALLOWED_HOSTS`; rejects `.run.app`/wildcards); Preview returns `404` for `/__dev__/*` |
| **Production Build & Asset Surface Hygiene** | Local Build + CI Guard | **`LOCAL_VERIFIED`** | `dist/widget-external-test.html` absent; `dist/widget/radmux-loader.js` present (`20,987` bytes); `0` secrets in `dist/assets/*.js`; CI check in `.github/workflows/u0-2-remediation.yml` |
| **Dual-App UI Acceptance & Artifact Retention** | Local Chromium Visual QA + CI Artifact Job | **`LOCAL_VERIFIED`** | `scripts/verify-ui-acceptance.mjs` + `ui-acceptance-manifest.json` (9 screens × SHA-256 + commit SHA + viewport) + 90-day `actions/upload-artifact` job in `.github/workflows/u0-2-remediation.yml` |
| **Application Auth, RBAC, Isolation & Guardrails** | Local Sandbox / In-Memory API | **`LOCAL_VERIFIED`** | `server/v1/v1-release-workflows-and-security.test.ts` (10/10 pass; explicitly labeled non-RLS) |
| **First-Owner Bootstrap & Controlled Provisioning** | Local RS256 Crypto + Controlled Server Workflow | **`LOCAL_VERIFIED`** *(Live Firebase + Staging DB `BLOCKED`)* | `server/identity/first-owner-provisioning.ts` + `server/v1/first-owner-bootstrap-lifecycle.test.ts` (zero `seedMembership` simulation; concurrency lock, recovery, anti-elevation, SQL runbook parity verified) |
| **Live Staging RLS Safety Guards & Fail-Hard Gate** | Local Unit Guard | **`LOCAL_VERIFIED`** | `server/v1/live-supabase-staging-rls.test.ts` prohibits `elsnfkftiyxutdcsswee` & Production, enforces Project-Ref hostname pin, and fails hard when `RADMUX_REQUIRE_LIVE_STAGING_RLS=true` |
| **Clean PG17 Replay + SQL Suites `0002`–`0017`** | GitHub Actions PG17 CI | **`BLOCKED`** *(Pending CI run on final pushed `main` SHA)* | Prior baseline `194af077...` passed; fresh run required after syncing workspace to `main` |
| **Live Staging Supabase RLS, Customer Ownership, Storage & RPCs** | Protected Staging Workflow (`staging-live-verification.yml`) | **`BLOCKED`** | Positive + negative controls rebuilt in `live-supabase-staging-rls.test.ts`; requires an isolated approved Staging Supabase project (NEVER `elsnfkftiyxutdcsswee`) |
| **Live Firebase Auth, Gemini API, Cron Workers & Multi-Instance Realtime** | Live Staging Providers & Runtime | **`BLOCKED`** | Requires Staging secrets & Vercel Preview/Staging deployment (no paid infra provisioned without owner approval) |
| **Commercial Production Release** | Live Production | **`NOT_TESTED` / `BLOCKED`** | Hard blocked until CI green on final SHA, dedicated Staging passes Steps A–S, and owner approves Production window |

---

## 4. Priority 6 — Staging Environment Blueprint (No Production Changes)

> **Infrastructure Approval Gate:** Because `elsnfkftiyxutdcsswee` (`radmux-platform`) is currently **`ENVIRONMENT_UNVERIFIED`**, do NOT assume it is Staging and do NOT provision paid infrastructure without explicit owner approval. Before provisioning, the owner must choose either: (Option 1) Provision a dedicated **Staging Supabase project** (separate project ref) + dedicated **Staging Firebase project** (or isolated Staging authorized domains) + linked **Vercel Preview/Staging** project, OR (Option 2) Explicitly classify `elsnfkftiyxutdcsswee` as Staging after capturing a verified backup/snapshot.

| Component | Required Staging Configuration (Env Vars / Settings) | Production Safety Rule |
| :--- | :--- | :--- |
| **Staging Supabase Target** | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server-only), `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_*` only); all 23 migrations applied; `41` `public` tables (RLS + FORCE RLS) + `4` `private` tables; Third-Party Auth linked to Staging Firebase project ID | Never share Production DB credentials or run `live-supabase-staging-rls.test.ts` against Production |
| **Staging Firebase Auth** | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (server-only; service account limited to `firebaseauth.users.get` + `firebaseauth.users.update`); Email/Password & Google providers enabled; Staging Vercel domain in Authorized Domains; `FIREBASE_APP_CHECK_ENFORCED=false` initially | Never expose private key in `VITE_*`; keep `RADMUX_ENABLE_V1_SANDBOX=false` in Staging |
| **Staging Vercel Project** | Dedicated Vite/Serverless Preview/Staging project (not `radmux-office`); `NODE_ENV=production` on server, `RADMUX_ENABLE_V1_SANDBOX=false`; `vercel.json` remains unchanged (`deploymentEnabled: false` for Production Git auto-deploy) | Do not edit `vercel.json` or enable Production auto-deploy |
| **Server-Side Gemini AI** | `GEMINI_API_KEY` (server-only), optional model overrides (`GEMINI_TEXT_MODEL`, `GEMINI_LIVE_MODEL`) | Never expose `GEMINI_API_KEY` to browser (`VITE_*`) |
| **Worker & Cron Secrets** | `RADMUX_WORKER_SECRET` (32+ random bytes) or `CRON_SECRET` verified in constant time on `/api/v1/internal/workers/privacy-deletions` and `/api/v1/internal/workers/webhooks` | Do not activate workers against unverified DB or before Migration #18–#23 are applied |
| **Webhook Encryption** | `RADMUX_WEBHOOK_ENCRYPTION_KEY` (32-byte hex/base64 AES-256-GCM key for encrypting `webhook_endpoints.signing_secret_encrypted`) | Dedicated Staging key, separate from Production |
| **Private Storage Buckets** | Private buckets `knowledge-documents` & `portal-attachments` (`public = false`) with path-scoped RLS (`<tenantId>/...`) | Block anonymous direct object URLs; serve short-lived signed URLs only |
| **Cron Scheduler (Staging)** | External scheduler (GitHub Actions cron / Upstash QStash / Vercel Staging Cron) calling `POST /api/v1/internal/workers/webhooks` (every 1 min) and `POST /api/v1/internal/workers/privacy-deletions` (every 5 min) with `Authorization: Bearer $RADMUX_WORKER_SECRET` | Lease-locked via `private.*` tables; safe under concurrent triggers |
| **Cross-Instance Realtime** | `RADMUX_REALTIME_TRANSPORT=supabase_broadcast` + two independent Staging worker/browser instances subscribing to the same tenant channel | Verify `publishReady` and `subscribeReady` across 2 separate instances before promoting beyond `PARTIAL` |

### Staging Pre-Production Asset Hygiene Note
- `public/widget-external-test.html` has been **removed** from the production asset surface and moved to dev-only `tests/fixtures/widget-external-host.html`.
- Three historical Phase 0 archive files remain in `public/` (`RADMUX_PHASE0_FINAL_AUDIT.zip`, `RADMUX_PHASE0_GOVERNANCE_UPDATED_SNAPSHOT.zip`, `RADMUX_U0_1_REMEDIATION_HANDOFF.zip`) along with `public/assets/aistudio/` docs from earlier commits. They were left untouched per scope discipline, and should be relocated out of `public/` in a separately authorized cleanup commit before opening public production traffic.
- Widget key `wdg_arasb_live_v1` exists in `InMemoryV1DomainRepository` sandbox seeds locally; live `public.widget_installations` in `elsnfkftiyxutdcsswee` is `ENVIRONMENT_UNVERIFIED` and must be checked by the owner before any rotation (do **not** revoke/rotate an active customer key blindly).

---

## 5. Priority 7 — Executable Staging Release Acceptance Sequence (A–S)

A workflow is classified **`LIVE`** ONLY after executing and passing against authorized Staging services (never inferred from local sandbox tests or local screenshots):

| Step | Staging Acceptance Test | Execution Method / Endpoint / Command | Pass Criterion |
| :--- | :--- | :--- | :--- |
| **A** | **Owner Login & Tenant Bootstrap** | Sign in via real Firebase on Staging `/admin/login` -> `POST /api/v1/identity/bootstrap` (expect `409 AUTH_CLAIMS_REFRESH_REQUIRED` -> `getIdToken(true)` -> `200`) -> run controlled SQL `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` -> `GET /api/v1/identity/me` | Single `app_users` row, `tenant_owner` active membership, audit log written, reload & logout/re-login recover session |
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
| **R** | **Two-Tenant Security Isolation (LIVE RLS — Positive & Negative Controls)** | Trigger `.github/workflows/staging-live-verification.yml` (`RADMUX_REQUIRE_LIVE_STAGING_RLS=true`, `RADMUX_STAGING_PROTECTED_ENV=true`, approved `STAGING_APPROVED_PROJECT_REF` != `elsnfkftiyxutdcsswee`) | Positive tenant/customer/storage/RPC controls pass first; all cross-tenant, cross-customer, internal-note, private Storage, privileged RPC & mandatory cleanup assertions pass (0 skipped) |
| **S** | **Customer Data Export & Deletion** | Call `GET /api/v1/portal/account/export` and `POST /api/v1/portal/account/deletion-request` as Staging Customer B | Valid JSON export downloaded; deletion job completes cleanly without affecting Customer A |
