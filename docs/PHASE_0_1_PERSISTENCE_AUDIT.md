# RADMUX AI — Phase 0 & Phase 1 Persistence, Migration & Security Audit

**Date:** 2026-11-17  
**Canonical Branch Scope:** `main`  
**Governance:** ADR-0002 (Zero Firestore; Supabase PostgreSQL canonical persistence; Firebase strictly Identity/Auth) · CI Hash Lock Guard (`package.json` & `bun.lock` untouched)

---

## 1. Migration Report (14 Canonical Ordered Migrations)

| # | Migration File | Purpose & Scope | Replay / Verification Status |
|---|---|---|---|
| 1 | `20261108222538_phase0_foundation_rbac_events.sql` | 9 foundation tables (`tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`), RLS, JSONB key redaction guard, `bootstrap_new_tenant_defaults()`. | Covered by `0001` TS + `0002` SQL tests (PG17 replay BLOCKED locally — no Docker/CLI). |
| 2 | `20261108225141_u0_2_identity_security_hardening.sql` | Firebase JWT `exp`/`sub`/`iss`/`aud` hardening, `private` schema helper relocation, anti-escalation triggers. | Covered by `0002` SQL test. |
| 3 | `20261108225356_u0_2_service_role_rpc_lockdown.sql` | Locks down helper RPC execution to appropriate roles. | Covered by `0002` SQL test. |
| 4 | `20261109012245_authenticated_table_acl_least_privilege.sql` | Revokes elevated DDL-like table privileges from `authenticated`. | Covered by `0004_0008` TS + SQL tests. |
| 5 | `20261109012332_revoke_anonymous_public_function_execution.sql` | Revokes `anon` `EXECUTE` on `public` functions. | Covered by `0004_0008` TS + SQL tests. |
| 6 | `20261109074515_restrict_trigger_only_function_execution.sql` | Revokes direct API-role `EXECUTE` on trigger-only functions. | Covered by `0004_0008` TS + SQL tests. |
| 7 | `20261109082213_authenticated_default_table_acl_least_privilege.sql` | Hardens `postgres` default table privileges for `authenticated`. | Covered by `0004_0008` TS + SQL tests. |
| 8 | `20261109082544_u0_2_postgres_default_table_privilege_hardening.sql` | Idempotent `postgres` default privilege parity migration. | Covered by `0004_0008` TS + SQL tests. |
| 9 | `20261115000000_v1_domain_crm_conversations_tickets_rag_ai_widget_voice.sql` | 22 V1 operational tables (CRM, Inbox, Tickets, Knowledge/pgvector, AI runs/evidence, Widget, Voice, Usage). | Covered by `0009` SQL test. |
| 10 | `20261115010000_v1_least_privilege_and_security_remediation.sql` | Blanket `DELETE` revocation on V1 tables, append-only enforcement, `match_tenant_knowledge_chunks` `SECURITY INVOKER` RPC. | Covered by `0004_0008` TS + `0009` SQL tests. |
| 11 | `20261115020000_v1_customer_portal_notifications_and_readiness.sql` | `customer_portal_accounts`, `notifications`, `assistant_prompt_versions`, `knowledge-documents` private storage bucket. | Covered by `0004_0008` TS + `0009` SQL tests. |
| 12 | `20261116000000_v1_voice_ownership_and_customer_claim_security.sql` | Durable customer ownership keys on `voice_sessions`, `customer_claim_invitations`. | Covered by `0004_0008` TS + `0010` SQL tests. |
| 13 | `20261117000000_v1_multitenancy_invitations_channels_billing_privacy.sql` | 9-role bootstrap update, `tenants` domains, 7 operational tables (`team_invitations`, `data_privacy_requests`, `channel_integrations`, `webhook_endpoints`, `webhook_delivery_logs`, `notification_deliveries`, `tenant_subscriptions`), `portal-attachments` bucket, initial `storage.objects` RLS. | Covered by `0004_0008` TS + `0009`/`0010` SQL tests. |
| 14 | `20261117010000_v1_phase1_stabilization_and_rls_hardening.sql` | **Phase 1 Recovery Migration:** auto-seeds `tenant_subscriptions` in `bootstrap_new_tenant_defaults()` + backfill; reconciles `team_invitations.invited_by_name`, `deleted_at` columns, and `channel_integrations`/`notifications` CHECK constraints; replaces `FOR ALL` policy on `customer_claim_invitations` with explicit `SELECT`/`INSERT`/`UPDATE`; hardens `storage.objects` RLS with strict RFC-4122 UUID regex, `..` traversal rejection, UPDATE `WITH CHECK`, and zero authenticated `DELETE` policies. | Covered by `0004_0008` TS (Tests 13–14) + `0010` SQL regression test (PG17 execution configured in CI; BLOCKED locally). |

