-- ============================================================================
-- RADMUX AI Phase 1.1 — Security and Integrity Hardening
-- Scope:
--   1. Keep encrypted webhook signing material outside client-readable records.
--   2. Provide service-role-only RPCs for storing/retrieving encrypted secrets.
--   3. Enforce one active verified primary domain per tenant domain.
--   4. Reconcile database role permissions to the canonical TypeScript matrix.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Private-at-rest Webhook Secret Storage
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.webhook_endpoint_secrets (
  webhook_endpoint_id UUID PRIMARY KEY
    REFERENCES public.webhook_endpoints(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL
    REFERENCES public.tenants(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL
    CHECK (btrim(secret_ciphertext) <> '' AND char_length(secret_ciphertext) <= 4096),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.webhook_endpoint_secrets OWNER TO postgres;
ALTER TABLE public.webhook_endpoint_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_endpoint_secrets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_endpoint_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.webhook_endpoint_secrets TO service_role;

-- A secret may only be stored for an endpoint belonging to the same tenant.
CREATE OR REPLACE FUNCTION public.store_webhook_endpoint_secret(
  p_webhook_endpoint_id UUID,
  p_tenant_id UUID,
  p_secret_ciphertext TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_secret_ciphertext IS NULL
     OR btrim(p_secret_ciphertext) = ''
     OR char_length(p_secret_ciphertext) > 4096 THEN
    RAISE EXCEPTION 'INVALID_WEBHOOK_SECRET_CIPHERTEXT'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.webhook_endpoints e
    WHERE e.id = p_webhook_endpoint_id
      AND e.tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'WEBHOOK_ENDPOINT_TENANT_MISMATCH'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.webhook_endpoint_secrets (
    webhook_endpoint_id, tenant_id, secret_ciphertext, created_at, updated_at
  )
  VALUES (
    p_webhook_endpoint_id, p_tenant_id, p_secret_ciphertext, now(), now()
  )
  ON CONFLICT (webhook_endpoint_id) DO UPDATE
    SET tenant_id = EXCLUDED.tenant_id,
        secret_ciphertext = EXCLUDED.secret_ciphertext,
        updated_at = now();
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_webhook_endpoint_secret(
  p_webhook_endpoint_id UUID,
  p_tenant_id UUID
)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT s.secret_ciphertext
  FROM public.webhook_endpoint_secrets s
  JOIN public.webhook_endpoints e
    ON e.id = s.webhook_endpoint_id
   AND e.tenant_id = s.tenant_id
  WHERE s.webhook_endpoint_id = p_webhook_endpoint_id
    AND s.tenant_id = p_tenant_id;
$function$;

ALTER FUNCTION public.store_webhook_endpoint_secret(UUID, UUID, TEXT) OWNER TO postgres;
ALTER FUNCTION public.get_webhook_endpoint_secret(UUID, UUID) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.store_webhook_endpoint_secret(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_webhook_endpoint_secret(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_webhook_endpoint_secret(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_webhook_endpoint_secret(UUID, UUID) TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Enforce Invitation Role Hierarchy at the Database Boundary
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_team_invitation_role_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_inviter_role_name TEXT;
  v_role_allowed BOOLEAN := false;
BEGIN
  -- Status/acceptance bookkeeping must not re-evaluate the original issuer.
  IF TG_OP = 'UPDATE'
     AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id
     AND NEW.role_name IS NOT DISTINCT FROM OLD.role_name
     AND NEW.invited_by_user_id IS NOT DISTINCT FROM OLD.invited_by_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.role_name NOT IN (
    'tenant_owner', 'tenant_admin', 'sales_manager', 'operations_manager',
    'support_agent', 'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
  ) THEN
    RAISE EXCEPTION 'TEAM_INVITE_ROLE_INVALID' USING ERRCODE = '22023';
  END IF;

  IF NEW.invited_by_user_id IS NULL THEN
    RAISE EXCEPTION 'TEAM_INVITE_ISSUER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT r.name INTO v_inviter_role_name
  FROM public.memberships m
  JOIN public.roles r
    ON r.id = m.role_id
   AND r.tenant_id = m.tenant_id
  JOIN public.app_users u
    ON u.id = m.app_user_id
  WHERE m.tenant_id = NEW.tenant_id
    AND m.app_user_id = NEW.invited_by_user_id
    AND m.status = 'active'
    AND u.status = 'active'
  LIMIT 1;

  v_role_allowed :=
    v_inviter_role_name = 'tenant_owner'
    OR (
      v_inviter_role_name = 'tenant_admin'
      AND NEW.role_name IN (
        'sales_manager', 'operations_manager', 'support_agent',
        'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
      )
    )
    OR (
      v_inviter_role_name = 'sales_manager'
      AND NEW.role_name IN ('sales_agent', 'marketer', 'viewer')
    )
    OR (
      v_inviter_role_name = 'operations_manager'
      AND NEW.role_name IN ('support_agent', 'viewer')
    );

  IF NOT COALESCE(v_role_allowed, false) THEN
    RAISE EXCEPTION 'TEAM_INVITE_ROLE_ASSIGNMENT_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.enforce_team_invitation_role_assignment() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_team_invitation_role_assignment()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_team_invitation_role_assignment ON public.team_invitations;
CREATE TRIGGER trg_team_invitation_role_assignment
  BEFORE INSERT OR UPDATE OF tenant_id, role_name, invited_by_user_id
  ON public.team_invitations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_team_invitation_role_assignment();

-- ----------------------------------------------------------------------------
-- 2. Unique Verified Primary Domains
-- ----------------------------------------------------------------------------
DO $function$
BEGIN
  IF EXISTS (
    SELECT lower(primary_domain)
    FROM public.tenants
    WHERE status = 'active'
      AND primary_domain IS NOT NULL
      AND domain_verified_at IS NOT NULL
    GROUP BY lower(primary_domain)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'PHASE_1_1_DOMAIN_DUPLICATES: resolve duplicate verified tenant domains before applying this migration';
  END IF;
END;
$function$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tenants_active_verified_primary_domain
  ON public.tenants (lower(primary_domain))
  WHERE status = 'active'
    AND primary_domain IS NOT NULL
    AND domain_verified_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Canonical Role Permissions — exact parity with ROLE_PERMISSION_MATRIX
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.reconcile_tenant_system_role_permissions(
  p_tenant_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  DELETE FROM public.role_permissions rp
  USING public.roles r
  WHERE rp.role_id = r.id
    AND r.tenant_id = p_tenant_id
    AND r.is_system = true;

  -- tenant_owner receives the full canonical permission catalog.
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM public.roles r
  CROSS JOIN public.permissions p
  WHERE r.tenant_id = p_tenant_id
    AND r.name = 'tenant_owner'
    AND r.is_system = true
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- All other system roles are synchronized to the least-privilege
  -- TypeScript ROLE_PERMISSION_MATRIX. No broader legacy grants survive.
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM public.roles r
  JOIN (
    VALUES
      ('tenant_admin', 'tenant.read'),
      ('tenant_admin', 'tenant.settings.manage'),
      ('tenant_admin', 'memberships.read'),
      ('tenant_admin', 'memberships.manage'),
      ('tenant_admin', 'roles.read'),
      ('tenant_admin', 'audit_logs.read'),
      ('tenant_admin', 'events.read'),
      ('tenant_admin', 'events.write'),
      ('tenant_admin', 'conversations.read'),
      ('tenant_admin', 'conversations.write'),
      ('tenant_admin', 'tickets.read'),
      ('tenant_admin', 'tickets.write'),
      ('tenant_admin', 'knowledge.read'),
      ('tenant_admin', 'knowledge.manage'),

      ('sales_manager', 'tenant.read'),
      ('sales_manager', 'memberships.read'),
      ('sales_manager', 'events.read'),
      ('sales_manager', 'conversations.read'),
      ('sales_manager', 'conversations.write'),
      ('sales_manager', 'tickets.read'),
      ('sales_manager', 'tickets.write'),
      ('sales_manager', 'knowledge.read'),
      ('sales_manager', 'knowledge.manage'),

      ('operations_manager', 'tenant.read'),
      ('operations_manager', 'memberships.read'),
      ('operations_manager', 'audit_logs.read'),
      ('operations_manager', 'events.read'),
      ('operations_manager', 'conversations.read'),
      ('operations_manager', 'conversations.write'),
      ('operations_manager', 'tickets.read'),
      ('operations_manager', 'tickets.write'),
      ('operations_manager', 'knowledge.read'),
      ('operations_manager', 'knowledge.manage'),

      ('support_agent', 'tenant.read'),
      ('support_agent', 'conversations.read'),
      ('support_agent', 'conversations.write'),
      ('support_agent', 'tickets.read'),
      ('support_agent', 'tickets.write'),
      ('support_agent', 'knowledge.read'),

      ('sales_agent', 'tenant.read'),
      ('sales_agent', 'conversations.read'),
      ('sales_agent', 'conversations.write'),
      ('sales_agent', 'tickets.read'),
      ('sales_agent', 'tickets.write'),
      ('sales_agent', 'knowledge.read'),

      ('ai_supervisor', 'tenant.read'),
      ('ai_supervisor', 'audit_logs.read'),
      ('ai_supervisor', 'events.read'),
      ('ai_supervisor', 'conversations.read'),
      ('ai_supervisor', 'conversations.write'),
      ('ai_supervisor', 'tickets.read'),
      ('ai_supervisor', 'tickets.write'),
      ('ai_supervisor', 'knowledge.read'),
      ('ai_supervisor', 'knowledge.manage'),

      ('marketer', 'tenant.read'),
      ('marketer', 'knowledge.read'),
      ('marketer', 'events.read'),

      ('viewer', 'tenant.read'),
      ('viewer', 'conversations.read'),
      ('viewer', 'tickets.read'),
      ('viewer', 'knowledge.read')
  ) AS expected(role_name, permission_key)
    ON expected.role_name = r.name
  JOIN public.permissions p
    ON p.key = expected.permission_key
  WHERE r.tenant_id = p_tenant_id
    AND r.is_system = true
    AND r.name <> 'tenant_owner'
  ON CONFLICT (role_id, permission_id) DO NOTHING;
END;
$function$;

ALTER FUNCTION private.reconcile_tenant_system_role_permissions(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.reconcile_tenant_system_role_permissions(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reconcile_tenant_system_role_permissions(UUID)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_tenant_roles_after_bootstrap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
BEGIN
  PERFORM private.reconcile_tenant_system_role_permissions(NEW.id);
  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.reconcile_tenant_roles_after_bootstrap() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reconcile_tenant_roles_after_bootstrap()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_tenant_roles_after_bootstrap() TO service_role;

DROP TRIGGER IF EXISTS trg_tenants_role_permissions_reconcile ON public.tenants;
CREATE TRIGGER trg_tenants_role_permissions_reconcile
  AFTER INSERT ON public.tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.reconcile_tenant_roles_after_bootstrap();

-- Reconcile existing tenants as well as all future tenants.
SELECT private.reconcile_tenant_system_role_permissions(t.id)
FROM public.tenants t;


-- ----------------------------------------------------------------------------
-- 4. Transactional Tenant Provisioning (Owner-only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.provision_tenant_with_owner(
  p_source_tenant_id UUID,
  p_actor_app_user_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_support_phone TEXT,
  p_support_email TEXT,
  p_working_hours_fa TEXT,
  p_plan_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant_id UUID;
  v_owner_role_id UUID;
  v_plan_code TEXT := COALESCE(NULLIF(p_plan_code, ''), 'growth');
  v_messages_limit INTEGER;
  v_voice_limit INTEGER;
  v_docs_limit INTEGER;
  v_seats_limit INTEGER;
  v_now TIMESTAMPTZ := now();
  v_domain TEXT := COALESCE(
    NULLIF(lower(btrim(p_primary_domain)), ''),
    NULLIF(lower(btrim(p_slug)), '') || '.radmux.ir'
  );
BEGIN
  IF p_actor_app_user_id IS NULL OR p_source_tenant_id IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_IDENTITY_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.memberships m
    JOIN public.roles r
      ON r.id = m.role_id
     AND r.tenant_id = m.tenant_id
    JOIN public.app_users u
      ON u.id = m.app_user_id
    WHERE m.tenant_id = p_source_tenant_id
      AND m.app_user_id = p_actor_app_user_id
      AND m.status = 'active'
      AND r.name = 'tenant_owner'
      AND u.status = 'active'
  ) THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_OWNER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_name IS NULL OR btrim(p_name) = '' OR char_length(p_name) > 200 THEN
    RAISE EXCEPTION 'INVALID_TENANT_NAME' USING ERRCODE = '22023';
  END IF;
  IF p_slug IS NULL
     OR btrim(p_slug) = ''
     OR char_length(p_slug) > 100
     OR p_slug ~ '[^a-z0-9-]'
     OR p_slug LIKE '-%'
     OR p_slug LIKE '%-'
     OR position('--' in p_slug) > 0 THEN
    RAISE EXCEPTION 'INVALID_TENANT_SLUG' USING ERRCODE = '22023';
  END IF;

  CASE v_plan_code
    WHEN 'starter' THEN
      v_messages_limit := 5000; v_voice_limit := 120; v_docs_limit := 50; v_seats_limit := 5;
    WHEN 'growth' THEN
      v_messages_limit := 25000; v_voice_limit := 600; v_docs_limit := 250; v_seats_limit := 20;
    WHEN 'enterprise' THEN
      v_messages_limit := 250000; v_voice_limit := 5000; v_docs_limit := 2000; v_seats_limit := 200;
    ELSE
      RAISE EXCEPTION 'INVALID_TENANT_PLAN' USING ERRCODE = '22023';
  END CASE;

  INSERT INTO public.tenants (name, slug, status, primary_domain)
  VALUES (btrim(p_name), p_slug, 'active', v_domain)
  RETURNING id INTO v_tenant_id;

  -- The tenant bootstrap and role-reconciliation triggers seed settings, plans and nine roles.
  UPDATE public.tenant_settings
  SET settings_json = jsonb_strip_nulls(jsonb_build_object(
        'displayNameFa', btrim(p_name),
        'legalNameFa', btrim(p_name),
        'supportPhone', NULLIF(btrim(p_support_phone), ''),
        'supportEmail', NULLIF(lower(btrim(p_support_email)), ''),
        'workingHoursFa', NULLIF(btrim(p_working_hours_fa), ''),
        'primaryDomain', v_domain
      )),
      updated_at = v_now
  WHERE tenant_id = v_tenant_id;

  UPDATE public.tenant_subscriptions
  SET plan_code = v_plan_code,
      billing_cycle = 'monthly',
      status = 'active',
      ai_runs_limit = v_messages_limit,
      voice_minutes_limit = v_voice_limit,
      knowledge_docs_limit = v_docs_limit,
      seats_limit = v_seats_limit,
      current_period_start = v_now,
      current_period_end = v_now + interval '30 days',
      updated_at = v_now
  WHERE tenant_id = v_tenant_id;

  SELECT id INTO v_owner_role_id
  FROM public.roles
  WHERE tenant_id = v_tenant_id
    AND name = 'tenant_owner'
    AND is_system = true;

  IF v_owner_role_id IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_ROLE_BOOTSTRAP_FAILED' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (v_tenant_id, p_actor_app_user_id, v_owner_role_id, 'active');

  INSERT INTO public.audit_logs (
    tenant_id, actor_type, actor_id, action, resource_type, resource_id, metadata_redacted
  )
  VALUES (
    v_tenant_id,
    'user',
    p_actor_app_user_id,
    'tenant.provisioned',
    'tenants',
    v_tenant_id::text,
    jsonb_build_object('slug', p_slug, 'planCode', v_plan_code, 'sourceTenantId', p_source_tenant_id)
  );

  RETURN jsonb_build_object(
    'id', v_tenant_id,
    'name', btrim(p_name),
    'slug', p_slug,
    'status', 'active',
    'planId', v_plan_code,
    'primaryDomain', COALESCE(v_domain, p_slug || '.radmux.ir'),
    'domainVerifiedAt', NULL,
    'displayNameFa', btrim(p_name),
    'supportPhone', COALESCE(NULLIF(btrim(p_support_phone), ''), ''),
    'supportEmail', COALESCE(NULLIF(lower(btrim(p_support_email)), ''), ''),
    'workingHoursFa', COALESCE(NULLIF(btrim(p_working_hours_fa), ''), ''),
    'createdAt', v_now,
    'updatedAt', v_now
  );
END;
$function$;

ALTER FUNCTION public.provision_tenant_with_owner(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.provision_tenant_with_owner(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_tenant_with_owner(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 5. Transactional Team Invitation Redemption
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_team_invitation_atomic(
  p_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_full_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_inv public.team_invitations%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_role public.roles%ROWTYPE;
  v_membership public.memberships%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_uid TEXT := btrim(COALESCE(p_firebase_uid, ''));
  v_name TEXT;
  v_tenant_slug TEXT;
  v_permissions JSONB;
  v_inviter_role_name TEXT;
  v_invite_role_allowed BOOLEAN := false;
BEGIN
  IF p_token_hash IS NULL OR btrim(p_token_hash) = ''
     OR v_uid = '' OR v_email = '' OR position('@' in v_email) < 2 THEN
    RAISE EXCEPTION 'INVALID_TEAM_INVITE_IDENTITY' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv
  FROM public.team_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND OR v_inv.status <> 'pending' OR v_inv.expires_at <= v_now THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_TEAM_INVITE' USING ERRCODE = '42501';
  END IF;

  IF lower(v_inv.email) <> v_email THEN
    RAISE EXCEPTION 'TEAM_INVITE_EMAIL_MISMATCH' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_role
  FROM public.roles
  WHERE tenant_id = v_inv.tenant_id
    AND name = v_inv.role_name
    AND is_system = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEAM_INVITE_ROLE_NOT_FOUND' USING ERRCODE = '23514';
  END IF;

  SELECT r.name INTO v_inviter_role_name
  FROM public.memberships m
  JOIN public.roles r
    ON r.id = m.role_id
   AND r.tenant_id = m.tenant_id
  JOIN public.app_users u
    ON u.id = m.app_user_id
  WHERE m.tenant_id = v_inv.tenant_id
    AND m.app_user_id = v_inv.invited_by_user_id
    AND m.status = 'active'
    AND u.status = 'active'
  LIMIT 1;

  v_invite_role_allowed :=
    v_inviter_role_name = 'tenant_owner'
    OR (
      v_inviter_role_name = 'tenant_admin'
      AND v_inv.role_name IN (
        'sales_manager', 'operations_manager', 'support_agent',
        'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
      )
    )
    OR (
      v_inviter_role_name = 'sales_manager'
      AND v_inv.role_name IN ('sales_agent', 'marketer', 'viewer')
    )
    OR (
      v_inviter_role_name = 'operations_manager'
      AND v_inv.role_name IN ('support_agent', 'viewer')
    );

  IF NOT COALESCE(v_invite_role_allowed, false) THEN
    RAISE EXCEPTION 'TEAM_INVITE_ROLE_ASSIGNMENT_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  v_name := COALESCE(NULLIF(btrim(p_full_name), ''), NULLIF(btrim(v_inv.full_name), ''), 'همکار جدید');

  SELECT * INTO v_user
  FROM public.app_users
  WHERE firebase_uid = v_uid
  FOR UPDATE;

  IF FOUND THEN
    IF v_user.email IS NULL OR lower(v_user.email) <> v_email THEN
      RAISE EXCEPTION 'FIREBASE_IDENTITY_EMAIL_MISMATCH' USING ERRCODE = '42501';
    END IF;
    IF v_user.status = 'invited' THEN
      UPDATE public.app_users
      SET status = 'active',
          display_name = v_name,
          last_seen_at = v_now,
          updated_at = v_now
      WHERE id = v_user.id
      RETURNING * INTO v_user;
    ELSIF v_user.status <> 'active' THEN
      RAISE EXCEPTION 'TEAM_INVITEE_ACCOUNT_SUSPENDED' USING ERRCODE = '42501';
    END IF;
  ELSE
    -- Never rebind an existing Firebase identity to a different UID solely by email.
    IF EXISTS (
      SELECT 1 FROM public.app_users
      WHERE email IS NOT NULL AND lower(email) = v_email
    ) THEN
      RAISE EXCEPTION 'TEAM_INVITE_EMAIL_ALREADY_LINKED' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.app_users (
      firebase_uid, email, display_name, status, last_seen_at
    )
    VALUES (v_uid, v_email, v_name, 'active', v_now)
    RETURNING * INTO v_user;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.memberships
    WHERE tenant_id = v_inv.tenant_id
      AND app_user_id = v_user.id
  ) THEN
    RAISE EXCEPTION 'TEAM_INVITEE_ALREADY_HAS_MEMBERSHIP' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (v_inv.tenant_id, v_user.id, v_role.id, 'active')
  RETURNING * INTO v_membership;

  UPDATE public.team_invitations
  SET status = 'accepted',
      accepted_by_user_id = v_user.id,
      accepted_at = v_now,
      updated_at = v_now
  WHERE id = v_inv.id
  RETURNING * INTO v_inv;

  SELECT slug INTO v_tenant_slug
  FROM public.tenants
  WHERE id = v_inv.tenant_id;

  SELECT COALESCE(jsonb_agg(p.key ORDER BY p.key), '[]'::jsonb)
  INTO v_permissions
  FROM public.role_permissions rp
  JOIN public.permissions p ON p.id = rp.permission_id
  WHERE rp.role_id = v_role.id;

  INSERT INTO public.audit_logs (
    tenant_id, actor_type, actor_id, action, resource_type, resource_id, metadata_redacted
  )
  VALUES (
    v_inv.tenant_id,
    'user',
    v_user.id,
    'team.invitation.accepted',
    'team_invitations',
    v_inv.id::text,
    jsonb_build_object('roleName', v_role.name, 'email', v_inv.email)
  );

  RETURN jsonb_build_object(
    'invitation', jsonb_build_object(
      'id', v_inv.id,
      'tenantId', v_inv.tenant_id,
      'email', v_inv.email,
      'fullName', v_inv.full_name,
      'roleName', v_inv.role_name,
      'departmentFa', v_inv.department_fa,
      'status', v_inv.status,
      'invitedByName', v_inv.invited_by_name,
      'acceptedByUserId', v_user.id,
      'acceptedAt', v_inv.accepted_at,
      'expiresAt', v_inv.expires_at,
      'createdAt', v_inv.created_at
    ),
    'member', jsonb_build_object(
      'id', v_membership.id,
      'tenantId', v_inv.tenant_id,
      'fullName', v_user.display_name,
      'email', COALESCE(v_user.email, ''),
      'roleName', v_role.name,
      'roleTitleFa', COALESCE(v_role.description, v_role.name),
      'departmentFa', COALESCE(v_inv.department_fa, 'پشتیبانی و فروش'),
      'status', v_membership.status,
      'permissions', v_permissions,
      'activeConversations', 0,
      'lastActiveAt', v_now
    ),
    'tenantSlug', v_tenant_slug
  );
END;
$function$;

ALTER FUNCTION public.accept_team_invitation_atomic(TEXT, TEXT, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.accept_team_invitation_atomic(TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_team_invitation_atomic(TEXT, TEXT, TEXT, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
