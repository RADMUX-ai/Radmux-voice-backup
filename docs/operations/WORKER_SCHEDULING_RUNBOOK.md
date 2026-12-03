# RADMUX AI — Production Worker Scheduling & Operations Runbook

# 0.2 Live Reconciliation — 2026-12-03: Scheduler Transport Incident

This section records the incident and its verified resolution. The earlier 2026-12-01 successful scheduler observations remain historical and must not be used as evidence for the later 2026-12-03 transport failure.

### Application release

- PR #64 (Text/Live dated-commercial evidence parity) merged as `519fa08b9ccdc0778cb6543bc3e34b47e5c27ef1` on 2026-12-03.
- Vercel Production deployment `dpl_GALtY5iNnvUC1orjAXgpADmULQxT` is `READY` on that exact SHA. The canonical alias `radmux-voice-backup.vercel.app` is attached to this deployment.
- Git-based Vercel auto-deployment is disabled. A merge does not automatically update the Production alias; deployment must be explicitly created and verified.
- PR #65 (Cloudflare Worker scheduler safe diagnostics) merged as `61fa4854dfd15a232ee14ffbbf3e89950cf1153e` after Verify, UI Acceptance and WebKit/Safari CI all passed.

### Scheduler incident and resolution

- Cloudflare Worker: `radmux-worker-scheduler`.
- Cron Trigger `* * * * *` invokes bounded webhook dispatch (maximum 25 deliveries).
- Cron Trigger `*/2 * * * *` invokes bounded privacy deletion (maximum 10 jobs).
- Before the Worker update, both triggers repeatedly emitted `ok=false`, `reason=upstream_request_failed`.
- PR #65 changed fetch redirects to `manual`, explicitly rejects 3xx responses without following them, and logs only allow-listed fetch error names/cause codes or redirect status/hostname. Raw errors, request URLs, response bodies, customer data and secrets are not logged.
- The merged Worker source from commit `61fa4854dfd15a232ee14ffbbf3e89950cf1153e` was deployed to Cloudflare on 2026-12-03. The resulting deployment/version is `d8eae4ab-f4ce-445b-bc20-ce970fe305eb` / `2a2b7706-dd67-40d9-b902-b505af8a52df` at 100% traffic.

### Post-deployment verification

Two actual scheduled invocations after the Worker deployment were observed:

| Job | HTTP | Result | Duration | Processed | Success counter | Failed |
|---|---:|---|---:|---:|---:|---:|
| Webhook | 200 | `ok=true` | 423 ms | 0 | delivered 0 | 0 |
| Privacy deletion | 200 | `ok=true` | 1,588 ms | 0 | completed 0 | 0 |

- Vercel Runtime Logs also recorded `POST /api/v1/internal/workers/privacy-deletions` against the new Production deployment.
- Read-back confirmed the Cloudflare `RADMUX_WORKER_SECRET` binding remains a `secret_text` binding. Its value was not read or changed.
- Read-back confirmed both Cron schedules are unchanged and remain registered.
- Worker Observability remains enabled; logs and invocation logs persist; query-string redaction remains enabled; traces remain disabled.
- Production queue read-back: `private.privacy_deletion_jobs` has 0 pending/processing and 0 failed; `private.webhook_outbox_deliveries` has 0 pending/processing and 0 failed.
- No synthetic webhook or privacy deletion record was inserted into Production.

**Operational classification:** The observed Cloudflare-to-Vercel transport and worker-secret authentication path is restored for both scheduled endpoints. This is not evidence of actual webhook delivery or privacy deletion, because there were no eligible jobs in either Production queue during the verification. Actual non-empty queue processing remains unverified and must be exercised in an isolated staging environment with synthetic records before claiming full end-to-end completion.

### Remaining operational gates

- [ ] Execute one non-empty webhook-outbox delivery test in isolated staging and verify retry/idempotency/dead-letter handling.
- [ ] Execute one synthetic privacy deletion in isolated staging and verify Firebase deletion, Storage cleanup, PostgreSQL redaction, and audit evidence.
- [ ] Register a Firebase App Check provider and production Web App site key before setting `FIREBASE_APP_CHECK_ENFORCED=true`; enforcement currently remains off to avoid locking out users.
- [ ] Resolve the Arasb support backlog with an active human operator: the audited tenant has one active owner membership and no active operator/support-agent membership; 10 urgent tickets are unassigned and 10 high-urgency handoffs are unclaimed.
- [ ] Perform a real logged-in browser/microphone acceptance for Gemini Live; automated WebKit registration acceptance is not a substitute for real microphone/provider acceptance.

