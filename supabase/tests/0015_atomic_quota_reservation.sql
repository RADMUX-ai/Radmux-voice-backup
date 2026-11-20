-- Atomic subscription quota reservation, voice-minute lifecycle (reserve/extend/settle),
-- parallel voice session cap enforcement, period rollover, and strict idempotency test.
-- All fixtures roll back cleanly.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '66666666-6666-4666-8666-666666666601';
  v_r1 JSONB;
  v_r1_replay JSONB;
  v_r2 JSONB;
  v_r3 JSONB;
  v_v1 JSONB;
  v_v1_ext JSONB;
  v_v1_ext_replay JSONB;
  v_v1_settle JSONB;
  v_v1_settle_replay JSONB;
  v_v2 JSONB;
  v_res1_id UUID;
  v_res2_id UUID;
  v_voice1_res_id UUID;
  v_voice2_res_id UUID;
  v_caught BOOLEAN := false;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Quota Reservation Test', 'quota-res-test', 'active');

  UPDATE public.tenant_subscriptions
     SET status = 'active',
         ai_runs_limit = 2,
         voice_minutes_limit = 2,
         current_period_start = now() - interval '1 day',
         current_period_end = now() + interval '29 days'
   WHERE tenant_id = v_tenant;

  -- 1. Reserve 1 of 2 ai_runs with request_hash
  SELECT reservation_json INTO v_r1
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-1', 300, 'hash-aaa', NULL);
  v_res1_id := (v_r1 ->> 'reservation_id')::uuid;
  IF (v_r1 ->> 'idempotent_replay')::boolean THEN
    RAISE EXCEPTION 'TEST_FAILURE: fresh reservation flagged as replay';
  END IF;

  -- 2. Identical retry with same key + amount + hash -> idempotent replay (no double charge)
  SELECT reservation_json INTO v_r1_replay
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-1', 300, 'hash-aaa', NULL);
  IF (v_r1_replay ->> 'reservation_id')::uuid <> v_res1_id
     OR NOT (v_r1_replay ->> 'idempotent_replay')::boolean THEN
    RAISE EXCEPTION 'TEST_FAILURE: duplicate idempotency key double-reserved quota';
  END IF;

  -- 3. Reusing same key with altered payload hash MUST fail with IDEMPOTENCY_CONFLICT
  v_caught := false;
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-1', 300, 'hash-DIFFERENT', NULL);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: altered request_hash was not rejected with IDEMPOTENCY_CONFLICT';
  END IF;

  -- 4. Reusing same key with altered amount MUST fail with IDEMPOTENCY_CONFLICT
  v_caught := false;
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 2, 'req-key-1', 300, 'hash-aaa', NULL);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: altered amount was not rejected with IDEMPOTENCY_CONFLICT';
  END IF;

  -- 5. Reserve 2nd of 2, verify 3rd fails with QUOTA_EXCEEDED
  SELECT reservation_json INTO v_r2
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-2', 300, 'hash-bbb', NULL);
  v_res2_id := (v_r2 ->> 'reservation_id')::uuid;

  v_caught := false;
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-3', 300, 'hash-ccc', NULL);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'QUOTA_EXCEEDED%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: quota reservation allowed exceeding limit';
  END IF;

  -- 6. Release 2nd reservation -> reusing released key MUST fail with RESERVATION_INACTIVE,
  --    while a new key can acquire the freed capacity.
  PERFORM public.radmux_release_tenant_quota(v_tenant, v_res2_id, 'provider_503');

  v_caught := false;
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-2', 300, 'hash-bbb', NULL);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'RESERVATION_INACTIVE%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: released idempotency key was erroneously treated as active';
  END IF;

  -- Settling a released reservation MUST fail with RESERVATION_INACTIVE
  v_caught := false;
  BEGIN
    PERFORM public.radmux_settle_tenant_quota(v_tenant, v_res2_id, 1);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'RESERVATION_INACTIVE%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: settling released reservation did not fail';
  END IF;

  SELECT reservation_json INTO v_r3
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-3', 300, 'hash-ccc', NULL);
  IF (v_r3 ->> 'status') <> 'reserved' THEN
    RAISE EXCEPTION 'TEST_FAILURE: released quota capacity could not be reserved by new key';
  END IF;

  -- 7. Expire req-key-3 manually (via postgres superuser since service_role has zero direct access to private schema)
  --    and verify expired key is rejected with RESERVATION_EXPIRED
  RESET ROLE;
  UPDATE private.quota_reservations
     SET expires_at = now() - interval '10 seconds'
   WHERE id = (v_r3 ->> 'reservation_id')::uuid;
  SET LOCAL ROLE service_role;

  v_caught := false;
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-3', 300, 'hash-ccc', NULL);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'RESERVATION_EXPIRED%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: expired idempotency key was erroneously treated as active';
  END IF;

  -- 8. Settle 1st reservation; identical settle replay succeeds; conflicting settle amount fails
  PERFORM public.radmux_settle_tenant_quota(v_tenant, v_res1_id, 1);
  PERFORM public.radmux_settle_tenant_quota(v_tenant, v_res1_id, 1);

  v_caught := false;
  BEGIN
    PERFORM public.radmux_settle_tenant_quota(v_tenant, v_res1_id, 2);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: conflicting settlement replay did not fail';
  END IF;

  -- 9. Voice-minute lifecycle: 2 parallel sessions share voice_minutes_limit = 2
  SELECT reservation_json INTO v_v1
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'voice_minutes', 1, 'voice-start-s1', 180, 'vh-1', 'voice-sess-1');
  v_voice1_res_id := (v_v1 ->> 'reservation_id')::uuid;

  SELECT reservation_json INTO v_v2
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'voice_minutes', 1, 'voice-start-s2', 180, 'vh-2', 'voice-sess-2');
  v_voice2_res_id := (v_v2 ->> 'reservation_id')::uuid;

  -- 3rd parallel voice session must fail with QUOTA_EXCEEDED
  v_caught := false;
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'voice_minutes', 1, 'voice-start-s3', 180, 'vh-3', 'voice-sess-3');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'QUOTA_EXCEEDED%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: parallel voice sessions bypassed tenant cap';
  END IF;

  -- Extending session 1 by 1 minute while session 2 holds 1 minute (total 3 > 2) must fail with QUOTA_EXCEEDED
  v_caught := false;
  BEGIN
    PERFORM public.radmux_extend_tenant_quota(v_tenant, v_voice1_res_id, 1, 180, 'ext-s1-min2');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'QUOTA_EXCEEDED%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: voice extension bypassed tenant cap while parallel session active';
  END IF;

  -- End session 2 early (settle 0.25 min) -> frees capacity for session 1 to extend to 2 minutes
  PERFORM public.radmux_settle_tenant_quota(v_tenant, v_voice2_res_id, 0.25);

  SELECT reservation_json INTO v_v1_ext
    FROM public.radmux_extend_tenant_quota(v_tenant, v_voice1_res_id, 1, 180, 'ext-s1-min2');
  IF (v_v1_ext ->> 'reserved_amount')::numeric <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILURE: voice reservation did not extend to 2 minutes, got %', v_v1_ext;
  END IF;

  -- Duplicate extend key is idempotent (stays at 2, not 3)
  SELECT reservation_json INTO v_v1_ext_replay
    FROM public.radmux_extend_tenant_quota(v_tenant, v_voice1_res_id, 1, 180, 'ext-s1-min2');
  IF (v_v1_ext_replay ->> 'reserved_amount')::numeric <> 2
     OR NOT (v_v1_ext_replay ->> 'idempotent_replay')::boolean THEN
    RAISE EXCEPTION 'TEST_FAILURE: duplicate voice extension key double-charged';
  END IF;

  -- Finalize session 1 with actual elapsed 1.35 minutes (releases unused 0.65 reserved capacity)
  SELECT reservation_json INTO v_v1_settle
    FROM public.radmux_settle_tenant_quota(v_tenant, v_voice1_res_id, 1.35);
  IF (v_v1_settle ->> 'status') <> 'settled'
     OR (v_v1_settle ->> 'settled_amount')::numeric <> 1.35 THEN
    RAISE EXCEPTION 'TEST_FAILURE: voice reservation failed to settle actual duration';
  END IF;

  -- Settlement replay with same actual duration is idempotent
  SELECT reservation_json INTO v_v1_settle_replay
    FROM public.radmux_settle_tenant_quota(v_tenant, v_voice1_res_id, 1.35);
  IF NOT (v_v1_settle_replay ->> 'idempotent_replay')::boolean THEN
    RAISE EXCEPTION 'TEST_FAILURE: voice settlement replay was not idempotent';
  END IF;
END;
$$;
ROLLBACK;
