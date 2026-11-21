# RADMUX AI — V1 UI & Visual Acceptance Report

**Execution Date:** 2026-11-21 (Post-Handoff Current-Build Verification Pass)
**Verification Boundary:** **LOCAL UI SCREENSHOT & LOCAL SANDBOX API INTEGRATION ONLY.** Local Chromium captures verify rendered layout, RTL typography, responsive reflow, client-to-local-API wiring, and absence of console errors — they **do NOT** prove live Supabase cloud persistence, live Firebase Auth, or live Gemini provider streaming.
**Viewports Verified:** Desktop `1440×900` & Mobile `390×844` (Headless Chromium via `playwright-cli`, `http://localhost:3000`)

---

## 1. Current-Build Verified Surfaces & Accessible Artifact Index

All screenshots below were captured against the current workspace build after removing `public/widget-external-test.html` and stored as accessible artifacts under `.aistudio/artifacts/computer_use/`:

| Surface | Route | Viewport | UI Visual | Local API Wired | Live Cloud / Provider | Accessible Artifact |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Role Gateway** | `/` | `1440×900` | **PASS** (Dark App A vs Warm Light App B) | **PASS** | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_gateway_desktop.png` |
| **App A — Business Login** | `/admin/login` | `1440×900` | **PASS** (`rawRouteLeak: false`, dark obsidian) | **PASS** (Sandbox) | `BLOCKED` (Live Firebase) | Verified in Run A snapshot |
| **App A — Overview & 4-Step Onboarding** | `/admin/overview` | `1440×900` | **PASS** (`۴ از ۴ گام آماده`, zero clipping) | **PASS** (Sandbox) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_p5_admin_overview.png` |
| **App A — 3-Pane Admin Inbox** | `/admin/inbox` | `1440×900` | **PASS** (Conv list, AI RAG citation, public vs internal tabs, CRM dossier) | **PASS** (Reply submitted) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_p5_admin_inbox.png` |
| **App A — CRM CSV Import & Live Search** | `/admin/customers` + Topbar | `1440×900` | **PASS** (CSV modal + live global search hit) | **PASS** (`مهدی شریفی` imported & searched) | `UNVERIFIED` | Verified in Run A (`consoleErrors: []`) |
| **App A — Product Health Center** | `/admin/health` | `1440×900` | **PASS** (`hasPercentSign: false`, `hasProgressBar: false`, `overflowX: false`, 12 cards × 8 layers) | **PASS** (RBAC-gated) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_admin_health_desktop.png` |
| **App B — Customer Portal Home** | `/portal/arasb-diesel/home` | `1440×900` | **PASS** (Warm light `#F8FAFC` / `#0F766E` teal) | **PASS** (Sandbox) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_portal_home_desktop.png` |
| **App B — Customer Tickets (Empty + Created Detail)** | `/portal/arasb-diesel/tickets` | `1440×900` | **PASS** (List + populated detail `TKT-1405-339`, timeline, reply composer) | **PASS** (Created & loaded) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_p5_portal_tickets.png`, `.aistudio/artifacts/computer_use/qa_p5_portal_ticket_detail.png` |
| **App B — Customer Notifications** | `/portal/arasb-diesel/notifications` | `1440×900` | **PASS** (Filter tabs, warm light empty/list state) | **PASS** (Sandbox) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_p5_portal_notifications.png` |
| **App B — Customer Profile & Privacy Settings** | `/portal/arasb-diesel/profile` | `1440×900` | **PASS** (Contact fields, 3 notification prefs, 4 consent toggles, JSON export & deletion buttons) | **PASS** (Sandbox) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_p5_portal_profile.png` |
| **App B — Mobile Portal Chat & Bottom Bar** | `/portal/arasb-diesel/chat` | `390×844` | **PASS** (Single-line `56px` header, 5-tab fixed bottom nav, `overflowX: false`) | **PASS** (Sandbox) | `UNVERIFIED` | `.aistudio/artifacts/computer_use/qa_p5_portal_mobile.png` |
| **Dev-Only External Non-React Widget Fixture** | `/__dev__/widget-external-test.html` | `1440×900` | **PASS** (Neutral dev harness, dynamic launcher, grounded chat & `TKT-...` ticket) | **PASS** (Local API) | `UNVERIFIED` (Production `dist/` excludes fixture!) | `.aistudio/artifacts/computer_use/qa_p5_dev_widget_fixture.png` |

---

## 2. Production Asset Surface Verification (Priority 1)

- Verified `vite build` output (`dist/`):
  - `dist/widget-external-test.html`: **ABSENT (PASS)**
  - `dist/widget/radmux-loader.js`: **PRESENT (`20,987` bytes, PASS)**
  - `dist/assets/*.js`: **0 server secret identifiers (PASS)**
- Verified dev-only fixture route:
  - `http://localhost:3000/__dev__/widget-external-test.html`: returns `200 OK` (`Cache-Control: no-store`) strictly in Vite dev server (`NODE_ENV !== 'production'`).
  - `http://localhost:3000/widget-external-test.html`: no longer serves any customer sample page.

---

## 3. Defects Discovered & Fixed Across QA Rounds

1. **P0 Production Asset Exposure (Priority 1):** Relocated `public/widget-external-test.html` out of `public/` into `tests/fixtures/widget-external-host.html` with neutral non-customer copy, mounted strictly in dev middleware (`vite.config.ts`).
2. **P0 External Widget Config Normalization:** Fixed `public/widget/radmux-loader.js` to normalize canonical V1 fields (`widgetTitle`, `welcomeMessage`, `primaryColor`) so launcher label and ticket tab hydrate reliably.
3. **P0 Live Global Search Null Guard:** Hardened `src/App.tsx` search index against nullish customer/ticket fields.
4. **P1 Mobile Header Pill Wrapping (`390×844`):** Fixed `CustomerPortalView.tsx` handoff pill wrapping so mobile header stays crisp single-line (`56px`).
5. **P1 Notification & Onboarding DTO Alignment:** Aligned `V1NotificationDto.referenceType` in `CustomerPortalView.tsx` and `V1WidgetConfigDto.widgetTitle`/`welcomeMessage` in `BusinessOnboardingWizard.tsx`.

---

## 4. Explicit Verification Boundaries

- **Verified:** Local UI layout, RTL alignment, color contrast, interactive controls (zero dead controls across tested flows), zero console/page errors, local sandbox API wiring, and production `dist/` asset hygiene.
- **Not Verified (Environment-Blocked):** Live microphone WebAudio capture + Gemini Live audio round-trip, live Firebase Google OAuth popup/redirect, live Supabase persistence across browser reloads, and TLS cross-origin widget embedding on an external Staging domain.
