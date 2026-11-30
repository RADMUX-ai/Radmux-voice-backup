# RADMUX AI — Authoritative Production Release Snapshot

**Assessment date:** 2026-11-30  
**Repository:** `RADMUX-ai/Radmux-voice-backup` (Public; visibility retained by owner decision)  
**Current main:** `a91041facbeabc37f7c5b47e70e3408aba6ea6a9`  
**Release decision:** **Application deployment READY; commercial Production release NO-GO.**

This snapshot supersedes the 2026-11-28 snapshot for current status. Historical reports remain unchanged.

## 1. Changes merged into main

| PR | Merge commit | Verified result |
|---|---|---|
| #40 | previously merged | Worker authentication hardening |
| #41 | previously merged; migration #31 now applied | Customer Memory SELECT policy consolidation and duplicate-index cleanup |
| #42 | `b8bf58ddcb95e92b789556ec30801fe2f2e7f8ef` | Voice recording/processing consent and transcript-retention consent separated; fail-closed Live processing; active call stops on consent revocation |
| #43 | `e10db27125e949c59ad539075c0ab891bcd62d55` | Internal worker-secret-authenticated, tenant/document-scoped semantic reindex route; Draft-only; bounded batches; no publication |
| #44 | `54e1d0801e91eeaaeaaca453b41f284328186c47` | One-click sequential reindex UI for all Draft knowledge documents with progress reporting and publication-state preservation |
| #45 | `0118bc6e2ab7d71ceb90546263087b9d615e2c0e` | CI dependency/browser caching and full Git-history/archive secret scanning |
| #46 | `282a929e9b40e49dc4ea69e5b595fa9c63343656` | Firebase App Check Web client integration in identity bootstrap, bounded claim-refresh retry, environment contract documentation |

PR #47 is the current documentation-only release-snapshot refresh; its contents have been reconciled against the latest main and Production evidence.

## 2. CI and repository evidence

| Workflow | Commit / PR | Result |
|---|---|---|
| Main Run #781 | `a91041facbeabc37f7c5b47e70e3408aba6ea6a9` | **SUCCESS** — verify, WebKit registration acceptance, UI acceptance and screenshot artifact retention |
| PR Run #773 | PR #46 head `388e7a1ee94a8ecb1f867a828b177bf6b058878f` | **SUCCESS** — all three jobs |
| PR Run #768 | PR #45 head `0ff113ce3d178378d97c51099756d0633a9865ab` | **SUCCESS** — full verification |
| PR Run #759 | PR #44 head `f24fb3279cfb18e13201053281245571fec9d956` | **SUCCESS** |
| PR Run #755 | PR #43 head `862e887abc25b4661cb4f48cf167eff95441c63b` | **SUCCESS** |

The separate full Git-history/archive secret-scan workflows for PR #45 and PR #46 also passed. No new unignored secret finding was reported by those successful workflows. The repository remains Public as requested; repository documents remain publicly accessible through GitHub, while production build guards continue to exclude internal AI Studio source material from the deployed site bundle.

## 3. Production deployment and smoke evidence

**Vercel project:** `radmux-voice-backup`  
**Deployment:** `dpl_3wVP31Hw1K69Ekx5vDggtDDmPu2B`  
**Source:** `main`, SHA `a91041facbeabc37f7c5b47e70e3408aba6ea6a9`  
**State:** `READY`  
**Production alias:** https://radmux-voice-backup.vercel.app

Smoke checks against the new deployment:
- `/` → HTTP 200.
- `/api/v1/diagnostics/env?probe=true` → HTTP 200.
- `/portal/arasb-diesel/voice` → SPA HTML HTTP 200.
- Supabase database diagnostics → `LIVE_VERIFIED`, healthy, HTTP 200.
- Vercel runtime errors in the 15-minute post-deployment sample → none.
- Deployed browser bundle contains the App Check header integration, the Draft bulk-reindex UI, and the explicit guard that reindex does not publish documents.

