-- =============================================================================
-- RADMUX AI Support & Sales OS × ARASB DIESEL
-- Reproducible PostgreSQL RLS & Security Isolation Integration Test Suite (U0-2 post-hardening v1.0)
-- File: supabase/tests/0002_u0_2_security_and_rls_test.sql
-- Purpose:
--   Comprehensive PostgreSQL integration test suite covering all 12 mandatory
--   security, RLS, RBAC, anti-escalation, service_role provisioning, and JSONB
--   recursive validation scenarios for 20261108222538_phase0_foundation_rbac_events.sql.
-- Execution (when PostgreSQL / local Supabase is available):
--   psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261108222538_phase0_foundation_rbac_events.sql
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/0002_u0_2_security_and_rls_test.sql
-- =============================================================================

BEGIN;

-- 0. Post-hardening ACL assertions (must run before the legacy test's temporary grants).
DO $u0_2$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'public.tenants', 'public.tenant_settings', 'public.app_users',
    'public.roles', 'public.permissions', 'public.role_permissions',
    'public.memberships', 'public.audit_logs', 'public.events'
  ];
BEGIN
  IF to_regprocedure('public.expected_firebase_project_id()') IS NOT NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected Firebase project helper must not remain in public schema';
  END IF;

  IF has_schema_privilege('anon', 'private', 'USAGE')
     OR has_schema_privilege('service_role', 'private', 'USAGE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: public API roles must not have USAGE on private schema';
  END IF;
  IF NOT has_schema_privilege('authenticated', 'private', 'USAGE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: authenticated needs USAGE to evaluate RLS helper functions';
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    IF has_table_privilege('anon', v_table, 'SELECT') THEN
      RAISE EXCEPTION 'TEST_FAILURE: anon must not have SELECT on %', v_table;
    END IF;
    IF NOT has_table_privilege('authenticated', v_table, 'SELECT') THEN
      RAISE EXCEPTION 'TEST_FAILURE: authenticated requires SELECT grant on % for RLS evaluation', v_table;
    END IF;
    IF NOT has_table_privilege('service_role', v_table, 'SELECT') THEN
      RAISE EXCEPTION 'TEST_FAILURE: service_role requires table access on %', v_table;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'private.expected_firebase_project_id()', 'EXECUTE')
     OR has_function_privilege('anon', 'private.current_app_user_id()', 'EXECUTE')
     OR has_function_privilege('anon', 'private.has_tenant_permission(uuid,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'private.expected_firebase_project_id()', 'EXECUTE')
     OR has_function_privilege('service_role', 'private.current_app_user_id()', 'EXECUTE')
     OR has_function_privilege('service_role', 'private.has_tenant_permission(uuid,text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: anon/service_role must not execute private security-definer helpers';
  END IF;

  IF NOT has_function_privilege('authenticated', 'private.expected_firebase_project_id()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'private.current_app_user_id()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'private.has_tenant_permission(uuid,text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: authenticated must retain RLS helper execution';
  END IF;

  IF has_function_privilege('anon', 'public.bootstrap_new_tenant_defaults()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.bootstrap_new_tenant_defaults()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.bootstrap_new_tenant_defaults()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.enforce_memberships_security()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.enforce_memberships_security()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.enforce_memberships_security()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: trigger entrypoints must not be directly executable by API roles';
  END IF;

  IF to_regclass('public.idx_audit_logs_actor_id') IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: audit_logs.actor_id FK covering index is missing';
  END IF;
END;
$u0_2$;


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
-- 1. Test `jsonb_contains_sensitive_keys` Type Safety & Recursive Traversal
--    (Finding A: empty objects, scalars, nested objects, nested arrays, mixed arrays)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- 1.1 Safe scalar, empty, nested object, nested array, and mixed nested array payloads
  --     must evaluate to FALSE without raising `jsonb_each` / `jsonb_array_elements` errors.
  IF public.jsonb_contains_sensitive_keys(NULL) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: NULL JSONB must return false';
  END IF;

  IF public.jsonb_contains_sensitive_keys('{}'::jsonb) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: empty object {} must return false';
  END IF;

  IF public.jsonb_contains_sensitive_keys('[]'::jsonb) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: empty array [] must return false';
  END IF;

  IF public.jsonb_contains_sensitive_keys('"plain_safe_string"'::jsonb) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: scalar string must return false without SQL error';
  END IF;

  IF public.jsonb_contains_sensitive_keys('42'::jsonb) IS DISTINCT FROM false
     OR public.jsonb_contains_sensitive_keys('true'::jsonb) IS DISTINCT FROM false
     OR public.jsonb_contains_sensitive_keys('null'::jsonb) IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: scalar number/boolean/null must return false without SQL error';
  END IF;

  IF public.jsonb_contains_sensitive_keys(
    '{
      "action": "profile.update",
      "tags": ["rtl", 100, true, null, {"nested_array": [1, "two", {"deep_ok": "yes"}]}],
      "counts": {"attempts": 2, "verified": true}
    }'::jsonb
  ) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: safe mixed nested object/array payload must return false';
  END IF;

  -- 1.2 Unsafe payloads hidden inside mixed nested arrays/objects must return TRUE
  IF public.jsonb_contains_sensitive_keys(
    '{"items": [1, "safe", [true, {"deep": {"service_role_key": "redacted"}}]]}'::jsonb
  ) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'TEST_FAILURE: nested sensitive key inside mixed array must return true';
  END IF;

  IF public.jsonb_contains_sensitive_keys(
    '{"items": ["safe", ["Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.sig"]]}'::jsonb
  ) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'TEST_FAILURE: nested Bearer token inside array must return true';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Test Service-Role Provisioning & `app_users` Deletion Semantics
--    (Findings C & D: `service_role` with `request.jwt.claims` populated)
-- -----------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'service_role',
    'iss', 'supabase'
  )::text,
  true
);

DO $$
DECLARE
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111111';
  v_tenant_b UUID := '22222222-2222-4222-8222-222222222222';
  v_user_owner_a UUID := 'aaaa0001-0000-4000-8000-000000000001';
  v_user_admin_a UUID := 'aaaa0002-0000-4000-8000-000000000002';
  v_user_viewer_a UUID := 'aaaa0003-0000-4000-8000-000000000003';
  v_user_restricted_a UUID := 'aaaa0004-0000-4000-8000-000000000004';
  v_user_owner_b UUID := 'bbbb0001-0000-4000-8000-000000000001';
  v_user_outsider UUID := 'cccc0001-0000-4000-8000-000000000001';
  v_user_temp_delete UUID := 'dddd0001-0000-4000-8000-000000000001';
  v_role_owner_a UUID;
  v_role_admin_a UUID;
  v_role_viewer_a UUID;
  v_role_custom_no_read_a UUID := 'eeee0001-0000-4000-8000-000000000001';
  v_role_owner_b UUID;
  v_audit_temp_id UUID;
  v_remaining_temp_users INT;
  v_audit_actor_after_delete UUID;
BEGIN
  -- 2.1 Verify `is_jwt_authenticated_context()` is FALSE for `service_role`
  IF public.is_jwt_authenticated_context() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: service_role must not be classified as an ordinary client JWT context';
  END IF;

  -- 2.2 Provision tenants as `service_role` (triggers `bootstrap_new_tenant_defaults` creating `is_system` roles)
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES
    (v_tenant_a, 'Tenant A (Arasb Test)', 'tenant-a-test', 'active'),
    (v_tenant_b, 'Tenant B (Isolated Test)', 'tenant-b-test', 'active');

  -- 2.3 Provision `app_users` with opaque non-UUID Firebase UIDs
  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES
    (v_user_owner_a, 'fb_uid_opaque_owner_A_99xPqL', 'owner.a@arasb.test', 'Owner A', 'active'),
    (v_user_admin_a, 'fb_uid_opaque_admin_A_77mKzR', 'admin.a@arasb.test', 'Admin A', 'active'),
    (v_user_viewer_a, 'fb_uid_opaque_viewer_A_55nJwT', 'viewer.a@arasb.test', 'Viewer A', 'active'),
    (v_user_restricted_a, 'fb_uid_opaque_restricted_A_33kLmP', 'restricted.a@arasb.test', 'Restricted A', 'active'),
    (v_user_owner_b, 'fb_uid_opaque_owner_B_11vBcN', 'owner.b@other.test', 'Owner B', 'active'),
    (v_user_outsider, 'fb_uid_opaque_outsider_00zXyQ', 'outsider@none.test', 'Outsider', 'active'),
    (v_user_temp_delete, 'fb_uid_opaque_temp_del_88qWeR', 'temp@arasb.test', 'Temp User', 'deactivated');

  SELECT id INTO v_role_owner_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_owner';
  SELECT id INTO v_role_admin_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_admin';
  SELECT id INTO v_role_viewer_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'viewer';
  SELECT id INTO v_role_owner_b FROM public.roles WHERE tenant_id = v_tenant_b AND name = 'tenant_owner';

  -- Create a custom role in Tenant A with zero `tenant.read` or `roles.read` permissions (Finding E test)
  INSERT INTO public.roles (id, tenant_id, name, description, is_system)
  VALUES (v_role_custom_no_read_a, v_tenant_a, 'minimal_custom_role', 'No tenant.read or roles.read', false);

  -- 2.4 Provision `memberships` as `service_role`
  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES
    (v_tenant_a, v_user_owner_a, v_role_owner_a, 'active'),
    (v_tenant_a, v_user_admin_a, v_role_admin_a, 'active'),
    (v_tenant_a, v_user_viewer_a, v_role_viewer_a, 'active'),
    (v_tenant_a, v_user_restricted_a, v_role_custom_no_read_a, 'active'),
    (v_tenant_b, v_user_owner_b, v_role_owner_b, 'active');

  -- 2.5 Test Composite FK Violation: assigning Tenant B role to Tenant A membership must fail
  BEGIN
    INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
    VALUES (v_tenant_a, v_user_outsider, v_role_owner_b, 'active');
    RAISE EXCEPTION 'TEST_FAILURE: cross-tenant role_id assignment should have failed FK check';
  EXCEPTION
    WHEN foreign_key_violation THEN
      NULL;
  END;

  -- 2.6 Test `app_users` server-side DELETE & `audit_logs` FK `ON DELETE SET NULL` reconciliation (Finding D)
  INSERT INTO public.audit_logs (tenant_id, actor_type, actor_id, action, resource_type, metadata_redacted)
  VALUES (
    v_tenant_a, 'user', v_user_temp_delete, 'account.deactivated', 'app_user',
    '{"reason": "gdpr_erasure_test", "steps": ["revoke", "purge"]}'::jsonb
  )
  RETURNING id INTO v_audit_temp_id;

  DELETE FROM public.app_users WHERE id = v_user_temp_delete;

  SELECT count(*) INTO v_remaining_temp_users FROM public.app_users WHERE id = v_user_temp_delete;
  IF v_remaining_temp_users <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: server-side DELETE on app_users was silently suppressed';
  END IF;

  SELECT actor_id INTO v_audit_actor_after_delete FROM public.audit_logs WHERE id = v_audit_temp_id;
  IF v_audit_actor_after_delete IS NOT NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: audit_logs.actor_id should be NULL after parent app_users deletion';
  END IF;

  -- 2.7 Verify direct UPDATE or DELETE on `audit_logs` and `events` is still strictly rejected
  BEGIN
    UPDATE public.audit_logs SET action = 'tampered.action' WHERE id = v_audit_temp_id;
    RAISE EXCEPTION 'TEST_FAILURE: direct UPDATE on audit_logs must be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    DELETE FROM public.audit_logs WHERE id = v_audit_temp_id;
    RAISE EXCEPTION 'TEST_FAILURE: direct DELETE on audit_logs must be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  -- Seed safe audit_logs & events for Tenant A and Tenant B
  INSERT INTO public.audit_logs (tenant_id, actor_type, actor_id, action, resource_type, metadata_redacted)
  VALUES
    (v_tenant_a, 'user', v_user_owner_a, 'tenant.initialized', 'tenant', '{"tags": ["arasb", 1]}'::jsonb),
    (v_tenant_b, 'user', v_user_owner_b, 'tenant.initialized', 'tenant', '{"tags": ["other", 2]}'::jsonb);

  INSERT INTO public.events (
    tenant_id, event_type, aggregate_type, aggregate_id, sequence_no,
    actor_type, actor_id, correlation_id, idempotency_key, payload_json
  )
  VALUES (
    v_tenant_a, 'tenant.created', 'tenant', v_tenant_a, 1,
    'user', v_user_owner_a, gen_random_uuid(), 'idem-init-a',
    '{"source": "bootstrap", "nested": [1, {"ok": true}]}'::jsonb
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Test Firebase Claims Boundary (`exp`, `sub`, `iss`, `aud`, Session Override)
--    (Findings B & F)
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;

-- 3.1 Missing `exp` must be rejected
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL'
  )::text,
  true
);

DO $$
BEGIN
  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: missing exp claim must be rejected';
  END IF;
END;
$$;

-- 3.2 String/non-numeric `exp` must be rejected
SELECT set_config(
  'request.jwt.claims',
  '{"iss":"https://securetoken.google.com/gen-lang-client-0822250250","aud":"gen-lang-client-0822250250","role":"authenticated","sub":"fb_uid_opaque_owner_A_99xPqL","exp":"4102444800"}',
  true
);

DO $$
BEGIN
  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: non-numeric string exp claim must be rejected';
  END IF;
END;
$$;

-- 3.3 Expired numeric `exp` must be rejected
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL',
    'exp', extract(epoch FROM (now() - interval '60 seconds'))::bigint
  )::text,
  true
);

