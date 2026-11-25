# Supabase Production Migration Reconciliation & Release Runbook

**Last live reconciliation:** 2026-11-25  
**Project:** `radmux-platform`  
**Project ref:** `elsnfkftiyxutdcsswee`  
**Environment:** Production (confirmed by the project owner)  
**Database:** PostgreSQL 17.11  
**Release state:** `NO-GO` until backup/restore evidence, history reconciliation, approved migration window, and live acceptance are complete.

> **This runbook supersedes every earlier migration-count statement in this file and in older handoff notes.** Do not execute an old command sequence copied from a previous audit. Three migrations that were previously pending have since been applied to Production under Supabase-generated timestamps. The current live count is 20 remote records, not 17; six local migrations remain genuinely pending, not eight.

## 1. Current verified inventory

### 1.1 Counts

| Item | Current live result |
|---|---:|
| Local sequential migration files on `main` | 26 |
| Remote migration-history records | 20 |
| Foundation migrations already applied and timestamp-aligned | 8 |
| Previously applied local V1 migrations with Supabase-generated remote timestamps | 9 |
| Newly applied Phase 2 migrations with Supabase-generated remote timestamps | 3 |
| Local migrations already represented by the 9 + 3 remote records above | 12 |
| Genuinely pending local migrations | **6** |
| Remote history rows requiring timestamp reconciliation | **12** |
| Public tables | 41 |
| Public tables with RLS enabled and FORCE RLS | 41 / 41 |
| Private operational tables currently present | 3 |
| Private operational tables currently with RLS enabled | 0 / 3 |
| Storage buckets | 2 private |
| Storage objects observed in the live audit | 0 |
| `pgvector` | installed, 0.8.2 |
| `pg_cron` | available but not installed |

### 1.2 Remote migration-history entries

The eight foundation entries are already aligned and must not be changed:

| Remote version | Remote name |
|---|---|
| `20261108222538` | `0001_phase0_foundation_rbac_events` |
| `20261108225141` | `0002_u0_2_identity_security_hardening` |
| `20261108225356` | `0003_u0_2_service_role_rpc_lockdown` |
| `20261109012245` | `0004_authenticated_table_acl_least_privilege` |
| `20261109012332` | `0005_revoke_anonymous_public_function_execution` |
| `20261109074515` | `0006_restrict_trigger_only_function_execution` |
| `20261109082213` | `0007_authenticated_default_table_acl_least_privilege` |
| `20261109082544` | `u0_2_postgres_default_table_privilege_hardening` |

The following nine remote records were created by the earlier Supabase MCP migration mechanism. Their SQL is already represented in the live schema; they map to the listed local filenames and must be reconciled as history only, never replayed:

| Local version to register | Existing remote version | Existing remote name |
|---|---|---|
| `20261115000000` | `20261118225317` | `20261115000000_v1_domain_crm_conversations_tickets_rag_ai_widget_voice` |
| `20261115010000` | `20261118225323` | `20261115010000_v1_least_privilege_and_security_remediation` |
| `20261115020000` | `20261118225330` | `20261115020000_v1_customer_portal_notifications_and_readiness` |
| `20261116000000` | `20261118225335` | `20261116000000_v1_voice_ownership_and_customer_claim_security` |
| `20261117000000` | `20261118225341` | `20261117000000_v1_multitenancy_invitations_channels_billing_privacy` |
| `20261117010000` | `20261118225346` | `20261117010000_v1_phase1_stabilization_and_rls_hardening` |
| `20261119000000` | `20261118225353` | `20261119000000_phase1_1_security_persistence_hardening` |
| `20261119010000` | `20261118225403` | `20261119010000_atomic_team_invitation_acceptance` |
| `20261119020000` | `20261118225413` | `20261119020000_customer_deletion_outbox` |

Three more local migrations have since been applied to Production. Their SQL objects are present in the live schema (including the privacy worker/quota functions and webhook outbox table/triggers). They were recorded with the following remote versions:

| Local version to register | Existing remote version | Existing remote name | Live evidence |
|---|---|---|---|
| `20261119030000` | `20261125085333` | `privacy_deletion_worker_rpcs` | privacy deletion claim/complete/fail RPCs and `private.privacy_deletion_jobs` |
| `20261119040000` | `20261125085352` | `atomic_subscription_quota_reservations` | reserve/settle/release quota RPCs and `private.quota_reservations` |
| `20261119050000` | `20261125085415` | `webhook_event_outbox_dispatcher` | enqueue/claim/complete webhook RPCs, `private.webhook_outbox_deliveries`, and domain-table triggers |

