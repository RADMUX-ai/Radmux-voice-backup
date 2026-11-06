# 20 — Vercel Serverless Backend Pattern (Reconciled v1.1 — Batch 7)

## 1. Non-negotiable runtime rule
Every application backend endpoint is a Vercel Node.js Serverless Function. No always-on server, Express `listen()`, in-memory queue, local disk persistence or process-local tenant/session state.

## 2. Function structure
For a Vite React scaffold:
```text
api/
  health.ts
  v1/
    identity/bootstrap.ts
    identity/me.ts
    tenants/index.ts
    customers/index.ts
    voice/sessions.ts
    tickets/index.ts
    knowledge/documents.ts
  internal/
    cron/dispatch.ts
server/
  auth/firebase-admin.ts
  auth/verify-token.ts
  auth/verify-app-check.ts
  supabase/user-client.ts
  supabase/admin-client.ts
  modules/
  providers/
  jobs/
```
Use Node.js runtime for Firebase Admin and provider libraries. Keep framework-specific route handlers if the scaffold is not Vite, but retain stateless invocation semantics.

## 3. Request lifecycle
1. Parse request and enforce size/time limits.
2. Verify Firebase ID token.
3. Verify App Check token for routes where enforcement is enabled.
4. Resolve `firebase_uid` to internal `app_users` record.
5. Resolve tenant membership and permissions from Supabase.
6. Validate input with Zod.
7. Execute application use case.
8. Persist domain write + `events` (+ `outbox_events` and/or `outbox_jobs` where explicitly required by the use case) in a single transaction.
9. Return structured response with request ID.

## 4. User-scoped and privileged Supabase clients
- User-scoped client: carries Firebase ID token so Supabase RLS applies.
- Admin client: service-role key, server-only, used only for a controlled workflow after explicit authz check.
- Never import admin client into browser bundles.
- Never treat service-role access as authorization; it bypasses RLS and therefore requires explicit app-level enforcement.

## 5. Durable serverless jobs: `outbox_events` vs. `outbox_jobs` (Batch 7 Reconciliation)
To avoid conflating domain event fanout with background job execution, their responsibilities are explicitly separated:
1. **`outbox_events` (Event Fanout Table — Doc 05):**
   - Schema: `outbox_events(id, tenant_id, event_id, destination, status, attempts, next_attempt_at, created_at)`.
   - Role: Reliable delivery of append-only domain `events` to downstream read-model projections (e.g., timeline/graph edges, analytics counters).
2. **`outbox_jobs` (Leased Background Job Execution Table — Doc 20):**
   - Schema: `outbox_jobs(id, tenant_id, triggering_event_id NULL, job_type, payload_json, status, attempts, available_at, locked_until, locked_by, idempotency_key, last_error_code, created_at, completed_at)`.
   - Role: Leased execution of heavy, multi-step serverless workflows (`document-ingestion`, `summarize-conversation`, `project-events`).
3. **Explicit Enqueue Rule (No Implicit Every-Event Job Creation):**
   - **Not every domain event creates an `outbox_jobs` row.** Only application use cases that explicitly require an asynchronous background worker enqueue a row into `outbox_jobs` (optionally referencing `triggering_event_id` for auditability), or a dedicated dispatcher converts allowlisted `outbox_events` destinations into jobs. Never assume an unverified database trigger automatically duplicates every event into `outbox_jobs`.

### Cron Dispatch Lifecycle
Vercel Cron calls `/api/internal/cron/dispatch`. The handler:
- verifies `CRON_SECRET` using constant-time comparison (`crypto.timingSafeEqual`);
- claims a bounded batch from `outbox_jobs` with lease/locking (`FOR UPDATE SKIP LOCKED` setting `locked_until` and `locked_by`);
- checks tenant and `job_type`;
- processes one bounded unit;
- commits result/checkpoint and releases/renews lease;
- retries transient errors with exponential backoff (`retry_scheduled`);
- moves terminal errors to `dead_letter` state;
- exits safely before function time budget.

Do not run all document extraction, embedding, summarization and analytics in one request. Split into resumable jobs. Idempotency keys (`idempotency_key`) must protect against duplicate Cron invocations.

## 6. WebSocket/streaming
For voice, prefer direct Gemini Live with an ephemeral credential. If using Vercel WebSocket relay, set bounded duration, monitor active connections and active CPU cost, and store all reconnect state externally in Supabase. Never assume instance affinity across separate connections.

## 7. Function region and limits
- Choose Vercel function region near Supabase region.
- Configure bounded `maxDuration` by route category.
- Large uploads go directly to private Supabase Storage through short-lived signed upload paths; do not proxy large files through Vercel functions.

## 8. Failure model
- Retry only transient errors; do not retry authorization, schema validation or policy denials.
- Use request IDs, trace IDs, and idempotency keys.
- Preserve already committed conversation messages if voice/provider processing later fails.
