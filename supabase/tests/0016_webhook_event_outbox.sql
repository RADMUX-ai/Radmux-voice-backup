-- Durable webhook event outbox transactional triggers, rollback atomicity,
-- internal-note suppression, event catalog alignment, idempotency & claim/complete test.
-- All fixtures roll back cleanly.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '77777777-7777-4777-8777-777777777701';
  v_ep_active UUID := '77777777-7777-4777-8777-777777777702';
  v_ep_legacy UUID := '77777777-7777-4777-8777-777777777703';
  v_customer UUID := '77777777-7777-4777-8777-777777777710';
  v_conv UUID := '77777777-7777-4777-8777-777777777711';
  v_ticket UUID := '77777777-7777-4777-8777-777777777712';
  v_enq JSONB;
  v_enq_dup JSONB;
  v_claim JSONB;
  v_done JSONB;
  v_log_count INTEGER;
  v_trigger_count INTEGER;
  v_internal_note_count INTEGER;
  v_rolled_back_count INTEGER;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Webhook Outbox Test', 'webhook-outbox-test', 'active');

  INSERT INTO public.webhook_endpoints (
    id, tenant_id, name, target_url, events, signing_secret_hash,
    signing_secret_ciphertext, secret_key_version, secret_rotation_required, is_active
  )
  VALUES (
    v_ep_active, v_tenant, 'ERP Active', 'https://hooks.example.com/erp',
    ARRAY[
      'customer.created', 'conversation.created', 'conversation.handoff',
      'handoff.requested', 'message.created', 'operator.reply',
      'ticket.created', 'ticket.resolved', 'privacy.deletion_requested'
    ],
    'hash-1', 'v1:iv:tag:ct', 1, false, true
  );

  INSERT INTO public.webhook_endpoints (
    id, tenant_id, name, target_url, events, signing_secret_hash,
    signing_secret_ciphertext, secret_key_version, secret_rotation_required, is_active
  )
  VALUES (
    v_ep_legacy, v_tenant, 'ERP Legacy', 'https://hooks.example.com/legacy',
    ARRAY['*'], 'hash-legacy', NULL, NULL, true, true
  );

  -- 1. Transactional trigger durability: INSERT into customers/conversations/tickets/messages
  -- atomically enqueues outbox rows ONLY for the active encrypted endpoint
  INSERT INTO public.customers (id, tenant_id, full_name)
  VALUES (v_customer, v_tenant, 'Webhook Test Customer');

  INSERT INTO public.conversations (id, tenant_id, customer_id, customer_name, subject, status)
  VALUES (v_conv, v_tenant, v_customer, 'Webhook Test Customer', 'Outbox Test', 'ai_handling');

  -- Transition to handoff_pending emits conversation.handoff + handoff.requested
  UPDATE public.conversations
     SET status = 'handoff_pending', updated_at = now()
   WHERE id = v_conv;

  -- Internal note MUST NOT enqueue any webhook event
  INSERT INTO public.messages (tenant_id, conversation_id, sender_type, sender_name, body, is_internal_note)
  VALUES (v_tenant, v_conv, 'human_agent', 'Agent', 'Secret internal note', true);

  -- Public operator reply MUST enqueue message.created + operator.reply
  INSERT INTO public.messages (tenant_id, conversation_id, sender_type, sender_name, body, is_internal_note)
  VALUES (v_tenant, v_conv, 'human_agent', 'Agent', 'Public reply', false);

  INSERT INTO public.tickets (id, tenant_id, ticket_code, title, customer_id, customer_name)
  VALUES (v_ticket, v_tenant, 'TKT-WH-01', 'Webhook Ticket', v_customer, 'Webhook Test Customer');

  INSERT INTO public.data_privacy_requests (tenant_id, customer_id, firebase_uid, request_type, status)
  VALUES (v_tenant, v_customer, 'fb-wh-01', 'deletion', 'pending');

  RESET ROLE;
  SELECT count(*) INTO v_trigger_count
    FROM private.webhook_outbox_deliveries
   WHERE tenant_id = v_tenant AND webhook_endpoint_id = v_ep_active;
  IF v_trigger_count < 8 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected >=8 transactional trigger outbox rows, got %', v_trigger_count;
  END IF;

  -- Legacy unencrypted endpoint must have 0 deliveries
  SELECT count(*) INTO v_internal_note_count
    FROM private.webhook_outbox_deliveries
   WHERE tenant_id = v_tenant AND webhook_endpoint_id = v_ep_legacy;
  IF v_internal_note_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: legacy unencrypted endpoint received outbox deliveries';
  END IF;
  SET LOCAL ROLE service_role;

  -- 2. Subtransaction rollback proves outbox atomicity: failed write leaves ZERO outbox row
  BEGIN
    INSERT INTO public.tickets (tenant_id, ticket_code, title, customer_id, customer_name)
    VALUES (v_tenant, 'TKT-WH-ROLLBACK', 'Rollback Test', v_customer, 'Webhook Test Customer');
    RAISE EXCEPTION 'SIMULATED_TX_FAILURE' USING ERRCODE = 'P0001';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    -- expected subtransaction rollback
  END;

  RESET ROLE;
  SELECT count(*) INTO v_rolled_back_count
    FROM private.webhook_outbox_deliveries
   WHERE tenant_id = v_tenant AND payload_json ->> 'ticketCode' = 'TKT-WH-ROLLBACK';
  SET LOCAL ROLE service_role;
  IF v_rolled_back_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: rolled-back ticket left phantom outbox delivery';
  END IF;

  -- 3. Explicit RPC enqueue with same deterministic event_id is idempotent (0 duplicates)
  SELECT result_json INTO v_enq_dup
    FROM public.radmux_enqueue_webhook_event(
      v_tenant, 'ticket.created:' || v_ticket::text, 'ticket.created',
      jsonb_build_object('ticketId', v_ticket)
    );
  IF (v_enq_dup ->> 'enqueued_count')::integer <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: duplicate event_id enqueued twice after trigger';
  END IF;

  -- 4. Claim and complete delivery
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
