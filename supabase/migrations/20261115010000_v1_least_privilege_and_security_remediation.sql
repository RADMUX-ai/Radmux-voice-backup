-- ============================================================================
-- RADMUX V1 Operational Domain Least-Privilege & Security Remediation (R3-R7)
-- File: 20261115010000_v1_least_privilege_and_security_remediation.sql
--
-- Additive and non-destructive follow-up to 20261115000000.
-- Does NOT alter any of the 8 canonical U0-1/U0-2 migrations or 20261115000000.
-- Fixes:
--   1. Revokes blanket DELETE grants and FOR ALL delete policies from authenticated
--      on all 21 V1 tables; revokes UPDATE from authenticated on append-only tables.
--   2. Adds soft-delete (`deleted_at`) columns for mutable operational records.
--   3. Adds RAG embedding consistency metadata (`embedding_provider`, `embedding_model`,
--      `embedding_dimension`) + SECURITY INVOKER `match_tenant_knowledge_chunks` RPC.
--   4. Hardens `widget_sessions` with `status`, `revoked_at`, `client_ip_hash`, and
--      rate-limit window tracking.
--   5. Aligns `ai_runs` (`confidence` nullable, honest `provider_mode` values,
--      `provider_error`) and `voice_sessions` (`connection_mode`, `implementation_status`).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Soft-delete timestamps & operational security columns
-- ----------------------------------------------------------------------------
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.knowledge_sources
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.knowledge_documents
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS embedding_provider TEXT NOT NULL DEFAULT 'deterministic_hybrid_64d',
  ADD COLUMN IF NOT EXISTS embedding_model TEXT NOT NULL DEFAULT 'deterministic-hybrid-64d',
  ADD COLUMN IF NOT EXISTS embedding_dimension INTEGER NOT NULL DEFAULT 64;

ALTER TABLE public.knowledge_documents
  DROP CONSTRAINT IF EXISTS knowledge_documents_embedding_provider_check;
ALTER TABLE public.knowledge_documents
  ADD CONSTRAINT knowledge_documents_embedding_provider_check
  CHECK (embedding_provider IN ('gemini_embedding_2', 'deterministic_hybrid_64d'));

ALTER TABLE public.knowledge_documents
  DROP CONSTRAINT IF EXISTS knowledge_documents_embedding_dimension_check;
ALTER TABLE public.knowledge_documents
  ADD CONSTRAINT knowledge_documents_embedding_dimension_check
  CHECK (embedding_dimension > 0 AND embedding_dimension <= 4096);

ALTER TABLE public.knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_provider TEXT NOT NULL DEFAULT 'deterministic_hybrid_64d',
  ADD COLUMN IF NOT EXISTS embedding_model TEXT NOT NULL DEFAULT 'deterministic-hybrid-64d',
  ADD COLUMN IF NOT EXISTS embedding_dimension INTEGER NOT NULL DEFAULT 64;

ALTER TABLE public.knowledge_chunks
  DROP CONSTRAINT IF EXISTS knowledge_chunks_embedding_provider_check;
ALTER TABLE public.knowledge_chunks
  ADD CONSTRAINT knowledge_chunks_embedding_provider_check
  CHECK (embedding_provider IN ('gemini_embedding_2', 'deterministic_hybrid_64d'));

ALTER TABLE public.knowledge_chunks
  DROP CONSTRAINT IF EXISTS knowledge_chunks_embedding_dimension_check;
ALTER TABLE public.knowledge_chunks
  ADD CONSTRAINT knowledge_chunks_embedding_dimension_check
  CHECK (embedding_dimension > 0 AND embedding_dimension <= 4096);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_tenant_provider
  ON public.knowledge_chunks (tenant_id, document_id, embedding_provider);

-- Website widget session security hardening
ALTER TABLE public.widget_sessions
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS client_ip_hash TEXT,
  ADD COLUMN IF NOT EXISTS last_message_window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS window_message_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.widget_sessions
  DROP CONSTRAINT IF EXISTS widget_sessions_status_check;
ALTER TABLE public.widget_sessions
  ADD CONSTRAINT widget_sessions_status_check
  CHECK (status IN ('active', 'revoked', 'expired'));

