-- RADMUX U0-2 anonymous function execution lockdown.
-- Applied to project elsnfkftiyxutdcsswee as migration version 20261109012332.
-- Revoke direct anon grants in the exposed public schema.
-- PUBLIC-inherited trigger entrypoints are separately handled by migration 0006.
BEGIN;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;

COMMIT;
