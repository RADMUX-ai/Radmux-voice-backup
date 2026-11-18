# Supabase Migration History Reconciliation — 2026-11-19

## Purpose

The SQL from the nine V1 migration files below **has already been applied** to Supabase project `elsnfkftiyxutdcsswee`. The Supabase MCP `apply_migration` API assigned its own server-side timestamps, so remote history does not match the local 14-digit filename prefixes.

This is a migration-history bookkeeping issue. It is **not** a reason to re-run SQL.

Supabase CLI compares only migration timestamps. Its documented `migration repair` command changes history records only; it does not apply or reverse SQL. References:

- [Supabase CLI v3 migration list / repair](https://supabase.com/docs/reference/cli/release-notes)
- [Supabase CLI v3 target selection](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)
- [Supabase migration deployment guide](https://supabase.com/docs/guides/deployment/database-migrations)
- [Supabase MCP issue #241 — server-generated migration timestamps](https://github.com/supabase/mcp/issues/241)

## Verified mapping

Each row maps a **local main-branch file whose full SQL was applied** to the server-generated remote migration version recorded by the Supabase MCP API.

| Local version (from repository filename) | Remote version (MCP-generated) | Migration name |
|---|---|---|
| `20261115000000` | `20261118225317` | `v1_domain_crm_conversations_tickets_rag_ai_widget_voice` |
| `20261115010000` | `20261118225323` | `v1_least_privilege_and_security_remediation` |
| `20261115020000` | `20261118225330` | `v1_customer_portal_notifications_and_readiness` |
| `20261116000000` | `20261118225335` | `v1_voice_ownership_and_customer_claim_security` |
| `20261117000000` | `20261118225341` | `v1_multitenancy_invitations_channels_billing_privacy` |
| `20261117010000` | `20261118225346` | `v1_phase1_stabilization_and_rls_hardening` |
| `20261119000000` | `20261118225353` | `phase1_1_security_persistence_hardening` |
| `20261119010000` | `20261118225403` | `atomic_team_invitation_acceptance` |
| `20261119020000` | `20261118225413` | `customer_deletion_outbox` |

## Required procedure (AI Studio / authenticated repository shell)

1. Work on `main` only. Fetch latest `main` before doing anything.
2. Confirm `supabase/migrations/` contains every local version in the table, with exactly the recorded SQL. Do not modify the migration files.
3. Use the currently supported Supabase CLI v3. Link only to project `elsnfkftiyxutdcsswee`:
   ```bash
   supabase --version
   supabase link --project-ref elsnfkftiyxutdcsswee
   supabase migration list --remote
   ```
4. Inspect the output. Confirm all nine remote versions in this table are present, and confirm the actual database schema contains the objects from the corresponding SQL. If any row does not match, **STOP** and report the discrepancy. Do not guess.
5. Only after the exact nine-to-nine mapping is confirmed, repair the remote history metadata. Mark repository filename versions as applied:
   ```bash
   supabase migration repair \
     20261115000000 20261115010000 20261115020000 \
     20261116000000 20261117000000 20261117010000 \
     20261119000000 20261119010000 20261119020000 \
     --status applied --remote
   ```
6. Remove only the nine server-generated orphan history timestamps:
   ```bash
   supabase migration repair \
     20261118225317 20261118225323 20261118225330 \
     20261118225335 20261118225341 20261118225346 \
     20261118225353 20261118225403 20261118225413 \
     --status reverted --remote
   ```
   The hosted CLI requests confirmation for migration-history repair. Confirm only after reviewing the exact nine timestamps. For an unattended script use `--yes` only after this manual verification.
7. Verify history alignment:
   ```bash
   supabase migration list --remote
   supabase db push --dry-run --remote
   ```
   Expected: all local versions have matching remote versions and the dry run reports no pending migration changes. If the dry run proposes any migration, do not run `db push`; stop and report it.
8. Record the CLI version, before/after migration list, dry-run output, exact commit SHA and timestamp in `docs/BUILD_LOG.md`.

## Hard prohibitions

- Do not run `supabase db push` without `--dry-run` for this repair task.
- Do not run `supabase db reset`, `migration up`, `migration down`, or any replay of the nine SQL files.
- Do not edit `supabase_migrations.schema_migrations` using SQL or direct PostgREST.
- Do not change the migration file names, SQL contents, `package.json`, or `bun.lock`.
- Do not connect to a different Supabase project.
- Do not make other schema changes as part of history repair.
- Do not claim repair succeeded unless the post-repair migration list and dry run are captured.

## Live schema evidence at the time of writing

- PostgreSQL 17.11.0.018; project status `ACTIVE_HEALTHY`.
- 41 public tables, all 41 with RLS enabled.
- Two private Storage buckets: `knowledge-documents`, `portal-attachments`.
- pgvector extension version 0.8.2.
- Tenants: 1; app users: 0; memberships: 0; customers: 0; conversations: 0; tickets: 0; subscriptions: 1.
- Security Advisor: 0 findings. Health Advisor: 0 findings.
- The database has no synthetic customer or conversation data from the SQL regression tests; fixtures were transaction-rolled back.

This file records a repair plan; it does not itself mean migration history has been reconciled.
