# 05 — Database Model and Tenant Isolation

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
- Store money as integer minor units plus ISO currency code; never float.

## 2. Core table catalogue
### Platform/identity
- `tenants(id, name, slug, status, plan_id, created_at)`
- `tenant_settings(tenant_id, locale, timezone, support_policy, settings_json)`
- `app_users(id UUID, firebase_uid TEXT UNIQUE, email, display_name, avatar_path, status, created_at)` — internal UUID mapped to Firebase UID string
- `memberships(id, tenant_id, app_user_id, role_id, status, created_at)`
- `roles(id, tenant_id, name, is_system)`
- `permissions(id, key, description)`
- `role_permissions(role_id, permission_id)`
- `invitations(id, tenant_id, email, role_id, token_hash, expires_at, accepted_at)`
- `tenant_domains(id, tenant_id, hostname, verified_at)`

### Customers/CRM
- `customers(id, tenant_id, firebase_uid TEXT NULL, external_ref, display_name, status, created_at)` — Firebase UID is a string; customer identity remains tenant-scoped
- `customer_contacts(id, tenant_id, customer_id, type, value_encrypted, verified_at)`
- `customer_profiles(tenant_id, customer_id, attributes_json, updated_at)`
- `customer_tags(id, tenant_id, name, color)`
- `customer_tag_links(tenant_id, customer_id, tag_id)`
- `customer_notes(id, tenant_id, customer_id, author_user_id, body, visibility, created_at)`
- `customer_consents(id, tenant_id, customer_id, purpose, status, policy_version, recorded_at, revoked_at)`
- `customer_memories(id, tenant_id, customer_id, memory_type, content_json, source_event_id, confidence, expires_at, created_at)`

### Conversations/voice/chat
- `conversations(id, tenant_id, customer_id, channel, status, subject, created_at, closed_at)`
- `conversation_participants(id, tenant_id, conversation_id, participant_type, participant_id)`
- `messages(id, tenant_id, conversation_id, sender_type, sender_id, content, content_type, created_at, metadata_json)`
- `calls(id, tenant_id, conversation_id, provider, provider_session_ref, status, started_at, ended_at, duration_ms)`
- `call_sessions(id, tenant_id, call_id, state, resumption_handle_encrypted, last_activity_at)`
- `transcript_segments(id, tenant_id, call_id, speaker, text, started_ms, ended_ms, sequence_no)`
- `recordings(id, tenant_id, call_id, storage_path, consent_id, retention_until, status)`
- `conversation_summaries(id, tenant_id, conversation_id, version, summary, generated_by_ai_run_id, created_at)`
- `attachments(id, tenant_id, conversation_id, storage_path, mime_type, size_bytes, checksum)`

### Ticketing
- `tickets(id, tenant_id, customer_id, conversation_id, ticket_number, title, description, status, priority, category_id, created_at, resolved_at)`
- `ticket_categories(id, tenant_id, name, active)`
- `ticket_assignments(id, tenant_id, ticket_id, assignee_user_id, assigned_by, assigned_at, ended_at)`
- `ticket_messages(id, tenant_id, ticket_id, author_type, author_id, body, visibility, created_at)`
- `ticket_status_history(id, tenant_id, ticket_id, old_status, new_status, actor_id, created_at)`
- `ticket_sla_policies(id, tenant_id, name, first_response_minutes, resolution_minutes)`

### Knowledge/AI
- `agents(id, tenant_id, name, description, status, default_language)`
- `agent_versions(id, tenant_id, agent_id, version, instructions, config_json, status, created_at, published_at)`
- `knowledge_bases(id, tenant_id, name, description, status)`
- `agent_knowledge_links(tenant_id, agent_id, knowledge_base_id)`
- `knowledge_documents(id, tenant_id, knowledge_base_id, title, source_type, status, current_version_id, created_by)`
- `document_versions(id, tenant_id, document_id, version, storage_path, checksum, mime_type, status, created_at)`
- `knowledge_chunks(id, tenant_id, document_version_id, chunk_index, content, embedding, metadata_json, status)`
- `ai_runs(id, tenant_id, conversation_id, call_id, agent_version_id, provider, model, status, trace_id, started_at, finished_at, latency_ms)`
- `ai_run_sources(id, tenant_id, ai_run_id, knowledge_chunk_id, rank, score, citation_label)`
- `ai_tool_calls(id, tenant_id, ai_run_id, tool_name, idempotency_key, arguments_redacted, result_redacted, status)`
- `ai_evaluations(id, tenant_id, ai_run_id, evaluator_version, score_json, outcome, created_at)`
- `knowledge_feedback(id, tenant_id, customer_id, conversation_id, ai_run_id, feedback_type, comment, created_at)`

