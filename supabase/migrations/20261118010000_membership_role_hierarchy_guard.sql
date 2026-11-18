-- ============================================================================
-- RADMUX Phase 1.1 — Database-enforced Membership Role Hierarchy
--
-- RLS already blocks non-owners from assigning tenant_owner. This trigger
-- closes the remaining direct-PostgREST escalation path where a caller with
-- memberships.manage could assign tenant_admin (or another role above their
-- delegation scope) without going through the application repository.
--
-- service_role is intentionally allowed through this trigger because only
-- trusted server-side RPCs may use that credential. Those RPCs independently
-- verify the source tenant owner / invitation issuer and target role before
-- inserting the membership. Browser clients never receive service_role.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_membership_role_hierarchy()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_jwt_role TEXT;
  v_actor_app_user_id UUID;
  v_actor_role_name TEXT;
  v_target_role_name TEXT;
  v_role_allowed BOOLEAN := false;
BEGIN
  -- Do not re-check membership role on status/metadata-only updates.
  IF TG_OP = 'UPDATE'
     AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id
     AND NEW.app_user_id IS NOT DISTINCT FROM OLD.app_user_id
     AND NEW.role_id IS NOT DISTINCT FROM OLD.role_id THEN
    RETURN NEW;
  END IF;

  v_jwt_role := COALESCE(public.current_jwt_claims() ->> 'role', '');

  -- Trusted server-only RPCs use the service-role JWT and implement their own
  -- explicit actor/role checks inside the same PostgreSQL transaction.
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_expected_firebase_project() THEN
    RAISE EXCEPTION 'MEMBERSHIP_ROLE_ASSIGNMENT_REQUIRES_VERIFIED_FIREBASE_IDENTITY'
      USING ERRCODE = '42501';
  END IF;

  v_actor_app_user_id := private.current_app_user_id();
  IF v_actor_app_user_id IS NULL THEN
    RAISE EXCEPTION 'MEMBERSHIP_ROLE_ASSIGNMENT_ACTOR_NOT_FOUND'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.name
    INTO v_actor_role_name
  FROM public.memberships m
  JOIN public.roles r
    ON r.id = m.role_id
   AND r.tenant_id = m.tenant_id
  JOIN public.app_users u
    ON u.id = m.app_user_id
  WHERE m.tenant_id = NEW.tenant_id
    AND m.app_user_id = v_actor_app_user_id
    AND m.status = 'active'
    AND u.status = 'active'
  LIMIT 1;

  IF v_actor_role_name IS NULL THEN
    RAISE EXCEPTION 'MEMBERSHIP_ROLE_ASSIGNMENT_ACTOR_NOT_ACTIVE_IN_TENANT'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.name
    INTO v_target_role_name
  FROM public.roles r
  WHERE r.tenant_id = NEW.tenant_id
    AND r.id = NEW.role_id
  LIMIT 1;

  IF v_target_role_name IS NULL THEN
    RAISE EXCEPTION 'MEMBERSHIP_TARGET_ROLE_NOT_FOUND_IN_TENANT'
      USING ERRCODE = '42501';
  END IF;

  v_role_allowed :=
    (v_actor_role_name = 'tenant_owner'
      AND v_target_role_name IN (
        'tenant_owner', 'tenant_admin', 'sales_manager', 'operations_manager',
        'support_agent', 'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
      ))
    OR
    (v_actor_role_name = 'tenant_admin'
      AND v_target_role_name IN (
        'sales_manager', 'operations_manager', 'support_agent',
        'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
      ))
    OR
    (v_actor_role_name = 'sales_manager'
      AND v_target_role_name IN ('sales_agent', 'marketer', 'viewer'))
    OR
    (v_actor_role_name = 'operations_manager'
      AND v_target_role_name IN ('support_agent', 'viewer'));

  IF NOT COALESCE(v_role_allowed, false) THEN
    RAISE EXCEPTION 'MEMBERSHIP_ROLE_ASSIGNMENT_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.enforce_membership_role_hierarchy() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_membership_role_hierarchy()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_membership_role_hierarchy_guard ON public.memberships;
CREATE TRIGGER trg_membership_role_hierarchy_guard
  BEFORE INSERT OR UPDATE OF tenant_id, app_user_id, role_id
  ON public.memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_membership_role_hierarchy();

NOTIFY pgrst, 'reload schema';

COMMIT;
