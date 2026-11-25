-- Employer pilot atomic registration, abuse-control, and privileged RPC contract tests.
-- Runs only against the isolated local PostgreSQL database created by GitHub Actions.
BEGIN;

DO $pilot_registration_contract$
DECLARE
  v_allowed BOOLEAN;
  v_denied BOOLEAN := false;
  v_attempt INTEGER;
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

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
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
