-- Employer pilot atomic registration, abuse-control, and privileged RPC contract tests.
-- Runs only against the isolated local PostgreSQL database created by GitHub Actions.
BEGIN;

DO $pilot_registration_contract$
DECLARE
  v_allowed BOOLEAN;
  v_denied BOOLEAN := false;
  v_invalid_input BOOLEAN := false;
  v_conflict BOOLEAN := false;
  v_attempt INTEGER;
  v_firebase_uid TEXT := 'pilot-registration-contract-' || replace(gen_random_uuid()::text, '-', '');
  v_firebase_uid_hash TEXT;
  v_idempotency_key_hash TEXT := repeat('b', 64);
  v_request_hash TEXT := repeat('c', 64);
  v_app_user_id UUID := gen_random_uuid();
  v_tenant_id UUID := gen_random_uuid();
  v_replay_tenant_id UUID := gen_random_uuid();
  v_tenant_slug TEXT := 'pilot-registration-' || replace(gen_random_uuid()::text, '-', '');
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_replay BOOLEAN;
  v_replay_tenant_json JSONB;
  v_replay_owner_json JSONB;
  v_replay_flag BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'private'
      AND c.relname = 'business_registration_rate_limits'
      AND c.relrowsecurity = true
  ) THEN
    RAISE EXCEPTION 'business_registration_rate_limits must exist with RLS enabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'private'
      AND c.relname = 'business_registration_idempotency'
      AND c.relrowsecurity = true
  ) THEN
    RAISE EXCEPTION 'business_registration_idempotency must exist with RLS enabled';
  END IF;

  IF NOT has_function_privilege(
    'service_role',
    'public.radmux_consume_business_registration_rate_limit(text,integer,integer)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public.radmux_consume_business_registration_rate_limit(text,integer,integer)',
    'EXECUTE'
  ) OR has_function_privilege(
    'authenticated',
    'public.radmux_consume_business_registration_rate_limit(text,integer,integer)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'rate limit RPC must be executable only by service_role';
  END IF;

  IF NOT has_function_privilege(
    'service_role',
    'public.radmux_create_tenant_with_owner_idempotent(text,text,text,uuid,text,text,text,uuid,text,integer,integer,integer,integer,jsonb,text,text)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public.radmux_create_tenant_with_owner_idempotent(text,text,text,uuid,text,text,text,uuid,text,integer,integer,integer,integer,jsonb,text,text)',
    'EXECUTE'
  ) OR has_function_privilege(
    'authenticated',
    'public.radmux_create_tenant_with_owner_idempotent(text,text,text,uuid,text,text,text,uuid,text,integer,integer,integer,integer,jsonb,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'idempotent tenant provisioning RPC must be executable only by service_role';
  END IF;

  IF NOT has_function_privilege(
    'service_role',
    'public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamptz)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamptz)',
    'EXECUTE'
  ) OR has_function_privilege(
    'authenticated',
    'public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamptz)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'first-owner provisioning RPC must be executable only by service_role';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'private'
       AND table_name = 'business_registration_idempotency'
       AND column_name = 'firebase_uid'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'private'
       AND table_name = 'business_registration_idempotency'
       AND column_name = 'firebase_uid_hash'
  ) THEN
    RAISE EXCEPTION 'business registration replay ledger must store only firebase_uid_hash, never raw firebase_uid';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgname = 'privacy_completion_scrubs_business_registration_idempotency'
       AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'privacy completion trigger for business registration replay keys is missing';
  END IF;

  IF NOT has_function_privilege(
    'service_role',
    'public.radmux_claim_customer_portal_account(uuid,text,text,text,boolean,text,text,text)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public.radmux_claim_customer_portal_account(uuid,text,text,text,boolean,text,text,text)',
    'EXECUTE'
  ) OR has_function_privilege(
    'authenticated',
    'public.radmux_claim_customer_portal_account(uuid,text,text,text,boolean,text,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'customer claim RPC must be executable only by service_role';
  END IF;

  IF has_table_privilege('service_role', 'private.business_registration_idempotency', 'SELECT')
     OR has_table_privilege('authenticated', 'private.business_registration_idempotency', 'SELECT')
     OR has_table_privilege('anon', 'private.business_registration_idempotency', 'SELECT') THEN
    RAISE EXCEPTION 'business registration replay ledger must not be directly readable by API roles';
  END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);

  -- Exercise the real atomic database provisioning function, not only the HTTP mock.
  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES (
    v_app_user_id,
    v_firebase_uid,
    'pilot-registration-contract@example.test',
    'Pilot Registration Owner',
    'active'
  );

  SELECT tenant_json, owner_membership_json, idempotent_replay
    INTO v_tenant_json, v_owner_json, v_replay
    FROM public.radmux_create_tenant_with_owner_idempotent(
      v_firebase_uid,
      v_idempotency_key_hash,
      v_request_hash,
      v_tenant_id,
      'Pilot Registration Contract Co',
      v_tenant_slug,
      NULL,
      v_app_user_id,
      'growth',
      100,
      600,
      10,
      5,
      jsonb_build_object('displayNameFa', 'شرکت پایلوت قرارداد'),
      'pilot-registration-contract@example.test',
      'Pilot Registration Owner'
    );

  IF v_replay IS DISTINCT FROM false
     OR v_tenant_json ->> 'id' IS DISTINCT FROM v_tenant_id::text
     OR v_tenant_json ->> 'slug' IS DISTINCT FROM v_tenant_slug
     OR v_owner_json ->> 'roleSlug' IS DISTINCT FROM 'tenant_owner'
     OR v_owner_json ->> 'status' IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'first business registration did not atomically create tenant + active owner membership: tenant=% owner=% replay=%',
      v_tenant_json, v_owner_json, v_replay;
  END IF;

  v_firebase_uid_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(v_firebase_uid, 'UTF8')), 'hex');
  IF NOT EXISTS (
    SELECT 1 FROM private.business_registration_idempotency
     WHERE firebase_uid_hash = v_firebase_uid_hash
       AND idempotency_key_hash = v_idempotency_key_hash
       AND request_hash = v_request_hash
       AND tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'business registration did not persist its hashed idempotency binding';
  END IF;

  SELECT tenant_json, owner_membership_json, idempotent_replay
    INTO v_replay_tenant_json, v_replay_owner_json, v_replay_flag
    FROM public.radmux_create_tenant_with_owner_idempotent(
      v_firebase_uid,
      v_idempotency_key_hash,
      v_request_hash,
      v_replay_tenant_id,
      'Pilot Registration Contract Co',
      v_tenant_slug,
      NULL,
      v_app_user_id,
      'growth',
      100,
      600,
      10,
      5,
      jsonb_build_object('displayNameFa', 'شرکت پایلوت قرارداد'),
      'pilot-registration-contract@example.test',
      'Pilot Registration Owner'
    );

  IF v_replay_flag IS DISTINCT FROM true
     OR v_replay_tenant_json ->> 'id' IS DISTINCT FROM v_tenant_id::text
     OR v_replay_owner_json ->> 'roleSlug' IS DISTINCT FROM 'tenant_owner'
     OR (SELECT count(*) FROM public.tenants WHERE slug = v_tenant_slug) <> 1
     OR (SELECT count(*) FROM public.memberships WHERE tenant_id = v_tenant_id AND app_user_id = v_app_user_id AND status = 'active') <> 1 THEN
    RAISE EXCEPTION 'business registration retry created duplicate state or failed to replay the original tenant';
  END IF;

  BEGIN
    PERFORM *
      FROM public.radmux_create_tenant_with_owner_idempotent(
        v_firebase_uid,
        v_idempotency_key_hash,
        repeat('f', 64),
        gen_random_uuid(),
        'Pilot Registration Contract Co',
        v_tenant_slug,
        NULL,
        v_app_user_id,
        'growth',
        100,
        600,
        10,
        5,
        jsonb_build_object('displayNameFa', 'شرکت پایلوت قرارداد'),
        'pilot-registration-contract@example.test',
        'Pilot Registration Owner'
      );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM = 'IDEMPOTENCY_CONFLICT' THEN v_conflict := true; END IF;
  END;
  IF NOT v_conflict THEN
    RAISE EXCEPTION 'same-key business registration with a changed request hash was not rejected';
  END IF;

  FOR v_attempt IN 1..8 LOOP
    SELECT r.allowed
      INTO v_allowed
      FROM public.radmux_consume_business_registration_rate_limit(
        repeat('a', 64), 600, 8
      ) r;
    IF v_allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'rate limit rejected allowed attempt %', v_attempt;
    END IF;
  END LOOP;

  SELECT r.allowed
    INTO v_allowed
    FROM public.radmux_consume_business_registration_rate_limit(
      repeat('a', 64), 600, 8
    ) r;
  IF v_allowed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'rate limit did not reject attempt nine';
  END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  BEGIN
    PERFORM *
      FROM public.radmux_consume_business_registration_rate_limit(
        repeat('c', 64), NULL, 8
      );
  EXCEPTION WHEN SQLSTATE '22023' THEN
    v_invalid_input := true;
  END;
  IF NOT v_invalid_input THEN
    RAISE EXCEPTION 'rate limit RPC did not fail closed for NULL window configuration';
  END IF;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  BEGIN
    PERFORM *
      FROM public.radmux_consume_business_registration_rate_limit(
        repeat('b', 64), 600, 8
      );
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'rate limit RPC did not reject a non-service role JWT claim';
  END IF;
END;
$pilot_registration_contract$;

ROLLBACK;
