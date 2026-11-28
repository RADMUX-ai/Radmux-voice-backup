# RADMUX AI — Authoritative Release Snapshot

**Assessment date:** 2026-11-28  
**Repository:** `RADMUX-ai/Radmux-voice-backup`  
**Application-code baseline (after PR #34):** `b2389804d70343a606d57aa4040e3029716004b3`  
**Documentation-only reconciliation (PR #35):** `c6399d3f53220be46ffddf207f7d6bca70835cf2`  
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

## 4. Read-only Production snapshot

**Supabase project:** `radmux-platform`  
**Project ref:** `elsnfkftiyxutdcsswee`  
**Database:** PostgreSQL 17.11

| Security surface | Read-only Production verification |
|---|---|
| Public tables | 41/41 RLS enabled and FORCE RLS enabled |
| Private operational tables | 6/6 RLS enabled; 0 policies; 0 direct SELECT grants to `anon`, `authenticated`, or `service_role`; FORCE RLS intentionally not used |

| Metric | Current Production value |
|---|---:|
| Applied remote migrations | 28 |
| Local repository migrations | 30 |
| Pending local migrations | **2** |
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

The 482 existing chunks are all `deterministic-hybrid-64d` at 64 dimensions.

### Confirmed Production schema gaps

The following are absent from the current Production schema:
- `public.customer_memory_reviews`
- `public.customer_memory_review_queue`
- `public.customer_memory_ai_context`
- `public.knowledge_chunks.semantic_embedding`

The two unapplied migrations are:
1. `20261128090000_customer_memory_verification_and_approval.sql`
2. `20261128140000_gemini_embedding_2_semantic_vectors.sql`

The first-owner membership is present and active. Do not repeat owner provisioning or create a duplicate Tenant.

## 5. Release blockers — do not bypass

1. **Production database change:** obtain a verified backup and successful restore proof, then obtain explicit owner approval before applying the two pending migrations. No Production migration was executed during this work.
2. **Semantic RAG activation:** after migration, verify the server-side Gemini Embedding 2 credential, reindex approved documents in bounded batches, and validate retrieval/citations and cross-Tenant isolation. Do not overwrite the legacy 64d vectors.
3. **Business knowledge approval:** the four current knowledge documents remain Draft. The owner must review and approve the facts in `docs/operations/ARASB_DIESEL_OWNER_REVIEW_PACK_FA.md` before any document is published or used for customer answers.
4. **Live AI acceptance:** a real Gemini Text round-trip and a post-current-deployment Gemini Live audio round-trip have not been verified in this session. Voice quality in Persian requires an actual microphone/speaker audition; automated PCM tests are not a substitute.
5. **Deployment verification:** Vercel deployment inventory could not be reverified in this session because the connected Vercel access returned 403. No Production deployment or promotion was performed.
6. **Operational end-to-end:** verify Storage upload/download, external Widget installation, Webhook delivery/retry, Privacy Deletion processing, and customer-to-agent CRM/Inbox/Ticket flows against the approved Production schema before commercial Go-Live.

## 6. Changes deliberately not performed

- No Production migration or schema mutation.
- No customer-memory insertion or approval.
- No Knowledge Base document publication or reindex.
- No Tenant/customer data mutation or deletion.
- No Vercel deployment or Production promotion.
- No new paid Supabase/Vercel/Cloudflare resources.

**Final classification:** code-level PR #33 and #34 are merged and CI-verified; Production data plane remains partially configured; commercial release remains **NO-GO** until the blockers above are resolved with owner approval and live evidence.
