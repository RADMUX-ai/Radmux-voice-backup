# RADMUX AI — Evidence-Based Feature Matrix (V1 Release Audit)

> **Current status (2026-11-28):** The authoritative release snapshot is [`docs/operations/RELEASE_SNAPSHOT_2026-11-28.md`](../operations/RELEASE_SNAPSHOT_2026-11-28.md). The matrix below is retained as the earlier capability audit; its historical migration counts and environment notes are superseded by that snapshot. Current local verification: GitHub Actions Runs #720, #722, #726, and #729 succeeded. Production migrations are applied (30/30, 0 pending), and current main is deployed to Vercel Production. Commercial launch remains NO-GO because Knowledge Base publication/reindex, Storage upload/download, live Gemini Text/Live acceptance, tenant domain verification, and end-to-end operational tests remain outstanding.


Every capability in the RADMUX dual-portal platform is classified using strict 8-layer engineering evidence (`ui`, `api`, `database`, `authRls`, `storage`, `provider`, `worker`, `deployment`) and **zero synthetic completion percentages**:
- **`LIVE` / `VERIFIED (Local Sandbox)`**: Implemented end-to-end, backed by persistent repository/API routes, verified by automated tests and/or real headless Chromium QA.
- **`PARTIAL`**: Core architecture and deterministic fallback are implemented and tested locally, while live cloud providers (`GEMINI_API_KEY`, live Supabase service role, live Firebase Admin) are `ENVIRONMENT_UNVERIFIED` in sandbox.
- **`ENVIRONMENT_UNVERIFIED` / `BLOCKED`**: Requires live external cloud credentials, semantic reindex/provider validation, live cloud acceptance, or deployed staging infrastructure (`vercel.json` paused).

