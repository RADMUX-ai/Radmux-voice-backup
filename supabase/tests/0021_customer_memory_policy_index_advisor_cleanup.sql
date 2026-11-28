-- Customer-memory policy/index advisor cleanup regression.
BEGIN;

DO $$
DECLARE
  v_select_policy_count INTEGER;
  v_policy_qual TEXT;
  v_duplicate_index_exists BOOLEAN;
  v_canonical_index_exists BOOLEAN;
  v_rls_enabled BOOLEAN;
  v_force_rls BOOLEAN;
BEGIN
  SELECT count(*)
  INTO v_select_policy_count
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'customer_memories'
    AND p.polcmd = 'r'
    AND p.polroles = ARRAY[(SELECT oid FROM pg_roles WHERE rolname = 'authenticated')];

  IF v_select_policy_count <> 1 THEN
    RAISE EXCEPTION 'EXPECTED_ONE_CUSTOMER_MEMORY_SELECT_POLICY: %', v_select_policy_count;
  END IF;

  SELECT pg_get_expr(p.polqual, p.polrelid)
  INTO v_policy_qual
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'customer_memories'
    AND p.polname = 'customer_memories_select_policy';

  IF v_policy_qual IS NULL
    OR position('conversations.read' IN v_policy_qual) = 0
    OR position('tenant.settings.manage' IN v_policy_qual) = 0
    OR position(' OR ' IN v_policy_qual) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_SELECT_POLICY_SEMANTICS_NOT_PRESERVED: %', v_policy_qual;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'customer_memories'
      AND indexname = 'idx_customer_memories_tenant_customer'
  ) INTO v_duplicate_index_exists;

  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'customer_memories'
      AND indexname = 'customer_memories_tenant_customer_created_idx'
  ) INTO v_canonical_index_exists;

  IF v_duplicate_index_exists OR NOT v_canonical_index_exists THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_INDEX_DEDUPLICATION_FAILED: duplicate=%, canonical=%',
      v_duplicate_index_exists, v_canonical_index_exists;
  END IF;

  SELECT c.relrowsecurity, c.relforcerowsecurity
  INTO v_rls_enabled, v_force_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'customer_memories';

  IF v_rls_enabled IS DISTINCT FROM TRUE OR v_force_rls IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_RLS_MUST_REMAIN_ENABLED_AND_FORCED';
  END IF;
END;
$$;

ROLLBACK;
