# Supabase Migration History Reconciliation — 2026-11-23 (Phase 2.5 + Private RLS Hardening)

## Purpose

This runbook governs migration-history alignment between the local `main` branch (`supabase/migrations/`) and the live Supabase PostgreSQL 17 project `elsnfkftiyxutdcsswee` (`radmux-platform`).

Current migration inventory on `main`:

- **Total local migration files:** `25`
- **Registered remote migrations on `elsnfkftiyxutdcsswee`:** `17`
  - **8 U0-1 / U0-2 foundation migrations** (`20261108222538`–`20261109082544`): already applied and timestamp-aligned between local and remote.
  - **9 applied V1 / Phase 1 / Phase 1.1 migrations** (`20261115000000`–`20261119020000`): SQL **has already been applied** to `elsnfkftiyxutdcsswee`, but Supabase MCP `apply_migration` recorded server-generated remote timestamps (`20261118225317`–`20261118225413`) instead of the local 14-digit filename prefixes.
- **Expected pending Phase 2 / Phase 2.5 / Post-CI Hardening migrations (NOT yet applied to cloud):** `8`
  - `20261119030000_privacy_deletion_worker_rpcs.sql`
  - `20261119040000_atomic_subscription_quota_reservations.sql`
  - `20261119050000_webhook_event_outbox_dispatcher.sql`
  - `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`
  - `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`
  - `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`
  - `20261123000000_first_owner_operator_api.sql`
     8. `20261123010000_private_operational_tables_rls_hardening.sql`
  - `20261123010000_private_operational_tables_rls_hardening.sql`

The 9-to-9 mismatch for the already-applied V1 migrations is a migration-history bookkeeping discrepancy — **not** a reason to re-run their SQL. Supabase CLI compares only migration timestamps; `supabase migration repair` updates history records only and does not execute or reverse SQL.

References:

- [Supabase CLI v3 migration list / repair](https://supabase.com/docs/reference/cli/release-notes)
- [Supabase CLI v3 target selection](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)
- [Supabase migration deployment guide](https://supabase.com/docs/guides/deployment/database-migrations)
- [Supabase MCP issue #241 — server-generated migration timestamps](https://github.com/supabase/mcp/issues/241)

## Verified 9-to-9 mapping (already applied SQL)

Each row below maps a **local `main`-branch migration file whose full SQL was already applied** to the server-generated remote migration version recorded by the Supabase MCP API.

| Local version (from repository filename) | Remote version (MCP-generated) | Migration name | Cloud SQL status |
|---|---|---|---|
| `20261115000000` | `20261118225317` | `v1_domain_crm_conversations_tickets_rag_ai_widget_voice` | Applied |
| `20261115010000` | `20261118225323` | `v1_least_privilege_and_security_remediation` | Applied |
| `20261115020000` | `20261118225330` | `v1_customer_portal_notifications_and_readiness` | Applied |
| `20261116000000` | `20261118225335` | `v1_voice_ownership_and_customer_claim_security` | Applied |
| `20261117000000` | `20261118225341` | `v1_multitenancy_invitations_channels_billing_privacy` | Applied |
| `20261117010000` | `20261118225346` | `v1_phase1_stabilization_and_rls_hardening` | Applied |
| `20261119000000` | `20261118225353` | `phase1_1_security_persistence_hardening` | Applied |
| `20261119010000` | `20261118225403` | `atomic_team_invitation_acceptance` | Applied |
| `20261119020000` | `20261118225413` | `customer_deletion_outbox` | Applied |

## Expected pending migrations (DO NOT mark applied during history repair)

These **8** Phase 2 / Phase 2.5 / Post-CI Hardening migrations exist locally on `main` (`25` total local files vs `17` recorded remote migrations) and have **NOT** been executed against `elsnfkftiyxutdcsswee`:

| Local version | Migration filename | Scope | Cloud SQL status |
|---|---|---|---|
| `20261119030000` | `20261119030000_privacy_deletion_worker_rpcs.sql` | Lease-locked privacy deletion worker RPCs, cross-tenant Firebase identity guard, complete PII redaction across all customer-linked tables | **Pending** |
| `20261119040000` | `20261119040000_atomic_subscription_quota_reservations.sql` | Private atomic quota reservations, voice-minute reserve/extend/settle lifecycle, idempotency conflict/expiry enforcement | **Pending** |
| `20261119050000` | `20261119050000_webhook_event_outbox_dispatcher.sql` | Private webhook outbox queue, transactional PostgreSQL triggers on domain tables, lease claim/complete RPCs | **Pending** |
| `20261119060000` | `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql` | Zero raw `firebase_uid` retention on completed deletion jobs, strict ownership-only `voice_sessions` redaction, `memberships.app_user_id` fix, complete 14-table redaction, and atomic `radmux_start_voice_session_idempotent` RPC | **Pending** |
| `20261119070000` | `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql` | Atomic portal voice conversation+session binding RPC (`radmux_start_portal_voice_session_idempotent`), `private.voice_turn_idempotency` table + begin/complete/abort RPCs, and privacy-deletion purge of cached voice-turn payloads | **Pending** |
| `20261120000000` | `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql` | Durable voice-turn checkpoints, non-sliding absolute lease deadline, stale-worker fencing, `operation_key` uniqueness, `radmux_renew_voice_turn_lease`, `radmux_checkpoint_voice_turn`, atomic `radmux_finalize_voice_turn_atomic`, customer/portal deletion lock-order and shared eligibility wrappers on both generic and Customer Portal voice-start RPCs, plus `ai_runs`/checkpoint privacy erasure | **Pending** |
| `20261123000000` | `20261123000000_first_owner_operator_api.sql`
     8. `20261123010000_private_operational_tables_rls_hardening.sql` | Service-role-only atomic first tenant-owner RPC; verifies pre-bootstrapped active Firebase UID/email mapping, canonical tenant_owner role, serializes on tenant row, prevents second owner/elevation/reactivation and records the owner audit event in the same transaction | **Pending** |
| `20261123010000` | `20261123010000_private_operational_tables_rls_hardening.sql` | Enables RLS with zero policies on four postgres-owned private operational tables, revokes direct DML from API roles, and leaves FORCE RLS disabled | **Pending** |

**Critical rule:** Never pass any of `20261119030000` through `20261123010000` to `supabase migration repair --status applied`. These eight files are genuinely pending and must be executed, not merely marked applied. Marking them applied without executing their SQL would skip creating the Phase 2 / 2.5 / Post-CI Hardening private tables, triggers, constraints, and RPCs.

## Local CI evidence versus cloud status

The current code/schema passed GitHub Actions Run #392:

- Tested code SHA: `d52a3994483c257d81aee993a5107e56da2a4d47`.
- [Run #392](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/45178797468): **SUCCESS** — `verify` 41/41 steps and `Local UI acceptance & screenshot artifact retention` 11/11 steps.
- CI replayed all 25 local migrations on clean PostgreSQL 17, ran SQL suites `0002`–`0018`, completed `supabase db lint --fail-on error` with no schema errors, and passed TypeScript, Production Build, frozen dependencies, package/lock hash guard, ADR-0002 zero-Firestore and browser/server boundary scans, and configured application suites.
- UI job captured 9 desktop/mobile acceptance screens and uploaded their SHA-256 manifest.

This is **local clean-replay/CI and local-browser evidence only**. It does not change the remote inventory: all eight migrations `20261119030000`–`20261123010000` remain pending on Cloud until approved history reconciliation, dry-run, backup/PITR checks, and separately authorized migration push.
## Required procedure (authenticated operator shell with Supabase CLI v3)

1. Work on `main` only. Fetch latest `main` before doing anything.
2. Confirm `supabase/migrations/` contains all `25` expected `.sql` files (8 foundation + 9 applied V1 + 8 pending Phase 2 / 2.5 / Post-CI Hardening). Do not modify any of the 17 applied migration files.
3. Verify Supabase CLI v3 and link strictly to project `elsnfkftiyxutdcsswee`:
   ```bash
   supabase --version
   supabase link --project-ref elsnfkftiyxutdcsswee
   supabase migration list --remote
   ```
4. Inspect the pre-repair `supabase migration list --remote` output:
   - Confirm the 8 U0-1/U0-2 versions (`20261108222538`–`20261109082544`) match 1-to-1.
   - Confirm all 9 MCP-generated remote versions (`20261118225317`–`20261118225413`) are present on remote and that the live schema contains the objects from the corresponding 9 local files.
   - Confirm `20261119030000`, `20261119040000`, `20261119050000`, `20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`, and `20261123010000` are present locally only.
   - If any row does not match this inventory, **STOP** and report the discrepancy. Do not guess.
5. Only after confirming the exact 9-to-9 mapping, mark **only** the 9 already-applied local V1 versions as applied:
   ```bash
   supabase migration repair \
     20261115000000 20261115010000 20261115020000 \
     20261116000000 20261117000000 20261117010000 \
     20261119000000 20261119010000 20261119020000 \
     --status applied --remote
   ```
6. Remove **only** the 9 server-generated MCP orphan timestamps from history:
   ```bash
   supabase migration repair \
     20261118225317 20261118225323 20261118225330 \
     20261118225335 20261118225341 20261118225346 \
     20261118225353 20261118225403 20261118225413 \
     --status reverted --remote
   ```
   Review the confirmation prompt carefully before accepting. Use `--yes` only in an explicitly reviewed automation script.
7. Verify post-repair history alignment and dry-run plan:
   ```bash
   supabase migration list --remote
   supabase db push --dry-run --remote
   ```
   **Exact expected post-repair result:**
   - `supabase migration list --remote` shows all `17` previously applied migrations (`20261108222538`–`20261119020000`) aligned 1-to-1 between local and remote, with **zero** orphan MCP timestamps (`20261118225317`–`20261118225413`).
   - `supabase db push --dry-run --remote` proposes **EXACTLY AND ONLY** the `8` expected pending Phase 2 / 2.5 / Post-CI Hardening migrations:
     1. `20261119030000_privacy_deletion_worker_rpcs.sql`
     2. `20261119040000_atomic_subscription_quota_reservations.sql`
     3. `20261119050000_webhook_event_outbox_dispatcher.sql`
     4. `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`
     5. `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`
     6. `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`
     7. `20261123000000_first_owner_operator_api.sql`
     8. `20261123010000_private_operational_tables_rls_hardening.sql`
   - If the dry run proposes any of the 17 historical migrations or omits any of the 8 pending migrations, **STOP immediately** and do **NOT** run `supabase db push`.
8. Only in a **separately approved production release window** (after CI passes full clean PG17 replay + SQL suites `0002` through `0017` and the dry-run above matches strictly), apply the 8 pending migrations and re-run `supabase migration list --remote` to verify `25/25` alignment.
9. Record the CLI version, before/after `migration list --remote`, `db push --dry-run --remote` output, exact commit SHA, and UTC timestamp in `docs/BUILD_LOG.md`.

## Hard prohibitions

- Do **not** run `supabase db push` without `--dry-run` during history repair or without explicit owner approval for production release.
- Do **not** run `supabase db reset`, `migration up`, `migration down`, or any replay of the 17 already-applied SQL files against the live cloud database.
- Do **not** edit `supabase_migrations.schema_migrations` directly via raw SQL or PostgREST.
- Do **not** mark the 8 pending migrations (`20261119030000`, `20261119040000`, `20261119050000`, `20261119060000`, `20261119070000`, `20261120000000`, `20261123000000`) as `applied` during history repair.
- Do **not** rename or alter the 17 historical migration files, `package.json`, or `bun.lock`.
- Do **not** connect to any Supabase project other than `elsnfkftiyxutdcsswee`.
- Do **not** claim history repair or cloud migration push succeeded unless the captured post-repair `migration list --remote` and `db push --dry-run --remote` outputs are verified and logged.

## Live schema evidence at the time of last cloud audit

- PostgreSQL `17.11.0.018`; project status `ACTIVE_HEALTHY`.
- `41` `public` tables, all `41` with RLS enabled (Phase 2 / 2.5 migrations keep all new state tables in the `private` schema, preserving the `41` `public` table count).
- Two private Storage buckets: `knowledge-documents`, `portal-attachments`.
- `pgvector` extension version `0.8.2`.
- Security Advisor: `0` findings. Health Advisor: `0` findings.
- No synthetic customer or conversation rows left in cloud from SQL regression tests (all SQL test files are transaction-bounded with `BEGIN; ... ROLLBACK;`).

**Operational status:** This runbook defines the verified repair and release-gating procedure; remote repair and cloud push remain **PENDING / BLOCKED** until executed with authenticated Supabase CLI v3 credentials and owner release approval.