Post-deployment asset inspection confirms section-level code splitting: the entry JavaScript asset is 672,785 bytes, the Knowledge Base section chunk is 27,174 bytes, and the main CSS asset is 83,025 bytes (uncompressed response sizes). The UI also lazy-loads the Supabase browser SDK for the RLS diagnostics view. This is a measurable reduction in initial entry payload; real-user Core Web Vitals still require field measurement.

## 4. Production database and operational inventory

**Supabase project:** `elsnfkftiyxutdcsswee`  
**Database:** PostgreSQL 17.11  
**Migration state:** 31 repository migrations, 31 applied, 0 pending. Migration `20261128183000_customer_memory_policy_index_advisor_cleanup.sql` is recorded under its canonical version and postflight-verified.

| Production metric | Current value |
|---|---:|
| Tenants | 1 |
| App users | 2 |
| Active memberships | 1 |
| Customers | 8 |
| Conversations | 16 |
| Messages | 52 |
| Active Customer Portal accounts | 4 |
| Voice sessions | 21 |
| AI runs | 18 |
| Open tickets | 9 |
| Pending human handoffs | 9 |
| Knowledge documents | 4 |
| Published knowledge documents | 0 |
| Knowledge chunks | 482 |
| Gemini Embedding 2 semantic vectors | 0 |
| Storage objects | 0 |
| Customer memories | 0 |
| Customer Memory AI-context rows | 0 |
| Customer Memory review-queue rows | 0 |
| Widget installations / sessions | 0 / 0 |
| Channel integrations | 0 |

All nine open tickets are urgent and unassigned; all nine related handoffs are pending. Their recorded reason is that no authoritative evidence was found in the business's **published** knowledge base. They must be triaged and answered by an authorized human operator; they were not automatically assigned, replied to, or closed.

## 5. RAG and business-knowledge status

The four Production documents and chunk counts are:

| Document | Chunks | Status | Storage path | Semantic vectors |
|---|---:|---|---|---:|
| `ARASB-COMPLETE-WEBSITE-KB` | 294 | Draft | Missing | 0 |
| `ARASB-INITIAL-COMMERCIAL-FACTS` | 139 | Draft | Missing | 0 |
| `ARASB-UPLOADED-DOCS-REGISTER` | 17 | Draft | Missing | 0 |
| `ARASB-WEBSITE-SOURCE-2026-11-01` | 32 | Draft | Missing | 0 |
| **Total** | **482** | **All Draft** | **4 missing paths** | **0** |

The private `knowledge-documents` Storage bucket exists with a 5 MiB limit and an allowlist of supported MIME types. Storage RLS is tenant-permission scoped. No object has been uploaded.

The one-click reindex feature and authenticated internal worker-secret reindex route are deployed. Reindexing fills semantic embeddings for Draft documents only; it does **not** upload source files, approve facts, publish documents, or enable customer retrieval. The UI requires an authenticated owner/authorized knowledge manager session. No reindex has yet been executed.

The owner-review pack `docs/operations/ARASB_DIESEL_OWNER_REVIEW_PACK_FA.md` remains `PENDING_OWNER_REVIEW`. It explicitly distinguishes observed website/brochure facts from owner-approved customer-facing facts. Unresolved items include legal/trading name, branches and contact details, active dealer/partner relationships, current product specifications, current prices and financing terms, stock, delivery, warranty, after-sales coverage, and validity periods. No document may be published until those facts and sources are approved by the appropriate owner/department manager.

## 6. Gemini and voice evidence

Production `ai_runs` currently use Gemini Live models:
- 18 AI runs total.
- 9 runs have no `provider_error`.
- 9 runs are `LIVE_KNOWLEDGE_NO_MATCH`, abstained, and triggered handoff.
- The 18 AI runs are all recorded as `gemini_live_api`; 9 have no `provider_error` and 9 abstain with `LIVE_KNOWLEDGE_NO_MATCH`. The observed successful-model split is 6 `gemini-3.1-flash-live-preview` and 3 `gemini-3.8-live`; this is partial Live evidence, not a complete microphone/speaker acceptance. No Gemini Text API round-trip is evidenced; the Text model acceptance test remains outstanding.

