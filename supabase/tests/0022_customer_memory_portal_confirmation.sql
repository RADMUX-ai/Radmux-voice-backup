-- Customer Portal memory confirmation security contract.
BEGIN;

DO $$
DECLARE
  v_reviewer_user_nullable text;
  v_portal_actor_column boolean;
  v_exactly_one_actor_check boolean;
  v_function_security_definer boolean;
  v_function_search_path text;
  v_service_role_execute boolean;
  v_authenticated_execute boolean;
  v_anon_execute boolean;
  v_list_rpc_security_definer boolean;
  v_list_rpc_search_path text;
  v_list_service_role_execute boolean;
  v_list_authenticated_execute boolean;
  v_list_anon_execute boolean;
  v_list_rpc_definition text;
  v_ai_context_definition text;
  v_review_queue_portal_actor boolean;
  v_review_queue_approved_actor boolean;
  v_review_queue_decision_reason boolean;
  v_rls_enabled boolean;
  v_force_rls boolean;
BEGIN
  SELECT is_nullable
    INTO v_reviewer_user_nullable
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'customer_memory_reviews'
     AND column_name = 'reviewer_user_id';

  IF v_reviewer_user_nullable IS DISTINCT FROM 'YES' THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEWER_USER_MUST_BE_NULLABLE_FOR_PORTAL_ACTORS';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'customer_memory_reviews'
       AND column_name = 'reviewer_portal_account_id'
  ) INTO v_portal_actor_column;

  IF NOT v_portal_actor_column THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_REVIEWER_COLUMN_MISSING';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'customer_memory_reviews'
       AND c.conname = 'customer_memory_reviews_exactly_one_actor_check'
       AND position('num_nonnulls' IN pg_get_constraintdef(c.oid)) > 0
  ) INTO v_exactly_one_actor_check;

  IF NOT v_exactly_one_actor_check THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_MUST_HAVE_EXACTLY_ONE_ACTOR';
  END IF;

  SELECT p.prosecdef, array_to_string(p.proconfig, ',')
    INTO v_function_security_definer, v_function_search_path
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'radmux_customer_confirm_memory'
     AND p.pronargs = 7;

  IF v_function_security_definer IS DISTINCT FROM FALSE
     OR position('search_path=""' IN COALESCE(v_function_search_path, '')) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_RPC_MUST_BE_SECURITY_INVOKER_WITH_EMPTY_SEARCH_PATH: %, %',
      v_function_security_definer, v_function_search_path;
  END IF;

  v_service_role_execute := has_function_privilege(
    'service_role',
    'public.radmux_customer_confirm_memory(uuid,uuid,uuid,uuid,text,text,timestamp with time zone)',
    'EXECUTE'
  );
  v_authenticated_execute := has_function_privilege(
    'authenticated',
    'public.radmux_customer_confirm_memory(uuid,uuid,uuid,uuid,text,text,timestamp with time zone)',
    'EXECUTE'
  );
  v_anon_execute := has_function_privilege(
    'anon',
    'public.radmux_customer_confirm_memory(uuid,uuid,uuid,uuid,text,text,timestamp with time zone)',
    'EXECUTE'
  );

  IF v_service_role_execute IS DISTINCT FROM TRUE
     OR v_authenticated_execute IS DISTINCT FROM FALSE
     OR v_anon_execute IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_RPC_GRANTS_INVALID: service_role=%, authenticated=%, anon=%',
      v_service_role_execute, v_authenticated_execute, v_anon_execute;
  END IF;

  SELECT p.prosecdef, array_to_string(p.proconfig, ',')
    INTO v_list_rpc_security_definer, v_list_rpc_search_path
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'radmux_list_customer_portal_memories'
     AND p.pronargs = 4;

  IF v_list_rpc_security_definer IS DISTINCT FROM FALSE
     OR position('search_path=""' IN COALESCE(v_list_rpc_search_path, '')) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_LIST_RPC_MUST_BE_SECURITY_INVOKER_WITH_EMPTY_SEARCH_PATH: %, %',
      v_list_rpc_security_definer, v_list_rpc_search_path;
  END IF;

  v_list_service_role_execute := has_function_privilege(
    'service_role',
    'public.radmux_list_customer_portal_memories(uuid,uuid,uuid,text)',
    'EXECUTE'
  );
  v_list_authenticated_execute := has_function_privilege(
    'authenticated',
    'public.radmux_list_customer_portal_memories(uuid,uuid,uuid,text)',
    'EXECUTE'
  );
  v_list_anon_execute := has_function_privilege(
    'anon',
    'public.radmux_list_customer_portal_memories(uuid,uuid,uuid,text)',
    'EXECUTE'
  );

  IF v_list_service_role_execute IS DISTINCT FROM TRUE
     OR v_list_authenticated_execute IS DISTINCT FROM FALSE
     OR v_list_anon_execute IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_LIST_RPC_GRANTS_INVALID: service_role=%, authenticated=%, anon=%',
      v_list_service_role_execute, v_list_authenticated_execute, v_list_anon_execute;
  END IF;

  SELECT pg_get_functiondef(
    'public.radmux_list_customer_portal_memories(uuid,uuid,uuid,text)'::regprocedure
  ) INTO v_list_rpc_definition;
  IF position('q.approval_state IN (''approved'', ''revoked'')' IN v_list_rpc_definition) = 0
     OR position('q.verification_status IN (''staff_verified'', ''customer_confirmed'')' IN v_list_rpc_definition) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_LIST_RPC_MUST_HIDE_UNREVIEWED_MEMORIES';
  END IF;

  SELECT pg_get_viewdef('public.customer_memory_ai_context'::regclass, true)
    INTO v_ai_context_definition;
  IF position('customer_confirmed' IN v_ai_context_definition) = 0
     OR position('staff_verified' IN v_ai_context_definition) = 0
     OR position('source_type = ''customer_stated''' IN v_ai_context_definition) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_AI_CONTEXT_MUST_REQUIRE_CUSTOMER_CONSENT_FOR_STAFF_ENTERED_MEMORIES';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'customer_memory_review_queue'
       AND column_name = 'reviewer_portal_account_id'
  ) INTO v_review_queue_portal_actor;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'customer_memory_review_queue'
       AND column_name = 'approved_by_portal_account_id'
  ) INTO v_review_queue_approved_actor;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'customer_memory_review_queue'
       AND column_name = 'decision_reason'
  ) INTO v_review_queue_decision_reason;

  IF NOT v_review_queue_portal_actor OR NOT v_review_queue_approved_actor OR NOT v_review_queue_decision_reason THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_QUEUE_MUST_EXPOSE_PORTAL_ACTOR_AND_DECISION_REASON_AUDIT_FIELDS';
  END IF;

  SELECT relrowsecurity, relforcerowsecurity
    INTO v_rls_enabled, v_force_rls
    FROM pg_class
   WHERE oid = 'public.customer_memory_reviews'::regclass;

  IF v_rls_enabled IS DISTINCT FROM TRUE OR v_force_rls IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_RLS_MUST_REMAIN_ENABLED_AND_FORCED';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.customer_memory_reviews', 'INSERT')
     OR has_table_privilege('authenticated', 'public.customer_memory_reviews', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.customer_memory_reviews', 'DELETE') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_LOG_MUST_ALLOW_INSERT_ONLY_FOR_AUTHENTICATED_ROLE_UNDER_RLS';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_policy pol
     WHERE pol.polrelid = 'public.customer_memory_reviews'::regclass
       AND pol.polname = 'customer_memory_reviews_insert_policy'
       AND pol.polcmd = 'a'
       AND 'authenticated' = ANY (
         ARRAY(SELECT pg_catalog.pg_get_userbyid(role_oid) FROM unnest(pol.polroles) AS role_oid)
       )
  ) THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_LOG_MUST_HAVE_AUTHENTICATED_INSERT_RLS_POLICY';
  END IF;
END;
$$;

ROLLBACK;
