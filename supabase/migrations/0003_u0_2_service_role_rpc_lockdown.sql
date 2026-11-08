-- U0-2 least-privilege follow-up.
-- No API role (including service_role) should execute trigger entrypoints directly.
-- Trigger invocation remains controlled by table privileges and PostgreSQL trigger ownership.

BEGIN;

REVOKE USAGE ON SCHEMA private FROM service_role;

REVOKE ALL ON FUNCTION private.expected_firebase_project_id() FROM service_role;
REVOKE ALL ON FUNCTION private.current_app_user_id() FROM service_role;
REVOKE ALL ON FUNCTION private.is_active_tenant_member(UUID) FROM service_role;
REVOKE ALL ON FUNCTION private.has_tenant_role(UUID, TEXT[]) FROM service_role;
REVOKE ALL ON FUNCTION private.has_tenant_permission(UUID, TEXT) FROM service_role;

REVOKE ALL ON FUNCTION public.bootstrap_new_tenant_defaults() FROM service_role;
REVOKE ALL ON FUNCTION public.enforce_app_users_security() FROM service_role;
REVOKE ALL ON FUNCTION public.enforce_roles_security() FROM service_role;
REVOKE ALL ON FUNCTION public.enforce_role_permissions_security() FROM service_role;
REVOKE ALL ON FUNCTION public.enforce_memberships_security() FROM service_role;
REVOKE ALL ON FUNCTION public.prevent_audit_logs_mutation() FROM service_role;

COMMIT;
