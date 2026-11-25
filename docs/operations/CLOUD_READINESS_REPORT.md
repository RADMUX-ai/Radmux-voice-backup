# RADMUX AI — Production Cloud Readiness & Operational Safety Report

**Live reconciliation:** 2026-11-25  
**Repository:** `RADMUX-ai/Radmux-voice-backup`  
**Current main snapshot at reconciliation:** `36872e7afa3e9226137dd0929882181ca8903bd7`  
**Supabase:** `radmux-platform` / `elsnfkftiyxutdcsswee` — PostgreSQL 17.11 — `ACTIVE_HEALTHY`  
**Environment:** Production — explicitly confirmed by the project owner  
**Vercel:** `radmux-voice-backup` — automatic Git deployment disabled; production deployment remains on old commit `4ee893b63db0c197744761f428c7db79168f1099`

> This report supersedes the November 23 cloud snapshot. The target is Production, not Staging. No migration was applied by this reconciliation session. All Supabase queries described here were read-only.

## 1. Release decision

**Production release: NO-GO.** Important implementation and cloud progress exists, but the application has not been brought to a verified live release state.

Current blockers:
1. Six local migrations are genuinely pending (`20261119060000`–`20261125090000`); twelve remote migration history timestamps must be reconciled first.
2. A recoverable Production backup and a successful restore test have not been provided or proven.
3. No first owner or tenant membership is present; user, customer and conversation operations have no live records.
4. Gemini/Firebase Production environment-variable records exist but are encrypted and their values cannot be inspected through the connected Vercel tool. Their actual value, format and runtime functionality are unverified.
5. Worker/operator secrets are provisioned as Production-only Vercel secrets, but no external scheduler is configured or observed; `pg_cron` is not installed.
6. The current Production deployment is still on an old commit and does not contain the latest code changes.
7. Live Firebase login, Gemini chat/Live/TTS, actual external widget, private document upload, and multi-tenant browser workflows remain unverified.

## 2. Supabase Production — live evidence

| Check | Live result |
|---|---:|
| Project | `radmux-platform` |
| Project ref | `elsnfkftiyxutdcsswee` |
| PostgreSQL | 17.11.0.018 |
| Project health | `ACTIVE_HEALTHY` |
| Organization plan | Free |
| Public tables | 41 |
| Public tables with RLS | 41 / 41 |
| Public tables with FORCE RLS | 41 / 41 |
| Private operational tables | 3 |
| Private operational tables with RLS | 0 / 3 |
| Storage buckets | 2 private |
| Storage objects | 0 observed |
| `vector` | 0.8.2 installed |
| `pg_cron` | available, not installed |
| Security Advisor | 0 lint rows returned by `get_advisors`; separate table-list/catalog audit flagged the three private operational tables with RLS disabled as Critical |
| Health Advisor | 0 findings in latest query |
| Performance Advisor | 52 informational unindexed-FK findings |

### 2.1 Operational private schema

The following private tables currently exist:
- `private.privacy_deletion_jobs`
- `private.quota_reservations`
- `private.webhook_outbox_deliveries`

All three currently have RLS disabled and FORCE RLS disabled. The direct table-grant audit showed only the `postgres` role with table DML/DDL-style privileges; no `anon`, `authenticated`, or `service_role` direct table grants were returned. The separate final hardening migration remains pending. The `private` schema is not treated as a substitute for the pending least-privilege migration.

The following objects are confirmed present:
- Privacy deletion claim/complete/fail RPCs.
- Quota reserve/settle/release RPCs.
- Webhook enqueue/claim/complete RPCs.
- Webhook outbox triggers on conversations, customers, privacy requests, messages and tickets.

The following are not present:
- `private.voice_turn_idempotency`.
- Durable voice session/turn/finalization RPCs.
- Initial tenant-owner provisioning RPC.

### 2.2 Production row counts

| Entity | Rows |
|---|---:|
| Tenants | 1 |
| Tenant settings | 1 |
| App users | 0 |
| Memberships | 0 |
| Customers | 0 |
| Conversations | 0 |
| Messages | 0 |
| Tickets | 0 |
| Knowledge sources | 4 |
| Knowledge documents | 4 |
| Knowledge document versions | 4 |
| Knowledge chunks | 482 |
| AI runs / evidence | 0 / 0 |
| Voice sessions | 0 |
| Widget installations | 0 |
| Channel integrations | 0 |
| Usage records | 0 |
| Storage objects | 0 |

