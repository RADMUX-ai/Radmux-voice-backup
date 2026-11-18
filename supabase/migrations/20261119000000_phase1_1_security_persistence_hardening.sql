-- ============================================================================
-- RADMUX AI Phase 1.1 — Security, Domain Resolution, Webhook Secret & Usage Hardening
-- Additive only. Existing webhook hashes cannot be reversed; old endpoints are
-- marked for secret rotation and dispatch code fails closed until recreated.
-- ============================================================================
BEGIN;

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
    'tenant.read', 'tenant.settings.manage', 'memberships.read', 'memberships.manage', 'roles.read', 'audit_logs.read', 'events.read', 'events.write', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read', 'knowledge.manage'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- sales_manager
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_sales_manager_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'events.read', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read', 'knowledge.manage'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- operations_manager
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_ops_manager_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'audit_logs.read', 'events.read', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read', 'knowledge.manage'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- support_agent
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_support_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- sales_agent
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_sales_agent_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- ai_supervisor
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_ai_supervisor_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'audit_logs.read', 'events.read', 'conversations.read', 'conversations.write', 'tickets.read', 'tickets.write', 'knowledge.read', 'knowledge.manage'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- marketer
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_marketer_role_id, p.id FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'knowledge.read', 'events.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- viewer
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_viewer_role_id, p.id FROM public.permissions p
  WHERE p.key IN ('tenant.read', 'conversations.read', 'tickets.read', 'knowledge.read')
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  RETURN NEW;
END;
$$;

ALTER TABLE public.webhook_endpoints
  ADD COLUMN IF NOT EXISTS signing_secret_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS secret_key_version SMALLINT,
  ADD COLUMN IF NOT EXISTS secret_rotation_required BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.webhook_endpoints
  DROP CONSTRAINT IF EXISTS webhook_secret_ciphertext_version_check;
ALTER TABLE public.webhook_endpoints
  ADD CONSTRAINT webhook_secret_ciphertext_version_check
  CHECK (
    signing_secret_ciphertext IS NULL
    OR (secret_key_version IS NOT NULL AND secret_key_version > 0)
  ) NOT VALID;
ALTER TABLE public.webhook_endpoints
  VALIDATE CONSTRAINT webhook_secret_ciphertext_version_check;