---

## 2. Persistence Matrix (`API Route -> Repository Method -> DB Table / Storage Bucket`)

| Surface / Route | `V1DomainRepository` Method(s) | Canonical PostgreSQL Table(s) / Storage Bucket | Notes & Reconciliation Fix |
|---|---|---|---|
| `GET /api/v1/public/tenants` | `resolvePublicTenantBranding`, `listPublicTenants` | `tenants`, `tenant_settings` | Portal default resolution avoids non-UUID sandbox ID when backed by `SupabaseV1DomainRepository`. |
| `GET/POST /api/v1/tenants` | `listTenantsForCaller`, `createTenantProvisioning` | `tenants`, `tenant_settings`, `tenant_subscriptions`, `roles`, `memberships`, `audit_logs` | Queries all active memberships; patches triggered `tenant_settings`; upserts `tenant_subscriptions?on_conflict=tenant_id`; attaches `tenant_owner` without duplicate `POST roles`. |
| `GET/POST /api/v1/team/invitations`, `POST .../accept`, `POST .../revoke` | `listTeamInvitations`, `createTeamInvitation`, `acceptTeamInvitation`, `revokeTeamInvitation` | `team_invitations`, `app_users`, `roles`, `memberships`, `audit_logs` | Atomic `PATCH ...&status=eq.pending` claim prevents replay; enforces real `firebaseUid`; enforces seats quota (`402`). |
| `GET/POST/PATCH /api/v1/customers` + `/duplicates` | `listCustomers`, `createCustomer`, `updateCustomer`, `scanCrmDuplicates` | `customers`, `customer_memories` | Soft-delete compatible (`deleted_at`); duplicate phone/email detection. |
| `GET/POST/PATCH /api/v1/conversations` + `/bulk` | `listConversations`, `createConversation`, `appendConversationMessage`, `updateConversationStatus`, `bulkUpdateConversations` | `conversations`, `messages`, `conversation_notes`, `conversation_assignments`, `notifications` | Quota check (`messages`) before creation/append; inserts customer `human_reply` notification on operator reply. |
| `GET/POST/PATCH /api/v1/tickets` + `/bulk` | `listTickets`, `createTicket`, `updateTicket`, `bulkUpdateTickets` | `tickets`, `ticket_events`, `notifications` | Inserts customer `ticket_update` notification on public reply or status change. |
| `GET/POST/PATCH /api/v1/knowledge/documents`, `/retrieve`, `/archive` | `listKnowledgeDocuments`, `ingestKnowledgeDocument`, `updateKnowledgeDocumentState`, `archiveOrDeleteKnowledgeDocument`, `retrieveKnowledgeChunks` | `knowledge_sources`, `knowledge_documents`, `knowledge_document_versions`, `knowledge_processing_jobs`, `knowledge_chunks`, **Bucket:** `knowledge-documents` | Quota check (`knowledge_docs`); fails closed if Storage upload returns `null` (`502 STORAGE_UPLOAD_FAILED`); soft delete sets `deleted_at`. |
| `GET/POST /api/v1/ai/*` | `runAiAssistantQuery`, `listAiRuns`, `getAssistantConfig`, `updateAssistantConfig` | `assistant_configurations`, `assistant_prompt_versions`, `ai_runs`, `ai_response_evidence`, `usage_records`, `notifications` | Quota check (`messages`); `listAiRuns` hydrates `ai_response_evidence` citations; operator `handoff` notification written on handoff. |
| `GET /api/v1/analytics/overview` | `getAnalyticsOverview` | `conversations`, `tickets`, `ai_runs`, `ai_response_evidence`, `voice_sessions` | Computes real `dailySeries`, `channelBreakdown`, and `topCitations` from hydrated records. |
| `GET/PUT /api/v1/channels` | `listChannelIntegrations`, `upsertChannelIntegration` | `channel_integrations` | Uses canonical `display_name` & `config_json: { summary }`; normalized statuses (`pending <-> configured`). |
| `GET/POST/PATCH/DELETE /api/v1/webhooks` + `/test` + `/deliveries` | `listWebhookEndpoints`, `createWebhookEndpoint`, `updateWebhookEndpoint`, `deleteWebhookEndpoint`, `testDispatchWebhook`, `listWebhookDeliveryLogs` | `webhook_endpoints`, `webhook_delivery_logs` | Uses canonical `events`, `secret_preview`, `last_delivery_status`, `webhook_endpoint_id`, `payload_summary_json`, `http_status`, `latency_ms`, `error_message`. |
| `GET/PATCH /api/v1/billing/subscription` | `getTenantSubscription`, `updateTenantSubscription` | `tenant_subscriptions`, `messages`, `voice_sessions`, `knowledge_documents`, `memberships` | Uses canonical `ai_runs_limit`, `voice_minutes_limit`, `knowledge_docs_limit`, `seats_limit`, `current_period_start`, `current_period_end`. |
| Customer Portal `/api/v1/portal/*` | `associateOrGetCustomerPortalOverview`, `listCustomerPortal*`, `exportCustomerPortalData`, `requestCustomerPortalDeletion`, `listDataPrivacyRequests`, `reviewDataPrivacyRequest` | `customer_portal_accounts`, `customer_claim_invitations`, `data_privacy_requests`, `customers`, `conversations`, `tickets`, `notifications`, `voice_sessions`, `audit_logs`, **Bucket:** `portal-attachments` | Strict ownership via `customer_id`/`firebase_uid`; completed deletion anonymizes `customers` + suspends/anonymizes `customer_portal_accounts` + writes `audit_logs`. Voice sessions store transcripts & metadata only (no `voice-recordings` bucket). |

