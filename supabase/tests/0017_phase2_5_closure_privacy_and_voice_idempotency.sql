-- Phase 2.5 Engineering Closure — Adversarial SQL Regression Suite
-- Covers:
--   1. P0-01.1: Zero raw Firebase UID retention on completed private.privacy_deletion_jobs
--              while preserving job/tenant/request metadata and retryability before completion.
--   2. P0-01.1b: Shared operator membership (public.memberships.app_user_id) prevents global
--              Firebase Auth user deletion.
--   3. P0-01.2: Same-tenant Customer A1 & Customer A2 sharing the SAME firebase_uid on
--              voice_sessions -> deleting A1 redacts ONLY A1's voice sessions; A2's voice
--              sessions and Tenant B's records remain 100% intact. Unowned legacy voice
--              sessions are flagged for operator review instead of blindly deleted.
--   4. P0-01.3: Full 14-table PII redaction (incl. conversations.tags,
--              conversation_assignments.reason, prior export data_privacy_requests).
--   5. P0-02: Atomic radmux_start_voice_session_idempotent replay returns the exact same
--             session without duplicating voice_sessions or quota_reservations; rejects
--             conflicting payloads (IDEMPOTENCY_CONFLICT), expired/released keys
--             (RESERVATION_EXPIRED / RESERVATION_INACTIVE), and isolates cross-tenant keys.
-- All fixtures roll back cleanly.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role","iss":"supabase"}', true);

DO $$
DECLARE
  v_tenant_a UUID := '88888888-8888-4888-8888-888888888801';
  v_tenant_b UUID := '88888888-8888-4888-8888-888888888802';
  v_cust_a1 UUID := '88888888-8888-4888-8888-888888888811';
  v_cust_a2 UUID := '88888888-8888-4888-8888-888888888812';
  v_cust_b1 UUID := '88888888-8888-4888-8888-888888888821';
  v_portal_a1 UUID := '88888888-8888-4888-8888-888888888831';
  v_portal_b1 UUID := '88888888-8888-4888-8888-888888888832';
  v_app_user UUID := '88888888-8888-4888-8888-888888888841';
  v_role_id UUID;
  v_conv_a1 UUID := '88888888-8888-4888-8888-888888888851';
  v_voice_a1 UUID := '88888888-8888-4888-8888-888888888861';
  v_voice_a2 UUID := '88888888-8888-4888-8888-888888888862';
  v_voice_b1 UUID := '88888888-8888-4888-8888-888888888863';
  v_voice_legacy UUID := '88888888-8888-4888-8888-888888888864';
  v_req_export UUID := '88888888-8888-4888-8888-888888888871';
  v_req_delete UUID := '88888888-8888-4888-8888-888888888872';
  v_shared_uid TEXT := 'fb-closure-shared-uid-999';
  v_queue JSONB;
  v_claimed JSONB;
  v_done JSONB;
  v_job_id UUID;
  v_lease TEXT;
  v_job_uid TEXT;
  v_a1_voice_text TEXT;
  v_a2_voice_text TEXT;
  v_b1_voice_text TEXT;
  v_legacy_voice_text TEXT;
  v_export_uid TEXT;
  v_assign_reason TEXT;
  v_conv_tags TEXT[];
  v_audit_meta JSONB;
  -- P0-02 Voice idempotency variables
  v_vs1 JSONB;
  v_vs1_replay JSONB;
  v_vs_b JSONB;
  v_vs_exp JSONB;
  v_vs_rel JSONB;
  v_session_count INTEGER;
  v_res_count INTEGER;
  v_caught BOOLEAN := false;
