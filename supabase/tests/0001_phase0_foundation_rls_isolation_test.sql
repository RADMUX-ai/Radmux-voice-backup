-- =============================================================================
-- RADMUX AI Support & Sales OS × ARASB DIESEL
-- Reproducible PostgreSQL RLS & Security Isolation Test Script (U0-1)
-- File: supabase/tests/0001_phase0_foundation_rls_isolation_test.sql
-- Purpose:
--   Verifies positive and negative tenant isolation, Firebase JWT boundary
--   checks, opaque TEXT firebase_uid handling, anti-privilege-escalation
--   guards, and audit/event secret redaction on a live PostgreSQL instance.
-- Execution (when PostgreSQL / local Supabase is available):
--   psql -v ON_ERROR_STOP=1 -f supabase/migrations/0001_phase0_foundation_rbac_events.sql
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/0001_phase0_foundation_rls_isolation_test.sql
-- =============================================================================

BEGIN;

-- Ensure standard Supabase roles exist in standalone PostgreSQL test environments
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

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Seed Test Fixtures (as superuser / migration runner before switching role)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111111';
  v_tenant_b UUID := '22222222-2222-4222-8222-222222222222';
  v_user_owner_a UUID := 'aaaa0001-0000-4000-8000-000000000001';
  v_user_admin_a UUID := 'aaaa0002-0000-4000-8000-000000000002';
  v_user_viewer_a UUID := 'aaaa0003-0000-4000-8000-000000000003';
  v_user_owner_b UUID := 'bbbb0001-0000-4000-8000-000000000001';
  v_role_owner_a UUID;
  v_role_admin_a UUID;
  v_role_viewer_a UUID;
  v_role_owner_b UUID;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES
    (v_tenant_a, 'Tenant A (Arasb Test)', 'tenant-a-test', 'active'),
    (v_tenant_b, 'Tenant B (Isolated Test)', 'tenant-b-test', 'active');

  -- Non-UUID opaque Firebase UIDs (Mandatory Requirement 1 & 2)
  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES
    (v_user_owner_a, 'fb_uid_opaque_owner_A_99xPqL', 'owner.a@arasb.test', 'Owner A', 'active'),
    (v_user_admin_a, 'fb_uid_opaque_admin_A_77mKzR', 'admin.a@arasb.test', 'Admin A', 'active'),
    (v_user_viewer_a, 'fb_uid_opaque_viewer_A_55nJwT', 'viewer.a@arasb.test', 'Viewer A', 'active'),
    (v_user_owner_b, 'fb_uid_opaque_owner_B_11vBcN', 'owner.b@other.test', 'Owner B', 'active');

  SELECT id INTO v_role_owner_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_owner';
  SELECT id INTO v_role_admin_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_admin';
  SELECT id INTO v_role_viewer_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'viewer';
  SELECT id INTO v_role_owner_b FROM public.roles WHERE tenant_id = v_tenant_b AND name = 'tenant_owner';

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES
    (v_tenant_a, v_user_owner_a, v_role_owner_a, 'active'),
    (v_tenant_a, v_user_admin_a, v_role_admin_a, 'active'),
    (v_tenant_a, v_user_viewer_a, v_role_viewer_a, 'active'),
    (v_tenant_b, v_user_owner_b, v_role_owner_b, 'active');

  -- Test Composite FK Violation: assigning Tenant B role to Tenant A membership must fail
  BEGIN
    INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
    VALUES (v_tenant_a, v_user_owner_b, v_role_owner_b, 'active');
    RAISE EXCEPTION 'TEST_FAILURE: cross-tenant role_id assignment should have failed FK check';
  EXCEPTION
    WHEN foreign_key_violation THEN
      NULL; -- Expected!
  END;

  -- Test Secret Redaction Constraint on audit_logs (Mandatory Requirement 6)
  BEGIN
    INSERT INTO public.audit_logs (tenant_id, actor_type, actor_id, action, resource_type, metadata_redacted)
    VALUES (
      v_tenant_a,
      'user',
      v_user_owner_a,
      'auth.test',
      'session',
      '{"nested": {"service_role_key": "sb_secret_12345"}}'::jsonb
    );
    RAISE EXCEPTION 'TEST_FAILURE: audit_logs should reject sensitive key service_role_key';
  EXCEPTION
    WHEN check_violation THEN
      NULL; -- Expected!
  END;

  -- Test Secret Redaction Constraint on events (raw JWT in string value)
  BEGIN
    INSERT INTO public.events (
      tenant_id, event_type, aggregate_type, aggregate_id, sequence_no,
      actor_type, actor_id, correlation_id, idempotency_key, payload_json
    )
    VALUES (
      v_tenant_a, 'test.created', 'test', gen_random_uuid(), 1,
      'user', v_user_owner_a, gen_random_uuid(), 'idem-secret-1',
      '{"token_leak": "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"}'::jsonb
    );
    RAISE EXCEPTION 'TEST_FAILURE: events should reject raw JWT string values';
  EXCEPTION
    WHEN check_violation THEN
      NULL; -- Expected!
  END;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Verify RLS & Trusted Firebase Boundary as `authenticated` Role
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;

