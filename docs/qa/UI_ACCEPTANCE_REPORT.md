# RADMUX AI — V1 UI & Visual Acceptance Report

**Execution Date:** 2026-11-21
**Verification Environment:** Local Express + Vite dev server (`http://localhost:3000`, `DISABLE_HMR=true`), Headless Chromium via `playwright-cli`
**Viewports Verified:** Desktop `1440×900` & Mobile `390×844`
**Language & Direction:** Persian (`fa-IR`, `dir="rtl"`, Vazirmatn typography)

---

## 1. Two-Application Visual & Brand Separation Verdict

| Surface | URL / Entry | Visual Theme | Status | Evidence Artifact |
| :--- | :--- | :--- | :--- | :--- |
| **Role Gateway** | `/` | Split visual identity: Dark Obsidian card for App A vs Warm Light/Teal card for App B; zero raw routes; real tenant phone & hours footer | **PASS** | `.aistudio/artifacts/computer_use/qa_gateway_desktop.png` |
| **App A — Business Login** | `/admin/login` | Dark Obsidian executive login (`#0B1120`); raw `/admin/login` route badge removed (`RADMUX AI · پنل مدیریت کسب‌وکار`) | **PASS** | Verified in Chromium Round 2A (`rawRouteLeak: false`) |
| **App A — Admin Overview & Onboarding** | `/admin/overview` | Dark Obsidian executive cockpit with 4-step Guided Business Onboarding Checklist & interactive modal wizard | **PASS** | `.aistudio/artifacts/computer_use/qa_admin_overview_desktop.png` |
| **App A — CRM CSV Import & Live Global Search** | `/admin/customers` + Topbar Search | Live backend search across customers, conversations, tickets, and KB docs; real CSV upload/paste import modal persisting customers | **PASS** | Verified in Chromium Round 2A (`hits: 1`, `consoleErrors: []`) |
| **App A — Product Health Center** | `/admin/health` | RBAC-gated engineering capability matrix (12 capabilities × 8 operational layers); **zero percentages, zero progress bars** | **PASS** | `.aistudio/artifacts/computer_use/qa_admin_health_desktop.png` |
| **App B — Customer Login** | `/portal/arasb-diesel/login` | Warm Light-first `#F8FAFC` canvas, `#FFFFFF` elevated card, `#0F766E` deep teal CTA, Google + Email + Registration + Consent checkboxes | **PASS** | Verified in Chromium Round 2B & 2C (`bg: rgb(248, 250, 252)`) |
| **App B — Customer Portal Home (Desktop)** | `/portal/arasb-diesel/home` | Warm Light `#F8FAFC` canvas, crisp white sidebar/cards, `#0F766E` teal accents, 4 KPI tiles, recent conversations & tickets, tenant phone/hours footer | **PASS** | `.aistudio/artifacts/computer_use/qa_portal_home_desktop.png` |
| **App B — Customer Portal Chat (Mobile 390×844)** | `/portal/arasb-diesel/chat` | Single-line responsive topbar, grounded AI reply + collapsible citations, fixed 5-tab mobile bottom bar (`خانه`, `گفتگو`, `صوتی`, `تیکت‌ها`, `پروفایل`), zero horizontal overflow | **PASS** | `.aistudio/artifacts/computer_use/qa_portal_chat_mobile.png` |
| **Public Website Widget (External HTML)** | `/widget-external-test.html` | Standalone zero-React HTML host embedding `/widget/radmux-loader.js` (`data-radmux-key="wdg_arasb_live_v1"`), dynamic config hydration, live AI chat & ticket submission | **PASS** | `.aistudio/artifacts/computer_use/qa_widget_external_html.png` |

---

## 2. Defects Discovered & Resolved During Visual QA Rounds

1. **P0 Runtime Defect (Live Global Search Crash):** Searching in App A's live global search threw `TypeError: Cannot read properties of undefined (reading 'toLowerCase')` when nullable customer/ticket fields (`phone`, `code`) were undefined.
   - **Fix:** Coerced all indexed fields with `String(... ?? '')` and refreshed the search index on focus in `src/App.tsx`. Re-verified in Chromium (`0` console errors, live hit returned for newly imported CRM customer `سعید کریمی`).
2. **P0 Integration Defect (External Widget Blank Launcher & Hidden Ticket Tab):** `/public/widget/radmux-loader.js` expected legacy field names (`launcherTextFa`, `welcomeMessageFa`, `primaryColorHex`, `offlineTicketFallback`), so hydrating from `/api/v1/public/widget/config` (which returns canonical V1 keys `widgetTitle`, `welcomeMessage`, `primaryColor`) overwrote the launcher label with `undefined` and hid the Ticket tab.
   - **Fix:** Added `normalizeInstallation()` in `public/widget/radmux-loader.js` supporting both canonical V1 and legacy fields. Re-verified on `/widget-external-test.html` with live launcher text, grounded AI reply, and confirmed `TKT-...` submission.
3. **P1 Copy/Polish Defect (Raw Route Leak on Business Login):** `BusinessLoginPage.tsx` displayed raw `/admin/login` in the header badge.
   - **Fix:** Replaced with Persian brand title `RADMUX AI · پنل مدیریت کسب‌وکار`. Verified `rawRouteLeak: false`.
4. **P1 Mobile Responsive Defect (3-Line Header Badge Wrap at `390×844`):** In `CustomerPortalView.tsx`, the handoff status indicator (`کارشناس متصل شد`) wrapped vertically onto three lines in the narrow mobile header.
   - **Fix:** Scoped the inline header status dot to `hidden sm:inline-flex shrink-0 whitespace-nowrap`. Re-verified clean single-line header on `390×844` with zero overflow.

---

## 3. Acceptance Checklist Summary

- **RTL & Persian Typography:** Verified `dir="rtl"` and crisp Persian alignment across Gateway, App A, App B (Desktop & Mobile), and standalone external HTML widget.
- **No Fake Progress / Percentages:** Verified on App A Product Health Center (`hasPercentSign: false`, `hasProgressBar: false`, `cardCount: 12`, `overflowX: false`).
- **Accessibility & Interactive Targets:** Native buttons/inputs/forms, `aria-label` on icon controls, `min-h-[48px]` touch targets on mobile bottom navigation bar (`data-testid="portal-mobile-bottom-nav"`).
- **Console Hygiene:** Zero uncaught exceptions or fatal console errors across all verified routes in headless Chromium.
- **Unverified Visual Items (Environment-Blocked):** Live microphone WebAudio capture & Gemini Live voice streaming audio playback require real browser microphone hardware + live `GEMINI_API_KEY` outside this headless sandbox container (`ENVIRONMENT_UNVERIFIED`).
