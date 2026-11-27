-- Require a Firebase-verified email before a one-time CRM Claim Token
-- can associate a customer record with a Customer Portal account.
-- The security-definer function remains callable by service_role only.

BEGIN;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id uuid,
  p_claim_token_hash text,
  p_firebase_uid text,
  p_email text,
  p_email_verified boolean,
  p_full_name text,
  p_company_name text,
  p_phone text
)
RETURNS TABLE(portal_account_json jsonb, customer_json jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
DECLARE
  v_role text;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );

  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;

  IF p_email_verified IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'EMAIL_VERIFICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_tenant_id IS NULL
     OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
     OR btrim(COALESCE(p_firebase_uid, '')) = ''
     OR btrim(COALESCE(p_email, '')) = '' THEN
    RAISE EXCEPTION 'invalid customer claim input' USING ERRCODE = '22023';
  END IF;

  SELECT i.*
    INTO v_invitation
    FROM public.customer_claim_invitations i
   WHERE i.tenant_id = p_tenant_id
     AND i.claim_token_hash = p_claim_token_hash
     AND i.status = 'pending'
     AND i.expires_at > v_now
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_CUSTOMER_CLAIM_TOKEN' USING ERRCODE = 'P0001';
  END IF;

  IF v_invitation.invited_email IS NOT NULL
     AND lower(v_invitation.invited_email) IS DISTINCT FROM lower(btrim(p_email)) THEN
    RAISE EXCEPTION 'CLAIM_TOKEN_EMAIL_MISMATCH' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.*
    INTO v_customer
    FROM public.customers c
   WHERE c.id = v_invitation.customer_id
     AND c.tenant_id = p_tenant_id
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  SELECT a.*
    INTO v_account
    FROM public.customer_portal_accounts a
   WHERE a.tenant_id = p_tenant_id
     AND a.customer_id = v_customer.id
   LIMIT 1
   FOR UPDATE;

  IF FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_CLAIM_ALREADY_USED' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.customer_claim_invitations
     SET status = 'redeemed',
         redeemed_by_firebase_uid = p_firebase_uid,
         redeemed_at = v_now
   WHERE id = v_invitation.id
     AND tenant_id = p_tenant_id
     AND status = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_CUSTOMER_CLAIM_TOKEN' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.customer_portal_accounts (
    id, tenant_id, customer_id, firebase_uid, email, email_verified,
    full_name, company_name, phone, status, recording_consent, privacy_consent,
    consent_preferences_json, consent_version, consent_source, last_login_at,
    last_seen_at, created_at, updated_at
  )
  VALUES (
    gen_random_uuid(), p_tenant_id, v_customer.id, p_firebase_uid,
    lower(btrim(p_email)), true,
    NULLIF(btrim(COALESCE(p_full_name, '')), ''),
    NULLIF(btrim(COALESCE(p_company_name, '')), ''),
    NULLIF(btrim(COALESCE(p_phone, '')), ''),
    'active', false, false,
    '{"aiConversationStorage":false,"voiceTranscriptStorage":false,"marketingFollowup":false}'::jsonb,
    'v1.0', 'crm_claim_token', v_now, v_now, v_now, v_now
  )
  RETURNING * INTO v_account;

  RETURN QUERY SELECT to_jsonb(v_account), to_jsonb(v_customer);
END;
$function$;

REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(
  uuid, text, text, text, boolean, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(
  uuid, text, text, text, boolean, text, text, text
) TO service_role;

COMMIT;
