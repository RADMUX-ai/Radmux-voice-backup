-- ============================================================================
-- RADMUX AI Phase 1.1 — Webhook Secret Vault, Verified Domain & RBAC Parity
-- Transaction-bounded PostgreSQL regression test. All fixture writes rollback.
-- ============================================================================

BEGIN;
SET LOCAL ROLE service_role;

DO $test$
DECLARE
  v_tenant_id UUID := gen_random_uuid();
  v_endpoint_id UUID := gen_random_uuid();
  v_secret TEXT := 'v1.test.encrypted-secret-material';
  v_loaded_secret TEXT;
  v_rls_enabled BOOLEAN;
  v_rls_forced BOOLEAN;
  v_role_count INTEGER;
  v_permission_mismatch_count INTEGER;
  v_actor_id UUID := gen_random_uuid();
  v_admin_actor_id UUID := gen_random_uuid();
  v_new_tenant JSONB;
  v_new_tenant_id UUID;
  v_slug TEXT := 'p11-' || replace(gen_random_uuid()::text, '-', '');
  v_invite_id UUID := gen_random_uuid();
  v_invite_result JSONB;
  v_replay_succeeded BOOLEAN := false;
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

  -- Create an isolated source Tenant so the test never depends on pre-seeded tenant rows.
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (
    v_tenant_id,
    'Phase 1.1 Source Tenant',
    'p11-source-' || replace(gen_random_uuid()::text, '-', ''),
    'active'
  );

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

  -- Exercise tenant provisioning as one atomic PostgreSQL operation.
  INSERT INTO public.app_users (
    id, firebase_uid, email, display_name, status
  )
  VALUES (
    v_actor_id,
    'p11-owner-' || replace(gen_random_uuid()::text, '-', ''),
    'p11-owner-' || replace(gen_random_uuid()::text, '-', '') || '@example.test',
    'Phase 1.1 Test Owner',
    'active'
  );

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  SELECT v_tenant_id, v_actor_id, r.id, 'active'
  FROM public.roles r
  WHERE r.tenant_id = v_tenant_id
    AND r.name = 'tenant_owner';

  v_new_tenant := public.provision_tenant_with_owner(
    v_tenant_id,
    v_actor_id,
    'Phase 1.1 RPC Tenant',
    v_slug,
    NULL,
    '+989120000000',
    'owner@example.test',
    'شنبه تا چهارشنبه ۹ تا ۱۷',
    'starter'
  );
  v_new_tenant_id := (v_new_tenant ->> 'id')::uuid;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_settings WHERE tenant_id = v_new_tenant_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.tenant_subscriptions
    WHERE tenant_id = v_new_tenant_id
      AND plan_code = 'starter'
      AND ai_runs_limit = 5000
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id
    WHERE m.tenant_id = v_new_tenant_id
      AND m.app_user_id = v_actor_id
      AND m.status = 'active'
      AND r.name = 'tenant_owner'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE tenant_id = v_new_tenant_id
      AND action = 'tenant.provisioned'
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: atomic tenant provisioning did not persist all required records';
  END IF;

  -- Prove the database rejects direct PostgREST-style role escalation,
  -- even when the issuer has memberships.manage as tenant_admin.
  INSERT INTO public.app_users (
    id, firebase_uid, email, display_name, status
  )
  VALUES (
    v_admin_actor_id,
    'p11-admin-' || replace(gen_random_uuid()::text, '-', ''),
    'p11-admin-' || replace(gen_random_uuid()::text, '-', '') || '@example.test',
    'Phase 1.1 Test Admin',
    'active'
  );

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  SELECT v_new_tenant_id, v_admin_actor_id, r.id, 'active'
  FROM public.roles r
  WHERE r.tenant_id = v_new_tenant_id
    AND r.name = 'tenant_admin';

  BEGIN
    INSERT INTO public.team_invitations (
      tenant_id, email, full_name, role_name, department_fa,
      token_hash, status, invited_by_user_id, invited_by_name, expires_at
    )
    VALUES (
      v_new_tenant_id,
      'p11-escalation@example.test',
      'Privilege Escalation Attempt',
      'tenant_owner',
      'مدیریت',
      'p11-escalation-token-hash',
      'pending',
      v_admin_actor_id,
      'Phase 1.1 Test Admin',
      now() + interval '1 hour'
    );
    RAISE EXCEPTION 'TEST_FAILURE: database accepted a tenant_admin invitation granting tenant_owner';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- Redeem one team invitation atomically, then prove that replay is denied.
  INSERT INTO public.team_invitations (
    id, tenant_id, email, full_name, role_name, department_fa,
    token_hash, status, invited_by_user_id, invited_by_name, expires_at
  )
  VALUES (
    v_invite_id,
    v_new_tenant_id,
    'p11-invitee@example.test',
    'Phase 1.1 Invitee',
    'support_agent',
    'پشتیبانی',
    'p11-test-invite-token-hash',
    'pending',
    v_actor_id,
    'Phase 1.1 Test Owner',
    now() + interval '1 hour'
  );

  v_invite_result := public.accept_team_invitation_atomic(
    'p11-test-invite-token-hash',
    'p11-firebase-uid-' || replace(gen_random_uuid()::text, '-', ''),
    'p11-invitee@example.test',
    'Phase 1.1 Invitee'
  );

  IF v_invite_result -> 'invitation' ->> 'status' <> 'accepted'
     OR v_invite_result -> 'member' ->> 'roleName' <> 'support_agent'
     OR NOT EXISTS (
       SELECT 1
       FROM public.memberships m
       JOIN public.roles r ON r.id = m.role_id
       WHERE m.tenant_id = v_new_tenant_id
         AND r.name = 'support_agent'
         AND m.status = 'active'
     )
     OR NOT EXISTS (
       SELECT 1 FROM public.audit_logs
       WHERE tenant_id = v_new_tenant_id
         AND action = 'team.invitation.accepted'
     ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: atomic invitation acceptance did not create membership and audit';
  END IF;

  BEGIN
    PERFORM public.accept_team_invitation_atomic(
      'p11-test-invite-token-hash',
      'p11-replay-uid',
      'p11-invitee@example.test',
      'Replay Attempt'
    );
    v_replay_succeeded := true;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF v_replay_succeeded THEN
    RAISE EXCEPTION 'TEST_FAILURE: accepted team invitation was replayable';
  END IF;

  -- Round-trip the encrypted value through service-role-only RPCs.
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
