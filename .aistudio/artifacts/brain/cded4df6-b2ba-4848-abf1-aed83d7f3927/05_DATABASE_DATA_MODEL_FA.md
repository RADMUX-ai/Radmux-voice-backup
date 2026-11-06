# 05 — Database Model and Tenant Isolation (Reconciled v1.1 — Batch 7)

## 1. Rules
- PostgreSQL is the source of truth for durable domain state.
- Every tenant-owned row includes `tenant_id NOT NULL`.
- Use composite unique keys and composite foreign keys to prevent cross-tenant relations.
- Apply RLS to every exposed tenant-owned table.
- Backend must resolve tenant from a verified identity/membership; never trust a browser-supplied tenant ID.
- Supabase service-role credentials bypass RLS: keep them server-only in Vercel Functions and wrap every privileged operation in explicit authorization checks.
- Firebase UID is an opaque string; never cast it to UUID and never rely on `auth.uid()` for Firebase third-party tokens. Use a reviewed helper based on `auth.jwt()->>'sub'`.
- Follow Supabase Firebase third-party Auth setup: register Firebase project, ensure Firebase JWT contains `role: authenticated`, and enforce issuer/audience/project checks in restrictive policies.
- Use UTC `timestamptz` in storage; render in tenant timezone.
- Use UUID primary keys unless a strong reason suggests otherwise.
- Store money as integer minor units plus ISO currency code (`IRR` for Rial amounts); never float.
- Separate `listed_price_irr` (printed in a raw source) from `approved_price_irr` (confirmed by Sales Manager/Owner for customer-facing use).

## 2. Conceptual Core Table Catalogue (52 Core Tables Across 6 Domain Groups)
> **Important Table-Count Classification (Batch 7 Reconciliation):**
> - **Conceptual Core Catalogue (Section 2):** 52 tables across 6 domain groups.
> - **Proposed Ingestion, Campaign & Job Execution Tables (Section 2B):** 5 additional tables introduced by Documents `20`, `22`, and `24` (require dependency & overlap review in `ADR-0006` and `ADR-0011` before finalizing SQL DDL).
> - **Currently Implemented / Migrated Tables in Workspace (`supabase/migrations/`):** **0 tables** (no migrations have been created or executed prior to Phase 1).

### 2.1 Platform/identity (9 tables)
- `tenants(id, name, slug, status, plan_id, created_at)`
- `tenant_settings(tenant_id, locale, timezone, support_policy, settings_json)`
- `app_users(id UUID, firebase_uid TEXT UNIQUE, email, display_name, avatar_path, status, created_at)` — internal UUID mapped to Firebase UID string
- `memberships(id, tenant_id, app_user_id, role_id, status, created_at)`
- `roles(id, tenant_id, name, is_system)`
- `permissions(id, key, description)`
- `role_permissions(role_id, permission_id)`
- `invitations(id, tenant_id, email, role_id, token_hash, expires_at, accepted_at)`
- `tenant_domains(id, tenant_id, hostname, verified_at)`

### 2.2 Customers/CRM (8 tables)
- `customers(id, tenant_id, firebase_uid TEXT NULL, external_ref, display_name, status, created_at)` — Firebase UID is a string; customer identity remains tenant-scoped
- `customer_contacts(id, tenant_id, customer_id, type, value_encrypted, verified_at)`
- `customer_profiles(tenant_id, customer_id, attributes_json, updated_at)`
- `customer_tags(id, tenant_id, name, color)`
- `customer_tag_links(tenant_id, customer_id, tag_id)`
- `customer_notes(id, tenant_id, customer_id, author_user_id, body, visibility, created_at)`
- `customer_consents(id, tenant_id, customer_id, purpose, status, policy_version, recorded_at, revoked_at)`
- `customer_memories(id, tenant_id, customer_id, memory_type, content_json, source_event_id, confidence, expires_at, created_at)`

### 2.3 Conversations/voice/chat (9 tables)
- `conversations(id, tenant_id, customer_id, channel, status, subject, created_at, closed_at)`
- `conversation_participants(id, tenant_id, conversation_id, participant_type, participant_id)`
- `messages(id, tenant_id, conversation_id, sender_type, sender_id, content, content_type, created_at, metadata_json)`
- `calls(id, tenant_id, conversation_id, provider, provider_session_ref, status, started_at, ended_at, duration_ms)`
- `call_sessions(id, tenant_id, call_id, state, resumption_handle_encrypted, last_activity_at)`
- `transcript_segments(id, tenant_id, call_id, speaker, text, started_ms, ended_ms, sequence_no)`
- `recordings(id, tenant_id, call_id, storage_path, consent_id, retention_until, status)`
- `conversation_summaries(id, tenant_id, conversation_id, version, summary, generated_by_ai_run_id, created_at)`
- `attachments(id, tenant_id, conversation_id, storage_path, mime_type, size_bytes, checksum)`

