-- Customer-memory source provenance and SECURITY INVOKER review contract.
BEGIN;
DO $$
DECLARE
  v_review_rpc_security_definer boolean;
  v_review_rpc_config text;
  v_trigger_security_definer boolean;
  v_trigger_config text;
  v_policy_check text;
  v_policy_roles text[];
  v_rls_enabled boolean;
  v_force_rls boolean;
BEGIN
  SELECT p.prosecdef, COALESCE(array_to_string(p.proconfig, ','), '')
    INTO v_review_rpc_security_definer, v_review_rpc_config
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'radmux_review_customer_memory' AND p.pronargs = 7;

  IF v_review_rpc_security_definer IS DISTINCT FROM FALSE
     OR position('search_path=""' IN v_review_rpc_config) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_RPC_MUST_BE_SECURITY_INVOKER_WITH_EMPTY_SEARCH_PATH: %, %',
      v_review_rpc_security_definer, v_review_rpc_config;
  END IF;

  IF has_function_privilege('anon', 'public.radmux_review_customer_memory(uuid,uuid,uuid,text,text,timestamp with time zone,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.radmux_review_customer_memory(uuid,uuid,uuid,text,text,timestamp with time zone,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.radmux_review_customer_memory(uuid,uuid,uuid,text,text,timestamp with time zone,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_RPC_GRANTS_INVALID';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.customer_memory_reviews', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.customer_memory_reviews', 'INSERT')
     OR has_table_privilege('authenticated', 'public.customer_memory_reviews', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.customer_memory_reviews', 'DELETE')
     OR has_table_privilege('authenticated', 'public.customer_memory_reviews', 'TRUNCATE')
     OR has_table_privilege('anon', 'public.customer_memory_reviews', 'INSERT') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_APPEND_ONLY_GRANTS_INVALID';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='customer_memory_reviews' AND column_name='decision_reason'
  ) THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_DECISION_REASON_COLUMN_MISSING';
  END IF;

  SELECT pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid),
         ARRAY(SELECT pg_catalog.pg_get_userbyid(role_oid) FROM unnest(pol.polroles) AS role_oid)
    INTO v_policy_check, v_policy_roles
    FROM pg_policy pol
   WHERE pol.polrelid='public.customer_memory_reviews'::regclass
     AND pol.polname='customer_memory_reviews_insert_policy'
     AND pol.polcmd='a';

  IF v_policy_check IS NULL
     OR NOT ('authenticated' = ANY(v_policy_roles))
     OR position('has_tenant_permission' IN v_policy_check)=0
     OR position('current_app_user_id' IN v_policy_check)=0
     OR position('reviewer_portal_account_id' IN v_policy_check)=0
     OR position('source_message' IN v_policy_check)=0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_INSERT_RLS_POLICY_MUST_ENFORCE_TENANT_ACTOR_AND_SOURCE: %, %',
      v_policy_roles, v_policy_check;
  END IF;

  SELECT relrowsecurity, relforcerowsecurity
    INTO v_rls_enabled, v_force_rls
    FROM pg_class WHERE oid='public.customer_memory_reviews'::regclass;
  IF v_rls_enabled IS DISTINCT FROM TRUE OR v_force_rls IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_RLS_MUST_REMAIN_ENABLED_AND_FORCED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='customer_memories'
      AND t.tgname='customer_memories_source_provenance_before_insert' AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_SOURCE_TRIGGER_MISSING';
  END IF;

  SELECT p.prosecdef, COALESCE(array_to_string(p.proconfig, ','), '')
    INTO v_trigger_security_definer, v_trigger_config
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='private' AND p.proname='enforce_customer_memory_source_provenance' AND p.pronargs=0;

  IF v_trigger_security_definer IS DISTINCT FROM FALSE
     OR position('search_path=""' IN v_trigger_config)=0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_SOURCE_TRIGGER_FUNCTION_MUST_BE_INVOKER_WITH_EMPTY_SEARCH_PATH';
  END IF;

  IF has_function_privilege('anon', 'private.enforce_customer_memory_source_provenance()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.enforce_customer_memory_source_provenance()', 'EXECUTE')
     OR has_function_privilege('service_role', 'private.enforce_customer_memory_source_provenance()', 'EXECUTE') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_SOURCE_TRIGGER_FUNCTION_MUST_NOT_BE_DIRECTLY_EXECUTABLE';
  END IF;
END;
$$;
ROLLBACK;
