# RADMUX AI — Evidence-Based Feature Matrix

Every capability in the RADMUX dual-portal platform is classified using strict engineering evidence:
- **`LIVE`**: Implemented end-to-end, backed by persistent repository/API routes, and verified by automated tests.
- **`PARTIAL`**: Core architecture and fallback/relay mode are implemented and tested, but full cloud provider mode requires external production credentials (`GEMINI_API_KEY`, live Supabase service role).
- **`DEMO`**: UI preview fixtures only (explicitly gated behind development mode).
- **`BLOCKED`**: Blocked by an external dependency.
- **`NOT_BUILT`**: Out of V1 scope.

| ID | Domain | Capability | Status (Sandbox / Live DB) | Verification Evidence |
|---|---|---|---|---|
| `cap-firebase-auth-bootstrap` | Auth & Tenancy | Firebase Auth + 5-Step Identity Bootstrap & Custom Claims | `LIVE` | `src/auth/identity-bootstrap.test.ts`, `api/v1/identity/bootstrap.ts` |
| `cap-tenant-rls-isolation` | Auth & Tenancy | Multi-Tenant PostgreSQL RLS & Fail-Closed User-Scoped PostgREST | `LIVE` | `supabase/migrations/20261115000000_*.sql`, `supabase/migrations/20261115020000_*.sql`, `server/v1/domain-repository.ts` |
| `cap-admin-overview-metrics` | Admin Workspace | Overview Dashboard & Operational KPIs | `LIVE` | `GET /api/v1/dashboard/metrics`, `src/features/dashboard/OverviewSection.tsx` |
| `cap-admin-conversations-inbox` | Admin Workspace | 3-Pane Omnichannel Conversations Inbox & Human Handoff | `LIVE` | `GET/POST/PATCH /api/v1/conversations`, `POST /api/v1/conversations/messages` |
| `cap-admin-crm-customers` | Admin Workspace | Customer CRM & Verified Memory Store | `LIVE` | `GET/POST/PATCH /api/v1/customers`, `src/features/customers/CustomersCrmSection.tsx` |
| `cap-admin-tickets-lifecycle` | Admin Workspace | 7-Status Ticket Management & Internal/Public Event Timeline | `LIVE` | `GET/POST/PATCH /api/v1/tickets`, `src/features/tickets/TicketsManagementSection.tsx` |
| `cap-admin-team-rbac` | Admin Workspace | 6-Role RBAC & Team Membership Lifecycle | `LIVE` | `GET/POST/PATCH /api/v1/team/memberships`, `GET/PUT /api/v1/settings/workspace` |
| `cap-admin-notifications` | Admin Workspace | Operator Notification Center | `LIVE` | `GET/PATCH /api/v1/notifications`, `public.notifications` |
| `cap-rag-ingestion-storage` | AI, RAG & Voice | Multi-Format Knowledge Ingestion, Checksum Deduplication & Fail-Closed Storage Upload | `LIVE` | `POST /api/v1/knowledge/ingest`, `server/v1/rag-pipeline.ts` (`ERR_STORAGE_UPLOAD_FAILED`) |
| `cap-ai-orchestrator-grounding` | AI, RAG & Voice | Grounded AI Orchestrator, Price Disclosure Guardrail & Prompt Versioning | `LIVE` (with `GEMINI_API_KEY`) / `PARTIAL` (Deterministic Grounded Policy fallback) | `POST /api/v1/assistant/respond`, `GET /api/v1/assistant/versions`, `POST /api/v1/assistant/versions/rollback` |
| `cap-voice-session-relay` | AI, RAG & Voice | Web Voice Support Console & Transcript Persistence | `PARTIAL` (Text-Relay active; WebRTC ephemeral audio requires Gemini Live WebSocket token) | `GET/POST /api/v1/voice/sessions`, `POST /api/v1/voice/turns` |
| `cap-embeddable-widget-cors` | Widget & Channels | Embeddable Website Widget Loader (`radmux-loader.js`), Origin Allowlist & CORS Preflight | `LIVE` | `public/widget/radmux-loader.js`, `OPTIONS/GET /api/v1/public/widget/config`, `POST /api/v1/public/widget/session` |
| `cap-portal-auth-overview` | Customer Portal | Customer Portal Identity Association & Personal Dashboard | `LIVE` | `GET /api/v1/portal/me`, `PATCH /api/v1/portal/profile`, `public.customer_portal_accounts` |
| `cap-portal-ai-conversations` | Customer Portal | Customer Portal AI Chat, Conversation History & Internal Note Sanitization | `LIVE` | `GET/POST/PATCH /api/v1/portal/conversations`, `sanitizeConversationForCustomerPortal()` |
| `cap-portal-tickets` | Customer Portal | Customer Portal Ticket Creation, Public Replies & Internal Comment Sanitization | `LIVE` | `GET/POST /api/v1/portal/tickets`, `POST /api/v1/portal/tickets/reply`, `sanitizeTicketForCustomerPortal()` |
| `cap-portal-voice-notifications` | Customer Portal | Customer Portal Voice Support & Personal Notifications | `LIVE` | `GET/POST /api/v1/portal/voice/sessions`, `GET/PATCH /api/v1/portal/notifications` |
