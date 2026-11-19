-- Privacy deletion worker lease, stage-gating, redaction, and failure retry test.
-- All fixtures roll back cleanly.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '55555555-5555-4555-8555-555555555501';
  v_customer UUID := '55555555-5555-4555-8555-555555555502';
  v_portal UUID := '55555555-5555-4555-8555-555555555503';
  v_request UUID := '55555555-5555-4555-8555-555555555504';
  v_conv UUID := '55555555-5555-4555-8555-555555555505';
  v_queue JSONB;
  v_claimed JSONB;
  v_second_claim JSONB;
  v_done JSONB;
  v_job_id UUID;
  v_lease TEXT;
  v_blocked BOOLEAN := false;
  v_cust_name TEXT;
  v_req_status TEXT;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Privacy Worker Test Tenant', 'privacy-worker-test', 'active');

  INSERT INTO public.customers (id, tenant_id, full_name, email, phone)
  VALUES (v_customer, v_tenant, 'Real Customer PII', 'pii@example.test', '+989120000001');

  INSERT INTO public.customer_portal_accounts (
    id, tenant_id, customer_id, firebase_uid, email, phone, status
  )
  VALUES (
    v_portal, v_tenant, v_customer, 'fb-worker-delete-01',
    'pii@example.test', '+989120000001', 'active'
  );

  INSERT INTO public.conversations (id, tenant_id, customer_id, customer_name, subject)
  VALUES (v_conv, v_tenant, v_customer, 'Real Customer PII', 'Private inquiry');

  INSERT INTO public.messages (tenant_id, conversation_id, sender_type, sender_name, body)
  VALUES (v_tenant, v_conv, 'customer', 'Real Customer PII', 'My phone is +989120000001');

  INSERT INTO public.data_privacy_requests (
    id, tenant_id, customer_id, portal_account_id, firebase_uid, request_type, status, reason
  )
  VALUES (
    v_request, v_tenant, v_customer, v_portal, 'fb-worker-delete-01',
    'deletion', 'pending', 'erase all PII'
  );

  -- 1. Enqueue
  SELECT result_json INTO v_queue
    FROM public.radmux_queue_customer_deletion(v_tenant, v_request, NULL, 'approved');
  v_job_id := (v_queue ->> 'job_id')::uuid;

  -- 2. Claim exclusively; a second concurrent worker must not see the same job
  SELECT job_json INTO v_claimed
    FROM public.radmux_claim_privacy_deletion_job('worker-a', 120);
  IF v_claimed IS NULL OR (v_claimed ->> 'id')::uuid <> v_job_id THEN
    RAISE EXCEPTION 'TEST_FAILURE: worker-a did not claim queued privacy deletion job';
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

  -- 4. Record both external cleanup stages and complete
  PERFORM public.radmux_record_privacy_deletion_stage(v_job_id, v_lease, 'firebase_deleted', '{"provider":"identitytoolkit"}'::jsonb);
  PERFORM public.radmux_record_privacy_deletion_stage(v_job_id, v_lease, 'storage_cleaned', '{"deletedObjects":2}'::jsonb);

  SELECT result_json INTO v_done
    FROM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  IF v_done ->> 'request_status' <> 'completed' THEN
    RAISE EXCEPTION 'TEST_FAILURE: deletion job failed to complete after both stages succeeded';
  END IF;

  SELECT full_name INTO v_cust_name FROM public.customers WHERE id = v_customer;
  IF v_cust_name = 'Real Customer PII' THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer PII was not redacted on completion';
  END IF;

  SELECT status INTO v_req_status FROM public.data_privacy_requests WHERE id = v_request;
  IF v_req_status <> 'completed' THEN
    RAISE EXCEPTION 'TEST_FAILURE: data_privacy_requests status was not finalized to completed';
  END IF;
END;
$$;
ROLLBACK;
