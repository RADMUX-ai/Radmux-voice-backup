-- ============================================================================
-- RADMUX AI Phase 2.2 — Atomic Subscription Quota Reservations & Settlement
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
  reserved_amount NUMERIC(12,3) NOT NULL CHECK (reserved_amount > 0),
  settled_amount NUMERIC(12,3) CHECK (settled_amount IS NULL OR settled_amount >= 0),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'settled', 'released', 'expired')),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  release_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at TIMESTAMPTZ,
  UNIQUE (tenant_id, metric, idempotency_key)
);

ALTER TABLE private.quota_reservations OWNER TO postgres;
REVOKE ALL ON TABLE private.quota_reservations FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS quota_reservations_active_idx
  ON private.quota_reservations (tenant_id, metric, period_start, period_end)
  WHERE status = 'reserved';

CREATE OR REPLACE FUNCTION public.radmux_reserve_tenant_quota(
  p_tenant_id UUID,
  p_metric TEXT,
  p_amount NUMERIC,
  p_idempotency_key TEXT,
  p_ttl_seconds INTEGER DEFAULT 300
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

  -- Serialize all concurrent quota reservations for this tenant on its subscription row.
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

  -- Idempotency check before expiring/counting: repeated request returns its existing reservation.
  SELECT * INTO v_existing
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = p_metric
     AND r.idempotency_key = v_idem
   LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT jsonb_build_object(
      'reservation_id', v_existing.id,
      'tenant_id', v_existing.tenant_id,
      'metric', v_existing.metric,
      'status', v_existing.status,
      'reserved_amount', v_existing.reserved_amount,
      'idempotent_replay', true,
      'expires_at', v_existing.expires_at
    );
    RETURN;
  END IF;

  -- Reclaim expired reservations for this tenant/metric before checking available capacity.
  UPDATE private.quota_reservations
     SET status = 'expired',
         release_reason = 'ttl_expired',
         updated_at = now()
   WHERE tenant_id = p_tenant_id
     AND metric = p_metric
     AND status = 'reserved'
     AND expires_at <= now();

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
    SELECT COALESCE(sum(vs.duration_seconds), 0)::numeric / 60 INTO v_used
      FROM public.voice_sessions vs
     WHERE vs.tenant_id = p_tenant_id
       AND vs.started_at >= v_sub.current_period_start
       AND vs.started_at < v_sub.current_period_end
       AND vs.status IN ('active', 'handoff_queued', 'completed');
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
    tenant_id, metric, idempotency_key, reserved_amount, status,
    period_start, period_end, expires_at
  )
  VALUES (
    p_tenant_id, p_metric, v_idem, p_amount, 'reserved',
    v_sub.current_period_start, v_sub.current_period_end,
    now() + make_interval(secs => v_ttl)
  )
  RETURNING * INTO v_created;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_created.id,
    'tenant_id', v_created.tenant_id,
    'metric', v_created.metric,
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

REVOKE ALL ON FUNCTION public.radmux_reserve_tenant_quota(UUID, TEXT, NUMERIC, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_reserve_tenant_quota(UUID, TEXT, NUMERIC, TEXT, INTEGER)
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

  IF v_row.status = 'reserved' THEN
    UPDATE private.quota_reservations
       SET status = 'settled',
           settled_amount = p_actual_amount,
           settled_at = now(),
           updated_at = now()
     WHERE id = v_row.id
     RETURNING * INTO v_row;
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'reservation_id', v_row.id,
    'status', v_row.status,
    'reserved_amount', v_row.reserved_amount,
    'settled_amount', v_row.settled_amount,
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