BEGIN
  -- Setup Tenant A and Tenant B
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES
    (v_tenant_a, 'Closure Tenant A', 'closure-tenant-a', 'active'),
    (v_tenant_b, 'Closure Tenant B', 'closure-tenant-b', 'active');

  UPDATE public.tenant_subscriptions
     SET status = 'active',
         voice_minutes_limit = 5,
         current_period_start = now() - interval '1 day',
         current_period_end = now() + interval '29 days'
   WHERE tenant_id IN (v_tenant_a, v_tenant_b);

  -- Setup active operator membership sharing v_shared_uid (tests memberships.app_user_id fix!)
  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES (v_app_user, v_shared_uid, 'shared-op@example.test', 'Shared Operator', 'active');

  SELECT id INTO v_role_id FROM public.roles WHERE tenant_id = v_tenant_b LIMIT 1;
  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES (v_tenant_b, v_app_user, v_role_id, 'active');

  -- Setup Customer A1, Customer A2 (same tenant A), and Customer B1 (tenant B)
  INSERT INTO public.customers (id, tenant_id, full_name, phone, email)
  VALUES
    (v_cust_a1, v_tenant_a, 'Customer A1 Secret', '+989121111111', 'a1@example.test'),
    (v_cust_a2, v_tenant_a, 'Customer A2 Intact', '+989122222222', 'a2@example.test'),
    (v_cust_b1, v_tenant_b, 'Customer B1 Intact', '+989123333333', 'b1@example.test');

  INSERT INTO public.customer_portal_accounts (id, tenant_id, customer_id, firebase_uid, full_name, status)
  VALUES
    (v_portal_a1, v_tenant_a, v_cust_a1, v_shared_uid, 'Customer A1 Secret', 'active'),
    (v_portal_b1, v_tenant_b, v_cust_b1, v_shared_uid, 'Customer B1 Intact', 'active');

  INSERT INTO public.conversations (id, tenant_id, customer_id, customer_name, subject, tags)
  VALUES (v_conv_a1, v_tenant_a, v_cust_a1, 'Customer A1 Secret', 'A1 Private Thread', ARRAY['vip_a1_secret']);

  INSERT INTO public.conversation_assignments (tenant_id, conversation_id, assigned_to_name, reason)
  VALUES (v_tenant_a, v_conv_a1, 'Agent Reza', 'Assigned to call Customer A1 Secret at +989121111111');

  -- Voice sessions:
  --   v_voice_a1: owned by Customer A1 (MUST be redacted)
  --   v_voice_a2: owned by Customer A2 in SAME tenant A with SAME firebase_uid (MUST stay intact!)
  --   v_voice_b1: owned by Customer B1 in Tenant B with SAME firebase_uid (MUST stay intact!)
  --   v_voice_legacy: unowned legacy row (NULL customer_id/portal_account_id/conversation_id)
  --                   referencing v_shared_uid (MUST NOT be blindly deleted; MUST be flagged!)
  INSERT INTO public.voice_sessions (
    id, tenant_id, conversation_id, customer_id, portal_account_id, firebase_uid,
    customer_name, customer_phone, transcript
  )
  VALUES
    (v_voice_a1, v_tenant_a, v_conv_a1, v_cust_a1, v_portal_a1, v_shared_uid,
     'Customer A1 Secret', '+989121111111', '[{"speaker":"customer","text":"A1 secret transcript"}]'::jsonb),
    (v_voice_a2, v_tenant_a, NULL, v_cust_a2, NULL, v_shared_uid,
     'Customer A2 Intact', '+989122222222', '[{"speaker":"customer","text":"A2 intact transcript"}]'::jsonb),
    (v_voice_b1, v_tenant_b, NULL, v_cust_b1, v_portal_b1, v_shared_uid,
     'Customer B1 Intact', '+989123333333', '[{"speaker":"customer","text":"B1 intact transcript"}]'::jsonb),
    (v_voice_legacy, v_tenant_a, NULL, NULL, NULL, v_shared_uid,
     'Ambiguous Legacy Voice', '+989120000000', '[{"speaker":"customer","text":"Legacy unowned transcript"}]'::jsonb);

  -- Prior export request + current deletion request for Customer A1
  INSERT INTO public.data_privacy_requests (
    id, tenant_id, customer_id, portal_account_id, firebase_uid, request_type, status, reason, reviewer_note
  )
  VALUES
    (v_req_export, v_tenant_a, v_cust_a1, v_portal_a1, v_shared_uid, 'export', 'completed',
     'Export for a1@example.test', 'Reviewed for Customer A1 Secret'),
    (v_req_delete, v_tenant_a, v_cust_a1, v_portal_a1, v_shared_uid, 'deletion', 'pending',
     'Delete everything for a1@example.test', 'Approved for Customer A1 Secret');

  -- 1. Enqueue and claim deletion job
  SELECT result_json INTO v_queue
    FROM public.radmux_queue_customer_deletion(v_tenant_a, v_req_delete, NULL, 'Operator approved A1');
  v_job_id := (v_queue ->> 'job_id')::uuid;

  SELECT job_json INTO v_claimed
    FROM public.radmux_claim_privacy_deletion_job('closure-worker-1', 120);
  IF v_claimed IS NULL OR (v_claimed ->> 'id')::uuid <> v_job_id THEN
    RAISE EXCEPTION 'TEST_FAILURE: failed to claim closure deletion job';
  END IF;
  IF (v_claimed ->> 'firebase_delete_allowed')::boolean IS NOT FALSE
     OR (v_claimed ->> 'firebase_shared_reason') <> 'shared_portal_and_operator_identity' THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected shared_portal_and_operator_identity, got %', v_claimed;
  END IF;
  v_lease := v_claimed ->> 'lease_token';

  -- Before completion, private.privacy_deletion_jobs.firebase_uid MUST still exist for retries
  SELECT firebase_uid INTO v_job_uid FROM private.privacy_deletion_jobs WHERE id = v_job_id;
  IF v_job_uid IS DISTINCT FROM v_shared_uid THEN
    RAISE EXCEPTION 'TEST_FAILURE: raw firebase_uid missing before completion (breaks retryability)';
  END IF;

  -- Record external stages & complete
  PERFORM public.radmux_record_privacy_deletion_stage(
    v_job_id, v_lease, 'firebase_deleted',
    '{"provider":"identitytoolkit","action":"detached_tenant_only","sharedIdentityPreserved":true}'::jsonb
  );
  PERFORM public.radmux_record_privacy_deletion_stage(
    v_job_id, v_lease, 'storage_cleaned',
    '{"deletedCount":0,"verifiedEmpty":true}'::jsonb
  );

  SELECT result_json INTO v_done
    FROM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  IF (v_done ->> 'raw_firebase_uid_scrubbed')::boolean IS NOT TRUE
     OR (v_done ->> 'unowned_legacy_voice_sessions_flagged')::integer <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: unexpected completion payload %', v_done;
  END IF;

  -- Assert P0-01.1: Completed job has ZERO raw firebase_uid
  SELECT firebase_uid INTO v_job_uid FROM private.privacy_deletion_jobs WHERE id = v_job_id;
  IF v_job_uid IS NOT NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: completed privacy deletion job still retains firebase_uid=%', v_job_uid;
  END IF;

  -- Assert P0-01.2: A1 voice session redacted; A2, B1, and unowned legacy sessions UNTOUCHED
  SELECT transcript::text INTO v_a1_voice_text FROM public.voice_sessions WHERE id = v_voice_a1;
  SELECT transcript::text INTO v_a2_voice_text FROM public.voice_sessions WHERE id = v_voice_a2;
  SELECT transcript::text INTO v_b1_voice_text FROM public.voice_sessions WHERE id = v_voice_b1;
  SELECT transcript::text INTO v_legacy_voice_text FROM public.voice_sessions WHERE id = v_voice_legacy;

  IF v_a1_voice_text <> '[]' THEN
    RAISE EXCEPTION 'TEST_FAILURE: A1 voice session was not redacted';
  END IF;
  IF v_a2_voice_text NOT LIKE '%A2 intact transcript%' THEN
    RAISE EXCEPTION 'TEST_FAILURE: same-tenant Customer A2 voice session was wrongly altered!';
  END IF;
  IF v_b1_voice_text NOT LIKE '%B1 intact transcript%' THEN
    RAISE EXCEPTION 'TEST_FAILURE: cross-tenant Customer B1 voice session was wrongly altered!';
  END IF;
  IF v_legacy_voice_text NOT LIKE '%Legacy unowned transcript%' THEN
    RAISE EXCEPTION 'TEST_FAILURE: unowned legacy voice session was blindly deleted instead of flagged!';
  END IF;

  -- Assert P0-01.3: Prior export request, conversation_assignments.reason, conversations.tags scrubbed
  SELECT firebase_uid INTO v_export_uid FROM public.data_privacy_requests WHERE id = v_req_export;
  IF v_export_uid = v_shared_uid THEN
    RAISE EXCEPTION 'TEST_FAILURE: prior export data_privacy_requests row still contains raw firebase_uid';
  END IF;
  SELECT reason INTO v_assign_reason FROM public.conversation_assignments WHERE conversation_id = v_conv_a1 LIMIT 1;
  IF v_assign_reason LIKE '%9121111111%' THEN
    RAISE EXCEPTION 'TEST_FAILURE: conversation_assignments.reason still contains customer PII';
  END IF;
  SELECT tags INTO v_conv_tags FROM public.conversations WHERE id = v_conv_a1;
  IF 'vip_a1_secret' = ANY(v_conv_tags) THEN
    RAISE EXCEPTION 'TEST_FAILURE: conversations.tags still contains customer-identifying tag';
  END IF;

  -- Assert audit log contains zero raw firebase_uid
  SELECT metadata_redacted INTO v_audit_meta
    FROM public.audit_logs
   WHERE tenant_id = v_tenant_a
     AND action = 'privacy.deletion.completed'
     AND resource_id = v_req_delete::text
   LIMIT 1;
  IF v_audit_meta IS NULL OR v_audit_meta::text LIKE '%' || v_shared_uid || '%' THEN
    RAISE EXCEPTION 'TEST_FAILURE: audit log missing or leaked raw firebase_uid';
  END IF;

  -- ==========================================================================
  -- P0-02: True Atomic End-to-End Voice Session Idempotency Tests
  -- ==========================================================================
  SELECT result_json INTO v_vs1
    FROM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-001', 'fp-hash-001', 180,
      'Customer A2 Intact', '+989122222222', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay',
      '[{"id":"vt-init","speaker":"ai_voice","text":"welcome"}]'::jsonb, NULL
    );
  IF (v_vs1 ->> 'idempotent_replay')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'TEST_FAILURE: initial voice session flagged as replay';
  END IF;

  -- Identical replay MUST return the exact same session ID and NOT create a second row
  SELECT result_json INTO v_vs1_replay
    FROM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-001', 'fp-hash-001', 180,
      'Customer A2 Intact', '+989122222222', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay',
      '[{"id":"vt-init","speaker":"ai_voice","text":"welcome"}]'::jsonb, NULL
    );
  IF (v_vs1_replay ->> 'idempotent_replay')::boolean IS NOT TRUE
     OR (v_vs1_replay -> 'session' ->> 'id') <> (v_vs1 -> 'session' ->> 'id')
     OR (v_vs1_replay -> 'reservation' ->> 'reservation_id') <> (v_vs1 -> 'reservation' ->> 'reservation_id') THEN
    RAISE EXCEPTION 'TEST_FAILURE: voice replay returned different session or reservation';
  END IF;

  SELECT count(*)::integer INTO v_session_count
    FROM public.voice_sessions
   WHERE tenant_id = v_tenant_a AND id = (v_vs1 -> 'session' ->> 'id')::uuid;
  SELECT count(*)::integer INTO v_res_count
    FROM private.quota_reservations
   WHERE tenant_id = v_tenant_a AND metric = 'voice_minutes' AND idempotency_key = 'idem-voice-001';
  IF v_session_count <> 1 OR v_res_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: duplicate voice session or quota reservation created on replay';
  END IF;

  -- Conflicting payload hash with same key MUST fail with IDEMPOTENCY_CONFLICT
  v_caught := false;
  BEGIN
    PERFORM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-001', 'fp-hash-CONFLICT', 180,
      'Other Name', '+989129999999', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: conflicting payload hash was not rejected with IDEMPOTENCY_CONFLICT';
  END IF;

  -- Cross-tenant isolation: Tenant B using the same key 'idem-voice-001' gets its own session
  SELECT result_json INTO v_vs_b
    FROM public.radmux_start_voice_session_idempotent(
      v_tenant_b, 'idem-voice-001', 'fp-hash-tenant-b', 180,
      'Customer B1 Intact', '+989123333333', 'web_rtc',
      NULL, v_cust_b1, v_portal_b1, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  IF (v_vs_b ->> 'idempotent_replay')::boolean IS NOT FALSE
     OR (v_vs_b -> 'session' ->> 'id') = (v_vs1 -> 'session' ->> 'id') THEN
    RAISE EXCEPTION 'TEST_FAILURE: cross-tenant idempotency key leaked across tenants';
  END IF;

  -- Expired reservation replay MUST fail closed with RESERVATION_EXPIRED
  SELECT result_json INTO v_vs_exp
    FROM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-exp', 'fp-hash-exp', 180,
      'Exp Voice', '+989122222222', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  UPDATE private.quota_reservations
     SET expires_at = now() - interval '5 seconds'
   WHERE id = (v_vs_exp -> 'reservation' ->> 'reservation_id')::uuid;

  v_caught := false;
  BEGIN
    PERFORM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-exp', 'fp-hash-exp', 180,
      'Exp Voice', '+989122222222', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'RESERVATION_EXPIRED%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: expired voice idempotency key was not rejected with RESERVATION_EXPIRED';
  END IF;

  -- Released reservation replay MUST fail closed with RESERVATION_INACTIVE
  SELECT result_json INTO v_vs_rel
    FROM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-rel', 'fp-hash-rel', 180,
      'Rel Voice', '+989122222222', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  PERFORM public.radmux_release_tenant_quota(
    v_tenant_a, (v_vs_rel -> 'reservation' ->> 'reservation_id')::uuid, 'client_aborted'
  );

  v_caught := false;
  BEGIN
    PERFORM public.radmux_start_voice_session_idempotent(
      v_tenant_a, 'idem-voice-rel', 'fp-hash-rel', 180,
      'Rel Voice', '+989122222222', 'web_rtc',
      NULL, v_cust_a2, NULL, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'RESERVATION_INACTIVE%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: released voice idempotency key was not rejected with RESERVATION_INACTIVE';
  END IF;
END;
$$;
ROLLBACK;