Voice sessions:
- 7 sessions are marked `LIVE` implementation (1 completed, 6 handoff-queued).
- 14 sessions are marked `PARTIAL` (13 completed, 1 handoff-queued).
- Real microphone/speaker audition, Persian voice quality, reconnect/recovery and end-to-end transcript/consent acceptance remain required.

The provider key is present and the configured models are Text `gemini-3.8-flash`, Live `gemini-3.1-flash-live-preview`, Embedding `gemini-embedding-2`; diagnostics still classify Gemini as `CONFIGURED_UNVERIFIED`. Key presence is not equivalent to provider acceptance.

## 7. App Check state

PR #46 is merged and deployed. The browser client now:
- Initializes Firebase App Check with `ReCaptchaV3Provider` when `VITE_APP_CHECK_SITE_KEY` is configured.
- Sends `X-Firebase-AppCheck` during identity bootstrap and the one bounded claim-refresh retry.
- Fails closed if a configured provider returns a malformed token or token acquisition fails.
- Returns no App Check token when the optional site key is absent, preserving the current rollout.

The following Vercel Production variables are **not configured** (confirmed by key-name inventory with values kept redacted):
- `VITE_APP_CHECK_SITE_KEY`
- `FIREBASE_PROJECT_NUMBER`
- `FIREBASE_APP_ID`
- `FIREBASE_APP_CHECK_ENFORCED`

Therefore App Check is **implemented but not activated/enforced**. Before enabling enforcement, register the web app with Firebase App Check, obtain the reCAPTCHA v3 site key, set the exact project number and web App ID in the appropriate Vercel environments, verify real browser token issuance and server validation, and only then set `FIREBASE_APP_CHECK_ENFORCED=true`. The committed `firebase-applet-config.json` also has an empty `recaptchaSiteKey`; the Firebase Web App ID and project number are discoverable from the existing public Firebase app configuration, but the reCAPTCHA v3 site key must be registered/obtained from Firebase App Check. The current app remains operational with enforcement disabled.

## 8. Consent, customer portal, tenant domain and integrations

- Voice consent code is deployed. Recording/processing consent is separate from transcript-retention consent; missing consent fails closed; revocation stops active audio processing.
- Four active Customer Portal accounts are present and were previously verified as email-verified and linked to CRM customers; no orphan account was observed.
- Tenant `arasb-diesel` is active, but `primary_domain` and `domain_verified_at` are NULL.
- No widget installation or widget session exists.
- No WhatsApp, Instagram, or other channel integration exists in `public.channel_integrations`.
- The tenant's official domain must be confirmed by the owner and ownership/DNS verification completed before configuring widget allowlists or customer-facing domain routing.
- Meta/WhatsApp credentials, webhook verification, business phone number and approved scopes are not present in the Production integration table; those external credentials and setup require the owner.

## 9. Customer Memory and human operations

Customer Memory schema, tenant-scoped API and CRM review UI are present. The Production operational counts are zero for memories, AI context, review queue and review events. No customer memory was auto-approved or inserted during this work.

Nine urgent tickets and nine pending human handoffs are still open and unassigned. They are caused by the absence of published, authoritative knowledge. Do not close or auto-reply to these tickets. A human operator must inspect each conversation, answer the customer, assign ownership and resolve the ticket only after the actual issue is handled.

## 10. Supabase advisor and security posture

Post-migration advisors report:
- 6 INFO findings: RLS enabled on private service-only tables without public policies; expected for the current private-schema design.
- 1 WARN: `public.radmux_review_customer_memory(...)` is SECURITY DEFINER. Catalog inspection confirms owner `postgres`, empty/restricted search_path, `anon EXECUTE=false`, `authenticated EXECUTE=true`, `service_role EXECUTE=false`. This is the intended authenticated-only append-only review RPC; the warning is documented, not suppressed.
- 58 unindexed foreign keys and 19 unused indexes. No duplicate-index or multiple-permissive-policy warning remains after migration #31. Do not bulk-create/drop indexes without query plans and workload evidence.

