-- RADMUX U0-2 database security hardening.
-- Additive and non-destructive. Canonical U0-1 table/column contract is preserved.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;
COMMENT ON SCHEMA private IS
  'Internal RADMUX privileged authorization helpers; must not be exposed through the Supabase Data API.';
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- No anonymous role should be able to query the foundation tables.
REVOKE ALL PRIVILEGES ON TABLE
  public.tenants, public.tenant_settings, public.app_users, public.roles,
  public.permissions, public.role_permissions, public.memberships,
  public.audit_logs, public.events
FROM anon;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- Future functions in public are default-deny; explicitly grant only what is needed.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon;

-- Move SECURITY DEFINER RLS lookup helpers to an unexposed schema. ALTER FUNCTION
-- preserves OIDs, so existing policy dependencies keep referencing these exact functions.
ALTER FUNCTION public.expected_firebase_project_id() SET SCHEMA private;
ALTER FUNCTION public.current_app_user_id() SET SCHEMA private;
ALTER FUNCTION public.is_active_tenant_member(UUID) SET SCHEMA private;
ALTER FUNCTION public.has_tenant_role(UUID, TEXT[]) SET SCHEMA private;
ALTER FUNCTION public.has_tenant_permission(UUID, TEXT) SET SCHEMA private;

CREATE OR REPLACE FUNCTION private.expected_firebase_project_id()
RETURNS TEXT
LANGUAGE sql
STABLE
PARALLEL SAFE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT COALESCE(
    (
      SELECT NULLIF(
        btrim(regexp_replace(cfg, '^app\\.expected_firebase_project_id=', '')),
        ''
      )
      FROM pg_catalog.pg_db_role_setting s
      INNER JOIN pg_catalog.pg_database d ON d.oid = s.setdatabase
      CROSS JOIN LATERAL unnest(s.setconfig) AS cfg
      WHERE d.datname = current_database()
        AND s.setrole = 0
        AND cfg LIKE 'app.expected_firebase_project_id=%'
      LIMIT 1
    ),
    'gen-lang-client-0822250250'
  );
$function$;

