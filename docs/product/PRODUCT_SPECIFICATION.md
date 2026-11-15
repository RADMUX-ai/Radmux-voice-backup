# RADMUX AI Support & Sales OS — Product Specification

**Repository:** `RADMUX-ai/Radmux-voice-backup`  
**First Commercial Tenant:** ARASB Diesel (`arasb-diesel`)  
**Product Architecture:** Dual-Portal Multi-Tenant SaaS (Application A + Application B + Embeddable Website Widget)

---

## 1. Executive Summary

RADMUX AI Support & Sales OS is a multi-tenant AI-native customer operations, sales enablement, knowledge retrieval (RAG), and omnichannel support platform built for Persian/RTL enterprise workflows. It combines:

1. **Application A — Business Admin & Operator Workspace (`/`):** The internal multi-role SaaS command center for Tenant Owners, Tenant Admins, Sales Managers, Support Agents, and Viewers.
2. **Application B — Customer Portal (`/portal` / `?surface=customer_portal`):** A dedicated, customer-scoped digital service portal where end customers authenticate, converse with the grounded AI assistant, initiate web voice support calls, track their conversations, create and reply to support tickets, receive notifications, and manage privacy/consent preferences.
3. **Public Embeddable Website Widget (`/widget/radmux-loader.js`):** A self-contained JavaScript widget embedded on tenant websites (e.g., `arasbdiesel.com`) with strict HTTP `Origin` allowlist validation, CORS preflight support, session token lifecycle (`wsession_*`), grounded AI responses, and ticket fallback.

---

## 2. Application A — Business Admin & Operator Workspace

| Module | Route / Nav Key | Primary Capabilities |
|---|---|---|
| Overview & Analytics | `overview` | Live operational KPIs (`/api/v1/dashboard/metrics`), conversation volume, AI resolution rate, ticket distribution, SLA monitoring |
| Conversations Inbox | `conversations` | 3-pane RTL omnichannel inbox (`web_chat`, `voice_call`, `portal_ticket`), public customer replies vs confidential internal operator notes, human handoff assignment |
| Customer CRM | `customers` | Fleet & individual buyer profiles, lead stages, verified customer memories (`customer_memories`), activity timeline |
| Ticket Management | `tickets` | 7-status ticket lifecycle (`new`, `open`, `in_progress`, `waiting_customer`, `escalated`, `resolved`, `closed`), SLA due dates, public vs internal event timeline |
| Knowledge Base (RAG) | `knowledge` | Multi-format ingestion (`PDF`, `DOCX`, `CSV`, `TXT`, `MD`), SHA-256 deduplication, private Supabase Storage upload, semantic + lexical retrieval |
| AI Assistant Control | `assistant` | System instruction editor, strict grounding & price disclosure policy (`strict_verification_first`), prompt version history (`assistant_prompt_versions`), rollback, live orchestration playground |
| Website Widget | `widget` | Domain allowlist management, visual customization, embed code generator (`/widget/radmux-loader.js`), live interactive simulator, session revocation |
| Voice Operations | `voice` | Browser voice console, live transcript & entity extraction, honest capability reporting (`LIVE` vs `PARTIAL` text-relay) |
| Team & RBAC | `team` | 6 canonical roles, member invitations, status updates (`active`, `invited`, `suspended`), role assignment |
| Workspace Settings | `settings` | Tenant branding, working hours, primary domain, support contact configuration |
| Product Health Center | `health` | Evidence-based readiness matrix (`/api/v1/health/product-readiness`) classifying all 16 product capabilities into `LIVE`, `PARTIAL`, `DEMO`, `BLOCKED`, or `NOT_BUILT` |
| Identity & Diagnostics | `identity` | Firebase Auth sign-in, 5-step `/api/v1/identity/bootstrap` + `/api/v1/identity/me` handshake, live Supabase PostgreSQL RLS probe |

---

## 3. Application B — Customer Portal (`/portal/*`)

| View / Tab | API Endpoints | Customer-Scoped Guarantees |
|---|---|---|
| Portal Home (`home`) | `GET /api/v1/portal/me` | Displays only the authenticated customer's active conversation count, open/resolved tickets, unread notifications, and verified commercial profile |
| AI Support (`ai_chat`) | `POST /api/v1/portal/conversations`, `POST /api/v1/portal/conversations/messages`, `PATCH /api/v1/portal/conversations` | Grounded AI answers with citations (`[DOC-ARASB-*]`), one-click human specialist handoff request, one-click ticket creation |
| Voice Support (`voice`) | `GET/POST /api/v1/portal/voice/sessions`, `POST /api/v1/portal/voice/turns` | Customer-scoped browser voice sessions with live transcript and grounded citations |
| My Conversations (`conversations`) | `GET /api/v1/portal/conversations` | Full personal conversation history; `sanitizeConversationForCustomerPortal` strips all `isInternalNote=true` and `system_note` messages |
| My Tickets (`tickets`) | `GET/POST /api/v1/portal/tickets`, `POST /api/v1/portal/tickets/reply` | Personal ticket creation, status tracking, and public reply/reopen; `sanitizeTicketForCustomerPortal` strips all `internal_comment` events |
| Notifications (`notifications`) | `GET/PATCH /api/v1/portal/notifications` | Customer-scoped notifications for operator replies and ticket status changes |
| Profile & Consent (`profile`) | `PATCH /api/v1/portal/profile` | Editable contact details, notification preferences, and AI/Voice transcript storage consent |
