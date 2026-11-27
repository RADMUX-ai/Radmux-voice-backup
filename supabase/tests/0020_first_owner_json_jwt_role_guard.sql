-- First-owner RPC must accept current PostgREST JSON JWT claims while
-- preserving the service_role-only EXECUTE ACL and legacy GUC compatibility.
-- Runs against the isolated PostgreSQL database after all migrations.
BEGIN;

DO $first_owner_role_claim_guard$
DECLARE
  v_blocked_authenticated BOOLEAN := false;
  v_json_service_role_passed_gate BOOLEAN := false;
  v_legacy_service_role_passed_gate BOOLEAN := false;
BEGIN
  IF NOT has_function_privilege(
    'service_role',
    'public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamp with time zone)',
    'EXECUTE'
  ) OR has_function_privilege(
    'anon',
    'public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamp with time zone)',
    'EXECUTE'
  ) OR has_function_privilege(
    'authenticated',
    'public.radmux_provision_initial_tenant_owner(uuid,uuid,uuid,text,text,text,text,timestamp with time zone)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'ASSERTION_FAILED: first-owner RPC must remain executable only by service_role';
  END IF;

  -- An authenticated JWT must be rejected before any database mutation.
  PERFORM set_config('request.jwt.claim.role', '', true);
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  BEGIN
    PERFORM 1
      FROM public.radmux_provision_initial_tenant_owner(
        NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT,
        NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TIMESTAMPTZ
      );
    RAISE EXCEPTION 'ASSERTION_FAILED: authenticated claim unexpectedly passed owner RPC guard';
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM <> 'FIRST_OWNER_SERVICE_ROLE_REQUIRED' THEN
        RAISE;
      END IF;
      v_blocked_authenticated := true;
  END;

  IF NOT v_blocked_authenticated THEN
    RAISE EXCEPTION 'ASSERTION_FAILED: authenticated role was not blocked';
  END IF;

  -- The current PostgREST representation is a JSON object in request.jwt.claims.
  -- Reaching the next validation guard proves service_role was accepted.
  PERFORM set_config('request.jwt.claim.role', '', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  BEGIN
    PERFORM 1
      FROM public.radmux_provision_initial_tenant_owner(
        NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT,
        NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TIMESTAMPTZ
      );
    RAISE EXCEPTION 'ASSERTION_FAILED: null owner identifiers unexpectedly passed validation';
  EXCEPTION
    WHEN invalid_parameter_value THEN
      IF SQLERRM <> 'FIRST_OWNER_REQUIRED_IDS_MISSING' THEN
        RAISE;
      END IF;
      v_json_service_role_passed_gate := true;
  END;

  IF NOT v_json_service_role_passed_gate THEN
    RAISE EXCEPTION 'ASSERTION_FAILED: JSON service_role claim did not pass role guard';
  END IF;

  -- Preserve compatibility with older PostgREST versions that set the legacy GUC.
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  BEGIN
    PERFORM 1
      FROM public.radmux_provision_initial_tenant_owner(
        NULL::UUID, NULL::UUID, NULL::UUID, NULL::TEXT,
        NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TIMESTAMPTZ
      );
    RAISE EXCEPTION 'ASSERTION_FAILED: null owner identifiers unexpectedly passed legacy validation';
  EXCEPTION
    WHEN invalid_parameter_value THEN
      IF SQLERRM <> 'FIRST_OWNER_REQUIRED_IDS_MISSING' THEN
        RAISE;
      END IF;
      v_legacy_service_role_passed_gate := true;
  END;

  IF NOT v_legacy_service_role_passed_gate THEN
    RAISE EXCEPTION 'ASSERTION_FAILED: legacy service_role claim did not pass role guard';
  END IF;

  RAISE NOTICE 'PASS: first-owner RPC accepts JSON and legacy service_role claims and rejects authenticated while keeping EXECUTE ACL service_role-only.';
END;
$first_owner_role_claim_guard$;

ROLLBACK;
