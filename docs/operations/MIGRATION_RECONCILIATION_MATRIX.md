# RADMUX AI — Migration Reconciliation Matrix (25 Local Migrations)

**Date:** 2026-11-23  
**Target Supabase Project:** `elsnfkftiyxutdcsswee` (`radmux-platform`, PostgreSQL `17.11`)  
**Total Local Sequential Migrations (`supabase/migrations/`):** `25`  
**Previously Recorded Remote Cloud Migrations:** `17` (`8` timestamp-aligned foundation + `9` MCP-timestamped applied V1/Phase 1)  
**Expected Pending Cloud Migrations:** `8` (`20261119030000`–`20261123010000`)  
**Canonical Table Invariant:** `41` `public` tables (all `41` with RLS + FORCE RLS) + expected `4` `private` operational tables after migrations #18–#25; currently only 1 exists remotely  
**Remote Execution Status:** **PENDING / BLOCKED** (Requires authenticated operator shell with Supabase CLI v3; local container lacks `supabase` CLI and live cloud credentials)

---

## 1. Complete 24-Migration Inventory & Reconciliation Matrix

| # | Local Version | Migration Filename | Remote Version on `elsnfkftiyxutdcsswee` | Cloud SQL Status | Required History Action | Key Schema Objects / Security Invariants |
|---:|---|---|---|---|---|---|
| 1 | `20261108222538` | `20261108222538_phase0_foundation_rbac_events.sql` | `20261108222538` | Applied (Aligned) | None | 9 foundation tables (`tenants`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `domain_events`, `tenant_settings`), RLS + FORCE RLS, append-only audit ledger |
| 2 | `20261108225141` | `20261108225141_u0_2_identity_security_hardening.sql` | `20261108225141` | Applied (Aligned) | None | Creates `private` schema, revokes `PUBLIC`/`anon`, moves 5 RLS helper functions to `private`, hardens Firebase JWT `exp`/`sub`/project checks |
| 3 | `20261108225356` | `20261108225356_u0_2_service_role_rpc_lockdown.sql` | `20261108225356` | Applied (Aligned) | None | Revokes `USAGE ON SCHEMA private` and trigger function direct execution from `service_role` |
| 4 | `20261109012245` | `20261109012245_authenticated_table_acl_least_privilege.sql` | `20261109012245` | Applied (Aligned) | None | Revokes `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` from `authenticated` |
| 5 | `20261109012332` | `20261109012332_revoke_anonymous_public_function_execution.sql` | `20261109012332` | Applied (Aligned) | None | Revokes direct anonymous `EXECUTE` on `public` functions |
| 6 | `20261109074515` | `20261109074515_restrict_trigger_only_function_execution.sql` | `20261109074515` | Applied (Aligned) | None | Locks down trigger-only functions (`prevent_ledger_mutation`, `set_updated_at_timestamp`) |
| 7 | `20261109082213` | `20261109082213_authenticated_default_table_acl_least_privilege.sql` | `20261109082213` | Applied (Aligned) | None | Hardens default future-table privileges for `authenticated` |
| 8 | `20261109082544` | `20261109082544_u0_2_postgres_default_table_privilege_hardening.sql` | `20261109082544` | Applied (Aligned) | None | Idempotent `postgres` default-table ACL hardening (retained for live history match) |
| 9 | `20261115000000` | `20261115000000_v1_domain_crm_conversations_tickets_rag_ai_widget_voice.sql` | `20261118225317` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Core V1 CRM (`customers`, `customer_memories`), Conversations (`conversations`, `messages`, `conversation_notes`, `conversation_assignments`), Tickets (`tickets`, `ticket_events`, `human_handoffs`), Knowledge/RAG (`knowledge_documents`, `knowledge_chunks`, `pgvector`), AI (`assistant_configs`, `ai_runs`, `ai_response_evidence`), Widget (`widget_installations`, `widget_sessions`), Voice (`voice_sessions`), Usage (`usage_records`) |
| 10 | `20261115010000` | `20261115010000_v1_least_privilege_and_security_remediation.sql` | `20261118225323` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Revokes blanket `DELETE` from `authenticated`, adds `match_tenant_knowledge_chunks` `SECURITY INVOKER` RPC with consistent embedding space |
| 11 | `20261115020000` | `20261115020000_v1_customer_portal_notifications_and_readiness.sql` | `20261118225330` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Adds `customer_portal_accounts`, `notifications`, `assistant_prompt_versions`, strict customer-ownership RLS policies |
| 12 | `20261116000000` | `20261116000000_v1_voice_ownership_and_customer_claim_security.sql` | `20261118225335` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Adds `customer_claim_invitations`, hardens `voice_sessions` ownership binding and customer claim security |
| 13 | `20261117000000` | `20261117000000_v1_multitenancy_invitations_channels_billing_privacy.sql` | `20261118225341` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Adds multi-tenant tables (`team_invitations`, `channel_integrations`, `webhook_endpoints`, `webhook_delivery_logs`, `tenant_subscriptions`, `data_privacy_requests`, etc.) bringing total to `41` `public` tables + private Storage bucket policies (`knowledge-documents`, `portal-attachments`) |
| 14 | `20261117010000` | `20261117010000_v1_phase1_stabilization_and_rls_hardening.sql` | `20261118225346` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Hardens Storage path regex & traversal protection, subscription quota trigger, and customer claim RLS |
| 15 | `20261119000000` | `20261119000000_phase1_1_security_persistence_hardening.sql` | `20261118225353` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Encrypts webhook signing secrets at rest, restricts verified domains, aligns RBAC hierarchy, adds privileged usage aggregation |
| 16 | `20261119010000` | `20261119010000_atomic_team_invitation_acceptance.sql` | `20261118225403` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Adds `service_role`-only transactional `radmux_accept_team_invitation` RPC |
| 17 | `20261119020000` | `20261119020000_customer_deletion_outbox.sql` | `20261118225413` (MCP) | Applied (Timestamp Drift) | Repair: mark local `applied`, revert MCP orphan | Creates `private.privacy_deletion_jobs` (`OWNER TO postgres`, `REVOKE ALL`) and `public.radmux_queue_customer_deletion` RPC |
| 18 | `20261119030000` | `20261119030000_privacy_deletion_worker_rpcs.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Extends `private.privacy_deletion_jobs` with lease locking/retries; adds `radmux_claim_privacy_deletion_job`, `radmux_record_privacy_deletion_stage`, `radmux_complete_privacy_deletion_job`, `radmux_fail_privacy_deletion_job` |
| 19 | `20261119040000` | `20261119040000_atomic_subscription_quota_reservations.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Creates `private.quota_reservations` and atomic reserve/find/extend/settle/release RPCs with idempotency conflict checks |
| 20 | `20261119050000` | `20261119050000_webhook_event_outbox_dispatcher.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Creates `private.webhook_outbox_deliveries`, internal trigger helper `private.enqueue_webhook_outbox_internal`, domain triggers suppressing internal notes, and worker claim/complete/fail RPCs |
| 21 | `20261119060000` | `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Scrubs raw `firebase_uid` on completed deletion jobs, fixes `memberships.app_user_id` join, restricts voice redaction to verified ownership, completes 14-table redaction, adds `radmux_start_voice_session_idempotent` |
| 22 | `20261119070000` | `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Creates `private.voice_turn_idempotency`, adds `radmux_start_portal_voice_session_idempotent`, begin/complete/abort voice-turn RPCs, and purges turn payloads on privacy deletion |
| 23 | `20261120000000` | `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Adds durable checkpoints, non-sliding `max_lease_deadline`, `operation_key` partial unique indexes on `messages`/`usage_records`/`human_handoffs`/`tickets`, `radmux_renew_voice_turn_lease`, `radmux_checkpoint_voice_turn`, `radmux_finalize_voice_turn_atomic`, and shared deletion-eligibility wrappers on voice-start RPCs |
| 24 | `20261123000000` | `20261123000000_first_owner_operator_api.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Adds service-role-only `radmux_provision_initial_tenant_owner` RPC; locks the tenant row, validates the bootstrapped Firebase UID/email and canonical owner role, prevents second-owner/elevation/reactivation, and writes membership + audit event atomically |
| 25 | `20261123010000` | `20261123010000_private_operational_tables_rls_hardening.sql` | *(Not applied)* | **PENDING** | **DO NOT mark applied** -> Apply via `db push` after dry-run | Enables RLS with zero policies on four postgres-owned private operational tables; revokes direct API-role DML; leaves FORCE RLS disabled for SECURITY DEFINER worker owner-bypass |

---

## 2. Dependency Order & Conflict Verification

- **Sequential Integrity:** Every pending migration (`#18` -> `#25`) strictly builds on the prior file (`#18` extends `private.privacy_deletion_jobs` from `#17`; `#21` updates RPCs from `#18` and `#19`; `#22` extends `#21`; `#23` extends `#22` and updates privacy deletion lock ordering).
- **Zero Drift Across Applied Migrations:** Migrations `#1`–`#17` have **NOT** been modified.
- **Zero Public Table Inflation:** Migrations #19, #20 and #22 create the three additional private tables; migration #25 adds RLS/ACL hardening only and no table (`quota_reservations`, `webhook_outbox_deliveries`, `voice_turn_idempotency`), preserving the canonical `41` `public` tables invariant.
- **Current CI Evidence:** [GitHub Actions Run #392](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/45178797468) passed on tested SHA `d52a3994483c257d81aee993a5107e56da2a4d47`: 41/41 main verification steps and 11/11 UI-artifact steps. It replayed all 25 local migrations on clean PostgreSQL 17, ran SQL suites `0002`–`0018`, passed `supabase db lint --fail-on error`, TypeScript, Production Build, security scans and configured application suites, and captured 9 desktop/mobile UI screenshots. Local CI evidence only.

---

## 3. Preflight Verification Queries (Run Before Repair or Push)

Execute these read-only checks on `elsnfkftiyxutdcsswee` before running `supabase migration repair`:

```sql
-- Confirm Migration #17 object exists on remote (proves 20261119020000 SQL is already applied)
SELECT to_regclass('private.privacy_deletion_jobs') AS mig17_table,
       to_regprocedure('public.radmux_queue_customer_deletion(uuid,uuid,uuid,text)') AS mig17_rpc;

-- Confirm Migrations #18-#24 feature objects do NOT exist yet; migration #25 is RLS-only and creates no new object
SELECT to_regclass('private.quota_reservations') AS mig19_table,
       to_regclass('private.webhook_outbox_deliveries') AS mig20_table,
       to_regclass('private.voice_turn_idempotency') AS mig22_table,
       to_regprocedure('public.radmux_finalize_voice_turn_atomic(uuid,uuid,text,text,uuid,text,jsonb,jsonb,boolean,integer)') AS mig23_rpc,
       to_regprocedure('public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamp with time zone)') AS mig24_rpc;
```

**Expected Result Before Push:**
- `mig17_table` = `private.privacy_deletion_jobs`, `mig17_rpc` non-null.
- `mig19_table`, `mig20_table`, `mig22_table`, `mig23_rpc`, `mig24_rpc` = `NULL`.
- If any of `#18`–`#24` is already non-null, **STOP** and inspect before running any repair or push command.

---

## 4. Exact Execution Protocol

Follow `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` verbatim:
1. Link strictly to `elsnfkftiyxutdcsswee` and inspect `supabase migration list --remote`.
2. Mark ONLY the 9 applied local versions (`20261115000000`..`20261119020000`) as `applied`.
3. Mark ONLY the 9 MCP orphan timestamps (`20261118225317`..`20261118225413`) as `reverted`.
4. Run `supabase migration list --remote` and `supabase db push --dry-run --remote`.
5. Confirm dry-run proposes **EXACTLY AND ONLY** migrations `#18`–`#25` (`20261119030000` through `20261123010000`).
6. Only with verified backup/PITR and explicit release approval, execute `supabase db push --remote` and verify `25/25` alignment.


## 5. Current Remote Private-Table RLS Preflight (Read-Only, 2026-11-23)

Cloud currently contains only `private.privacy_deletion_jobs` from the four operational queue tables. It currently has RLS disabled, FORCE disabled, no direct DML grants to API roles, and no table policies. The other three tables are created by pending migrations #19, #20 and #22.

After an approved migration push, verify:

```sql
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS force_rls,
       (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policy_count,
       has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS anon_dml,
       has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS authenticated_dml,
       has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS service_role_dml
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'private' AND c.relkind = 'r' ORDER BY c.relname;
```

Expected after migration #25: four rows, owner `postgres`, RLS enabled, FORCE disabled, zero policies, and no direct DML for API roles. Do not enable FORCE RLS; trusted postgres-owned SECURITY DEFINER workers depend on normal table-owner bypass.
