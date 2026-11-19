-- ============================================================================
-- RADMUX AI Phase 2.2 + 2.5 — Atomic Subscription Quota Reservations,
-- Voice-Minute Session Lifecycle Budgeting & Strict Idempotency Enforcement
--
-- Additive only. Stores transient/settled reservations in private schema so
-- public table inventory (41 tables) and RLS posture remain strictly locked.
-- Locks public.tenant_subscriptions FOR UPDATE to eliminate check-then-act races.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS private.quota_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK (metric IN ('ai_runs', 'voice_minutes', 'knowledge_docs', 'seats')),
  idempotency_key TEXT NOT NULL CHECK (btrim(idempotency_key) <> ''),
  request_hash TEXT,
  resource_id TEXT,
  reserved_amount NUMERIC(12,3) NOT NULL CHECK (reserved_amount > 0),
  settled_amount NUMERIC(12,3) CHECK (settled_amount IS NULL OR settled_amount >= 0),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'settled', 'released', 'expired')),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  release_reason TEXT,
  extension_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  last_extended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at TIMESTAMPTZ,
  UNIQUE (tenant_id, metric, idempotency_key)
);

ALTER TABLE private.quota_reservations
  ADD COLUMN IF NOT EXISTS request_hash TEXT,
  ADD COLUMN IF NOT EXISTS resource_id TEXT,
  ADD COLUMN IF NOT EXISTS extension_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS last_extended_at TIMESTAMPTZ;

ALTER TABLE private.quota_reservations OWNER TO postgres;
REVOKE ALL ON TABLE private.quota_reservations FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS quota_reservations_active_idx
  ON private.quota_reservations (tenant_id, metric, period_start, period_end)
  WHERE status = 'reserved';