DO $$
BEGIN
  IF EXISTS (
    SELECT lower(btrim(primary_domain))
    FROM public.tenants
    WHERE domain_verified_at IS NOT NULL
      AND nullif(btrim(primary_domain), '') IS NOT NULL
    GROUP BY lower(btrim(primary_domain))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate verified tenant domains exist; resolve duplicates before applying Phase 1.1 domain uniqueness.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS tenants_verified_primary_domain_unique_idx
  ON public.tenants (lower(btrim(primary_domain)))
  WHERE domain_verified_at IS NOT NULL
    AND nullif(btrim(primary_domain), '') IS NOT NULL;

-- Reconcile the SQL permissions with ROLE_PERMISSION_MATRIX in TypeScript.
DO $$
DECLARE
  v_role_name TEXT;
  v_allowed_keys TEXT[];
BEGIN
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM public.roles r
  CROSS JOIN public.permissions p
  WHERE r.name = 'tenant_owner'
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  FOR v_role_name, v_allowed_keys IN
    SELECT * FROM (VALUES
      ('tenant_admin', ARRAY['tenant.read','tenant.settings.manage','memberships.read','memberships.manage','roles.read','audit_logs.read','events.read','events.write','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('sales_manager', ARRAY['tenant.read','memberships.read','events.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('operations_manager', ARRAY['tenant.read','memberships.read','audit_logs.read','events.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('support_agent', ARRAY['tenant.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read']::text[]),
      ('sales_agent', ARRAY['tenant.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read']::text[]),
      ('ai_supervisor', ARRAY['tenant.read','audit_logs.read','events.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('marketer', ARRAY['tenant.read','knowledge.read','events.read']::text[]),
      ('viewer', ARRAY['tenant.read','conversations.read','tickets.read','knowledge.read']::text[])
    ) AS role_contract(role_name, allowed_keys)
  LOOP
    DELETE FROM public.role_permissions rp
    USING public.roles r, public.permissions p
    WHERE rp.role_id = r.id
      AND rp.permission_id = p.id
      AND r.name = v_role_name
      AND NOT (p.key = ANY(v_allowed_keys));

    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM public.roles r
    CROSS JOIN public.permissions p
    WHERE r.name = v_role_name
      AND p.key = ANY(v_allowed_keys)
    ON CONFLICT (role_id, permission_id) DO NOTHING;
  END LOOP;
END;
$$;


-- Tenant + settings + subscription + owner membership + audit are one PostgreSQL transaction.
CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner(
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB
)
RETURNS TABLE (tenant_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role TEXT;
  v_tenant public.tenants%ROWTYPE;
  v_owner_role_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for tenant provisioning' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_app_user_id IS NULL OR btrim(COALESCE(p_name,'')) = ''
     OR btrim(COALESCE(p_slug,'')) = '' OR p_plan_code NOT IN ('starter','growth','enterprise')
     OR p_ai_runs_limit <= 0 OR p_voice_minutes_limit <= 0 OR p_knowledge_docs_limit <= 0 OR p_seats_limit <= 0
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid tenant provisioning input' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_users u WHERE u.id = p_app_user_id AND u.status = 'active') THEN
    RAISE EXCEPTION 'active owner app_user is required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.tenants (id, name, slug, status, primary_domain)
  VALUES (p_tenant_id, btrim(p_name), lower(btrim(p_slug)), 'active', lower(nullif(btrim(p_primary_domain),'')))
  RETURNING * INTO v_tenant;

  UPDATE public.tenant_settings
     SET settings_json = COALESCE(p_settings_json, '{}'::jsonb),
         updated_at = now()
   WHERE tenant_id = p_tenant_id;

  INSERT INTO public.tenant_subscriptions (
    tenant_id, plan_code, billing_cycle, status, ai_runs_limit,
    voice_minutes_limit, knowledge_docs_limit, seats_limit, updated_at
  )
  VALUES (p_tenant_id, p_plan_code, 'monthly', 'active', p_ai_runs_limit,
          p_voice_minutes_limit, p_knowledge_docs_limit, p_seats_limit, now())
  ON CONFLICT (tenant_id) DO UPDATE SET
    plan_code = EXCLUDED.plan_code,
    status = 'active',
    ai_runs_limit = EXCLUDED.ai_runs_limit,
    voice_minutes_limit = EXCLUDED.voice_minutes_limit,
    knowledge_docs_limit = EXCLUDED.knowledge_docs_limit,
    seats_limit = EXCLUDED.seats_limit,
    updated_at = now();

  SELECT r.id INTO v_owner_role_id
    FROM public.roles r
   WHERE r.tenant_id = p_tenant_id AND r.name = 'tenant_owner'
   LIMIT 1;
  IF v_owner_role_id IS NULL THEN
    RAISE EXCEPTION 'tenant bootstrap did not create tenant_owner role';
  END IF;

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (p_tenant_id, p_app_user_id, v_owner_role_id, 'active')
  ON CONFLICT (tenant_id, app_user_id) DO UPDATE SET
    role_id = EXCLUDED.role_id, status = 'active', updated_at = now();

  INSERT INTO public.audit_logs (
    tenant_id, actor_type, actor_id, action, resource_type, resource_id, metadata_redacted
  )
  VALUES (
    p_tenant_id, 'user', p_app_user_id, 'tenant.provisioned', 'tenants', p_tenant_id::text,
    jsonb_build_object('slug', v_tenant.slug, 'planCode', p_plan_code)
  );

  RETURN QUERY SELECT jsonb_build_object(
    'id', v_tenant.id,
    'name', v_tenant.name,
    'slug', v_tenant.slug,
    'status', v_tenant.status,
    'primary_domain', v_tenant.primary_domain,
    'created_at', v_tenant.created_at,
    'updated_at', v_tenant.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner(UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner(UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB)
  TO service_role;

-- One exact tenant-scoped usage aggregate prevents PostgREST row-limit undercounting.
CREATE OR REPLACE FUNCTION public.radmux_get_tenant_usage(
  p_tenant_id UUID,
  p_period_start TIMESTAMPTZ,
  p_period_end TIMESTAMPTZ
)
RETURNS TABLE (
  ai_runs_used BIGINT,
  knowledge_docs_used BIGINT,
  seats_used BIGINT,
  voice_minutes_used NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for tenant usage aggregation'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_period_start IS NULL OR p_period_end IS NULL OR p_period_end <= p_period_start THEN
    RAISE EXCEPTION 'invalid tenant usage period' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    (SELECT count(*)::bigint
       FROM public.ai_runs ar
      WHERE ar.tenant_id = p_tenant_id
        AND ar.created_at >= p_period_start
        AND ar.created_at < p_period_end),
    (SELECT count(*)::bigint
       FROM public.knowledge_documents kd
      WHERE kd.tenant_id = p_tenant_id
        AND kd.deleted_at IS NULL),
    (
      (SELECT count(*)::bigint
         FROM public.memberships m
        WHERE m.tenant_id = p_tenant_id
          AND m.status = 'active')
      +
      (SELECT count(*)::bigint
         FROM public.team_invitations ti
        WHERE ti.tenant_id = p_tenant_id
          AND ti.status = 'pending'
          AND ti.expires_at > now())
    ),
    (SELECT COALESCE(sum(vs.duration_seconds), 0)::numeric / 60
       FROM public.voice_sessions vs
      WHERE vs.tenant_id = p_tenant_id
        AND vs.started_at >= p_period_start
        AND vs.started_at < p_period_end
        AND vs.status IN ('active','handoff_queued','completed'));
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_get_tenant_usage(UUID, TIMESTAMPTZ, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_get_tenant_usage(UUID, TIMESTAMPTZ, TIMESTAMPTZ)
  TO service_role;

COMMENT ON COLUMN public.webhook_endpoints.signing_secret_ciphertext IS
  'AES-256-GCM envelope encrypted with server-only RADMUX_WEBHOOK_ENCRYPTION_KEY; never returned to clients.';
COMMENT ON COLUMN public.webhook_endpoints.secret_rotation_required IS
  'Legacy rows remain blocked until the endpoint secret is recreated and encrypted.';

NOTIFY pgrst, 'reload schema';
COMMIT;
