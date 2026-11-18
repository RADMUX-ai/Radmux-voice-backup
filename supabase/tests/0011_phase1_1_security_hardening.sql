-- RADMUX AI Phase 1.1 security and quota hardening SQL assertions.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='webhook_endpoints' AND column_name='signing_secret_ciphertext'
  ) THEN RAISE EXCEPTION 'TEST_FAILURE: encrypted webhook secret column is missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='webhook_endpoints' AND column_name='secret_rotation_required'
  ) THEN RAISE EXCEPTION 'TEST_FAILURE: legacy webhook secret rotation guard is missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND indexname='tenants_verified_primary_domain_unique_idx'
  ) THEN RAISE EXCEPTION 'TEST_FAILURE: verified tenant domain uniqueness index is missing'; END IF;
  IF NOT has_function_privilege('service_role', 'public.radmux_create_tenant_with_owner(uuid,text,text,text,uuid,text,integer,integer,integer,integer,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: service_role cannot execute atomic tenant provisioning';
  END IF;
  IF has_function_privilege('authenticated', 'public.radmux_create_tenant_with_owner(uuid,text,text,text,uuid,text,integer,integer,integer,integer,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.radmux_create_tenant_with_owner(uuid,text,text,text,uuid,text,integer,integer,integer,integer,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: public/authenticated roles can execute tenant provisioning';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.radmux_accept_team_invitation(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: service_role cannot execute atomic team invitation acceptance';
  END IF;
  IF has_function_privilege('authenticated', 'public.radmux_accept_team_invitation(text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.radmux_accept_team_invitation(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: authenticated/anon can execute privileged invitation acceptance';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.radmux_get_tenant_usage(uuid,timestamp with time zone,timestamp with time zone)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: service_role cannot execute tenant usage aggregate';
  END IF;
  IF has_function_privilege('authenticated', 'public.radmux_get_tenant_usage(uuid,timestamp with time zone,timestamp with time zone)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.radmux_get_tenant_usage(uuid,timestamp with time zone,timestamp with time zone)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: public/authenticated roles can execute privileged tenant usage aggregate';
  END IF;
END;
$$;
ROLLBACK;
