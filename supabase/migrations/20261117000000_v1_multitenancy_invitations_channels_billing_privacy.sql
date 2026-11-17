-- ============================================================================
-- RADMUX V1 Multi-Tenancy, Invitations, Channels, Webhooks, Privacy, Billing & Storage RLS
-- File: 20261117000000_v1_multitenancy_invitations_channels_billing_privacy.sql
--
-- Additive and non-destructive migration extending V1 operational capabilities:
--   1. Reconciles all 9 canonical system roles in `bootstrap_new_tenant_defaults()`
--      and backfills existing tenants.
--   2. Adds `primary_domain` and `domain_verified_at` to `public.tenants`.
--   3. Expands `voice_sessions.connection_mode` to allow `'live_webrtc'`, updates
--      `voice_sessions` INSERT/UPDATE policies for customer ownership, and expands
--      `ticket_events.event_type` to allow `'customer_reply'`.
--   4. Hardens `customer_portal_accounts` default consents (`false` explicit opt-in)
--      and adds granular consent audit metadata columns.
--   5. Adds 7 new tenant-isolated tables with strict RLS & least-privilege grants:
--      - `team_invitations` (mutable)
--      - `data_privacy_requests` (mutable)
--      - `channel_integrations` (mutable)
--      - `webhook_endpoints` (mutable)
--      - `webhook_delivery_logs` (append-only)
--      - `notification_deliveries` (append-only)
--      - `tenant_subscriptions` (mutable)
--   6. Adds tenant-scoped `storage.objects` RLS policies for `knowledge-documents`
--      and private `portal-attachments`.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Multi-Tenant Domain Support & 9-Role Bootstrap Reconciliation
-- ----------------------------------------------------------------------------
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS primary_domain TEXT,
  ADD COLUMN IF NOT EXISTS domain_verified_at TIMESTAMPTZ;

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

-- Backfill the 3 extended system roles for existing tenants
DO $$
DECLARE
  v_tenant RECORD;
  v_role_id UUID;
BEGIN
  FOR v_tenant IN SELECT id FROM public.tenants LOOP
    INSERT INTO public.roles (tenant_id, name, description, is_system)
    VALUES (v_tenant.id, 'operations_manager', 'مدیر عملیات پشتیبانی، تیکت‌ها و ارجاع انسانی', true)
    ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
    RETURNING id INTO v_role_id;
    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_role_id, p.id FROM public.permissions p
    WHERE p.key IN (
      'tenant.read', 'tenant.settings.manage', 'memberships.read', 'roles.read',
      'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write',
      'knowledge.read', 'audit_logs.read', 'audit_logs.write', 'events.read', 'events.write'
    )
    ON CONFLICT (role_id, permission_id) DO NOTHING;

    INSERT INTO public.roles (tenant_id, name, description, is_system)
    VALUES (v_tenant.id, 'sales_agent', 'کارشناس فروش و پیگیری سرنخ‌های مشتریان', true)
    ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
    RETURNING id INTO v_role_id;
    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_role_id, p.id FROM public.permissions p
    WHERE p.key IN (
      'tenant.read', 'memberships.read', 'roles.read',
      'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write',
      'knowledge.read', 'audit_logs.write', 'events.write'
    )
    ON CONFLICT (role_id, permission_id) DO NOTHING;

    INSERT INTO public.roles (tenant_id, name, description, is_system)
    VALUES (v_tenant.id, 'marketer', 'کارشناس بازاریابی، کمپین‌ها و تحلیل کانال‌ها', true)
    ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
    RETURNING id INTO v_role_id;
    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_role_id, p.id FROM public.permissions p
    WHERE p.key IN (
      'tenant.read', 'memberships.read', 'roles.read',
      'conversations.read', 'tickets.read', 'knowledge.read', 'events.read'
    )
    ON CONFLICT (role_id, permission_id) DO NOTHING;
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Reconcile `voice_sessions` & `ticket_events` Constraints + Voice Ownership RLS
-- ----------------------------------------------------------------------------
ALTER TABLE public.voice_sessions
  DROP CONSTRAINT IF EXISTS voice_sessions_connection_mode_check;

ALTER TABLE public.voice_sessions
  ADD CONSTRAINT voice_sessions_connection_mode_check
  CHECK (
    connection_mode IN (
      'live_webrtc',
      'live_ephemeral_session',
      'live_server_relay',
      'partial_text_relay',
      'unconfigured'
    )
  );

