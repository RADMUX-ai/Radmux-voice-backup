-- RADMUX AI — Employer pilot registration atomicity and distributed abuse controls.
-- Additive only. All privileged operations are callable by service_role and execute
-- their multi-row state changes within one PostgreSQL transaction.
BEGIN;

CREATE TABLE IF NOT EXISTS private.business_registration_rate_limits (
  rate_limit_key_hash TEXT PRIMARY KEY CHECK (rate_limit_key_hash ~ '^[a-f0-9]{64}$'),
  window_started_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL CHECK (attempt_count > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE private.business_registration_rate_limits OWNER TO postgres;
ALTER TABLE private.business_registration_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_rate_limits FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_rate_limits_window_idx
  ON private.business_registration_rate_limits (window_started_at);

CREATE TABLE IF NOT EXISTS private.business_registration_idempotency (
  firebase_uid_hash TEXT NOT NULL CHECK (firebase_uid_hash ~ '^[a-f0-9]{64}
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid_hash, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

-- Privacy deletion is account-wide only when the worker has verified that no
-- other active portal/operator binding still needs this Firebase identity.
-- Business registration replay keys keep a one-way UID digest, and that digest
-- is removed only when Firebase deletion is actually permitted and completed.
CREATE OR REPLACE FUNCTION private.scrub_business_registration_idempotency_on_privacy_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $
DECLARE
  v_firebase_uid_hash TEXT;
BEGIN
  IF OLD.status IS DISTINCT FROM 'completed'
     AND NEW.status = 'completed'
     AND OLD.firebase_uid IS NOT NULL
     AND COALESCE(NEW.stage_checkpoints_json ->> 'firebaseDeleteAllowed', 'false') = 'true' THEN
    v_firebase_uid_hash := encode(
      pg_catalog.sha256(pg_catalog.convert_to(OLD.firebase_uid, 'UTF8')),
      'hex'
    );
    DELETE FROM private.business_registration_idempotency
     WHERE firebase_uid_hash = v_firebase_uid_hash;
  END IF;
  RETURN NEW;
END;
$;
ALTER FUNCTION private.scrub_business_registration_idempotency_on_privacy_completion() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.scrub_business_registration_idempotency_on_privacy_completion()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS privacy_completion_scrubs_business_registration_idempotency
  ON private.privacy_deletion_jobs;
CREATE TRIGGER privacy_completion_scrubs_business_registration_idempotency
AFTER UPDATE OF status ON private.privacy_deletion_jobs
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM 'completed' AND NEW.status = 'completed')
EXECUTE FUNCTION private.scrub_business_registration_idempotency_on_privacy_completion();


CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash IS NULL OR p_rate_limit_key_hash !~ '^[a-f0-9]{64}
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_firebase_uid_hash TEXT;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash IS NULL OR p_idempotency_key_hash !~ '^[a-f0-9]{64}
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Persist only a one-way UID digest; never retain the raw Firebase UID in this replay ledger.
  v_firebase_uid_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(p_firebase_uid, 'UTF8')), 'hex');

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || v_firebase_uid_hash || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid_hash = v_firebase_uid_hash
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid_hash, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (v_firebase_uid_hash, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash !~ '^[a-f0-9]{64}$'
     OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

     OR p_window_seconds IS NULL OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash !~ '^[a-f0-9]{64}$'
     OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

     OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash !~ '^[a-f0-9]{64}$'
     OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

     OR p_window_seconds IS NULL OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash !~ '^[a-f0-9]{64}$'
     OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash !~ '^[a-f0-9]{64}$'
     OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

     OR p_window_seconds IS NULL OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (firebase_uid, idempotency_key_hash)
);
ALTER TABLE private.business_registration_idempotency OWNER TO postgres;
ALTER TABLE private.business_registration_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.business_registration_idempotency FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS business_registration_idempotency_tenant_idx
  ON private.business_registration_idempotency (tenant_id);

CREATE OR REPLACE FUNCTION public.radmux_consume_business_registration_rate_limit(
  p_rate_limit_key_hash TEXT,
  p_window_seconds INTEGER DEFAULT 600,
  p_max_attempts INTEGER DEFAULT 8
)
RETURNS TABLE (allowed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_attempt_count INTEGER;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for business registration rate limits'
      USING ERRCODE = '42501';
  END IF;
  IF p_rate_limit_key_hash !~ '^[a-f0-9]{64}$'
     OR p_window_seconds < 60 OR p_window_seconds > 3600
     OR p_max_attempts < 1 OR p_max_attempts > 100 THEN
    RAISE EXCEPTION 'invalid business registration rate limit input'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.business_registration_rate_limits (
    rate_limit_key_hash, window_started_at, attempt_count, updated_at
  )
  VALUES (p_rate_limit_key_hash, v_now, 1, v_now)
  ON CONFLICT (rate_limit_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN v_now
          ELSE private.business_registration_rate_limits.window_started_at
        END,
        attempt_count = CASE
          WHEN private.business_registration_rate_limits.window_started_at
               <= v_now - make_interval(secs => p_window_seconds)
          THEN 1
          ELSE private.business_registration_rate_limits.attempt_count + 1
        END,
        updated_at = v_now
  RETURNING attempt_count INTO v_attempt_count;

  -- Bounded cleanup prevents unbounded accumulation without a separate scheduled worker.
  WITH expired AS (
    SELECT rate_limit_key_hash
      FROM private.business_registration_rate_limits
     WHERE window_started_at < v_now - interval '24 hours'
     ORDER BY window_started_at
     LIMIT 100
  )
  DELETE FROM private.business_registration_rate_limits r
   USING expired e
   WHERE r.rate_limit_key_hash = e.rate_limit_key_hash
     AND r.rate_limit_key_hash <> p_rate_limit_key_hash;

  RETURN QUERY SELECT (v_attempt_count <= p_max_attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_consume_business_registration_rate_limit(TEXT,INTEGER,INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_create_tenant_with_owner_idempotent(
  p_firebase_uid TEXT,
  p_idempotency_key_hash TEXT,
  p_request_hash TEXT,
  p_tenant_id UUID,
  p_name TEXT,
  p_slug TEXT,
  p_primary_domain TEXT,
  p_app_user_id UUID,
  p_plan_code TEXT,
  p_ai_runs_limit INTEGER,
  p_voice_minutes_limit INTEGER,
  p_knowledge_docs_limit INTEGER,
  p_seats_limit INTEGER,
  p_settings_json JSONB,
  p_verified_email TEXT,
  p_owner_full_name TEXT
)
RETURNS TABLE (
  tenant_json JSONB,
  owner_membership_json JSONB,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_existing private.business_registration_idempotency%ROWTYPE;
  v_tenant_json JSONB;
  v_owner_json JSONB;
  v_tenant_id UUID;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for self-serve business registration'
      USING ERRCODE = '42501';
  END IF;
  IF btrim(COALESCE(p_firebase_uid, '')) = ''
     OR p_idempotency_key_hash !~ '^[a-f0-9]{64}$'
     OR p_request_hash !~ '^[a-f0-9]{64}$'
     OR p_tenant_id IS NULL OR p_app_user_id IS NULL
     OR btrim(COALESCE(p_verified_email, '')) = ''
     OR btrim(COALESCE(p_owner_full_name, '')) = ''
     OR btrim(COALESCE(p_slug, '')) = ''
     OR jsonb_typeof(COALESCE(p_settings_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid business registration input' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key retries and same-slug concurrent registrations.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:key:' || p_firebase_uid || ':' || p_idempotency_key_hash, 0)
  );
  PERFORM pg_advisory_xact_lock(
    hashtextextended('radmux:business-registration:slug:' || lower(btrim(p_slug)), 0)
  );

  SELECT *
    INTO v_existing
    FROM private.business_registration_idempotency
   WHERE firebase_uid = p_firebase_uid
     AND idempotency_key_hash = p_idempotency_key_hash
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
    v_tenant_id := v_existing.tenant_id;
    SELECT jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'slug', t.slug,
      'status', t.status,
      'plan_id', ts.plan_code,
      'primary_domain', t.primary_domain,
      'domain_verified_at', t.domain_verified_at,
      'display_name_fa', s.settings_json ->> 'displayNameFa',
      'support_phone', s.settings_json ->> 'supportPhone',
      'support_email', s.settings_json ->> 'supportEmail',
      'working_hours_fa', s.settings_json ->> 'workingHoursFa',
      'created_at', t.created_at,
      'updated_at', t.updated_at
    )
      INTO v_tenant_json
      FROM public.tenants t
      LEFT JOIN public.tenant_settings s ON s.tenant_id = t.id
      LEFT JOIN public.tenant_subscriptions ts ON ts.tenant_id = t.id
     WHERE t.id = v_tenant_id;

    SELECT jsonb_build_object(
      'appUserId', m.app_user_id,
      'email', p_verified_email,
      'displayName', p_owner_full_name,
      'roleSlug', r.name,
      'status', m.status
    )
      INTO v_owner_json
      FROM public.memberships m
      JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
     WHERE m.tenant_id = v_tenant_id
       AND m.app_user_id = p_app_user_id
       AND m.status = 'active'
       AND r.name = 'tenant_owner'
     LIMIT 1;

    IF v_tenant_json IS NULL OR v_owner_json IS NULL THEN
      RAISE EXCEPTION 'IDEMPOTENCY_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_tenant_json, v_owner_json, true;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenants t WHERE lower(t.slug) = lower(btrim(p_slug))
  ) THEN
    RAISE EXCEPTION 'TENANT_SLUG_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.tenant_json
    INTO v_tenant_json
    FROM public.radmux_create_tenant_with_owner(
      p_tenant_id,
      p_name,
      p_slug,
      p_primary_domain,
      p_app_user_id,
      p_plan_code,
      p_ai_runs_limit,
      p_voice_minutes_limit,
      p_knowledge_docs_limit,
      p_seats_limit,
      p_settings_json
    ) AS p;

  IF v_tenant_json IS NULL OR v_tenant_json ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'TENANT_PROVISIONING_FAILED' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := (v_tenant_json ->> 'id')::uuid;
  INSERT INTO private.business_registration_idempotency (
    firebase_uid, idempotency_key_hash, request_hash, tenant_id
  )
  VALUES (p_firebase_uid, p_idempotency_key_hash, p_request_hash, v_tenant_id);

  SELECT jsonb_build_object(
    'appUserId', m.app_user_id,
    'email', p_verified_email,
    'displayName', p_owner_full_name,
    'roleSlug', r.name,
    'status', m.status
  )
    INTO v_owner_json
    FROM public.memberships m
    JOIN public.roles r ON r.id = m.role_id AND r.tenant_id = m.tenant_id
   WHERE m.tenant_id = v_tenant_id
     AND m.app_user_id = p_app_user_id
     AND m.status = 'active'
     AND r.name = 'tenant_owner'
   LIMIT 1;

  IF v_owner_json IS NULL THEN
    RAISE EXCEPTION 'TENANT_OWNER_MEMBERSHIP_MISSING' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_tenant_json, v_owner_json, false;
END;
$$;
REVOKE ALL ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_create_tenant_with_owner_idempotent(TEXT,TEXT,TEXT,UUID,TEXT,TEXT,TEXT,UUID,TEXT,INTEGER,INTEGER,INTEGER,INTEGER,JSONB,TEXT,TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_customer_portal_account(
  p_tenant_id UUID,
  p_claim_token_hash TEXT,
  p_firebase_uid TEXT,
  p_email TEXT,
  p_email_verified BOOLEAN,
  p_full_name TEXT,
  p_company_name TEXT,
  p_phone TEXT
)
RETURNS TABLE (portal_account_json JSONB, customer_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_invitation public.customer_claim_invitations%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.customer_portal_accounts%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for CRM customer claims' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_claim_token_hash !~ '^[a-f0-9]{64}$'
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
    lower(btrim(p_email)), COALESCE(p_email_verified, false),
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
$$;
REVOKE ALL ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_customer_portal_account(UUID,TEXT,TEXT,TEXT,BOOLEAN,TEXT,TEXT,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
