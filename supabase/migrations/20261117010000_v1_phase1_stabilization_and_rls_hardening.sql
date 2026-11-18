-- ============================================================================
-- RADMUX V1 Phase 0 & Phase 1 Stabilization, Schema Reconciliation & RLS Hardening
-- File: 20261117010000_v1_phase1_stabilization_and_rls_hardening.sql
--
-- Additive and non-destructive migration reconciling runtime repository queries,
-- tenant provisioning triggers, constraint parity, explicit RLS policies, and
-- strict RFC-4122 storage path isolation without breaking any existing data:
--   1. Updates `public.bootstrap_new_tenant_defaults()` to automatically seed
--      `public.tenant_subscriptions` on new tenant creation + backfills
--      existing tenants missing a subscription row.
--   2. Reconciles `public.team_invitations.invited_by_name` and idempotent
--      `deleted_at` columns across mutable operational tables.
--   3. Widens `channel_integrations` (`channel_type`, `status`) and
--      `notifications` (`category`, `severity`) CHECK constraints to match the
--      canonical TypeScript domain contracts cleanly.
--   4. Replaces `customer_claim_invitations_operator_policy` (`FOR ALL`) with
--      explicit `FOR SELECT`, `FOR INSERT`, and `FOR UPDATE` policies.
--   5. Hardens `storage.objects` policies for `knowledge-documents` and
--      `portal-attachments` with strict RFC-4122 UUID regex validation,
--      path-traversal rejection (`..`), explicit UPDATE `WITH CHECK`, and
--      explicitly no authenticated DELETE policy.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Ensure `tenant_subscriptions` Bootstrap & Backfill
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bootstrap_new_tenant_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_owner_role_id UUID;
  v_admin_role_id UUID;
  v_sales_manager_role_id UUID;
  v_ops_manager_role_id UUID;
  v_support_role_id UUID;
  v_sales_agent_role_id UUID;
  v_ai_supervisor_role_id UUID;
  v_marketer_role_id UUID;
  v_viewer_role_id UUID;
BEGIN
  INSERT INTO public.tenant_settings (tenant_id, locale, timezone)
  VALUES (NEW.id, 'fa-IR', 'Asia/Tehran')
  ON CONFLICT (tenant_id) DO NOTHING;

  INSERT INTO public.tenant_subscriptions (
    tenant_id,
    plan_code,
    billing_cycle,
    status,
    ai_runs_limit,
    voice_minutes_limit,
    knowledge_docs_limit,
    seats_limit
  )
  VALUES (NEW.id, 'growth', 'monthly', 'active', 5000, 600, 100, 15)
  ON CONFLICT (tenant_id) DO NOTHING;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'tenant_owner', 'مالک مستأجر با دسترسی کامل حاکمیتی و تجاری', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_owner_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'tenant_admin', 'مدیر سیستم مستأجر با دسترسی مدیریت کاربران و تنظیمات', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_admin_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'sales_manager', 'مدیر فروش با مجوز بررسی و تایید بخشنامه‌ها و تیکت‌های فروش', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_sales_manager_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'operations_manager', 'مدیر عملیات پشتیبانی، تیکت‌ها و ارجاع انسانی', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_ops_manager_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'support_agent', 'کارشناس پشتیبانی و پاسخگویی به مکالمات و تیکت‌ها', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_support_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'sales_agent', 'کارشناس فروش و پیگیری سرنخ‌های مشتریان', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_sales_agent_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'ai_supervisor', 'ناظر هوش مصنوعی و پایگاه دانش', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_ai_supervisor_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'marketer', 'کارشناس بازاریابی، کمپین‌ها و تحلیل کانال‌ها', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_marketer_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'viewer', 'مشاهده‌گر فقط-خواندنی', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_viewer_role_id;

  -- tenant_owner
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_owner_role_id, p.id FROM public.permissions p
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- tenant_admin
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_admin_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'tenant.settings.manage',
    'memberships.read', 'memberships.manage',
    'roles.read', 'roles.manage',
    'audit_logs.read', 'audit_logs.write',
    'events.read', 'events.write',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'knowledge.manage'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- sales_manager
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_sales_manager_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'campaigns.approve',
    'audit_logs.write', 'events.read', 'events.write'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- operations_manager
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_ops_manager_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'tenant.settings.manage', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'audit_logs.read', 'audit_logs.write',
    'events.read', 'events.write'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- support_agent
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_support_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'audit_logs.write', 'events.write'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- sales_agent
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_sales_agent_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'audit_logs.write', 'events.write'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- ai_supervisor
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_ai_supervisor_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'tickets.read',
    'knowledge.read', 'knowledge.manage',
    'audit_logs.read', 'audit_logs.write', 'events.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- marketer
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_marketer_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'tickets.read',
    'knowledge.read', 'events.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- viewer
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_viewer_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'tickets.read', 'knowledge.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  RETURN NEW;
END;
$$;