DROP POLICY IF EXISTS voice_sessions_insert_policy ON public.voice_sessions;
CREATE POLICY voice_sessions_insert_policy ON public.voice_sessions
  FOR INSERT TO authenticated
  WITH CHECK (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR (
      customer_id IS NOT NULL
      AND customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

DROP POLICY IF EXISTS voice_sessions_update_policy ON public.voice_sessions;
CREATE POLICY voice_sessions_update_policy ON public.voice_sessions
  FOR UPDATE TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR (
      customer_id IS NOT NULL
      AND customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  )
  WITH CHECK (
    private.has_tenant_permission(tenant_id, 'conversations.write')
    OR (
      customer_id IS NOT NULL
      AND customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

ALTER TABLE public.ticket_events
  DROP CONSTRAINT IF EXISTS ticket_events_event_type_check;

ALTER TABLE public.ticket_events
  ADD CONSTRAINT ticket_events_event_type_check
  CHECK (
    event_type IN (
      'created',
      'status_changed',
      'priority_changed',
      'assigned',
      'internal_comment',
      'public_reply',
      'customer_reply',
      'resolved'
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Explicit Opt-In Privacy Consent Defaults on `public.customer_portal_accounts`
-- ----------------------------------------------------------------------------
ALTER TABLE public.customer_portal_accounts
  ALTER COLUMN recording_consent SET DEFAULT false,
  ALTER COLUMN privacy_consent SET DEFAULT false;

ALTER TABLE public.customer_portal_accounts
  ADD COLUMN IF NOT EXISTS consent_preferences_json JSONB NOT NULL DEFAULT '{"aiConversationStorage":false,"voiceTranscriptStorage":false,"marketingFollowup":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS consent_version TEXT NOT NULL DEFAULT 'v1.0',
  ADD COLUMN IF NOT EXISTS consent_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS consent_source TEXT NOT NULL DEFAULT 'portal_profile',
  ADD COLUMN IF NOT EXISTS consent_revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

-- ----------------------------------------------------------------------------
-- 4. New Operational Tables (7 Tables)
-- ----------------------------------------------------------------------------

-- 4.1 `team_invitations` (mutable)
CREATE TABLE IF NOT EXISTS public.team_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (btrim(email) <> ''),
  full_name TEXT NOT NULL DEFAULT '',
  role_name TEXT NOT NULL,
  department_fa TEXT NOT NULL DEFAULT 'عملیات و پشتیبانی',
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  accepted_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_team_invitations_tenant_status
  ON public.team_invitations (tenant_id, status, created_at DESC);

-- 4.2 `data_privacy_requests` (mutable)
CREATE TABLE IF NOT EXISTS public.data_privacy_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  portal_account_id UUID REFERENCES public.customer_portal_accounts(id) ON DELETE SET NULL,
  firebase_uid TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('export', 'deletion')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_review', 'completed', 'rejected')),
  reason TEXT NOT NULL DEFAULT '',
  reviewer_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  reviewer_note TEXT NOT NULL DEFAULT '',
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_data_privacy_requests_tenant_status
  ON public.data_privacy_requests (tenant_id, status, requested_at DESC);

-- 4.3 `channel_integrations` (mutable)
CREATE TABLE IF NOT EXISTS public.channel_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  channel_type TEXT NOT NULL
    CHECK (channel_type IN ('website_widget', 'whatsapp', 'telegram', 'email', 'voice_sip', 'instagram')),
  display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
  status TEXT NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('connected', 'disconnected', 'pending', 'error')),
  endpoint_url TEXT,
  identifier TEXT,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(config_json) = 'object' AND NOT public.jsonb_contains_sensitive_keys(config_json)),
  last_verified_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_channel_integrations_tenant_type UNIQUE (tenant_id, channel_type)
);

CREATE INDEX IF NOT EXISTS idx_channel_integrations_tenant
  ON public.channel_integrations (tenant_id, channel_type);

-- 4.4 `webhook_endpoints` (mutable)
CREATE TABLE IF NOT EXISTS public.webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  target_url TEXT NOT NULL CHECK (target_url ~ '^https?://'),
  signing_secret_hash TEXT NOT NULL,
  secret_preview TEXT NOT NULL DEFAULT 'whsec_***',
  events TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_delivery_status TEXT,
  last_delivery_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webhook_endpoints_tenant_active
  ON public.webhook_endpoints (tenant_id, is_active, created_at DESC);

-- 4.5 `webhook_delivery_logs` (append-only)
CREATE TABLE IF NOT EXISTS public.webhook_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  webhook_endpoint_id UUID NOT NULL REFERENCES public.webhook_endpoints(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(payload_summary_json) = 'object' AND NOT public.jsonb_contains_sensitive_keys(payload_summary_json)),
  http_status INTEGER,
  success BOOLEAN NOT NULL DEFAULT false,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webhook_delivery_logs_tenant_endpoint
  ON public.webhook_delivery_logs (tenant_id, webhook_endpoint_id, delivered_at DESC);

-- 4.6 `notification_deliveries` (append-only)
CREATE TABLE IF NOT EXISTS public.notification_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  notification_id UUID REFERENCES public.notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'sms', 'webhook')),
  recipient_address TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  provider_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_tenant_created
  ON public.notification_deliveries (tenant_id, created_at DESC);

-- 4.7 `tenant_subscriptions` (mutable)
CREATE TABLE IF NOT EXISTS public.tenant_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'growth'
    CHECK (plan_code IN ('starter', 'growth', 'enterprise')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'annual')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
  ai_runs_limit INTEGER NOT NULL DEFAULT 5000 CHECK (ai_runs_limit > 0),
  voice_minutes_limit INTEGER NOT NULL DEFAULT 600 CHECK (voice_minutes_limit > 0),
  knowledge_docs_limit INTEGER NOT NULL DEFAULT 100 CHECK (knowledge_docs_limit > 0),
  seats_limit INTEGER NOT NULL DEFAULT 15 CHECK (seats_limit > 0),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Least-Privilege Ownership, RLS & Grants for All 7 New Tables
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_mutable_tables TEXT[] := ARRAY[
    'team_invitations',
    'data_privacy_requests',
    'channel_integrations',
    'webhook_endpoints',
    'tenant_subscriptions'
  ];
  v_append_only_tables TEXT[] := ARRAY[
    'webhook_delivery_logs',
    'notification_deliveries'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_mutable_tables LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO postgres', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO authenticated', v_table);
    EXECUTE format('REVOKE DELETE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;

  FOREACH v_table IN ARRAY v_append_only_tables LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO postgres', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_table);
    EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO authenticated', v_table);
    EXECUTE format('REVOKE UPDATE, DELETE ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END;
$$;

-- RLS Policies for `team_invitations`
DROP POLICY IF EXISTS team_invitations_select_policy ON public.team_invitations;
CREATE POLICY team_invitations_select_policy ON public.team_invitations
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'memberships.read'));

DROP POLICY IF EXISTS team_invitations_insert_policy ON public.team_invitations;
CREATE POLICY team_invitations_insert_policy ON public.team_invitations
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'memberships.manage'));

