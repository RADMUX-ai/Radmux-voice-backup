# RADMUX AI — Cloud Readiness & Security Audit Report

**Date:** 2026-11-21  
**Repository:** `RADMUX-ai/Radmux-voice-backup` (`main`)  
**Target Supabase Project Ref:** `elsnfkftiyxutdcsswee` (`radmux-platform`, `us-east-1`, PostgreSQL `17.11`)  
**Target Environment Classification:** **`ENVIRONMENT_UNVERIFIED`** (Live Supabase Cloud metadata and credentials are NOT accessible from this local execution container)

---

## 1. Executive Cloud Verification Boundary

Strict engineering honesty requires separating what was **directly verified in this repository** from what remains **blocked on live operator credentials**:

| Gate | Status | Evidence / Reason |
|---|---|---|
| Local migration inventory (`supabase/migrations/`) | **VERIFIED** | 23 sequential `.sql` files (`20261108222538` through `20261120000000`), `41` `public` tables, `4` `private` operational tables |
| Local PostgreSQL 17 clean replay + `0002`–`0017` SQL tests + `supabase db lint` | **VERIFIED IN CI (Prior Baseline)** | Recorded on verified code SHA `194af077ca7126c8c004346b15236bd7ab480556` (GitHub Actions Run `44770107254`, 40/40 steps PASS); local container lacks `docker`/`supabase`/`psql` |
| Live Supabase Cloud (`elsnfkftiyxutdcsswee`) environment classification | **`ENVIRONMENT_UNVERIFIED`** | Container has zero `SUPABASE_*`, `FIREBASE_*`, `GEMINI_*`, or `VERCEL_*` environment variables and no `supabase` CLI |
| Remote migration history repair (9-to-9 MCP alignment) | **PENDING / BLOCKED** | Must be executed by an authenticated operator using Supabase CLI v3 against `elsnfkftiyxutdcsswee` per `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md` |
| Remote push of 6 pending migrations (`20261119030000`–`20261120000000`) | **PENDING / BLOCKED** | Blocked behind history repair, verified backup/PITR confirmation, and explicit owner release approval |
| Vercel Production deployment (`vercel.json`) | **PAUSED (INTENTIONAL)** | `vercel.json` retains `"git": { "deploymentEnabled": false }`; untouched |
| External workers (`privacy-deletions`, `webhooks`) | **NOT OPERATIONAL** | Routes exist in `server/v1/api-router.ts` (protected by `RADMUX_WORKER_SECRET`/`CRON_SECRET`), but `internal` is intentionally absent from `vercel.json` rewrites and no production scheduler is active |

---

## 2. Target Project Identity Verification Checklist (For Operator Execution)

Because this container cannot connect to the Supabase Management API or database host, the project owner must confirm whether `elsnfkftiyxutdcsswee` (`radmux-platform`) is **Staging**, **Development**, or **Production** before running any history repair or migration push:

```bash
supabase --version
supabase projects list
supabase link --project-ref elsnfkftiyxutdcsswee
supabase migration list --remote
```

Required confirmations before classifying the target environment:
1. Confirm whether live paying tenant or customer records exist in `public.tenants`, `public.app_users`, `public.customers`, and `public.conversations`.
2. Confirm whether `elsnfkftiyxutdcsswee` is the sole project or whether a separate Staging Supabase project should be provisioned first.
3. Confirm Supabase plan tier (Free / Pro / Team) and verify whether Point-in-Time Recovery (PITR) or Daily Backups are enabled in Dashboard -> Database -> Backups.
4. Confirm Firebase Third-Party Auth binding (`gen-lang-client-0822250250`) under Dashboard -> Authentication -> Third-Party Auth.

---

## 3. Deep Security Audit: `private.privacy_deletion_jobs` & All `private.*` Tables

This section investigates the Supabase Security Advisor / linter warning regarding **RLS disabled on `private.privacy_deletion_jobs`** (and by extension all 4 operational tables in schema `private`: `private.privacy_deletion_jobs`, `private.quota_reservations`, `private.webhook_outbox_deliveries`, `private.voice_turn_idempotency`).