---
## 0.1 Live Reconciliation — 2026-12-01 (supersedes stale 2026-11-25 status below)

This dated reconciliation supersedes the older "not yet operational / no external scheduler verified" statements in Sections 0 and 1. The 2026-11-25 details remain historical and must not be used as today's Production state.

### Live application and database

- The current audited Supabase Production project is `elsnfkftiyxutdcsswee`, PostgreSQL 17.11.
- The latest Production migration inventory observed on 2026-12-01 had 31 applied migrations and 0 pending migrations. Reconcile again before any future migration change.
- The Vercel Production alias is `https://radmux-voice-backup.vercel.app`; the inspected deployment was READY on application code SHA `a91041facbeabc37f7c5b47e70e3408aba6ea6a9`.
- The Cloudflare Worker `radmux-worker-scheduler` is deployed. The observed deployed version ID was `dc449180-c222-4f97-a51c-255c5664bda6`.

### Scheduler and HTTP execution evidence

The Cloudflare Cron configuration was read directly and contains:

- `* * * * *` → `POST /api/v1/internal/workers/webhooks`, bounded to 25 deliveries per invocation.
- `*/2 * * * *` → `POST /api/v1/internal/workers/privacy-deletions`, bounded to 10 jobs per invocation.

Cloudflare Workers Observability query for the 24-hour window ending 2026-12-01 returned 208 actual scheduled invocation events:

- 138 `webhook_worker_invocation` events, all HTTP 200.
- 70 `privacy_worker_invocation` events, all HTTP 200.
- All observed events had `failed=0`.
- All returned batches had `processed=0`; `delivered=0` and `completed=0` respectively.

**Operational classification:** Cron scheduling, Worker execution, Worker-secret authentication and HTTP transport to Vercel are VERIFIED. Actual outbox delivery, privacy deletion, lease progression, retry/backoff, dead-letter behavior, Firebase deletion, Storage cleanup and PostgreSQL redaction are NOT YET VERIFIED because the queues were empty throughout the observed window. No synthetic deletion job was enqueued in Production.

### Worker observability privacy control

On 2026-12-01, Cloudflare Worker script settings were changed and read back:

- `observability.enabled=true`
- `logs.enabled=true`
- `logs.invocation_logs=true`
- `redact_query_string=true`
- `traces.enabled=false` (unchanged)

The currently deployed Worker source was also inspected. It logs `responsePreview: body.slice(0, 500)`, which can expose upstream payload content. Query-string redaction does not sanitize response bodies. The version-controlled source introduced under `workers/radmux-worker-scheduler/` removes response previews and only emits allow-listed event name, HTTP status, duration and bounded counters. It must not be treated as deployed until its PR is reviewed, merged and the Cloudflare Worker version is updated and read back.

### Current Worker readiness

- The application endpoints are deployed and the external Cron calls are succeeding.
- The outbox and privacy queues were empty during the evidence window, so the end-to-end job state machines still require synthetic tests in an isolated environment.
- Do not create privacy deletion jobs or trigger destructive cleanup against Production merely to obtain a non-zero metric.
- The Cloudflare secret must remain in the Cloudflare secret store and Vercel server-only environment. Never write it into Git, Wrangler config, logs, tickets or Notion.
- Do not mark the Worker fully operational for business processing until a controlled outbox dispatch and a controlled privacy deletion lifecycle have each passed, including retries, lease recovery, audit trail and zero-residual verification.

### Follow-up items

- [ ] Merge the version-controlled scheduler source and CI tests after all checks pass.
- [ ] Deploy the reviewed source to Cloudflare without changing existing secret bindings or schedules.
- [ ] Confirm the new Worker version is active and verify new logs contain no response body/PII.
- [ ] In an isolated environment, verify a signed webhook delivery, retry/backoff and terminal failure/dead-letter behavior.
- [ ] In an isolated environment, verify privacy deletion stages using a synthetic customer, including Firebase/Auth rules, Storage residual check, database redaction and idempotent retry.
- [ ] Reconcile the Vercel diagnostics snapshot so its scheduler status reflects actual 2026-12-01 evidence without overstating empty-queue processing.

---


## 0. Latest Production Reconciliation — 2026-11-25

This section supersedes earlier migration-count statements in this runbook.

