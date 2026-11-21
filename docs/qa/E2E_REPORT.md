# RADMUX AI — V1 End-to-End Workflow Verification Report

**Execution Date:** 2026-11-21 (Final Security Hardening & Staging Gate Pass)  
**Classification Legend:** `LOCAL_VERIFIED` | `STAGING_VERIFIED` | `PRODUCTION_VERIFIED` | `BLOCKED` | `NOT_TESTED`  
**Live Cloud / Staging Status:** **`BLOCKED`** (requires an explicitly approved, isolated Staging Supabase project — never `elsnfkftiyxutdcsswee` while `ENVIRONMENT_UNVERIFIED`).

---

## 1. Workflow Coverage Matrix (Evidence Separated by Layer)

| Workflow | Description | Local Automated / Contract Evidence | Local Chromium Browser Evidence | Live Staging / Production Classification |
| :--- | :--- | :--- | :--- | :--- |
| **Workflow A** | First-Owner Bootstrap, RS256 Verification, Controlled Owner Provisioning, Onboarding & RBAC | `first-owner-bootstrap-lifecycle.test.ts` + `first-owner-provisioning.ts` (`LOCAL_VERIFIED`, zero `seedMembership`) | `qa_p5_admin_overview.png`, `qa_p5_admin_health.png` (`LOCAL_VERIFIED`) | **`BLOCKED`** (Requires Staging Firebase + Staging DB + SQL runbook) |
| **Workflow B** | CRM Customer Creation, Bulk CSV Import & Live Global Search | `workflows-a-to-h.test.ts` (`LOCAL_VERIFIED`) | `qa_p5_admin_crm_search.png` (`مهدی شریفی` imported & searched, `LOCAL_VERIFIED`) | **`BLOCKED`** |
| **Workflow C** | Knowledge Ingestion, Draft Isolation & Grounded RAG (`SRC-SHA-061` + Prompt Injection) | `rag-and-ai-engine.test.ts`, `rag-files-and-ai.test.ts`, `ai-evaluation-suite.test.ts`, `v1-release-workflows-and-security.test.ts` (`LOCAL_VERIFIED`) | Verified grounded replies in Inbox, Portal Chat & Dev Widget (`LOCAL_VERIFIED`) | **`BLOCKED`** (Live `GEMINI_API_KEY` + Private Storage) |
| **Workflow D** | App B Customer Portal (Tickets, Notifications, Profile/Privacy, Mobile `390×844` Chat) | `customer-privacy-isolation.test.ts`, `workflows-a-to-h.test.ts` (`LOCAL_VERIFIED`) | `qa_p5_portal_tickets.png`, `qa_p5_portal_notifications.png`, `qa_p5_portal_profile.png`, `qa_p5_portal_mobile.png` (`LOCAL_VERIFIED`) | **`BLOCKED`** |
| **Workflow E** | Public Website Widget Loader (`/widget/radmux-loader.js`), Dev-Only Fixture & Strict Vite Host Allowlist | `vite-allowed-hosts.test.ts`, `widget-security.test.ts`, `v1-release-workflows-and-security.test.ts` (`LOCAL_VERIFIED`) | `qa_p5_dev_widget_fixture.png` on `/__dev__/widget-external-test.html` (Preview returns `404`; `dist/` excludes fixture) | **`BLOCKED`** (Requires External Staging Domain) |
| **Workflow F** | Ticket Lifecycle, Public Replies vs Private Internal Comment Isolation | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts` (`LOCAL_VERIFIED`) | `qa_p5_portal_tickets.png`, `qa_p5_portal_ticket_detail.png` (`LOCAL_VERIFIED`) | **`BLOCKED`** |
| **Workflow G** | Admin 3-Pane Inbox, Human Handoff, Public Reply & Private Internal Notes | `workflows-a-to-h.test.ts`, `v1-release-workflows-and-security.test.ts` (`LOCAL_VERIFIED`) | `qa_p5_admin_inbox.png` (`LOCAL_VERIFIED`) | **`BLOCKED`** |
| **Workflow H** | Voice Quota Reservation, Durable Turn Idempotency & Crash Recovery (`FI-01`–`FI-17`) | `voice-idempotency.test.ts`, `quota-reservation.test.ts` (`LOCAL_VERIFIED`) | UI rendered; real mic/audio requires live browser + Gemini Live | **`BLOCKED`** (Live Audio + Migrations #19/#21/#22/#23) |
| **Workflow I** | Privacy Data Export, Erasure Request & Complete Paginated Storage Cleanup Worker | `privacy-deletion-worker.test.ts`, `v1-release-workflows-and-security.test.ts` (`LOCAL_VERIFIED`) | `qa_p5_portal_profile.png` (`LOCAL_VERIFIED`) | **`BLOCKED`** (Private Bucket + Cron + Migrations #18/#21/#23) |
| **Workflow J** | Durable Signed Webhook Outbox & Multi-Instance Distributed Realtime | `webhook-dispatcher.test.ts`, `realtime-distributed.test.ts` (`LOCAL_VERIFIED`) | N/A | **`BLOCKED`** (Staging Cron + Multi-Instance Deploy + Migration #20) |
| **Live Staging RLS** | Positive + Negative Controls: Two-Tenant RLS, Customer Ownership, Internal Notes, Private Storage & Privileged RPCs | `live-supabase-staging-rls.test.ts` safety guards (`LOCAL_VERIFIED`; live test skipped locally, fails hard in Staging workflow if unconfigured) | N/A | **`BLOCKED`** (Requires dedicated approved Staging Supabase project — never `elsnfkftiyxutdcsswee`) |

---

## 2. How to Execute Protected Live Staging E2E & RLS Verification

Execute via `.github/workflows/staging-live-verification.yml` (`workflow_dispatch`, protected `staging` GitHub Environment) OR locally from a protected Staging runner:

```bash
RADMUX_REQUIRE_LIVE_STAGING_RLS=true \
RADMUX_LIVE_STAGING_RLS_TEST=true \
RADMUX_STAGING_TARGET_ENV=staging \
RADMUX_STAGING_PROTECTED_ENV=true \
STAGING_APPROVED_PROJECT_REF="<approved-staging-ref-NOT-elsnfkftiyxutdcsswee>" \
STAGING_SUPABASE_URL="https://<approved-staging-ref>.supabase.co" \
STAGING_SUPABASE_PUBLISHABLE_KEY="<staging-publishable-key>" \
STAGING_SUPABASE_SERVICE_ROLE_KEY="<staging-service-role-key>" \
STAGING_STORAGE_BUCKET="knowledge-documents" \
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

Note: When `RADMUX_REQUIRE_LIVE_STAGING_RLS=true`, any missing credential, unverified project ref (`elsnfkftiyxutdcsswee`), Production target, or skipped live test **fails the Staging gate hard**.

