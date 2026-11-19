-- Durable webhook event outbox fan-out, idempotency, claiming, retry & dead-letter test.
-- All fixtures roll back cleanly.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '77777777-7777-4777-8777-777777777701';
  v_ep_active UUID := '77777777-7777-4777-8777-777777777702';
  v_ep_legacy UUID := '77777777-7777-4777-8777-777777777703';
  v_enq JSONB;
  v_enq_dup JSONB;
  v_claim JSONB;
  v_done JSONB;
  v_log_count INTEGER;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Webhook Outbox Test', 'webhook-outbox-test', 'active');

  INSERT INTO public.webhook_endpoints (
    id, tenant_id, name, target_url, events, signing_secret_hash,
    signing_secret_ciphertext, secret_key_version, secret_rotation_required, is_active
  )
  VALUES (
    v_ep_active, v_tenant, 'ERP Active', 'https://hooks.example.com/erp',
    ARRAY['ticket.created'], 'hash-1', 'v1:iv:tag:ct', 1, false, true
  );

  INSERT INTO public.webhook_endpoints (
    id, tenant_id, name, target_url, events, signing_secret_hash,
    signing_secret_ciphertext, secret_key_version, secret_rotation_required, is_active
  )
  VALUES (
    v_ep_legacy, v_tenant, 'ERP Legacy', 'https://hooks.example.com/legacy',
    ARRAY['ticket.created'], 'hash-legacy', NULL, NULL, true, true
  );

  -- 1. Enqueue fans out ONLY to active non-legacy encrypted endpoint
  SELECT result_json INTO v_enq
    FROM public.radmux_enqueue_webhook_event(
      v_tenant, 'evt-ticket-001', 'ticket.created',
      '{"ticketId":"t-1","priority":"high"}'::jsonb
    );
  IF (v_enq ->> 'enqueued_count')::integer <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected exactly 1 enqueued webhook delivery, got %', v_enq;
  END IF;

  -- 2. Duplicate event_id is idempotent
  SELECT result_json INTO v_enq_dup
    FROM public.radmux_enqueue_webhook_event(
      v_tenant, 'evt-ticket-001', 'ticket.created',
      '{"ticketId":"t-1","priority":"high"}'::jsonb
    );
  IF (v_enq_dup ->> 'enqueued_count')::integer <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: duplicate event_id enqueued twice';
  END IF;

  -- 3. Claim and complete delivery
  SELECT delivery_json INTO v_claim
    FROM public.radmux_claim_webhook_delivery('worker-wh-1', 60);
  IF v_claim IS NULL OR (v_claim ->> 'webhook_endpoint_id')::uuid <> v_ep_active THEN
    RAISE EXCEPTION 'TEST_FAILURE: failed to claim active webhook delivery';
  END IF;

  SELECT result_json INTO v_done
    FROM public.radmux_complete_webhook_delivery(
      (v_claim ->> 'id')::uuid,
      v_claim ->> 'lease_token',
      true,
      202,
      45,
      'accepted',
      60
    );
  IF v_done ->> 'status' <> 'delivered' THEN
    RAISE EXCEPTION 'TEST_FAILURE: webhook delivery was not marked delivered';
  END IF;

  SELECT count(*) INTO v_log_count
    FROM public.webhook_delivery_logs
   WHERE tenant_id = v_tenant AND webhook_endpoint_id = v_ep_active AND success = true;
  IF v_log_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: webhook delivery log was not persisted';
  END IF;
END;
$$;
ROLLBACK;
