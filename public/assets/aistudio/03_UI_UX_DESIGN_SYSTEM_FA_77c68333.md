# 03 — UI/UX and Visual Design System

## 1. Design direction
Create a polished, premium, restrained B2B SaaS interface. The product should feel like a dependable enterprise operations console, not a generic chatbot landing page. Use a clean visual hierarchy, generous spacing, restrained motion and clear data density.

### Visual tokens
- Primary: deep navy/blue family; one vivid blue accent for primary actions.
- Neutrals: cool gray/slate surfaces with carefully tuned borders.
- Status colors: success green, warning amber, danger red, info blue; never rely on color alone.
- Surfaces: white/off-white for default light theme; optional dark admin theme only if implemented consistently.
- Radius: cards 14–18px; controls 9–12px; pills fully rounded only for compact statuses.
- Shadows: subtle and rare; prefer borders and spacing.
- Typography: Persian-friendly font with proper Arabic/Persian glyph shaping; use a locally available licensed font or system fallback. Do not download or redistribute unlicensed font files.

## 2. RTL requirements
- Set `dir="rtl"` and `lang="fa"` at document/root layout.
- Use logical CSS properties (`margin-inline`, `padding-inline`, `inset-inline`) rather than left/right assumptions.
- Keep numeric IDs, UUIDs, email addresses, URLs, code and timestamps in isolated LTR spans.
- Check icon direction for arrows, breadcrumbs and progression; not every icon should be mirrored.
- Test mixed Persian/English strings, Persian digits vs Latin digits, dates, prices, tables, charts and form validation.
- Do not use CSS transforms as a substitute for true RTL layout.

## 3. Main application shells
### Customer portal
- Responsive top bar with brand, workspace identity and account menu.
- Home page with a clear primary action: “تماس با پشتیبان هوشمند”.
- Secondary actions: “گفت‌وگوی متنی”، “ثبت تیکت”.
- Customer overview: open tickets, recent conversations, notifications and recent activity.
- Voice room: connection state, mic status, elapsed time, waveform/level indicator, live transcript, end-call action, privacy/recording notice and fallback path.
- Conversation history with readable speaker separation and timestamps.
- Ticket list/detail with status, priority, public messages and timeline.

### Tenant admin workspace
- Collapsible RTL-aware sidebar.
- Workspace switcher and role-aware navigation.
- Overview: customers, calls, conversations, open tickets, resolution trends, AI quality, usage and alerts.
- Customers: searchable table and customer detail with profile, timeline, tickets, calls, memories and authorized notes.
- Calls: list, filters, call details, transcript, summary, source references, tool events and recording state.
- Tickets: queue/kanban or table, assignment, priority, SLA and escalation.
- Knowledge center: document upload, version status, categories, chunk preview, test questions, publish/archive.
- AI control center: agent profile, scope, instruction versions, tool permissions, handoff rules, voice config, evaluation set.
- Event intelligence: timeline plus interactive graph with filters and node details.
- Team/roles, audit, settings and usage.

## 4. Page layout rules
- Use a consistent 12-column desktop grid and responsive collapse; avoid horizontal overflow.
- Data tables must support loading, empty, error, pagination and filter states.
- Every form must have labels, validation messages, pending state and success/error feedback.
- Destructive actions require confirmation and explain their scope.
- Do not use fake metrics in production screens. Use empty states or clearly labeled demo fixtures.
- Every chart must include title, timeframe, legend and accessible text summary.

## 5. Voice room interaction states
`idle -> requesting_permission -> connecting -> listening -> speaking -> reconnecting -> ending -> completed | failed`.
- Show text state, not just an animated circle.
- Distinguish microphone permission denial from provider/network failure.
- Provide mute/unmute and end call.
- Avoid false “connected” state until connection is confirmed.
- Indicate audio recording status and consent.
- Preserve the final transcript/summary state even if the audio connection fails after partial interaction.

## 6. Motion principles
- Use subtle 150–250ms transitions for hover, focus, drawer and state changes.
- Avoid animations that block task completion or distract from operational data.
- Respect `prefers-reduced-motion`.
- Voice waveform animation must be driven by real audio level or clearly marked as decorative; never fake real-time activity.

## 7. Responsive breakpoints
Use sensible content-driven breakpoints. Mobile must support core customer tasks: login, voice call, chat and ticket tracking. Admin data tables can become stacked rows/cards on narrow screens. Graph view may use horizontal pan/zoom with an accessible list alternative.

## 8. Accessibility
Target WCAG 2.2 AA where practical: keyboard navigation, visible focus, semantics, contrast, field labels, status announcements, no color-only signal, screen-reader names for icon buttons and reduced-motion support.

## 9. Required design states
For every screen implement: loading, empty, success, error, permission-denied, offline/degraded and not-authorized states where relevant.

## 10. Suggested component inventory
AppShell, TenantSwitcher, SidebarNav, PageHeader, StatCard, FilterBar, DataTable, StatusBadge, EmptyState, ErrorState, ConfirmDialog, CustomerIdentityCard, Timeline, CallStatusPanel, VoiceWaveform, TranscriptPanel, MessageComposer, TicketBoard, TicketDetail, KnowledgeUploader, DocumentVersionList, RetrievalTestPanel, AgentSettingsForm, SourceCitationList, EventGraph, UsageMeter, AuditLogTable.
