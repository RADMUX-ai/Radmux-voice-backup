-- RADMUX U0-2 least-privilege table ACL remediation.
-- Applied to project elsnfkftiyxutdcsswee as migration version 20261109012245.
-- Preserve authenticated CRUD while removing table privileges that bypass RLS.
BEGIN;

REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON ALL TABLES IN SCHEMA public
FROM authenticated;

COMMIT;