---

## 3. Security Verification Summary

1. **Multi-Tenancy & Least Privilege:** All 41 `public` tables are `postgres`-owned with `ENABLE` + `FORCE ROW LEVEL SECURITY`, zero `anon` privileges, zero elevated DDL-like grants for `authenticated`, zero blanket `DELETE` grants on all 32 V1 tables, and append-only `UPDATE`/`DELETE` revocation on all 12 ledger/event/evidence/log tables.
2. **RBAC Authority:** Role and permissions derive strictly from active `memberships` in DB (`x-radmux-role` header spoof attempts fail closed).
3. **Storage Isolation:** Both private buckets (`knowledge-documents`, `portal-attachments`) enforce RFC-4122 UUID folder prefix regex (`^[0-9a-fA-F]{8}-...-[0-9a-fA-F]{12}$`), reject `..` path traversal, validate UPDATE `WITH CHECK`, and forbid authenticated `DELETE`.
4. **JSONB Secret Guard:** `public.jsonb_contains_sensitive_keys` blocks secret-like keys across `audit_logs.metadata_redacted`, `channel_integrations.config_json`, `webhook_delivery_logs.payload_summary_json`, and `events.payload_json`.


---

## Phase 1.1 — Security Follow-up (2026-11-19)

The follow-up implementation adds an additive migration for encrypted webhook signing-secret envelopes, a verified-domain uniqueness index, a service-role-only exact tenant-usage aggregate, and SQL RBAC reconciliation with the TypeScript role matrix. The server now rejects implicit/first-row tenant selection, requires verified Firebase email for invitation redemption, enforces invitation role ceilings, and fails closed when subscription usage cannot be read. Existing webhook rows have no recoverable plaintext secret; they are deliberately marked for rotation and cannot dispatch until recreated. Production webhook dispatch additionally requires an explicit hostname allowlist and DNS resolution to public addresses, disables redirects, and applies a timeout. DNS preflight alone is not a substitute for network-level egress controls against DNS rebinding.

