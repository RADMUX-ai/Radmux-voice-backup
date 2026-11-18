# RADMUX AI — Phase 0 & Phase 1 Persistence, Migration & Security Audit

**Date:** 2026-11-17  
**Canonical Branch Scope:** `main`  
**Governance:** ADR-0002 (Zero Firestore; Supabase PostgreSQL canonical persistence; Firebase strictly Identity/Auth) · CI Hash Lock Guard (`package.json` & `bun.lock` untouched)

---

## 1. Migration Report (15 Canonical Ordered Migrations)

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
| 15 | `20261118000000_phase1_1_security_integrity.sql` | **Phase 1.1 Security & Transaction Recovery:** adds RLS/FORCE RLS webhook secret vault with service-role-only RPC access; unique index for active verified tenant domains; reconciles all existing and newly bootstrapped system-role grants to the canonical TypeScript matrix; adds transactional `provision_tenant_with_owner` and `accept_team_invitation_atomic` RPCs. | Static contract in `0004_0008`; transactional PostgreSQL assertions in `0011`; clean PG17 replay and SQL execution must pass in GitHub Actions before merge. |

---

## 2. Persistence Matrix (`API Route -> Repository Method -> DB Table / Storage Bucket`)

| Surface / Route | `V1DomainRepository` Method(s) | Canonical PostgreSQL Table(s) / Storage Bucket | Notes & Reconciliation Fix |
|---|---|---|---|
| `GET /api/v1/public/tenants` | `resolvePublicTenantBranding`, `listPublicTenants` | `tenants`, `tenant_settings` | Portal default resolution avoids non-UUID sandbox ID when backed by `SupabaseV1DomainRepository`. |
| `GET/POST /api/v1/tenants` | `listTenantsForCaller`, `createTenantProvisioning` | `tenants`, `tenant_settings`, `tenant_subscriptions`, `roles`, `memberships`, `audit_logs` | Phase 1.1 calls service-role-only `provision_tenant_with_owner` RPC: verifies source `tenant_owner` membership and performs tenant, settings, subscription, new owner membership and audit writes in one PostgreSQL transaction. |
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

1. **Multi-Tenancy & Least Privilege:** All 42 `public` tables (including the Phase 1.1 webhook secret vault) are `postgres`-owned with `ENABLE` + `FORCE ROW LEVEL SECURITY`, zero `anon` privileges, zero elevated DDL-like grants for `authenticated`, zero blanket `DELETE` grants on all 32 V1 tables, and append-only `UPDATE`/`DELETE` revocation on all 12 ledger/event/evidence/log tables.
2. **RBAC Authority:** Role and permissions derive strictly from active `memberships` in DB (`x-radmux-role` header spoof attempts fail closed).
3. **Storage Isolation:** Both private buckets (`knowledge-documents`, `portal-attachments`) enforce RFC-4122 UUID-shaped folder prefix regex (`8-4-4-4-12` hexadecimal form), reject `..` path traversal, validate UPDATE `WITH CHECK`, and forbid authenticated `DELETE`.
4. **JSONB Secret Guard:** `public.jsonb_contains_sensitive_keys` blocks secret-like keys across `audit_logs.metadata_redacted`, `channel_integrations.config_json`, `webhook_delivery_logs.payload_summary_json`, and `events.payload_json`.


 
## 4. Phase 1.1 Code-Level Security Closure (PR #2 — Not Yet Merged)

The following changes exist on branch `fix/phase-1.1-tenant-invite-webhook-hardening` and are proposed in [PR #2](https://github.com/RADMUX-ai/Radmux-voice-backup/pull/2). They are **not part of `main` until the PR is reviewed and merged**.

1. **Tenant context:** Supabase portal resolution no longer falls back to the first active tenant; a supplied tenant ID/slug or active verified domain is required. Custom domain lookup checks `domain_verified_at IS NOT NULL`.
2. **Invitation identity:** Production redemption requires Firebase `email_verified = true`; email comes from verified claims, not the request body, and must exactly match the invitation.
3. **Role assignment:** A caller-role allowlist blocks role escalation. Tenant provisioning is restricted to an existing `tenant_owner`.
4. **Transactional operations:** `provision_tenant_with_owner` checks the source owner membership and atomically creates the tenant, trigger-seeded settings/roles/subscription, owner membership and audit. `accept_team_invitation_atomic` locks the invite row and atomically resolves identity, creates membership, consumes the invitation and writes audit.
5. **Webhook signing:** AES-256-GCM encrypted secret material is stored in `webhook_endpoint_secrets`, separated from client-readable endpoint records; only service-role RPCs can access the vault. Production dispatch validates HTTPS and public DNS addresses, pins the resolved IP, disallows redirects, and bounds payload/response sizes.
6. **Quota guard:** Missing, inactive or out-of-period subscriptions are rejected; AI run checks count records from the current billing-period start. This is not yet an atomic usage-reservation system and does not complete voice-minute metering.
7. **Domain and RBAC integrity:** Verified active primary domains are unique; system-role permissions are reconciled to the TypeScript permission matrix on existing tenants and tenant bootstrap.
8. **New environment requirement:** `RADMUX_WEBHOOK_ENCRYPTION_KEY` must be configured server-side (32-byte Base64URL or 64-character hex). Existing webhook endpoints created before the encrypted vault must rotate/reissue their signing secret before delivery is available.

### Verification boundary

At the time this audit update was authored, PR #2's GitHub Actions run `44342863150` was **in progress** at isolated PostgreSQL 17 startup. No PASS conclusion is recorded here. No production Supabase migration was applied. Remaining gates include clean migration replay, SQL Test 0011, TypeScript/build/lock guards, live Supabase staging verification, webhook key provisioning/rotation, privacy deletion lifecycle completion, and real integration verification.