### 3.1 Exact Static SQL Evidence (Verified from Migrations #2, #3, #17–#23)

1. **Schema `private` Privilege Posture:**
   - Migration #2 (`20261108225141_u0_2_identity_security_hardening.sql`, lines 9–10):
     - `REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;`
     - `GRANT USAGE ON SCHEMA private TO authenticated, service_role;`
   - Migration #3 (`20261108225356_u0_2_service_role_rpc_lockdown.sql`, line 7):
     - `REVOKE USAGE ON SCHEMA private FROM service_role;`
   - **Net Schema ACL:**
     - `PUBLIC`: NO privileges on schema `private`.
     - `anon`: NO privileges on schema `private`.
     - `service_role`: NO `USAGE` on schema `private`.
     - `authenticated`: Retains `USAGE ON SCHEMA private` **solely** so `public.*` RLS policies can invoke the 5 `SECURITY DEFINER` helper functions (`private.expected_firebase_project_id()`, `private.current_app_user_id()`, `private.is_active_tenant_member()`, `private.has_tenant_role()`, `private.has_tenant_permission()`).

2. **Table Ownership & Direct Table Privileges (`private.privacy_deletion_jobs` + sibling `private.*` tables):**
   - `ALTER TABLE private.privacy_deletion_jobs OWNER TO postgres;` (`20261119020000`, line 26)
   - `REVOKE ALL ON TABLE private.privacy_deletion_jobs FROM PUBLIC, anon, authenticated, service_role;` (`20261119020000`, line 27)
   - Identical `OWNER TO postgres` + `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` are enforced on:
     - `private.quota_reservations` (`20261119040000`, lines 40–41)
     - `private.webhook_outbox_deliveries` (`20261119050000`)
     - `private.voice_turn_idempotency` (`20261119070000`)

3. **`SECURITY DEFINER` RPC Surface & Search Path Hygiene:**
   - Every RPC touching `private.privacy_deletion_jobs` (`public.radmux_queue_customer_deletion`, `public.radmux_claim_privacy_deletion_job`, `public.radmux_record_privacy_deletion_stage`, `public.radmux_complete_privacy_deletion_job`, `public.radmux_fail_privacy_deletion_job`):
     - Is declared `SECURITY DEFINER` with locked `SET search_path = pg_catalog, public, private`.
     - Explicitly checks `v_role IS DISTINCT FROM 'service_role'` from JWT claims and raises `42501` if invoked by `anon` or `authenticated`.
     - Executes `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`.
   - Migration #21 (`20261119060000`) additionally enforces `privacy_deletion_jobs_uid_lifecycle_check` so completed jobs scrub `firebase_uid = NULL` (zero raw PII retained after erasure).

4. **PostgREST Data API Schema Exposure:**
   - `supabase/config.toml` does NOT expose `private` to PostgREST (`public` only by default in Supabase).
   - Operators must still verify in Dashboard -> Settings -> API -> Exposed Schemas that `private` is **NOT** listed (only `public` and `graphql_public` if enabled).

### 3.2 Risk Verdict & Defense-in-Depth Recommendation

