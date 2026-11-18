-- Atomic invitation acceptance behavioral test. All fixtures roll back.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '33333333-3333-4333-8333-333333333333';
  v_invite UUID := '33333333-3333-4333-8333-333333333334';
  v_wrong_invite UUID := '33333333-3333-4333-8333-333333333335';
  v_result JSONB;
  v_membership_id UUID;
  v_membership_count INTEGER;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Atomic invitation test', 'atomic-invite-test', 'active');

  INSERT INTO public.team_invitations (
    id, tenant_id, email, full_name, role_name, department_fa, token_hash, status, expires_at
  )
  VALUES
    (v_invite, v_tenant, 'atomic-invite@example.test', 'Atomic Invite User', 'support_agent',
     'پشتیبانی', repeat('a', 64), 'pending', now() + interval '1 day'),
    (v_wrong_invite, v_tenant, 'different@example.test', 'Wrong Email', 'viewer',
     'پشتیبانی', repeat('b', 64), 'pending', now() + interval '1 day');

  SELECT result_json INTO v_result
    FROM public.radmux_accept_team_invitation(
      repeat('a', 64), 'fb-atomic-invite-user', 'atomic-invite@example.test', 'Atomic Invite User'
    );

  v_membership_id := (v_result -> 'member' ->> 'id')::uuid;
  IF v_result -> 'invitation' ->> 'status' <> 'accepted'
     OR v_result -> 'member' ->> 'role_name' <> 'support_agent'
     OR v_result ->> 'tenant_slug' <> 'atomic-invite-test' THEN
    RAISE EXCEPTION 'TEST_FAILURE: atomic invitation RPC returned an invalid result';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.team_invitations
    WHERE id = v_invite AND status = 'accepted' AND accepted_by_user_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: invitation was not atomically marked accepted';
  END IF;

  SELECT count(*) INTO v_membership_count
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant AND m.id = v_membership_id
     AND m.status = 'active' AND r.name = 'support_agent';
  IF v_membership_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected exactly one active membership';
  END IF;

  BEGIN
    PERFORM * FROM public.radmux_accept_team_invitation(
      repeat('a', 64), 'fb-atomic-invite-user', 'atomic-invite@example.test', 'Atomic Invite User'
    );
    RAISE EXCEPTION 'TEST_FAILURE: accepted invitation replay unexpectedly succeeded'
      USING ERRCODE = 'P0002';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    NULL;
  END;

  BEGIN
    PERFORM * FROM public.radmux_accept_team_invitation(
      repeat('b', 64), 'fb-wrong-email-user', 'wrong-email@example.test', 'Wrong Email'
    );
    RAISE EXCEPTION 'TEST_FAILURE: mismatched invitation email unexpectedly succeeded'
      USING ERRCODE = 'P0002';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.app_users WHERE firebase_uid = 'fb-wrong-email-user') THEN
    RAISE EXCEPTION 'TEST_FAILURE: mismatched email created an app user';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE tenant_id = v_tenant AND action = 'team.invitation.accepted'
      AND resource_id = v_invite::text
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: invitation acceptance audit log is missing';
  END IF;
END;
$$;
ROLLBACK;
