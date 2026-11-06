# PROJECT_STATE.md — RADMUX AI Support & Sales OS × ARASB DIESEL

## 1. Execution Metadata
- **Report Timestamp (UTC):** `2026-11-04T20:42:00Z`
- **Mission ID:** `RADMUX-PHASE-0-FINAL-RECONCILIATION` (Reconciling `RADMUX-PHASE-0-DISCOVERY-VERCEL-FOUNDATION`, Owner-Requested Firebase Provisioning, and Environment Configuration Cleanup)
- **Governing Specification:** `RADMUX_PHASE0_SINGLE_FILE_KIT_FA_v2.1.md` (`PHASE_0_EXECUTION_PROMPT_FA_v2.0.md`)
- **Workspace / Git Status:** AI Studio Applet Workspace (`/app/applet`); Git repository (`.git`) is **NOT INITIALIZED** in container (`fatal: not a git repository (or any of the parent directories): .git`).
- **Current Phase:** `Phase 0 — Discovery and Vercel-Compatible Foundation`
- **Gate Status:** `PARTIAL` (All local build, typecheck, unit test, HTTP `/api/health` 200/405, client bundle secret scan, unauthorized SDK scan, and Playwright RTL browser checks **PASSED**; `Remote Vercel Preview Deployment` is **NOT RUN** because no external Vercel account/project is linked in the container; remote Firebase Console state for Auth providers and the AI Studio-provisioned Firestore instance is **NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED**).
- **Next Phase:** `Phase 1 — Firebase Auth + Supabase Third-Party Integration + Tenancy`
- **Next Phase Authorization Status:** `NOT AUTHORIZED — WAIT FOR OWNER APPROVAL`

---

## 2. Discovered Scaffold & Runtime Environment
| Property | Verified Evidence |
|---|---|
| **Framework** | React `^19.0.1` + React DOM `^19.0.1` (`@vitejs/plugin-react` `^6.1.1`) |
| **Build Tool & Output** | Vite `^8.3.0` (resolved `v8.3.5`), static build output directory `dist/` |
| **Language & Typecheck** | TypeScript `^7.0.2`, `tsc --noEmit` (`npm run lint`) |
| **Styling & RTL** | Tailwind CSS v4 (`tailwindcss` `^4.3.3`, `@tailwindcss/vite` `^4.3.3`), root `<html lang="fa" dir="rtl">` in `index.html` |
| **Node.js Runtime** | `v22.23.3` |
| **Package Manager & Lockfile** | `bun.lock` (`bun 1.4.4`, `npm 10.9.9` also installed in container) |
| **Configured `package.json` Scripts** | `dev` (`vite --port=3000 --host=0.0.0.0`), `build` (`vite build`), `preview` (`vite preview`), `clean` (`rm -rf dist server.js`), `lint` (`tsc --noEmit`). Note: `test` and `typecheck` scripts were not pre-configured as separate named scripts (`lint` runs `tsc --noEmit`). |
| **Serverless API Layout** | Root `/api/**` Vercel Node.js Serverless Function convention (`/api/health.ts`) |

---

## 3. Capabilities Actually Present After Phase 0
1. **Persian RTL Foundation Shell (`index.html`, `src/index.css`, `src/App.tsx`):**
   - Document-level `lang="fa"` and `dir="rtl"` with bidirectional (`<bdi dir="ltr">` / `<code dir="ltr">`) isolation for technical identifiers.
   - Semantic HTML landmarks (`<header>`, `<main>`, `<section>`, `<footer>`), responsive across desktop (`1440x900`) and mobile (`390x844`).
   - Displays product identity (`RADMUX AI Support & Sales OS`), active Phase 0 status, live client-side `/api/health` liveness inspector, and honest Phase 0 architectural boundary summary.
   - Strictly zero fake KPIs, zero fabricated metrics, zero mock login/CRM/chat/ticket/voice UI, and zero embedded commercial datasets.
2. **Stateless Vercel Node.js Health Function (`api/health.ts` & `api/health.test.ts`):**
   - `GET /api/health` returns HTTP `200` with `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate`, and JSON payload `{ ok: true, service: "radmux-support-os", status: "healthy", phase: "phase-0", scope: "liveness-only", version: "0.0.0", timestamp: "<ISO-8601>" }`.
   - Non-`GET` methods (`POST`, `PUT`, `DELETE`, `PATCH`) return HTTP `405` with `Allow: GET` header and structured JSON error `{ ok: false, service: "radmux-support-os", phase: "phase-0", error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported on /api/health." }, timestamp: "<ISO-8601>" }`.
   - Local Vite dev/preview server (`vite.config.ts`) delegates `/api/health` directly to `api/health.ts` so API requests are never swallowed by the SPA HTML fallback (`index.html`), without introducing a persistent `app.listen()` server.
