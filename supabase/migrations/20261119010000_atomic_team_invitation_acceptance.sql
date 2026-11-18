-- ============================================================================
-- RADMUX AI Phase 1.2 — Atomic, single-use team invitation acceptance
-- API verifies Firebase email_verified before calling this service-only RPC.
-- Identity + membership + invitation + audit are one transaction.
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.radmux_accept_team_invitation(
  p_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_display_name TEXT
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role TEXT;
  v_inv public.team_invitations%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_existing_email_user public.app_users%ROWTYPE;
  v_role_id UUID;
  v_role_title TEXT;
  v_membership public.memberships%ROWTYPE;
  v_tenant_slug TEXT;
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_display_name TEXT := btrim(COALESCE(p_display_name, ''));
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for invitation acceptance'
      USING ERRCODE = '42501';
  END IF;

  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
     OR p_firebase_uid IS NULL OR btrim(p_firebase_uid) = ''
     OR char_length(btrim(p_firebase_uid)) > 128
     OR v_email = '' OR char_length(v_email) > 320 OR position('@' in v_email) < 2
     OR char_length(v_display_name) > 200 THEN
    RAISE EXCEPTION 'invalid invitation acceptance input'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize separate invitations for the same email.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_email, 0));

  SELECT * INTO v_inv
    FROM public.team_invitations
   WHERE token_hash = p_token_hash
   FOR UPDATE;

  IF NOT FOUND OR v_inv.status <> 'pending' OR v_inv.expires_at <= v_now THEN
    RAISE EXCEPTION 'invitation is invalid, expired, or already used'
      USING ERRCODE = 'P0001';
  END IF;

  IF lower(btrim(v_inv.email)) <> v_email THEN
    RAISE EXCEPTION 'invitation email does not match verified Firebase email'
      USING ERRCODE = '42501';
  END IF;

  IF v_inv.role_name NOT IN (
    'tenant_admin', 'sales_manager', 'operations_manager',
    'support_agent', 'sales_agent', 'ai_supervisor', 'marketer', 'viewer'
  ) THEN
    RAISE EXCEPTION 'invitation contains a forbidden role'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.id, r.description INTO v_role_id, v_role_title
    FROM public.roles r
   WHERE r.tenant_id = v_inv.tenant_id
     AND r.name = v_inv.role_name
     AND r.is_system = true
   LIMIT 1;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'invitation role is not provisioned for this tenant'
      USING ERRCODE = '22023';
  END IF;

  v_display_name := COALESCE(NULLIF(v_display_name, ''), NULLIF(btrim(v_inv.full_name), ''), 'همکار جدید');

  SELECT * INTO v_user
    FROM public.app_users u
   WHERE u.firebase_uid = btrim(p_firebase_uid)
   FOR UPDATE;

  IF NOT FOUND THEN
    SELECT * INTO v_existing_email_user
      FROM public.app_users u
     WHERE lower(u.email) = v_email
     LIMIT 1
     FOR UPDATE;

    IF FOUND AND v_existing_email_user.firebase_uid <> btrim(p_firebase_uid) THEN
      RAISE EXCEPTION 'verified email is already linked to a different Firebase identity'
        USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.app_users (
      firebase_uid, email, display_name, status, last_seen_at
    )
    VALUES (
      btrim(p_firebase_uid), v_email, v_display_name, 'active', v_now
    )
    RETURNING * INTO v_user;
  ELSE
    IF v_user.email IS NOT NULL AND lower(v_user.email) <> v_email THEN
      RAISE EXCEPTION 'Firebase identity email does not match invitation email'
        USING ERRCODE = '42501';
    END IF;

    UPDATE public.app_users
       SET email = v_email,
           display_name = v_display_name,
           status = 'active',
           last_seen_at = v_now,
           updated_at = v_now
     WHERE id = v_user.id
     RETURNING * INTO v_user;
  END IF;

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (v_inv.tenant_id, v_user.id, v_role_id, 'active')
  ON CONFLICT (tenant_id, app_user_id) DO UPDATE
    SET role_id = EXCLUDED.role_id,
        status = 'active',
        updated_at = v_now
  RETURNING * INTO v_membership;

  UPDATE public.team_invitations
     SET status = 'accepted',
         accepted_by_user_id = v_user.id,
         accepted_at = v_now,
         updated_at = v_now
   WHERE id = v_inv.id;

  INSERT INTO public.audit_logs (
    tenant_id, actor_type, actor_id, action, resource_type, resource_id, metadata_redacted
  )
  VALUES (
    v_inv.tenant_id, 'user', v_user.id, 'team.invitation.accepted',
    'team_invitations', v_inv.id::text,
    jsonb_build_object('roleName', v_inv.role_name, 'invitationId', v_inv.id)
  );

  SELECT t.slug INTO v_tenant_slug
    FROM public.tenants t
   WHERE t.id = v_inv.tenant_id;

  RETURN QUERY
  SELECT jsonb_build_object(
    'invitation', jsonb_build_object(
      'id', v_inv.id,
      'tenant_id', v_inv.tenant_id,
      'email', v_inv.email,
      'full_name', v_inv.full_name,
      'role_name', v_inv.role_name,
      'department_fa', v_inv.department_fa,
      'status', 'accepted',
      'invited_by_name', v_inv.invited_by_name,
      'accepted_by_user_id', v_user.id,
      'accepted_at', v_now,
      'expires_at', v_inv.expires_at,
      'created_at', v_inv.created_at
    ),
    'member', jsonb_build_object(
      'id', v_membership.id,
      'tenant_id', v_membership.tenant_id,
      'full_name', v_user.display_name,
      'email', v_user.email,
      'role_name', v_inv.role_name,
      'role_title_fa', COALESCE(v_role_title, v_inv.role_name),
      'department_fa', COALESCE(v_inv.department_fa, 'پشتیبانی و فروش'),
      'status', 'active'
    ),
    'tenant_slug', v_tenant_slug
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_accept_team_invitation(TEXT,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_accept_team_invitation(TEXT,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
