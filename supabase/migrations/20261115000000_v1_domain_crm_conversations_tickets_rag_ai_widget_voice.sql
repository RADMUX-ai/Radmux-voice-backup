-- ============================================================================
-- RADMUX V1 Operational Domain Schema Migration
-- File: 20261115000000_v1_domain_crm_conversations_tickets_rag_ai_widget_voice.sql
-- Scope:
--   Additive multi-tenant schema for V1 operational modules:
--   1. CRM: customers, customer_memories
--   2. Conversations: conversations, messages, conversation_notes, conversation_assignments
--   3. Tickets: tickets, ticket_events
--   4. Knowledge & RAG: knowledge_sources, knowledge_documents, knowledge_document_versions,
--      knowledge_processing_jobs, knowledge_chunks (pgvector)
--   5. AI Orchestration & Handoff: assistant_configurations, ai_runs, ai_response_evidence,
--      human_handoffs
--   6. Website Widget & Voice & Usage: widget_installations, widget_sessions,
--      voice_sessions, usage_records
--
-- Security Invariants (U0-2 compliant):
--   - Every table includes tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE
--   - Owned by postgres
--   - ENABLE ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY on every table
--   - REVOKE ALL FROM anon on every table
--   - Least-privilege GRANT SELECT, INSERT, UPDATE, DELETE TO authenticated
--   - Tenant-scoped RLS policies enforced via private.has_tenant_permission(tenant_id, ...)
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- 1. CRM: customers & customer_memories
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  external_ref TEXT,
  full_name TEXT NOT NULL CHECK (btrim(full_name) <> ''),
  company_name TEXT,
  phone TEXT,
  email TEXT,
  city TEXT,
  segment TEXT NOT NULL DEFAULT 'general'
    CHECK (segment IN ('fleet_enterprise', 'owner_operator', 'dealer_partner', 'prospect', 'general')),
  lead_stage TEXT NOT NULL DEFAULT 'new_lead'
    CHECK (lead_stage IN ('new_lead', 'qualified', 'proforma_issued', 'financially_approved', 'after_sales')),
  interested_product TEXT,
  tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  notes_summary TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  last_interaction_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_tenant_updated
  ON public.customers (tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_phone
  ON public.customers (tenant_id, phone);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_email
  ON public.customers (tenant_id, lower(email));

CREATE TABLE IF NOT EXISTS public.customer_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL DEFAULT 'fact'
    CHECK (memory_type IN ('fact', 'preference', 'intent', 'summary')),
  content TEXT NOT NULL CHECK (btrim(content) <> ''),
  confidence NUMERIC(4,3) NOT NULL DEFAULT 1.000 CHECK (confidence >= 0 AND confidence <= 1),
  source_conversation_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_memories_tenant_customer
  ON public.customer_memories (tenant_id, customer_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Conversations: conversations, messages, conversation_notes, assignments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_company TEXT,
  customer_phone TEXT,
  customer_email TEXT,
  subject TEXT NOT NULL CHECK (btrim(subject) <> ''),
  channel TEXT NOT NULL DEFAULT 'web_chat'
    CHECK (channel IN ('web_chat', 'voice_live', 'whatsapp', 'phone_inbound', 'customer_portal', 'website_widget')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'ai_handling', 'handoff_pending', 'human_assigned', 'waiting_customer', 'resolved', 'closed')),
  priority TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  assigned_agent_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  assigned_agent_name TEXT,
  ai_handled BOOLEAN NOT NULL DEFAULT true,
  ai_confidence NUMERIC(4,3) NOT NULL DEFAULT 0.900 CHECK (ai_confidence >= 0 AND ai_confidence <= 1),
  handoff_reason TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_status_last_msg
  ON public.conversations (tenant_id, status, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_tenant_customer
  ON public.conversations (tenant_id, customer_id);

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL
    CHECK (sender_type IN ('customer', 'ai_assistant', 'human_agent', 'system_note')),
  sender_name TEXT NOT NULL,
  sender_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (btrim(body) <> ''),
  is_internal_note BOOLEAN NOT NULL DEFAULT false,
  confidence NUMERIC(4,3) CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  citations JSONB NOT NULL DEFAULT '[]'::JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_tenant_conversation_created
  ON public.messages (tenant_id, conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.conversation_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  author_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (btrim(body) <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversation_notes_tenant_conversation
  ON public.conversation_notes (tenant_id, conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.conversation_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  assigned_to_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  assigned_to_name TEXT NOT NULL,
  assigned_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversation_assignments_tenant_conv
  ON public.conversation_assignments (tenant_id, conversation_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Tickets: tickets & ticket_events
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  ticket_code TEXT NOT NULL,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general_inquiry'
    CHECK (category IN ('sales_proforma', 'warranty_service', 'spare_parts', 'leasing_finance', 'technical_escalation', 'general_inquiry')),
  priority TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'waiting_on_customer', 'waiting_on_ai', 'escalated', 'resolved', 'closed')),
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  linked_conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  assignee_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  assignee_name TEXT NOT NULL DEFAULT 'صف پشتیبانی',
  sla_due_at TIMESTAMPTZ,
  resolution_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, ticket_code)
);

CREATE INDEX IF NOT EXISTS idx_tickets_tenant_status_priority
  ON public.tickets (tenant_id, status, priority, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.ticket_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  ticket_id UUID NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('created', 'status_changed', 'priority_changed', 'assigned', 'internal_comment', 'public_reply', 'resolved')),
  from_status TEXT,
  to_status TEXT,
  comment_body TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_events_tenant_ticket
  ON public.ticket_events (tenant_id, ticket_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 4. Knowledge Base & RAG: sources, documents, versions, jobs, chunks
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.knowledge_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  source_type TEXT NOT NULL DEFAULT 'uploaded_document'
    CHECK (source_type IN ('uploaded_document', 'website_corpus', 'catalog_csv', 'policy_markdown', 'faq_collection')),
  base_uri TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_sources_tenant
  ON public.knowledge_sources (tenant_id, status);

CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  source_id UUID REFERENCES public.knowledge_sources(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  category TEXT NOT NULL DEFAULT 'general'
    CHECK (category IN ('vehicle_catalog', 'parts_catalog', 'price_policy', 'sales_campaign', 'warranty_terms', 'website_page', 'general')),
  file_type TEXT NOT NULL DEFAULT 'MD'
    CHECK (file_type IN ('PDF', 'DOCX', 'CSV', 'TXT', 'MD')),
  file_size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  storage_path TEXT,
  version TEXT NOT NULL DEFAULT '1.0',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'processing', 'published', 'failed', 'archived')),
  approval_state TEXT NOT NULL DEFAULT 'draft'
    CHECK (approval_state IN ('draft', 'approved', 'published', 'rejected', 'archived')),
  checksum_sha256 TEXT NOT NULL,
  normalized_content TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  chunk_count INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  authoritative_for TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  error_message TEXT,
  created_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code, version)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_tenant_status
  ON public.knowledge_documents (tenant_id, status, approval_state, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_tenant_checksum
  ON public.knowledge_documents (tenant_id, checksum_sha256);

CREATE TABLE IF NOT EXISTS public.knowledge_document_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_doc_versions_tenant_doc
  ON public.knowledge_document_versions (tenant_id, document_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.knowledge_processing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'queued'
    CHECK (stage IN (
      'queued',
      'validating',
      'extracting',
      'normalizing',
      'chunking',
      'embedding',
      'persisting',
      'verifying',
      'completed',
      'failed'
    )),
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed')),
  chunks_processed INTEGER NOT NULL DEFAULT 0,
  embedding_model TEXT NOT NULL DEFAULT 'gemini-embedding-2',
  error_detail TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_knowledge_jobs_tenant_doc
  ON public.knowledge_processing_jobs (tenant_id, document_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  document_code TEXT NOT NULL,
  document_title TEXT NOT NULL,
  document_version TEXT NOT NULL DEFAULT '1.0',
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  heading_context TEXT,
  content TEXT NOT NULL CHECK (btrim(content) <> ''),
  normalized_content TEXT NOT NULL CHECK (btrim(normalized_content) <> ''),
  token_estimate INTEGER NOT NULL DEFAULT 0 CHECK (token_estimate >= 0),
  checksum_sha256 TEXT NOT NULL,
  embedding extensions.vector(64),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_tenant_doc
  ON public.knowledge_chunks (tenant_id, document_id, chunk_index ASC);

-- ----------------------------------------------------------------------------
-- 5. AI Orchestration & Handoff: assistant_configurations, ai_runs, evidence, handoffs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assistant_configurations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  assistant_name TEXT NOT NULL DEFAULT 'دستیار هوشمند رادموکس',
  persona_instructions TEXT NOT NULL DEFAULT 'پاسخگوی رسمی، دقیق و مستند به اسناد منتشرشده کسب‌وکار.',
  tone TEXT NOT NULL DEFAULT 'formal_technical'
    CHECK (tone IN ('formal_technical', 'consultative_sales', 'empathetic_support')),
  primary_language TEXT NOT NULL DEFAULT 'fa-IR',
  text_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
  embedding_model TEXT NOT NULL DEFAULT 'gemini-embedding-2',
  voice_model TEXT NOT NULL DEFAULT 'gemini-3.8-live',
  confidence_threshold NUMERIC(4,3) NOT NULL DEFAULT 0.780 CHECK (confidence_threshold >= 0.400 AND confidence_threshold <= 0.990),
  strict_grounding_only BOOLEAN NOT NULL DEFAULT true,
  price_disclosure_guardrail BOOLEAN NOT NULL DEFAULT true,
  prompt_injection_shield BOOLEAN NOT NULL DEFAULT true,
  auto_create_ticket_on_handoff BOOLEAN NOT NULL DEFAULT true,
  fallback_message TEXT NOT NULL DEFAULT 'برای اعلام رقم قطعی یا بررسی تخصصی این مورد، گفتگو به کارشناس انسانی ارجاع شد.',
  escalation_triggers TEXT[] NOT NULL DEFAULT ARRAY['اعلام قیمت قطعی خارج از کاتالوگ', 'اعتراض یا شکایت رسمی', 'درخواست اپراتور انسانی']::TEXT[],
  updated_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  query_text TEXT NOT NULL,
  normalized_query TEXT NOT NULL,
  model_used TEXT NOT NULL,
  provider_mode TEXT NOT NULL CHECK (provider_mode IN ('gemini_live_api', 'deterministic_grounded_policy')),
  confidence NUMERIC(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  abstained BOOLEAN NOT NULL DEFAULT false,
  handoff_triggered BOOLEAN NOT NULL DEFAULT false,
  handoff_reason TEXT,
  prompt_injection_detected BOOLEAN NOT NULL DEFAULT false,
  response_text TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_runs_tenant_created
  ON public.ai_runs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_response_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  ai_run_id UUID NOT NULL REFERENCES public.ai_runs(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.knowledge_documents(id) ON DELETE SET NULL,
  chunk_id UUID REFERENCES public.knowledge_chunks(id) ON DELETE SET NULL,
  source_code TEXT NOT NULL,
  source_title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  similarity_score NUMERIC(5,4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_evidence_tenant_run
  ON public.ai_response_evidence (tenant_id, ai_run_id);

CREATE TABLE IF NOT EXISTS public.human_handoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  ai_run_id UUID REFERENCES public.ai_runs(id) ON DELETE SET NULL,
  ticket_id UUID REFERENCES public.tickets(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'high' CHECK (urgency IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'resolved')),
  claimed_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_human_handoffs_tenant_status
  ON public.human_handoffs (tenant_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Website Widget, Voice Sessions & Usage Records
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.widget_installations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  public_widget_key TEXT NOT NULL UNIQUE,
  widget_title TEXT NOT NULL DEFAULT 'پشتیبانی آنلاین و مشاوره فروش',
  welcome_message TEXT NOT NULL DEFAULT 'سلام! چطور می‌توانم درباره محصولات، شرایط فروش یا پیگیری خدمات به شما کمک کنم؟',
  primary_color TEXT NOT NULL DEFAULT '#0F172A',
  accent_color TEXT NOT NULL DEFAULT '#0284C7',
  position TEXT NOT NULL DEFAULT 'bottom-left' CHECK (position IN ('bottom-left', 'bottom-right')),
  allowed_domains TEXT[] NOT NULL DEFAULT ARRAY['localhost', '127.0.0.1', 'arasbdiesel.com']::TEXT[],
  enable_voice_beta BOOLEAN NOT NULL DEFAULT true,
  enable_proactive_greeting BOOLEAN NOT NULL DEFAULT true,
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 20 CHECK (rate_limit_per_minute BETWEEN 5 AND 120),
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.widget_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  widget_installation_id UUID NOT NULL REFERENCES public.widget_installations(id) ON DELETE CASCADE,
  session_token_hash TEXT NOT NULL UNIQUE,
  visitor_name TEXT,
  visitor_phone TEXT,
  visitor_email TEXT,
  origin_domain TEXT NOT NULL,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_widget_sessions_tenant_conv
  ON public.widget_sessions (tenant_id, conversation_id);

CREATE TABLE IF NOT EXISTS public.voice_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  direction TEXT NOT NULL DEFAULT 'web_rtc' CHECK (direction IN ('inbound', 'outbound', 'web_rtc')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'handoff_queued', 'completed', 'failed')),
  model_used TEXT NOT NULL DEFAULT 'gemini-3.8-live',
  turn_count INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  transcript JSONB NOT NULL DEFAULT '[]'::JSONB,
  detected_entities TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  grounded_citations JSONB NOT NULL DEFAULT '[]'::JSONB,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_voice_sessions_tenant_started
  ON public.voice_sessions (tenant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.usage_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  usage_type TEXT NOT NULL
    CHECK (usage_type IN ('ai_text_generation', 'knowledge_embedding', 'voice_session_turn', 'widget_conversation')),
  model_name TEXT NOT NULL,
  units_consumed INTEGER NOT NULL DEFAULT 1 CHECK (units_consumed >= 0),
  reference_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_usage_records_tenant_recorded
  ON public.usage_records (tenant_id, recorded_at DESC);

-- ----------------------------------------------------------------------------
-- 7. Ownership, RLS Enforcement, Anon Revocation, and Least-Privilege Grants
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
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
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO postgres', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', v_table);
    EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Row-Level Security Policies (using private.has_tenant_permission)
-- ----------------------------------------------------------------------------

-- CRM: customers & customer_memories -> conversations.read / conversations.write
DROP POLICY IF EXISTS customers_select_policy ON public.customers;
CREATE POLICY customers_select_policy ON public.customers
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.read'));

DROP POLICY IF EXISTS customers_write_policy ON public.customers;
CREATE POLICY customers_write_policy ON public.customers
  FOR ALL TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

DROP POLICY IF EXISTS customer_memories_select_policy ON public.customer_memories;
CREATE POLICY customer_memories_select_policy ON public.customer_memories
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.read'));

DROP POLICY IF EXISTS customer_memories_write_policy ON public.customer_memories;
CREATE POLICY customer_memories_write_policy ON public.customer_memories
  FOR ALL TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

-- Conversations, messages, notes, assignments, handoffs, voice_sessions -> conversations.read / write
DO $$
DECLARE
  v_conv_table TEXT;
  v_conv_tables TEXT[] := ARRAY[
    'conversations',
    'messages',
    'conversation_notes',
    'conversation_assignments',
    'human_handoffs',
    'voice_sessions'
  ];
BEGIN
  FOREACH v_conv_table IN ARRAY v_conv_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select_policy ON public.%I', v_conv_table, v_conv_table);
    EXECUTE format(
      'CREATE POLICY %I_select_policy ON public.%I FOR SELECT TO authenticated USING (private.has_tenant_permission(tenant_id, ''conversations.read''))',
      v_conv_table,
      v_conv_table
    );
    EXECUTE format('DROP POLICY IF EXISTS %I_write_policy ON public.%I', v_conv_table, v_conv_table);
    EXECUTE format(
      'CREATE POLICY %I_write_policy ON public.%I FOR ALL TO authenticated USING (private.has_tenant_permission(tenant_id, ''conversations.write'')) WITH CHECK (private.has_tenant_permission(tenant_id, ''conversations.write''))',
      v_conv_table,
      v_conv_table
    );
  END LOOP;
END;
$$;

-- Tickets & ticket_events -> tickets.read / tickets.write
DO $$
DECLARE
  v_ticket_table TEXT;
  v_ticket_tables TEXT[] := ARRAY['tickets', 'ticket_events'];
BEGIN
  FOREACH v_ticket_table IN ARRAY v_ticket_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select_policy ON public.%I', v_ticket_table, v_ticket_table);
    EXECUTE format(
      'CREATE POLICY %I_select_policy ON public.%I FOR SELECT TO authenticated USING (private.has_tenant_permission(tenant_id, ''tickets.read''))',
      v_ticket_table,
      v_ticket_table
    );
    EXECUTE format('DROP POLICY IF EXISTS %I_write_policy ON public.%I', v_ticket_table, v_ticket_table);
    EXECUTE format(
      'CREATE POLICY %I_write_policy ON public.%I FOR ALL TO authenticated USING (private.has_tenant_permission(tenant_id, ''tickets.write'')) WITH CHECK (private.has_tenant_permission(tenant_id, ''tickets.write''))',
      v_ticket_table,
      v_ticket_table
    );
  END LOOP;
END;
$$;

-- Knowledge Base & AI Configuration -> knowledge.read / knowledge.manage
DO $$
DECLARE
  v_kb_table TEXT;
  v_kb_tables TEXT[] := ARRAY[
    'knowledge_sources',
    'knowledge_documents',
    'knowledge_document_versions',
    'knowledge_processing_jobs',
    'knowledge_chunks',
    'assistant_configurations',
    'ai_runs',
    'ai_response_evidence'
  ];
BEGIN
  FOREACH v_kb_table IN ARRAY v_kb_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select_policy ON public.%I', v_kb_table, v_kb_table);
    EXECUTE format(
      'CREATE POLICY %I_select_policy ON public.%I FOR SELECT TO authenticated USING (private.has_tenant_permission(tenant_id, ''knowledge.read''))',
      v_kb_table,
      v_kb_table
    );
    EXECUTE format('DROP POLICY IF EXISTS %I_write_policy ON public.%I', v_kb_table, v_kb_table);
    EXECUTE format(
      'CREATE POLICY %I_write_policy ON public.%I FOR ALL TO authenticated USING (private.has_tenant_permission(tenant_id, ''knowledge.manage'')) WITH CHECK (private.has_tenant_permission(tenant_id, ''knowledge.manage''))',
      v_kb_table,
      v_kb_table
    );
  END LOOP;
END;
$$;

-- Widget installations, widget sessions & usage records -> tenant.read / tenant.settings.manage
DO $$
DECLARE
  v_cfg_table TEXT;
  v_cfg_tables TEXT[] := ARRAY['widget_installations', 'widget_sessions', 'usage_records'];
BEGIN
  FOREACH v_cfg_table IN ARRAY v_cfg_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select_policy ON public.%I', v_cfg_table, v_cfg_table);
    EXECUTE format(
      'CREATE POLICY %I_select_policy ON public.%I FOR SELECT TO authenticated USING (private.has_tenant_permission(tenant_id, ''tenant.read''))',
      v_cfg_table,
      v_cfg_table
    );
    EXECUTE format('DROP POLICY IF EXISTS %I_write_policy ON public.%I', v_cfg_table, v_cfg_table);
    EXECUTE format(
      'CREATE POLICY %I_write_policy ON public.%I FOR ALL TO authenticated USING (private.has_tenant_permission(tenant_id, ''tenant.settings.manage'')) WITH CHECK (private.has_tenant_permission(tenant_id, ''tenant.settings.manage''))',
      v_cfg_table,
      v_cfg_table
    );
  END LOOP;
END;
$$;

COMMIT;