INSERT INTO public.tenant_subscriptions (
  tenant_id,
  plan_code,
  billing_cycle,
  status,
  ai_runs_limit,
  voice_minutes_limit,
  knowledge_docs_limit,
  seats_limit
)
SELECT
  t.id,
  'growth',
  'monthly',
  'active',
  5000,
  600,
  100,
  15
FROM public.tenants t
ON CONFLICT (tenant_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Column & Constraint Reconciliation Across Operational Tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.team_invitations
  ADD COLUMN IF NOT EXISTS invited_by_name TEXT NOT NULL DEFAULT '';

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.knowledge_sources ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.knowledge_documents ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.channel_integrations
  DROP CONSTRAINT IF EXISTS channel_integrations_channel_type_check;
ALTER TABLE public.channel_integrations
  ADD CONSTRAINT channel_integrations_channel_type_check
  CHECK (
    channel_type IN (
      'web_chat',
      'website_widget',
      'customer_portal',
      'voice_live',
      'whatsapp',
      'telegram',
      'phone_inbound',
      'email',
      'voice_sip',
      'instagram'
    )
  );

ALTER TABLE public.channel_integrations
  DROP CONSTRAINT IF EXISTS channel_integrations_status_check;
ALTER TABLE public.channel_integrations
  ADD CONSTRAINT channel_integrations_status_check
  CHECK (status IN ('connected', 'configured', 'disconnected', 'pending', 'error'));

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_category_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_category_check
  CHECK (
    category IN (
      'handoff',
      'human_reply',
      'conversation_reply',
      'ticket_update',
      'knowledge_review',
      'security',
      'system'
    )
  );

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_severity_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_severity_check
  CHECK (severity IN ('info', 'warning', 'urgent', 'success'));

-- ----------------------------------------------------------------------------
-- 3. Replace `FOR ALL` Policy on `customer_claim_invitations` with Explicit Policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS customer_claim_invitations_operator_policy ON public.customer_claim_invitations;
DROP POLICY IF EXISTS customer_claim_invitations_select_policy ON public.customer_claim_invitations;
DROP POLICY IF EXISTS customer_claim_invitations_insert_policy ON public.customer_claim_invitations;
DROP POLICY IF EXISTS customer_claim_invitations_update_policy ON public.customer_claim_invitations;

CREATE POLICY customer_claim_invitations_select_policy ON public.customer_claim_invitations
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.read'));

CREATE POLICY customer_claim_invitations_insert_policy ON public.customer_claim_invitations
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

CREATE POLICY customer_claim_invitations_update_policy ON public.customer_claim_invitations
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

-- ----------------------------------------------------------------------------
-- 4. Harden `storage.objects` RLS with Strict RFC-4122 UUIDs & Traversal Guards
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS radmux_knowledge_docs_delete_policy ON storage.objects;
    DROP POLICY IF EXISTS radmux_portal_attachments_delete_policy ON storage.objects;

    DROP POLICY IF EXISTS radmux_knowledge_docs_select_policy ON storage.objects;
    CREATE POLICY radmux_knowledge_docs_select_policy ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'knowledge-documents'
        AND name !~ '(^|/)\.\.(/|$)'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.read')
      );

    DROP POLICY IF EXISTS radmux_knowledge_docs_insert_policy ON storage.objects;
    CREATE POLICY radmux_knowledge_docs_insert_policy ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'knowledge-documents'
        AND name !~ '(^|/)\.\.(/|$)'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.manage')
      );

    DROP POLICY IF EXISTS radmux_knowledge_docs_update_policy ON storage.objects;
    CREATE POLICY radmux_knowledge_docs_update_policy ON storage.objects
      FOR UPDATE TO authenticated
      USING (
        bucket_id = 'knowledge-documents'
        AND name !~ '(^|/)\.\.(/|$)'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.manage')
      )
      WITH CHECK (
        bucket_id = 'knowledge-documents'
        AND name !~ '(^|/)\.\.(/|$)'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.manage')
      );

    DROP POLICY IF EXISTS radmux_portal_attachments_select_policy ON storage.objects;
    CREATE POLICY radmux_portal_attachments_select_policy ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'portal-attachments'
        AND name !~ '(^|/)\.\.(/|$)'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND (
          private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'tickets.read')
          OR (
            split_part(name, '/', 2) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            AND split_part(name, '/', 2)::uuid = private.current_customer_id_for_tenant(split_part(name, '/', 1)::uuid)
          )
        )
      );

    DROP POLICY IF EXISTS radmux_portal_attachments_insert_policy ON storage.objects;
    CREATE POLICY radmux_portal_attachments_insert_policy ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'portal-attachments'
        AND name !~ '(^|/)\.\.(/|$)'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND (
          private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'tickets.write')
          OR (
            split_part(name, '/', 2) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            AND split_part(name, '/', 2)::uuid = private.current_customer_id_for_tenant(split_part(name, '/', 1)::uuid)
          )
        )
      );
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