### 2.4 Ticketing (6 tables)
- `tickets(id, tenant_id, customer_id, conversation_id, ticket_number, title, description, status, priority, category_id, created_at, resolved_at)`
- `ticket_categories(id, tenant_id, name, active)`
- `ticket_assignments(id, tenant_id, ticket_id, assignee_user_id, assigned_by, assigned_at, ended_at)`
- `ticket_messages(id, tenant_id, ticket_id, author_type, author_id, body, visibility, created_at)`
- `ticket_status_history(id, tenant_id, ticket_id, old_status, new_status, actor_id, created_at)`
- `ticket_sla_policies(id, tenant_id, name, first_response_minutes, resolution_minutes)`

### 2.5 Knowledge/AI (12 tables)
- `agents(id, tenant_id, name, description, status, default_language)`
- `agent_versions(id, tenant_id, agent_id, version, instructions, config_json, status, created_at, published_at)`
- `knowledge_bases(id, tenant_id, name, description, status)`
- `agent_knowledge_links(tenant_id, agent_id, knowledge_base_id)`
- `knowledge_documents(id, tenant_id, knowledge_base_id, title, source_type, status, current_version_id, created_by)`
- `document_versions(id, tenant_id, document_id, version, storage_path, checksum, source_file_aliases_json, mime_type, verification_status, approval_status, created_at)`
- `knowledge_chunks(id, tenant_id, document_version_id, chunk_index, content, embedding, metadata_json, status)`
- `ai_runs(id, tenant_id, conversation_id, call_id, agent_version_id, provider, model, status, trace_id, started_at, finished_at, latency_ms)`
- `ai_run_sources(id, tenant_id, ai_run_id, knowledge_chunk_id, rank, score, citation_label)`
- `ai_tool_calls(id, tenant_id, ai_run_id, tool_name, idempotency_key, arguments_redacted, result_redacted, status)`
- `ai_evaluations(id, tenant_id, ai_run_id, evaluator_version, score_json, outcome, created_at)`
- `knowledge_feedback(id, tenant_id, customer_id, conversation_id, ai_run_id, feedback_type, comment, created_at)`

### 2.6 Events/graph/audit/usage (8 tables)
- `events(id, tenant_id, event_type, aggregate_type, aggregate_id, sequence_no, actor_type, actor_id, correlation_id, causation_id, payload_version, payload_json, occurred_at, recorded_at)`
- `outbox_events(id, tenant_id, event_id, destination, status, attempts, next_attempt_at, created_at)`
- `entity_edges(id, tenant_id, source_type, source_id, relation, target_type, target_id, created_at)`
- `audit_logs(id, tenant_id, actor_type, actor_id, action, resource_type, resource_id, request_id, metadata_redacted, created_at)`
- `usage_records(id, tenant_id, actor_id, resource_type, provider, quantity, unit, cost_micros, idempotency_key, occurred_at)`
- `usage_aggregates(id, tenant_id, period_start, period_end, metric, quantity, cost_micros)`
- `plans(id, code, name, limits_json, features_json)`
- `subscriptions(id, tenant_id, plan_id, status, started_at, renews_at)`

## 2B. Proposed Ingestion, Commercial Campaign & Job Tables (From Docs 20, 22, 24 — Subject to ADR Review)
Do not conflate these 5 proposed tables with the 52 core tables until their exact foreign-key and deduplication rules are locked in `ADR-0006` and `ADR-0011`:
1. **`outbox_jobs` (Doc 20):** Leased background execution queue (`id, tenant_id, triggering_event_id NULL, job_type, payload_json, status, attempts, available_at, locked_until, locked_by, idempotency_key, last_error_code, created_at, completed_at`).
   - *Separation from `outbox_events`:* `outbox_events` handles domain event fanout/Integration projections for `events`. Not every domain event spawns a background job; only explicit async workflows (document ingestion, conversation summarization, graph projection) enqueue a row in `outbox_jobs` with an optional `triggering_event_id`.
