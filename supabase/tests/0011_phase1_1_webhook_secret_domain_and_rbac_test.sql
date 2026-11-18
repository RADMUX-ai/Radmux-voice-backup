-- ============================================================================
-- RADMUX AI Phase 1.1 — Webhook Secret Vault, Verified Domain & RBAC Parity
-- Transaction-bounded PostgreSQL regression test. All fixture writes rollback.
-- ============================================================================

BEGIN;

DO $test$
DECLARE
  v_tenant_id UUID;
  v_endpoint_id UUID := gen_random_uuid();
  v_secret TEXT := 'v1.test.encrypted-secret-material';
  v_loaded_secret TEXT;
  v_rls_enabled BOOLEAN;
  v_rls_forced BOOLEAN;
  v_role_count INTEGER;
  v_permission_mismatch_count INTEGER;
BEGIN
  IF to_regclass('public.webhook_endpoint_secrets') IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: webhook_endpoint_secrets table is missing';
  END IF;

  SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rls_enabled, v_rls_forced
  FROM pg_class c
  WHERE c.oid = 'public.webhook_endpoint_secrets'::regclass;

  IF NOT v_rls_enabled OR NOT v_rls_forced THEN
    RAISE EXCEPTION 'TEST_FAILURE: webhook secret vault must ENABLE and FORCE RLS';
  END IF;

  IF has_table_privilege('anon', 'public.webhook_endpoint_secrets', 'SELECT')
     OR has_table_privilege('authenticated', 'public.webhook_endpoint_secrets', 'SELECT')
     OR has_table_privilege('anon', 'public.webhook_endpoint_secrets', 'INSERT')
     OR has_table_privilege('authenticated', 'public.webhook_endpoint_secrets', 'INSERT') THEN
    RAISE EXCEPTION 'TEST_FAILURE: public API roles must not read or write webhook secret vault';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.webhook_endpoint_secrets', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.webhook_endpoint_secrets', 'INSERT') THEN
    RAISE EXCEPTION 'TEST_FAILURE: service_role must own the server-only webhook secret workflow';
  END IF;

  IF has_function_privilege('anon', 'public.get_webhook_endpoint_secret(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_webhook_endpoint_secret(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.store_webhook_endpoint_secret(uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.store_webhook_endpoint_secret(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: webhook secret RPCs are callable by public API roles';
  END IF;

  IF NOT has_function_privilege('service_role', 'public.get_webhook_endpoint_secret(uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.store_webhook_endpoint_secret(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: service_role cannot execute webhook secret RPCs';
  END IF;

  IF to_regclass('public.uq_tenants_active_verified_primary_domain') IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: unique verified-domain index is missing';
  END IF;

  SELECT t.id INTO v_tenant_id
  FROM public.tenants t
  WHERE t.status = 'active'
  ORDER BY t.created_at
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: no active tenant available for transactional fixture';
  END IF;

  SELECT count(*) INTO v_role_count
  FROM public.roles
  WHERE tenant_id = v_tenant_id
    AND is_system = true
    AND name IN (
      'tenant_owner', 'tenant_admin', 'sales_manager', 'operations_manager',
      'support_agent', 'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
    );
  IF v_role_count <> 9 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected nine system roles, got %', v_role_count;
  END IF;

  -- Compare database grants to the least-privilege TypeScript role matrix.
  WITH expected(role_name, permission_key) AS (
    SELECT 'tenant_owner', p.key
    FROM public.permissions p
    UNION ALL
    SELECT e.role_name, e.permission_key
    FROM (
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
    ) AS e(role_name, permission_key)
  ),
  actual(role_name, permission_key) AS (
    SELECT r.name, p.key
    FROM public.roles r
    JOIN public.role_permissions rp ON rp.role_id = r.id
    JOIN public.permissions p ON p.id = rp.permission_id
    WHERE r.tenant_id = v_tenant_id
      AND r.is_system = true
  ),
  mismatches AS (
    (SELECT * FROM actual EXCEPT SELECT * FROM expected)
    UNION ALL
    (SELECT * FROM expected EXCEPT SELECT * FROM actual)
  )
  SELECT count(*) INTO v_permission_mismatch_count FROM mismatches;

  IF v_permission_mismatch_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: SQL and canonical role permission matrix differ in % rows', v_permission_mismatch_count;
  END IF;

  -- Round-trip the encrypted value through service-role-only RPCs.
  SET LOCAL ROLE service_role;
  INSERT INTO public.webhook_endpoints (
    id, tenant_id, name, target_url, signing_secret_hash, secret_preview, events, is_active
  )
  VALUES (
    v_endpoint_id, v_tenant_id, 'Phase 1.1 test endpoint',
    'https://hooks.example.com/radmux-test', 'sha256-test-hash', 'whsec_••••test',
    ARRAY['radmux.test'], false
  );

  PERFORM public.store_webhook_endpoint_secret(v_endpoint_id, v_tenant_id, v_secret);
  SELECT public.get_webhook_endpoint_secret(v_endpoint_id, v_tenant_id)
    INTO v_loaded_secret;

  IF v_loaded_secret IS DISTINCT FROM v_secret THEN
    RAISE EXCEPTION 'TEST_FAILURE: webhook secret RPC round-trip failed';
  END IF;
END;
$test$;

ROLLBACK;