| ID | Domain | Capability | Local Status | Live Staging / Production Status | Verification Evidence |
|---|---|---|---|---|---|
| `cap-firebase-auth-bootstrap` | Auth & Tenancy | Firebase Auth + 5-Step Identity Bootstrap, Custom Claims & Protected First Owner Provisioning API + Transactional Service-Role RPC | `PARTIAL` (contract, API and adapter implemented; CI contract verified in GitHub Actions Run #392) | `PARTIAL` (one active `tenant_owner` membership is confirmed in Production; fresh Firebase login/claim refresh was not reverified in this session)  | `server/identity/first-owner-provisioning.ts`, `server/v1/first-owner-bootstrap-lifecycle.test.ts`, `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` |
| `cap-tenant-rls-isolation` | Auth & Tenancy | Multi-Tenant PostgreSQL RLS & Positive/Negative Staging Isolation Suite | `LOCAL_VERIFIED` (Safety Guards + Local Sandbox API) | `PARTIAL` (30/30 migrations applied; Production schema/RLS is present. Positive/negative live isolation suite and backup/restore proof remain outstanding) | `supabase/migrations/*` (30 files), `server/v1/live-supabase-staging-rls.test.ts`, `.github/workflows/staging-live-verification.yml` |
| `cap-admin-overview-onboarding` | App A — Admin | Dark Obsidian Overview Cockpit, 4-Step Guided Onboarding Wizard & Live Global Search | `LOCAL_VERIFIED` (Chromium + Sandbox API) | `BLOCKED` | `BusinessOnboardingWizard.tsx`, `OverviewSection.tsx`, `src/App.tsx`, `qa_p5_admin_overview.png` |
| `cap-admin-conversations-inbox` | App A — Admin | 3-Pane Omnichannel Conversations Inbox, Human Handoff & Private Internal Notes | `LOCAL_VERIFIED` (Chromium + Sandbox API) | `BLOCKED` | `GET/POST/PATCH /api/v1/conversations`, `v1-release-workflows-and-security.test.ts`, `qa_p5_admin_inbox.png` |
| `cap-admin-crm-customers` | App A — Admin | Customer CRM, Verified Memory Store & Bulk CSV Import Modal | `LOCAL_VERIFIED` (Chromium + Sandbox API) | `BLOCKED` | `CustomersCrmSection.tsx`, `qa_p5_admin_crm_search.png` |
| `cap-admin-tickets-lifecycle` | App A — Admin | 7-Status Ticket Management & Internal/Public Comment Isolation | `LOCAL_VERIFIED` (Chromium + Sandbox API) | `BLOCKED` | `TicketsManagementSection.tsx`, `v1-release-workflows-and-security.test.ts`, `qa_p5_portal_tickets.png` |
| `cap-admin-team-rbac-health` | App A — Admin | 6-Role RBAC, Team Lifecycle & 8-Layer Product Health Center (Zero Percentages) | `LOCAL_VERIFIED` (Chromium + Sandbox API) | `BLOCKED` | `ProductHealthCenterSection.tsx`, `server/v1/product-readiness.ts`, `qa_p5_admin_health.png` |
| `cap-rag-ingestion-storage` | AI, RAG & Privacy | Multi-Format KB Ingestion, Draft Isolation, Fail-Closed Uploads & Privacy Erasure Worker | `LOCAL_VERIFIED` (Unit + Sandbox API) | `BLOCKED` (Private Storage / Cron) | `server/v1/rag-pipeline.ts`, `privacy-deletion-worker.test.ts`, `v1-release-workflows-and-security.test.ts` |
| `cap-ai-orchestrator-grounding` | AI, RAG & Privacy | Grounded AI Orchestrator on Gemini 3.8 Flash, Prompt Injection & `SRC-SHA-061` Price Guardrail | `LOCAL_VERIFIED` (deterministic fallback + model adapter) | `BLOCKED` (Vercel `GEMINI_API_KEY` and live API round-trip) | `POST /api/v1/assistant/respond`, `v1-release-workflows-and-security.test.ts` |
| `cap-voice-session-idempotency` | AI, RAG & Voice | Gemini 3.8 Live WebSocket, Tenant-Knowledge Tool, Atomic Voice Quota Reservation & Crash Recovery | `LOCAL_VERIFIED` (contract + fault-injection suites) | `BLOCKED` (Vercel `GEMINI_API_KEY`, migrations #18–#25 and live browser round-trip) | `voice-idempotency.test.ts`, `quota-reservation.test.ts`, `0017_*.sql` |
| `cap-embeddable-widget-cors` | Public Widget | External HTML Widget Loader (`radmux-loader.js`), Strict Vite Host Allowlist & Dev-Only Fixture (`dist/` Clean) | `LOCAL_VERIFIED` (Host Allowlist + Dev Fixture Browser + Preview `404`) | `BLOCKED` | `server/dev/vite-allowed-hosts.ts`, `vite.config.ts`, `public/widget/radmux-loader.js`, `tests/fixtures/widget-external-host.html`, `qa_p5_dev_widget_fixture.png` |
| `cap-portal-warm-light-ux` | App B — Portal | Warm Light-First Customer Portal (Home, AI Chat, Voice UI, Tickets, Notifications, Profile & Mobile Bottom Nav) | `LOCAL_VERIFIED` (Desktop + Mobile Browser + Manifest) | `BLOCKED` | `scripts/verify-ui-acceptance.mjs`, `qa_p5_portal_tickets.png`, `qa_p5_portal_notifications.png`, `qa_p5_portal_profile.png`, `qa_p5_portal_mobile.png` |
| `cap-webhooks-realtime-workers` | Infra & Workers | Durable Signed Webhook Outbox & Distributed Realtime Broadcast | `LOCAL_VERIFIED` (Unit + Mocked Adapter) | `BLOCKED` (Staging Cron & Multi-Instance Deploy) | `webhook-outbox-worker.test.ts`, `realtime-distributed.test.ts`, `docs/releases/V1_RELEASE_READINESS.md` |
| `cap-private-operational-rls-hardening` | Security & Data Layer | RLS hardening for six postgres-owned private operational queue tables (zero policies; no FORCE) | `LOCAL_VERIFIED` (Migration #25 + SQL test 0018 in CI Run #392) | `PRODUCTION_VERIFIED` (6/6 private tables have RLS; 0 policies; 0 direct SELECT grants; no FORCE by design) | `20261123010000_private_operational_tables_rls_hardening.sql`, `0018_private_operational_tables_rls_hardening.sql` |



## Current capability addendum — 2026-11-28

| ID | Domain | Capability | Local Status | Live Production Status | Verification Evidence |
|---|---|---|---|---|---|
| `cap-customer-memory-governance` | CRM & Customer Context | Tenant-scoped customer memory review queue; append-only review; staff verification; customer confirmation reserved for authenticated Customer Portal | `LOCAL_VERIFIED` — PR #33, CI Run #720, including Supabase repository, CRM permission, cross-tenant and UI/WebKit suites | `PARTIAL` — Production review table/views/RPC and RLS are deployed; there are 0 memory rows and no authenticated live review transaction has been exercised | `server/v1/domain-repository.ts`, `src/features/customers/CustomersCrmSection.tsx`, `20261128090000_customer_memory_verification_and_approval.sql` |
| `cap-gemini-embedding-2-semantic-rag` | AI, RAG & Knowledge | Separate 1536-dimensional Gemini Embedding 2 vectors, tenant/document-scoped batched reindex, legacy 64d vector preservation | `LOCAL_VERIFIED` — PR #29/#34, CI Runs #720/#722, clean PostgreSQL 17 replay and RAG regression | `PARTIAL` — Production has the 1536d semantic vector column and constraints; 482 legacy 64d vectors are preserved, but semantic vectors remain 0 and reindex has not run | `server/v1/rag-pipeline.ts`, `server/v1/domain-repository.ts`, `20261128140000_gemini_embedding_2_semantic_vectors.sql` |


## Production schema deployment addendum — 2026-11-28

- Both outstanding migrations are now applied to `elsnfkftiyxutdcsswee`; `list_migrations` confirms 30 remote records and 0 pending against 30 repository migration files.
- Customer Memory Governance schema and Gemini Embedding 2 schema are `PRODUCTION_SCHEMA_VERIFIED`, not full feature `PRODUCTION_VERIFIED`.
- No Customer Memory rows exist. Four knowledge documents remain Draft, with no Storage paths. All 482 legacy 64d vectors remain; semantic vector count is 0.
- Production Vercel is READY on current main commit `fdf9be8750409ee1a5b73d98da8659d2f2b07e18` (deployment `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA`). Automatic Git deployment remains disabled by `vercel.json`; deployment was created manually.

## Production deployment evidence — 2026-11-28

- Current main deployed to Vercel Production and READY; root, liveness, diagnostics and Supabase DB probes passed.
- Storage bucket metadata is reachable (HTTP 200) but actual upload/download is NOT_TESTED.
- Firebase and Gemini configuration are present but still CONFIGURED_UNVERIFIED; no live provider round-trip has been recorded.
- Four Knowledge Base documents remain Draft; no Storage paths or semantic embeddings; all legacy vectors preserved.
- Arasb tenant primary domain and verification timestamp are null; public custom-domain integration is not ready.
- Commercial release remains NO-GO pending these live acceptance gates.