2. **`source_pages` (Doc 24):** Website crawl registry (`id, tenant_id, canonical_url, title, page_type, http_status, crawl_status, captured_at, content_hash, raw_text_path, extracted_text, language, published_at, updated_at, last_modified, robots_allowed, extraction_warnings, review_status`).
3. **`source_assets` (Doc 24):** Downloaded/uploaded binary & image OCR registry (`id, tenant_id, source_page_id NULL, document_version_id NULL, asset_url, storage_path, checksum, source_file_aliases_json, mime_type, ocr_text, page_number, image_alt, extraction_status`).
4. **`source_facts` (Doc 24 + ADR-0012):** Atomic provenance-backed facts (`id, tenant_id, source_page_id NULL, source_asset_id NULL, document_version_id NULL, fact_type, subject, predicate, value_json, unit, currency, valid_from, valid_until, source_locator_json, confidence, verification_status, business_approval_status, owner_authorization_evidence_json, current_offer_validity_status, stock_verification_status, last_observed_at`).
5. **`sales_campaigns` (Doc 22 + ADR-0012 in Mission 002):** Structured multi-stage commercial circulars (`id, tenant_id, brand, product_model, bulletin_number, bulletin_date_jalali, source_asset_id NULL, document_version_id NULL, source_locator_json, listed_price_irr, normalized_price_toman, down_payment_stage1_irr, down_payment_stage2_irr, financed_principal_irr, check_count, check_interval_months, check_amount_irr, derived_calculations_json, delivery_terms, tax_exclusion, legal_cost_notes, valid_from, valid_until, verification_status, business_approval_status, owner_authorization_evidence_json, current_offer_validity_status, stock_verification_status, human_approved_by, human_approved_at, last_verified_at`).

## 3. Important Constraints, SHA-256 Deduplication & Four-Dimensional Commercial Governance (`ADR-0012`)
- `UNIQUE(tenant_id, slug)` or global unique slug depending on routing decision.
- `UNIQUE(tenant_id, ticket_number)`.
- `UNIQUE(tenant_id, aggregate_type, aggregate_id, sequence_no)` for event order.
- `UNIQUE(tenant_id, checksum)` on canonical ingested binary records (`document_versions` / `source_assets`), storing duplicate filenames in `source_file_aliases_json` so identical binaries (e.g., `Shayan-061-2 (1).pdf` and `Shayan-061-2 (2).pdf`) never produce duplicate chunks or duplicate campaign facts.
- Composite FK `(tenant_id, customer_id) REFERENCES customers(tenant_id, id)`.
- Composite FK `(tenant_id, conversation_id)` for messages/calls/tickets.
- **Four-Dimensional Commercial Governance Separation (`ADR-0012` — Mission 002):**
  To support disclosing owner-authorized circular prices (`KAM-064`, `SAI-081`, `SHA-061`) without falsely implying live offer validity or live vehicle inventory, the schema proposal decouples four orthogonal status dimensions (documented at the specification/ADR level; no database migrations executed prior to explicit authorization):
  1. **`verification_status`**: Technical/visual extraction fidelity against the source document (`visually_verified`, `visually_verified_and_arithmetic_reconciled`, `visually_verified_with_semantic_ambiguity`).
  2. **`business_approval_status` + `owner_authorization_evidence_json`**: Business owner authorization to disclose the price/figures stated in the document (`authorized_for_documented_price_disclosure` vs. `pending_review`).
  3. **`current_offer_validity_status`**: Execution validity of the offer at response time (`active_verified`, `requires_live_revalidation`, `requires_current_commercial_revalidation_past_scheduled_dates`, `expired`). Never inferred automatically from `business_approval_status`.
  4. **`stock_verification_status`**: Physical inventory availability (`in_stock_verified`, `unverified_requires_live_check`, `out_of_stock`). Never inferred automatically from `business_approval_status`.

## 4. Event Schema
Each event contains `id`, `tenant_id`, `event_type`, `aggregate_type`, `aggregate_id`, `sequence_no`, `actor_type`, `actor_id`, `correlation_id`, `causation_id`, `payload_version`, `payload_json`, `occurred_at`, `recorded_at`. Never place API keys, raw payment data, full recordings or unnecessary sensitive personal information in event payloads.

## 5. RLS Policy Pattern for Firebase Auth Third-Party JWTs
- Configure Supabase Third-Party Auth integration for the exact Firebase project ID and ensure all Firebase users' ID tokens contain `role: "authenticated"`.
- Firebase UID (`sub`) is an opaque string (`auth.jwt()->>'sub'`) mapped to `app_users.firebase_uid` (for staff via `memberships`) or `customers.firebase_uid` (for customer self-access). Never cast `sub` to UUID.
- Enforce `iss` and `aud` checks in restrictive policies (`public.is_expected_firebase_project()`).

## 6. Customer Memory Data Rules
Mark `customer_confirmed`, `staff_verified`, `system_observed` separately from `ai_inferred`. Inferred memories must never be used as hard facts without confirmation.

## 7. Deletion and Retention
Mark deletion requested -> prevent new processing -> delete/anonymize active data -> remove storage objects and derived embeddings -> expire caches -> record minimal audit proof -> handle backup expiry.
