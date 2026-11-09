-- RADMUX U0-2 future-table default ACL hardening for the application migration owner.
-- Applied to Supabase project elsnfkftiyxutdcsswee as migration version 20261109082213.
-- Makes the previously verified SQL Editor-only change reproducible from a clean reset.
BEGIN;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLES FROM authenticated;

COMMIT;
