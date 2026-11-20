-- ============================================================================
-- RADMUX AI Post-CI Green Final Hardening — Atomic Voice-Turn Finalization,
-- Crash-Safe Checkpoint State Machine, Lease Renewal & Multi-Instance Safety
--
-- Additive Migration #23:
--   - Zero edits to any of the 22 prior sequential migrations.
--   - Preserves the 41-public-table invariant (0 new public tables).
--   - Extends private.voice_turn_idempotency with durable stage checkpoints,
--     irreversible-side-effect fencing, lease renewals, and bounded max deadline.
--   - Adds partial unique operation_key indexes on existing public tables
--     (messages, usage_records, human_handoffs, tickets) for DB-enforced
--     at-most-once writes per voice turn operation.
--   - Adds service_role-only SECURITY DEFINER RPCs:
--       * public.radmux_renew_voice_turn_lease
--       * public.radmux_checkpoint_voice_turn
--       * public.radmux_finalize_voice_turn_atomic
--   - Hardens radmux_begin_voice_turn_idempotency, radmux_abort_voice_turn_idempotency,
--     radmux_complete_voice_turn_idempotency, and radmux_complete_privacy_deletion_job.
-- ============================================================================
BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Extend private.voice_turn_idempotency with durable checkpoint state machine
-- ----------------------------------------------------------------------------
ALTER TABLE private.voice_turn_idempotency
  DROP CONSTRAINT IF EXISTS voice_turn_idempotency_status_check;

ALTER TABLE private.voice_turn_idempotency
  ADD CONSTRAINT voice_turn_idempotency_status_check
  CHECK (status IN ('in_progress', 'completed', 'needs_reconciliation'));

ALTER TABLE private.voice_turn_idempotency
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'validating',
  ADD COLUMN IF NOT EXISTS irreversible_started BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lease_renewals INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_lease_deadline TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '600 seconds'),
  ADD COLUMN IF NOT EXISTS spoken_text TEXT,
  ADD COLUMN IF NOT EXISTS ai_result_json JSONB,
  ADD COLUMN IF NOT EXISTS tts_result_json JSONB,
  ADD COLUMN IF NOT EXISTS provider_attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error_code TEXT,
  ADD COLUMN IF NOT EXISTS last_error_message TEXT;

ALTER TABLE private.voice_turn_idempotency
  DROP CONSTRAINT IF EXISTS voice_turn_idempotency_stage_check;

ALTER TABLE private.voice_turn_idempotency
  ADD CONSTRAINT voice_turn_idempotency_stage_check
  CHECK (stage IN ('validating', 'ai_executing', 'ai_completed', 'tts_completed', 'completed', 'needs_reconciliation'));

ALTER TABLE private.voice_turn_idempotency
  DROP CONSTRAINT IF EXISTS voice_turn_idempotency_counters_check;

ALTER TABLE private.voice_turn_idempotency
  ADD CONSTRAINT voice_turn_idempotency_counters_check
  CHECK (lease_renewals >= 0 AND provider_attempt_count >= 0);

UPDATE private.voice_turn_idempotency
   SET stage = 'completed',
       irreversible_started = true
 WHERE status = 'completed'
   AND stage <> 'completed';

-- ----------------------------------------------------------------------------
-- 2. Database-enforced operation-key uniqueness on existing public domain tables
--    (Zero new public tables; preserves 41-public-table invariant)
-- ----------------------------------------------------------------------------
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS operation_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS messages_tenant_operation_key_uniq_idx
  ON public.messages (tenant_id, operation_key)
  WHERE operation_key IS NOT NULL;

ALTER TABLE public.usage_records
  ADD COLUMN IF NOT EXISTS operation_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS usage_records_tenant_operation_key_uniq_idx
  ON public.usage_records (tenant_id, operation_key)
  WHERE operation_key IS NOT NULL;

ALTER TABLE public.human_handoffs
  ADD COLUMN IF NOT EXISTS operation_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS human_handoffs_tenant_operation_key_uniq_idx
  ON public.human_handoffs (tenant_id, operation_key)
  WHERE operation_key IS NOT NULL;

ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS operation_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS tickets_tenant_operation_key_uniq_idx
  ON public.tickets (tenant_id, operation_key)
  WHERE operation_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Hardened radmux_begin_voice_turn_idempotency
