-- RADMUX AI — Defense-in-depth hardening for private operational queue tables.
-- Enable RLS with zero policies while retaining postgres-owned SECURITY DEFINER
-- worker access. This is intentionally not FORCE RLS.
BEGIN;

DO $private_rls_hardening$
DECLARE
  v_table_name TEXT;
  v_table_oid REGCLASS;
  v_owner TEXT;
  v_policy_count BIGINT;
  v_rls_enabled BOOLEAN;
  v_force_rls BOOLEAN;
BEGIN
  FOREACH v_table_name IN ARRAY ARRAY[
    'privacy_deletion_jobs',
    'quota_reservations',
    'webhook_outbox_deliveries',
    'voice_turn_idempotency'
  ]
  LOOP
    v_table_oid := to_regclass(format('private.%I', v_table_name));
    IF v_table_oid IS NULL THEN
      RAISE EXCEPTION
        'Required private operational table private.% is missing; migrations must be applied sequentially',
        v_table_name;
    END IF;

    SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity
      INTO v_owner, v_rls_enabled, v_force_rls
      FROM pg_class c
     WHERE c.oid = v_table_oid
       AND c.relkind = 'r';

    IF v_owner IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION
        'Refusing to harden private.% because expected owner postgres, found %',
        v_table_name, v_owner;
    END IF;

    SELECT count(*)
      INTO v_policy_count
      FROM pg_policy p
     WHERE p.polrelid = v_table_oid;

    IF v_policy_count <> 0 THEN
      RAISE EXCEPTION
        'Refusing to change private.% because % policy row(s) already exist; review manually',
        v_table_name, v_policy_count;
    END IF;

    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', v_table_oid);
    EXECUTE format(
      'REVOKE ALL ON TABLE %s FROM PUBLIC, anon, authenticated, service_role',
      v_table_oid
    );

    SELECT c.relrowsecurity, c.relforcerowsecurity
      INTO v_rls_enabled, v_force_rls
      FROM pg_class c
     WHERE c.oid = v_table_oid;

    IF v_rls_enabled IS DISTINCT FROM TRUE OR v_force_rls IS DISTINCT FROM FALSE THEN
      RAISE EXCEPTION
        'Unexpected RLS posture after hardening private.% (enabled %, forced %)',
        v_table_name, v_rls_enabled, v_force_rls;
    END IF;
  END LOOP;
END;
$private_rls_hardening$;

COMMIT;
