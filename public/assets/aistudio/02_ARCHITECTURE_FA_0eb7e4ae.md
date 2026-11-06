# 02 — Target Architecture: Firebase + Supabase + Vercel Serverless

## 1. Architecture style
Use a Modular Monolith deployed as stateless Node.js Serverless Functions on Vercel. Keep domain modules and use cases independent from infrastructure providers. Do not create independent microservices in the MVP. Do not run a permanently listening Express server, persistent Node process, in-memory queue or stateful worker on Vercel.

Google AI Studio Build is the authoring environment. Vercel is the deployment and backend runtime. Inspect the actual AI Studio scaffold, package manager and scripts first. Prefer React + TypeScript/Vite frontend with root `/api` Vercel Functions if that is the generated scaffold. If AI Studio generated a different supported scaffold, adapt it to Vercel without replacing the framework unnecessarily. Never deploy a long-running `app.listen()` server as if it were a serverless function.

## 2. Provider responsibility matrix
| Capability | Provider | Rule |
|---|---|---|
| User sign-in / identity | Firebase Authentication | Primary identity provider; email/password and Google sign-in initially |
| App attestation | Firebase App Check | Optional defense-in-depth; verify provider quotas and test before enforcing |
| Push notification delivery | Firebase Cloud Messaging | Optional; notification state remains in Supabase |
| Product analytics | Google Analytics for Firebase | Optional; aggregate/non-PII only |
| Domain records / CRM / events | Supabase PostgreSQL | Single source of truth |
| Files, recordings, documents | Supabase Storage | Private buckets and RLS/storage policies |
| Embeddings / vector search | Supabase Postgres + pgvector | Tenant/status/version filters enforced before retrieval |
| Realtime application updates | Supabase Realtime | Only scoped channels and subscriptions |
| Frontend hosting | Vercel | Static/React output or framework-native deployment |
| Backend/API | Vercel Node.js Functions | All privileged operations server-side |
| Scheduled jobs | Vercel Cron -> serverless handler | Durable state in Supabase; bounded batches |
| Durable queue | Supabase outbox/job tables; optionally Vercel Queues | Do not rely on beta/plan-dependent queue without verification |
| AI | Gemini APIs | Provider adapter; no permanent API secret in browser |

## 3. Services explicitly not used
Do not use Firebase Firestore, Firebase Realtime Database, Firebase Cloud Storage, Firebase Hosting, Firebase App Hosting or Firebase Cloud Functions for the MVP. Firestore may offer a no-cost quota, but it is intentionally excluded as a second system of record. All relational business data, documents, recordings, embeddings and realtime persistence belong in Supabase. Do not use Firebase Phone Auth because SMS is billed and phone linkage is not required.

## 4. Logical layers
1. Presentation: customer portal, tenant staff console, platform console.
2. Client identity: Firebase Auth SDK; Firebase ID token; optional App Check token.
3. Transport: Vercel HTTP Functions; direct Gemini Live connection with server-authorized ephemeral credentials where supported; optional Vercel WebSocket Function relay only when required and validated.
4. Identity/policy: Firebase Admin token verification, tenant membership lookup, RBAC, quota and App Check verification.
5. Application layer: tenant-aware use cases and transactions.
6. Domain layer: customers, conversations, calls, tickets, knowledge, agents, events, usage.
7. Infrastructure: Supabase PostgreSQL/Storage/Realtime/pgvector, Gemini adapters, Vercel Cron/Queues and FCM adapter.

## 5. Runtime topology
### Normal HTTP request
Browser -> Vercel Function -> verify Firebase ID token with Firebase Admin SDK -> resolve app_user and tenant membership in Supabase -> authorize use case -> access Supabase -> return response.

For user-scoped Supabase reads, Realtime and Storage access, use the Firebase ID token through Supabase's official Firebase third-party Auth integration so RLS can apply. Follow the current integration setup, including the `role: authenticated` JWT custom claim. The `service_role` key is used only by server-side Vercel functions for narrowly defined privileged workflows after explicit authorization; never expose it to the browser.

### Firebase identity provisioning
- Client signs in through Firebase Auth.
- Client obtains Firebase ID token.
- Vercel `/api/v1/identity/bootstrap` verifies the ID token using Firebase Admin SDK.
- Server ensures required custom claim `role: authenticated` exists while preserving other approved custom claims; it must not place tenant roles or tenant IDs in claims.
- Client refreshes the ID token.
- Server creates/updates the internal `app_users` record keyed by `firebase_uid`.
- Tenant membership is created by an authorized tenant-onboarding use case.

### Voice
Preferred: Vercel Function authorizes customer/tenant/quota, creates persisted call/session rows, and issues a short-lived Gemini credential/config only if supported by the selected Live API model/account. Browser connects directly to Gemini Live; permanent Gemini API key never reaches the client.