-- 2.1 Negative Test: Invalid Issuer (`iss`) must return 0 tenants
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://evil.example.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL'
  )::text,
  true
);

DO $$
DECLARE
  v_count INT;
BEGIN
  SELECT count(*) INTO v_count FROM public.tenants;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: wrong issuer should see 0 tenants, saw %', v_count;
  END IF;
END;
$$;

-- 2.2 Negative Test: Invalid Audience (`aud`) must return 0 tenants
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'wrong-firebase-project-id',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL'
  )::text,
  true
);

DO $$
DECLARE
  v_count INT;
BEGIN
  SELECT count(*) INTO v_count FROM public.tenants;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: wrong audience should see 0 tenants, saw %', v_count;
  END IF;
END;
$$;

-- 2.3 Positive & Negative Cross-Tenant Isolation Test for Admin A
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_admin_A_77mKzR'
  )::text,
  true
);

DO $$
DECLARE
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111111';
  v_tenant_b UUID := '22222222-2222-4222-8222-222222222222';
  v_user_admin_a UUID := 'aaaa0002-0000-4000-8000-000000000002';
  v_user_viewer_a UUID := 'aaaa0003-0000-4000-8000-000000000003';
  v_role_owner_a UUID;
  v_visible_tenants INT;
  v_visible_b INT;
BEGIN
  -- Admin A must see Tenant A (1 row) and NOT Tenant B (0 rows)
  SELECT count(*) INTO v_visible_tenants FROM public.tenants;
  IF v_visible_tenants <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: Admin A expected 1 visible tenant, got %', v_visible_tenants;
  END IF;

  SELECT count(*) INTO v_visible_b FROM public.tenants WHERE id = v_tenant_b;
  IF v_visible_b <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: Admin A must not see Tenant B';
  END IF;

  -- Escalation Test 1: Admin A tries to promote themselves to `tenant_owner`
  SELECT id INTO v_role_owner_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_owner';
  BEGIN
    UPDATE public.memberships
    SET role_id = v_role_owner_a
    WHERE tenant_id = v_tenant_a AND app_user_id = v_user_admin_a;

    IF FOUND THEN
      RAISE EXCEPTION 'TEST_FAILURE: Admin A should not be able to self-promote to tenant_owner';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Blocked by trigger/RLS!
  END;

  -- Escalation Test 2: Admin A tries to grant `tenant_owner` to Viewer A
  BEGIN
    UPDATE public.memberships
    SET role_id = v_role_owner_a
    WHERE tenant_id = v_tenant_a AND app_user_id = v_user_viewer_a;

    IF FOUND THEN
      RAISE EXCEPTION 'TEST_FAILURE: non-owner Admin A should not be able to grant tenant_owner to another user';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Blocked by trigger/RLS!
  END;
END;
$$;

ROLLBACK;