The single tenant is `arasb-diesel` (آراسب دیزل). The four knowledge documents are all Draft, have no `storage_path`, and are not approved for customer-facing retrieval. All 482 chunks have 64-dimensional `deterministic_hybrid_64d` feature-hash vectors; this is not Gemini semantic embedding. The current retrieval implementation combines lexical matching with the same deterministic vector space, so the stored vectors are internally consistent, but retrieval relevance still needs evaluation on an approved published corpus.

The assistant configuration has strict grounding, prompt-injection and price-disclosure guardrails enabled. It is configured for Persian and Gemini model identifiers, but no real AI run has been recorded.

**Do not publish these Draft documents.** The uploaded commercial facts include pending review, OCR ambiguity and time-sensitive price/condition data. Owner/sales-manager approval and effective validity dates are required before customer use.

## 3. Migration reconciliation — corrected live state

| Item | Count |
|---|---:|
| Local sequential migrations | 26 |
| Remote history records | 20 |
| Foundation entries already aligned | 8 |
| Previously applied migrations with 9 MCP-generated timestamps | 9 |
| Newly applied local migrations 19030000–19050000 with generated timestamps | 3 |
| Timestamp records needing history reconciliation | 12 |
| Genuinely pending local migrations | **6** |

The three newly present remote records map to:
- `20261125085333 / privacy_deletion_worker_rpcs` → local `20261119030000`.
- `20261125085352 / atomic_subscription_quota_reservations` → local `20261119040000`.
- `20261125085415 / webhook_event_outbox_dispatcher` → local `20261119050000`.

The six genuinely pending migrations are:
- `20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql`
- `20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql`
- `20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql`
- `20261123000000_first_owner_operator_api.sql`
- `20261123010000_private_operational_tables_rls_hardening.sql`
- `20261125090000_pilot_registration_atomicity_and_rate_limits.sql`

The twelve-to-twelve history mapping, CLI repair commands, exact dry-run gate and prohibited operations are recorded in `docs/operations/SUPABASE_MIGRATION_HISTORY_REPAIR.md`.

**Do not run an old procedure that expects 8 pending migrations.** A mismatch in the live list or any dry-run other than exactly the six files above is a hard stop.

## 4. Backup and recovery gate

The Supabase organization is on the Free plan. A complete, restorable Production backup was not established in this session. The current execution environment does not have the Supabase CLI or `pg_dump`; no attempt was made to bypass this.

Before remote history repair or schema mutation:
1. Export the full PostgreSQL database using an authenticated operator environment and `pg_dump`.
2. Export Storage object bytes separately (the latest read-only audit showed 0 objects, but re-check at backup time).
3. Restore the dump to an isolated PostgreSQL 17 database.
4. Verify schema, functions, constraints, grants, RLS and row counts.
5. Record checksums and restore evidence.

A database dump without a successful restore test is not accepted as a recovery plan.

## 5. Vercel and provider configuration

### 5.1 Deployment

- Project: `radmux-voice-backup` (Vite).
- Automatic Git deployment: disabled.
- Production alias: `radmux-voice-backup.vercel.app`.
- Current Production SHA: `4ee893b63db0c197744761f428c7db79168f1099`.
- Current `main` has advanced beyond that SHA and is not deployed to Production.
- Project SSO protection is enabled.
- No deployment was created or promoted during this session.

### 5.2 Secret inventory — no values exposed

The following Vercel Production secret records exist:
- `GEMINI_API_KEY`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`

The connected Vercel API returned only encrypted metadata (`decrypted=false`) and did not provide the secret values. Therefore **their non-emptiness, format, service-account identity, validity and runtime success are unverified**. This corrects earlier reports that inferred empty values from an inability to decrypt them.

These values are targeted to Production only; Preview does not have an equivalent set and does **not** use a separate hosted Supabase Staging project (see `docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md` for the strict Preview vs Vercel Production boundary). Do not reveal or copy the key values into GitHub, logs, build output or chat.

`RADMUX_WORKER_SECRET`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`, and `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` are now configured as sensitive, Production-only Vercel variables; presence and target scope were verified without decrypting their values. `CRON_SECRET` is not configured because the preferred `RADMUX_WORKER_SECRET` is present. No external scheduler configuration or worker invocation has been verified. Keep workers disabled until schema migrations are applied, the current application is deployed and smoke-tested, and the scheduler has been configured and observed.

