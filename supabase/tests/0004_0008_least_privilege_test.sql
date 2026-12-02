-- RADMUX live least-privilege regression assertions (U0-1/U0-2 foundation + V1 operational schema).
-- Execute with psql -v ON_ERROR_STOP=1 -f this_file.sql against the target project.
-- This test performs assertions only and always rolls back its transaction.

BEGIN;

DO $least_privilege$
DECLARE
  v_table RECORD;
  v_table_count INTEGER;
  v_unexpected_tables TEXT[];
  v_missing_tables TEXT[];
  v_trigger_count INTEGER;
  v_foundation_tables TEXT[] := ARRAY[
    'tenants',
    'tenant_settings',
    'app_users',
    'roles',
    'permissions',
    'role_permissions',
    'memberships',
    'audit_logs',
    'events'
  ];
  v_v1_mutable_tables TEXT[] := ARRAY[
    'customers',
    'conversations',
    'tickets',
    'knowledge_sources',
    'knowledge_documents',
    'knowledge_processing_jobs',
    'knowledge_chunks',
    'assistant_configurations',
    'human_handoffs',
    'widget_installations',
    'widget_sessions',
    'voice_sessions',
    'customer_portal_accounts',
    'notifications',
    'customer_claim_invitations',
    'team_invitations',
    'data_privacy_requests',
    'channel_integrations',
    'webhook_endpoints',
    'tenant_subscriptions'
  ];
  v_v1_rpc_write_tables TEXT[] := ARRAY[]::TEXT[];
  v_v1_append_only_tables TEXT[] := ARRAY[
    'customer_memories',
    'customer_memory_reviews',
    'messages',
    'conversation_notes',
    'conversation_assignments',
    'ticket_events',
    'knowledge_document_versions',
    'ai_runs',
    'ai_response_evidence',
    'usage_records',
    'assistant_prompt_versions',
    'webhook_delivery_logs',
    'notification_deliveries'
  ];
  v_expected_all TEXT[] := ARRAY[
    'tenants', 'tenant_settings', 'app_users', 'roles', 'permissions',
    'role_permissions', 'memberships', 'audit_logs', 'events',
    'customers', 'customer_memories', 'customer_memory_reviews', 'conversations', 'messages',
    'conversation_notes', 'conversation_assignments', 'tickets', 'ticket_events',
    'knowledge_sources', 'knowledge_documents', 'knowledge_document_versions',
    'knowledge_processing_jobs', 'knowledge_chunks', 'assistant_configurations',
    'ai_runs', 'ai_response_evidence', 'human_handoffs',
    'widget_installations', 'widget_sessions', 'voice_sessions', 'usage_records',
    'customer_portal_accounts', 'notifications', 'assistant_prompt_versions',
    'customer_claim_invitations', 'team_invitations', 'data_privacy_requests',
    'channel_integrations', 'webhook_endpoints', 'webhook_delivery_logs',
    'notification_deliveries', 'tenant_subscriptions'
  ];