**Total remote-generated history rows to reconcile: 12** (the nine V1 rows plus the three Phase 2 rows above).

### 1.3 Exactly six pending local migrations

Only the following six local migration files are currently absent from the remote migration history and from the expected live objects:

| Local version | Filename | Scope |
|---|---|---|
| `20261119060000` | `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql` | Privacy completion hardening and idempotent voice-session start |
| `20261119070000` | `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql` | Portal voice-session binding and durable voice-turn idempotency |
| `20261120000000` | `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql` | Atomic voice-turn finalization, checkpoints, lease fencing, crash recovery |
| `20261123000000` | `20261123000000_first_owner_operator_api.sql` | Service-role-only first tenant-owner provisioning RPC |
| `20261123010000` | `20261123010000_private_operational_tables_rls_hardening.sql` | Private operational-table RLS and API-role privilege hardening |
| `20261125090000` | `20261125090000_pilot_registration_atomicity_and_rate_limits.sql` | Atomic employer pilot registration, distributed rate limits, hashed Firebase UID idempotency, and privacy-erasure cleanup |

The live Production database currently has `private.privacy_deletion_jobs`, `private.quota_reservations`, and `private.webhook_outbox_deliveries`; all three currently report RLS disabled.
**Additional Migration 26 review note:** `20261125090000` must persist only a SHA-256 digest of Firebase UID in `private.business_registration_idempotency`. Its privacy-completion trigger must erase that digest only when the deletion worker's recorded `firebaseDeleteAllowed` flag is true; a still-shared operator/portal identity must retain its business-registration idempotency binding. The corresponding SQL regression must cover both branches.
 The `private.voice_turn_idempotency` table and the voice-session/turn/finalization and initial-owner RPCs are not present. Do not activate the Worker, Voice durable-turn, or first-owner paths before the six pending migrations are safely applied and verified.

## 2. Production backup gate — mandatory

This is the customer's Production database, not a disposable Staging database. Do not run `supabase db push`, schema DDL, migration repair, Storage policy changes, seed writes, or destructive cleanup until all of the following are complete:

1. Confirm the target project ref is exactly `elsnfkftiyxutdcsswee` and the project is still `ACTIVE_HEALTHY`.
2. Capture a timestamped PostgreSQL logical export with an authenticated PostgreSQL connection and `pg_dump` (custom format preferred). The Supabase organization is on the Free plan; do not assume a managed backup or PITR restore point is available.
3. Export and account for Storage objects separately. A database dump alone does not include the object bytes stored by Supabase Storage. The last live audit observed zero rows in `storage.objects`, but re-check at backup time.
4. Preserve the exact `main` commit SHA, all 25 migration file hashes, the remote migration list, bucket definitions, and relevant project configuration. Never export or log secret values.
5. Restore the dump into an isolated PostgreSQL 17 database and verify the restore, constraints, functions, RLS policies, grants, and row counts. Record the restore evidence.
6. Record backup file checksum, size, timestamp, source project ref, PostgreSQL version, and restore result. A file that has not been restored is not accepted as a verified backup.

If a valid backup/restore cannot be obtained, stop. Do not try to substitute a SQL schema-only export for a full recoverable backup.

## 3. History reconciliation procedure

Run these steps only from an authenticated operator environment with Supabase CLI v3. Do not use raw SQL or PostgREST to edit `supabase_migrations.schema_migrations`.

### 3.1 Preflight

```bash
supabase --version
supabase link --project-ref elsnfkftiyxutdcsswee
supabase migration list --remote
```

The preflight must show:
- the eight foundation entries unchanged;
- the exact twelve remote-generated versions in Section 1.2;
- no remote versions corresponding to the six pending migrations in Section 1.3.

If any timestamp, name, count, or mapping differs from this document, stop and re-audit the live schema. Do not infer mappings from similar names.

### 3.2 Mark only already-applied local versions as applied

Once every mapping in Section 1.2 is confirmed against the remote history and live SQL objects, register only these twelve local versions:

```bash
supabase migration repair \
  20261115000000 20261115010000 20261115020000 \
  20261116000000 20261117000000 20261117010000 \
  20261119000000 20261119010000 20261119020000 \
  20261119030000 20261119040000 20261119050000 \
  --status applied --remote
```

### 3.3 Remove only the twelve server-generated orphan history versions

After reviewing the repair preview, remove only these remote-generated timestamps:

```bash
supabase migration repair \
  20261118225317 20261118225323 20261118225330 \
  20261118225335 20261118225341 20261118225346 \
  20261118225353 20261118225403 20261118225413 \
  20261125085333 20261125085352 20261125085415 \
  --status reverted --remote
```

These commands modify migration history only. They do not execute or reverse SQL. Review the CLI confirmation before accepting; do not use `--yes` without an explicitly reviewed and logged operator procedure.

### 3.4 Post-repair dry run — exact expected result

```bash
supabase migration list --remote
supabase db push --dry-run --remote
```

The post-repair result must show:
- all 20 already-applied local versions registered under their local filenames;
- zero orphan remote-generated timestamps;
- exactly six pending migrations: `20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, `20261123010000`, and `20261125090000`;
- the dry run proposes exactly and only the six files listed in Section 1.3, in chronological order.

If the dry run proposes any of the 20 already-applied migrations, omits one of the six expected pending migrations, proposes any unexpected file, or reports a schema conflict, stop immediately. Do not execute `supabase db push`.

## 4. Applying the six pending migrations

Applying the six migrations is a separate Production release action. It requires:

- a verified backup and restore evidence from Section 2;
- an exact post-repair migration list and dry run from Section 3;
- a reviewed diff of all six SQL files against the current Production schema;
- a designated release window and explicit owner authorization;
- confirmation that no other operator or automated deployment is mutating the database.

Only after these gates pass may an authorized operator run:

```bash
supabase db push --remote
supabase migration list --remote
```

Then verify the six migrations are recorded and all expected tables, functions, triggers, grants and RLS states exist. Run the matching SQL suites against an isolated restored copy first; then run the approved live-safe checks against Production. Do not run destructive regression SQL against customer data.

## 5. Current live schema and operational checks

At the 2026-11-25 live audit:
- PostgreSQL 17.11; project `ACTIVE_HEALTHY`.
- 41 public tables; all 41 have RLS enabled and FORCE RLS.
- Three private operational tables exist; all three currently have RLS disabled and no private-schema policies were returned.
- Private Storage buckets: `knowledge-documents` and `portal-attachments`.
- Storage object count: 0 at the time of the read-only audit.
- `vector` 0.8.2 is installed; `pg_cron` is available but not installed.
- The live table/security audit flags a critical RLS-disabled finding on `private.privacy_deletion_jobs`, `private.quota_reservations`, and `private.webhook_outbox_deliveries`; the project Health Advisor returned no health findings. The three private tables still require the dedicated hardening migration.
- Performance Advisor returned 52 informational unindexed-foreign-key findings; treat these as a measured performance backlog, not as permission to run unreviewed DDL on Production.

Production domain data currently includes one tenant (`arasb-diesel`) and four Draft knowledge documents with 482 deterministic-hybrid-64d chunks. No app users, memberships, customers, conversations, messages, tickets, AI runs, voice sessions, widget installations, or Storage objects were present in the same audit. Do not publish those Draft documents or use their pending commercial facts in customer-facing answers until the authorized business owner approves the source and a valid effective period.

## 6. Hard prohibitions

- Never run `supabase db push` before Sections 2 and 3 are fully satisfied and Production release is explicitly authorized.
- Never mark any of the six pending migrations as applied without executing and verifying their SQL.
- Never re-run any of the 20 already-applied local migrations.
- Never edit migration history with raw SQL or PostgREST.
- Never run `supabase db reset`, `migration up`, or `migration down` against this Production project.
- Never apply SQL from a different project ref.
- Never enable Worker scheduling or expose the internal Worker endpoints until the required routes, credentials, and live idempotency are verified.
- Never deploy new application code that requires absent Production RPCs before those RPCs are migrated.
- Never publish unapproved business facts, prices, campaigns, or source files to the customer-facing portal.
- Never report Production readiness based solely on local PostgreSQL replay, TypeScript, Build, or green CI.

## 7. Evidence to retain

Record the following in the release log:
- operator identity and explicit release approval;
- Supabase project ref and PostgreSQL version;
- exact source Git SHA and migration file hashes;
- pre-repair and post-repair `supabase migration list --remote` output;
- the approved twelve-to-twelve history mapping;
- `supabase db push --dry-run --remote` output showing exactly six pending migrations;
- backup checksum and successful restore evidence;
- migration execution output and post-migration schema verification;
- matching SQL regression results;
- timestamped Production smoke-test results.

**Current decision:** `NO-GO`. The 12 history timestamps require CLI reconciliation, six migrations remain pending, and the Production backup/restore gate is not yet proven. No migration was applied by this runbook update.
