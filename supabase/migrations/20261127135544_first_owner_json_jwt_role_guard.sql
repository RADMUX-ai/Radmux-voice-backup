-- ============================================================================
-- RADMUX AI — Corrective migration for first tenant-owner provisioning.
-- Read the PostgREST JSON JWT claims GUC as well as the legacy per-claim GUC.
-- Preserve the service_role-only EXECUTE ACL and the atomic owner + audit RPC.
--
-- The browser never receives the operator secret or Supabase service-role key.
-- The API first verifies a Firebase ID token (including email_verified=true),
-- then this function atomically creates the first owner membership and audit row.
-- Existing owner memberships are never elevated or silently reactivated.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.radmux_provision_initial_tenant_owner(
  p_tenant_id UUID,
  p_app_user_id UUID,
  p_role_id UUID,
  p_firebase_uid TEXT,
  p_verified_email TEXT,
  p_operator_id TEXT,
  p_reason TEXT,
  p_now TIMESTAMPTZ DEFAULT now()
)
RETURNS TABLE (
  id UUID,
  tenant_id UUID,
  app_user_id UUID,
  role_id UUID,
  status TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_now TIMESTAMPTZ := COALESCE(p_now, now());
  v_tenant_id UUID;
  v_user_id UUID;
  v_role_id UUID;
  v_existing_membership_id UUID;
  v_existing_role_name TEXT;
  v_existing_status TEXT;
  v_membership_id UUID;
  v_active_owner_count BIGINT;
  v_inserted BOOLEAN := false;
  v_audit_request_id TEXT;
  v_request_role TEXT;
BEGIN
  -- PostgREST exposes claims as a JSON object in request.jwt.claims.
  -- Keep the legacy per-claim setting as a compatibility fallback. The
  -- function ACL below remains the primary boundary: only service_role may EXECUTE.
  v_request_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );

  IF v_request_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FIRST_OWNER_SERVICE_ROLE_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  IF p_tenant_id IS NULL OR p_app_user_id IS NULL OR p_role_id IS NULL THEN
    RAISE EXCEPTION 'FIRST_OWNER_REQUIRED_IDS_MISSING'
      USING ERRCODE = '22023';
  END IF;

  IF p_firebase_uid IS NULL OR btrim(p_firebase_uid) = ''
     OR char_length(p_firebase_uid) > 128
     OR p_verified_email IS NULL
     OR position('@' IN btrim(p_verified_email)) < 2 THEN
    RAISE EXCEPTION 'FIRST_OWNER_VERIFIED_IDENTITY_INVALID'
      USING ERRCODE = '22023';
  END IF;

  IF p_operator_id IS NULL OR btrim(p_operator_id) = ''
     OR char_length(p_operator_id) > 120
     OR p_reason IS NULL OR btrim(p_reason) = ''
     OR char_length(p_reason) > 500 THEN
    RAISE EXCEPTION 'FIRST_OWNER_OPERATOR_CONTEXT_INVALID'
      USING ERRCODE = '22023';
  END IF;

  -- Serializes all initial-owner attempts for this tenant across API instances.
  SELECT t.id
    INTO v_tenant_id
    FROM public.tenants AS t
   WHERE t.id = p_tenant_id
     AND t.status = 'active'
   FOR UPDATE;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'TENANT_NOT_FOUND_OR_INACTIVE'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT u.id
    INTO v_user_id
    FROM public.app_users AS u
   WHERE u.id = p_app_user_id
     AND u.status = 'active'
     AND u.firebase_uid = p_firebase_uid
     AND lower(btrim(COALESCE(u.email, ''))) = lower(btrim(p_verified_email));

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'OWNER_APP_USER_NOT_BOOTSTRAPPED_OR_IDENTITY_MISMATCH'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT r.id
    INTO v_role_id
    FROM public.roles AS r
   WHERE r.id = p_role_id
     AND r.tenant_id = v_tenant_id
     AND r.name = 'tenant_owner'
     AND r.is_system = true;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'CANONICAL_TENANT_OWNER_ROLE_NOT_FOUND'
      USING ERRCODE = 'P0002';
  END IF;

  -- Same-user retries are idempotent. Any existing non-owner or inactive
  -- membership is a hard stop; this endpoint never elevates or reactivates.
  SELECT m.id, r.name, m.status
    INTO v_existing_membership_id, v_existing_role_name, v_existing_status
    FROM public.memberships AS m
    JOIN public.roles AS r
      ON r.tenant_id = m.tenant_id
     AND r.id = m.role_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = v_user_id
   FOR UPDATE OF m;

  SELECT count(*)::BIGINT
    INTO v_active_owner_count
    FROM public.memberships AS m
    JOIN public.roles AS r
      ON r.tenant_id = m.tenant_id
     AND r.id = m.role_id
   WHERE m.tenant_id = v_tenant_id
     AND r.name = 'tenant_owner'
     AND m.status = 'active';

  IF v_existing_membership_id IS NOT NULL THEN
    IF v_existing_role_name <> 'tenant_owner' THEN
      RAISE EXCEPTION 'EXISTING_NON_OWNER_MEMBERSHIP'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing_status <> 'active' THEN
      RAISE EXCEPTION 'EXISTING_INACTIVE_OWNER_MEMBERSHIP'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_active_owner_count <> 1 THEN
      RAISE EXCEPTION 'TENANT_OWNER_STATE_INCONSISTENT'
        USING ERRCODE = 'P0001';
    END IF;

    v_membership_id := v_existing_membership_id;
  ELSE
    IF v_active_owner_count <> 0 THEN
      RAISE EXCEPTION 'TENANT_ALREADY_HAS_ACTIVE_OWNER'
        USING ERRCODE = 'P0001';
    END IF;

    -- Refuse silent elevation of any pre-existing membership, even if it is
    -- currently suspended/revoked and therefore absent from the active count.
    IF EXISTS (
      SELECT 1
        FROM public.memberships AS m
       WHERE m.tenant_id = v_tenant_id
         AND m.app_user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'EXISTING_MEMBERSHIP_REQUIRES_MANUAL_REVIEW'
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.memberships (
      tenant_id, app_user_id, role_id, status, created_at, updated_at
    )
    VALUES (
      v_tenant_id, v_user_id, v_role_id, 'active', v_now, v_now
    )
    RETURNING memberships.id INTO v_membership_id;

    v_inserted := true;
  END IF;

  -- Membership and audit are committed in the same database transaction.
  -- Same-owner retries repair a missing audit row without creating duplicates.
  IF NOT EXISTS (
    SELECT 1
      FROM public.audit_logs AS a
     WHERE a.tenant_id = v_tenant_id
       AND a.action = 'tenant.owner.initial_provision'
       AND a.resource_type = 'memberships'
       AND a.resource_id = v_membership_id::TEXT
  ) THEN
    v_audit_request_id := 'owner-api-' || left(replace(pg_catalog.gen_random_uuid()::TEXT, '-', ''), 24);
    INSERT INTO public.audit_logs (
      tenant_id,
      actor_type,
      actor_id,
      action,
      resource_type,
      resource_id,
      request_id,
      metadata_redacted,
      created_at
    )
    VALUES (
      v_tenant_id,
      'system',
      NULL,
      'tenant.owner.initial_provision',
      'memberships',
      v_membership_id::TEXT,
      v_audit_request_id,
      pg_catalog.jsonb_build_object(
        'provisioning_method', 'privileged_operator_api',
        'operator_id', btrim(p_operator_id),
        'reason', btrim(p_reason),
        'firebase_uid_verified', true,
        'owner_email_verified', true,
        'role', 'tenant_owner',
        'membership_created', v_inserted
      ),
      v_now
    );
  END IF;

  RETURN QUERY
  SELECT m.id, m.tenant_id, m.app_user_id, m.role_id, m.status,
         m.created_at, m.updated_at
    FROM public.memberships AS m
   WHERE m.id = v_membership_id
     AND m.tenant_id = v_tenant_id
     AND m.app_user_id = v_user_id
     AND m.role_id = v_role_id
     AND m.status = 'active';
END;
$function$;

REVOKE ALL ON FUNCTION public.radmux_provision_initial_tenant_owner(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.radmux_provision_initial_tenant_owner(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ
) TO service_role;

COMMENT ON FUNCTION public.radmux_provision_initial_tenant_owner(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ
) IS
  'Atomically provisions the sole initial tenant_owner and its audit record. Server-only, service_role EXECUTE only, Firebase identity must be verified by the API before invocation.';

COMMIT;
