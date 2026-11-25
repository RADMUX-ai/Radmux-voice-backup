# RADMUX AI — Production Migration Reconciliation Matrix

**Live reconciliation:** 2026-11-25  
**Target:** `radmux-platform` / `elsnfkftiyxutdcsswee`  
**Environment:** Production (owner-confirmed) · PostgreSQL 17.11  
**Release decision:** `NO-GO` until the backup/restore and release gates are satisfied.

> This matrix supersedes the November 23 count of 17 remote / 8 pending. Three migrations have since been applied to Production under server-generated timestamps. The current live inventory is **26 local / 20 remote / 6 genuinely pending / 12 history mappings requiring reconciliation**. Do not execute commands from an older version of this matrix.

## 1. Inventory summary

| State | Count | Interpretation |
|---|---:|---|
| Local sequential migration files | 26 | Files on current `main` |
| Remote history records | 20 | Direct Supabase CLI migration-list result |
| Foundation history aligned | 8 | Already correctly named and timestamped |
| Applied local migrations with 9 earlier server timestamps | 9 | SQL already present; history needs mapping |
| Applied local migrations with 3 new server timestamps | 3 | SQL now present; history needs mapping |
| Remote-generated timestamps to reconcile | 12 | History-only reconciliation; never replay SQL |
| Truly pending local migrations | **6** | These SQL files are not applied remotely |

## 2. Eight aligned foundation migrations

| Local version | Remote version | Status |
|---|---|---|
| `20261108222538` | `20261108222538` | APPLIED_AND_MATCHED |
| `20261108225141` | `20261108225141` | APPLIED_AND_MATCHED |
| `20261108225356` | `20261108225356` | APPLIED_AND_MATCHED |
| `20261109012245` | `20261109012245` | APPLIED_AND_MATCHED |
| `20261109012332` | `20261109012332` | APPLIED_AND_MATCHED |
| `20261109074515` | `20261109074515` | APPLIED_AND_MATCHED |
| `20261109082213` | `20261109082213` | APPLIED_AND_MATCHED |
| `20261109082544` | `20261109082544` | APPLIED_AND_MATCHED |

## 3. Twelve applied local migrations with server-generated remote versions

These are confirmed present in remote migration history. The corresponding SQL objects were checked against the Production schema. Reconciliation must register each local version as applied and remove only the orphan server-generated timestamp record; it must not execute the SQL again.

| Local version | Local migration scope | Existing remote version | Existing remote name |
|---|---|---|---|
| `20261115000000` | V1 domain, CRM, conversations, tickets, RAG, AI, widget and voice | `20261118225317` | `20261115000000_v1_domain_crm_conversations_tickets_rag_ai_widget_voice` |
| `20261115010000` | V1 least privilege and security remediation | `20261118225323` | `20261115010000_v1_least_privilege_and_security_remediation` |
| `20261115020000` | Customer Portal notifications and readiness | `20261118225330` | `20261115020000_v1_customer_portal_notifications_and_readiness` |
| `20261116000000` | Voice ownership and customer-claim security | `20261118225335` | `20261116000000_v1_voice_ownership_and_customer_claim_security` |
| `20261117000000` | Multi-tenancy, invitations, channels, billing and privacy | `20261118225341` | `20261117000000_v1_multitenancy_invitations_channels_billing_privacy` |
| `20261117010000` | Phase 1 stabilization and RLS hardening | `20261118225346` | `20261117010000_v1_phase1_stabilization_and_rls_hardening` |
| `20261119000000` | Phase 1.1 security persistence hardening | `20261118225353` | `20261119000000_phase1_1_security_persistence_hardening` |
| `20261119010000` | Atomic team invitation acceptance | `20261118225403` | `20261119010000_atomic_team_invitation_acceptance` |
| `20261119020000` | Customer deletion outbox | `20261118225413` | `20261119020000_customer_deletion_outbox` |
| `20261119030000` | Privacy deletion worker RPCs | `20261125085333` | `privacy_deletion_worker_rpcs` |
| `20261119040000` | Atomic subscription quota reservations | `20261125085352` | `atomic_subscription_quota_reservations` |
| `20261119050000` | Webhook event outbox dispatcher | `20261125085415` | `webhook_event_outbox_dispatcher` |

