-- ============================================================================
-- RADMUX AI Phase 2.5 Engineering Closure — Additive Privacy & Voice Idempotency
--
-- Additive only (zero edits to any historical migration; preserves 41 public
-- tables; keeps all operational state inside private schema).
--
-- Corrections delivered:
--   1. P0-01.1: Drops NOT NULL on private.privacy_deletion_jobs.firebase_uid
--      with state-scoped CHECK constraints so unfinished/retrying jobs retain
--      firebase_uid while completed jobs MUST have firebase_uid = NULL (zero
--      raw Firebase UID retention after completion).
--   2. P0-01.1b: Fixes operator-membership join in radmux_claim_privacy_deletion_job
--      to use public.memberships.app_user_id (actual schema column).
--   3. P0-01.2: Replaces broad `OR firebase_uid = v_job.firebase_uid` voice
--      session redaction with strict verified ownership predicates
--      (tenant_id + customer_id / portal_account_id / customer-owned
--      conversation_ids) and conservative flagging of unowned legacy sessions.
--   4. P0-01.3: Completes 14-table PII redaction (adding conversations.tags,
--      conversation_assignments.reason, data_privacy_requests.reviewer_note,
--      and historical export requests for the same customer).
--   5. P0-02: Adds service_role-only SECURITY DEFINER RPC
--      public.radmux_start_voice_session_idempotent(...) to bind
--      (tenant_id, 'voice_minutes', idempotency_key, request_hash, voice_session_id)
--      atomically inside a single transaction with tenant_subscriptions FOR UPDATE.
-- ============================================================================
BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Zero Raw Firebase UID Retention on Completed Privacy Deletion Jobs
-- ----------------------------------------------------------------------------
ALTER TABLE private.privacy_deletion_jobs
  ALTER COLUMN firebase_uid DROP NOT NULL;

ALTER TABLE private.privacy_deletion_jobs
  DROP CONSTRAINT IF EXISTS privacy_deletion_jobs_firebase_uid_check;

ALTER TABLE private.privacy_deletion_jobs
  DROP CONSTRAINT IF EXISTS privacy_deletion_jobs_uid_lifecycle_check;

ALTER TABLE private.privacy_deletion_jobs
  ADD CONSTRAINT privacy_deletion_jobs_firebase_uid_check
    CHECK (firebase_uid IS NULL OR btrim(firebase_uid) <> ''),
  ADD CONSTRAINT privacy_deletion_jobs_uid_lifecycle_check
    CHECK (
      (status = 'completed' AND firebase_uid IS NULL)
      OR (status <> 'completed' AND firebase_uid IS NOT NULL)
    );

-- ----------------------------------------------------------------------------
-- 2. Fix radmux_claim_privacy_deletion_job (app_user_id + same/cross-tenant guard)
-- ----------------------------------------------------------------------------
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

  -- Cross-tenant / multi-account Firebase identity safety guard:
  -- Never delete the global Firebase Auth user if the same firebase_uid is still
  -- bound to another active portal account (in another tenant or another customer)
  -- or to any active operator membership (public.memberships.app_user_id).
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

