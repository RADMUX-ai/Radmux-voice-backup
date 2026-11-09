-- RADMUX U0-2 trigger-only function execution lockdown.
-- Applied to project elsnfkftiyxutdcsswee as migration version 20261109074515.
-- Trigger functions remain attached; API roles do not need direct EXECUTE.
BEGIN;

REVOKE ALL PRIVILEGES ON FUNCTION public.prevent_ledger_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES ON FUNCTION public.set_updated_at_timestamp()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
