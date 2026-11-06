# 01 — Product Requirements Document (PRD)

## 1. Personas
### Tenant Owner
Creates the workspace, configures billing/limits, manages admins and has full tenant-level visibility.
### Tenant Admin
Manages knowledge, agents, staff, customers, tickets, integrations and operational settings according to granted permissions.
### Supervisor
Monitors conversations and tickets, reviews escalations, quality and team performance.
### Operator
Handles assigned tickets/conversations, adds internal notes and escalates issues.
### Customer
Registers/logs in, starts voice or text support, opens and tracks tickets, sees only their own data and manages consent/privacy options.
### Platform Operator (internal SaaS role)
Operates the platform across tenants with least privilege, audited break-glass access and no default access to customer content.

## 2. Critical user journeys
### J1 — Tenant onboarding
1. Owner registers.
2. Owner creates workspace (tenant).
3. Server creates owner membership transactionally.
4. Owner completes business profile, timezone, language and support settings.
5. Owner creates first AI agent and knowledge base.
6. Owner invites team members.

### J2 — Customer registration and support
1. Customer reaches a tenant-specific public entry point.
2. Customer signs up/logs in.
3. Customer sees their own support dashboard.
4. Customer starts voice call or text chat, or opens a ticket.
5. A conversation/session is created on the server.
6. AI loads only the active tenant's policies, approved knowledge and authorized customer context.
7. Conversation is logged; summary/ticket suggestion is generated after the interaction.

### J3 — Real-time voice
1. Customer grants microphone permission.
2. UI explains whether audio is recorded and obtains consent where required.
3. Server verifies auth, tenant membership/customer relationship, quota and rate limits.
4. Server issues a short-lived credential/configuration suitable for the selected Gemini Live connection pattern.
5. Browser connects through the approved Live API approach.
6. Audio, transcript and tool-call events are processed with robust reconnect/session-resumption logic.
7. Call closes; final transcript, summary, metrics and events are persisted.

### J4 — Knowledge upload
1. Authorized staff upload an allowed file or structured content.
2. Server validates file size/type, malware policy and tenant quota.
3. Document is stored privately and versioned.
4. A background job extracts text, normalizes Persian, chunks and embeds content.
5. Chunks are indexed with tenant, document version, status and access metadata.
6. Admin tests sample questions and reviews citations before publishing the version.

### J5 — Human handoff
1. AI detects unsupported, conflicting, sensitive or explicitly human-requested issue.
2. AI explains the handoff to customer.
3. A ticket/escalation is created or linked idempotently.
4. Operator receives notification and sees permitted context.
5. Operator replies; customer sees update in their portal.
6. Resolution and responsible actor are recorded.

## 3. Functional requirements
### Identity and tenant management
- FR-001: Support multiple tenants with strict logical isolation.
- FR-002: Support staff memberships and customer identities.
- FR-003: Support role and permission checks on server and database.
- FR-004: Tenant switching must revalidate membership server-side.
- FR-005: Invite, suspend and remove members with audit events.

### Customer portal
- FR-010: Persian RTL responsive dashboard.
- FR-011: Display profile, prior conversations, tickets and notifications.
- FR-012: Start/stop a voice interaction.
- FR-013: Start text chat and continue an existing conversation.
- FR-014: Create ticket and track allowed status/details.
- FR-015: Customer can manage consent/privacy requests.

### Conversations and calls
- FR-020: Every conversation has tenant_id and customer_id.
- FR-021: Calls are records under conversations; multiple calls can belong to one conversation.
- FR-022: Persist transcript segments with speaker and timestamps where available.
- FR-023: Persist call state transitions and provider correlation IDs.
- FR-024: Handle interruption, reconnect, session resumption and finalization.
- FR-025: Audio recording is off by default until consent/policy is configured; transcript retention is configurable.

### Tickets and human operations
- FR-030: Ticket lifecycle: open, in_progress, waiting_customer, escalated, resolved, closed.
- FR-031: Priority: low, normal, high, urgent.
- FR-032: Assignment to operator/team.
- FR-033: Public replies separated from internal notes.
- FR-034: Ticket history and SLA timestamps.
- FR-035: Multiple conversations can be linked to one ticket with explicit relation.

### Knowledge and AI
- FR-040: Tenant-specific knowledge bases and documents.
- FR-041: Immutable document versions and re-index workflow.
- FR-042: Hybrid semantic + keyword retrieval, tenant filters applied before result use.
- FR-043: Every business answer records source chunk/document/version references.
- FR-044: Unsupported or out-of-scope questions are refused politely in Persian.
- FR-045: Conflicting sources trigger uncertainty/escalation rather than arbitrary choice.
- FR-046: AI prompts/policies are versioned and tenant-scoped.
- FR-047: Tool calls are server-validated and permission-checked.
- FR-048: AI can suggest a ticket or summary; creating side effects requires explicit policy and idempotency.

### Events, graph and analytics
- FR-050: Important domain transitions emit append-only events.
- FR-051: Event schema includes tenant, actor, correlation, causation, event time and payload version.
- FR-052: Outbox pattern is used for reliable async processing.
- FR-053: Customer timeline and graph are derived from tenant-scoped relationships.
- FR-054: Analytics respect tenant and role boundaries.

### AI quality and usage
- FR-060: Record model/provider, model version, prompt version, latency, token/audio usage if provider exposes it, tool calls and validation outcome.
- FR-061: Track tenant quota and usage with idempotent usage records.
- FR-062: Provide admin feedback/reporting for bad, unsupported or incomplete answers.
- FR-063: Maintain a regression dataset of approved Persian Q&A and adversarial cases.

## 4. Non-functional requirements
- Security: tenant isolation, least privilege, private storage, no secrets in browser.
- Reliability: retries with bounded backoff, idempotency keys, transactional outbox.
- Performance: measure p50/p95 for API, retrieval and first audio response; do not invent targets before baseline. Set targets after pilot measurements.
- Accessibility: keyboard support, labels, contrast, focus state and screen-reader semantics.
- Internationalization: `fa-IR` first; store timestamps in UTC; display tenant timezone.
- Observability: structured logs, trace/correlation IDs, health checks and alertable errors.
- Maintainability: typed contracts, migrations, tests, ADRs and module boundaries.
- Privacy: data minimization, retention and deletion workflows.

## 5. MVP acceptance criteria
MVP must demonstrate end-to-end tenant onboarding, customer login, document upload/processing, tenant-scoped RAG, Persian chat, real Gemini Live voice in a permitted account, call transcript/summary, ticket creation/assignment, timeline and negative cross-tenant access tests. All of these require evidence recorded in the phase report.

## Provider-specific non-functional requirements
- Login uses Firebase Authentication email/password and Google sign-in; no SMS/Phone Auth.
- All privileged API and background processing executes through Vercel Node.js Serverless Functions.
- Supabase PostgreSQL/Storage/pgvector/Reatime (where required) are the only product persistence services.
- Firebase optional services (App Check, FCM, Analytics) must not become the source of truth.
- No Firebase paid compute/database/storage/hosting service may be enabled without explicit approval.