- The target `elsnfkftiyxutdcsswee` is the owner-confirmed Production database.
- The live migration inventory is 26 local files, 20 remote records, 12 history mappings and exactly 6 genuinely pending local migrations.
- The local migrations `20261119030000`, `20261119040000` and `20261119050000` are already represented in Production under remote versions `20261125085333`, `20261125085352` and `20261125085415`. Never replay those SQL files.
- `private.privacy_deletion_jobs`, `private.quota_reservations` and `private.webhook_outbox_deliveries` exist. Their current RLS flags are disabled; the final private operational table hardening migration is still pending.
- `pg_cron` is not installed. The Vercel Production environment now contains sensitive server-only `RADMUX_WORKER_SECRET`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`, and `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` variables (provisioned 2026-11-25; values are not disclosed). `CRON_SECRET` is not configured because `RADMUX_WORKER_SECRET` is the preferred shared worker credential. No external scheduler execution was verified.
- The Vercel Production deployment is still on commit `4ee893b63db0c197744761f428c7db79168f1099`; current `main` is not deployed. Worker endpoints must remain non-operational until the current application, routes, server-only secrets, scheduler, required migrations and end-to-end delivery checks are verified.

See `docs/operations/CLOUD_READINESS_REPORT.md` and `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md` for the full live snapshot. Do not rely on earlier five- or eight-pending-migration inventories.

## 1. Operational Status (Honest Readiness Statement)

**CURRENT STATUS: NOT YET OPERATIONAL IN PRODUCTION (`PENDING DEPLOYMENT & SCHEDULER CONFIGURATION`).**

Although the worker endpoints, lease-locked PostgreSQL RPCs, retry/backoff state machines, and unit/SQL contract tests are implemented in code, **background workers are NOT running in production** until ALL four prerequisites below are completed and observed live:

1. **Database migration prerequisites:** The first three Worker/queue migrations (`20261119030000_privacy_deletion_worker_rpcs.sql`, `20261119040000_atomic_subscription_quota_reservations.sql`, `20261119050000_webhook_event_outbox_dispatcher.sql`) are now present in Production under Supabase-generated remote versions and must NOT be re-applied. Six local migrations remain genuinely pending (`20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, `20261123010000`, `20261125090000`). Reconcile the 12 timestamp mappings and require the dry-run to propose exactly those six using `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`; obtain a verified backup/restore and explicit Production release approval before any migration push.
2. **Vercel routing & deployment enabled:** The current `main` `vercel.json` already includes `internal` in the `/api/v1/:domain(...)/:path*` allowlist and rewrites it to `/api/v1/router`. This route configuration is not live until the current `main` is deployed; Production still runs commit `4ee893b63db0c197744761f428c7db79168f1099`. Keep workers disabled until that deployment is inspected and the route is smoke-tested.
3. **Server-only worker secret provisioned:** `RADMUX_WORKER_SECRET` is now configured as a sensitive, Production-only Vercel environment variable. The same secret must be configured directly in the external scheduler's secret store before scheduling; do not copy it into source, logs, or chat.
4. **External scheduler configured & observed:** An external cron/scheduler must invoke both endpoints on schedule and be verified via live `200 OK` responses, database lease progression, and dead-letter alerting tests.

---

## 2. Worker Endpoints & Contracts

Both worker endpoints are handled in `server/v1/api-router.ts` and are **server-to-server internal endpoints only**.

### 2.1 Privacy Deletion Worker

- **Method & Path:** `POST /api/v1/internal/workers/privacy-deletions`
- **Backing RPCs (`private.privacy_deletion_jobs`):**
  - `public.radmux_claim_privacy_deletion_job(p_worker_id, p_lease_seconds)` (`FOR UPDATE SKIP LOCKED`)
  - `public.radmux_record_privacy_deletion_stage(p_job_id, p_stage, p_details)`
  - `public.radmux_complete_privacy_deletion_job(p_job_id, p_worker_id, p_summary)`
  - `public.radmux_fail_privacy_deletion_job(p_job_id, p_error_code, p_error_message, p_backoff_seconds)`
