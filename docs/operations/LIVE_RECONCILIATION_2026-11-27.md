# RADMUX AI — Live Project Reconciliation & Operational Handoff

**Assessment date:** 2026-11-27  
**Repository:** `RADMUX-ai/Radmux-voice-backup`  
**Source-of-truth branch:** `main`  
**Main SHA after operational report merge:** `72379767d597affc995d433c7a88525947bbd099`  
**Release decision:** `NO-GO` for commercial launch; auth code fix merged, but full live acceptance and owner onboarding are not complete.

> This addendum supersedes older counts and statuses in the November 25 cloud-readiness and migration runbooks where they conflict with the live evidence below. It does not authorize production migration repair, owner provisioning, knowledge publication, or worker mutations.

## 1. GitHub, CI and Vercel

- PR #14 (Firebase provider-probe uncertainty fix) merged by squash.
- Merge commit: `a156cd10a2f5f223d35ee023ca91530a2bdc7876`.
- PR #14 CI: `45894544196` — all 45 steps passed; `verify`, local UI acceptance, and WebKit customer-registration acceptance succeeded.
- Main push CI run #490: `45897909775` — all three jobs succeeded: `verify`, local UI acceptance/screenshot retention, and WebKit customer-registration acceptance. Both UI and WebKit artifacts were retained.
- A deliberate Vercel Production deployment was created from code SHA `a156cd10a2f5f223d35ee023ca91530a2bdc7876`: deployment `dpl_HHVFstRAWHZKpt8Su1X2zfxB3ot4`, state `READY`. The canonical alias `https://radmux-voice-backup.vercel.app` is assigned to this deployment. Automatic Git deployment remains disabled intentionally.
- Vercel build completed successfully and emitted only `dist/index.html`, `dist/widget/radmux-loader.js`, and the hashed CSS/JS bundles in its reported output. The build emitted a non-fatal warning that the main JS chunk is about 1.34 MB minified (346.75 kB gzip); code splitting is a follow-up performance task.
- No Vercel runtime logs or runtime errors were observed for this deployment in the first 15-minute window; this is not a substitute for a real browser sign-in test.
- Existing Production alias remains `https://radmux-voice-backup.vercel.app`; SSO protection applies to Preview, not the Production alias.

## 2. Firebase login correction merged

The provider probe now distinguishes an explicit provider-disabled response from an inconclusive API/service/network failure:
- Explicit `OPERATION_NOT_ALLOWED` / `PROVIDER_DISABLED` can establish `BLOCKED`.
- API-key restrictions, non-provider HTTP errors, and incomplete success responses remain `UNVERIFIED`; they must not disable Google Sign-In.
- Regression cases cover explicit disablement, API-key/service restriction, and incomplete provider response.
- Email/Password remains fail-closed unless verified active.
- The login form displays disabled state on unavailable password fields.

This is a code/CI result, not proof that the live Google OAuth flow, Firebase email/password provider, or first-owner identity bootstrap has succeeded.

## 3. Supabase Production — corrected live migration inventory

Project: `elsnfkftiyxutdcsswee` (`radmux-platform`), PostgreSQL 17.11, `ACTIVE_HEALTHY`.

Direct Supabase migration-list result at this assessment:
- Local sequential migrations: 26.
- Remote migration-history rows: 26.
- All 26 local SQL migrations have a corresponding applied remote history record.
- The first 8 foundation entries retain their matching timestamps.
- The remaining 18 remote records use Supabase-generated timestamps/names and require history-only reconciliation against the exact local files.
- Genuinely pending SQL migrations: **0**.

The six migrations that were still pending in the November 25 runbook are now present in Production under these remote versions:

| Local migration | Remote version | Remote name |
|---|---:|---|
| `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql` | `20261126132357` | `phase2_5_closure_privacy_and_voice_idempotency` |
| `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql` | `20261126132415` | `phase2_5_portal_voice_conversation_and_turn_idempotency` |
| `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql` | `20261126132422` | `phase2_5_atomic_voice_turn_finalization_and_crash_recovery` |
| `20261123000000_first_owner_operator_api.sql` | `20261126132431` | `first_owner_operator_api` |
| `20261123010000_private_operational_tables_rls_hardening.sql` | `20261126132438` | `private_operational_tables_rls_hardening` |
| `20261125090000_pilot_registration_atomicity_and_rate_limits.sql` | `20261126132514` | `pilot_registration_atomicity_and_rate_limits` |

The older twelve mappings remain unchanged. Thus the correct current state is **26 applied / 26 remote / 18 history mappings requiring reconciliation / 0 pending SQL**. Do not replay any migration SQL. Before history repair, the owner must still provide a full recoverable PostgreSQL backup, a successful isolated PostgreSQL 17 restore, Storage-object accounting, and an approved release window. Use Supabase CLI migration repair only after a fresh exact comparison; do not edit `supabase_migrations.schema_migrations` through SQL.

## 4. Live database security and domain objects

