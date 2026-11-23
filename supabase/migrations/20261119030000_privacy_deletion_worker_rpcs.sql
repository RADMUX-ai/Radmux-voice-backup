-- ============================================================================
-- RADMUX AI Phase 2.1 — Durable Privacy Deletion Worker RPCs & Redaction
-- Additive only. Extends private.privacy_deletion_jobs with lease locking,
-- retry backoff, legal hold, stage checkpoints, and service_role-only RPCs.
-- A privacy deletion request CANNOT be marked completed unless both Firebase
-- Auth deletion and Supabase Storage cleanup stages have been recorded.
-- ============================================================================
BEGIN;

ALTER TABLE private.privacy_deletion_jobs
  ADD COLUMN IF NOT EXISTS lease_token TEXT,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  ADD COLUMN IF NOT EXISTS legal_hold_reason TEXT,
  ADD COLUMN IF NOT EXISTS firebase_deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS storage_cleaned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS db_redacted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stage_checkpoints_json JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS privacy_deletion_jobs_claimable_idx
  ON private.privacy_deletion_jobs (status, next_retry_at, created_at)
  WHERE status IN ('queued', 'processing', 'awaiting_external_cleanup');

CREATE OR REPLACE FUNCTION public.radmux_claim_privacy_deletion_job(
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 120
)
RETURNS TABLE (job_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_worker TEXT := left(btrim(COALESCE(p_worker_id, '')), 120);
  v_lease_sec INTEGER := GREATEST(30, LEAST(COALESCE(p_lease_seconds, 120), 900));
  v_lease_token TEXT := replace(gen_random_uuid()::text, '-', '');
  v_job private.privacy_deletion_jobs%ROWTYPE;
  v_has_other_portal BOOLEAN := false;
  v_has_operator_membership BOOLEAN := false;
  v_firebase_delete_allowed BOOLEAN := true;
  v_firebase_shared_reason TEXT := NULL;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to claim privacy deletion jobs'
      USING ERRCODE = '42501';
  END IF;
  IF v_worker = '' THEN
    RAISE EXCEPTION 'worker_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT j.* INTO v_job
    FROM private.privacy_deletion_jobs j
   WHERE j.legal_hold_reason IS NULL
     AND j.attempts < j.max_attempts
     AND (
       (j.status IN ('queued', 'awaiting_external_cleanup') AND j.next_retry_at <= now())
       OR (j.status = 'processing' AND j.lease_expires_at IS NOT NULL AND j.lease_expires_at <= now())
     )
   ORDER BY j.next_retry_at ASC, j.created_at ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Cross-tenant Firebase identity safety guard:
  -- Never delete the global Firebase Auth user if the same firebase_uid is still
  -- bound to another active tenant portal account or an active operator membership.
  SELECT EXISTS (
    SELECT 1
      FROM public.customer_portal_accounts cpa
     WHERE cpa.firebase_uid = v_job.firebase_uid
       AND cpa.status <> 'suspended'
       AND NOT (cpa.tenant_id = v_job.tenant_id AND cpa.customer_id = v_job.customer_id)
  ) INTO v_has_other_portal;

  SELECT EXISTS (
    SELECT 1
      FROM public.app_users au
      JOIN public.memberships m ON m.app_user_id = au.id
     WHERE au.firebase_uid = v_job.firebase_uid
       AND m.status = 'active'
  ) INTO v_has_operator_membership;

  v_firebase_delete_allowed := NOT (v_has_other_portal OR v_has_operator_membership);
  IF v_has_other_portal AND v_has_operator_membership THEN
    v_firebase_shared_reason := 'shared_portal_and_operator_identity';
  ELSIF v_has_other_portal THEN
    v_firebase_shared_reason := 'shared_across_other_tenant_portal';
  ELSIF v_has_operator_membership THEN
    v_firebase_shared_reason := 'shared_with_active_operator_membership';
  END IF;

  UPDATE private.privacy_deletion_jobs
     SET status = 'processing',
         attempts = attempts + 1,
         lease_token = v_lease_token,
         lease_expires_at = now() + make_interval(secs => v_lease_sec),
         started_at = COALESCE(started_at, now()),
         stage_checkpoints_json = stage_checkpoints_json || jsonb_build_object(
           'lastClaimedBy', v_worker,
           'lastClaimedAt', now(),
           'firebaseDeleteAllowed', v_firebase_delete_allowed,
           'firebaseSharedReason', v_firebase_shared_reason
         ),
         updated_at = now()
   WHERE id = v_job.id
   RETURNING * INTO v_job;

  RETURN QUERY SELECT jsonb_build_object(
    'id', v_job.id,
    'tenant_id', v_job.tenant_id,
    'privacy_request_id', v_job.privacy_request_id,
    'customer_id', v_job.customer_id,
    'portal_account_id', v_job.portal_account_id,
    'firebase_uid', v_job.firebase_uid,
    'firebase_delete_allowed', v_firebase_delete_allowed,
    'firebase_shared_reason', v_firebase_shared_reason,
    'status', v_job.status,
    'attempts', v_job.attempts,
    'max_attempts', v_job.max_attempts,
    'lease_token', v_job.lease_token,
    'lease_expires_at', v_job.lease_expires_at,
    'firebase_deleted_at', v_job.firebase_deleted_at,
    'storage_cleaned_at', v_job.storage_cleaned_at,
    'db_redacted_at', v_job.db_redacted_at,
    'stage_checkpoints_json', v_job.stage_checkpoints_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_claim_privacy_deletion_job(TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_privacy_deletion_job(TEXT, INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_record_privacy_deletion_stage(
  p_job_id UUID,
  p_lease_token TEXT,
  p_stage TEXT,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (job_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_job private.privacy_deletion_jobs%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to record privacy deletion stage'
      USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL OR btrim(COALESCE(p_lease_token, '')) = ''
     OR p_stage NOT IN ('firebase_deleted', 'storage_cleaned')
     OR jsonb_typeof(COALESCE(p_metadata, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid privacy deletion stage arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job
    FROM private.privacy_deletion_jobs
   WHERE id = p_job_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'privacy deletion job not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.status <> 'processing' OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at IS NULL OR v_job.lease_expires_at <= now() THEN
    RAISE EXCEPTION 'privacy deletion job lease is invalid or expired' USING ERRCODE = '42501';
  END IF;

  UPDATE private.privacy_deletion_jobs
     SET firebase_deleted_at = CASE
           WHEN p_stage = 'firebase_deleted' THEN COALESCE(firebase_deleted_at, now())
           ELSE firebase_deleted_at
         END,
         storage_cleaned_at = CASE
           WHEN p_stage = 'storage_cleaned' THEN COALESCE(storage_cleaned_at, now())
           ELSE storage_cleaned_at
         END,
         stage_checkpoints_json = stage_checkpoints_json || jsonb_build_object(
           p_stage,
           jsonb_build_object('completedAt', now(), 'meta', COALESCE(p_metadata, '{}'::jsonb))
         ),
         updated_at = now()
   WHERE id = v_job.id
   RETURNING * INTO v_job;

  RETURN QUERY SELECT jsonb_build_object(
    'id', v_job.id,
    'status', v_job.status,
    'firebase_deleted_at', v_job.firebase_deleted_at,
    'storage_cleaned_at', v_job.storage_cleaned_at,
    'db_redacted_at', v_job.db_redacted_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_record_privacy_deletion_stage(UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_record_privacy_deletion_stage(UUID, TEXT, TEXT, JSONB)
  TO service_role;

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
  v_redacted_uid TEXT;
  v_conv_ids UUID[];
  v_ticket_ids UUID[];
  v_conv_id_texts TEXT[];
  v_ticket_id_texts TEXT[];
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

  v_redacted_uid := 'deleted:' || encode(pg_catalog.sha256(convert_to(v_job.firebase_uid || ':' || v_job.id::text, 'UTF8')), 'hex');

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

  -- 1. Redact customer CRM profile (strictly scoped to tenant_id + customer_id)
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

  -- 3. Redact portal accounts (including full_name, company_name, consents) & revoke invitations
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

  -- 4. Redact conversations, messages, internal conversation_notes & linked widget_sessions
  IF array_length(v_conv_ids, 1) IS NOT NULL THEN
    UPDATE public.conversations
       SET customer_name = v_redacted_label,
           customer_company = NULL,
           customer_phone = NULL,
           customer_email = NULL,
           subject = v_redacted_subject,
           handoff_reason = NULL,
           last_message_preview = v_redacted_body,
           status = 'closed',
           deleted_at = COALESCE(deleted_at, now()),
           updated_at = now()
     WHERE tenant_id = v_job.tenant_id
       AND id = ANY(v_conv_ids);

    UPDATE public.messages
       SET sender_name = CASE WHEN sender_type = 'customer' THEN v_redacted_label ELSE sender_name END,
           body = v_redacted_body,
           metadata = '{}'::jsonb
     WHERE tenant_id = v_job.tenant_id
       AND conversation_id = ANY(v_conv_ids);

    UPDATE public.conversation_notes
       SET author_name = v_redacted_operator_label,
           body = v_redacted_body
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

  -- 5. Redact tickets and all ticket_events comments/metadata referencing customer PII
  IF array_length(v_ticket_ids, 1) IS NOT NULL THEN
    UPDATE public.tickets
       SET customer_name = v_redacted_label,
           title = v_redacted_ticket_title,
           description = v_redacted_body,
           resolution_summary = NULL,
           status = 'closed',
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

  -- 6. Redact customer-owned voice sessions
  UPDATE public.voice_sessions
     SET customer_name = v_redacted_label,
         customer_phone = NULL,
         firebase_uid = NULL,
         transcript = '[]'::jsonb,
         detected_entities = ARRAY[]::TEXT[],
         status = 'completed',
         ended_at = COALESCE(ended_at, now())
   WHERE tenant_id = v_job.tenant_id
     AND (
       customer_id = v_job.customer_id
       OR firebase_uid = v_job.firebase_uid
       OR (array_length(v_conv_ids, 1) IS NOT NULL AND conversation_id = ANY(v_conv_ids))
     );

  -- 7. Delete customer-scoped notifications & redact operator-facing notifications referencing the customer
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

  -- 8. Complete job and privacy request atomically (scrubbing raw firebase_uid & reason PII)
  UPDATE private.privacy_deletion_jobs
     SET status = 'completed',
         db_redacted_at = now(),
         completed_at = now(),
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error = NULL,
         updated_at = now()
   WHERE id = v_job.id
   RETURNING * INTO v_job;

  UPDATE public.data_privacy_requests
     SET firebase_uid = v_redacted_uid,
         reason = v_redacted_body,
         status = 'completed',
         resolved_at = now(),
         updated_at = now()
   WHERE id = v_job.privacy_request_id
     AND tenant_id = v_job.tenant_id;

  -- 9. Append-only redacted audit trail (zero PII)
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
      'firebaseAction', COALESCE(v_job.stage_checkpoints_json -> 'firebase_deleted' -> 'meta' ->> 'action', 'recorded'),
      'storageCleanedAt', v_job.storage_cleaned_at,
      'dbRedactedAt', v_job.db_redacted_at
    )
  );

  RETURN QUERY SELECT jsonb_build_object(
    'job_id', v_job.id,
    'job_status', 'completed',
    'request_id', v_job.privacy_request_id,
    'request_status', 'completed',
    'completed_at', v_job.completed_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_complete_privacy_deletion_job(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_complete_privacy_deletion_job(UUID, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_fail_privacy_deletion_job(
  p_job_id UUID,
  p_lease_token TEXT,
  p_error_code TEXT,
  p_error_message TEXT,
  p_retry_delay_seconds INTEGER DEFAULT 60
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_job private.privacy_deletion_jobs%ROWTYPE;
  v_err TEXT := left(btrim(COALESCE(p_error_code, 'WORKER_ERROR')) || ': ' || btrim(COALESCE(p_error_message, '')), 1000);
  v_delay INTEGER := GREATEST(15, LEAST(COALESCE(p_retry_delay_seconds, 60), 86400));
  v_next_status TEXT;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to fail privacy deletion jobs'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
    FROM private.privacy_deletion_jobs
   WHERE id = p_job_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'privacy deletion job not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.status <> 'processing' OR v_job.lease_token IS DISTINCT FROM p_lease_token THEN
    RAISE EXCEPTION 'privacy deletion job lease is invalid' USING ERRCODE = '42501';
  END IF;

  IF v_job.attempts >= v_job.max_attempts THEN
    v_next_status := 'failed';
  ELSE
    v_next_status := 'queued';
  END IF;

  UPDATE private.privacy_deletion_jobs
     SET status = v_next_status,
         last_error = v_err,
         lease_token = NULL,
         lease_expires_at = NULL,
         next_retry_at = CASE
           WHEN v_next_status = 'queued' THEN now() + make_interval(secs => v_delay)
           ELSE next_retry_at
         END,
         updated_at = now()
   WHERE id = v_job.id
   RETURNING * INTO v_job;

  -- Request stays in_review until an external cleanup completes cleanly.
  UPDATE public.data_privacy_requests
     SET status = 'in_review',
         resolved_at = NULL,
         updated_at = now()
   WHERE id = v_job.privacy_request_id
     AND tenant_id = v_job.tenant_id;

  IF v_next_status = 'failed' THEN
    INSERT INTO public.notifications (
      tenant_id, recipient_scope, category, severity, title, body, reference_type, reference_id
    )
    VALUES (
      v_job.tenant_id,
      'operator',
      'security',
      'urgent',
      'توقف پردازش درخواست حذف حریم خصوصی',
      'پردازش حذف پس از رسیدن به سقف تلاش متوقف شد و نیازمند بررسی اپراتور است.',
      'data_privacy_requests',
      v_job.privacy_request_id::text
    );
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'job_id', v_job.id,
    'job_status', v_job.status,
    'request_id', v_job.privacy_request_id,
    'request_status', 'in_review',
    'attempts', v_job.attempts,
    'max_attempts', v_job.max_attempts,
    'next_retry_at', v_job.next_retry_at,
    'last_error', v_job.last_error
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_fail_privacy_deletion_job(UUID, TEXT, TEXT, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_fail_privacy_deletion_job(UUID, TEXT, TEXT, TEXT, INTEGER)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