- **Stages enforced before DB redaction & completion:**
  1. **Firebase Auth stage:** Deletes the Firebase Auth user via Identity Toolkit `accounts:delete` **only** when `firebase_delete_allowed = true` (i.e., the `firebase_uid` is not linked to any active account in another tenant or any active operator membership). If shared across tenants/operators, detaches only the requesting tenant's customer account (`action: 'detached_tenant_only'`) without deleting the global Firebase identity.
  2. **Storage cleanup stage:** Paginates completely through `portal-attachments` under `<tenantId>/<customerId>/` (and legacy `<tenantId>/customers/<customerId>/`), enforces explicit depth (`maxDepth = 12`) and object count (`maxObjects = 5000`) safety caps, deletes in batches of 100, and verifies zero residual objects before recording `storage_cleaned`. Any limit overflow (`STORAGE_CLEANUP_LIMIT_EXCEEDED`), pagination error, or residual file (`STORAGE_CLEANUP_INCOMPLETE`) fails closed and never marks `storage_cleaned`.
  3. **Atomic PostgreSQL redaction & completion:** Redacts all 14 customer-linked PII tables (`customers`, `customer_memories`, `customer_portal_accounts`, `customer_claim_invitations`, `conversations` including `tags`, `messages`, `conversation_notes`, `conversation_assignments`, `widget_sessions`, `tickets`, `ticket_events`, verified-ownership-only `voice_sessions`, customer and referenced operator `notifications`, and all `data_privacy_requests` for that customer), purges cached spoken-turn payloads in `private.voice_turn_idempotency` for redacted voice sessions, atomically scrubs raw `firebase_uid = NULL` on the completed `private.privacy_deletion_jobs` row, flags any ambiguous unowned legacy voice sessions for operator review without deleting another customer's sessions, and writes a zero-PII append-only `audit_logs` entry.
- **Request body (JSON, optional):**
  ```json
  {
    "maxJobs": 10,
    "workerId": "scheduler-privacy-us-east-1"
  }
  ```

### 2.2 Durable Webhook Outbox Dispatcher

- **Method & Path:** `POST /api/v1/internal/workers/webhooks`
- **Backing RPCs (`private.webhook_outbox_deliveries`):**
  - Populated transactionally by PostgreSQL `AFTER INSERT OR UPDATE` triggers on `customers`, `conversations`, `messages`, `tickets`, and `data_privacy_requests`, and idempotently via `public.radmux_enqueue_webhook_event(...)`.
  - `public.radmux_claim_webhook_delivery(p_worker_id, p_lease_seconds)` (`FOR UPDATE SKIP LOCKED`)
  - `public.radmux_complete_webhook_delivery(p_delivery_id, p_worker_id, p_succeeded, p_response_status, p_response_body_excerpt, p_error_message, p_retry_delay_seconds)`
- **Security guarantees:**
  - Rejects legacy unencrypted endpoints (`secret_rotation_required = true`).
  - Decrypts per-endpoint HMAC signing secret server-side using `RADMUX_WEBHOOK_ENCRYPTION_KEY`, signs payloads with `X-Radmux-Signature-256` (`sha256=<hex>`), `X-Radmux-Timestamp`, `X-Radmux-Event`, and `X-Radmux-Delivery-Id`.
  - Enforces SSRF egress protection (HTTPS only in production; blocks loopback, RFC1918 private networks, IPv6 unique-local/link-local, and cloud metadata IPs).
  - Never enqueues or delivers internal operator notes (`is_internal_note = true` or `sender_type = 'system_note'`).
- **Request body (JSON, optional):**
  ```json
  {
    "maxDeliveries": 25,
    "workerId": "scheduler-webhooks-us-east-1"
  }
  ```

---

## 3. Authentication & Secret Governance

