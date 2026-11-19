-- Atomic subscription quota reservation, idempotency, ceiling, settlement & release test.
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
  v_res1_id UUID;
  v_res2_id UUID;
  v_exceeded BOOLEAN := false;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Quota Reservation Test', 'quota-res-test', 'active');

  UPDATE public.tenant_subscriptions
     SET status = 'active',
         ai_runs_limit = 2,
         current_period_start = now() - interval '1 day',
         current_period_end = now() + interval '29 days'
   WHERE tenant_id = v_tenant;

  -- 1. Reserve 1 of 2
  SELECT reservation_json INTO v_r1
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-1', 300);
  v_res1_id := (v_r1 ->> 'reservation_id')::uuid;
  IF (v_r1 ->> 'idempotent_replay')::boolean THEN
    RAISE EXCEPTION 'TEST_FAILURE: fresh reservation flagged as replay';
  END IF;

  -- 2. Same idempotency key must NOT double-charge
  SELECT reservation_json INTO v_r1_replay
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-1', 300);
  IF (v_r1_replay ->> 'reservation_id')::uuid <> v_res1_id
     OR NOT (v_r1_replay ->> 'idempotent_replay')::boolean THEN
    RAISE EXCEPTION 'TEST_FAILURE: duplicate idempotency key double-reserved quota';
  END IF;

  -- 3. Reserve 2nd of 2
  SELECT reservation_json INTO v_r2
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-2', 300);
  v_res2_id := (v_r2 ->> 'reservation_id')::uuid;

  -- 4. 3rd reservation must fail closed with QUOTA_EXCEEDED
  BEGIN
    PERFORM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-3', 300);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'QUOTA_EXCEEDED%' THEN
      v_exceeded := true;
    END IF;
  END;
  IF NOT v_exceeded THEN
    RAISE EXCEPTION 'TEST_FAILURE: quota reservation allowed exceeding limit';
  END IF;

  -- 5. Release 2nd reservation (simulated failed provider call) -> capacity returns immediately
  PERFORM public.radmux_release_tenant_quota(v_tenant, v_res2_id, 'provider_503');
  SELECT reservation_json INTO v_r3
    FROM public.radmux_reserve_tenant_quota(v_tenant, 'ai_runs', 1, 'req-key-3', 300);
  IF (v_r3 ->> 'status') <> 'reserved' THEN
    RAISE EXCEPTION 'TEST_FAILURE: released quota capacity could not be reserved';
  END IF;

  -- 6. Settle 1st reservation
  PERFORM public.radmux_settle_tenant_quota(v_tenant, v_res1_id, 1);
END;
$$;
ROLLBACK;