Fallback: Vercel WebSocket Function relay, subject to current platform limits, maximum function duration, cost, connection behavior and real concurrency tests. Vercel WebSocket support is currently documented as generally available (verify current docs at implementation). Do not keep correctness-critical state in a function's memory; persist session metadata in Supabase. Session resumption must not assume that a later connection lands on the same function instance.

### Background jobs
- Business transaction writes the domain change and outbox/job record in one Supabase transaction.
- Vercel Cron invokes protected `/api/internal/cron/dispatch` or a specific job handler.
- Handler claims a bounded batch using leases/`FOR UPDATE SKIP LOCKED`, processes it, and commits status/checkpoint.
- Every job has tenant context, attempt count, idempotency key, next retry time and terminal failure status.
- If Vercel Queues is enabled and appropriate for the plan, place it behind a queue adapter. Baseline correctness must not depend on optional Queues availability.
- Do not use process memory, `setInterval`, unawaited promises or an always-on worker for durable work.

## 6. Module boundaries
- identity: Firebase Auth adapter, Firebase Admin verifier, app_users mapping, identity bootstrap.
- tenants: workspace lifecycle, settings and domain routing.
- authorization: RBAC, tenant membership, policy evaluation.
- customers: profiles, contacts, tags, notes, consents and segments.
- conversations: thread lifecycle, participants and messages.
- voice: Gemini Live adapter, session lifecycle, transcripts and finalization.
- tickets: status, assignments, comments and SLA.
- knowledge: upload, extraction, versioning, chunking and indexing.
- retrieval: tenant-scoped hybrid search and evidence selection.
- ai-orchestrator: intent, context, policy, response generation.
- ai-tools: allowlisted server-side operations.
- memory: provenance-aware facts and episodic summaries.
- events: append-only events, outbox and projections.
- graph: entity relationships and timeline read models.
- analytics: tenant-safe metrics.
- usage-billing: quotas, usage ledger and subscription interfaces.
- notifications: in-app and FCM adapter.
- audit: security/admin activity.

## 7. Vercel API rules
- Use Node.js runtime for Firebase Admin SDK, provider SDKs and database operations unless a specific route has been verified with Edge runtime.
- Use small, stateless route handlers in `/api/**` for the Vite/React scaffold, or framework-native route handlers when the existing scaffold requires them.
- Keep handlers thin; call shared application services.
- Set bounded `maxDuration` per function where needed; avoid a generic large duration for every endpoint.
- Configure function region near the Supabase region.
- Use Vercel environment variables for server secrets; separate Preview/Staging/Production values.
- Verify Vercel plan limits and current pricing. Do not assume Hobby and Pro have identical function duration, Cron frequency, WebSocket or deployment features.

## 8. Data flow: customer message
1. Verify Firebase ID token and, where enabled, App Check token.
2. Resolve firebase_uid -> app_users.id.
3. Resolve tenant membership/customer relationship from Supabase; reject browser-supplied role/tenant claims.
4. Load only approved tenant policy and minimum required context.
5. Classify intent and business scope.
6. Retrieve active, published, authorized tenant knowledge.
7. Validate evidence sufficiency and source conflicts.
8. Generate answer or request allowlisted tool call.
9. Validate tool schema, tenant/customer/role access, business rules and idempotency.
10. Execute tool server-side; verify result.
11. Validate final answer against evidence/tool output.
12. Persist messages, AI trace, events and usage through transaction/outbox.

## 9. Data flow: document ingestion
Browser requests upload intent -> Vercel validates user/tenant/quota and issues private Supabase upload path -> Supabase Storage -> ingestion job row/outbox -> Vercel Cron/Queue-triggered serverless function -> file validation and extraction -> chunking -> embeddings -> pgvector + keyword index -> test queries -> admin publication. Statuses: uploaded, processing, needs_review, published, failed, archived.

## 10. Consistency and events
Use Supabase transactions for core state changes. Use Transactional Outbox for durable downstream work. Consumers are idempotent. Event log is append-only; timeline, graph and analytics are projections. A client callback is never the authoritative source of a state transition.

## 11. Architecture quality attributes
- No cross-tenant access in APIs, RLS, Storage, Realtime, vector search, cache or background jobs.
- Stateless Vercel functions; durable state in Supabase.
- Provider adapters prevent Firebase/Supabase/Gemini SDK types leaking into domain logic.
- Voice failure cannot corrupt existing chat/ticket data.
- Per-tenant quotas, rate limits and usage metering.
- Structured logs with request/trace/tenant (non-sensitive) identifiers; no secrets/audio payloads.
- Portability: app domain layer must not depend on Vercel-specific APIs.

## 12. Required ADRs
Firebase Auth + Supabase third-party JWT integration; Firebase product allowlist; Vercel serverless topology; AI Studio scaffold adaptation; Gemini Live connection pattern; Vercel Cron/Queues; recording consent/retention; data deletion; model/provider selection; multi-tenant strategy; billing and quotas.
