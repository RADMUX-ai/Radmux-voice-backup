# RADMUX AI — V1 End-to-End Workflow Verification Report

**Execution Date:** 2026-11-21 (Post-Handoff Hardening Pass)
**Verification Scope:** Local Sandbox API Integration, Local RS256 Crypto Auth Contracts, Local Headless Chromium UI QA, and Staging-Gated Live RLS Suite Preparation.
**Live Cloud / Staging Status:** **`ENVIRONMENT_UNVERIFIED` / `BLOCKED`** (see `docs/releases/V1_RELEASE_READINESS.md` §5 for the executable Staging Acceptance Sequence A–S).

---

## 1. Workflow Coverage Matrix (Evidence Separated by Layer)

| Workflow | Description | Local Automated / Contract Evidence | Local Chromium Browser Evidence | Live Staging / Cloud Status |
| :--- | :--- | :--- | :--- | :--- |
| **Workflow A** | First-Owner Bootstrap, Firebase RS256 Verification, Tenant Resolution, Onboarding Wizard & RBAC | `first-owner-bootstrap-lifecycle.test.ts` (`RS256` 10-point PASS), `auth-and-membership.test.ts`, `v1-release-workflows-and-security.test.ts` (Local Sandbox) | `qa_p5_admin_overview.png`, `qa_admin_health_desktop.png` (Sandbox) | **BLOCKED** (Requires Staging Firebase + Supabase) |
| **Workflow B** | CRM Customer Creation, Bulk CSV Import & Live Global Search | `workflows-a-to-h.test.ts` (Local Sandbox) | Run A verified CSV import (`مهدی شریفی`) + Live Global Search hit (`consoleErrors: []`) | **ENVIRONMENT_UNVERIFIED** |
| **Workflow C** | Knowledge Ingestion, Draft Isolation & Grounded RAG (`SRC-SHA-061` + Prompt Injection) | `rag-and-ai-engine.test.ts`, `rag-files-and-ai.test.ts`, `ai-evaluation-suite.test.ts`, `v1-release-workflows-and-security.test.ts` | Verified grounded replies in Inbox, Portal Chat & Dev Widget | **ENVIRONMENT_UNVERIFIED** (Live `GEMINI_API_KEY` + Storage) |
| **Workflow D** | App B Customer Portal (Home, Chat, Tickets List+Detail, Notifications, Profile/Settings, Mobile `390×844`) | `customer-privacy-isolation.test.ts`, `workflows-a-to-h.test.ts` | `qa_portal_home_desktop.png`, `qa_p5_portal_tickets.png`, `qa_p5_portal_ticket_detail.png`, `qa_p5_portal_notifications.png`, `qa_p5_portal_profile.png`, `qa_p5_portal_mobile.png` | **ENVIRONMENT_UNVERIFIED** |
| **Workflow E** | Public Website Widget Loader (`/widget/radmux-loader.js`) on Dev-Only Non-React HTML Fixture | `widget-security.test.ts`, `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts` | `qa_p5_dev_widget_fixture.png` on `/__dev__/widget-external-test.html` (Production `dist/` excludes fixture!) | **ENVIRONMENT_UNVERIFIED** (Requires External Staging Domain) |
| **Workflow F** | Ticket Lifecycle, Public Replies vs Private Internal Comment Isolation | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts` | `qa_p5_portal_ticket_detail.png` (`TKT-1405-339`) | **ENVIRONMENT_UNVERIFIED** |
| **Workflow G** | Admin 3-Pane Inbox, Human Handoff, Public Reply & Private Internal Notes | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts` | `qa_p5_admin_inbox.png` | **ENVIRONMENT_UNVERIFIED** |
| **Workflow H** | Voice Quota Reservation, Durable Turn Idempotency & Crash Recovery (`FI-01`–`FI-17`) | `voice-idempotency.test.ts`, `quota-reservation.test.ts` (Unit + Stateful PG Simulator) | UI rendered; real mic/audio requires live browser + Gemini Live | **ENVIRONMENT_UNVERIFIED** (Live Audio + Migrations #19/#21/#22/#23) |
| **Workflow I** | Privacy Data Export, Erasure Request & Complete Paginated Storage Cleanup Worker | `privacy-deletion-worker.test.ts`, `v1-release-workflows-and-security.test.ts` | Profile Export & Deletion buttons verified (`qa_p5_portal_profile.png`) | **ENVIRONMENT_UNVERIFIED** (Private Bucket + Cron + Migrations #18/#21/#23) |
| **Workflow J** | Durable Signed Webhook Outbox & Multi-Instance Distributed Realtime | `webhook-dispatcher.test.ts`, `realtime-distributed.test.ts` | N/A | **BLOCKED** (Requires Staging Cron + Multi-Instance Deploy + Migration #20) |
| **Staging RLS** | Two-Tenant Cross-Tenant SELECT/INSERT/UPDATE/DELETE, Customer Ownership, Privileged RPC & Private Storage | `live-supabase-staging-rls.test.ts` (Local Production-Refusal Safety Guards PASS; Live RLS test safely skipped) | N/A | **BLOCKED** (Requires Staging Supabase Creds) |

---

## 2. How to Execute Live Staging E2E & RLS Verification

Once an authorized Staging environment is provisioned per `docs/releases/V1_RELEASE_READINESS.md` §4:

```bash
# 1. Run Staging-only Live PostgreSQL RLS & Storage Isolation Suite (refuses Production)
RADMUX_LIVE_STAGING_RLS_TEST=true \
RADMUX_STAGING_TARGET_ENV=staging \
STAGING_SUPABASE_URL="https://<staging-ref>.supabase.co" \
STAGING_SUPABASE_PUBLISHABLE_KEY="<staging-publishable-key>" \
STAGING_SUPABASE_SERVICE_ROLE_KEY="<staging-service-role-key>" \
STAGING_TENANT_A_ID="<uuid-a>" \
STAGING_TENANT_B_ID="<uuid-b>" \
STAGING_TENANT_A_JWT="<firebase-jwt-tenant-a>" \
STAGING_TENANT_B_JWT="<firebase-jwt-tenant-b>" \
STAGING_CUSTOMER_A_ID="<uuid-cust-a>" \
STAGING_CUSTOMER_B_ID="<uuid-cust-b>" \
STAGING_CUSTOMER_A_JWT="<firebase-jwt-cust-a>" \
STAGING_CUSTOMER_B_JWT="<firebase-jwt-cust-b>" \
STAGING_API_BASE_URL="https://<staging-vercel-url>" \
bun test server/v1/live-supabase-staging-rls.test.ts
```

Then execute Workflows **A through S** in `docs/releases/V1_RELEASE_READINESS.md` §5 and log exact Staging outputs and timestamps in `docs/BUILD_LOG.md`.