### Events/graph/audit/usage
- `events(id, tenant_id, event_type, aggregate_type, aggregate_id, sequence_no, actor_type, actor_id, correlation_id, causation_id, payload_version, payload_json, occurred_at, recorded_at)`
- `outbox_events(id, tenant_id, event_id, destination, status, attempts, next_attempt_at, created_at)`
- `entity_edges(id, tenant_id, source_type, source_id, relation, target_type, target_id, created_at)`
- `audit_logs(id, tenant_id, actor_type, actor_id, action, resource_type, resource_id, request_id, metadata_redacted, created_at)`
- `usage_records(id, tenant_id, actor_id, resource_type, provider, quantity, unit, cost_micros, idempotency_key, occurred_at)`
- `usage_aggregates(id, tenant_id, period_start, period_end, metric, quantity, cost_micros)`
- `plans(id, code, name, limits_json, features_json)`
- `subscriptions(id, tenant_id, plan_id, status, started_at, renews_at)`

## 3. Important constraints
- `UNIQUE(tenant_id, slug)` or global unique slug depending on routing decision.
- `UNIQUE(tenant_id, ticket_number)`.
- `UNIQUE(tenant_id, aggregate_type, aggregate_id, sequence_no)` for event order.
- Composite FK `(tenant_id, customer_id) REFERENCES customers(tenant_id, id)`.
- Composite FK `(tenant_id, conversation_id)` for messages/calls/tickets.
- `CHECK` constraints for channel, role, ticket status, priority and event actor types.
- Index all tenant filters and common foreign keys.
- Add GIN indexes for JSONB only where measured query patterns need them.
- Add vector index only after selecting embedding dimensionality and validating pgvector version/operator support.

## 4. Event schema
Each event should contain:
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "event_type": "call.started",
  "aggregate_type": "call",
  "aggregate_id": "uuid",
  "sequence_no": 1,
  "actor_type": "customer|staff|agent|system",
  "actor_id": "uuid-or-null",
  "correlation_id": "uuid",
  "causation_id": "uuid-or-null",
  "payload_version": 1,
  "payload": {},
  "occurred_at": "UTC timestamp",
  "recorded_at": "UTC timestamp"
}
```
Never place API keys, raw payment data, full recordings or unnecessary sensitive personal information in event payloads.

## 5. RLS policy pattern for Firebase Auth third-party JWTs
The primary identity provider is Firebase Authentication. Configure the official Supabase Third-Party Auth integration for the exact Firebase project ID and ensure all Firebase users' ID tokens contain `role: "authenticated"`. Set/preserve this claim from a Vercel Function using Firebase Admin SDK; refresh the client ID token after the claim is set. Do not store tenant roles or tenant IDs in custom claims because membership changes must take effect from the database.

**Important:** Firebase UID (`sub`) is an opaque string and is not guaranteed to be a UUID. Do not use `auth.uid()` by casting Firebase `sub` to UUID. Use `auth.jwt()->>'sub'` and map it to `app_users.firebase_uid`.

Illustrative helper (review, test and adapt before use):
```sql
CREATE OR REPLACE FUNCTION public.current_firebase_uid()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(auth.jwt() ->> 'sub', '');
$$;

CREATE OR REPLACE FUNCTION public.is_expected_firebase_project()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT
    auth.jwt() ->> 'iss' = 'https://securetoken.google.com/<FIREBASE_PROJECT_ID>'
    AND auth.jwt() ->> 'aud' = '<FIREBASE_PROJECT_ID>'
    AND auth.jwt() ->> 'role' = 'authenticated';
$$;
```

Illustrative tenant-member policy:
```sql
CREATE POLICY tenant_member_select ON customers
FOR SELECT TO authenticated
USING (
  public.is_expected_firebase_project()
  AND EXISTS (
    SELECT 1
    FROM memberships m
    JOIN app_users u ON u.id = m.app_user_id
    WHERE m.tenant_id = customers.tenant_id
      AND m.app_user_id = u.id
      AND u.firebase_uid = public.current_firebase_uid()
      AND m.status = 'active'
  )
);
```

Customer self-access is a separate policy branch that checks `customers.firebase_uid = public.current_firebase_uid()` and the matching tenant. Do not combine customer and staff policy semantics loosely. Apply restrictive issuer/audience checks consistently to exposed tables, Storage policies and Realtime authorization. Validate the actual Supabase integration configuration against current official docs before implementation. Supabase service-role access bypasses RLS and is therefore only permitted in narrowly scoped server-side Vercel use cases with explicit authorization.

## 6. Customer memory data rules
A memory item must have: tenant_id, customer_id, type, value, provenance/source event, confidence/status, created_at, updated_at and optional expires_at. Mark `customer_confirmed`, `staff_verified`, `system_observed` separately from `ai_inferred`. Inferred memories must never be used as hard facts without confirmation.

## 7. Deletion and retention
Design deletion as a workflow: mark deletion requested -> prevent new processing -> delete/anonymize active data according to policy -> remove storage objects and derived embeddings -> expire caches -> record minimal audit proof -> handle backup expiry. Legal holds and regulatory exceptions require explicit policy. Do not promise immediate physical deletion from backups unless the infrastructure supports it.

## 8. Provider ownership map
- Firebase Auth UID is an external identity subject only.
- Supabase `app_users` is the internal user profile and stable application identity.
- Supabase is authoritative for tenants, memberships, roles, customers, messages, calls, tickets, documents, embeddings, events and usage.
- Firebase Analytics/FCM are optional delivery/telemetry adapters, never business record stores.
