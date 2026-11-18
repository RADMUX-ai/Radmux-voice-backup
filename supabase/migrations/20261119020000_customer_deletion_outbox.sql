-- ============================================================================
-- RADMUX AI Phase 1.3 — Durable privacy deletion outbox
-- A request remains in_review until Firebase Auth + Storage cleanup are
-- independently confirmed by a trusted worker. This migration never marks
-- deletion completed on enqueue.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS private.privacy_deletion_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  privacy_request_id UUID NOT NULL UNIQUE REFERENCES public.data_privacy_requests(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  portal_account_id UUID REFERENCES public.customer_portal_accounts(id) ON DELETE SET NULL,
  firebase_uid TEXT NOT NULL CHECK (btrim(firebase_uid) <> ''),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'awaiting_external_cleanup', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

ALTER TABLE private.privacy_deletion_jobs OWNER TO postgres;
REVOKE ALL ON TABLE private.privacy_deletion_jobs FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS privacy_deletion_jobs_queue_idx
  ON private.privacy_deletion_jobs (status, created_at)
  WHERE status IN ('queued', 'failed');

CREATE OR REPLACE FUNCTION public.radmux_queue_customer_deletion(
  p_tenant_id UUID,
  p_request_id UUID,
  p_reviewer_user_id UUID,
  p_reviewer_note TEXT
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_request public.data_privacy_requests%ROWTYPE;
  v_job private.privacy_deletion_jobs%ROWTYPE;
  v_note TEXT := left(btrim(COALESCE(p_reviewer_note, '')), 2000);
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to queue privacy deletion'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'tenant and request IDs are required' USING ERRCODE = '22023';
  END IF;
  IF p_reviewer_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.id = p_reviewer_user_id AND u.status = 'active'
  ) THEN
    RAISE EXCEPTION 'reviewer identity is not active' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
    FROM public.data_privacy_requests r
   WHERE r.id = p_request_id AND r.tenant_id = p_tenant_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'privacy request not found for tenant'
      USING ERRCODE = 'P0002';
  END IF;
  IF v_request.request_type <> 'deletion' OR v_request.status IN ('completed', 'rejected') THEN
    RAISE EXCEPTION 'privacy request cannot be queued for deletion in its current state'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.data_privacy_requests
     SET status = 'in_review',
         resolved_at = NULL,
         reviewer_user_id = p_reviewer_user_id,
         reviewer_note = v_note,
         updated_at = now()
   WHERE id = v_request.id;

  IF v_request.portal_account_id IS NOT NULL THEN
    UPDATE public.customer_portal_accounts
       SET status = 'deletion_requested',
           deletion_requested_at = COALESCE(deletion_requested_at, now()),
           updated_at = now()
     WHERE id = v_request.portal_account_id
       AND tenant_id = p_tenant_id
       AND customer_id = v_request.customer_id;
  END IF;

  INSERT INTO private.privacy_deletion_jobs (
    tenant_id, privacy_request_id, customer_id, portal_account_id, firebase_uid, status
  )
  VALUES (
    p_tenant_id, v_request.id, v_request.customer_id,
    v_request.portal_account_id, v_request.firebase_uid, 'queued'
  )
  ON CONFLICT (privacy_request_id) DO UPDATE
    SET status = CASE
          WHEN private.privacy_deletion_jobs.status = 'failed' THEN 'queued'
          ELSE private.privacy_deletion_jobs.status
        END,
        last_error = CASE
          WHEN private.privacy_deletion_jobs.status = 'failed' THEN NULL
          ELSE private.privacy_deletion_jobs.last_error
        END,
        updated_at = now()
  RETURNING * INTO v_job;

  IF v_job.status = 'completed' THEN
    RAISE EXCEPTION 'privacy deletion job is already completed'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (
    tenant_id, actor_type, actor_id, action, resource_type, resource_id, metadata_redacted
  )
  VALUES (
    p_tenant_id,
    CASE WHEN p_reviewer_user_id IS NULL THEN 'system' ELSE 'user' END,
    p_reviewer_user_id,
    'privacy.deletion.queued',
    'data_privacy_requests',
    v_request.id::text,
    jsonb_build_object('jobId', v_job.id, 'requestType', 'deletion')
  );

  RETURN QUERY SELECT jsonb_build_object(
    'job_id', v_job.id,
    'job_status', v_job.status,
    'request_id', v_request.id,
    'request_status', 'in_review',
    'queued_at', v_job.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_queue_customer_deletion(UUID,UUID,UUID,TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_queue_customer_deletion(UUID,UUID,UUID,TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