CREATE INDEX IF NOT EXISTS quota_reservations_resource_idx
  ON private.quota_reservations (tenant_id, metric, resource_id, created_at DESC)
  WHERE resource_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.radmux_reserve_tenant_quota(
  p_tenant_id UUID,
  p_metric TEXT,
  p_amount NUMERIC,
  p_idempotency_key TEXT,
  p_ttl_seconds INTEGER DEFAULT 300,
  p_request_hash TEXT DEFAULT NULL,
  p_resource_id TEXT DEFAULT NULL
)
RETURNS TABLE (reservation_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_sub public.tenant_subscriptions%ROWTYPE;
  v_existing private.quota_reservations%ROWTYPE;
  v_created private.quota_reservations%ROWTYPE;
  v_used NUMERIC := 0;
  v_reserved NUMERIC := 0;
  v_limit NUMERIC := 0;
  v_ttl INTEGER := GREATEST(30, LEAST(COALESCE(p_ttl_seconds, 300), 3600));
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_req_hash TEXT := NULLIF(left(btrim(COALESCE(p_request_hash, '')), 128), '');
  v_res_id TEXT := NULLIF(left(btrim(COALESCE(p_resource_id, '')), 128), '');
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for quota reservation'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_metric NOT IN ('ai_runs', 'voice_minutes', 'knowledge_docs', 'seats')
     OR p_amount IS NULL OR p_amount <= 0 OR v_idem = '' THEN
    RAISE EXCEPTION 'invalid quota reservation parameters' USING ERRCODE = '22023';
  END IF;

  -- Serialize all concurrent quota operations for this tenant on its subscription row.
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

  -- Reclaim expired reservations first so expired keys are never treated as active.
  UPDATE private.quota_reservations
     SET status = 'expired',
         release_reason = COALESCE(release_reason, 'ttl_expired'),
         updated_at = now()
   WHERE tenant_id = p_tenant_id
     AND metric = p_metric
     AND status = 'reserved'
     AND expires_at <= now();

  -- Strict idempotency check bound to (tenant_id, metric, idempotency_key) + amount/request_hash.
  SELECT * INTO v_existing
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = p_metric
     AND r.idempotency_key = v_idem
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.reserved_amount <> p_amount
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

    RETURN QUERY SELECT jsonb_build_object(
      'reservation_id', v_existing.id,
      'tenant_id', v_existing.tenant_id,
      'metric', v_existing.metric,
      'resource_id', v_existing.resource_id,
      'status', v_existing.status,
      'reserved_amount', v_existing.reserved_amount,
      'settled_amount', v_existing.settled_amount,
      'idempotent_replay', true,
      'expires_at', v_existing.expires_at
    );
    RETURN;
  END IF;

  IF p_metric = 'ai_runs' THEN
    v_limit := v_sub.ai_runs_limit;
    SELECT count(*)::numeric INTO v_used
      FROM public.ai_runs ar
     WHERE ar.tenant_id = p_tenant_id
       AND ar.created_at >= v_sub.current_period_start
       AND ar.created_at < v_sub.current_period_end;
  ELSIF p_metric = 'knowledge_docs' THEN
    v_limit := v_sub.knowledge_docs_limit;
    SELECT count(*)::numeric INTO v_used
      FROM public.knowledge_documents kd
     WHERE kd.tenant_id = p_tenant_id
       AND kd.deleted_at IS NULL;
  ELSIF p_metric = 'seats' THEN
    v_limit := v_sub.seats_limit;
    SELECT (
      (SELECT count(*)::numeric FROM public.memberships m WHERE m.tenant_id = p_tenant_id AND m.status = 'active')
      +
      (SELECT count(*)::numeric FROM public.team_invitations ti WHERE ti.tenant_id = p_tenant_id AND ti.status = 'pending' AND ti.expires_at > now())
    ) INTO v_used;
  ELSE
    v_limit := v_sub.voice_minutes_limit;
    -- Count completed voice sessions plus any legacy active sessions without an active reservation;
    -- sessions with an active reservation are counted via v_reserved below (preventing double-counting).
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
  END IF;

  SELECT COALESCE(sum(r.reserved_amount), 0)::numeric INTO v_reserved
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = p_metric
     AND r.status = 'reserved'
     AND r.period_start = v_sub.current_period_start
     AND r.period_end = v_sub.current_period_end
     AND r.expires_at > now();

  IF (v_used + v_reserved + p_amount) > v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED:%:%:%', p_metric, (v_used + v_reserved), v_limit
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO private.quota_reservations (
    tenant_id, metric, idempotency_key, request_hash, resource_id,
    reserved_amount, status, period_start, period_end, expires_at
  )
  VALUES (
    p_tenant_id, p_metric, v_idem, v_req_hash, v_res_id,
    p_amount, 'reserved',
    v_sub.current_period_start, v_sub.current_period_end,
    now() + make_interval(secs => v_ttl)
  )
  RETURNING * INTO v_created;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_created.id,
    'tenant_id', v_created.tenant_id,
    'metric', v_created.metric,
    'resource_id', v_created.resource_id,
    'status', v_created.status,
    'reserved_amount', v_created.reserved_amount,
    'used_before', v_used,
    'reserved_before', v_reserved,
    'limit', v_limit,
    'idempotent_replay', false,
    'expires_at', v_created.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_reserve_tenant_quota(UUID, TEXT, NUMERIC, TEXT, INTEGER, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_reserve_tenant_quota(UUID, TEXT, NUMERIC, TEXT, INTEGER, TEXT, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_extend_tenant_quota(
  p_tenant_id UUID,
  p_reservation_id UUID,
  p_additional_amount NUMERIC,
  p_ttl_seconds INTEGER DEFAULT 300,
  p_extend_idempotency_key TEXT DEFAULT NULL
)
RETURNS TABLE (reservation_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_sub public.tenant_subscriptions%ROWTYPE;
  v_row private.quota_reservations%ROWTYPE;
  v_used NUMERIC := 0;
  v_reserved NUMERIC := 0;
  v_limit NUMERIC := 0;
  v_ttl INTEGER := GREATEST(30, LEAST(COALESCE(p_ttl_seconds, 300), 3600));
  v_ext_key TEXT := NULLIF(left(btrim(COALESCE(p_extend_idempotency_key, '')), 200), '');
  v_effective_add NUMERIC := COALESCE(p_additional_amount, 0);
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for quota extension' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_reservation_id IS NULL OR p_additional_amount IS NULL OR p_additional_amount < 0 THEN
    RAISE EXCEPTION 'invalid quota extension arguments' USING ERRCODE = '22023';
  END IF;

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

  SELECT * INTO v_row
    FROM private.quota_reservations
   WHERE id = p_reservation_id AND tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'quota reservation not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status = 'reserved' AND v_row.expires_at <= now() THEN
    UPDATE private.quota_reservations
       SET status = 'expired',
           release_reason = COALESCE(release_reason, 'ttl_expired'),
           updated_at = now()
     WHERE id = v_row.id;
    RAISE EXCEPTION 'RESERVATION_EXPIRED:cannot_extend_expired_reservation' USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status <> 'reserved' THEN
    RAISE EXCEPTION 'RESERVATION_INACTIVE:cannot_extend_%_reservation', v_row.status USING ERRCODE = 'P0001';
  END IF;

  -- Idempotent extension replay if this extension key was already applied.
  IF v_ext_key IS NOT NULL AND v_ext_key = ANY(v_row.extension_keys) THEN
    RETURN QUERY SELECT jsonb_build_object(
      'reservation_id', v_row.id,
      'tenant_id', v_row.tenant_id,
      'metric', v_row.metric,
      'resource_id', v_row.resource_id,
      'status', v_row.status,
      'reserved_amount', v_row.reserved_amount,
      'idempotent_replay', true,
      'expires_at', v_row.expires_at
    );
    RETURN;
  END IF;

  -- Reclaim other expired reservations in the same metric.
  UPDATE private.quota_reservations
     SET status = 'expired',
         release_reason = COALESCE(release_reason, 'ttl_expired'),
         updated_at = now()
   WHERE tenant_id = p_tenant_id
     AND metric = v_row.metric
     AND id <> v_row.id
     AND status = 'reserved'
     AND expires_at <= now();

  -- If the tenant's billing period rolled over while a long session was active,
  -- account for the reservation inside the active period.
  IF v_row.period_start <> v_sub.current_period_start OR v_row.period_end <> v_sub.current_period_end THEN
    v_effective_add := v_row.reserved_amount + p_additional_amount;
  END IF;

  IF v_row.metric = 'voice_minutes' THEN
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
  ELSIF v_row.metric = 'ai_runs' THEN
    v_limit := v_sub.ai_runs_limit;
    SELECT count(*)::numeric INTO v_used
      FROM public.ai_runs ar
     WHERE ar.tenant_id = p_tenant_id
       AND ar.created_at >= v_sub.current_period_start
       AND ar.created_at < v_sub.current_period_end;
  ELSIF v_row.metric = 'knowledge_docs' THEN
    v_limit := v_sub.knowledge_docs_limit;
    SELECT count(*)::numeric INTO v_used
      FROM public.knowledge_documents kd
     WHERE kd.tenant_id = p_tenant_id
       AND kd.deleted_at IS NULL;
  ELSE
    v_limit := v_sub.seats_limit;
    SELECT (
      (SELECT count(*)::numeric FROM public.memberships m WHERE m.tenant_id = p_tenant_id AND m.status = 'active')
      +
      (SELECT count(*)::numeric FROM public.team_invitations ti WHERE ti.tenant_id = p_tenant_id AND ti.status = 'pending' AND ti.expires_at > now())
    ) INTO v_used;
  END IF;

  SELECT COALESCE(sum(r.reserved_amount), 0)::numeric INTO v_reserved
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = v_row.metric
     AND r.status = 'reserved'
     AND r.period_start = v_sub.current_period_start
     AND r.period_end = v_sub.current_period_end
     AND r.expires_at > now();

  IF (v_used + v_reserved + v_effective_add) > v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED:%:%:%', v_row.metric, (v_used + v_reserved), v_limit
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE private.quota_reservations
     SET reserved_amount = reserved_amount + p_additional_amount,
         period_start = v_sub.current_period_start,
         period_end = v_sub.current_period_end,
         expires_at = GREATEST(expires_at, now() + make_interval(secs => v_ttl)),
         extension_keys = CASE
           WHEN v_ext_key IS NOT NULL THEN array_append(extension_keys, v_ext_key)
           ELSE extension_keys
         END,
         last_extended_at = now(),
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_row.id,
    'tenant_id', v_row.tenant_id,
    'metric', v_row.metric,
    'resource_id', v_row.resource_id,
    'status', v_row.status,
    'reserved_amount', v_row.reserved_amount,
    'used_before', v_used,
    'limit', v_limit,
    'idempotent_replay', false,
    'expires_at', v_row.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_extend_tenant_quota(UUID, UUID, NUMERIC, INTEGER, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_extend_tenant_quota(UUID, UUID, NUMERIC, INTEGER, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_find_active_quota_reservation(
  p_tenant_id UUID,
  p_metric TEXT,
  p_resource_id TEXT
)
RETURNS TABLE (reservation_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_row private.quota_reservations%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to inspect quota reservations' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR btrim(COALESCE(p_resource_id, '')) = '' THEN
    RETURN;
  END IF;

  SELECT * INTO v_row
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = p_metric
     AND r.resource_id = btrim(p_resource_id)
     AND r.status = 'reserved'
     AND r.expires_at > now()
   ORDER BY r.created_at DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_row.id,
    'tenant_id', v_row.tenant_id,
    'metric', v_row.metric,
    'resource_id', v_row.resource_id,
    'status', v_row.status,
    'reserved_amount', v_row.reserved_amount,
    'expires_at', v_row.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_find_active_quota_reservation(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_find_active_quota_reservation(UUID, TEXT, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_settle_tenant_quota(
  p_tenant_id UUID,
  p_reservation_id UUID,
  p_actual_amount NUMERIC
)
RETURNS TABLE (reservation_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_row private.quota_reservations%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for quota settlement' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_reservation_id IS NULL OR p_actual_amount IS NULL OR p_actual_amount < 0 THEN
    RAISE EXCEPTION 'invalid quota settlement arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM private.quota_reservations
   WHERE id = p_reservation_id AND tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'quota reservation not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status = 'settled' THEN
    IF abs(COALESCE(v_row.settled_amount, 0) - p_actual_amount) > 0.001 THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT:settlement_amount_mismatch' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT jsonb_build_object(
      'reservation_id', v_row.id,
      'status', v_row.status,
      'reserved_amount', v_row.reserved_amount,
      'settled_amount', v_row.settled_amount,
      'idempotent_replay', true,
      'settled_at', v_row.settled_at
    );
    RETURN;
  END IF;

  IF v_row.status = 'expired' THEN
    RAISE EXCEPTION 'RESERVATION_EXPIRED:cannot_settle_expired_reservation' USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status = 'released' THEN
    RAISE EXCEPTION 'RESERVATION_INACTIVE:cannot_settle_released_reservation' USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status = 'reserved' AND v_row.expires_at <= now() THEN
    UPDATE private.quota_reservations
       SET status = 'expired',
           release_reason = COALESCE(release_reason, 'ttl_expired'),
           updated_at = now()
     WHERE id = v_row.id;
    RAISE EXCEPTION 'RESERVATION_EXPIRED:cannot_settle_expired_reservation' USING ERRCODE = 'P0001';
  END IF;

  UPDATE private.quota_reservations
     SET status = 'settled',
         settled_amount = p_actual_amount,
         settled_at = now(),
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_row.id,
    'status', v_row.status,
    'reserved_amount', v_row.reserved_amount,
    'settled_amount', v_row.settled_amount,
    'idempotent_replay', false,
    'settled_at', v_row.settled_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_settle_tenant_quota(UUID, UUID, NUMERIC)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_settle_tenant_quota(UUID, UUID, NUMERIC)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_release_tenant_quota(
  p_tenant_id UUID,
  p_reservation_id UUID,
  p_reason TEXT DEFAULT 'operation_failed'
)
RETURNS TABLE (reservation_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_row private.quota_reservations%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for quota release' USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_reservation_id IS NULL THEN
    RAISE EXCEPTION 'invalid quota release arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM private.quota_reservations
   WHERE id = p_reservation_id AND tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'quota reservation not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status = 'reserved' THEN
    UPDATE private.quota_reservations
       SET status = 'released',
           release_reason = left(btrim(COALESCE(p_reason, 'operation_failed')), 200),
           updated_at = now()
     WHERE id = v_row.id
     RETURNING * INTO v_row;
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_row.id,
    'status', v_row.status,
    'release_reason', v_row.release_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_release_tenant_quota(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_release_tenant_quota(UUID, UUID, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
