-- ============================================================================
-- RADMUX Phase 1.1 — Membership Role Hierarchy / Direct PostgREST Regression
--
-- Verifies that RLS + the database trigger prevent a tenant_admin from
-- inserting or changing a membership to tenant_admin, while preserving
-- permitted assignments and tenant_owner authority.
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END;
$$;

SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  json_build_object('role', 'service_role', 'iss', 'supabase')::text,
  true
);

DO $$
DECLARE
  v_tenant UUID := '11111111-1111-4111-8111-111111111020';
  v_owner UUID := 'aaaa1020-0000-4000-8000-000000000001';
  v_admin UUID := 'aaaa1020-0000-4000-8000-000000000002';
  v_target UUID := 'aaaa1020-0000-4000-8000-000000000003';
  v_owner_target UUID := 'aaaa1020-0000-4000-8000-000000000004';
  v_owner_role UUID;
  v_admin_role UUID;
  v_support_role UUID;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Membership Role Guard', 'membership-role-guard', 'active');

  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES
    (v_owner, 'fb_role_guard_owner', 'owner@role-guard.test', 'Role Guard Owner', 'active'),
    (v_admin, 'fb_role_guard_admin', 'admin@role-guard.test', 'Role Guard Admin', 'active'),
    (v_target, 'fb_role_guard_target', 'target@role-guard.test', 'Role Guard Target', 'active'),
    (v_owner_target, 'fb_role_guard_owner_target', 'owner-target@role-guard.test', 'Owner Role Target', 'active');

  SELECT id INTO v_owner_role FROM public.roles WHERE tenant_id = v_tenant AND name = 'tenant_owner';
  SELECT id INTO v_admin_role FROM public.roles WHERE tenant_id = v_tenant AND name = 'tenant_admin';
  SELECT id INTO v_support_role FROM public.roles WHERE tenant_id = v_tenant AND name = 'support_agent';

  IF v_owner_role IS NULL OR v_admin_role IS NULL OR v_support_role IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: tenant bootstrap did not seed canonical system roles';
  END IF;

  -- Trusted bootstrap inserts run with service_role; application RPCs have
  -- their own transactional issuer/role validation.
  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES
    (v_tenant, v_owner, v_owner_role, 'active'),
    (v_tenant, v_admin, v_admin_role, 'active');
END;
$$;

-- A tenant_admin cannot create another tenant_admin membership through
-- direct PostgREST even though the broad memberships.manage permission allows
-- ordinary member administration.
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_role_guard_admin',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_tenant UUID := '11111111-1111-4111-8111-111111111020';
  v_target UUID := 'aaaa1020-0000-4000-8000-000000000003';
  v_admin_role UUID;
  v_support_role UUID;
BEGIN
  SELECT id INTO v_admin_role FROM public.roles WHERE tenant_id = v_tenant AND name = 'tenant_admin';
  SELECT id INTO v_support_role FROM public.roles WHERE tenant_id = v_tenant AND name = 'support_agent';

  BEGIN
    INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
    VALUES (v_tenant, v_target, v_admin_role, 'active');
    RAISE EXCEPTION 'TEST_FAILURE: tenant_admin assigned tenant_admin through direct membership INSERT';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- The same caller may still assign an explicitly permitted lower role.
  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (v_tenant, v_target, v_support_role, 'active');

  -- RLS's existing tenant_owner-only restriction does not cover tenant_admin;
  -- the new trigger must reject the direct UPDATE escalation.
  BEGIN
    UPDATE public.memberships
    SET role_id = v_admin_role
    WHERE tenant_id = v_tenant
      AND app_user_id = v_target;
    RAISE EXCEPTION 'TEST_FAILURE: tenant_admin escalated a member to tenant_admin through direct membership UPDATE';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF NOT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE tenant_id = v_tenant
      AND app_user_id = v_target
      AND role_id = v_support_role
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: permitted support_agent membership was not retained';
  END IF;
END;
$$;

-- The tenant_owner remains able to appoint a tenant_admin.
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_role_guard_owner',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_tenant UUID := '11111111-1111-4111-8111-111111111020';
  v_owner_target UUID := 'aaaa1020-0000-4000-8000-000000000004';
  v_admin_role UUID;
  v_count INT;
BEGIN
  SELECT id INTO v_admin_role FROM public.roles WHERE tenant_id = v_tenant AND name = 'tenant_admin';

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (v_tenant, v_owner_target, v_admin_role, 'active');

  SELECT count(*) INTO v_count
  FROM public.memberships
  WHERE tenant_id = v_tenant
    AND app_user_id = v_owner_target
    AND role_id = v_admin_role
    AND status = 'active';

  IF v_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: tenant_owner could not assign tenant_admin role';
  END IF;
END;
$$;

SET LOCAL ROLE service_role;
ROLLBACK;