**Not yet verified:** clean PostgreSQL 17 replay, live migration application, the deployment environment variables for webhook encryption/egress allowlisting, and browser-to-backend integration after these API changes. Do not mark this phase as Production Ready until the CI SQL replay and live staging checks pass.

---

## Phase 2 — Mainline Backend Closure Addendum (2026-11-19)

The migration chain now contains **20 ordered files** (`20261108222538` through `20261119050000`) while strictly preserving the **41-public-table invariant** (all internal queue, reservation, and outbox tables live in the non-exposed `private` schema with `REVOKE ALL` from `PUBLIC`, `anon`, `authenticated`, and `service_role`, accessed exclusively via `service_role`-only `SECURITY DEFINER` RPCs using pure PG17 `pg_catalog` built-ins):

| # | Migration File | Purpose & Scope | Replay / Verification Status |
|---|---|---|---|
| 15 | `20261119000000_v1_phase1_1_security_hardening.sql` | Encrypted webhook secret envelopes, verified domain uniqueness, privileged tenant usage RPC, RBAC alignment. | Executed on live Supabase (server-assigned version); rollback SQL test `0011` passed live. |
| 16 | `20261119010000_atomic_team_invitation_acceptance.sql` | Service-only atomic `accept_team_invitation` transactional RPC. | Executed on live Supabase (server-assigned version); rollback SQL test `0012` passed live. |
| 17 | `20261119020000_customer_deletion_outbox.sql` | `private.privacy_deletion_jobs` table and `enqueue_customer_privacy_deletion` RPC. | Executed on live Supabase (server-assigned version); rollback SQL test `0013` passed live. |
| 18 | `20261119030000_privacy_deletion_worker_rpcs.sql` | Worker lease claiming (`FOR UPDATE SKIP LOCKED`), stage checkpoints (`firebase_deleted_at`, `storage_cleaned_at`), legal-hold guard, atomic multi-table PII redaction & finalization, exponential backoff retry/alerting. | Static contract (`0004_0008` Test 18) + TS worker tests PASS locally; SQL test `0014` wired in CI (**NOT YET APPLIED** to live Supabase). |
| 19 | `20261119040000_atomic_subscription_quota_reservations.sql` | `private.quota_reservations` + `FOR UPDATE` serialized reservation, idempotency, TTL expiration, settlement, and release RPCs across `ai_runs`, `knowledge_docs`, `seats`, `voice_minutes`. | Static contract (`0004_0008` Test 19) + TS quota tests PASS locally; SQL test `0015` wired in CI (**NOT YET APPLIED** to live Supabase). |
| 20 | `20261119050000_webhook_event_outbox_dispatcher.sql` | `private.webhook_outbox_deliveries` + fan-out enqueue (active non-legacy encrypted endpoints only), `FOR UPDATE SKIP LOCKED` claim, backoff retries, dead-letter operator notification, and delivery log recording. | Static contract (`0004_0008` Test 20) + TS dispatcher tests PASS locally; SQL test `0016` wired in CI (**NOT YET APPLIED** to live Supabase). |

### Internal Worker & Rotation Endpoints Added
- `POST /api/v1/internal/workers/privacy-deletions` — Authorized via constant-time `RADMUX_WORKER_SECRET` / `CRON_SECRET`; runs bounded 3-stage privacy deletion batches (Firebase Identity Toolkit `accounts:delete` -> Supabase `portal-attachments` recursive cleanup -> PostgreSQL atomic PII redaction & finalization).
- `POST /api/v1/internal/workers/webhooks` — Authorized via constant-time `RADMUX_WORKER_SECRET` / `CRON_SECRET`; decrypts AES-256-GCM secrets, signs timestamped HMAC-SHA256 (`t=...,v1=...`), delivers over DNS-pinned SSRF-safe HTTPS, and records delivery logs/retries.
- `POST /api/v1/integrations/webhooks/rotate-secret` — Operator-authenticated (`integrations.manage`) endpoint rotating signing secret with fresh AES-256-GCM encryption and returning the new secret once.