1. **Required server environment variables:**
   - `RADMUX_WORKER_SECRET` — dedicated high-entropy secret (minimum 32 random bytes, hex or base64url) for internal worker invocations.
   - `CRON_SECRET` — optional fallback supported by Vercel Cron Jobs (`Authorization: Bearer <CRON_SECRET>`).
   - Supporting worker secrets already required server-side: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`.
2. **Accepted authentication headers:**
   - `x-radmux-worker-secret: <RADMUX_WORKER_SECRET>` (preferred for external schedulers), OR
   - `Authorization: Bearer <RADMUX_WORKER_SECRET | CRON_SECRET>`
3. **Failure behavior:**
   - If neither `RADMUX_WORKER_SECRET` nor `CRON_SECRET` is configured, endpoints fail closed (`503 WORKER_AUTH_UNCONFIGURED`).
   - Invalid or missing credentials fail closed (`401 WORKER_UNAUTHORIZED`) using constant-time comparison (`crypto.timingSafeEqual`).
4. **Hard secret rules:**
   - Never expose `RADMUX_WORKER_SECRET` or `CRON_SECRET` in `VITE_*` variables, browser bundles, logs, or committed `.env*` files.
   - Rotate secrets quarterly or immediately on suspected exposure via dual-step deployment update.

---

## 4. Production Scheduling Parameters

| Parameter | Privacy Deletion Worker | Webhook Outbox Dispatcher |
|---|---|---|
| Endpoint | `POST /api/v1/internal/workers/privacy-deletions` | `POST /api/v1/internal/workers/webhooks` |
| Schedule interval | Every **2 minutes** (`*/2 * * * *`) — acceptable range 1–5 min | Every **1 minute** (`* * * * *`) |
| Bounded batch size | `maxJobs: 10` (hard cap: `25`) | `maxDeliveries: 25` (hard cap: `50`) |
| HTTP caller timeout | `45s` (must stay below Vercel serverless `maxDuration`, e.g. `60s`) | `45s` (per-webhook target fetch timeout `10s`, capped below `60s`) |
| DB lease duration | `300s` (5 minutes; auto-reclaimed if serverless invocation crashes) | `120s` (2 minutes; auto-reclaimed on crash) |
| Max attempts | `5` attempts per job | `5` attempts per delivery (endpoint/job configurable) |
| Retry backoff | Exponential (`60s`, `120s`, `240s`, `480s`, `960s`, capped) | Exponential (`30s`, `60s`, `120s`, `240s`, `480s`, capped) |
| Terminal failure state | `failed` + operator review required (`data_privacy_requests.status = 'in_review'`) | `dead_letter` + immutable `public.webhook_delivery_logs` entry |
| Concurrency safety | Safe for overlapping triggers via PostgreSQL `FOR UPDATE SKIP LOCKED` | Safe for overlapping triggers via PostgreSQL `FOR UPDATE SKIP LOCKED` |

### Prohibition on in-memory serverless timers

- **NEVER use `setInterval`, `setTimeout` background loops, or detached promises in Vercel serverless functions.** Serverless containers freeze or terminate immediately after sending an HTTP response, silently dropping work and leaving orphaned leases.
- All scheduling MUST be driven by an external durable trigger:
  - **Option A (Recommended on Vercel Pro/Enterprise):** Vercel Cron Jobs with `CRON_SECRET` calling thin cron-compatible handlers or `POST` dispatchers (note: Vercel Cron issues `GET` by default; if using Vercel Cron directly, add a thin authenticated `GET` wrapper delegating to the same worker runner, or use Option B/C with `POST`).
  - **Option B (Recommended portable):** External managed scheduler (Cloud Scheduler, Upstash QStash, or AWS EventBridge) sending authenticated `POST` requests with `x-radmux-worker-secret` and explicit `45s` timeout.
  - **Option C (Low-frequency fallback):** Dedicated GitHub Actions scheduled workflow (`schedule: cron`) calling the authenticated `POST` endpoints using repository secrets (note: GitHub cron has 5-minute minimum cadence and jitter; suitable for privacy deletion backup, not sub-minute webhooks).

---

## 5. Failure Handling, Dead-Letter Triage & Alerting

### 5.1 Alerting thresholds (required before declaring workers `LIVE`)

Configure monitoring alerts (e.g., Sentry, Datadog, PagerDuty, or Supabase scheduled SQL checks) on:

1. **Scheduler HTTP health:** Alert if either worker endpoint returns non-`200` (e.g., `401`, `500`, `503`, `504`) for **2 consecutive runs** or stops reporting for **>10 minutes**.
2. **Privacy deletion dead letters / stuck jobs:**
   - Alert immediately (P1) if any row in `private.privacy_deletion_jobs` enters `status = 'failed'` (including `STORAGE_CLEANUP_LIMIT_EXCEEDED`, `STORAGE_CLEANUP_INCOMPLETE`, or Firebase deletion errors).
   - Alert (P2) if any job stays in `queued` or `processing` for **>30 minutes**.
3. **Webhook dead letters / queue lag:**
   - Alert (P2) if `private.webhook_outbox_deliveries` has `status = 'dead_letter'` count increasing over a 15-minute window or `queued` lag exceeding **>5 minutes**.

### 5.2 Operator triage & replay procedure

- **Privacy deletion (`failed`):**
  1. Inspect `last_error_code`, `last_error_message`, `firebase_deleted_at`, and `storage_cleaned_at` on `private.privacy_deletion_jobs` (via privileged SQL / operator tooling).
  2. If `STORAGE_CLEANUP_LIMIT_EXCEEDED`, inspect `portal-attachments` under `<tenantId>/<customerId>/`, clean oversized archives safely, and requeue only after confirming scope.
  3. Because both Firebase deletion and Storage cleanup are idempotent and gated by stage timestamps, requeuing a repaired job resumes cleanly from incomplete stages and only redacts PostgreSQL once both stages are verified complete.
- **Webhook outbox (`dead_letter`):**
  1. Inspect `public.webhook_delivery_logs` for the failing `endpoint_id`, HTTP status, and error excerpt.
  2. Confirm whether the customer endpoint is unreachable, returning `4xx/5xx`, or failed SSRF validation.
  3. If an endpoint's signing secret was rotated (`secret_rotation_required`), rotate via the settings API before re-enabling deliveries.

- **Voice-turn durable idempotency (`private.voice_turn_idempotency` — `needs_reconciliation`):**
  1. Gemini `@google/genai` `models.generateContent` operations (transcription, grounded generation, and TTS) do **not** provide a native provider-level idempotency key. Database-owned writes are committed once through `radmux_finalize_voice_turn_atomic`; this does not provide provider-level exactly-once billing or execution.
  2. If a worker lease expires while the durable stage is `ai_executing`, recovery fails closed into `status = 'needs_reconciliation'` (`409 VOICE_TURN_NEEDS_RECONCILIATION`, `last_error_code = 'UNCERTAIN_EXTERNAL_AI_OUTCOME'`) rather than silently repeating an AI generation whose outcome is unknown.
  3. A durable `ai_completed` checkpoint allows recovery to skip the AI generation. TTS is then invoked or resumed; because TTS has no provider idempotency key and there is no durable `tts_executing` checkpoint, a process crash or ambiguous network failure after the provider accepted a TTS request but before `tts_completed` is persisted can cause a retry and duplicate TTS provider cost. Treat TTS execution as at-least-once in this failure window. Do not describe it as exactly-once.
  4. Audio transcription currently occurs during the `validating` stage before the irreversible AI checkpoint. If a worker crashes after the provider has processed audio but before the transcript is carried into a durable checkpoint, retry can repeat transcription and provider cost. This is also at-least-once; no provider-level deduplication is guaranteed.
  5. Inspect `stage`, `provider_attempt_count`, `last_error_code`, `last_error_message`, and `updated_at` on `private.voice_turn_idempotency` alongside provider usage logs. The absolute `max_lease_deadline` is non-sliding: stale recovery never extends it, and after it expires even an otherwise active lease is fenced into `needs_reconciliation`.
  6. Cross-instance duplicate requests while another instance holds an active lease return `409 VOICE_TURN_IN_PROGRESS` after bounded polling (clients should retry with the same `Idempotency-Key` after backoff). Stale workers whose lease expired or was reclaimed fail closed with `409 VOICE_TURN_LEASE_LOST` and cannot commit partial database side effects.
  7. Privacy deletion locks customer -> portal account -> voice session -> voice-turn checkpoints before conversation/message redaction. Both voice-session start RPCs — generic `radmux_start_voice_session_idempotent` and dedicated Customer Portal `radmux_start_portal_voice_session_idempotent` — reject a customer with a deletion request in `pending` or `in_review`. Both wrappers acquire the customer/portal locks before delegating to the preserved quota/conversation implementation. Verify both entry points, not only the generic RPC, when investigating a deletion/voice race.
  8. Alert (P2) if any row in `private.voice_turn_idempotency` enters `status = 'needs_reconciliation'`.

---

## 6. Verification Checklist Before Marking Workers `LIVE`

- [ ] `20261119030000`, `20261119040000`, and `20261119050000` verified as already applied (under their mapped remote timestamps) and NOT replayed; the six remaining migrations verified/approved/applied according to `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`.
- [ ] `/api/v1/internal/workers/privacy-deletions` and `/api/v1/internal/workers/webhooks` routed and reachable on deployed environment (and returning `401` when called without `RADMUX_WORKER_SECRET`).
- [ ] `RADMUX_WORKER_SECRET` configured in server environment and external scheduler only.
- [ ] External scheduler configured at documented cadence (`*/2 * * * *` privacy deletions, `* * * * *` webhooks) with bounded batch sizes and `45s` timeout.
- [ ] Live smoke test confirms a synthetic test privacy job transitions `queued -> processing -> completed` and a test webhook event transitions `queued -> delivered` with valid HMAC signature.
- [ ] Dead-letter and scheduler-failure alerts tested and routed to on-call operators.