--    - Returns durable checkpoints on stale-lease recovery (ai_completed/tts_completed)
--    - Fails closed into needs_reconciliation if prior worker crashed mid-AI
--      (stage = 'ai_executing') to prevent silent duplicate external model calls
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
  v_lease_exp TIMESTAMPTZ := now() + make_interval(secs => v_ttl);
  v_max_deadline TIMESTAMPTZ := now() + interval '600 seconds';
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

  -- Lock parent voice_session row FOR UPDATE to validate ownership and serialize claims.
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
        'stage', 'completed',
        'response_json', v_existing.response_json,
        'completed_at', v_existing.completed_at
      );
      RETURN;
    END IF;

    IF v_existing.status = 'needs_reconciliation' THEN
      RETURN QUERY SELECT jsonb_build_object(
        'outcome', 'needs_reconciliation',
        'stage', v_existing.stage,
        'last_error_code', v_existing.last_error_code,
        'last_error_message', v_existing.last_error_message,
        'provider_attempt_count', v_existing.provider_attempt_count
      );
      RETURN;
    END IF;

    -- Enforce the original absolute execution deadline before either returning an
    -- active lease or recovering a stale one. Recovery must never slide this deadline.
    IF v_existing.max_lease_deadline IS NOT NULL
       AND v_existing.max_lease_deadline <= now() THEN
      UPDATE private.voice_turn_idempotency
         SET status = 'needs_reconciliation',
             stage = 'needs_reconciliation',
             irreversible_started = irreversible_started OR stage <> 'validating',
             lease_token = NULL,
             lease_expires_at = NULL,
             last_error_code = CASE
               WHEN v_existing.stage = 'ai_executing' THEN 'UNCERTAIN_EXTERNAL_AI_OUTCOME'
               ELSE 'VOICE_TURN_MAX_EXECUTION_EXCEEDED'
             END,
             last_error_message = CASE
               WHEN v_existing.stage = 'ai_executing'
                 THEN 'The absolute voice-turn deadline elapsed while external AI execution may have been in flight; manual reconciliation is required.'
               ELSE 'The absolute voice-turn execution deadline elapsed; manual reconciliation is required before retrying.'
             END,
             updated_at = now()
       WHERE id = v_existing.id
       RETURNING * INTO v_existing;

      RETURN QUERY SELECT jsonb_build_object(
        'outcome', 'needs_reconciliation',
        'stage', v_existing.stage,
        'last_error_code', v_existing.last_error_code,
        'last_error_message', v_existing.last_error_message,
        'provider_attempt_count', v_existing.provider_attempt_count
      );
      RETURN;
    END IF;

    IF v_existing.lease_expires_at IS NOT NULL AND v_existing.lease_expires_at > now() THEN
      RETURN QUERY SELECT jsonb_build_object(
        'outcome', 'in_progress',
        'stage', v_existing.stage,
        'lease_expires_at', v_existing.lease_expires_at
      );
      RETURN;
    END IF;

    -- Expired lease while external AI provider call was in flight -> fail closed to
    -- needs_reconciliation instead of silently firing a duplicate external model call.
    IF v_existing.stage = 'ai_executing' THEN
      UPDATE private.voice_turn_idempotency
         SET status = 'needs_reconciliation',
             stage = 'needs_reconciliation',
             lease_token = NULL,
             lease_expires_at = NULL,
             last_error_code = COALESCE(last_error_code, 'UNCERTAIN_EXTERNAL_AI_OUTCOME'),
             last_error_message = COALESCE(
               last_error_message,
               'Worker lease expired while external AI provider execution was in flight; manual reconciliation required before re-executing.'
             ),
             updated_at = now()
       WHERE id = v_existing.id
       RETURNING * INTO v_existing;

      RETURN QUERY SELECT jsonb_build_object(
        'outcome', 'needs_reconciliation',
        'stage', v_existing.stage,
        'last_error_code', v_existing.last_error_code,
        'last_error_message', v_existing.last_error_message,
        'provider_attempt_count', v_existing.provider_attempt_count
      );
      RETURN;
    END IF;

    -- Safe stale-lease recovery from validating / ai_completed / tts_completed:
    -- issue a new lease_token (fencing the previous worker) and return durable checkpoints
    -- so the recovering worker resumes without re-running completed external AI/TTS stages.
    UPDATE private.voice_turn_idempotency
       SET lease_token = v_lease_token,
           lease_expires_at = LEAST(v_existing.max_lease_deadline, v_lease_exp),
           updated_at = now()
     WHERE id = v_existing.id
     RETURNING * INTO v_existing;

    RETURN QUERY SELECT jsonb_build_object(
      'outcome', 'acquired',
      'lease_token', v_lease_token,
      'lease_expires_at', v_existing.lease_expires_at,
      'stage', v_existing.stage,
      'irreversible_started', v_existing.irreversible_started,
      'spoken_text', v_existing.spoken_text,
      'ai_result_json', v_existing.ai_result_json,
      'tts_result_json', v_existing.tts_result_json,
      'provider_attempt_count', v_existing.provider_attempt_count,
      'recovered_from_stale_lease', true
    );
    RETURN;
  END IF;

  INSERT INTO private.voice_turn_idempotency (
    tenant_id,
    voice_session_id,
    idempotency_key,
    request_hash,
    status,
    stage,
    irreversible_started,
    lease_token,
    lease_expires_at,
    max_lease_deadline
  )
  VALUES (
    p_tenant_id,
    p_voice_session_id,
    v_idem,
    v_req_hash,
    'in_progress',
    'validating',
    false,
    v_lease_token,
    v_lease_exp,
    v_max_deadline
  );

  RETURN QUERY SELECT jsonb_build_object(
    'outcome', 'acquired',
    'lease_token', v_lease_token,
    'lease_expires_at', v_lease_exp,
    'stage', 'validating',
    'irreversible_started', false,
    'spoken_text', NULL,
    'ai_result_json', NULL,
    'tts_result_json', NULL,
    'provider_attempt_count', 0,
    'recovered_from_stale_lease', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_begin_voice_turn_idempotency(UUID, UUID, TEXT, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_begin_voice_turn_idempotency(UUID, UUID, TEXT, TEXT, INTEGER)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Lease Heartbeat / Renewal RPC (bounded, stale-worker fenced)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_renew_voice_turn_lease(
  p_tenant_id UUID,
  p_voice_session_id UUID,
  p_idempotency_key TEXT,
  p_lease_token TEXT,
  p_extend_seconds INTEGER DEFAULT 90
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_ext INTEGER := GREATEST(15, LEAST(COALESCE(p_extend_seconds, 90), 300));
  v_row private.voice_turn_idempotency%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to renew voice turn lease'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_voice_session_id IS NULL OR v_idem = ''
     OR btrim(COALESCE(p_lease_token, '')) = '' THEN
    RAISE EXCEPTION 'invalid voice turn lease renewal arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM private.voice_turn_idempotency t
   WHERE t.tenant_id = p_tenant_id
     AND t.voice_session_id = p_voice_session_id
     AND t.idempotency_key = v_idem
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:idempotency_record_missing' USING ERRCODE = '42501';
  END IF;

  IF v_row.status <> 'in_progress' THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:status_%', v_row.status USING ERRCODE = '42501';
  END IF;

  IF v_row.lease_token IS DISTINCT FROM p_lease_token THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:token_mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_row.lease_expires_at IS NULL OR v_row.lease_expires_at <= now() THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:lease_expired' USING ERRCODE = '42501';
  END IF;

  IF now() >= v_row.max_lease_deadline OR v_row.lease_renewals >= 10 THEN
    RAISE EXCEPTION 'VOICE_TURN_MAX_EXECUTION_EXCEEDED' USING ERRCODE = 'P0001';
  END IF;

  UPDATE private.voice_turn_idempotency
     SET lease_expires_at = LEAST(max_lease_deadline, now() + make_interval(secs => v_ext)),
         lease_renewals = lease_renewals + 1,
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN QUERY SELECT jsonb_build_object(
    'renewed', true,
    'stage', v_row.stage,
    'lease_expires_at', v_row.lease_expires_at,
    'lease_renewals', v_row.lease_renewals,
    'max_lease_deadline', v_row.max_lease_deadline
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_renew_voice_turn_lease(UUID, UUID, TEXT, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_renew_voice_turn_lease(UUID, UUID, TEXT, TEXT, INTEGER)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 5. Durable Stage Checkpoint RPC (explicit monotonic transitions + lease fencing)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_checkpoint_voice_turn(
  p_tenant_id UUID,
  p_voice_session_id UUID,
  p_idempotency_key TEXT,
  p_lease_token TEXT,
  p_stage TEXT,
  p_spoken_text TEXT DEFAULT NULL,
  p_ai_result_json JSONB DEFAULT NULL,
  p_tts_result_json JSONB DEFAULT NULL,
  p_error_code TEXT DEFAULT NULL,
  p_error_message TEXT DEFAULT NULL,
  p_extend_seconds INTEGER DEFAULT 90,
  p_release_lease BOOLEAN DEFAULT false
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_stage TEXT := btrim(COALESCE(p_stage, ''));
  v_ext INTEGER := GREATEST(15, LEAST(COALESCE(p_extend_seconds, 90), 300));
  v_row private.voice_turn_idempotency%ROWTYPE;
  v_valid_transition BOOLEAN := false;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to checkpoint voice turn'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_voice_session_id IS NULL OR v_idem = ''
     OR btrim(COALESCE(p_lease_token, '')) = ''
     OR v_stage NOT IN ('ai_executing', 'ai_completed', 'tts_completed', 'needs_reconciliation') THEN
    RAISE EXCEPTION 'invalid voice turn checkpoint arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM private.voice_turn_idempotency t
   WHERE t.tenant_id = p_tenant_id
     AND t.voice_session_id = p_voice_session_id
     AND t.idempotency_key = v_idem
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:idempotency_record_missing' USING ERRCODE = '42501';
  END IF;

  IF v_row.status <> 'in_progress' THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:status_%', v_row.status USING ERRCODE = '42501';
  END IF;

  IF v_row.lease_token IS DISTINCT FROM p_lease_token THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:token_mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_row.lease_expires_at IS NULL OR v_row.lease_expires_at <= now() THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:lease_expired' USING ERRCODE = '42501';
  END IF;

  IF v_stage = 'needs_reconciliation' THEN
    v_valid_transition := true;
  ELSIF COALESCE(p_release_lease, false) IS TRUE
        AND v_row.stage = v_stage
        AND v_stage IN ('ai_completed', 'tts_completed') THEN
    -- Safe lease yield at a durable resumable checkpoint (preserves ai_result_json/tts_result_json).
    v_valid_transition := true;
  ELSIF v_row.stage = 'validating' AND v_stage = 'ai_executing' THEN
    v_valid_transition := true;
  ELSIF v_row.stage = 'ai_executing' AND v_stage = 'ai_completed' THEN
    v_valid_transition := true;
  ELSIF v_row.stage = 'ai_completed' AND v_stage = 'tts_completed' THEN
    v_valid_transition := true;
  END IF;

  IF NOT v_valid_transition THEN
    RAISE EXCEPTION 'VOICE_TURN_INVALID_STAGE_TRANSITION:%:%', v_row.stage, v_stage
      USING ERRCODE = 'P0001';
  END IF;

  IF v_stage = 'needs_reconciliation' THEN
    UPDATE private.voice_turn_idempotency
       SET status = 'needs_reconciliation',
           stage = 'needs_reconciliation',
           irreversible_started = true,
           lease_token = NULL,
           lease_expires_at = NULL,
           last_error_code = left(COALESCE(NULLIF(btrim(COALESCE(p_error_code, '')), ''), 'RECONCILIATION_REQUIRED'), 120),
           last_error_message = left(COALESCE(p_error_message, ''), 500),
           updated_at = now()
     WHERE id = v_row.id
     RETURNING * INTO v_row;
  ELSIF COALESCE(p_release_lease, false) IS TRUE AND v_stage IN ('ai_completed', 'tts_completed') THEN
    UPDATE private.voice_turn_idempotency
       SET lease_token = NULL,
           lease_expires_at = NULL,
           last_error_code = left(COALESCE(NULLIF(btrim(COALESCE(p_error_code, '')), ''), last_error_code), 120),
           last_error_message = left(COALESCE(p_error_message, last_error_message), 500),
           updated_at = now()
     WHERE id = v_row.id
     RETURNING * INTO v_row;
  ELSE
    UPDATE private.voice_turn_idempotency
       SET stage = v_stage,
           irreversible_started = true,
           provider_attempt_count = provider_attempt_count + CASE WHEN v_stage = 'ai_executing' THEN 1 ELSE 0 END,
           spoken_text = COALESCE(p_spoken_text, spoken_text),
           ai_result_json = COALESCE(p_ai_result_json, ai_result_json),
           tts_result_json = COALESCE(p_tts_result_json, tts_result_json),
           lease_expires_at = LEAST(max_lease_deadline, now() + make_interval(secs => v_ext)),
           updated_at = now()
     WHERE id = v_row.id
     RETURNING * INTO v_row;
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'status', v_row.status,
    'stage', v_row.stage,
    'irreversible_started', v_row.irreversible_started,
    'provider_attempt_count', v_row.provider_attempt_count,
    'lease_expires_at', v_row.lease_expires_at,
    'last_error_code', v_row.last_error_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_checkpoint_voice_turn(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, INTEGER, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_checkpoint_voice_turn(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, INTEGER, BOOLEAN
) TO service_role;

-- ----------------------------------------------------------------------------
-- 6. Hardened radmux_abort_voice_turn_idempotency
--    - STRICTLY FORBIDDEN once irreversible_started = true OR stage <> 'validating'
--    - Prevents unsafe deletion/reset of idempotency row after partial side effects
-- ----------------------------------------------------------------------------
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
  v_row private.voice_turn_idempotency%ROWTYPE;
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

  SELECT * INTO v_row
    FROM private.voice_turn_idempotency t
   WHERE t.tenant_id = p_tenant_id
     AND t.voice_session_id = p_voice_session_id
     AND t.idempotency_key = v_idem
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT jsonb_build_object('aborted', false, 'reason', 'not_found');
    RETURN;
  END IF;

  IF v_row.status <> 'in_progress' OR v_row.lease_token IS DISTINCT FROM p_lease_token THEN
    RETURN QUERY SELECT jsonb_build_object('aborted', false, 'reason', 'lease_not_owned');
    RETURN;
  END IF;

  IF v_row.irreversible_started IS TRUE OR v_row.stage <> 'validating' THEN
    RAISE EXCEPTION 'VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS:%', v_row.stage
      USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM private.voice_turn_idempotency WHERE id = v_row.id;

  RETURN QUERY SELECT jsonb_build_object('aborted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_abort_voice_turn_idempotency(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_abort_voice_turn_idempotency(UUID, UUID, TEXT, TEXT)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 7. Hardened radmux_complete_voice_turn_idempotency (adds expiry fence & stage cleanup)
-- ----------------------------------------------------------------------------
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

  IF v_row.status <> 'in_progress'
     OR v_row.lease_token IS DISTINCT FROM p_lease_token
     OR v_row.lease_expires_at IS NULL
     OR v_row.lease_expires_at <= now() THEN
    RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:completion_rejected' USING ERRCODE = '42501';
  END IF;

  UPDATE private.voice_turn_idempotency
     SET status = 'completed',
         stage = 'completed',
         irreversible_started = true,
         response_json = p_response_json,
         lease_token = NULL,
         lease_expires_at = NULL,
         spoken_text = NULL,
         ai_result_json = NULL,
         tts_result_json = NULL,
         last_error_code = NULL,
         last_error_message = NULL,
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

-- ----------------------------------------------------------------------------
-- 8. Atomic Single-Transaction Database Finalization RPC
--    Performs ALL DB-owned voice turn final side effects in ONE PostgreSQL transaction:
--      * Locks voice_sessions FOR UPDATE (serializes same-session turns, endSession, privacy deletion)
--      * Validates idempotency key, request_hash, active non-expired lease_token
--      * Persists customer & assistant messages (operation_key deduplicated)
--      * Updates canonical conversation (triggers existing transactional webhook outbox)
--      * Persists ai_runs + ai_response_evidence (idempotent on ai_run_id)
--      * Persists optional handoff ticket + ticket_event + human_handoffs + operator notification
--        + handoff.requested webhook outbox entry (deduplicated)
--      * Appends delta transcript entries onto LOCKED current transcript (zero lost updates!)
--      * Persists usage_records (operation_key deduplicated)
--      * Settles ai_runs and voice_minutes quota reservations idempotently
--      * Marks private.voice_turn_idempotency completed with authoritative response_json
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_finalize_voice_turn_atomic(
  p_tenant_id UUID,
  p_voice_session_id UUID,
  p_idempotency_key TEXT DEFAULT NULL,
  p_request_hash TEXT DEFAULT NULL,
  p_lease_token TEXT DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'::jsonb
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
  v_session public.voice_sessions%ROWTYPE;
  v_idem_row private.voice_turn_idempotency%ROWTYPE;
  v_has_idem BOOLEAN := false;
  v_conv public.conversations%ROWTYPE;
  v_conv_found BOOLEAN := false;
  v_now TIMESTAMPTZ := now();
  v_end_session_only BOOLEAN := COALESCE((p_payload ->> 'end_session_only')::boolean, false);
  v_end_session BOOLEAN := COALESCE((p_payload ->> 'end_session')::boolean, false);
  v_duration_seconds INTEGER;
  v_actual_voice_minutes NUMERIC;
  v_voice_res_id UUID := NULLIF(btrim(COALESCE(p_payload ->> 'voice_reservation_id', '')), '')::uuid;
  v_ai_res_id UUID := NULLIF(btrim(COALESCE(p_payload ->> 'ai_reservation_id', '')), '')::uuid;
  v_res_row private.quota_reservations%ROWTYPE;
  v_op_base TEXT;
  v_spoken_text TEXT;
  v_response_text TEXT;
  v_assistant_name TEXT;
  v_ai_run_id UUID;
  v_ai_run_inserted BOOLEAN := false;
  v_handoff_triggered BOOLEAN := false;
  v_handoff_reason TEXT;
  v_create_handoff_ticket BOOLEAN := false;
  v_created_ticket_id UUID := NULL;
  v_ticket_inserted BOOLEAN := false;
  v_handoff_inserted BOOLEAN := false;
  v_provider_mode TEXT;
  v_model_used TEXT;
  v_confidence NUMERIC;
  v_abstained BOOLEAN := false;
  v_prompt_injection BOOLEAN := false;
  v_latency_ms INTEGER := 0;
  v_input_tokens INTEGER := 0;
  v_output_tokens INTEGER := 0;
  v_provider_error TEXT;
  v_normalized_query TEXT;
  v_citations JSONB := '[]'::jsonb;
  v_interrupted BOOLEAN := false;
  v_customer_turn_entry JSONB;
  v_ai_turn_entry JSONB;
  v_current_transcript JSONB;
  v_last_idx INTEGER;
  v_last_entry JSONB;
  v_new_transcript JSONB;
  v_merged_citations JSONB;
  v_cit JSONB;
  v_doc_uuid UUID;
  v_chunk_uuid UUID;
  v_uuid_pattern TEXT := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_final_response_json JSONB;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to finalize voice turns'
      USING ERRCODE = '42501';
  END IF;

  IF p_tenant_id IS NULL OR p_voice_session_id IS NULL
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'invalid voice turn finalization arguments' USING ERRCODE = '22023';
  END IF;

  -- 1. Lock parent voice_session row FOR UPDATE first (consistent lock order across all RPCs).
  SELECT * INTO v_session
    FROM public.voice_sessions vs
   WHERE vs.id = p_voice_session_id
     AND vs.tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VOICE_SESSION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- 2. Lock and validate durable idempotency record & active non-expired lease_token.
  IF v_idem <> '' THEN
    v_has_idem := true;
    IF v_req_hash IS NULL THEN
      RAISE EXCEPTION 'request_hash is required when idempotency_key is provided' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_idem_row
      FROM private.voice_turn_idempotency t
     WHERE t.tenant_id = p_tenant_id
       AND t.voice_session_id = p_voice_session_id
       AND t.idempotency_key = v_idem
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:idempotency_record_missing' USING ERRCODE = '42501';
    END IF;

    IF v_idem_row.request_hash IS DISTINCT FROM v_req_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT:voice_turn_payload_mismatch' USING ERRCODE = 'P0001';
    END IF;

    IF v_idem_row.status = 'completed' THEN
      RETURN QUERY SELECT jsonb_build_object(
        'idempotent_replay', true,
        'session', to_jsonb(v_session),
        'response_json', v_idem_row.response_json,
        'completed_at', v_idem_row.completed_at
      );
      RETURN;
    END IF;

    IF v_idem_row.status <> 'in_progress' THEN
      RAISE EXCEPTION 'VOICE_TURN_NEEDS_RECONCILIATION:%', v_idem_row.status USING ERRCODE = 'P0001';
    END IF;

    IF v_idem_row.lease_token IS DISTINCT FROM p_lease_token THEN
      RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:token_mismatch' USING ERRCODE = '42501';
    END IF;

    IF v_idem_row.lease_expires_at IS NULL OR v_idem_row.lease_expires_at <= v_now THEN
      RAISE EXCEPTION 'VOICE_TURN_LEASE_LOST:lease_expired' USING ERRCODE = '42501';
    END IF;

    v_op_base := 'voice-turn:' || p_voice_session_id::text || ':' || v_idem;
  ELSE
    v_op_base := NULL;
  END IF;

  v_duration_seconds := GREATEST(
    v_session.duration_seconds,
    COALESCE((p_payload ->> 'duration_seconds')::integer, v_session.duration_seconds)
  );
  v_actual_voice_minutes := round(v_duration_seconds::numeric / 60.0, 3);

  -- 3. Handle session already completed (endSession-only is idempotent; spoken turn fails closed).
  IF v_session.status = 'completed' THEN
    IF v_end_session_only THEN
      IF v_voice_res_id IS NOT NULL THEN
        SELECT * INTO v_res_row
          FROM private.quota_reservations r
         WHERE r.id = v_voice_res_id AND r.tenant_id = p_tenant_id
         FOR UPDATE;
        IF FOUND AND v_res_row.status = 'reserved' AND v_res_row.expires_at > v_now THEN
          UPDATE private.quota_reservations
             SET status = 'settled',
                 settled_amount = round(v_session.duration_seconds::numeric / 60.0, 3),
                 settled_at = v_now,
                 updated_at = v_now
           WHERE id = v_res_row.id;
        END IF;
      END IF;

      v_final_response_json := jsonb_build_object(
        'session_row', to_jsonb(v_session),
        'created_ticket_id', NULL,
        'ai_turn', NULL
      );

      IF v_has_idem THEN
        UPDATE private.voice_turn_idempotency
           SET status = 'completed',
               stage = 'completed',
               irreversible_started = true,
               response_json = v_final_response_json,
               lease_token = NULL,
               lease_expires_at = NULL,
               spoken_text = NULL,
               ai_result_json = NULL,
               tts_result_json = NULL,
               last_error_code = NULL,
               last_error_message = NULL,
               completed_at = v_now,
               updated_at = v_now
         WHERE id = v_idem_row.id;
      END IF;

      RETURN QUERY SELECT jsonb_build_object(
        'idempotent_replay', false,
        'session', to_jsonb(v_session),
        'created_ticket_id', NULL,
        'response_json', v_final_response_json
      );
      RETURN;
    END IF;

    RAISE EXCEPTION 'VOICE_SESSION_ALREADY_COMPLETED' USING ERRCODE = 'P0001';
  END IF;

  -- 4. End-session-only finalization (atomic status update + quota settlement + idempotency commit).
  IF v_end_session_only THEN
    UPDATE public.voice_sessions
       SET status = 'completed',
           duration_seconds = v_duration_seconds,
           ended_at = COALESCE(ended_at, v_now)
     WHERE id = v_session.id
     RETURNING * INTO v_session;

    IF v_voice_res_id IS NOT NULL THEN
      SELECT * INTO v_res_row
        FROM private.quota_reservations r
       WHERE r.id = v_voice_res_id AND r.tenant_id = p_tenant_id
       FOR UPDATE;
      IF FOUND THEN
        IF v_res_row.status = 'reserved' AND v_res_row.expires_at > v_now THEN
          UPDATE private.quota_reservations
             SET status = 'settled',
                 settled_amount = v_actual_voice_minutes,
                 settled_at = v_now,
                 updated_at = v_now
           WHERE id = v_res_row.id;
        ELSIF v_res_row.status = 'settled' THEN
          -- Idempotent already-settled reservation
          NULL;
        END IF;
      END IF;
    END IF;

    v_final_response_json := jsonb_build_object(
      'session_row', to_jsonb(v_session),
      'created_ticket_id', NULL,
      'ai_turn', NULL
    );

    IF v_has_idem THEN
      UPDATE private.voice_turn_idempotency
         SET status = 'completed',
             stage = 'completed',
             irreversible_started = true,
             response_json = v_final_response_json,
             lease_token = NULL,
             lease_expires_at = NULL,
             spoken_text = NULL,
             ai_result_json = NULL,
             tts_result_json = NULL,
             last_error_code = NULL,
             last_error_message = NULL,
             completed_at = v_now,
             updated_at = v_now
       WHERE id = v_idem_row.id;
    END IF;

    RETURN QUERY SELECT jsonb_build_object(
      'idempotent_replay', false,
      'session', to_jsonb(v_session),
      'created_ticket_id', NULL,
      'response_json', v_final_response_json
    );
    RETURN;
  END IF;

  -- 5. Spoken-turn atomic finalization.
  v_spoken_text := btrim(COALESCE(p_payload ->> 'spoken_text', ''));
  v_response_text := btrim(COALESCE(p_payload ->> 'response_text', ''));
  IF v_spoken_text = '' OR v_response_text = '' THEN
    RAISE EXCEPTION 'spoken_text and response_text are required for spoken turn finalization'
      USING ERRCODE = '22023';
  END IF;

  v_assistant_name := COALESCE(NULLIF(btrim(COALESCE(p_payload ->> 'assistant_name', '')), ''), 'دستیار هوشمند رادموکس');
  v_ai_run_id := CASE
    WHEN COALESCE(p_payload ->> 'ai_run_id', '') ~ v_uuid_pattern
      THEN (p_payload ->> 'ai_run_id')::uuid
    ELSE gen_random_uuid()
  END;
  v_handoff_triggered := COALESCE((p_payload ->> 'handoff_triggered')::boolean, false);
  v_handoff_reason := NULLIF(btrim(COALESCE(p_payload ->> 'handoff_reason', '')), '');
  v_create_handoff_ticket := COALESCE((p_payload ->> 'create_handoff_ticket')::boolean, false);
  v_provider_mode := CASE
    WHEN (p_payload ->> 'provider_mode') IN (
      'gemini_live_api', 'deterministic_grounded_policy', 'deterministic_fallback',
      'policy_guardrail', 'prompt_injection_shield'
    ) THEN (p_payload ->> 'provider_mode')
    ELSE 'deterministic_fallback'
  END;
  v_model_used := COALESCE(NULLIF(btrim(COALESCE(p_payload ->> 'model_used', '')), ''), 'deterministic-fallback');
  v_confidence := CASE
    WHEN p_payload ? 'confidence' AND p_payload ->> 'confidence' IS NOT NULL
      THEN GREATEST(0, LEAST(1, round((p_payload ->> 'confidence')::numeric, 3)))
    ELSE NULL
  END;
  v_abstained := COALESCE((p_payload ->> 'abstained')::boolean, false);
  v_prompt_injection := COALESCE((p_payload ->> 'prompt_injection_detected')::boolean, false);
  v_latency_ms := GREATEST(0, COALESCE((p_payload ->> 'latency_ms')::integer, 0));
  v_input_tokens := GREATEST(0, COALESCE((p_payload ->> 'input_tokens')::integer, 0));
  v_output_tokens := GREATEST(0, COALESCE((p_payload ->> 'output_tokens')::integer, 0));
  v_provider_error := NULLIF(btrim(COALESCE(p_payload ->> 'provider_error', '')), '');
  v_normalized_query := COALESCE(NULLIF(btrim(COALESCE(p_payload ->> 'normalized_query', '')), ''), v_spoken_text);
  v_citations := CASE
    WHEN jsonb_typeof(p_payload -> 'citations') = 'array' THEN p_payload -> 'citations'
    ELSE '[]'::jsonb
  END;
  v_interrupted := COALESCE((p_payload ->> 'interrupted')::boolean, false);
  v_customer_turn_entry := p_payload -> 'customer_turn_entry';
  v_ai_turn_entry := p_payload -> 'ai_turn_entry';

  IF v_customer_turn_entry IS NULL OR jsonb_typeof(v_customer_turn_entry) <> 'object'
     OR v_ai_turn_entry IS NULL OR jsonb_typeof(v_ai_turn_entry) <> 'object' THEN
    RAISE EXCEPTION 'customer_turn_entry and ai_turn_entry objects are required' USING ERRCODE = '22023';
  END IF;

  -- 5a. Linked canonical conversation + messages + optional handoff ticket (all same transaction).
  IF v_session.conversation_id IS NOT NULL THEN
    SELECT * INTO v_conv
      FROM public.conversations c
     WHERE c.id = v_session.conversation_id
       AND c.tenant_id = p_tenant_id
     FOR UPDATE;
    v_conv_found := FOUND;

    IF v_conv_found AND v_conv.deleted_at IS NULL THEN
      INSERT INTO public.messages (
        tenant_id, conversation_id, sender_type, sender_name, body,
        is_internal_note, confidence, citations, operation_key, created_at
      )
      VALUES (
        p_tenant_id,
        v_conv.id,
        'customer',
        v_session.customer_name,
        v_spoken_text,
        false,
        NULL,
        '[]'::jsonb,
        CASE WHEN v_op_base IS NOT NULL THEN v_op_base || ':customer' ELSE NULL END,
        v_now
      )
      ON CONFLICT (tenant_id, operation_key) WHERE operation_key IS NOT NULL DO NOTHING;

      INSERT INTO public.messages (
        tenant_id, conversation_id, sender_type, sender_name, body,
        is_internal_note, confidence, citations, operation_key, created_at
      )
      VALUES (
        p_tenant_id,
        v_conv.id,
        'ai_assistant',
        v_assistant_name,
        v_response_text,
        false,
        v_confidence,
        v_citations,
        CASE WHEN v_op_base IS NOT NULL THEN v_op_base || ':assistant' ELSE NULL END,
        v_now + interval '1 millisecond'
      )
      ON CONFLICT (tenant_id, operation_key) WHERE operation_key IS NOT NULL DO NOTHING;

      UPDATE public.conversations
         SET status = CASE WHEN v_handoff_triggered THEN 'handoff_pending' ELSE 'ai_handling' END,
             ai_handled = NOT v_handoff_triggered,
             ai_confidence = COALESCE(v_confidence, 0),
             handoff_reason = COALESCE(v_handoff_reason, handoff_reason),
             assigned_agent_name = CASE
               WHEN v_handoff_triggered THEN 'صف ارجاع به کارشناس انسانی'
               ELSE v_assistant_name
             END,
             last_message_preview = left(v_response_text, 120),
             last_message_at = v_now,
             updated_at = v_now
       WHERE id = v_conv.id;

      IF v_handoff_triggered AND v_create_handoff_ticket THEN
        INSERT INTO public.tickets (
          tenant_id,
          ticket_code,
          title,
          description,
          category,
          priority,
          status,
          customer_id,
          customer_name,
          linked_conversation_id,
          assignee_name,
          operation_key,
          created_at,
          updated_at
        )
        VALUES (
          p_tenant_id,
          'TKT-V-' || upper(left(replace(v_ai_run_id::text, '-', ''), 8)),
          left('ارجاع خودکار هوش مصنوعی: ' || COALESCE(NULLIF(btrim(v_conv.subject), ''), 'مکالمه صوتی'), 120),
          'علت توقف و ارجاع: ' || COALESCE(v_handoff_reason, 'ارجاع خودکار به کارشناس') || E'\n\nآخرین پرسش مشتری: ' || v_spoken_text,
          'technical_escalation',
          'urgent',
          'open',
          v_conv.customer_id,
          v_conv.customer_name,
          v_conv.id,
          'صف ارجاع به کارشناس انسانی',
          CASE WHEN v_op_base IS NOT NULL THEN v_op_base || ':ticket' ELSE NULL END,
          v_now,
          v_now
        )
        ON CONFLICT (tenant_id, operation_key) WHERE operation_key IS NOT NULL DO NOTHING
        RETURNING id INTO v_created_ticket_id;

        v_ticket_inserted := (v_created_ticket_id IS NOT NULL);

        IF NOT v_ticket_inserted AND v_op_base IS NOT NULL THEN
          SELECT tk.id INTO v_created_ticket_id
            FROM public.tickets tk
           WHERE tk.tenant_id = p_tenant_id
             AND tk.operation_key = v_op_base || ':ticket'
           LIMIT 1;
        END IF;

        IF v_ticket_inserted THEN
          INSERT INTO public.ticket_events (
            tenant_id, ticket_id, actor_user_id, actor_name,
            event_type, to_status, comment_body, metadata, created_at
          )
          VALUES (
            p_tenant_id,
            v_created_ticket_id,
            NULL,
            v_assistant_name,
            'created',
            'open',
            COALESCE(v_handoff_reason, 'تیکت ارجاع صوتی به‌صورت خودکار ایجاد شد.'),
            jsonb_build_object('voiceSessionId', p_voice_session_id, 'aiRunId', v_ai_run_id),
            v_now
          );
        END IF;
      END IF;
    END IF;
  END IF;

  -- 5b. Persist ai_runs + ai_response_evidence idempotently on v_ai_run_id.
  INSERT INTO public.ai_runs (
    id, tenant_id, conversation_id, query_text, normalized_query, model_used,
    provider_mode, confidence, abstained, handoff_triggered, handoff_reason,
    prompt_injection_detected, response_text, latency_ms, input_tokens,
    output_tokens, provider_error, created_at
  )
  VALUES (
    v_ai_run_id,
    p_tenant_id,
    v_session.conversation_id,
    v_spoken_text,
    v_normalized_query,
    v_model_used,
    v_provider_mode,
    v_confidence,
    v_abstained,
    v_handoff_triggered,
    v_handoff_reason,
    v_prompt_injection,
    v_response_text,
    v_latency_ms,
    v_input_tokens,
    v_output_tokens,
    v_provider_error,
    v_now
  )
  ON CONFLICT (id) DO NOTHING;

  v_ai_run_inserted := FOUND;

  IF v_ai_run_inserted AND jsonb_array_length(v_citations) > 0 THEN
    FOR v_cit IN SELECT value FROM jsonb_array_elements(v_citations) LOOP
      v_doc_uuid := CASE
        WHEN COALESCE(v_cit ->> 'documentId', '') ~ v_uuid_pattern THEN (v_cit ->> 'documentId')::uuid
        ELSE NULL
      END;
      v_chunk_uuid := CASE
        WHEN COALESCE(v_cit ->> 'chunkId', '') ~ v_uuid_pattern THEN (v_cit ->> 'chunkId')::uuid
        ELSE NULL
      END;
      INSERT INTO public.ai_response_evidence (
        tenant_id, ai_run_id, document_id, chunk_id,
        source_code, source_title, excerpt, similarity_score, created_at
      )
      VALUES (
        p_tenant_id,
        v_ai_run_id,
        v_doc_uuid,
        v_chunk_uuid,
        COALESCE(NULLIF(v_cit ->> 'sourceCode', ''), 'DOC'),
        COALESCE(NULLIF(v_cit ->> 'sourceTitle', ''), 'سند پایگاه دانش'),
        COALESCE(v_cit ->> 'excerpt', ''),
        GREATEST(0, LEAST(1, COALESCE((v_cit ->> 'similarityScore')::numeric, 0))),
        v_now
      );
    END LOOP;
  END IF;

  -- 5c. Persist human_handoffs + operator notification + handoff.requested webhook outbox.
  IF v_handoff_triggered AND v_session.conversation_id IS NOT NULL AND v_conv_found AND v_conv.deleted_at IS NULL THEN
    INSERT INTO public.human_handoffs (
      tenant_id, conversation_id, ai_run_id, ticket_id, reason, urgency, status, operation_key, created_at
    )
    VALUES (
      p_tenant_id,
      v_session.conversation_id,
      v_ai_run_id,
      v_created_ticket_id,
      COALESCE(v_handoff_reason, 'ارجاع خودکار به کارشناس'),
      'high',
      'pending',
      CASE WHEN v_op_base IS NOT NULL THEN v_op_base || ':handoff' ELSE NULL END,
      v_now
    )
    ON CONFLICT (tenant_id, operation_key) WHERE operation_key IS NOT NULL DO NOTHING;

    v_handoff_inserted := FOUND;

    IF v_handoff_inserted THEN
      INSERT INTO public.notifications (
        tenant_id, recipient_scope, category, severity, title, body, reference_type, reference_id, created_at
      )
      VALUES (
        p_tenant_id,
        'operator',
        'handoff',
        'urgent',
        'ارجاع فوری گفتگو به کارشناس (' || v_session.customer_name || ')',
        COALESCE(v_handoff_reason, 'هوش مصنوعی گفتگو را به کارشناس انسانی ارجاع داد.'),
        'conversation',
        v_session.conversation_id::text,
        v_now
      );

      PERFORM private.enqueue_webhook_outbox_internal(
        p_tenant_id,
        'handoff.requested:' || v_ai_run_id::text,
        'handoff.requested',
        jsonb_build_object(
          'conversationId', v_session.conversation_id,
          'aiRunId', v_ai_run_id,
          'ticketId', v_created_ticket_id,
          'reason', COALESCE(v_handoff_reason, 'ارجاع خودکار به کارشناس')
        )
      );
    END IF;
  END IF;

  -- 5d. Serialized append onto LOCKED voice_sessions row (prevents concurrent turn overwrites!).
  v_current_transcript := CASE
    WHEN jsonb_typeof(v_session.transcript) = 'array' THEN v_session.transcript
    ELSE '[]'::jsonb
  END;

  IF v_interrupted AND jsonb_array_length(v_current_transcript) > 0 THEN
    v_last_idx := jsonb_array_length(v_current_transcript) - 1;
    v_last_entry := v_current_transcript -> v_last_idx;
    IF v_last_entry ->> 'speaker' = 'ai_voice' THEN
      v_current_transcript := jsonb_set(
        v_current_transcript,
        ARRAY[v_last_idx::text],
        v_last_entry || '{"interrupted": true}'::jsonb
      );
    END IF;
  END IF;

  v_new_transcript := v_current_transcript || jsonb_build_array(v_customer_turn_entry, v_ai_turn_entry);

  v_merged_citations := CASE
    WHEN jsonb_typeof(v_session.grounded_citations) = 'array' THEN v_session.grounded_citations
    ELSE '[]'::jsonb
  END;

  FOR v_cit IN SELECT value FROM jsonb_array_elements(v_citations) LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM jsonb_array_elements(v_merged_citations) AS ec
       WHERE ec ->> 'sourceCode' = v_cit ->> 'sourceCode'
    ) THEN
      v_merged_citations := v_merged_citations || jsonb_build_array(v_cit);
    END IF;
  END LOOP;

  UPDATE public.voice_sessions
     SET status = CASE
           WHEN v_end_session THEN 'completed'
           WHEN v_handoff_triggered THEN 'handoff_queued'
           ELSE 'active'
         END,
         turn_count = v_session.turn_count + 1,
         duration_seconds = v_duration_seconds,
         transcript = v_new_transcript,
         grounded_citations = v_merged_citations,
         ended_at = CASE WHEN v_end_session THEN COALESCE(ended_at, v_now) ELSE ended_at END
   WHERE id = v_session.id
   RETURNING * INTO v_session;

  -- 5e. Operation-key-deduplicated usage_records.
  INSERT INTO public.usage_records (
    tenant_id, usage_type, model_name, units_consumed, reference_id, operation_key, recorded_at
  )
  VALUES (
    p_tenant_id,
    'voice_session_turn',
    v_session.model_used,
    1,
    p_voice_session_id,
    CASE WHEN v_op_base IS NOT NULL THEN v_op_base || ':voice' ELSE NULL END,
    v_now
  )
  ON CONFLICT (tenant_id, operation_key) WHERE operation_key IS NOT NULL DO NOTHING;

  IF v_provider_mode = 'gemini_live_api' THEN
    INSERT INTO public.usage_records (
      tenant_id, usage_type, model_name, units_consumed, reference_id, operation_key, recorded_at
    )
    VALUES (
      p_tenant_id,
      'ai_text_generation',
      v_model_used,
      GREATEST(1, v_input_tokens + v_output_tokens),
      v_ai_run_id,
      CASE WHEN v_op_base IS NOT NULL THEN v_op_base || ':ai' ELSE NULL END,
      v_now
    )
    ON CONFLICT (tenant_id, operation_key) WHERE operation_key IS NOT NULL DO NOTHING;
  END IF;

  -- 5f. Idempotent quota settlement inside the SAME atomic transaction.
  IF v_ai_res_id IS NOT NULL THEN
    SELECT * INTO v_res_row
      FROM private.quota_reservations r
     WHERE r.id = v_ai_res_id AND r.tenant_id = p_tenant_id
     FOR UPDATE;
    IF FOUND THEN
      IF v_res_row.status = 'reserved' AND v_res_row.expires_at > v_now THEN
        UPDATE private.quota_reservations
           SET status = 'settled',
               settled_amount = 1,
               settled_at = v_now,
               updated_at = v_now
         WHERE id = v_res_row.id;
      ELSIF v_res_row.status = 'settled' THEN
        NULL;
      ELSIF v_res_row.status = 'expired' OR (v_res_row.status = 'reserved' AND v_res_row.expires_at <= v_now) THEN
        UPDATE private.quota_reservations
           SET status = 'expired',
               release_reason = COALESCE(release_reason, 'ttl_expired'),
               updated_at = v_now
         WHERE id = v_res_row.id AND status = 'reserved';
        RAISE EXCEPTION 'RESERVATION_EXPIRED:ai_runs_settlement_expired' USING ERRCODE = 'P0001';
      ELSIF v_res_row.status = 'released' THEN
        RAISE EXCEPTION 'RESERVATION_INACTIVE:ai_runs_settlement_released' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  IF v_end_session AND v_voice_res_id IS NOT NULL THEN
    SELECT * INTO v_res_row
      FROM private.quota_reservations r
     WHERE r.id = v_voice_res_id AND r.tenant_id = p_tenant_id
     FOR UPDATE;
    IF FOUND THEN
      IF v_res_row.status = 'reserved' AND v_res_row.expires_at > v_now THEN
        UPDATE private.quota_reservations
           SET status = 'settled',
               settled_amount = v_actual_voice_minutes,
               settled_at = v_now,
               updated_at = v_now
         WHERE id = v_res_row.id;
      ELSIF v_res_row.status = 'settled' THEN
        NULL;
      END IF;
    END IF;
  END IF;

  -- 5g. Persist authoritative response_json & mark idempotency row completed (scrubbing working checkpoints).
  v_final_response_json := jsonb_build_object(
    'session_row', to_jsonb(v_session),
    'created_ticket_id', v_created_ticket_id,
    'ai_run_id', v_ai_run_id,
    'ai_turn', COALESCE(p_payload -> 'ai_turn_snapshot', 'null'::jsonb),
    'audio_output_base64_wav', p_payload ->> 'audio_output_base64_wav',
    'audio_mime_type', COALESCE(p_payload ->> 'audio_mime_type', 'audio/wav')
  );

  IF v_has_idem THEN
    UPDATE private.voice_turn_idempotency
       SET status = 'completed',
           stage = 'completed',
           irreversible_started = true,
           response_json = v_final_response_json,
           lease_token = NULL,
           lease_expires_at = NULL,
           spoken_text = NULL,
           ai_result_json = NULL,
           tts_result_json = NULL,
           last_error_code = NULL,
           last_error_message = NULL,
           completed_at = v_now,
           updated_at = v_now
     WHERE id = v_idem_row.id;
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'idempotent_replay', false,
    'session', to_jsonb(v_session),
    'created_ticket_id', v_created_ticket_id,
    'ai_run_id', v_ai_run_id,
    'response_json', v_final_response_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_finalize_voice_turn_atomic(UUID, UUID, TEXT, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_finalize_voice_turn_atomic(UUID, UUID, TEXT, TEXT, TEXT, JSONB)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 9. Privacy Deletion Compatibility Hardening
--    - Ensures radmux_complete_privacy_deletion_job also redacts ai_runs text
--      for deleted customer conversations and purges ALL voice_turn_idempotency
--      rows (including in_progress/needs_reconciliation checkpoint PII).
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

  -- Parent locks block a concurrent session-start wrapper from creating a new
  -- voice session after deletion has enumerated the customer's sessions.
  PERFORM 1
    FROM public.customers c
   WHERE c.id = v_job.customer_id
     AND c.tenant_id = v_job.tenant_id
   FOR UPDATE;

  PERFORM 1
    FROM public.customer_portal_accounts cpa
   WHERE cpa.tenant_id = v_job.tenant_id
     AND cpa.customer_id = v_job.customer_id
   ORDER BY cpa.id
   FOR UPDATE;

  -- Lock in the same order as voice-turn finalization: voice_sessions first,
  -- then voice_turn_idempotency, and only afterwards conversations/messages.
  -- This prevents a privacy-deletion worker from holding a conversation row while
  -- waiting for a voice session that a finalizer holds while waiting for that
  -- same conversation row.
  SELECT COALESCE(array_agg(vs.id ORDER BY vs.id), ARRAY[]::UUID[]) INTO v_voice_ids
    FROM public.voice_sessions vs
   WHERE vs.tenant_id = v_job.tenant_id
     AND (
       vs.customer_id = v_job.customer_id
       OR (v_job.portal_account_id IS NOT NULL AND vs.portal_account_id = v_job.portal_account_id)
       OR (array_length(v_conv_ids, 1) IS NOT NULL AND vs.conversation_id = ANY(v_conv_ids))
     )
     AND (vs.customer_id IS NULL OR vs.customer_id = v_job.customer_id);

  IF array_length(v_voice_ids, 1) IS NOT NULL THEN
    PERFORM 1
      FROM public.voice_sessions vs
     WHERE vs.tenant_id = v_job.tenant_id
       AND vs.id = ANY(v_voice_ids)
     ORDER BY vs.id
     FOR UPDATE;

    DELETE FROM private.voice_turn_idempotency
     WHERE tenant_id = v_job.tenant_id
       AND voice_session_id = ANY(v_voice_ids);
  END IF;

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

  -- 4. Redact conversations, messages, ai_runs, internal notes, assignments & widget sessions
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
           metadata = '{}'::jsonb,
           operation_key = NULL
     WHERE tenant_id = v_job.tenant_id
       AND conversation_id = ANY(v_conv_ids);

    UPDATE public.ai_runs
       SET query_text = v_redacted_body,
           normalized_query = v_redacted_body,
           response_text = v_redacted_body,
           handoff_reason = CASE WHEN handoff_reason IS NOT NULL THEN v_redacted_body ELSE NULL END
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
           operation_key = NULL,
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

  -- 6. Redact the customer-owned voice sessions already locked above.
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


-- ----------------------------------------------------------------------------
-- 10. Fence new voice-session creation during customer privacy deletion.
--     The wrapper locks the customer and portal account in the same order used
--     by privacy completion, checks pending deletion state, then delegates to
--     the preserved canonical session-start implementation.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.radmux_assert_voice_session_customer_eligible(
  p_tenant_id UUID,
  p_customer_id UUID,
  p_portal_account_id UUID,
  p_firebase_uid TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_account public.customer_portal_accounts%ROWTYPE;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'tenant_id is required for voice session creation' USING ERRCODE = '22023';
  END IF;

  IF p_customer_id IS NULL THEN
    IF p_portal_account_id IS NOT NULL THEN
      RAISE EXCEPTION 'PORTAL_CUSTOMER_BINDING_INVALID' USING ERRCODE = 'P0001';
    END IF;
    RETURN;
  END IF;

  -- Parent-row lock prevents privacy completion from missing a session created
  -- concurrently after it has enumerated this customer's voice sessions.
  PERFORM 1
    FROM public.customers c
   WHERE c.id = p_customer_id
     AND c.tenant_id = p_tenant_id
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_AVAILABLE_FOR_VOICE' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.data_privacy_requests dpr
     WHERE dpr.tenant_id = p_tenant_id
       AND dpr.customer_id = p_customer_id
       AND dpr.request_type = 'deletion'
       AND dpr.status IN ('pending', 'in_review')
  ) THEN
    RAISE EXCEPTION 'CUSTOMER_DELETION_PENDING' USING ERRCODE = 'P0001';
  END IF;

  IF p_portal_account_id IS NOT NULL THEN
    SELECT * INTO v_account
      FROM public.customer_portal_accounts cpa
     WHERE cpa.id = p_portal_account_id
       AND cpa.tenant_id = p_tenant_id
       AND cpa.customer_id = p_customer_id
     FOR UPDATE;

    IF NOT FOUND OR v_account.status <> 'active' THEN
      RAISE EXCEPTION 'CUSTOMER_PORTAL_ACCOUNT_NOT_ACTIVE' USING ERRCODE = 'P0001';
    END IF;

    IF p_firebase_uid IS NOT NULL AND v_account.firebase_uid IS DISTINCT FROM p_firebase_uid THEN
      RAISE EXCEPTION 'CUSTOMER_PORTAL_IDENTITY_MISMATCH' USING ERRCODE = '42501';
    END IF;
  END IF;
END;
$$;

ALTER FUNCTION private.radmux_assert_voice_session_customer_eligible(UUID, UUID, UUID, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.radmux_assert_voice_session_customer_eligible(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the existing atomic/quota implementation behind a private-to-the-API wrapper.
ALTER FUNCTION public.radmux_start_voice_session_idempotent(
  UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID
) RENAME TO radmux_start_voice_session_idempotent_unchecked;

REVOKE ALL ON FUNCTION public.radmux_start_voice_session_idempotent_unchecked(
  UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.radmux_start_voice_session_idempotent(
  p_tenant_id UUID,
  p_idempotency_key TEXT,
  p_request_hash TEXT,
  p_ttl_seconds INTEGER DEFAULT 180,
  p_customer_name TEXT DEFAULT 'مشتری تماس صوتی',
  p_customer_phone TEXT DEFAULT '09120000000',
  p_direction TEXT DEFAULT 'web_rtc',
  p_conversation_id UUID DEFAULT NULL,
  p_customer_id UUID DEFAULT NULL,
  p_portal_account_id UUID DEFAULT NULL,
  p_firebase_uid TEXT DEFAULT NULL,
  p_connection_mode TEXT DEFAULT 'partial_text_relay',
  p_initial_transcript JSONB DEFAULT '[]'::jsonb,
  p_session_id UUID DEFAULT NULL
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
BEGIN
  IF COALESCE(
       NULLIF(current_setting('request.jwt.claim.role', true), ''),
       NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     ) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to start idempotent voice sessions'
      USING ERRCODE = '42501';
  END IF;

  PERFORM private.radmux_assert_voice_session_customer_eligible(
    p_tenant_id, p_customer_id, p_portal_account_id, p_firebase_uid
  );

  RETURN QUERY
  SELECT delegated.result_json
    FROM public.radmux_start_voice_session_idempotent_unchecked(
      p_tenant_id,
      p_idempotency_key,
      p_request_hash,
      p_ttl_seconds,
      p_customer_name,
      p_customer_phone,
      p_direction,
      p_conversation_id,
      p_customer_id,
      p_portal_account_id,
      p_firebase_uid,
      p_connection_mode,
      p_initial_transcript,
      p_session_id
    ) AS delegated;
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_start_voice_session_idempotent(
  UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_start_voice_session_idempotent(
  UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID
) TO service_role;

-- Preserve the canonical Customer Portal session/conversation/quota RPC while applying
-- the same deletion-state and identity guard used by the generic voice-session entry point.
ALTER FUNCTION public.radmux_start_portal_voice_session_idempotent(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) RENAME TO radmux_start_portal_voice_session_idempotent_unchecked;

ALTER FUNCTION public.radmux_start_portal_voice_session_idempotent_unchecked(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.radmux_start_portal_voice_session_idempotent_unchecked(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated, service_role;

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
BEGIN
  IF COALESCE(
       NULLIF(current_setting('request.jwt.claim.role', true), ''),
       NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     ) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to start idempotent portal voice sessions'
      USING ERRCODE = '42501';
  END IF;

  PERFORM private.radmux_assert_voice_session_customer_eligible(
    p_tenant_id, p_customer_id, p_portal_account_id, p_firebase_uid
  );

  RETURN QUERY
  SELECT delegated.result_json
    FROM public.radmux_start_portal_voice_session_idempotent_unchecked(
      p_tenant_id,
      p_customer_id,
      p_portal_account_id,
      p_firebase_uid,
      p_idempotency_key,
      p_request_hash,
      p_ttl_seconds,
      p_customer_name,
      p_customer_company,
      p_customer_phone,
      p_customer_email,
      p_conversation_id,
      p_connection_mode,
      p_initial_transcript,
      p_session_id
    ) AS delegated;
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_start_portal_voice_session_idempotent(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_start_portal_voice_session_idempotent(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, UUID
) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