BEGIN
  SELECT count(*) INTO v_table_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p');

  IF v_table_count <> 42 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected exactly 42 canonical public tables (9 U0 foundation + 33 V1 operational), got %', v_table_count;
  END IF;

  SELECT COALESCE(array_agg(c.relname ORDER BY c.relname), ARRAY[]::TEXT[])
  INTO v_unexpected_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND NOT (c.relname = ANY(v_expected_all));

  IF array_length(v_unexpected_tables, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: unexpected tables in public schema: %', array_to_string(v_unexpected_tables, ', ');
  END IF;

  SELECT COALESCE(array_agg(expected_name ORDER BY expected_name), ARRAY[]::TEXT[])
  INTO v_missing_tables
  FROM unnest(v_expected_all) AS expected_name
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname = expected_name
  );

  IF array_length(v_missing_tables, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: missing canonical tables in public schema: %', array_to_string(v_missing_tables, ', ');
  END IF;

  FOR v_table IN
    SELECT
      c.relname,
      format('%I.%I', n.nspname, c.relname) AS qualified_name,
      c.relrowsecurity,
      c.relforcerowsecurity,
      c.relowner
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    IF v_table.relowner <> 'postgres'::regrole THEN
      RAISE EXCEPTION 'TEST_FAILURE: table % must be owned by postgres', v_table.qualified_name;
    END IF;

    IF NOT v_table.relrowsecurity OR NOT v_table.relforcerowsecurity THEN
      RAISE EXCEPTION 'TEST_FAILURE: RLS and FORCE RLS must be enabled on %', v_table.qualified_name;
    END IF;

    IF has_table_privilege('anon', v_table.qualified_name, 'SELECT')
       OR has_table_privilege('anon', v_table.qualified_name, 'INSERT')
       OR has_table_privilege('anon', v_table.qualified_name, 'UPDATE')
       OR has_table_privilege('anon', v_table.qualified_name, 'DELETE')
       OR has_table_privilege('anon', v_table.qualified_name, 'TRUNCATE')
       OR has_table_privilege('anon', v_table.qualified_name, 'REFERENCES')
       OR has_table_privilege('anon', v_table.qualified_name, 'TRIGGER')
       OR has_table_privilege('anon', v_table.qualified_name, 'MAINTAIN')
    THEN
      RAISE EXCEPTION 'TEST_FAILURE: anon has an unexpected table privilege on %', v_table.qualified_name;
    END IF;

    IF has_table_privilege('authenticated', v_table.qualified_name, 'TRUNCATE')
       OR has_table_privilege('authenticated', v_table.qualified_name, 'REFERENCES')
       OR has_table_privilege('authenticated', v_table.qualified_name, 'TRIGGER')
       OR has_table_privilege('authenticated', v_table.qualified_name, 'MAINTAIN')
    THEN
      RAISE EXCEPTION 'TEST_FAILURE: authenticated retains a forbidden table privilege on %', v_table.qualified_name;
    END IF;

    IF v_table.relname = ANY(v_foundation_tables) THEN
      IF NOT has_table_privilege('authenticated', v_table.qualified_name, 'SELECT')
         OR NOT has_table_privilege('authenticated', v_table.qualified_name, 'INSERT')
         OR NOT has_table_privilege('authenticated', v_table.qualified_name, 'UPDATE')
         OR NOT has_table_privilege('authenticated', v_table.qualified_name, 'DELETE')
      THEN
        RAISE EXCEPTION 'TEST_FAILURE: foundation table % must retain authenticated DML grants governed by U0-2 RLS/triggers', v_table.qualified_name;
      END IF;
    ELSIF v_table.relname = ANY(v_v1_mutable_tables) THEN
      IF NOT has_table_privilege('authenticated', v_table.qualified_name, 'SELECT')
         OR NOT has_table_privilege('authenticated', v_table.qualified_name, 'INSERT')
         OR NOT has_table_privilege('authenticated', v_table.qualified_name, 'UPDATE')
      THEN
        RAISE EXCEPTION 'TEST_FAILURE: mutable V1 table % lacks SELECT/INSERT/UPDATE grants for authenticated', v_table.qualified_name;
      END IF;
      IF has_table_privilege('authenticated', v_table.qualified_name, 'DELETE') THEN
        RAISE EXCEPTION 'TEST_FAILURE: mutable V1 table % must not grant blanket DELETE to authenticated', v_table.qualified_name;
      END IF;
    ELSIF v_table.relname = ANY(v_v1_append_only_tables) THEN
      IF NOT has_table_privilege('authenticated', v_table.qualified_name, 'SELECT')
         OR NOT has_table_privilege('authenticated', v_table.qualified_name, 'INSERT')
      THEN
        RAISE EXCEPTION 'TEST_FAILURE: append-only V1 table % lacks SELECT/INSERT grants for authenticated', v_table.qualified_name;
      END IF;
      IF has_table_privilege('authenticated', v_table.qualified_name, 'UPDATE')
         OR has_table_privilege('authenticated', v_table.qualified_name, 'DELETE')
      THEN
        RAISE EXCEPTION 'TEST_FAILURE: append-only V1 table % must not grant UPDATE or DELETE to authenticated', v_table.qualified_name;
      END IF;
    ELSIF v_table.relname = ANY(v_v1_rpc_write_tables) THEN
      IF NOT has_table_privilege('authenticated', v_table.qualified_name, 'SELECT') THEN
        RAISE EXCEPTION 'TEST_FAILURE: RPC-write-only table % must grant SELECT to authenticated', v_table.qualified_name;
      END IF;
      IF has_table_privilege('authenticated', v_table.qualified_name, 'INSERT')
         OR has_table_privilege('authenticated', v_table.qualified_name, 'UPDATE')
         OR has_table_privilege('authenticated', v_table.qualified_name, 'DELETE')
      THEN
        RAISE EXCEPTION 'TEST_FAILURE: RPC-write-only table % must not grant direct DML to authenticated', v_table.qualified_name;
      END IF;
    END IF;
  END LOOP;

  IF has_schema_privilege('anon', 'public', 'CREATE')
     OR has_schema_privilege('authenticated', 'public', 'CREATE')
     OR has_schema_privilege('service_role', 'public', 'CREATE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: API roles must not create objects in public';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'postgres'::regrole
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype = 'r'
      AND a.grantee = 'authenticated'::regrole
      AND a.privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: postgres future-table defaults grant dangerous privileges to authenticated';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'postgres'::regrole
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype IN ('r', 'S')
      AND a.grantee = 'anon'::regrole
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: postgres future table/sequence defaults grant privileges to anon';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'postgres'::regrole
      AND d.defaclobjtype = 'f'
      AND a.grantee = 0
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: postgres future functions default to PUBLIC EXECUTE';
  END IF;

  IF has_function_privilege('anon', 'public.prevent_ledger_mutation()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.prevent_ledger_mutation()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.prevent_ledger_mutation()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.set_updated_at_timestamp()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.set_updated_at_timestamp()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.set_updated_at_timestamp()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: trigger-only functions are directly executable by API roles';
  END IF;

  IF has_function_privilege('anon', 'public.match_tenant_knowledge_chunks(uuid, extensions.vector, text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: anon must not execute match_tenant_knowledge_chunks';
  END IF;
  IF has_function_privilege('anon', 'public.radmux_review_customer_memory(uuid, uuid, uuid, text, text, timestamp with time zone, text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.radmux_review_customer_memory(uuid, uuid, uuid, text, text, timestamp with time zone, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.radmux_review_customer_memory(uuid, uuid, uuid, text, text, timestamp with time zone, text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer memory review RPC must be executable only by authenticated users';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'radmux_review_customer_memory'
      AND p.prosecdef = false
      AND position('search_path=""' IN COALESCE(array_to_string(p.proconfig, ','), '')) > 0
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer memory review RPC must be SECURITY INVOKER with an empty search_path';
  END IF;


  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE n.nspname = 'public'
      AND p.proname IN ('prevent_ledger_mutation', 'set_updated_at_timestamp', 'match_tenant_knowledge_chunks')
      AND a.grantee = 0
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: restricted functions retain PUBLIC EXECUTE';
  END IF;

  SELECT count(*) INTO v_trigger_count
  FROM pg_trigger t
  JOIN pg_proc p ON p.oid = t.tgfoid
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE NOT t.tgisinternal
    AND n.nspname = 'public'
    AND p.proname = 'prevent_ledger_mutation';
  IF v_trigger_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: prevent_ledger_mutation must remain attached to exactly one trigger, got %', v_trigger_count;
  END IF;

  SELECT count(*) INTO v_trigger_count
  FROM pg_trigger t
  JOIN pg_proc p ON p.oid = t.tgfoid
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE NOT t.tgisinternal
    AND n.nspname = 'public'
    AND p.proname = 'set_updated_at_timestamp';
  IF v_trigger_count <> 4 THEN
    RAISE EXCEPTION 'TEST_FAILURE: set_updated_at_timestamp must remain attached to exactly four triggers, got %', v_trigger_count;
  END IF;

  RAISE NOTICE 'PASS: All 42 tables (9 U0 foundation + 33 V1 operational) verified for postgres ownership, RLS/FORCE RLS, anon denial, least-privilege grants, postgres defaults, and trigger-only execution restriction.';
END;
$least_privilege$;

ROLLBACK;
