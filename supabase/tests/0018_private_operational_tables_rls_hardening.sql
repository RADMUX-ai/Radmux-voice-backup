-- Verify private operational tables are protected by enabled RLS with no policies.
-- PostgreSQL table owners bypass RLS unless FORCE is enabled; all four tables
-- must remain postgres-owned so trusted SECURITY DEFINER workers keep operating.
BEGIN;

DO $private_rls_assertions$
DECLARE
  v_table_name TEXT;
  v_table_oid REGCLASS;
  v_owner TEXT;
  v_rls_enabled BOOLEAN;
  v_force_rls BOOLEAN;
  v_policy_count BIGINT;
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
      RAISE EXCEPTION 'Expected private.% to exist', v_table_name;
    END IF;

    SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity
      INTO v_owner, v_rls_enabled, v_force_rls
      FROM pg_class c
     WHERE c.oid = v_table_oid
       AND c.relkind = 'r';

    IF v_owner IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION 'private.% owner is %, expected postgres', v_table_name, v_owner;
    END IF;
    IF v_rls_enabled IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'RLS is not enabled on private.%', v_table_name;
    END IF;
    IF v_force_rls IS DISTINCT FROM FALSE THEN
      RAISE EXCEPTION 'FORCE RLS must remain disabled on private.%', v_table_name;
    END IF;

    SELECT count(*) INTO v_policy_count
      FROM pg_policy p
     WHERE p.polrelid = v_table_oid;
    IF v_policy_count <> 0 THEN
      RAISE EXCEPTION 'private.% unexpectedly has % policy row(s)', v_table_name, v_policy_count;
    END IF;

    IF has_table_privilege('anon', v_table_oid, 'SELECT')
       OR has_table_privilege('anon', v_table_oid, 'INSERT')
       OR has_table_privilege('anon', v_table_oid, 'UPDATE')
       OR has_table_privilege('anon', v_table_oid, 'DELETE') THEN
      RAISE EXCEPTION 'anon unexpectedly has direct table privileges on private.%', v_table_name;
    END IF;
    IF has_table_privilege('authenticated', v_table_oid, 'SELECT')
       OR has_table_privilege('authenticated', v_table_oid, 'INSERT')
       OR has_table_privilege('authenticated', v_table_oid, 'UPDATE')
       OR has_table_privilege('authenticated', v_table_oid, 'DELETE') THEN
      RAISE EXCEPTION 'authenticated unexpectedly has direct table privileges on private.%', v_table_name;
    END IF;
    IF has_table_privilege('service_role', v_table_oid, 'SELECT')
       OR has_table_privilege('service_role', v_table_oid, 'INSERT')
       OR has_table_privilege('service_role', v_table_oid, 'UPDATE')
       OR has_table_privilege('service_role', v_table_oid, 'DELETE') THEN
      RAISE EXCEPTION 'service_role unexpectedly has direct table privileges on private.%', v_table_name;
    END IF;
    IF NOT has_table_privilege('postgres', v_table_oid, 'SELECT') THEN
      RAISE EXCEPTION 'postgres owner unexpectedly lacks SELECT on private.%', v_table_name;
    END IF;
  END LOOP;
END;
$private_rls_assertions$;

ROLLBACK;
