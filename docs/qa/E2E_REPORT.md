# RADMUX AI — V1 End-to-End Workflow Verification Report

**Execution Date:** 2026-11-21
**Test Runner:** `bun test server/v1/*.test.ts src/**/*.test.ts supabase/tests/*.test.ts api/*.test.ts`
**Automated Suite Result:** **136 pass, 1 skipped (live cloud Supabase env), 0 fail** across 23 test files
**Browser Verification:** Headless Chromium (`playwright-cli`) against live local Express + Vite server (`http://localhost:3000`)

---

## 1. Workflow Coverage Matrix (Workflows A–J)

| Workflow | Description | Execution Mode | Status | Verification Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **Workflow A** | Business Onboarding & Workspace Setup (4-step wizard: Identity, KB Publish, Assistant Policy, Widget Allowlist) | Automated API + Real Chromium | **VERIFIED (Local Sandbox)** | `OverviewSection.tsx` + `BusinessOnboardingWizard.tsx` verified in Chromium Round 1A; `workflows-a-to-h.test.ts` |
| **Workflow B** | CRM Customer Creation, CSV Bulk Import & Live Global Search | Automated API + Real Chromium | **VERIFIED (Local Sandbox)** | CSV import of `سعید کریمی` persisted & immediately surfaced by live Global Search in Chromium Round 2A |
| **Workflow C** | Knowledge Base Ingestion, Draft/Publish Lifecycle & Grounded RAG Retrieval | Automated API + Unit | **VERIFIED (Local Sandbox)** | `v1-release-workflows-and-security.test.ts` (draft isolation + SRC-SHA-061 price guardrail), `rag-grounding.test.ts` |
| **Workflow D** | App B Customer Portal Login, Home, AI Chat with Citations, Notifications & Profile | Automated API + Real Chromium (Desktop + Mobile) | **VERIFIED (Local Sandbox)** | Chromium Rounds 2B & 2C (`qa_portal_home_desktop.png`, `qa_portal_chat_mobile.png`), `customer-portal-security.test.ts` |
| **Workflow E** | Public Website Widget on Standalone Non-React HTML Host (`/widget-external-test.html`) | Automated API + Real Chromium | **VERIFIED (Local Sandbox)** | Chromium Round 2C (`qa_widget_external_html.png`): config hydration, session creation, grounded AI reply, and `TKT-...` submission |
| **Workflow F** | Ticket Creation (Portal + Widget), Agent Triage, Public Reply vs Internal Note Isolation | Automated API | **VERIFIED (Local Sandbox)** | `v1-release-workflows-and-security.test.ts`, `workflows-a-to-h.test.ts`, `customer-portal-security.test.ts` |
| **Workflow G** | Human Handoff Escalation, Operator Takeover & Private Internal Notes | Automated API | **VERIFIED (Local Sandbox)** | `workflows-a-to-h.test.ts`, `customer-portal-security.test.ts` (zero internal note leakage to customer) |
| **Workflow H** | Voice Session Quota Reservation, Durable Turn Idempotency, Crash Recovery & Barge-In State | Automated API + Unit | **VERIFIED (Local Sandbox & Unit)** | `voice-turn-idempotency.test.ts`, `voice-quota-reservation.test.ts`, `voice-security.test.ts`, `voice-turn-crash-recovery.test.ts` |
| **Workflow I** | Privacy Data Export, Erasure Request & Complete Recursive Storage Cleanup Worker | Automated API + Unit | **VERIFIED (Local Sandbox & Unit)** | `v1-release-workflows-and-security.test.ts`, `privacy-deletion-worker.test.ts` (>100 objects, multi-page, deep nesting fail-closed) |
| **Workflow J** | Durable Webhook Outbox Delivery, Signed Payloads & Distributed Realtime Event Fanout | Automated API + Unit | **VERIFIED (Local Sandbox & Unit)** | `webhook-outbox-worker.test.ts`, `distributed-realtime.test.ts` |

---

## 2. Live Cloud / External Infrastructure Workflows (Honest Boundary)

The following end-to-end checks **cannot** be marked `VERIFIED` inside this sandbox container because live cloud credentials, external network targets, and staging deployments are not present:

| Cloud / Live Gate | Current Status | Blocking Reason |
| :--- | :--- | :--- |
| Live Supabase PostgreSQL (`elsnfkftiyxutdcsswee`) Persistence & Reload | `ENVIRONMENT_UNVERIFIED` | No live `SUPABASE_SERVICE_ROLE_KEY` / DB network access in container (`live-supabase-v1.test.ts` skipped) |
| Live Firebase Auth (Google OAuth + Email/Password ID Token Verification) | `ENVIRONMENT_UNVERIFIED` | Sandbox auth mode active locally; live Firebase Admin JWKS verification untested against production project |
| Live Gemini 2.5 Flash / Gemini Live Audio Streaming | `ENVIRONMENT_UNVERIFIED` | No live `GEMINI_API_KEY` provisioned in container; grounded fallback & deterministic RAG verified |
| Private Supabase Storage Bucket Binary Upload & Real Worker Deletion | `ENVIRONMENT_UNVERIFIED` | Mocked/unit-tested in `privacy-deletion-worker.test.ts`; live bucket ACLs require cloud project access |
| Multi-Instance Staging Distributed Realtime & External Cron Workers | `BLOCKED` | Requires deployed Staging environment (`vercel.json` currently paused) and scheduled worker runtime |

---

## 3. Verified Local Build, Lint & Test Execution Summary

- **TypeScript & Vite Production Build (`compile_applet`):** Passed with zero errors.
- **Static Analysis (`lint_applet`):** Executed alongside final build check.
- **Full Automated Suite (`bun test`):** 136 tests passing, 0 failing, 1 live-env skipped.
- **Browser Automation (`playwright-cli`):** All 6 critical surfaces captured and inspected with zero console/page errors.
