-- ============================================================================
-- RADMUX V1 Customer Portal Accounts, Notifications, Prompt Versioning & Storage
-- File: 20261115020000_v1_customer_portal_notifications_and_readiness.sql
--
-- Additive and non-destructive migration extending the V1 operational schema:
--   1. `public.customer_portal_accounts`: Links authenticated customer identities
--      to tenant-scoped `public.customers` records with strict tenant & ownership
--      isolation, consent flags, and notification preferences.
--   2. `public.notifications`: Persistent notifications for both business operators
--      and customer portal users (handoffs, replies, ticket transitions, security).
--   3. `public.assistant_prompt_versions`: Append-only version history for tenant
--      AI assistant configurations enabling audit and rollback.
--   4. Provisions the private `knowledge-documents` bucket when `storage.buckets`
--      is present.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Customer Portal Accounts (`public.customer_portal_accounts`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customer_portal_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  app_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  firebase_uid TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'deletion_requested')),
  locale TEXT NOT NULL DEFAULT 'fa-IR',
  timezone TEXT NOT NULL DEFAULT 'Asia/Tehran',
  notification_preferences JSONB NOT NULL DEFAULT '{"emailReplies":true,"inAppReplies":true,"ticketStatusUpdates":true}'::jsonb,
  recording_consent BOOLEAN NOT NULL DEFAULT true,
  privacy_consent BOOLEAN NOT NULL DEFAULT true,
  deletion_requested_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_customer_portal_tenant_firebase UNIQUE (tenant_id, firebase_uid),
  CONSTRAINT uq_customer_portal_tenant_customer UNIQUE (tenant_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_portal_accounts_tenant_uid
  ON public.customer_portal_accounts (tenant_id, firebase_uid, status);

CREATE INDEX IF NOT EXISTS idx_customer_portal_accounts_customer
  ON public.customer_portal_accounts (tenant_id, customer_id);

-- Helper function to resolve current authenticated customer_id for a given tenant
CREATE OR REPLACE FUNCTION private.current_customer_id_for_tenant(p_tenant_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
  SELECT cpa.customer_id
  FROM public.customer_portal_accounts cpa
  WHERE cpa.tenant_id = p_tenant_id
    AND cpa.firebase_uid = private.current_firebase_uid()
    AND cpa.status = 'active'
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION private.current_customer_id_for_tenant(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_customer_id_for_tenant(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Operational & Customer Notifications (`public.notifications`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  recipient_scope TEXT NOT NULL DEFAULT 'operator'
    CHECK (recipient_scope IN ('operator', 'customer')),
  recipient_app_user_id UUID REFERENCES public.app_users(id) ON DELETE CASCADE,
  recipient_customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'system'
    CHECK (category IN ('handoff', 'human_reply', 'ticket_update', 'knowledge_review', 'security', 'system')),
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warning', 'urgent')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_scope_created
  ON public.notifications (tenant_id, recipient_scope, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_customer
  ON public.notifications (tenant_id, recipient_customer_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. AI Assistant Prompt & Policy Version Snapshots (`public.assistant_prompt_versions`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assistant_prompt_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  version_label TEXT NOT NULL,
  assistant_name TEXT NOT NULL,
  persona_instructions TEXT NOT NULL,
  tone TEXT NOT NULL DEFAULT 'formal_technical',
  confidence_threshold NUMERIC(4,2) NOT NULL DEFAULT 0.78,
  strict_grounding_only BOOLEAN NOT NULL DEFAULT true,
  price_disclosure_guardrail BOOLEAN NOT NULL DEFAULT true,
  prompt_injection_shield BOOLEAN NOT NULL DEFAULT true,
  auto_create_ticket_on_handoff BOOLEAN NOT NULL DEFAULT true,
  fallback_message TEXT NOT NULL,
  escalation_triggers TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  change_note TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT 'سیستم',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_assistant_prompt_versions_tenant_num UNIQUE (tenant_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_assistant_prompt_versions_tenant_num
  ON public.assistant_prompt_versions (tenant_id, version_number DESC);

-- ----------------------------------------------------------------------------
-- 4. Row-Level Security & Least-Privilege Grants on New Tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.customer_portal_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_portal_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;

ALTER TABLE public.assistant_prompt_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_prompt_versions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.customer_portal_accounts FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.assistant_prompt_versions FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE ON TABLE public.customer_portal_accounts TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.notifications TO authenticated;
GRANT SELECT, INSERT ON TABLE public.assistant_prompt_versions TO authenticated;

REVOKE DELETE ON TABLE public.customer_portal_accounts FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
REVOKE UPDATE, DELETE ON TABLE public.assistant_prompt_versions FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.customer_portal_accounts TO service_role;
GRANT ALL ON TABLE public.notifications TO service_role;
GRANT ALL ON TABLE public.assistant_prompt_versions TO service_role;

-- Policies for `customer_portal_accounts`
DROP POLICY IF EXISTS customer_portal_accounts_select_policy ON public.customer_portal_accounts;
CREATE POLICY customer_portal_accounts_select_policy ON public.customer_portal_accounts
  FOR SELECT TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'conversations.read')
    OR firebase_uid = private.current_firebase_uid()
  );

DROP POLICY IF EXISTS customer_portal_accounts_insert_policy ON public.customer_portal_accounts;
CREATE POLICY customer_portal_accounts_insert_policy ON public.customer_portal_accounts
  FOR INSERT TO authenticated
  WITH CHECK (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR firebase_uid = private.current_firebase_uid()
  );

DROP POLICY IF EXISTS customer_portal_accounts_update_policy ON public.customer_portal_accounts;
CREATE POLICY customer_portal_accounts_update_policy ON public.customer_portal_accounts
  FOR UPDATE TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR firebase_uid = private.current_firebase_uid()
  )
  WITH CHECK (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR firebase_uid = private.current_firebase_uid()
  );

-- Policies for `notifications`
DROP POLICY IF EXISTS notifications_select_policy ON public.notifications;
CREATE POLICY notifications_select_policy ON public.notifications
  FOR SELECT TO authenticated
  USING (
    (recipient_scope = 'operator' AND private.has_tenant_permission(tenant_id, 'tenant.read'))
    OR (
      recipient_scope = 'customer'
      AND recipient_customer_id IS NOT NULL
      AND recipient_customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

DROP POLICY IF EXISTS notifications_insert_policy ON public.notifications;
CREATE POLICY notifications_insert_policy ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR (
      recipient_scope = 'operator'
      AND private.current_customer_id_for_tenant(tenant_id) IS NOT NULL
    )
  );

DROP POLICY IF EXISTS notifications_update_policy ON public.notifications;
CREATE POLICY notifications_update_policy ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    (recipient_scope = 'operator' AND private.has_tenant_permission(tenant_id, 'tenant.read'))
    OR (
      recipient_scope = 'customer'
      AND recipient_customer_id IS NOT NULL
      AND recipient_customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  )
  WITH CHECK (
    (recipient_scope = 'operator' AND private.has_tenant_permission(tenant_id, 'tenant.read'))
    OR (
      recipient_scope = 'customer'
      AND recipient_customer_id IS NOT NULL
      AND recipient_customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

-- Policies for `assistant_prompt_versions`
DROP POLICY IF EXISTS assistant_prompt_versions_select_policy ON public.assistant_prompt_versions;
CREATE POLICY assistant_prompt_versions_select_policy ON public.assistant_prompt_versions
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'knowledge.read'));

DROP POLICY IF EXISTS assistant_prompt_versions_insert_policy ON public.assistant_prompt_versions;
CREATE POLICY assistant_prompt_versions_insert_policy ON public.assistant_prompt_versions
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'knowledge.manage'));

-- ----------------------------------------------------------------------------
-- 5. Provision Private Supabase Storage Bucket (`knowledge-documents`) When Present
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'knowledge-documents',
      'knowledge-documents',
      false,
      5242880,
      ARRAY[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/markdown',
        'text/plain',
        'text/csv',
        'application/json'
      ]
    )
    ON CONFLICT (id) DO UPDATE
      SET public = EXCLUDED.public,
          file_size_limit = EXCLUDED.file_size_limit,
          allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