CREATE INDEX IF NOT EXISTS idx_widget_sessions_token_active
  ON public.widget_sessions (session_token_hash, status, expires_at);

-- AI orchestration honesty & telemetry (nullable confidence on deterministic fallback)
ALTER TABLE public.ai_runs
  ALTER COLUMN confidence DROP NOT NULL;

ALTER TABLE public.ai_runs
  ADD COLUMN IF NOT EXISTS provider_error TEXT;

ALTER TABLE public.ai_runs
  DROP CONSTRAINT IF EXISTS ai_runs_provider_mode_check;
ALTER TABLE public.ai_runs
  ADD CONSTRAINT ai_runs_provider_mode_check
  CHECK (
    provider_mode IN (
      'gemini_live_api',
      'deterministic_grounded_policy',
      'deterministic_fallback',
      'policy_guardrail',
      'prompt_injection_shield'
    )
  );

-- Voice session honest lifecycle flags
ALTER TABLE public.voice_sessions
  ADD COLUMN IF NOT EXISTS connection_mode TEXT NOT NULL DEFAULT 'partial_text_relay',
  ADD COLUMN IF NOT EXISTS implementation_status TEXT NOT NULL DEFAULT 'PARTIAL';

ALTER TABLE public.voice_sessions
  DROP CONSTRAINT IF EXISTS voice_sessions_connection_mode_check;
ALTER TABLE public.voice_sessions
  ADD CONSTRAINT voice_sessions_connection_mode_check
  CHECK (
    connection_mode IN (
      'live_ephemeral_session',
      'live_server_relay',
      'partial_text_relay',
      'unconfigured'
    )
  );

ALTER TABLE public.voice_sessions
  DROP CONSTRAINT IF EXISTS voice_sessions_implementation_status_check;
ALTER TABLE public.voice_sessions
  ADD CONSTRAINT voice_sessions_implementation_status_check
  CHECK (implementation_status IN ('LIVE', 'PARTIAL', 'UNCONFIGURED'));

-- ----------------------------------------------------------------------------
-- 2. Replace blanket FOR ALL policies & revoke blanket DELETE (and UPDATE on append-only)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_all_v1_tables TEXT[] := ARRAY[
    'customers',
    'customer_memories',
    'conversations',
    'messages',
    'conversation_notes',
    'conversation_assignments',
    'tickets',
    'ticket_events',
    'knowledge_sources',
    'knowledge_documents',
    'knowledge_document_versions',
    'knowledge_processing_jobs',
    'knowledge_chunks',
    'assistant_configurations',
    'ai_runs',
    'ai_response_evidence',
    'human_handoffs',
    'widget_installations',
    'widget_sessions',
    'voice_sessions',
    'usage_records'
  ];
  v_append_only_tables TEXT[] := ARRAY[
    'customer_memories',
    'messages',
    'conversation_notes',
    'conversation_assignments',
    'ticket_events',
    'knowledge_document_versions',
    'ai_runs',
    'ai_response_evidence',
    'usage_records'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_all_v1_tables LOOP
    EXECUTE format('REVOKE DELETE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I_write_policy ON public.%I', v_table, v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I_insert_policy ON public.%I', v_table, v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I_update_policy ON public.%I', v_table, v_table);
  END LOOP;

  FOREACH v_table IN ARRAY v_append_only_tables LOOP
    EXECUTE format('REVOKE UPDATE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
  END LOOP;
END;
$$;

-- Mutable & append-only policies explicitly scoped by operation & tenant permission

-- CRM: customers (INSERT/UPDATE) & customer_memories (INSERT only)
CREATE POLICY customers_insert_policy ON public.customers
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));
CREATE POLICY customers_update_policy ON public.customers
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY customer_memories_insert_policy ON public.customer_memories
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

-- Conversations group
CREATE POLICY conversations_insert_policy ON public.conversations
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));
CREATE POLICY conversations_update_policy ON public.conversations
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY messages_insert_policy ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY conversation_notes_insert_policy ON public.conversation_notes
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY conversation_assignments_insert_policy ON public.conversation_assignments
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY human_handoffs_insert_policy ON public.human_handoffs
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));
CREATE POLICY human_handoffs_update_policy ON public.human_handoffs
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY voice_sessions_insert_policy ON public.voice_sessions
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));
CREATE POLICY voice_sessions_update_policy ON public.voice_sessions
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

