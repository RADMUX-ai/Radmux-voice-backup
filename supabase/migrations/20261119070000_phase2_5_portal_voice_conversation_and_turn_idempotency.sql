-- ============================================================================
-- RADMUX AI Phase 2.5 Closure — Atomic Portal Voice Conversation Binding &
-- Durable Voice-Turn Idempotency (Additive Only)
--
-- Invariants preserved:
--   - Zero edits to any of the 21 prior sequential migrations.
--   - Preserves the 41-public-table invariant (new table lives strictly in `private`).
--   - All new RPCs are service_role-only SECURITY DEFINER with hardened search_path.
--   - Privacy deletion completion scrubs `private.voice_turn_idempotency` rows for
--     redacted voice sessions so zero spoken-turn PII survives after erasure.
-- ============================================================================
BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Durable Tenant-and-Session-Scoped Voice Turn Idempotency Table (private)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.voice_turn_idempotency (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  voice_session_id UUID NOT NULL REFERENCES public.voice_sessions(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL CHECK (btrim(idempotency_key) <> ''),
  request_hash TEXT NOT NULL CHECK (btrim(request_hash) <> ''),
  status TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed')),
  lease_token TEXT,
  lease_expires_at TIMESTAMPTZ,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (tenant_id, voice_session_id, idempotency_key)
);

ALTER TABLE private.voice_turn_idempotency OWNER TO postgres;
REVOKE ALL ON TABLE private.voice_turn_idempotency FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS voice_turn_idempotency_session_idx
  ON private.voice_turn_idempotency (tenant_id, voice_session_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Atomic Portal Voice Session + Canonical Conversation Start RPC
--    Atomically creates ONE canonical conversation (when p_conversation_id IS NULL),
--    links the voice_session to that conversation, and binds the quota reservation
--    under public.tenant_subscriptions FOR UPDATE so retries & concurrent calls
--    converge on the EXACT original conversation_id and voice_session.id.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_start_portal_voice_session_idempotent(
  p_tenant_id UUID,
  p_customer_id UUID,
  p_portal_account_id UUID,
  p_firebase_uid TEXT,
  p_idempotency_key TEXT,
  p_request_hash TEXT,
  p_ttl_seconds INTEGER DEFAULT 180,
  p_customer_name TEXT DEFAULT 'مشتری تماس صوتی',
  p_customer_company TEXT DEFAULT NULL,
  p_customer_phone TEXT DEFAULT '09120000000',
  p_customer_email TEXT DEFAULT NULL,
  p_conversation_id UUID DEFAULT NULL,
  p_connection_mode TEXT DEFAULT 'live_webrtc',
  p_initial_transcript JSONB DEFAULT '[]'::jsonb,
  p_session_id UUID DEFAULT NULL
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_sub public.tenant_subscriptions%ROWTYPE;
  v_existing private.quota_reservations%ROWTYPE;
  v_created_res private.quota_reservations%ROWTYPE;
  v_session public.voice_sessions%ROWTYPE;
  v_conv_id UUID;
  v_conv_created BOOLEAN := false;
  v_used NUMERIC := 0;
  v_reserved NUMERIC := 0;
  v_limit NUMERIC := 0;
  v_ttl INTEGER := GREATEST(30, LEAST(COALESCE(p_ttl_seconds, 180), 3600));
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_req_hash TEXT := NULLIF(left(btrim(COALESCE(p_request_hash, '')), 128), '');
  v_session_id UUID := COALESCE(p_session_id, gen_random_uuid());
  v_customer_name TEXT := COALESCE(NULLIF(btrim(p_customer_name), ''), 'مشتری تماس صوتی');
  v_customer_phone TEXT := COALESCE(NULLIF(btrim(p_customer_phone), ''), '09120000000');
  v_conn_mode TEXT := CASE
    WHEN p_connection_mode IN ('live_webrtc', 'live_ephemeral_session', 'live_server_relay', 'partial_text_relay', 'unconfigured')
      THEN p_connection_mode
    ELSE 'live_webrtc'
  END;
  v_opening_message TEXT := 'شروع مکالمه صوتی زنده با دستیار هوشمند';
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to start idempotent portal voice sessions'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_customer_id IS NULL OR p_portal_account_id IS NULL
     OR v_idem = '' OR v_req_hash IS NULL THEN
    RAISE EXCEPTION 'tenant_id, customer_id, portal_account_id, idempotency_key, and request_hash are required'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize all concurrent portal voice starts & quota checks for this tenant.
  -- Subscription state is validated fail-closed BEFORE replay so canceled/expired
  -- subscriptions cannot bypass billing enforcement on retry.
  SELECT * INTO v_sub
    FROM public.tenant_subscriptions s
   WHERE s.tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED' USING ERRCODE = 'P0001';
  END IF;
  IF v_sub.status NOT IN ('active', 'trialing', 'past_due') THEN
    RAISE EXCEPTION 'SUBSCRIPTION_INACTIVE' USING ERRCODE = 'P0001';
  END IF;
  IF v_sub.current_period_end <= v_sub.current_period_start THEN
    RAISE EXCEPTION 'SUBSCRIPTION_PERIOD_INVALID' USING ERRCODE = 'P0001';
  END IF;
  IF now() >= v_sub.current_period_end THEN
    RAISE EXCEPTION 'SUBSCRIPTION_PERIOD_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  -- Verify strict customer + portal account ownership in this tenant.
  IF NOT EXISTS (
    SELECT 1
      FROM public.customer_portal_accounts cpa
     WHERE cpa.id = p_portal_account_id
       AND cpa.tenant_id = p_tenant_id
       AND cpa.customer_id = p_customer_id
       AND cpa.status <> 'suspended'
  ) THEN
    RAISE EXCEPTION 'CUSTOMER_OWNERSHIP_VIOLATION:portal_account_mismatch'
      USING ERRCODE = '42501';
  END IF;

  -- If an explicit conversation_id was supplied, verify it belongs to (tenant_id, customer_id).
  IF p_conversation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.conversations c
       WHERE c.id = p_conversation_id
         AND c.tenant_id = p_tenant_id
         AND c.customer_id = p_customer_id
    ) THEN
      RAISE EXCEPTION 'CUSTOMER_OWNERSHIP_VIOLATION:conversation_not_owned'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Reclaim expired reservations first so expired keys fail closed.
  UPDATE private.quota_reservations
     SET status = 'expired',
         release_reason = COALESCE(release_reason, 'ttl_expired'),
         updated_at = now()
   WHERE tenant_id = p_tenant_id
     AND metric = 'voice_minutes'
     AND status = 'reserved'
     AND expires_at <= now();

  -- Check durable idempotency binding BEFORE creating any conversation or voice session.
  SELECT * INTO v_existing
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = 'voice_minutes'
     AND r.idempotency_key = v_idem
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.reserved_amount <> 1
       OR (v_req_hash IS DISTINCT FROM v_existing.request_hash) THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT:payload_or_amount_mismatch'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.status = 'expired' THEN
      RAISE EXCEPTION 'RESERVATION_EXPIRED:idempotency_key_expired'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.status = 'released' THEN
      RAISE EXCEPTION 'RESERVATION_INACTIVE:idempotency_key_released'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.resource_id IS NULL THEN
      RAISE EXCEPTION 'RESERVATION_INACTIVE:missing_voice_session_binding'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_session
      FROM public.voice_sessions vs
     WHERE vs.id = v_existing.resource_id::uuid
       AND vs.tenant_id = p_tenant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RESERVATION_INACTIVE:bound_voice_session_missing'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_session.customer_id IS DISTINCT FROM p_customer_id
       OR (v_session.portal_account_id IS NOT NULL AND v_session.portal_account_id IS DISTINCT FROM p_portal_account_id) THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT:customer_ownership_mismatch'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN QUERY SELECT jsonb_build_object(
      'idempotent_replay', true,
      'conversation_created', false,
      'conversation_id', v_session.conversation_id,
      'session', to_jsonb(v_session),
      'reservation', jsonb_build_object(
        'reservation_id', v_existing.id,
        'tenant_id', v_existing.tenant_id,
        'metric', v_existing.metric,
        'resource_id', v_existing.resource_id,
        'status', v_existing.status,
        'reserved_amount', v_existing.reserved_amount,
        'settled_amount', v_existing.settled_amount,
        'idempotent_replay', true,
        'expires_at', v_existing.expires_at
      )
    );
    RETURN;
  END IF;

  -- Fresh key: enforce voice_minutes cap atomically BEFORE creating conversation or session.
  v_limit := v_sub.voice_minutes_limit;
  SELECT COALESCE(sum(vs.duration_seconds), 0)::numeric / 60 INTO v_used
    FROM public.voice_sessions vs
   WHERE vs.tenant_id = p_tenant_id
     AND vs.started_at >= v_sub.current_period_start
     AND vs.started_at < v_sub.current_period_end
     AND (
       vs.status = 'completed'
       OR (
         vs.status IN ('active', 'handoff_queued')
         AND NOT EXISTS (
           SELECT 1
             FROM private.quota_reservations qr
            WHERE qr.tenant_id = p_tenant_id
              AND qr.metric = 'voice_minutes'
              AND qr.status = 'reserved'
              AND qr.expires_at > now()
              AND qr.resource_id = vs.id::text
         )
       )
     );

  SELECT COALESCE(sum(r.reserved_amount), 0)::numeric INTO v_reserved
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = 'voice_minutes'
     AND r.status = 'reserved'
     AND r.period_start = v_sub.current_period_start
     AND r.period_end = v_sub.current_period_end
     AND r.expires_at > now();

  IF (v_used + v_reserved + 1) > v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED:voice_minutes:%:%', (v_used + v_reserved), v_limit
      USING ERRCODE = 'P0001';
  END IF;

  -- Create exactly ONE canonical conversation when p_conversation_id IS NULL.
  IF p_conversation_id IS NULL THEN
    INSERT INTO public.conversations (
      tenant_id,
      customer_id,
      customer_name,
      customer_company,
      customer_phone,
      customer_email,
      subject,
      channel,
      status,
      priority,
      ai_handled,
      last_message_preview,
      last_message_at
    )
    VALUES (
      p_tenant_id,
      p_customer_id,
      v_customer_name,
      NULLIF(btrim(COALESCE(p_customer_company, '')), ''),
      v_customer_phone,
      NULLIF(btrim(COALESCE(p_customer_email, '')), ''),
      'مکالمه صوتی با دستیار هوشمند',
      'voice_live',
      'ai_handling',
      'medium',
      true,
      v_opening_message,
      now()
    )
    RETURNING id INTO v_conv_id;

    INSERT INTO public.messages (
      tenant_id,
      conversation_id,
      sender_type,
      sender_name,
      body,
      is_internal_note
    )
    VALUES (
      p_tenant_id,
      v_conv_id,
      'customer',
      v_customer_name,
      v_opening_message,
      false
    );

    v_conv_created := true;
  ELSE
    v_conv_id := p_conversation_id;
    v_conv_created := false;
  END IF;

  -- Atomically insert voice_sessions bound to v_conv_id AND private.quota_reservations.
  INSERT INTO public.voice_sessions (
    id,
    tenant_id,
    conversation_id,
    customer_id,
    portal_account_id,
    firebase_uid,
    customer_name,
    customer_phone,
    direction,
    status,
    model_used,
    connection_mode,
    implementation_status,
    turn_count,
    duration_seconds,
    transcript,
    detected_entities,
    grounded_citations,
    started_at
  )
  VALUES (
    v_session_id,
    p_tenant_id,
    v_conv_id,
    p_customer_id,
    p_portal_account_id,
    NULLIF(btrim(COALESCE(p_firebase_uid, '')), ''),
    v_customer_name,
    v_customer_phone,
    'web_rtc',
    'active',
    'gemini-3.8-live',
    v_conn_mode,
    'PARTIAL',
    0,
    0,
    COALESCE(p_initial_transcript, '[]'::jsonb),
    ARRAY[]::TEXT[],
    '[]'::jsonb,
    now()
  )
  RETURNING * INTO v_session;

  INSERT INTO private.quota_reservations (
    tenant_id,
    metric,
    idempotency_key,
    request_hash,
    resource_id,
    reserved_amount,
    status,
    period_start,
    period_end,
    expires_at
  )
  VALUES (
    p_tenant_id,
    'voice_minutes',
    v_idem,
    v_req_hash,
    v_session.id::text,
    1,
    'reserved',
    v_sub.current_period_start,
    v_sub.current_period_end,
    now() + make_interval(secs => v_ttl)
  )
  RETURNING * INTO v_created_res;

  RETURN QUERY SELECT jsonb_build_object(
    'idempotent_replay', false,
    'conversation_created', v_conv_created,
    'conversation_id', v_conv_id,
    'session', to_jsonb(v_session),
    'reservation', jsonb_build_object(
      'reservation_id', v_created_res.id,
      'tenant_id', v_created_res.tenant_id,
      'metric', v_created_res.metric,
      'resource_id', v_created_res.resource_id,
      'status', v_created_res.status,
      'reserved_amount', v_created_res.reserved_amount,
      'used_before', v_used,
      'reserved_before', v_reserved,
      'limit', v_limit,
      'idempotent_replay', false,
      'expires_at', v_created_res.expires_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_start_portal_voice_session_idempotent(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.radmux_start_portal_voice_session_idempotent(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Durable Voice Turn Idempotency RPCs (Begin / Complete / Abort)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_begin_voice_turn_idempotency(
  p_tenant_id UUID,
  p_voice_session_id UUID,
  p_idempotency_key TEXT,
  p_request_hash TEXT,
  p_lease_seconds INTEGER DEFAULT 120
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_req_hash TEXT := NULLIF(left(btrim(COALESCE(p_request_hash, '')), 128), '');
  v_ttl INTEGER := GREATEST(15, LEAST(COALESCE(p_lease_seconds, 120), 600));
  v_lease_token TEXT := replace(gen_random_uuid()::text, '-', '');
  v_existing private.voice_turn_idempotency%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for voice turn idempotency'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_voice_session_id IS NULL OR v_idem = '' OR v_req_hash IS NULL THEN
    RAISE EXCEPTION 'tenant_id, voice_session_id, idempotency_key, and request_hash are required'
      USING ERRCODE = '22023';
  END IF;

  -- Lock parent voice_session row FOR UPDATE to serialize concurrent turn claims for this session.
  PERFORM 1
    FROM public.voice_sessions vs
   WHERE vs.id = p_voice_session_id
     AND vs.tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VOICE_SESSION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_existing
    FROM private.voice_turn_idempotency t
   WHERE t.tenant_id = p_tenant_id
     AND t.voice_session_id = p_voice_session_id
     AND t.idempotency_key = v_idem
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_hash IS DISTINCT FROM v_req_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT:voice_turn_payload_mismatch'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.status = 'completed' THEN
      RETURN QUERY SELECT jsonb_build_object(
        'outcome', 'replay',
        'response_json', v_existing.response_json,
        'completed_at', v_existing.completed_at
      );
      RETURN;
    END IF;

    IF v_existing.lease_expires_at IS NOT NULL AND v_existing.lease_expires_at > now() THEN
      RETURN QUERY SELECT jsonb_build_object(
        'outcome', 'in_progress',
        'lease_expires_at', v_existing.lease_expires_at
      );
      RETURN;
    END IF;

    -- Stale/expired in_progress lease (worker crashed before committing) -> safely re-acquire.
    UPDATE private.voice_turn_idempotency
       SET lease_token = v_lease_token,
           lease_expires_at = now() + make_interval(secs => v_ttl),
           updated_at = now()
     WHERE id = v_existing.id;

    RETURN QUERY SELECT jsonb_build_object(
      'outcome', 'acquired',
      'lease_token', v_lease_token
    );
    RETURN;
  END IF;

  INSERT INTO private.voice_turn_idempotency (
    tenant_id,
    voice_session_id,
    idempotency_key,
    request_hash,
    status,
    lease_token,
    lease_expires_at
  )
  VALUES (
    p_tenant_id,
    p_voice_session_id,
    v_idem,
    v_req_hash,
    'in_progress',
    v_lease_token,
    now() + make_interval(secs => v_ttl)
  );

  RETURN QUERY SELECT jsonb_build_object(
    'outcome', 'acquired',
    'lease_token', v_lease_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_begin_voice_turn_idempotency(UUID, UUID, TEXT, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_begin_voice_turn_idempotency(UUID, UUID, TEXT, TEXT, INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_complete_voice_turn_idempotency(
  p_tenant_id UUID,
  p_voice_session_id UUID,
  p_idempotency_key TEXT,
  p_lease_token TEXT,
  p_response_json JSONB
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_row private.voice_turn_idempotency%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to complete voice turn idempotency'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_voice_session_id IS NULL OR v_idem = ''
     OR btrim(COALESCE(p_lease_token, '')) = ''
     OR p_response_json IS NULL OR jsonb_typeof(p_response_json) <> 'object' THEN
    RAISE EXCEPTION 'invalid voice turn completion arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM private.voice_turn_idempotency t
   WHERE t.tenant_id = p_tenant_id
     AND t.voice_session_id = p_voice_session_id
     AND t.idempotency_key = v_idem
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'voice turn idempotency record not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status = 'completed' THEN
    RETURN QUERY SELECT jsonb_build_object(
      'status', 'completed',
      'completed_at', v_row.completed_at
    );
    RETURN;
  END IF;

  IF v_row.lease_token IS DISTINCT FROM p_lease_token THEN
    RAISE EXCEPTION 'voice turn idempotency lease mismatch' USING ERRCODE = '42501';
  END IF;

  UPDATE private.voice_turn_idempotency
     SET status = 'completed',
         response_json = p_response_json,
         lease_token = NULL,
         lease_expires_at = NULL,
         completed_at = now(),
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN QUERY SELECT jsonb_build_object(
    'status', v_row.status,
    'completed_at', v_row.completed_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_complete_voice_turn_idempotency(UUID, UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_complete_voice_turn_idempotency(UUID, UUID, TEXT, TEXT, JSONB)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_abort_voice_turn_idempotency(
  p_tenant_id UUID,
  p_voice_session_id UUID,
  p_idempotency_key TEXT,
  p_lease_token TEXT
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_deleted INTEGER := 0;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to abort voice turn idempotency'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_voice_session_id IS NULL OR v_idem = ''
     OR btrim(COALESCE(p_lease_token, '')) = '' THEN
    RAISE EXCEPTION 'invalid voice turn abort arguments' USING ERRCODE = '22023';
  END IF;

  DELETE FROM private.voice_turn_idempotency t
   WHERE t.tenant_id = p_tenant_id
     AND t.voice_session_id = p_voice_session_id
     AND t.idempotency_key = v_idem
     AND t.status = 'in_progress'
     AND t.lease_token = p_lease_token;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN QUERY SELECT jsonb_build_object(
    'aborted', (v_deleted > 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_abort_voice_turn_idempotency(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_abort_voice_turn_idempotency(UUID, UUID, TEXT, TEXT)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Update radmux_complete_privacy_deletion_job to also purge cached turn
--    payloads from private.voice_turn_idempotency for redacted voice sessions.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_complete_privacy_deletion_job(
  p_job_id UUID,
  p_lease_token TEXT
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_job private.privacy_deletion_jobs%ROWTYPE;
  v_redacted_label TEXT := 'مشتری حذف‌شده';
  v_redacted_operator_label TEXT := 'کاربر داخلی (پاک‌سازی حریم خصوصی)';
  v_redacted_subject TEXT := '[موضوع گفتگو پاک‌سازی شد]';
  v_redacted_ticket_title TEXT := '[عنوان تیکت پاک‌سازی شد]';
  v_redacted_notification_title TEXT := '[اعلان مرتبط با مشتری حذف‌شده پاک‌سازی شد]';
  v_redacted_body TEXT := '[محتوا بنا بر درخواست حذف حریم خصوصی پاک‌سازی شد]';
  v_redacted_reviewer_note TEXT := '[یادداشت بررسی پس از تکمیل حذف پاک‌سازی شد]';
  v_redacted_uid TEXT;
  v_conv_ids UUID[];
  v_ticket_ids UUID[];
  v_voice_ids UUID[];
  v_conv_id_texts TEXT[];
  v_ticket_id_texts TEXT[];
  v_unowned_legacy_voice_count INTEGER := 0;
  v_sanitized_checkpoints JSONB;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to complete privacy deletion'
      USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL OR btrim(COALESCE(p_lease_token, '')) = '' THEN
    RAISE EXCEPTION 'job_id and lease_token are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job
    FROM private.privacy_deletion_jobs
   WHERE id = p_job_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'privacy deletion job not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_job.status = 'completed' THEN
    RETURN QUERY SELECT jsonb_build_object(
      'job_id', v_job.id,
      'job_status', 'completed',
      'request_id', v_job.privacy_request_id,
      'request_status', 'completed',
      'completed_at', v_job.completed_at
    );
    RETURN;
  END IF;

  IF v_job.legal_hold_reason IS NOT NULL THEN
    RAISE EXCEPTION 'privacy deletion job is under legal hold' USING ERRCODE = '42501';
  END IF;
  IF v_job.status <> 'processing' OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at IS NULL OR v_job.lease_expires_at <= now() THEN
    RAISE EXCEPTION 'privacy deletion job lease is invalid or expired' USING ERRCODE = '42501';
  END IF;
  IF v_job.firebase_deleted_at IS NULL OR v_job.storage_cleaned_at IS NULL THEN
    RAISE EXCEPTION 'external Firebase Auth and Storage cleanup must both succeed before completion'
      USING ERRCODE = '22023';
  END IF;

  v_redacted_uid := 'deleted:' || encode(
    pg_catalog.sha256(convert_to(COALESCE(v_job.firebase_uid, v_job.customer_id::text) || ':' || v_job.id::text, 'UTF8')),
    'hex'
  );

  SELECT COALESCE(array_agg(c.id), ARRAY[]::UUID[]) INTO v_conv_ids
    FROM public.conversations c
   WHERE c.tenant_id = v_job.tenant_id
     AND c.customer_id = v_job.customer_id;

  SELECT COALESCE(array_agg(t.id), ARRAY[]::UUID[]) INTO v_ticket_ids
    FROM public.tickets t
   WHERE t.tenant_id = v_job.tenant_id
     AND t.customer_id = v_job.customer_id;

  SELECT COALESCE(array_agg(x::text), ARRAY[]::TEXT[]) INTO v_conv_id_texts
    FROM unnest(v_conv_ids) AS x;

  SELECT COALESCE(array_agg(x::text), ARRAY[]::TEXT[]) INTO v_ticket_id_texts
    FROM unnest(v_ticket_ids) AS x;

  -- 1. Redact customer CRM profile
  UPDATE public.customers
     SET full_name = v_redacted_label,
         company_name = NULL,
         phone = NULL,
         email = NULL,
         city = NULL,
         external_ref = NULL,
         interested_product = NULL,
         notes_summary = '',
         tags = ARRAY['privacy_deleted']::TEXT[],
         metadata = jsonb_build_object('privacyDeletedAt', now(), 'jobId', v_job.id),
         deleted_at = COALESCE(deleted_at, now()),
         updated_at = now()
   WHERE id = v_job.customer_id
     AND tenant_id = v_job.tenant_id;

  -- 2. Delete structured customer memories
  DELETE FROM public.customer_memories
   WHERE tenant_id = v_job.tenant_id
     AND customer_id = v_job.customer_id;

  -- 3. Redact portal accounts & revoke claim invitations
  UPDATE public.customer_portal_accounts
     SET firebase_uid = v_redacted_uid,
         full_name = v_redacted_label,
         company_name = NULL,
         email = NULL,
         phone = NULL,
         email_verified = false,
         status = 'suspended',
         recording_consent = false,
         privacy_consent = false,
         consent_preferences_json = '{"aiConversationStorage":false,"voiceTranscriptStorage":false,"marketingFollowup":false}'::jsonb,
         consent_revoked_at = COALESCE(consent_revoked_at, now()),
         updated_at = now()
   WHERE tenant_id = v_job.tenant_id
     AND customer_id = v_job.customer_id;

  UPDATE public.customer_claim_invitations
     SET status = 'revoked',
         invited_email = NULL,
         redeemed_by_firebase_uid = NULL
   WHERE tenant_id = v_job.tenant_id
     AND customer_id = v_job.customer_id;

  -- 4. Redact conversations, messages, internal notes, assignments & widget sessions
  IF array_length(v_conv_ids, 1) IS NOT NULL THEN
    UPDATE public.conversations
       SET customer_name = v_redacted_label,
           customer_company = NULL,
           customer_phone = NULL,
           customer_email = NULL,
           subject = v_redacted_subject,
           handoff_reason = NULL,
           tags = ARRAY['privacy_deleted']::TEXT[],
           last_message_preview = v_redacted_body,
           status = 'closed',
           deleted_at = COALESCE(deleted_at, now()),
           updated_at = now()
     WHERE tenant_id = v_job.tenant_id
       AND id = ANY(v_conv_ids);

    UPDATE public.messages
       SET sender_name = CASE WHEN sender_type = 'customer' THEN v_redacted_label ELSE sender_name END,
           body = v_redacted_body,
           metadata = '{}'::jsonb
     WHERE tenant_id = v_job.tenant_id
       AND conversation_id = ANY(v_conv_ids);

    UPDATE public.conversation_notes
       SET author_name = v_redacted_operator_label,
           body = v_redacted_body
     WHERE tenant_id = v_job.tenant_id
       AND conversation_id = ANY(v_conv_ids);

    UPDATE public.conversation_assignments
       SET reason = CASE WHEN reason IS NOT NULL THEN v_redacted_body ELSE NULL END
     WHERE tenant_id = v_job.tenant_id
       AND conversation_id = ANY(v_conv_ids);

    UPDATE public.widget_sessions
       SET visitor_name = NULL,
           visitor_phone = NULL,
           visitor_email = NULL,
           expires_at = LEAST(expires_at, now())
     WHERE tenant_id = v_job.tenant_id
       AND conversation_id = ANY(v_conv_ids);
  END IF;

  -- 5. Redact tickets and all ticket_events comments/metadata
  IF array_length(v_ticket_ids, 1) IS NOT NULL THEN
    UPDATE public.tickets
       SET customer_name = v_redacted_label,
           title = v_redacted_ticket_title,
           description = v_redacted_body,
           resolution_summary = NULL,
           status = 'closed',
           deleted_at = COALESCE(deleted_at, now()),
           updated_at = now()
     WHERE tenant_id = v_job.tenant_id
       AND id = ANY(v_ticket_ids);

    UPDATE public.ticket_events
       SET actor_name = CASE WHEN actor_user_id IS NULL THEN v_redacted_label ELSE actor_name END,
           comment_body = CASE WHEN comment_body IS NOT NULL THEN v_redacted_body ELSE NULL END,
           metadata = '{}'::jsonb
     WHERE tenant_id = v_job.tenant_id
       AND ticket_id = ANY(v_ticket_ids);
  END IF;

  -- 6. Redact ONLY verified customer-owned voice sessions AND purge their turn idempotency caches.
  SELECT COALESCE(array_agg(vs.id), ARRAY[]::UUID[]) INTO v_voice_ids
    FROM public.voice_sessions vs
   WHERE vs.tenant_id = v_job.tenant_id
     AND (
       vs.customer_id = v_job.customer_id
       OR (v_job.portal_account_id IS NOT NULL AND vs.portal_account_id = v_job.portal_account_id)
       OR (array_length(v_conv_ids, 1) IS NOT NULL AND vs.conversation_id = ANY(v_conv_ids))
     )
     AND (vs.customer_id IS NULL OR vs.customer_id = v_job.customer_id);

  IF array_length(v_voice_ids, 1) IS NOT NULL THEN
    UPDATE public.voice_sessions
       SET customer_name = v_redacted_label,
           customer_phone = NULL,
           firebase_uid = NULL,
           transcript = '[]'::jsonb,
           detected_entities = ARRAY[]::TEXT[],
           grounded_citations = '[]'::jsonb,
           status = 'completed',
           ended_at = COALESCE(ended_at, now())
     WHERE tenant_id = v_job.tenant_id
       AND id = ANY(v_voice_ids);

    DELETE FROM private.voice_turn_idempotency
     WHERE tenant_id = v_job.tenant_id
       AND voice_session_id = ANY(v_voice_ids);
  END IF;

  IF v_job.firebase_uid IS NOT NULL THEN
    SELECT count(*)::integer INTO v_unowned_legacy_voice_count
      FROM public.voice_sessions vs
     WHERE vs.tenant_id = v_job.tenant_id
       AND vs.customer_id IS NULL
       AND vs.portal_account_id IS NULL
       AND vs.conversation_id IS NULL
       AND vs.firebase_uid = v_job.firebase_uid;
  END IF;

  -- 7. Delete customer-scoped notifications & redact operator notifications referencing customer
  DELETE FROM public.notifications
   WHERE tenant_id = v_job.tenant_id
     AND recipient_scope = 'customer'
     AND recipient_customer_id = v_job.customer_id;

  UPDATE public.notifications
     SET title = v_redacted_notification_title,
         body = v_redacted_body
   WHERE tenant_id = v_job.tenant_id
     AND recipient_scope = 'operator'
     AND (
       recipient_customer_id = v_job.customer_id
       OR reference_id = v_job.customer_id::text
       OR reference_id = v_job.privacy_request_id::text
       OR (array_length(v_conv_id_texts, 1) IS NOT NULL AND reference_id = ANY(v_conv_id_texts))
       OR (array_length(v_ticket_id_texts, 1) IS NOT NULL AND reference_id = ANY(v_ticket_id_texts))
     );

  IF v_unowned_legacy_voice_count > 0 THEN
    INSERT INTO public.notifications (
      tenant_id, recipient_scope, category, severity, title, body, reference_type, reference_id
    )
    VALUES (
      v_job.tenant_id,
      'operator',
      'security',
      'warning',
      'نیاز به بررسی نشست‌های صوتی قدیمی بدون شناسه مالکیت',
      'تعداد ' || v_unowned_legacy_voice_count::text || ' نشست صوتی قدیمی بدون شناسه مشتری صریح باقی ماند و جهت جلوگیری از حذف اشتباه، نیازمند بررسی دستی اپراتور است.',
      'data_privacy_requests',
      v_job.privacy_request_id::text
    );
  END IF;

  -- 8. Scrub raw firebase_uid & reason/reviewer_note across ALL privacy requests for this customer
  UPDATE public.data_privacy_requests
     SET firebase_uid = v_redacted_uid,
         reason = CASE WHEN btrim(reason) <> '' THEN v_redacted_body ELSE '' END,
         reviewer_note = CASE WHEN btrim(reviewer_note) <> '' THEN v_redacted_reviewer_note ELSE '' END,
         status = CASE WHEN id = v_job.privacy_request_id THEN 'completed' ELSE status END,
         resolved_at = CASE WHEN id = v_job.privacy_request_id THEN now() ELSE resolved_at END,
         updated_at = now()
   WHERE tenant_id = v_job.tenant_id
     AND customer_id = v_job.customer_id;

  -- 9. Atomically scrub raw firebase_uid from the completed operational job record
  v_sanitized_checkpoints := jsonb_build_object(
    'lastClaimedBy', v_job.stage_checkpoints_json -> 'lastClaimedBy',
    'lastClaimedAt', v_job.stage_checkpoints_json -> 'lastClaimedAt',
    'firebaseDeleteAllowed', v_job.stage_checkpoints_json -> 'firebaseDeleteAllowed',
    'firebaseSharedReason', v_job.stage_checkpoints_json -> 'firebaseSharedReason',
    'firebaseAction', COALESCE(v_job.stage_checkpoints_json -> 'firebase_deleted' -> 'meta' ->> 'action', 'recorded'),
    'storageDeletedCount', COALESCE((v_job.stage_checkpoints_json -> 'storage_cleaned' -> 'meta' ->> 'deletedCount')::integer, 0),
    'unownedLegacyVoiceSessionsFlagged', v_unowned_legacy_voice_count,
    'rawFirebaseUidScrubbed', true
  );

  UPDATE private.privacy_deletion_jobs
     SET status = 'completed',
         firebase_uid = NULL,
         db_redacted_at = now(),
         completed_at = now(),
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error = NULL,
         stage_checkpoints_json = v_sanitized_checkpoints,
         updated_at = now()
   WHERE id = v_job.id
   RETURNING * INTO v_job;

  -- 10. Append-only redacted audit trail (zero customer PII)
  INSERT INTO public.audit_logs (
    tenant_id, actor_type, actor_id, action, resource_type, resource_id, metadata_redacted
  )
  VALUES (
    v_job.tenant_id,
    'system',
    NULL,
    'privacy.deletion.completed',
    'data_privacy_requests',
    v_job.privacy_request_id::text,
    jsonb_build_object(
      'jobId', v_job.id,
      'firebaseDeletedAt', v_job.firebase_deleted_at,
      'firebaseAction', COALESCE(v_sanitized_checkpoints ->> 'firebaseAction', 'recorded'),
      'storageCleanedAt', v_job.storage_cleaned_at,
      'dbRedactedAt', v_job.db_redacted_at,
      'rawFirebaseUidScrubbed', true,
      'unownedLegacyVoiceSessionsFlagged', v_unowned_legacy_voice_count
    )
  );

  RETURN QUERY SELECT jsonb_build_object(
    'job_id', v_job.id,
    'job_status', 'completed',
    'request_id', v_job.privacy_request_id,
    'request_status', 'completed',
    'completed_at', v_job.completed_at,
    'raw_firebase_uid_scrubbed', true,
    'unowned_legacy_voice_sessions_flagged', v_unowned_legacy_voice_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_complete_privacy_deletion_job(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_complete_privacy_deletion_job(UUID, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