Read-only PostgreSQL catalog checks:
- Public tables: 41; RLS enabled 41/41; FORCE RLS 41/41.
- Private operational tables: 6; RLS enabled 6/6; FORCE RLS 0/6; zero policies on these private tables.
- The private-table migration explicitly intends RLS enabled with no policies and deliberately does not FORCE RLS. Direct ACLs show only `postgres`; no direct `anon`, `authenticated`, or `service_role` table grants.
- Sensitive SECURITY DEFINER RPCs are executable by `service_role` only; checks returned false for `anon` and `authenticated` on first-owner provisioning, quota, privacy, webhook, and voice idempotency functions.
- `radmux_provision_initial_tenant_owner` exists.
- Voice session/portal idempotency and durable voice-turn begin/finalize RPCs exist.
- Business registration's actual RPC is `radmux_create_tenant_with_owner_idempotent` (not `radmux_register_business_atomic`); distributed rate limiting is `radmux_consume_business_registration_rate_limit`. Both exist and are service-role-only.
- Storage has two private buckets: `knowledge-documents` and `portal-attachments`; 0 Storage objects were observed.

Security Advisor reports six informational `rls_enabled_no_policy` notices for the private queue/idempotency tables. These are intentional private-schema, postgres-owned, SECURITY DEFINER-only tables with no direct API-role grants; they are not a reason to add public policies. Reassess if ownership or grants change.

## 5. Live business data and AI readiness

Current row counts:
- Tenants: 1 (`arasb-diesel`).
- App users: 0; memberships: 0.
- Customers, conversations, messages, tickets: 0.
- Knowledge documents: 4, all `draft`; all 4 have no Storage path.
- Knowledge chunks: 482, all using `deterministic-hybrid-64d`; this is not Gemini semantic embedding.
- AI runs: 0; voice sessions: 0; widget installations: 0; channel integrations: 0.
- `pg_cron` is not installed.

Do not publish the four Draft documents until source binaries are stored privately, OCR/source facts are reviewed, commercial facts are approved, and validity dates are recorded. Do not present the deterministic hybrid vectors as live Gemini embeddings or a completed semantic RAG evaluation.

## 6. Worker scheduler — now LIVE and observed

Cloudflare account contains Worker `radmux-worker-scheduler` with:
- Cron `* * * * *` → webhook dispatcher every minute.
- Cron `*/2 * * * *` → privacy deletion worker every two minutes.
- Secret binding `RADMUX_WORKER_SECRET` exists (value not read).
- Worker observability and persistent invocation logs are enabled.

Cloudflare telemetry query for the last 24 hours returned real scheduled invocations. Observed recent webhook requests returned HTTP 200 with `processed=0, delivered=0, failed=0`; privacy requests returned HTTP 200 with `processed=0, completed=0, failed=0`. This proves scheduler-to-Vercel authentication and endpoint reachability. It does **not** prove deletion or webhook delivery against real queued records; there are currently no queue items.

## 7. Remaining release blockers and exact next actions

### P0 — Owner identity and authentication
1. Owner must sign in through the Production Google login using the approved account.
2. Confirm Firebase email is verified and the Firebase → Supabase identity bootstrap creates the matching active `app_users` row.
3. Execute the protected first-owner path only after the verified identity exists; it must create exactly one active `tenant_owner` membership and one audit event.
4. Immediately remove the one-time `RADMUX_FIRST_OWNER_TENANT_SLUG` and `RADMUX_FIRST_OWNER_EMAIL` allowlist variables after owner provisioning is verified; rotate/remove the operator secret according to the runbook.
5. Verify `GET /api/v1/identity/me`, sign out/in, and verify tenant RBAC from PostgreSQL.

### P0 — controlled Production release
1. Finish main CI run #490, including local UI artifact and WebKit jobs.
2. Verify the merged SHA's Vercel build in the existing project; inspect the exact build bundle and confirm the public-asset allowlist excludes internal AI Studio corpus/ZIPs.
3. Perform a deliberate deployment to the existing Vercel project only after final release checks. Keep automatic Git deployment disabled.
4. Reconcile migration history only after full backup/restore evidence; do not rerun SQL migrations because all 26 are already applied.

### P1 — AI, knowledge, portal and integrations
1. Verify server-only Gemini/Firebase/Supabase secret values through runtime diagnostics without disclosing them.
2. Run a real Gemini text request and persist one `ai_runs` + evidence record.
3. Upload source documents to the private knowledge bucket; review and approve the four Draft documents; run ingestion with the configured Gemini embedding model; evaluate grounded answers and price/validity guardrails.
4. Run two-account operator/customer end-to-end tests for CRM, conversation, ticket, customer portal, and tenant isolation.
5. Test actual microphone → Gemini Live → audio response, interruption/resume, quota settlement, and durable-turn recovery.
6. Install the widget on an authorized external host and verify CORS, session, chat, and voice.
7. Configure real webhook endpoint credentials and run a controlled signed-delivery test; exercise privacy deletion only with a dedicated disposable test customer after backup and approval.
8. Keep customer-facing commercial launch at `NO-GO` until all critical live workflows have production evidence.

## 8. Actions deliberately not performed

- No production database writes, DDL, migration-history repair, or replay.
- No owner membership creation; it requires the owner's real Firebase sign-in and verified identity.
- No publication of Draft knowledge documents.
- No test customer, webhook, privacy deletion, or synthetic voice session was created.
- No Vercel deployment or alias promotion was performed by this reconciliation.
- No secrets were decrypted, copied, or exposed.