DO $$
BEGIN
  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: expired exp claim must be rejected';
  END IF;
END;
$$;

-- 3.4 Invalid `sub` JSON type (numeric instead of string) must be rejected
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 123456789,
    'exp', extract(epoch FROM (now() + interval '3600 seconds'))::bigint
  )::text,
  true
);

DO $$
BEGIN
  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: numeric sub claim must be rejected';
  END IF;
END;
$$;

-- 3.4b Wrong issuer (`iss`) with valid numeric `exp` must be rejected
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://evil.example.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL',
    'exp', extract(epoch FROM (now() + interval '3600 seconds'))::bigint
  )::text,
  true
);

DO $$
BEGIN
  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: wrong issuer claim must be rejected';
  END IF;
END;
$$;

-- 3.4c Wrong audience (`aud`) with valid numeric `exp` must be rejected
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'wrong-firebase-project-id',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL',
    'exp', extract(epoch FROM (now() + interval '3600 seconds'))::bigint
  )::text,
  true
);

DO $$
BEGIN
  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: wrong audience claim must be rejected';
  END IF;
END;
$$;

-- 3.5 Client-controlled session setting `app.expected_firebase_project_id` must NOT override trusted project ID (Finding F)
SELECT set_config('app.expected_firebase_project_id', 'attacker-controlled-project', true);
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/attacker-controlled-project',
    'aud', 'attacker-controlled-project',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_owner_A_99xPqL',
    'exp', extract(epoch FROM (now() + interval '3600 seconds'))::bigint
  )::text,
  true
);