-- ----------------------------------------------------------------------------
-- 3. Hardened radmux_complete_privacy_deletion_job:
--    - Strictly verified voice_sessions ownership (NEVER broad firebase_uid match)
--    - Full 14-table PII redaction (incl. tags, assignments, all customer requests)
--    - Atomic scrub of private.privacy_deletion_jobs.firebase_uid -> NULL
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

  -- Idempotent replay of already completed job (firebase_uid is already scrubbed to NULL).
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

  -- 4. Redact conversations, messages, internal notes, assignments & widget sessions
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
           metadata = '{}'::jsonb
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

  -- 6. Redact ONLY verified customer-owned voice sessions.
  -- NEVER match broadly on shared firebase_uid alone (prevents cross-customer deletion).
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
     AND (
       customer_id = v_job.customer_id
       OR (v_job.portal_account_id IS NOT NULL AND portal_account_id = v_job.portal_account_id)
       OR (array_length(v_conv_ids, 1) IS NOT NULL AND conversation_id = ANY(v_conv_ids))
     )
     AND (customer_id IS NULL OR customer_id = v_job.customer_id);

  -- Conservatively detect unowned legacy voice sessions referencing the same UID
  -- without customer_id / portal_account_id / conversation_id ownership proof.
  -- Route them for explicit operator review rather than risking cross-customer deletion.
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

  -- 8. Scrub raw firebase_uid & reason/reviewer_note across ALL privacy requests for this customer,
  --    and finalize the target deletion request status = 'completed'.
  UPDATE public.data_privacy_requests
     SET firebase_uid = v_redacted_uid,
         reason = CASE WHEN btrim(reason) <> '' THEN v_redacted_body ELSE '' END,
         reviewer_note = CASE WHEN btrim(reviewer_note) <> '' THEN v_redacted_reviewer_note ELSE '' END,
         status = CASE WHEN id = v_job.privacy_request_id THEN 'completed' ELSE status END,
         resolved_at = CASE WHEN id = v_job.privacy_request_id THEN now() ELSE resolved_at END,
         updated_at = now()
   WHERE tenant_id = v_job.tenant_id
     AND customer_id = v_job.customer_id;

  -- 9. Atomically scrub raw firebase_uid from the completed operational job record (ZERO PII)
  --    while preserving job ID, tenant ID, request ID, timestamps, and non-sensitive operational metadata.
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

  -- 10. Append-only redacted audit trail (strictly zero customer PII)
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
-- 4. P0-02: True Atomic End-to-End Voice Session Idempotency RPC
--    Atomically binds (tenant_id, 'voice_minutes', idempotency_key,
--    request_hash, voice_session_id) inside ONE transaction under
--    public.tenant_subscriptions FOR UPDATE.
-- ----------------------------------------------------------------------------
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
DECLARE
  v_role TEXT;
  v_sub public.tenant_subscriptions%ROWTYPE;
  v_existing private.quota_reservations%ROWTYPE;
  v_created_res private.quota_reservations%ROWTYPE;
  v_session public.voice_sessions%ROWTYPE;
  v_used NUMERIC := 0;
  v_reserved NUMERIC := 0;
  v_limit NUMERIC := 0;
  v_ttl INTEGER := GREATEST(30, LEAST(COALESCE(p_ttl_seconds, 180), 3600));
  v_idem TEXT := left(btrim(COALESCE(p_idempotency_key, '')), 200);
  v_req_hash TEXT := NULLIF(left(btrim(COALESCE(p_request_hash, '')), 128), '');
  v_session_id UUID := COALESCE(p_session_id, gen_random_uuid());
  v_dir TEXT := CASE
    WHEN p_direction IN ('inbound', 'outbound', 'web_rtc') THEN p_direction
    ELSE 'web_rtc'
  END;
  v_conn_mode TEXT := CASE
    WHEN p_connection_mode IN ('live_webrtc', 'live_ephemeral_session', 'live_server_relay', 'partial_text_relay', 'unconfigured')
      THEN p_connection_mode
    ELSE 'partial_text_relay'
  END;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to start idempotent voice sessions'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR v_idem = '' OR v_req_hash IS NULL THEN
    RAISE EXCEPTION 'tenant_id, idempotency_key, and request_hash are required'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize all concurrent voice start & quota operations for this tenant.
  SELECT * INTO v_sub
    FROM public.tenant_subscriptions s
   WHERE s.tenant_id = p_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED' USING ERRCODE = 'P0001';
  END IF;
  IF v_sub.status NOT IN ('active', 'trialing', 'past_due') THEN
    RAISE EXCEPTION 'SUBSCRIPTION_INACTIVE' USING ERRCODE = 'P0001';
  END IF;
  IF v_sub.current_period_end <= v_sub.current_period_start THEN
    RAISE EXCEPTION 'SUBSCRIPTION_PERIOD_INVALID' USING ERRCODE = 'P0001';
  END IF;
  IF now() >= v_sub.current_period_end THEN
    RAISE EXCEPTION 'SUBSCRIPTION_PERIOD_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  -- Reclaim expired reservations first so expired keys cannot be silently reused.
  UPDATE private.quota_reservations
     SET status = 'expired',
         release_reason = COALESCE(release_reason, 'ttl_expired'),
         updated_at = now()
   WHERE tenant_id = p_tenant_id
     AND metric = 'voice_minutes'
     AND status = 'reserved'
     AND expires_at <= now();

  -- Check durable idempotency binding (tenant_id, 'voice_minutes', idempotency_key).
  SELECT * INTO v_existing
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = 'voice_minutes'
     AND r.idempotency_key = v_idem
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.reserved_amount <> 1
       OR (v_req_hash IS DISTINCT FROM v_existing.request_hash) THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT:payload_or_amount_mismatch'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.status = 'expired' THEN
      RAISE EXCEPTION 'RESERVATION_EXPIRED:idempotency_key_expired'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.status = 'released' THEN
      RAISE EXCEPTION 'RESERVATION_INACTIVE:idempotency_key_released'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.resource_id IS NULL THEN
      RAISE EXCEPTION 'RESERVATION_INACTIVE:missing_voice_session_binding'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_session
      FROM public.voice_sessions vs
     WHERE vs.id = v_existing.resource_id::uuid
       AND vs.tenant_id = p_tenant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RESERVATION_INACTIVE:bound_voice_session_missing'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN QUERY SELECT jsonb_build_object(
      'idempotent_replay', true,
      'session', to_jsonb(v_session),
      'reservation', jsonb_build_object(
        'reservation_id', v_existing.id,
        'tenant_id', v_existing.tenant_id,
        'metric', v_existing.metric,
        'resource_id', v_existing.resource_id,
        'status', v_existing.status,
        'reserved_amount', v_existing.reserved_amount,
        'settled_amount', v_existing.settled_amount,
        'idempotent_replay', true,
        'expires_at', v_existing.expires_at
      )
    );
    RETURN;
  END IF;

  -- Fresh key: enforce voice_minutes cap atomically before inserting session + reservation.
  v_limit := v_sub.voice_minutes_limit;
  SELECT COALESCE(sum(vs.duration_seconds), 0)::numeric / 60 INTO v_used
    FROM public.voice_sessions vs
   WHERE vs.tenant_id = p_tenant_id
     AND vs.started_at >= v_sub.current_period_start
     AND vs.started_at < v_sub.current_period_end
     AND (
       vs.status = 'completed'
       OR (
         vs.status IN ('active', 'handoff_queued')
         AND NOT EXISTS (
           SELECT 1
             FROM private.quota_reservations qr
            WHERE qr.tenant_id = p_tenant_id
              AND qr.metric = 'voice_minutes'
              AND qr.status = 'reserved'
              AND qr.expires_at > now()
              AND qr.resource_id = vs.id::text
         )
       )
     );

  SELECT COALESCE(sum(r.reserved_amount), 0)::numeric INTO v_reserved
    FROM private.quota_reservations r
   WHERE r.tenant_id = p_tenant_id
     AND r.metric = 'voice_minutes'
     AND r.status = 'reserved'
     AND r.period_start = v_sub.current_period_start
     AND r.period_end = v_sub.current_period_end
     AND r.expires_at > now();

  IF (v_used + v_reserved + 1) > v_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED:voice_minutes:%:%', (v_used + v_reserved), v_limit
      USING ERRCODE = 'P0001';
  END IF;

  -- Atomically insert voice_sessions AND private.quota_reservations in the SAME transaction.
  INSERT INTO public.voice_sessions (
    id,
    tenant_id,
    conversation_id,
    customer_id,
    portal_account_id,
    firebase_uid,
    customer_name,
    customer_phone,
    direction,
    status,
    model_used,
    connection_mode,
    implementation_status,
    turn_count,
    duration_seconds,
    transcript,
    detected_entities,
    grounded_citations,
    started_at
  )
  VALUES (
    v_session_id,
    p_tenant_id,
    p_conversation_id,
    p_customer_id,
    p_portal_account_id,
    NULLIF(btrim(COALESCE(p_firebase_uid, '')), ''),
    COALESCE(NULLIF(btrim(p_customer_name), ''), 'مشتری تماس صوتی'),
    COALESCE(NULLIF(btrim(p_customer_phone), ''), '09120000000'),
    v_dir,
    'active',
    'gemini-3.8-live',
    v_conn_mode,
    'PARTIAL',
    0,
    0,
    COALESCE(p_initial_transcript, '[]'::jsonb),
    ARRAY[]::TEXT[],
    '[]'::jsonb,
    now()
  )
  RETURNING * INTO v_session;

  INSERT INTO private.quota_reservations (
    tenant_id,
    metric,
    idempotency_key,
    request_hash,
    resource_id,
    reserved_amount,
    status,
    period_start,
    period_end,
    expires_at
  )
  VALUES (
    p_tenant_id,
    'voice_minutes',
    v_idem,
    v_req_hash,
    v_session.id::text,
    1,
    'reserved',
    v_sub.current_period_start,
    v_sub.current_period_end,
    now() + make_interval(secs => v_ttl)
  )
  RETURNING * INTO v_created_res;

  RETURN QUERY SELECT jsonb_build_object(
    'idempotent_replay', false,
    'session', to_jsonb(v_session),
    'reservation', jsonb_build_object(
      'reservation_id', v_created_res.id,
      'tenant_id', v_created_res.tenant_id,
      'metric', v_created_res.metric,
      'resource_id', v_created_res.resource_id,
      'status', v_created_res.status,
      'reserved_amount', v_created_res.reserved_amount,
      'used_before', v_used,
      'reserved_before', v_reserved,
      'limit', v_limit,
      'idempotent_replay', false,
      'expires_at', v_created_res.expires_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_start_voice_session_idempotent(
  UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.radmux_start_voice_session_idempotent(
  UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, UUID, UUID, UUID, TEXT, TEXT, JSONB, UUID
) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
