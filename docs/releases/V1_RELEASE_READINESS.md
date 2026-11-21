# RADMUX AI — V1 Commercial Release Readiness & Go/No-Go Matrix

**Assessment Date:** 2026-11-21
**Target Cloud Supabase Project:** `elsnfkftiyxutdcsswee` (`radmux-platform`, PostgreSQL 17.11)
**Deployment Guard:** `vercel.json` production deployment remains intentionally paused until all blocked cloud gates below are cleared.

---

## 1. Executive Release Verdict

| Release Scope | Decision | Rationale |
| :--- | :--- | :--- |
| **Application Codebase, Dual-App UX, API Contracts, Security Controls & Local QA** | **GO (Ready for Staging Deployment)** | Build, lint, 136 automated unit/integration/security tests, and 6 real headless Chromium desktop/mobile/external-widget QA captures all pass with 0 failures and 0 console errors. |
| **Commercial Production Launch (Live Customer Traffic)** | **NO-GO (Blocked on Cloud/Infra Execution)** | Live Supabase migration reconciliation (6 pending migrations), live Firebase Auth, live Gemini API, private Storage ACL verification, multi-instance Staging Realtime, external Cron worker deployment, and Vercel Staging soak test are `ENVIRONMENT_UNVERIFIED` / `BLOCKED` in this isolated container. |

---

## 2. Gate-by-Gate Evidence Matrix

### A. Verified Gates (Local Code, Build, Security & Real Browser)

| Gate | Status | Evidence |
| :--- | :--- | :--- |
| **Dual-App Visual Distinction (App A Dark vs App B Warm Light)** | **VERIFIED** | `docs/qa/UI_ACCEPTANCE_REPORT.md` + 6 screenshots in `.aistudio/artifacts/computer_use/` |
| **App A Onboarding Wizard, CRM CSV Import & Live Global Search** | **VERIFIED** | Real Chromium Rounds 1A & 2A + `src/features/onboarding/BusinessOnboardingWizard.tsx`, `CustomersCrmSection.tsx`, `src/App.tsx` |
| **App B Customer Portal (Home, Chat, Voice UI, Tickets, Notifications, Profile, Mobile Bottom Nav)** | **VERIFIED** | Real Chromium Desktop (`1440×900`) & Mobile (`390×844`) Rounds 2B & 2C |
| **External Non-React HTML Website Widget (`/widget/radmux-loader.js`)** | **VERIFIED** | Real Chromium Round 2C on `/widget-external-test.html` (config hydration, AI reply, `TKT-...` creation) |
| **Section 7 Product Health Center (8-Layer Evidence, RBAC, Zero Percentages)** | **VERIFIED** | `server/v1/product-readiness.ts`, `ProductHealthCenterSection.tsx`, Chromium Round 2A (`hasPercentSign: false`, `hasProgressBar: false`, `cardCount: 12`) |
| **10-Point Section 8 Security & Isolation Suite** | **VERIFIED** | `server/v1/v1-release-workflows-and-security.test.ts` (10/10 pass) |
| **Full Automated Regression Suite** | **VERIFIED** | `bun test`: **136 pass, 1 skipped (live cloud env), 0 fail** |
| **Production Build & TypeScript/Lint Checks** | **VERIFIED** | `compile_applet` + `lint_applet` pass cleanly |
| **ADR-0002 Zero-Firestore & Bundle Secret Hygiene** | **VERIFIED** | Static scan: 0 Firestore imports, 0 server secrets in `dist/` |
| **CI Lockfile & Immutable Migrations Integrity** | **VERIFIED** | `package.json`, `bun.lock`, `vercel.json`, and all 23 files in `supabase/migrations/` untouched |

### B. Blocked / Environment-Unverified Gates (Must Be Executed Outside Sandbox)

| Gate | Status | Required Operator Action |
| :--- | :--- | :--- |
| **Supabase Live Schema Reconciliation (`elsnfkftiyxutdcsswee`)** | **ENVIRONMENT_UNVERIFIED (6 Pending Migrations)** | Run preflight SQL & apply pending migrations `20261118000000`–`20261120000000` per `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md` |
| **Supabase Backup / PITR & RLS Live Audit** | **ENVIRONMENT_UNVERIFIED** | Verify PITR enabled and run SQL tests `0002–0017` against staging clone (`docs/operations/CLOUD_READINESS_REPORT.md`) |
| **Live Firebase Auth (Google + Email/Password)** | **ENVIRONMENT_UNVERIFIED** | Configure Firebase Admin credentials in Staging; disable dev sandbox auth; verify real ID token verification & role claims |
| **Live Gemini 2.5 Flash & Gemini Live Voice Streaming** | **ENVIRONMENT_UNVERIFIED** | Provision `GEMINI_API_KEY` on server; test live voice session reservation, barge-in, and real audio round-trip |
| **Private Cloud Storage Attachments & Deletion Worker** | **ENVIRONMENT_UNVERIFIED** | Verify private bucket policies, signed URLs, and run `privacy-deletion-worker` against staging bucket |
| **Multi-Instance Distributed Realtime & Cron Workers** | **BLOCKED** | Deploy privacy deletion + webhook outbox cron schedules and test cross-instance realtime fanout on Staging |
| **Vercel Staging Deployment & Production Unpause** | **BLOCKED** | Deploy Preview/Staging first, run live smoke tests, then remove pause guard in `vercel.json` only after sign-off |

---

## 3. Recommended Sequencing to Achieve Production GO

1. **Step 1 (Database):** Snapshot `elsnfkftiyxutdcsswee`, run preflight checks in `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md`, and apply the 6 pending migrations cleanly.
2. **Step 2 (Staging Secrets & Workers):** Deploy to a Vercel Preview/Staging environment with live Supabase, Firebase Admin, Gemini API, and webhook/privacy worker cron schedules (`RADMUX_ENABLE_DEV_SANDBOX_AUTH=false`).
3. **Step 3 (Live Staging Verification):** Execute `live-supabase-v1.test.ts` plus manual voice/microphone and multi-tenant isolation checks on Staging.
4. **Step 4 (Commercial Go-Live):** Once all Staging gates move from `ENVIRONMENT_UNVERIFIED`/`BLOCKED` to `VERIFIED`, lift the deployment pause in `vercel.json` and enable production monitoring alerts.
