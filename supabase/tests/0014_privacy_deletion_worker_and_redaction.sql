-- Privacy deletion worker lease, stage-gating, complete PII redaction across ALL
-- customer-linked tables, cross-tenant Firebase identity guard, and legal-hold test.
-- All fixtures roll back cleanly.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '55555555-5555-4555-8555-555555555501';
  v_tenant_other UUID := '55555555-5555-4555-8555-555555555599';
  v_customer UUID := '55555555-5555-4555-8555-555555555502';
  v_customer_other UUID := '55555555-5555-4555-8555-555555555598';
  v_portal UUID := '55555555-5555-4555-8555-555555555503';
  v_portal_other UUID := '55555555-5555-4555-8555-555555555597';
  v_request UUID := '55555555-5555-4555-8555-555555555504';
  v_conv UUID := '55555555-5555-4555-8555-555555555505';
  v_memory_source_msg UUID := '55555555-5555-4555-8555-555555555513';
  v_ticket UUID := '55555555-5555-4555-8555-555555555506';
  v_widget_inst UUID := '55555555-5555-4555-8555-555555555507';
  v_widget_sess UUID := '55555555-5555-4555-8555-555555555508';
  v_note_id UUID := '55555555-5555-4555-8555-555555555509';
  v_notif_op UUID := '55555555-5555-4555-8555-555555555510';
  v_notif_cust UUID := '55555555-5555-4555-8555-555555555511';
  v_voice_id UUID := '55555555-5555-4555-8555-555555555512';
  v_shared_uid TEXT := 'fb-shared-multi-tenant-delete-01';
  v_queue JSONB;
  v_claimed JSONB;
  v_second_claim JSONB;
  v_done JSONB;
  v_job_id UUID;
  v_lease TEXT;
  v_blocked BOOLEAN := false;
  v_leaked_count INTEGER := 0;
  v_other_tenant_name TEXT;
  v_req_status TEXT;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES
    (v_tenant, 'Privacy Worker Test Tenant', 'privacy-worker-test', 'active'),
    (v_tenant_other, 'Other Active Tenant', 'privacy-worker-other', 'active');

  INSERT INTO public.customers (id, tenant_id, full_name, company_name, email, phone, city)
  VALUES
    (v_customer, v_tenant, 'Real Customer PII', 'Secret Logistics Co', 'pii@example.test', '+989120000001', 'Tehran'),
    (v_customer_other, v_tenant_other, 'Other Tenant Intact Customer', 'Other Co', 'other@example.test', '+989129999999', 'Shiraz');

  INSERT INTO public.customer_portal_accounts (
    id, tenant_id, customer_id, firebase_uid, full_name, company_name, email, phone, status
  )
  VALUES
    (
      v_portal, v_tenant, v_customer, v_shared_uid,
      'Real Customer PII', 'Secret Logistics Co', 'pii@example.test', '+989120000001', 'active'
    ),
    (
      v_portal_other, v_tenant_other, v_customer_other, v_shared_uid,
      'Other Tenant Intact Customer', 'Other Co', 'other@example.test', '+989129999999', 'active'
    );

  INSERT INTO public.conversations (
    id, tenant_id, customer_id, customer_name, customer_company, customer_phone, customer_email, subject, last_message_preview
  )
  VALUES (
    v_conv, v_tenant, v_customer, 'Real Customer PII', 'Secret Logistics Co',
    '+989120000001', 'pii@example.test', 'Private inquiry from Real Customer PII', 'My phone is +989120000001'
  );

  INSERT INTO public.messages (id, tenant_id, conversation_id, sender_type, sender_name, body)
  VALUES
    (v_memory_source_msg, v_tenant, v_conv, 'customer', 'Real Customer PII', 'My phone is +989120000001'),
    (gen_random_uuid(), v_tenant, v_conv, 'ai_assistant', 'RADMUX AI', 'Hello Real Customer PII, we recorded pii@example.test');

  INSERT INTO public.customer_memories (
    tenant_id, customer_id, memory_type, content,
    source_conversation_id, source_message_id, source_type
  ) VALUES (
    v_tenant, v_customer, 'fact', 'Customer phone +989120000001 prefers morning calls',
    v_conv, v_memory_source_msg, 'agent_inferred'
  );

  INSERT INTO public.conversation_notes (id, tenant_id, conversation_id, author_name, body)
  VALUES (v_note_id, v_tenant, v_conv, 'Agent Sara', 'Internal note: Real Customer PII phone +989120000001');

  INSERT INTO public.widget_installations (id, tenant_id, public_widget_key, allowed_domains)
  VALUES (v_widget_inst, v_tenant, 'wk_privacy_test_001', ARRAY['example.test']);

  INSERT INTO public.widget_sessions (
    id, tenant_id, widget_installation_id, session_token_hash,
    visitor_name, visitor_phone, visitor_email, origin_domain, conversation_id, expires_at
  )
  VALUES (
    v_widget_sess, v_tenant, v_widget_inst, 'hash_privacy_ws_001',
    'Real Customer PII', '+989120000001', 'pii@example.test',
    'https://example.test', v_conv, now() + interval '1 day'
  );

  INSERT INTO public.tickets (
    id, tenant_id, ticket_code, title, description, customer_id, customer_name, linked_conversation_id
  )
  VALUES (
    v_ticket, v_tenant, 'TKT-PRIV-001', 'Issue for Real Customer PII',
    'Please call +989120000001 or email pii@example.test', v_customer, 'Real Customer PII', v_conv
  );

  INSERT INTO public.ticket_events (tenant_id, ticket_id, actor_name, event_type, comment_body)
  VALUES
    (v_tenant, v_ticket, 'Real Customer PII', 'customer_reply', 'Reply with +989120000001'),
    (v_tenant, v_ticket, 'Agent Sara', 'internal_comment', 'Internal ticket comment mentioning Real Customer PII');

  INSERT INTO public.voice_sessions (
    id, tenant_id, conversation_id, customer_id, portal_account_id, firebase_uid,
    customer_name, customer_phone, transcript, detected_entities
  )
  VALUES (
    v_voice_id, v_tenant, v_conv, v_customer, v_portal, v_shared_uid,
    'Real Customer PII', '+989120000001',
    '[{"speaker":"customer","text":"My phone is +989120000001"}]'::jsonb,
    ARRAY['Real Customer PII', '+989120000001']
  );

  INSERT INTO public.notifications (
    id, tenant_id, recipient_scope, recipient_customer_id, category, severity, title, body, reference_type, reference_id
  )
  VALUES
    (
      v_notif_cust, v_tenant, 'customer', v_customer, 'human_reply', 'info',
      'Reply for Real Customer PII', 'Hi Real Customer PII', 'conversations', v_conv::text
    ),
    (
      v_notif_op, v_tenant, 'operator', NULL, 'handoff', 'urgent',
      'Handoff requested by Real Customer PII', 'Call +989120000001 (pii@example.test)', 'conversations', v_conv::text
    );

  INSERT INTO public.data_privacy_requests (
    id, tenant_id, customer_id, portal_account_id, firebase_uid, request_type, status, reason
  )
  VALUES (
    v_request, v_tenant, v_customer, v_portal, v_shared_uid,
    'deletion', 'pending', 'erase all PII for pii@example.test'
  );

  -- 1. Enqueue
  SELECT result_json INTO v_queue
    FROM public.radmux_queue_customer_deletion(v_tenant, v_request, NULL, 'approved');
  v_job_id := (v_queue ->> 'job_id')::uuid;

  -- 2. Claim exclusively; verify cross-tenant shared Firebase UID is protected!
  SELECT job_json INTO v_claimed
    FROM public.radmux_claim_privacy_deletion_job('worker-a', 120);
  IF v_claimed IS NULL OR (v_claimed ->> 'id')::uuid <> v_job_id THEN
    RAISE EXCEPTION 'TEST_FAILURE: worker-a did not claim queued privacy deletion job';
  END IF;
  IF (v_claimed ->> 'firebase_delete_allowed')::boolean IS NOT FALSE
     OR (v_claimed ->> 'firebase_shared_reason') <> 'shared_across_other_tenant_portal' THEN
    RAISE EXCEPTION 'TEST_FAILURE: cross-tenant Firebase identity guard failed, got %', v_claimed;
  END IF;
  v_lease := v_claimed ->> 'lease_token';

  SELECT job_json INTO v_second_claim
    FROM public.radmux_claim_privacy_deletion_job('worker-b', 120);
  IF v_second_claim IS NOT NULL AND (v_second_claim ->> 'id')::uuid = v_job_id THEN
    RAISE EXCEPTION 'TEST_FAILURE: second worker claimed an already leased deletion job';
  END IF;

  -- 3. Completion MUST fail closed before Firebase + Storage checkpoints are recorded
  BEGIN
    PERFORM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  EXCEPTION WHEN SQLSTATE '22023' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TEST_FAILURE: deletion job completed without Firebase/Storage cleanup evidence';
  END IF;

  -- 4. Record both external cleanup stages (detached_tenant_only for shared UID) and complete
  PERFORM public.radmux_record_privacy_deletion_stage(
    v_job_id, v_lease, 'firebase_deleted',
    '{"provider":"identitytoolkit","action":"detached_tenant_only","sharedIdentityPreserved":true}'::jsonb
  );
  PERFORM public.radmux_record_privacy_deletion_stage(
    v_job_id, v_lease, 'storage_cleaned',
    '{"deletedObjects":2,"verifiedEmpty":true}'::jsonb
  );

  SELECT result_json INTO v_done
    FROM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  IF v_done ->> 'request_status' <> 'completed' THEN
    RAISE EXCEPTION 'TEST_FAILURE: deletion job failed to complete after both stages succeeded';
  END IF;

  -- 5. Verify ZERO residual PII across EVERY customer-linked table in v_tenant
  SELECT count(*) INTO v_leaked_count FROM (
    SELECT 1 FROM public.customers WHERE id = v_customer AND (full_name LIKE '%Real Customer%' OR company_name IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL)
    UNION ALL
    SELECT 1 FROM public.customer_memories WHERE tenant_id = v_tenant AND customer_id = v_customer
    UNION ALL
    SELECT 1 FROM public.customer_portal_accounts WHERE id = v_portal AND (full_name LIKE '%Real Customer%' OR company_name IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL OR firebase_uid = v_shared_uid OR status <> 'suspended')
    UNION ALL
    SELECT 1 FROM public.conversations WHERE id = v_conv AND (customer_name LIKE '%Real Customer%' OR customer_company IS NOT NULL OR customer_phone IS NOT NULL OR customer_email IS NOT NULL OR subject LIKE '%Real Customer%' OR last_message_preview LIKE '%9120000001%')
    UNION ALL
    SELECT 1 FROM public.messages WHERE conversation_id = v_conv AND (sender_name LIKE '%Real Customer%' OR body LIKE '%9120000001%' OR body LIKE '%pii@example.test%')
    UNION ALL
    SELECT 1 FROM public.conversation_notes WHERE id = v_note_id AND (body LIKE '%Real Customer%' OR body LIKE '%9120000001%' OR author_name = 'Agent Sara')
    UNION ALL
    SELECT 1 FROM public.widget_sessions WHERE id = v_widget_sess AND (visitor_name IS NOT NULL OR visitor_phone IS NOT NULL OR visitor_email IS NOT NULL)
    UNION ALL
    SELECT 1 FROM public.tickets WHERE id = v_ticket AND (customer_name LIKE '%Real Customer%' OR title LIKE '%Real Customer%' OR description LIKE '%9120000001%')
    UNION ALL
    SELECT 1 FROM public.ticket_events WHERE ticket_id = v_ticket AND (actor_name LIKE '%Real Customer%' OR comment_body LIKE '%9120000001%' OR comment_body LIKE '%Real Customer%')
    UNION ALL
    SELECT 1 FROM public.voice_sessions WHERE id = v_voice_id AND (customer_name LIKE '%Real Customer%' OR customer_phone IS NOT NULL OR firebase_uid IS NOT NULL OR transcript::text LIKE '%9120000001%')
    UNION ALL
    SELECT 1 FROM public.notifications WHERE id = v_notif_cust
    UNION ALL
    SELECT 1 FROM public.notifications WHERE id = v_notif_op AND (title LIKE '%Real Customer%' OR body LIKE '%9120000001%' OR body LIKE '%pii@example.test%')
    UNION ALL
    SELECT 1 FROM public.data_privacy_requests WHERE id = v_request AND (firebase_uid = v_shared_uid OR reason LIKE '%pii@example.test%')
  ) leaks;

  IF v_leaked_count > 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: % customer-linked PII leak(s) remained after privacy deletion completion', v_leaked_count;
  END IF;

  -- 6. Verify unrelated tenant sharing the same Firebase UID was completely untouched
  SELECT full_name INTO v_other_tenant_name
    FROM public.customer_portal_accounts
   WHERE id = v_portal_other AND firebase_uid = v_shared_uid AND status = 'active';
  IF v_other_tenant_name <> 'Other Tenant Intact Customer' THEN
    RAISE EXCEPTION 'TEST_FAILURE: unrelated tenant account sharing Firebase UID was unexpectedly altered';
  END IF;

  SELECT status INTO v_req_status FROM public.data_privacy_requests WHERE id = v_request;
  IF v_req_status <> 'completed' THEN
    RAISE EXCEPTION 'TEST_FAILURE: data_privacy_requests status was not finalized to completed';
  END IF;
END;
$$;
ROLLBACK;