Cloudflare Worker `radmux-worker-scheduler` has a `RADMUX_WORKER_SECRET` secret binding and schedules `* * * * *` (webhook dispatch) and `*/2 * * * *` (privacy deletion). Vercel diagnostics still report external scheduler verification as `NOT_TESTED`; the configured schedules are not equivalent to a verified end-to-end worker delivery. No webhook outbox or privacy-deletion job is currently queued.

## 11. Remaining release gates

1. **Owner knowledge approval:** review and approve the Arasb owner-review pack with current sources, valid-from/valid-until dates, and authorized approver roles. Do not publish historical price/financing data as current.
2. **RAG activation:** after source review, run the Draft-only reindex from the authenticated Knowledge Base UI, verify 482/482 semantic embeddings, upload approved source documents to private Storage with checksums, test retrieval/citations and cross-tenant isolation, then publish only approved documents through the separate approval action.
3. **Human support queue:** triage, assign and respond to all nine urgent tickets/nine pending handoffs. Do not resolve without customer-facing action.
4. **Gemini acceptance:** run an authenticated Gemini Text round-trip and full real-browser Gemini Live audio test including consent, reconnect, transcript retention, usage and latency.
5. **App Check activation:** register Firebase App Check and provide/configure the four variables listed in Section 7; verify real tokens before enforcement.
6. **Tenant domain:** owner confirms the official domain, then complete DNS ownership verification and configure `primary_domain`.
7. **Widget:** create and verify an installation only after domain allowlist approval; test allowed and disallowed origins.
8. **Channels:** configure WhatsApp/Instagram only after Meta app, business account, phone number, scopes, webhook URL and verification secrets are approved and supplied.
9. **Customer Memory:** test candidate creation, provenance, sensitivity filtering, staff review, customer confirmation, expiry and tenant isolation with approved test data.
10. **Privacy/Webhook operations:** enqueue controlled test jobs in an approved test environment and prove Worker delivery, retry, lease, deletion and cleanup behavior.
11. **Backup/restore evidence:** no backup/restore was performed during this work; the previous owner instruction to avoid it was respected. Treat recovery proof as a separate production release gate.
12. **First-owner bootstrap variables:** the first-owner provisioning audit event and active owner membership exist. The three `RADMUX_FIRST_OWNER_*` environment records remain as revoked/disabled one-time bootstrap entries; Vercel diagnostics report `firstOwnerProvisioningSecretConfigured=false`. No environment records were deleted or changed during this pass.
13. **Performance:** the latest main now uses section-level lazy loading and defers the Supabase browser SDK until RLS diagnostics are requested. The production entry bundle is 672,785 bytes (uncompressed); continue measuring real Core Web Vitals before commercial rollout.

## 12. Changes deliberately not performed

- No Production knowledge document was published; no source fact was silently approved.
- No customer ticket/handoff was assigned, replied to, or closed.
- No tenant domain, widget installation or channel credential was guessed or configured.
- No App Check enforcement was enabled without a real site key and server identifiers.
- No customer-memory record was fabricated.
- No Production secret was decrypted, rotated, removed or exposed.
- No database backup/restore was run.
- No repository visibility change was made; the repository remains Public by explicit owner decision.

**Final classification:** The current main branch (`a91041facbeabc37f7c5b47e70e3408aba6ea6a9`) is CI-green (Run #781) and deployed to Production (`dpl_3wVP31Hw1K69Ekx5vDggtDDmPu2B`). Migration #31 is applied and verified. Voice consent hardening, Draft-only semantic reindex capability, CI history scanning/caching, and optional App Check client wiring are merged and deployed. The application is technically deployed, but commercial Production readiness remains **NO-GO** until the owner-approved knowledge corpus is ingested/reindexed/published, urgent human handoffs are resolved, provider and voice acceptance is complete, App Check/domain/widget/channel operations are verified, and recovery evidence is approved.
