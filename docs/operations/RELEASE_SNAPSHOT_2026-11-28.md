# RADMUX AI — Authoritative Release Snapshot

**Assessment date:** 2026-11-28  
**Repository:** `RADMUX-ai/Radmux-voice-backup`  
**Application-code baseline (after PR #34):** `b2389804d70343a606d57aa4040e3029716004b3`  
**Documentation-only reconciliation (PR #36):** `ce67c895470a437c4a2eb00e4bebf3f4ac9924df`  
**Release decision:** **NO-GO for commercial Production release**

This snapshot supersedes older status statements in `PROJECT_STATE.md`, `FEATURE_MATRIX.md`, `ACCEPTANCE_MATRIX.md`, and prior release reports. Historical records remain in place for audit traceability.

## 1. Changes merged into main

| PR | Status | Result |
|---|---|---|
| #29 | Merged | Tenant-scoped customer operational context, customer-memory governance schema, Gemini Embedding 2 semantic RAG pipeline |
| #30 | Merged | Arasb Diesel owner-review pack; business facts remain pending owner approval |
| #33 | Merged | Company/customer memory CRM permission correction, review queue UI/API, server-derived review capability, semantic embedding fixture regression fix |
| #34 | Merged | Atomic Gemini Embedding 2 migration and regression asserting DDL begins only after transaction start |

PRs #2 and #3 were closed as superseded; no code from those historical branches was merged. PR #2's standalone role-hierarchy trigger was not imported because its service-role bypass and owner-to-owner assignment rule are unsafe as written. PRs #31 and #32 were also closed as stale-base replacements; their corrected replacements #33 and #34 were merged.

## 2. CI evidence

| Run | Commit under test | Result | Evidence |
|---|---|---|---|
| #720 | `ce36a78a1959a12e1264504e6d73edbc1e64398d` (PR #33) | **SUCCESS** | Verify, UI Acceptance, WebKit/Safari all passed |
| #722 | `8ef40cac80daa7038187ea202492da98fb37b810` (PR #34) | **SUCCESS** | Verify, PostgreSQL 17 clean migration replay, SQL security tests, migration contract, RAG, UI Acceptance, WebKit/Safari all passed |

Artifacts retained by GitHub Actions:
- PR #33 UI: `radmux-ui-acceptance-61a4f3161445b411d382258c306983064114b670`
- PR #33 WebKit: `radmux-webkit-registration-61a4f3161445b411d382258c306983064114b670`
- PR #34 UI: `radmux-ui-acceptance-83e54dad0759f08b047490022ddc77820c579375`
- PR #34 WebKit: `radmux-webkit-registration-83e54dad0759f08b047490022ddc77820c579375`

These are local/CI acceptance results. They do not prove live Production provider round-trips or live browser audio quality.

## 3. What is now implemented and locally verified

### Company-aware AI and customer operational context
- Business profile and trusted Tenant context remain tenant-scoped.
- Text AI and Gemini Live use the shared tenant-aware prompt/context rules from PR #25/#29.
- Customer ticket and conversation evidence is restricted to the linked customer and Tenant.
- Internal notes are excluded from customer-facing AI context.
- Approved customer memories are the only memories eligible for AI context; pending, unverified, expired, inactive, and sensitive records are excluded.
- Read-only CRM users can inspect the review queue with `conversations.read`; creation requires `conversations.write` plus `conversations.read`; review/approval/rejection/revocation requires `tenant.settings.manage`.
- Administrative approval requires `staff_verified`. Customer confirmation must come from the independently authenticated Customer Portal flow.

### Semantic RAG
- Gemini Embedding 2 uses a separate 1536-dimensional vector column; the existing 64-dimensional deterministic vectors are preserved.
- Reindexing is tenant/document-scoped and batch-limited.
- Retrieval compares vectors only within the matching embedding space.
- PR #34 ensures the semantic migration is fully transactional and has a regression test for transaction boundaries.

## 4. Production snapshot after schema migration

**Supabase project:** `radmux-platform`  
**Project ref:** `elsnfkftiyxutdcsswee`  
**Database:** PostgreSQL 17.11

| Security surface | Read-only Production verification |
|---|---|
| Public tables | 41/41 RLS enabled and FORCE RLS enabled |
| Private operational tables | 6/6 RLS enabled; 0 policies; 0 direct SELECT grants to `anon`, `authenticated`, or `service_role`; FORCE RLS intentionally not used |
| Customer memory review table | RLS + FORCE RLS; tenant-permission SELECT policy; no direct writes |
| Customer memory views | `security_invoker=true` on both review queue and AI context views |
| Review RPC | `authenticated` EXECUTE only; `anon` and `service_role` EXECUTE revoked |
| Semantic vector column | `extensions.vector(1536)` present; metadata constraints and partial presence index present |

| Metric | Current Production value |
|---|---:|
| Applied remote migrations | 30 |
| Local repository migrations | 30 |
| Pending local migrations | **0** |
| Tenants | 1 |
| App users | 2 |
| Active memberships | 1 |
| Active `tenant_owner` memberships for `arasb-diesel` | 1 |
| Customers | 2 |
| Conversations | 12 |
| Messages | 36 |
| Tickets | 5 |
| Voice sessions | 17 |
| AI runs | 12 |
| Customer memories | 0 |
| Draft knowledge documents | 4 |
| Knowledge chunks | 482 |
| Semantic embedding chunks | 0 |

The 482 existing chunks are all `deterministic-hybrid-64d` at 64 dimensions. All 482 legacy vectors remain intact; semantic vector count is currently 0, and no document has been semantically reindexed.

The four Knowledge Base documents remain Draft, with 0 published documents and 0 populated Storage paths. There are 5 urgent open tickets and all 5 are unassigned; 5 human handoffs remain pending. The initial owner provisioning audit event exists and the `arasb-diesel` owner membership is active.

### Confirmed Production schema gaps

The following are now present in Production and were verified through PostgreSQL catalogs:
- `public.customer_memory_reviews`
- `public.customer_memory_review_queue` (`security_invoker=true`)
- `public.customer_memory_ai_context` (`security_invoker=true`)
- `public.radmux_review_customer_memory(...)` (authenticated-only EXECUTE)
- `public.knowledge_chunks.semantic_embedding` (`extensions.vector(1536)`)

The two migrations below are now applied and their canonical repository versions are recorded in `supabase_migrations.schema_migrations`:
1. `20261128090000_customer_memory_verification_and_approval.sql`
2. `20261128140000_gemini_embedding_2_semantic_vectors.sql`

The first-owner membership is present and active. Do not repeat owner provisioning or create a duplicate Tenant.

## 5. Release blockers — do not bypass

1. **Backup / recovery evidence:** the two additive schema migrations were applied on 2026-11-28 at the owner's explicit direction without taking a backup. No restore proof exists. This remains an operational recovery gap for commercial launch.
2. **Semantic RAG activation:** after migration, verify the server-side Gemini Embedding 2 credential, reindex approved documents in bounded batches, and validate retrieval/citations and cross-Tenant isolation. Do not overwrite the legacy 64d vectors.
3. **Business knowledge approval:** the four current knowledge documents remain Draft. The owner must review and approve the facts in `docs/operations/ARASB_DIESEL_OWNER_REVIEW_PACK_FA.md` before any document is published or used for customer answers.
4. **Live AI acceptance:** a real Gemini Text round-trip and a post-current-deployment Gemini Live audio round-trip have not been verified in this session. Voice quality in Persian requires an actual microphone/speaker audition; automated PCM tests are not a substitute.
5. **Deployment verification:** Vercel Production deployment `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA` is `READY` on current main commit `fdf9be8750409ee1a5b73d98da8659d2f2b07e18`; alias `https://radmux-voice-backup.vercel.app` is assigned. The previous production commit `17b632a8` is superseded; deployment gap is now 0 commits. Git-triggered deployment remains disabled in `vercel.json`; this deployment was deliberately created through the Vercel API. Production secrets were not decrypted.
6. **Operational end-to-end:** verify Storage upload/download, external Widget installation, Webhook delivery/retry, Privacy Deletion processing, and customer-to-agent CRM/Inbox/Ticket flows against the approved Production schema before commercial Go-Live.

## 6. Changes deliberately not performed

- No Production data mutation; the two explicitly authorized schema-only migrations were applied.
- No customer-memory insertion or approval.
- No Knowledge Base document publication or reindex; all four documents remain Draft and have no Storage path.
- No Tenant/customer data mutation or deletion.
- No Vercel deployment or Production promotion.
- No new paid Supabase/Vercel/Cloudflare resources.

**Final classification:** PRs #33/#34, documentation PRs #35/#36/#37, and the Production deployment are complete. Both pending schema migrations are applied and verified (30/30, 0 pending); the latest main commit is deployed to Vercel Production and smoke-tested. Production data and business operations remain partially configured; commercial release remains **NO-GO** until Knowledge Base approval/publication and semantic reindex, real Gemini Text/Live acceptance, domain verification, and end-to-end operational tests are completed.

## 7. Migration execution record

- Applied `20261128090000_customer_memory_verification_and_approval.sql` from main via the Supabase migration execution tool.
- Applied `20261128140000_gemini_embedding_2_semantic_vectors.sql` from main.
- The migration tool initially wrote generated versions `20261128165539` and `20261128165551`; these two history rows were transactionally normalized to the repository's canonical versions `20261128090000` and `20261128140000`, preserving the migration names. `list_migrations` then returned 30 rows, matching the 30 repository migration files, with 0 pending.
- Postflight verified the review table, both views, RPC, RLS/FORCE RLS, security-invoker view options, authenticated-only RPC grant, 1536-dimensional vector column, metadata constraints, and partial index.
- No backup or restore was performed, at the owner's explicit instruction. No customer, ticket, conversation, knowledge-document, or chunk rows were inserted, updated, or deleted.

## 8. Post-migration Supabase advisor findings

- **Security INFO:** six private operational tables have RLS enabled with no policies. This is the existing service-only private-schema design; there are no direct SELECT grants to `anon`, `authenticated`, or `service_role`.
- **Security WARN:** `public.radmux_review_customer_memory(...)` is a SECURITY DEFINER RPC callable by `authenticated`. This is intentional as the only append-only review write path: PUBLIC/anon/service_role EXECUTE are revoked, and the function checks JWT role, app-user identity, tenant permission, tenant/customer/memory ownership, provenance, sensitivity, verification and expiry.
- **Performance WARN:** one duplicate customer-memory index and two permissive SELECT policies were detected on `customer_memories`; the policies provide the intended OR semantics (`conversations.read` OR `tenant.settings.manage`). These should be consolidated in a follow-up migration, not by editing an already-applied migration.
- **Performance INFO/WARN:** advisors report unindexed foreign keys across the wider existing schema. Newly introduced customer-memory foreign keys should be included in the next index-hardening pass.

These findings are documented, not hidden or marked as resolved.

### Vercel and runtime verification addendum — 2026-11-28

- Vercel project `radmux-voice-backup` is linked to `RADMUX-ai/Radmux-voice-backup`; Production deployment `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA` is READY on current main commit `fdf9be8750409ee1a5b73d98da8659d2f2b07e18`, alias `https://radmux-voice-backup.vercel.app`.
- Production smoke checks: `/` = HTTP 200; `/api/health` = HTTP 200 (legacy liveness-only endpoint); `/api/v1/diagnostics/env?probe=true` = HTTP 200; Supabase REST probe = HTTP 200 (`LIVE_VERIFIED`); private `knowledge-documents` bucket metadata probe = HTTP 200 (`PARTIAL`, upload/download still NOT_TESTED).
- Diagnostics report `NODE_ENV=production`, `dataMode=live_supabase`, `sandboxEnabled=false`, all required Firebase Admin/Supabase/Gemini key records present, but Firebase and Gemini remain `CONFIGURED_UNVERIFIED` until real identity/provider round-trips are performed.
- No Vercel runtime errors were returned for the 15-minute post-deploy window. This is a short-window observation, not a full reliability test.
- The tenant `arasb-diesel` has `primary_domain=NULL` and `domain_verified_at=NULL`; no customer-facing custom domain has been verified. Do not bypass domain verification.
- The 4 Knowledge Base documents remain Draft, `storage_path` is null for all 4, and semantic vector count is 0. The 482 legacy 64d vectors remain intact. No knowledge publication or reindex was run.
- Current Production deployment has closed the previous 60-commit code deployment gap. Git-triggered deployment remains disabled in `vercel.json`; manual Vercel deployment was used.
- Historical runtime error groups on older deployments included SSE timeout, Gemini Live ephemeral-token constraint rejection, and Realtime `MissingPartition`. No corresponding errors were observed in the short post-deploy window; live Text/Live acceptance remains NOT_TESTED.


## 9. Production deployment and smoke-test evidence — 2026-11-28

- Deployment ID: `dpl_4pnn8JMZRd4vjjuPAC7FLpzAg3PA`; state `READY`; target `production`; source `main`; SHA `fdf9be8750409ee1a5b73d98da8659d2f2b07e18`.
- Production alias: https://radmux-voice-backup.vercel.app
- Vercel build: Bun 1.4.4, `bun run build`, Vite 8.3.6; 2,150 modules transformed; build completed in 11 seconds. One non-blocking bundle-size warning remains (main JS chunk ~1.38 MB before gzip).
- HTTP smoke tests: application root 200; `/api/health` 200; `/api/v1/diagnostics/env?probe=true` 200. Supabase DB probe 200 and Storage bucket metadata probe 200. The latter does not prove actual object upload/download.
- Runtime error aggregation returned no errors for the first 15 minutes after deployment.
- Diagnostics: Production runtime and sandbox-off state verified; Supabase is `LIVE_VERIFIED`; Firebase Admin and Gemini are only `CONFIGURED_UNVERIFIED`; Storage is `PARTIAL`; scheduler and live voice are `NOT_TESTED`.
- The diagnostics currently report the old embedding default `gemini-embedding-001` although the actual RAG pipeline pins `gemini-embedding-2`. This mismatch is corrected in the follow-up engineering change; no embeddings have yet been generated.
- The Arasb Diesel tenant has no verified primary domain. Public tenant/domain resolution must remain fail-closed until domain ownership is verified and configured.
- **Commercial launch remains NO-GO.** The application is deployed, but the customer-facing knowledge corpus is not published, Gemini provider round-trips are not verified, and customer/voice/widget end-to-end acceptance remains outstanding.