- **Direct Exposure Assessment:** **`NO ACTIVE DATA API OR API-ROLE EXPOSURE`** assuming PostgREST `exposed_schemas` excludes `private`. Neither `anon`, `authenticated`, nor `service_role` holds any table privilege (`SELECT`/`INSERT`/`UPDATE`/`DELETE`) on `private.privacy_deletion_jobs`, and `anon`/`service_role` lack even schema `USAGE`.
- **Why an RLS Warning Can Appear:** Automated linters inspect tables where `relrowsecurity = false`, especially when `authenticated` holds `USAGE` on the containing schema.
- **Safe Defense-in-Depth Hardening (Optional Future Additive Migration #24 — NOT applied automatically here):**
  - Enabling `ALTER TABLE private.privacy_deletion_jobs ENABLE ROW LEVEL SECURITY;` (and the same for the other 3 `private.*` tables) **WITHOUT** `FORCE ROW LEVEL SECURITY` and **WITH ZERO permissive policies** satisfies RLS linters and blocks accidental future table grants to `authenticated`/`anon`, while **NOT breaking** `postgres`-owned `SECURITY DEFINER` worker RPCs (because PostgreSQL table owners bypass RLS unless `FORCE ROW LEVEL SECURITY` is set).
  - **CRITICAL WARNING:** Do **NOT** apply `FORCE ROW LEVEL SECURITY` without an explicit owner policy on `private.*` tables, or `postgres`-owned `SECURITY DEFINER` worker RPCs (`radmux_claim_privacy_deletion_job`, `radmux_finalize_voice_turn_atomic`, etc.) would be blocked from reading/writing operational queue rows!

### 3.3 Operator SQL Verification Script (Read-Only)

Run this read-only audit query in Supabase SQL Editor against `elsnfkftiyxutdcsswee`:

```sql
-- 1. Verify schema private ACLs
SELECT nspname, nspacl
FROM pg_namespace
WHERE nspname = 'private';

-- 2. Verify ownership, RLS flag, and zero table grants to API roles
SELECT c.relname,
       pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls,
       c.relacl
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'private' AND c.relkind = 'r'
ORDER BY c.relname;

-- 3. Verify all public tables (must be 41, all with RLS + FORCE RLS)
SELECT count(*) AS public_tables,
       count(*) FILTER (WHERE c.relrowsecurity) AS rls_enabled_count,
       count(*) FILTER (WHERE c.relforcerowsecurity) AS force_rls_count
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r';
```

---

## 4. Backup, PITR & Recovery Strategy

1. **Before Any Remote Migration Repair or Push:**
   - Capture an on-demand logical backup (`pg_dump --schema-only` and full data dump via Supabase CLI or Dashboard backup snapshot) and verify PITR status.
   - Verify `supabase migration list --remote` matches the exact 17-applied / 6-pending inventory in `docs/operations/MIGRATION_RECONCILIATION_MATRIX.md`.
2. **Rollback vs Forward-Recovery Policy:**
   - All 6 pending migrations (`20261119030000`–`20261120000000`) are **strictly additive** and transaction-wrapped (`BEGIN; ... COMMIT;`). If any single migration fails mid-statement, PostgreSQL rolls back that transaction atomically.
   - Never run `supabase db reset` or destructive `DROP TABLE` rollbacks on a shared cloud database. Use **forward-fix additive migrations** for schema defects, or restore to the pre-window PITR timestamp if a catastrophic operational failure occurs.
3. **Storage Buckets (`knowledge-documents`, `portal-attachments`):**
   - Both buckets MUST remain **private** (`public = false`) with path-scoped RLS (`<tenantId>/...`).
   - Document deletion/cleanup relies on `SupabasePortalStorageCleaner` full pagination and residual object verification before recording `storage_cleaned`.

---

## 5. Staging vs Production Deployment Posture

- **Production (`vercel.json`):** Remains **intentionally paused** (`"git": { "deploymentEnabled": false }`). Worker routes (`/api/v1/internal/workers/*`) are intentionally excluded from `vercel.json` rewrites until the 6 pending migrations are applied to cloud and secrets (`RADMUX_WORKER_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_*`, `GEMINI_API_KEY`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`) are provisioned in a staging Vercel environment.
- **Recommended Staging Activation Path (External Operator Action):**
  1. Provision or confirm Staging Supabase project + verify PITR/backup.
  2. Run migration history reconciliation + `supabase db push --dry-run --remote` -> apply the 6 pending migrations.
  3. Configure Firebase Third-Party Auth + server-only secrets in a dedicated Vercel Preview/Staging environment.
  4. Verify live Firebase JWT -> Supabase RLS -> Gemini AI -> Private Storage -> Worker endpoints -> External Widget -> Cross-instance Realtime before authorizing any production launch.