Live object evidence for the newest three applied migrations:
- Privacy deletion claim/complete/fail functions and `private.privacy_deletion_jobs`.
- Quota reserve/settle/release functions and `private.quota_reservations`.
- Webhook enqueue/claim/complete functions, `private.webhook_outbox_deliveries`, and triggers on conversations, customers, privacy requests, messages and tickets.

## 4. Exactly six pending migrations

| Local version | Filename | Critical objects / behavior still missing |
|---|---|---|
| `20261119060000` | `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql` | Idempotent voice-session start and privacy/voice race hardening |
| `20261119070000` | `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql` | Customer Portal voice binding and durable voice-turn idempotency |
| `20261120000000` | `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql` | Atomic voice-turn finalization, checkpoints and crash recovery |
| `20261123000000` | `20261123000000_first_owner_operator_api.sql` | Transactional, service-role-only first tenant-owner provisioning RPC |
| `20261123010000` | `20261123010000_private_operational_tables_rls_hardening.sql` | Private operational table RLS and direct API-role privilege hardening |
| `20261125090000` | `20261125090000_pilot_registration_atomicity_and_rate_limits.sql` | Atomic employer pilot registration, distributed rate limits, and privacy-safe hashed UID idempotency/erasure |

## 5. Current remote schema cross-check

| Catalog check | Result |
|---|---:|
| Public tables | 41 |
| Public RLS enabled | 41 / 41 |
| Public FORCE RLS | 41 / 41 |
| Private tables | 3 |
| Private tables with RLS enabled | 0 / 3 |
| Private tables with FORCE RLS | 0 / 3 |
| `private.voice_turn_idempotency` | absent |
| Initial-owner provisioning RPC | absent |
| Durable voice-turn/finalization RPC family | absent |
| Storage buckets | 2 private |
| Storage objects observed | 0 |
| `vector` extension | 0.8.2 |
| `pg_cron` | not installed |

The three private operational tables currently return no private-schema table policies; the role-grant query returned only the `postgres` role for direct privileges. The pending final migration must be applied and verified before marking this hardening complete.

## 6. Mandatory repair and release procedure

**Do not use this matrix as permission to execute migrations.** The correct sequence is in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`:

1. Confirm project ref `elsnfkftiyxutdcsswee` again.
2. Obtain a full PostgreSQL logical backup, export Storage bytes, and prove restore on isolated PostgreSQL 17. The organization is on Free; do not assume managed backup/PITR.
3. Run authenticated `supabase migration list --remote` and compare all 20 exact records with Sections 2–4.
4. Use Supabase CLI migration repair for exactly the twelve mappings in Section 3. Do not edit migration history with SQL.
5. Run `supabase db push --dry-run --remote`. It must propose **exactly the six** files in Section 4 and nothing else.
6. Obtain explicit Production release authorization, then apply and verify only those six migrations.
7. Run read-only schema, RLS, grants, RPC, Storage and safe smoke checks.

Any deviation in count, names, mappings, schema or dry-run is a hard stop. Never replay the twelve already-applied SQL migrations.

## 7. Live product data is not yet operational

The Production tenant has four Draft knowledge documents and 482 deterministic-hybrid-64d chunks. All four documents lack a Storage path and remain unpublished. The tenant has no app users, memberships, customers, conversations, tickets, AI runs or voice sessions. This means the database foundations and knowledge seed exist, but a real owner/customer journey has not yet been established.

**Current status: `NO-GO`.** The database reconciliation in this matrix remains read-only: no migration-history repair, remote DDL, migration push or owner provisioning was performed. No separate hosted Supabase Staging project is provisioned; Google AI Studio Preview remains strictly disconnected from Production secrets (see `docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md`). Separately, three server-only sensitive variables were provisioned in Vercel Production; their values were not exposed. No Vercel deployment or worker activation was performed.