DROP POLICY IF EXISTS team_invitations_update_policy ON public.team_invitations;
CREATE POLICY team_invitations_update_policy ON public.team_invitations
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'memberships.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'memberships.manage'));

-- RLS Policies for `data_privacy_requests`
DROP POLICY IF EXISTS data_privacy_requests_select_policy ON public.data_privacy_requests;
CREATE POLICY data_privacy_requests_select_policy ON public.data_privacy_requests
  FOR SELECT TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'tenant.settings.manage')
    OR (
      customer_id IS NOT NULL
      AND customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

DROP POLICY IF EXISTS data_privacy_requests_insert_policy ON public.data_privacy_requests;
CREATE POLICY data_privacy_requests_insert_policy ON public.data_privacy_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    private.has_tenant_permission(tenant_id, 'tenant.settings.manage')
    OR (
      customer_id IS NOT NULL
      AND customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

DROP POLICY IF EXISTS data_privacy_requests_update_policy ON public.data_privacy_requests;
CREATE POLICY data_privacy_requests_update_policy ON public.data_privacy_requests
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

-- RLS Policies for `channel_integrations`
DROP POLICY IF EXISTS channel_integrations_select_policy ON public.channel_integrations;
CREATE POLICY channel_integrations_select_policy ON public.channel_integrations
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.read'));

DROP POLICY IF EXISTS channel_integrations_insert_policy ON public.channel_integrations;
CREATE POLICY channel_integrations_insert_policy ON public.channel_integrations
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

DROP POLICY IF EXISTS channel_integrations_update_policy ON public.channel_integrations;
CREATE POLICY channel_integrations_update_policy ON public.channel_integrations
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

-- RLS Policies for `webhook_endpoints`
DROP POLICY IF EXISTS webhook_endpoints_select_policy ON public.webhook_endpoints;
CREATE POLICY webhook_endpoints_select_policy ON public.webhook_endpoints
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

DROP POLICY IF EXISTS webhook_endpoints_insert_policy ON public.webhook_endpoints;
CREATE POLICY webhook_endpoints_insert_policy ON public.webhook_endpoints
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

DROP POLICY IF EXISTS webhook_endpoints_update_policy ON public.webhook_endpoints;
CREATE POLICY webhook_endpoints_update_policy ON public.webhook_endpoints
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

-- RLS Policies for `webhook_delivery_logs` (append-only)
DROP POLICY IF EXISTS webhook_delivery_logs_select_policy ON public.webhook_delivery_logs;
CREATE POLICY webhook_delivery_logs_select_policy ON public.webhook_delivery_logs
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

DROP POLICY IF EXISTS webhook_delivery_logs_insert_policy ON public.webhook_delivery_logs;
CREATE POLICY webhook_delivery_logs_insert_policy ON public.webhook_delivery_logs
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

-- RLS Policies for `notification_deliveries` (append-only)
DROP POLICY IF EXISTS notification_deliveries_select_policy ON public.notification_deliveries;
CREATE POLICY notification_deliveries_select_policy ON public.notification_deliveries
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.read'));

DROP POLICY IF EXISTS notification_deliveries_insert_policy ON public.notification_deliveries;
CREATE POLICY notification_deliveries_insert_policy ON public.notification_deliveries
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

-- RLS Policies for `tenant_subscriptions`
DROP POLICY IF EXISTS tenant_subscriptions_select_policy ON public.tenant_subscriptions;
CREATE POLICY tenant_subscriptions_select_policy ON public.tenant_subscriptions
  FOR SELECT TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.read'));

DROP POLICY IF EXISTS tenant_subscriptions_insert_policy ON public.tenant_subscriptions;
CREATE POLICY tenant_subscriptions_insert_policy ON public.tenant_subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

DROP POLICY IF EXISTS tenant_subscriptions_update_policy ON public.tenant_subscriptions;
CREATE POLICY tenant_subscriptions_update_policy ON public.tenant_subscriptions
  FOR UPDATE TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

-- ----------------------------------------------------------------------------
-- 6. Storage Bucket (`portal-attachments`) & Tenant-Scoped `storage.objects` RLS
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
      'portal-attachments',
      'portal-attachments',
      false,
      5242880,
      ARRAY[
        'application/pdf',
        'image/png',
        'image/jpeg',
        'image/webp',
        'text/plain'
      ]
    )
    ON CONFLICT (id) DO UPDATE
      SET public = EXCLUDED.public,
          file_size_limit = EXCLUDED.file_size_limit,
          allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS radmux_knowledge_docs_select_policy ON storage.objects;
    CREATE POLICY radmux_knowledge_docs_select_policy ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'knowledge-documents'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.read')
      );

    DROP POLICY IF EXISTS radmux_knowledge_docs_insert_policy ON storage.objects;
    CREATE POLICY radmux_knowledge_docs_insert_policy ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'knowledge-documents'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.manage')
      );

    DROP POLICY IF EXISTS radmux_knowledge_docs_update_policy ON storage.objects;
    CREATE POLICY radmux_knowledge_docs_update_policy ON storage.objects
      FOR UPDATE TO authenticated
      USING (
        bucket_id = 'knowledge-documents'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
        AND private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'knowledge.manage')
      );

    DROP POLICY IF EXISTS radmux_portal_attachments_select_policy ON storage.objects;
    CREATE POLICY radmux_portal_attachments_select_policy ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'portal-attachments'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
        AND (
          private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'tickets.read')
          OR (
            split_part(name, '/', 2) ~ '^[0-9a-fA-F-]{36}$'
            AND split_part(name, '/', 2)::uuid = private.current_customer_id_for_tenant(split_part(name, '/', 1)::uuid)
          )
        )
      );

    DROP POLICY IF EXISTS radmux_portal_attachments_insert_policy ON storage.objects;
    CREATE POLICY radmux_portal_attachments_insert_policy ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'portal-attachments'
        AND split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
        AND (
          private.has_tenant_permission(split_part(name, '/', 1)::uuid, 'tickets.write')
          OR (
            split_part(name, '/', 2) ~ '^[0-9a-fA-F-]{36}$'
            AND split_part(name, '/', 2)::uuid = private.current_customer_id_for_tenant(split_part(name, '/', 1)::uuid)
          )
        )
      );
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
