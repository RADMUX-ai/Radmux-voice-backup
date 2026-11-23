# RADMUX AI — Current Cloud Readiness & Operational Safety Report

**Date:** 2026-11-23  
**Tested code SHA:** `d52a3994483c257d81aee993a5107e56da2a4d47`  
**GitHub Actions:** [Run #392 — SUCCESS](https://github.com/RADMUX-ai/Radmux-voice-backup/actions/runs/45178797468)  
**Supabase:** `elsnfkftiyxutdcsswee` / `radmux-platform`, PostgreSQL 17.11, `ACTIVE_HEALTHY`  
**Environment:** **`ENVIRONMENT_UNVERIFIED`** — do not assume Staging or Production.

## 1. Release Decision

**Local engineering gate: PASS. Staging/live-cloud gate: BLOCKED. Commercial Production: NO-GO.**

Run #392 passed 41/41 main verification steps and 11/11 local UI-artifact steps. It replayed all 25 repository migrations on clean PostgreSQL 17, ran SQL suites `0002`–`0018`, completed `supabase db lint --fail-on error`, TypeScript, Production Build, browser/server boundary and zero-Firestore scans, application regression tests, and a 9-screen desktop/mobile acceptance capture.

This is local CI evidence. It does **not** mean that remote migrations were pushed, Firebase/Gemini credentials are configured, or current `main` is deployed to Vercel.

## 2. Directly Verified Supabase Cloud Snapshot

All checks below were read-only; no DDL, migration, secret, worker, or deployment mutation was executed.

| Item | Observed |
|---|---|
| Project | `radmux-platform` / `elsnfkftiyxutdcsswee` |
| Status / PostgreSQL | `ACTIVE_HEALTHY` / `17.11` |
| Environment role | `ENVIRONMENT_UNVERIFIED` |
| Recorded remote migration rows | `17` |
| Local repository migrations | `25` |
| Expected pending migrations | `8` (#18–#25) |
| Public tables | `41` |
| Public tables with RLS + FORCE RLS | `41/41` |
| Private operational tables currently present | `1` (`private.privacy_deletion_jobs`) |
| Storage buckets | `knowledge-documents`, `portal-attachments` — both private |
| Extensions checked | `vector` present; `pg_cron` absent |

Current row counts: `tenants=1`, `app_users=0`, `memberships=0`, `customers=0`, `conversations=0`, `tickets=0`. One Tenant row does not establish whether this project is a disposable Staging target or protected Production data. The owner must classify it before any migration or write-oriented test.

## 3. Migration History and Missing Cloud Objects

The remote history contains eight aligned foundation versions plus nine MCP-generated timestamps corresponding to already-applied V1 migrations. The following eight local files remain genuinely pending and must be executed, not marked applied:

1. `20261119030000_privacy_deletion_worker_rpcs.sql`
2. `20261119040000_atomic_subscription_quota_reservations.sql`
3. `20261119050000_webhook_event_outbox_dispatcher.sql`
4. `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`
5. `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`
6. `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`
7. `20261123000000_first_owner_operator_api.sql`
8. `20261123010000_private_operational_tables_rls_hardening.sql`

Read-only preflight confirmed that the base `private.privacy_deletion_jobs` table exists, but the later lease fields are absent; `private.quota_reservations`, `private.webhook_outbox_deliveries`, and `private.voice_turn_idempotency` do not exist remotely yet. The worker, quota, webhook, voice-finalization, and first-owner RPCs checked during preflight were also absent.

Never repair history or run `supabase db push` merely to align counts. First reconcile the nine historical timestamp pairs according to `SUPABASE_MIGRATION_HISTORY_REPAIR.md`; then require a dry-run proposing exactly #18–#25 and nothing else. Verify backup/PITR and target environment before a separately authorized push.

## 4. Private Schema RLS Warning and Remediation

The existing `private.privacy_deletion_jobs` currently has RLS disabled and FORCE disabled. Direct table DML privileges for `anon`, `authenticated`, and `service_role` are absent in the inspected ACLs.

A diagnostic inconsistency remains documented: Supabase's table-list response surfaced an RLS-disabled warning, while the standalone Security Advisor query returned no lint entries. Catalog flags and ACLs were checked directly; do not dismiss the table-list warning because the Advisor response was empty.

New local migration #25:
- requires all four operational private tables to exist and be owned by `postgres`;
- refuses to continue if any of those tables already has policies;
- enables RLS with zero policies;
- revokes direct table privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role`;
- verifies RLS is enabled and FORCE remains disabled.

It deliberately avoids FORCE RLS because trusted postgres-owned SECURITY DEFINER worker RPCs rely on normal table-owner bypass. SQL test `0018_private_operational_tables_rls_hardening.sql` checks ownership, RLS flags, zero policies, and direct role privileges. This hardening is verified in local CI only; #25 is **not** applied to Cloud.

## 5. Vercel Deployment and Secrets

The connected Vercel project is `radmux-voice-backup`. Project metadata reports `live=false`; the latest READY production deployment belongs to an older commit (`4ee893b63db0c197744761f428c7db79168f1099`), not the tested SHA. There is no confirmed current-main deployment.

Production auto-deployment remains intentionally disabled in `vercel.json` (`deploymentEnabled: false`). Current source includes the V1 API domain rewrites, including `internal`, but those changes are not active on the old deployment. SSO protection is enabled and no custom domain is configured.

Vercel environment inventory: 21 variables, all targeted to **Production**, with no Preview-specific variables. Only names/targets were inspected; secret values were not read. Missing server-side variables include:

- `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`;
- `GEMINI_API_KEY`;
- `RADMUX_FIRST_OWNER_PROVISIONING_SECRET`;
- `RADMUX_WORKER_SECRET` or `CRON_SECRET`;
- `RADMUX_WEBHOOK_ENCRYPTION_KEY`.

Firebase Project ID is configured as `gen-lang-client-0822250250`. Firebase Console setup and live auth verification are delegated to Google AI Studio; no Firebase fix is claimed here.

## 6. Workers, Voice, and Provider Readiness

- `pg_cron` is not installed; there is no verified scheduled worker execution.
- Do not activate privacy-deletion or webhook workers without the pending migrations, secrets, a tested scheduler, and delivery verification.
- Gemini model identifiers exist in Vercel, but `GEMINI_API_KEY` is absent; live text and Gemini Live audio round-trips are not verified.
- Gemini Live browser/session contracts pass local regression tests; that is not proof of a real provider audio round-trip.
- Widget loader/API routing pass local build/security checks, but the current Vercel deployment is old and the live external-origin conversation workflow has not been verified.

## 7. Actions Not Performed

- No migration history repair or remote `supabase db push`.
- No remote DDL or Storage policy mutation.
- No Firebase Console or Firebase Admin credential mutation.
- No Vercel secret mutation or deployment.
- No Worker/Cron activation or production unpause.
- No new paid cloud project or scheduler provisioning.

Before any live change, the owner must classify `elsnfkftiyxutdcsswee`, approve the intended target, verify backup/PITR and restore readiness, supply missing provider secrets through secure secret management, and authorize a controlled Staging verification window. Production remains **NO-GO** until real Firebase → Supabase → Gemini → Widget/Portal → Worker workflows and cross-tenant controls pass in an approved environment.
