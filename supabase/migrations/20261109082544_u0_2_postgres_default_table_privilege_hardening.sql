-- RADMUX U0-2 postgres default-table privilege hardening.
-- Recorded in Supabase migration history as version 20261109082544.
-- This idempotently repeats migration 0007's table-default revoke and is kept
-- because this exact version was separately applied to the linked project.
BEGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLES FROM authenticated;
COMMIT;
