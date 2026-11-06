# 20 — Vercel Serverless Backend Pattern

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
8. Persist domain write + event/outbox in transaction where appropriate.
9. Return structured response with request ID.

## 4. User-scoped and privileged Supabase clients
- User-scoped client: carries Firebase ID token so Supabase RLS applies.
- Admin client: service-role key, server-only, used only for a controlled workflow after explicit authz check.
- Never import admin client into browser bundles.
- Never treat service-role access as authorization; it bypasses RLS and therefore requires explicit app-level enforcement.

## 5. Durable serverless jobs
Use an `outbox_jobs` table with `id`, `tenant_id`, `job_type`, `payload`, `status`, `attempts`, `available_at`, `locked_until`, `locked_by`, `idempotency_key`, `last_error_code`, `created_at`, `completed_at`.

Vercel Cron calls an internal dispatch Function. The handler:
- verifies `CRON_SECRET` using constant-time comparison;
- claims a bounded batch with lease/locking (e.g. SQL RPC using `FOR UPDATE SKIP LOCKED`);
- checks tenant and job type;
- processes one bounded unit;
- commits result/checkpoint and releases/renews lease;
- retries transient errors with backoff;
- moves terminal errors to `dead_letter` state;
- exits before function time budget.

Do not run all document extraction, embedding, summarization and analytics in one request. Split into resumable jobs. Idempotency must protect duplicate Cron invocations.

Vercel Queues can be placed behind an adapter if current availability, stability, pricing and plan support are verified. Supabase outbox remains durable truth even if queue delivery is used.

## 6. WebSocket/streaming
Vercel WebSocket support and plan limits are time-sensitive. For voice, prefer direct Gemini Live with an ephemeral credential. If using Vercel WebSocket relay, set bounded duration, monitor active connections and active CPU cost, and store all reconnect state externally. Never assume instance affinity across separate connections.

## 7. Function region and limits
- Choose Vercel function region near Supabase region.
- Configure bounded `maxDuration` by route category.
- Check the account's current plan limits before using long-running functions or high-frequency Cron.
- Large uploads should go directly to private Supabase Storage through short-lived signed upload paths; do not proxy large files through Vercel functions unnecessarily.
- Large ingestion jobs must checkpoint and continue in a later invocation.

## 8. Failure model
- Retry only transient errors.
- Do not retry authorization, schema validation or policy denials.
- Use request IDs and trace IDs.
- Avoid double writes with idempotency keys.
- Return explicit `503/429/504` where appropriate.
- Preserve already committed conversation messages if voice/provider processing later fails.