## 6. AI, RAG, Voice and Widget

### AI / RAG
- Text orchestration, Gemini Live ephemeral-token provisioning, TTS and transcription adapters exist in the current code.
- Current default model identifiers in code: `gemini-3.8-flash` (text), `gemini-3.1-flash-live-preview` (Gemini Live voice default), `gemini-embedding-001` (embeddings), `gemini-3.8-flash-lite-tts` (TTS), and `gemini-3.5-transcribe` (transcription).
- Code paths check for a configured Gemini key and fail closed instead of generating placeholder speech.
- Live provider round-trips are not verified (`CONFIGURED_UNVERIFIED` / `BLOCKED` when unconfigured), and no AI run is persisted in Production.
- Four Draft knowledge documents are excluded from published-only retrieval.

### Voice
- Both Admin and Customer Portal browser clients implement microphone PCM capture and audio playback.
- Server-side ephemeral token provisioning is implemented.
- TTS and audio transcription adapters are connected in the voice-turn path.
- Durable voice-turn idempotency/finalization RPCs are absent from Production until the six pending migrations are applied.
- No Production voice session exists; real microphone-to-Gemini-to-audio round-trip remains `NOT_VERIFIED`.

### Widget and static assets
- `public/widget/radmux-loader.js` is part of the public installation asset.
- The older Production source commit includes internal AI Studio corpus and commercial JSON under `public/assets/aistudio`. Its source also uses Vite's default public directory behavior. The Vercel project is SSO-protected, and the exact old deployed URL could not be independently retrieved in this session; do not describe public anonymous access as verified.
- A security correction has been committed to `main`: production builds disable Vite's automatic public-directory copy and emit an allowlisted set of public files. The allowlist excludes `assets/aistudio/**` and ZIP archives while retaining the widget loader.
- A unit test and CI artifact guards were added. The new build and CI result must pass before the correction can be treated as verified; the existing Production deployment is unchanged.

## 7. GitHub and CI evidence

- Code/security patch commits: `9f845bb090f7cd15bf9580b43899e2bad5d4cc86` and `30246f638b4be86e6c651f6be45f67f234d54e30`.
- Migration runbook reconciliation commit: `36872e7afa3e9226137dd0929882181ca8903bd7`.
- The latest combined-status query returned no status entries for the documentation commit; a successful CI run on the latest code changes was not established by this session.
- Do not inherit CI claims from older SHAs as proof of the current main HEAD.

## 8. Actions not performed

- No Production migration history repair.
- No Production migration push or DDL beyond the three migrations already present at the time of this audit (those were not applied by this session).
- No owner provisioning, customer seeding or publishing of knowledge documents.
- No Firebase or Gemini secret mutation.
- No worker scheduling or webhook secret creation.
- No Vercel deploy, promotion, alias change or auto-deployment enablement.
- No paid infrastructure was created.

## 9. Required order of operations

1. Secure a restorable Production backup.
2. Reconcile the 12 migration-history timestamps through Supabase CLI after a live preflight.
3. Require dry-run to propose exactly the six pending migrations.
4. Obtain explicit Production release approval, then apply and verify the six migrations.
5. Provision the first owner through the approved transactional process and verify identity/RLS.
6. Validate Gemini and Firebase secrets in the runtime without printing values; run real text, TTS, transcription and Live probes.
7. Configure worker secrets and a scheduler; verify worker route/auth/lease/delivery behavior.
8. Approve the ARASB knowledge sources, store the original file bytes in private Storage, and publish only reviewed documents and time-valid commercial facts.
9. Deploy a new Preview/controlled release, run the A–S acceptance workflows, and only then schedule the Production deployment.

**Final decision: NO-GO for Production release.** The source changes and cloud progress are real, but backup, six pending migrations, first-owner provisioning, providers, workers, customer workflows and release verification remain open.