DO $$
BEGIN
  IF private.expected_firebase_project_id() IS DISTINCT FROM 'gen-lang-client-0822250250' THEN
    RAISE EXCEPTION 'TEST_FAILURE: session-level set_config must not override expected_firebase_project_id()';
  END IF;

  IF public.is_expected_firebase_project() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILURE: attacker project token must be rejected despite session GUC';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Test Least-Privilege `tenant.read` and `roles.read` Consistency (Finding E)
-- -----------------------------------------------------------------------------
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_restricted_A_33kLmP',
    'exp', extract(epoch FROM (now() + interval '3600 seconds'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_tenants_count INT;
  v_roles_count INT;
BEGIN
  -- Restricted A is an active member of Tenant A, but their custom role lacks `tenant.read` and `roles.read`
  SELECT count(*) INTO v_tenants_count FROM public.tenants;
  IF v_tenants_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: member without tenant.read should see 0 tenants, saw %', v_tenants_count;
  END IF;

  SELECT count(*) INTO v_roles_count FROM public.roles;
  IF v_roles_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: member without roles.read should see 0 roles, saw %', v_roles_count;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Test Cross-Tenant Isolation & Anti-Privilege-Escalation as Admin A
-- -----------------------------------------------------------------------------
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'iss', 'https://securetoken.google.com/gen-lang-client-0822250250',
    'aud', 'gen-lang-client-0822250250',
    'role', 'authenticated',
    'sub', 'fb_uid_opaque_admin_A_77mKzR',
    'exp', extract(epoch FROM (now() + interval '3600 seconds'))::bigint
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
  v_role_custom_no_read_a UUID := 'eeee0001-0000-4000-8000-000000000001';
  v_perm_campaigns_approve UUID;
  v_visible_tenants INT;
  v_visible_b INT;
BEGIN
  -- 5.1 Positive & Negative Cross-Tenant Isolation: Admin A sees Tenant A (1) and NOT Tenant B (0)
  SELECT count(*) INTO v_visible_tenants FROM public.tenants WHERE id IN (v_tenant_a, v_tenant_b);
  IF v_visible_tenants <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: Admin A expected 1 visible test tenant, got %', v_visible_tenants;
  END IF;

  SELECT count(*) INTO v_visible_b FROM public.tenants WHERE id = v_tenant_b;
  IF v_visible_b <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: Admin A must not see Tenant B';
  END IF;

  -- 5.2 Escalation 1: Admin A tries to self-promote to `tenant_owner`
  SELECT id INTO v_role_owner_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_owner';
  BEGIN
    UPDATE public.memberships
    SET role_id = v_role_owner_a
    WHERE tenant_id = v_tenant_a AND app_user_id = v_user_admin_a;

    IF FOUND THEN
      RAISE EXCEPTION 'TEST_FAILURE: Admin A must not be able to self-promote to tenant_owner';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  -- 5.3 Escalation 2: Admin A tries to grant `tenant_owner` to Viewer A
  BEGIN
    UPDATE public.memberships
    SET role_id = v_role_owner_a
    WHERE tenant_id = v_tenant_a AND app_user_id = v_user_viewer_a;

    IF FOUND THEN
      RAISE EXCEPTION 'TEST_FAILURE: non-owner Admin A must not be able to grant tenant_owner';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  -- 5.4 Escalation 3: Admin A tries to grant `campaigns.approve` (which Admin A does not hold) to a custom role
  SELECT id INTO v_perm_campaigns_approve FROM public.permissions WHERE key = 'campaigns.approve';
  BEGIN
    INSERT INTO public.role_permissions (role_id, permission_id)
    VALUES (v_role_custom_no_read_a, v_perm_campaigns_approve);
    RAISE EXCEPTION 'TEST_FAILURE: Admin A must not be able to grant unheld permission campaigns.approve';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