CREATE OR REPLACE FUNCTION private.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT u.id
  FROM public.app_users u
  WHERE public.is_expected_firebase_project()
    AND u.firebase_uid = public.current_firebase_uid()
    AND u.status = 'active'
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION private.is_active_tenant_member(p_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    INNER JOIN public.tenants t ON t.id = m.tenant_id
    WHERE p_tenant_id IS NOT NULL
      AND public.is_expected_firebase_project()
      AND m.tenant_id = p_tenant_id
      AND m.app_user_id = private.current_app_user_id()
      AND m.status = 'active'
      AND t.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION private.has_tenant_role(p_tenant_id UUID, p_role_names TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    INNER JOIN public.tenants t ON t.id = m.tenant_id
    INNER JOIN public.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE p_tenant_id IS NOT NULL
      AND p_role_names IS NOT NULL
      AND public.is_expected_firebase_project()
      AND m.tenant_id = p_tenant_id
      AND m.app_user_id = private.current_app_user_id()
      AND m.status = 'active'
      AND t.status = 'active'
      AND r.name = ANY(p_role_names)
  );
$function$;

CREATE OR REPLACE FUNCTION private.has_tenant_permission(p_tenant_id UUID, p_permission_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    INNER JOIN public.tenants t ON t.id = m.tenant_id
    INNER JOIN public.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    INNER JOIN public.role_permissions rp ON rp.role_id = r.id
    INNER JOIN public.permissions p ON p.id = rp.permission_id
    WHERE p_tenant_id IS NOT NULL
      AND p_permission_key IS NOT NULL
      AND public.is_expected_firebase_project()
      AND m.tenant_id = p_tenant_id
      AND m.app_user_id = private.current_app_user_id()
      AND m.status = 'active'
      AND t.status = 'active'
      AND p.key = p_permission_key
  );
$function$;

-- Keep project-boundary verification as an invoker function in the exposed schema;
-- it delegates only the database-level configuration read to the private helper.
CREATE OR REPLACE FUNCTION public.is_expected_firebase_project()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_claims JSONB;
  v_project_id TEXT;
  v_sub TEXT;
  v_exp_text TEXT;
  v_exp_epoch DOUBLE PRECISION;
BEGIN
  v_claims := public.current_jwt_claims();
  IF v_claims IS NULL OR jsonb_typeof(v_claims) <> 'object' THEN
    RETURN false;
  END IF;

  IF jsonb_typeof(v_claims -> 'role') IS DISTINCT FROM 'string'
     OR (v_claims ->> 'role') IS DISTINCT FROM 'authenticated'
  THEN
    RETURN false;
  END IF;

  v_project_id := private.expected_firebase_project_id();

  IF jsonb_typeof(v_claims -> 'aud') IS DISTINCT FROM 'string'
     OR (v_claims ->> 'aud') IS DISTINCT FROM v_project_id
  THEN
    RETURN false;
  END IF;

  IF jsonb_typeof(v_claims -> 'iss') IS DISTINCT FROM 'string'
     OR (v_claims ->> 'iss') IS DISTINCT FROM ('https://securetoken.google.com/' || v_project_id)
  THEN
    RETURN false;
  END IF;

  IF NOT (v_claims ? 'sub')
     OR jsonb_typeof(v_claims -> 'sub') IS DISTINCT FROM 'string'
  THEN
    RETURN false;
  END IF;

  v_sub := v_claims ->> 'sub';
  IF v_sub IS NULL OR btrim(v_sub) = '' OR char_length(v_sub) > 128 THEN
    RETURN false;
  END IF;

  IF NOT (v_claims ? 'exp')
     OR jsonb_typeof(v_claims -> 'exp') IS DISTINCT FROM 'number'
  THEN
    RETURN false;
  END IF;

  v_exp_text := v_claims ->> 'exp';
  IF v_exp_text IS NULL OR v_exp_text !~ '^[0-9]+(\\.[0-9]+)?$' THEN
    RETURN false;
  END IF;

  v_exp_epoch := v_exp_text::DOUBLE PRECISION;
  IF v_exp_epoch <= 0 OR to_timestamp(v_exp_epoch) <= now() THEN
    RETURN false;
  END IF;

  RETURN true;
EXCEPTION
  WHEN OTHERS THEN
    RETURN false;
END;
$function$;

-- Rebind trigger-time privilege checks to private helpers; do not grant RPC execution
-- on trigger functions to API roles (PostgreSQL triggers invoke them internally).
CREATE OR REPLACE FUNCTION public.enforce_role_permissions_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_role_id UUID;
  v_tenant_id UUID;
  v_is_system BOOLEAN;
  v_perm_key TEXT;
BEGIN
  v_role_id := COALESCE(NEW.role_id, OLD.role_id);
  SELECT r.tenant_id, r.is_system INTO v_tenant_id, v_is_system
  FROM public.roles r WHERE r.id = v_role_id;

  IF public.is_jwt_authenticated_context() THEN
    IF v_is_system THEN
      RAISE EXCEPTION 'ERR_SYSTEM_ROLE_PERMISSIONS_IMMUTABLE' USING ERRCODE = '42501';
    END IF;
    IF NOT private.has_tenant_permission(v_tenant_id, 'roles.manage') THEN
      RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: caller lacks roles.manage' USING ERRCODE = '42501';
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT p.key INTO v_perm_key FROM public.permissions p WHERE p.id = NEW.permission_id;
      IF v_perm_key IS NULL OR NOT private.has_tenant_permission(v_tenant_id, v_perm_key) THEN
        RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: caller cannot grant permission %', COALESCE(v_perm_key, 'unknown')
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_memberships_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_actor_user_id UUID;
  v_target_tenant_id UUID;
  v_new_role_name TEXT;
  v_old_role_name TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.app_user_id IS DISTINCT FROM OLD.app_user_id
  ) THEN
    RAISE EXCEPTION 'ERR_MEMBERSHIP_IDENTITY_IMMUTABLE' USING ERRCODE = '42501';
  END IF;

  IF public.is_jwt_authenticated_context() THEN
    v_actor_user_id := private.current_app_user_id();
    v_target_tenant_id := COALESCE(NEW.tenant_id, OLD.tenant_id);

    IF v_actor_user_id IS NULL THEN
      RAISE EXCEPTION 'ERR_UNAUTHENTICATED: valid Firebase identity required' USING ERRCODE = '42501';
    END IF;
    IF NOT private.has_tenant_permission(v_target_tenant_id, 'memberships.manage') THEN
      RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: caller lacks memberships.manage' USING ERRCODE = '42501';
    END IF;
    IF (TG_OP IN ('INSERT', 'UPDATE') AND NEW.app_user_id = v_actor_user_id)
       OR (TG_OP IN ('UPDATE', 'DELETE') AND OLD.app_user_id = v_actor_user_id)
    THEN
      RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: self membership mutation is prohibited' USING ERRCODE = '42501';
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT r.name INTO v_new_role_name FROM public.roles r
      WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.role_id;
      IF v_new_role_name = 'tenant_owner'
         AND NOT private.has_tenant_role(v_target_tenant_id, ARRAY['tenant_owner'])
      THEN
        RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: only tenant_owner can assign tenant_owner' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      SELECT r.name INTO v_old_role_name FROM public.roles r
      WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.role_id;
      IF v_old_role_name = 'tenant_owner'
         AND NOT private.has_tenant_role(v_target_tenant_id, ARRAY['tenant_owner'])
      THEN
        RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: only tenant_owner can modify/revoke tenant_owner' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

-- Trigger entrypoints are not callable as public RPCs.
REVOKE ALL ON FUNCTION public.bootstrap_new_tenant_defaults() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_app_users_security() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_roles_security() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_role_permissions_security() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_memberships_security() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_audit_logs_mutation() FROM PUBLIC, anon, authenticated;

-- Only RLS evaluation by authenticated users and privileged server workflows can invoke
-- these functions. The private schema is not exposed through the Data API.
REVOKE ALL ON FUNCTION private.expected_firebase_project_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.current_app_user_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_active_tenant_member(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.has_tenant_role(UUID, TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.has_tenant_permission(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.expected_firebase_project_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.current_app_user_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_active_tenant_member(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_tenant_role(UUID, TEXT[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_tenant_permission(UUID, TEXT) TO authenticated, service_role;

-- Cover audit_logs.actor_id for parent-row deletion / FK enforcement.
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id
  ON public.audit_logs (actor_id)
  WHERE actor_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