3. **Environment Variable Template (`.env.example`) & Audit (`ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md`):**
   - Placeholder-only variable contract aligned with `14_ENVIRONMENT_AND_DEPLOYMENT_FA.md`. All Phase 1+ and Optional future variables are explicitly documented and commented out (`# KEY=`) during Phase 0 so Google AI Studio does not prompt the owner for unused credentials in Phase 0.
4. **Generated Firebase Applet Configuration Artifact (`/firebase-applet-config.json`):**
   - Generated at `2026-11-04T18:06:40Z` when the owner requested connecting Firebase project `gen-lang-client-0822250250` (`region: us-east1`). Not imported by any source file in Phase 0.
5. **Canonical Knowledge Base Freeze Artifacts (from Prior Missions 001–003):**
   - Stored in `/.aistudio/artifacts/brain/cded4df6-b2ba-4848-abf1-aed83d7f3927/` (`v1.1` / `v1.2` datasets and `ARASB_CANONICAL_ARTIFACT_MANIFEST_v1.0.json`). Not loaded into runtime memory or bundled into the Phase 0 app.

---

## 4. Complete Repository File Change Inventory Across Phase 0 Stages
| # | Path | Status | Stage Introduced / Updated | Summary |
|---|---|---|---|---|
| 1 | `/api/health.ts` | Created | Stage 1 (Initial Phase 0) | Stateless Vercel Node.js Serverless Function for `GET /api/health` (200 JSON) and non-GET rejection (405 JSON + `Allow: GET`). |
| 2 | `/api/health.test.ts` | Created | Stage 1 (Initial Phase 0) | Automated contract and security unit test suite executed via `./node_modules/.bin/tsx api/health.test.ts`. |
| 3 | `/vite.config.ts` | Modified | Stage 1 (Initial Phase 0) | Replaced deprecated `__dirname` with `import.meta.dirname` and added `radmuxLocalApiHealthPlugin` middleware so `/api/health` returns JSON locally instead of SPA HTML fallback. |
| 4 | `/src/index.css` | Modified | Stage 1 (Initial Phase 0) | Added base RTL direction, Persian system font stack fallback, and `tabular-nums` utility support. |
| 5 | `/src/App.tsx` | Modified | Stage 1 & Stage 3 | Minimal Persian RTL Phase 0 foundation shell with live `/api/health` liveness check and honest boundary status. |
| 6 | `/firebase-applet-config.json` | Created (Generated) | Stage 2 (Owner Firebase Request) | Generated by AI Studio `fax.ProvisionFirebase` (`projectId: "gen-lang-client-0822250250"`, `firestoreDatabaseId: "ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927"`). |
| 7 | `/.env.example` | Modified | Stage 1 & Stage 3 | Preserves full future variable contract while commenting out deferred Phase 1+ and optional variables during Phase 0. |
| 8 | `/ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md` | Created & Updated | Stage 3 & Stage 4 | Comprehensive Phase 0 audit of environment variables, source imports, and `firebase-applet-config.json` 4-state distinction. |
| 9 | `/PROJECT_STATE.md` | Created & Updated | Stage 1, 2, 3 & 4 | Canonical repository state record for Phase 0. |
| 10 | `/DECISIONS.md` | Created & Updated | Stage 1 & Stage 4 | Canonical ADR register (`ADR-0001`–`ADR-0008` and `ADR-P0-001`–`ADR-P0-005`). |
| 11 | `/docs/BUILD_LOG.md` | Created & Updated | Stage 1, 2, 3 & 4 | Chronological engineering build log (`Entry 001` through `Entry 004`). |
| 12 | `/PHASE_0_FILE_CHANGE_MANIFEST.md` | Created & Updated | Stage 1 & Stage 4 | Reconciled file change manifest with current byte-accurate SHA-256 hashes. |
| 13 | `/PHASE_0_GATE_REPORT_FA.md` | Created & Updated | Stage 1 & Stage 4 | Reconciled Phase 0 Gate Report (Sections A–J) reflecting all 4 stages. |
| 14 | `/PHASE_0_FINAL_RECONCILIATION_REPORT_FA.md` | Created | Stage 4 (Final Reconciliation) | Complete Phase 0 final reconciliation, file inventory, SHA-256 manifest, and acceptance readiness report. |

---