-- Tickets group
CREATE POLICY tickets_insert_policy ON public.tickets
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tickets.write'));
CREATE POLICY tickets_update_policy ON public.tickets
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tickets.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tickets.write'));

CREATE POLICY ticket_events_insert_policy ON public.ticket_events
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tickets.write'));

-- Knowledge Base & AI Configuration group
CREATE POLICY knowledge_sources_insert_policy ON public.knowledge_sources
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));
CREATE POLICY knowledge_sources_update_policy ON public.knowledge_sources
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'knowledge.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

CREATE POLICY knowledge_documents_insert_policy ON public.knowledge_documents
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));
CREATE POLICY knowledge_documents_update_policy ON public.knowledge_documents
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'knowledge.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

CREATE POLICY knowledge_document_versions_insert_policy ON public.knowledge_document_versions
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

CREATE POLICY knowledge_processing_jobs_insert_policy ON public.knowledge_processing_jobs
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));
CREATE POLICY knowledge_processing_jobs_update_policy ON public.knowledge_processing_jobs
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'knowledge.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

CREATE POLICY knowledge_chunks_insert_policy ON public.knowledge_chunks
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));
CREATE POLICY knowledge_chunks_update_policy ON public.knowledge_chunks
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'knowledge.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

CREATE POLICY assistant_configurations_insert_policy ON public.assistant_configurations
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));
CREATE POLICY assistant_configurations_update_policy ON public.assistant_configurations
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'knowledge.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

CREATE POLICY ai_runs_insert_policy ON public.ai_runs
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.read'));

CREATE POLICY ai_response_evidence_insert_policy ON public.ai_response_evidence
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.read'));

-- Widget & Usage group
CREATE POLICY widget_installations_insert_policy ON public.widget_installations
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));
CREATE POLICY widget_installations_update_policy ON public.widget_installations
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

CREATE POLICY widget_sessions_insert_policy ON public.widget_sessions
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));
CREATE POLICY widget_sessions_update_policy ON public.widget_sessions
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

CREATE POLICY usage_records_insert_policy ON public.usage_records
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.read'));

-- ----------------------------------------------------------------------------
-- 3. Published-Only, Embedding-Provider-Consistent Vector Retrieval RPC
--    (SECURITY INVOKER so RLS on knowledge_documents and knowledge_chunks applies)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_tenant_knowledge_chunks(
  p_tenant_id UUID,
  p_query_embedding extensions.vector(64),
  p_embedding_provider TEXT,
  p_match_count INTEGER DEFAULT 4
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  document_code TEXT,
  document_title TEXT,
  document_version TEXT,
  chunk_index INTEGER,
  heading_context TEXT,
  content TEXT,
  normalized_content TEXT,
  embedding_provider TEXT,
  embedding_model TEXT,
  similarity_score DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, extensions
AS $function$
  SELECT
    c.id AS chunk_id,
    d.id AS document_id,
    d.code AS document_code,
    d.title AS document_title,
    d.version AS document_version,
    c.chunk_index,
    c.heading_context,
    c.content,
    c.normalized_content,
    c.embedding_provider,
    c.embedding_model,
    GREATEST(0.0, LEAST(1.0, 1.0 - (c.embedding <=> p_query_embedding)))::DOUBLE PRECISION AS similarity_score
  FROM public.knowledge_chunks c
  INNER JOIN public.knowledge_documents d
    ON d.id = c.document_id AND d.tenant_id = c.tenant_id
  WHERE c.tenant_id = p_tenant_id
    AND d.tenant_id = p_tenant_id
    AND d.status = 'published'
    AND d.approval_state = 'published'
    AND d.deleted_at IS NULL
    AND c.embedding IS NOT NULL
    AND c.embedding_provider = p_embedding_provider
  ORDER BY c.embedding <=> p_query_embedding ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_match_count, 4), 20));
$function$;

REVOKE ALL ON FUNCTION public.match_tenant_knowledge_chunks(UUID, extensions.vector, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_tenant_knowledge_chunks(UUID, extensions.vector, TEXT, INTEGER) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
