# RADMUX AI — Engineering Acceptance Matrix (Workflows A–L, Security Hardening & Staging Gates)

> Current release status and live Production evidence: [`docs/operations/RELEASE_SNAPSHOT_2026-11-28.md`](../operations/RELEASE_SNAPSHOT_2026-11-28.md). The two schema migrations are now applied and catalog-verified in Production; this does not prove live Gemini provider calls, Storage, or live Voice acceptance.

**Last Verified:** 2026-11-28 (Local CI Runs #720, #722, #726; Production schema migrations applied and catalog-verified)  
**Classification Discipline:** Every result is strictly classified as `LOCAL_VERIFIED`, `STAGING_VERIFIED`, `PRODUCTION_VERIFIED`, `BLOCKED`, or `NOT_TESTED`. Local passes NEVER prove live Supabase RLS, live Firebase Auth, or live Staging/Production execution.  
**Browser QA & Retention:** Reproducible runner `scripts/verify-ui-acceptance.mjs` captures 9 screens + SHA-256 `ui-acceptance-manifest.json` (retained 90 days via GitHub Actions `actions/upload-artifact` in `.github/workflows/u0-2-remediation.yml`).  
**Executable Staging Sequence:** Steps **A–S** in `docs/releases/V1_RELEASE_READINESS.md` + protected workflow `.github/workflows/staging-live-verification.yml`.

| Workflow | Description | Target Components & Endpoints | Automated & Browser Evidence | Local Classification | Live Staging / Production Classification |
|---|---|---|---|---|---|
| **Vite Host Security** | **Strict Vite Dev/Preview Host Allowlist & Preview Fixture Block** — Removes `allowedHosts: true`; enforces exact validated allowlist (`localhost`, `127.0.0.1`, `::1`, exact AI Studio host, `RADMUX_DEV_ALLOWED_HOSTS`); rejects wildcards & `.run.app` attackers (`403`); Preview returns `404` on `/__dev__/*`. | `vite.config.ts`, `server/dev/vite-allowed-hosts.ts` | `server/dev/vite-allowed-hosts.test.ts` + live HTTP checks on ports `3000` & `4173` + CI guard | **`LOCAL_VERIFIED`** | **`NOT_TESTED`** *(Vercel serves static `dist/` in prod)* |
| **Workflow A** | **Admin Auth, Tenant Resolution, Onboarding Wizard & RBAC** — Reject unauthenticated callers (`401`), restrict Product Health Center (`403 PRODUCT_HEALTH_FORBIDDEN` for lower roles), block cross-tenant access (`403`), and save 4-step Onboarding Wizard. | `server/v1/api-router.ts`, `BusinessOnboardingWizard.tsx`, `ProductHealthCenterSection.tsx` | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts`, `qa_p5_admin_overview.png`, `qa_p5_admin_health.png` | **`LOCAL_VERIFIED`** | **`BLOCKED`** |
| **Workflow B** | **CRM Customer Management, Bulk CSV Import & Live Global Search** — Import CSV customers via modal and immediately locate imported customers via live topbar Global Search. | `CustomersCrmSection.tsx`, `src/App.tsx`, `/api/v1/customers` | `scripts/verify-ui-acceptance.mjs` -> `qa_p5_admin_crm_search.png` (`مهدی شریفی` imported & searched) | **`LOCAL_VERIFIED`** | **`BLOCKED`** |
| **Workflow C** | **Knowledge Ingestion, Draft Isolation & Grounded RAG Guardrails** — Ingest `MD`/`CSV`/`PDF`/`DOCX`, enforce SHA-256 deduplication, block unpublished `draft` docs, and enforce prompt-injection + `SRC-SHA-061` price guardrail. | `POST /api/v1/knowledge/ingest`, `server/v1/rag-pipeline.ts` | `v1-foundation.test.ts`, `v1-release-workflows-and-security.test.ts` | **`LOCAL_VERIFIED`** | **`BLOCKED`** |
| **Workflow D** | **App B Customer Portal (Warm Light UX, Desktop & Mobile)** — Customer views Home, AI Chat, Tickets, Notifications, Profile/Privacy, and 5-tab mobile bottom nav (`390×844`) with zero overflow and zero internal note leakage. | `CustomerPortalView.tsx`, `CustomerHomePanel.tsx`, `CustomerNotificationsPanel.tsx`, `/api/v1/portal/*` | `qa_p5_portal_tickets.png`, `qa_p5_portal_notifications.png`, `qa_p5_portal_profile.png`, `qa_p5_portal_mobile.png` | **`LOCAL_VERIFIED`** | **`BLOCKED`** |
| **Workflow E** | **Embeddable Public Website Widget & Production Asset Hygiene** — Dev-only fixture (`tests/fixtures/widget-external-host.html`, `/__dev__/widget-external-test.html`) loads `/widget/radmux-loader.js` and enforces CORS allowlist (`403`/`201`). `dist/widget-external-test.html` is **ABSENT**; Preview returns `404`. | `public/widget/radmux-loader.js`, `tests/fixtures/widget-external-host.html`, `vite.config.ts` | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts`, `qa_p5_dev_widget_fixture.png` | **`LOCAL_VERIFIED`** | **`BLOCKED`** |
| **Workflow F & G** | **Ticket Lifecycle, 3-Pane Admin Inbox & Internal Note Isolation** — Admin posts public replies and private internal notes; customer sees only public replies. | `/api/v1/portal/tickets*`, `/api/v1/conversations/*` | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts`, `qa_p5_admin_inbox.png` | **`LOCAL_VERIFIED`** | **`BLOCKED`** |
| **Workflow H** | **Voice Quota Reservation, Durable Turn Idempotency & Crash Recovery** — Atomic voice session start + portal binding, non-sliding lease deadline, checkpoint crash recovery (`FI-01`–`FI-17`), and fail-closed deletion guard (`409 CUSTOMER_DELETION_PENDING`). | `server/v1/domain-repository.ts`, `supabase/migrations/20261120000000_*.sql` | `voice-idempotency.test.ts`, `quota-reservation.test.ts`, `0017_*.sql` | **`LOCAL_VERIFIED`** | **`BLOCKED`** (Live Audio + Pending Migrations) |
| **Workflow I & J** | **Privacy Erasure Storage Cleanup, Durable Webhook Outbox & Distributed Realtime** — Paginated storage cleanup, signed webhook outbox, and multi-instance realtime broadcast. | `privacy-deletion-worker.ts`, `webhook-outbox-worker.ts`, `realtime-distributed.ts` | `privacy-deletion-worker.test.ts`, `webhook-dispatcher.test.ts`, `realtime-distributed.test.ts` | **`LOCAL_VERIFIED`** | **`BLOCKED`** (Staging Cron & Multi-Instance Deploy) |
| **Security 1–10 (Local API)** | **10-Point Local Sandbox API Security Regression** — Unauth `401`, RBAC `403`, cross-tenant denial, cross-customer isolation, zero internal note leakage, draft KB isolation, widget origin `403`/`201`, prompt injection + price guardrail, fail-closed upload, privacy export/erasure. | `server/v1/api-router.ts`, `server/v1/domain-repository.ts` | `server/v1/v1-release-workflows-and-security.test.ts` (**10/10 PASS**) | **`LOCAL_VERIFIED`** *(NOT live DB RLS)* | **`BLOCKED`** |
| **First Owner Bootstrap & Controlled Provisioning** | **Real RS256 Auth + Server-Only Initial Owner Workflow (Zero `seedMembership`)** — Wrong `aud` `401`, claim retry `503`->`409`, spoofing `403`, `ACCESS_PENDING`, controlled `provisionInitialTenantOwner` concurrency lock, interrupted audit recovery, anti-elevation, idempotency & SQL runbook parity. | `server/identity/first-owner-provisioning.ts`, `server/v1/first-owner-bootstrap-lifecycle.test.ts`, `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` | `server/v1/first-owner-bootstrap-lifecycle.test.ts` (**3/3 PASS**) | **`LOCAL_VERIFIED`** | **`BLOCKED`** (Live Firebase + Staging DB SQL Runbook) |
| **Live Staging RLS, Storage & RPCs** | **Positive + Negative Controls & Fail-Hard Staging Gate** — Prohibits `elsnfkftiyxutdcsswee` & Production; requires approved Staging ref & hostname match; runs positive Tenant/Customer/Storage/RPC controls BEFORE negative isolation; fails loudly on cleanup error or skipped Staging gate. | `server/v1/live-supabase-staging-rls.test.ts`, `.github/workflows/staging-live-verification.yml` | Safety guards **3/3 PASS** locally; live suite skipped locally, fails hard if `RADMUX_REQUIRE_LIVE_STAGING_RLS=true` | **`LOCAL_VERIFIED`** *(Safety Guards only)* | **`BLOCKED`** (Dedicated Approved Staging Project Required) |



## Workflow K — Customer Memory Governance & Review

- **Scope:** Read-only CRM users with `conversations.read` can inspect the tenant/customer-scoped review queue; creating a memory requires `conversations.write` plus `conversations.read`; approve/reject/revoke requires `tenant.settings.manage`.
- **Safety:** Admin approval requires `staff_verified`; customer confirmation is not accepted through the admin endpoint and must use the authenticated Customer Portal flow. Pending, unverified, expired, inactive, or sensitive memories are excluded from AI context.
- **Local evidence:** PR #33; GitHub Actions Run #720 — Verify, UI Acceptance, and WebKit all passed.
- **Live Production:** `BLOCKED` until migration `20261128090000_customer_memory_verification_and_approval.sql` is applied after approved backup/restore. Current Production customer-memory rows: 0.

## Workflow L — Gemini Embedding 2 Semantic Reindex

- **Scope:** Generate and persist 1536-dimensional semantic vectors in a separate column; preserve legacy deterministic 64-dimensional vectors; reindex in tenant/document-scoped bounded batches; retrieval compares only vectors from the same embedding space.
- **Migration safety:** PR #34 moves the first DDL under the migration's single `BEGIN`/`COMMIT` boundary and adds a contract test that rejects DDL before `BEGIN`.
- **Local evidence:** GitHub Actions Run #722 — clean PostgreSQL 17 migration replay, SQL security regression, migration contract, RAG tests, UI Acceptance, and WebKit all passed.
- **Live Production:** `BLOCKED` until migration `20261128140000_gemini_embedding_2_semantic_vectors.sql` is applied and Gemini Embedding 2 credentials are validated. Production currently contains 482 legacy 64-dimensional chunks and no semantic embedding column.

## Workflow M — Customer Memory Governance schema deployment

- **Production schema:** `PRODUCTION_VERIFIED` — migration `20261128090000_customer_memory_verification_and_approval.sql` is recorded at its canonical version; review table, queue view, AI-context view and RPC exist.
- **Security controls:** review table has RLS + FORCE RLS; both views are `security_invoker=true`; only `authenticated` can execute the RPC, while `anon` and `service_role` cannot.
- **Behavioral acceptance:** `NOT_TESTED` in Production. There are 0 memory rows and no live authenticated approval transaction was performed. CI Run #720 and #726 cover the implementation contract locally.

## Workflow N — Gemini Embedding 2 semantic schema deployment

- **Production schema:** `PRODUCTION_VERIFIED` — migration `20261128140000_gemini_embedding_2_semantic_vectors.sql` is recorded at its canonical version; `semantic_embedding` is `vector(1536)`, metadata constraints and presence index exist.
- **Data preservation:** 482 legacy 64-dimensional vectors remain unchanged; semantic vector count is 0.
- **Behavioral acceptance:** `NOT_TESTED` in Production. Gemini Embedding 2 provider round-trip and bounded reindex have not run; four knowledge documents remain Draft and unpublished. CI Run #722 covers clean PostgreSQL 17 replay and RAG regressions locally.

## Production deployment smoke-test record — 2026-11-28

| Check | Evidence | Result |
|---|---|---|
| Vercel Production deployment | `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA`, current main SHA `fdf9be8750409ee1a5b73d98da8659d2f2b07e18` | PASS |
| Application root | `GET /` → HTTP 200 | PASS |
| Liveness | `GET /api/health` → HTTP 200 (liveness only) | PASS |
| Environment diagnostics | `GET /api/v1/diagnostics/env?probe=true` → HTTP 200 | PASS |
| Supabase database | service-role read-only HEAD probe → HTTP 200 | LIVE_VERIFIED |
| Storage bucket metadata | `knowledge-documents` GET → HTTP 200 | PARTIAL; object upload/download NOT_TESTED |
| Runtime errors | no errors in 15-minute post-deploy window | PASS (limited observation) |
| Firebase Admin | secret records present; no real ID-token/claim round-trip | CONFIGURED_UNVERIFIED |
| Gemini Text / Live | secret record present; no real provider round-trip | CONFIGURED_UNVERIFIED |
| Gemini Embedding 2 | schema present; semantic vector count 0 | NOT_TESTED |
| Knowledge Base | 4 Draft docs, 0 Storage paths, no published corpus | BLOCKED |
| Tenant custom domain | primary_domain and domain_verified_at null | BLOCKED |
| Commercial go-live | required workflows incomplete | NO-GO |