## 5. Verification & Test Status Summary (Re-Verified at `2026-11-04T20:40:53Z`)
| Verification Check | Command Executed | Exit Code | Status |
|---|---|---|---|
| Baseline Typecheck (`lint`) | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** |
| Baseline Frontend Build | `npm run build` (`vite build`) | `0` | **PASS** |
| Re-Verified Typecheck (`lint`) | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** |
| Re-Verified Production Build | `npm run build` (`vite build`) | `0` | **PASS** (0 warnings, `474ms`) |
| Direct `/api/health` Contract Tests | `./node_modules/.bin/tsx api/health.test.ts` | `0` | **PASS** (5/5 test groups) |
| Live HTTP `GET /api/health` | `curl -i -s http://localhost:3000/api/health` | `0` | **PASS** (`HTTP/1.1 200 OK`, JSON) |
| Live HTTP `POST /api/health` | `curl -i -s -X POST http://localhost:3000/api/health` | `0` | **PASS** (`HTTP/1.1 405 Method Not Allowed`, `Allow: GET`, JSON) |
| Client Bundle Secret Scan | `grep -E -i "...secrets..." dist/assets/*.js` | `0` | **PASS** (`0` server secret names/values in bundle) |
| Unauthorized SDK Import Scan | `grep -rnE "firebase/\|@supabase/\|..." src/ api/ vite.config.ts` | `0` | **PASS** (`0` Firebase/Supabase/Gemini SDK imports) |
| Headless Browser RTL & UI Check | `playwright-cli` on `http://localhost:3000` (`1440x900` & `390x844`) | `0` | **PASS** (`0` console errors/warnings) |
| Remote Vercel Preview Deployment | Not executed (no linked `.vercel` project / external account) | N/A | **NOT RUN** |
| Remote Firebase Console Inspection | Not accessible from container environment | N/A | **NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED** |

---

## 6. Firebase / Firestore Four-State Distinction & Known Gaps (Deferred to Phase 1+)

1. **State 1 — Firebase Project & Web App Configuration (`PROVISIONED`):**
   - At `2026-11-04T18:06:40Z`, per owner request, AI Studio's `fax.ProvisionFirebase` provisioned/bound Web App config in project `gen-lang-client-0822250250` and wrote `/firebase-applet-config.json` (`projectId`, `appId`, `apiKey`, `authDomain`, `messagingSenderId`, `oAuthClientId`, `storageBucket`, `firestoreDatabaseId`).
2. **State 2 — Firebase Authentication Service Activation (`NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED` / `NOT INITIALIZED IN CODE`):**
   - While `oAuthClientId` is present in `/firebase-applet-config.json`, the exact enabled state of Email/Password and Google Sign-In providers and authorized domains in Firebase Console cannot be inspected from the container (`NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`). In application code (`src/**`, `api/**`), Firebase Auth is **not** imported or initialized in Phase 0.
3. **State 3 — Cloud Firestore Database Provisioning (`PROVISIONED IN CLOUD BY AI STUDIO RPC` / `CONSOLE DETAILS NOT VERIFIED`):**
   - `fax.ProvisionFirebase` (`firestore_region: "us-east1"`) created/bound Firestore database instance `"ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927"` in project `gen-lang-client-0822250250` (confirmed by `/firebase-applet-config.json` and AI Studio environment metadata). Live cloud console settings, security rules, and quota details in Firebase Console are `NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`. No cloud resource has been modified or deleted after provisioning.
4. **State 4 — Application-Level Firestore Usage (`NOT USED / PROHIBITED BY ADR-0002`):**
   - Zero (`0`) Firestore SDK imports, zero Firestore clients, and zero Firestore queries exist in the RADMUX repository. Per **ADR-0002** and **ADR-0004**, **Supabase PostgreSQL** remains the primary domain database, and Firestore must **not** be used as RADMUX product persistence without an explicit new owner decision.
5. **Supabase PostgreSQL / Storage / pgvector / RLS / Migrations:** `NOT IMPLEMENTED` (Deferred to Phase 1).
6. **Tenant Onboarding, RBAC & `app_users` Mapping:** `NOT IMPLEMENTED` (Deferred to Phase 1).

---

## 7. Explicit Stop State
- **Current Phase:** `Phase 0` (Reconciled and verified locally; Gate status: `PARTIAL`).
- **Next Authorized Action:** `WAIT FOR OWNER APPROVAL` (`Next authorized phase: NONE`).
- **Actions Explicitly Forbidden Until Authorized:** Implementing Phase 0B or Phase 1, initializing Firebase Auth or Firestore clients, connecting Supabase, creating migrations/tables/RLS, modifying/deleting Firebase cloud resources, or deploying to production.
