-- Privacy deletion queue test. All fixtures and outbox entries roll back.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant UUID := '44444444-4444-4444-8444-444444444444';
  v_customer UUID := '44444444-4444-4444-8444-444444444445';
  v_portal UUID := '44444444-4444-4444-8444-444444444446';
  v_request UUID := '44444444-4444-4444-8444-444444444447';
  v_result JSONB;
  v_job_id UUID;
  v_job_count INTEGER;
  v_status TEXT;
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES (v_tenant, 'Privacy deletion test', 'privacy-deletion-test', 'active');

  INSERT INTO public.customers (id, tenant_id, full_name, email, phone)
  VALUES (v_customer, v_tenant, 'Privacy Test Customer', 'privacy-customer@example.test', '+10000000000');

  INSERT INTO public.customer_portal_accounts (
    id, tenant_id, customer_id, firebase_uid, email, phone, status
  )
  VALUES (
    v_portal, v_tenant, v_customer, 'fb-privacy-deletion-test',
    'privacy-customer@example.test', '+10000000000', 'active'
  );

  INSERT INTO public.data_privacy_requests (
    id, tenant_id, customer_id, portal_account_id, firebase_uid, request_type, status, reason
  )
  VALUES (
    v_request, v_tenant, v_customer, v_portal, 'fb-privacy-deletion-test',
    'deletion', 'pending', 'customer requested deletion'
  );

  SELECT result_json INTO v_result
    FROM public.radmux_queue_customer_deletion(v_tenant, v_request, NULL, 'approved for processing');
  v_job_id := (v_result ->> 'job_id')::uuid;
  IF v_result ->> 'request_status' <> 'in_review' OR v_job_id IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: privacy deletion was not placed in the processing queue';
  END IF;

  SELECT status INTO v_status FROM public.data_privacy_requests WHERE id = v_request;
  IF v_status <> 'in_review' THEN
    RAISE EXCEPTION 'TEST_FAILURE: deletion request was falsely marked complete';
  END IF;

  SELECT status INTO v_status FROM public.customer_portal_accounts WHERE id = v_portal;
  IF v_status <> 'deletion_requested' THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer portal access was not suspended for deletion';
  END IF;

  SELECT count(*) INTO v_job_count
    FROM private.privacy_deletion_jobs
   WHERE id = v_job_id AND privacy_request_id = v_request AND status = 'queued';
  IF v_job_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: privacy deletion outbox job missing';
  END IF;

  -- Enqueue is idempotent: repeated approval must not duplicate the job.
  SELECT result_json INTO v_result
    FROM public.radmux_queue_customer_deletion(v_tenant, v_request, NULL, 'retry');
  IF (v_result ->> 'job_id')::uuid <> v_job_id THEN
    RAISE EXCEPTION 'TEST_FAILURE: repeat queue call created a second job';
  END IF;
  SELECT count(*) INTO v_job_count
    FROM private.privacy_deletion_jobs WHERE privacy_request_id = v_request;
  IF v_job_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: privacy deletion queue is not idempotent';
  END IF;
END;
$$;
ROLLBACK;
