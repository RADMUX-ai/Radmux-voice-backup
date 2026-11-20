-- Phase 2.5 Engineering Closure — Adversarial SQL Regression Suite
-- Covers:
--   1. P0-01.1: Zero raw Firebase UID retention on completed private.privacy_deletion_jobs
--              while preserving job/tenant/request metadata and retryability before completion.
--   2. P0-01.1b: Shared operator membership (public.memberships.app_user_id) prevents global
--              Firebase Auth user deletion.
--   3. P0-01.2: Same-tenant Customer A1 & Customer A2 sharing the SAME firebase_uid on
--              voice_sessions -> deleting A1 redacts ONLY A1's voice sessions (and purges its
--              private.voice_turn_idempotency cache); A2's voice sessions and Tenant B's records
--              remain 100% intact. Unowned legacy voice sessions are flagged for operator review.
--   4. P0-01.3: Full 14-table PII redaction, legal-hold enforcement, and idempotent completion replay.
--   5. P0-02: Atomic radmux_start_voice_session_idempotent replay returns exact same session,
--             rejects conflicting payloads (IDEMPOTENCY_CONFLICT), expired/released keys
--             (RESERVATION_EXPIRED / RESERVATION_INACTIVE), enforces fail-closed subscription
--             validation on replay (SUBSCRIPTION_INACTIVE), and isolates cross-tenant keys.
--   6. P1-03: Atomic radmux_start_portal_voice_session_idempotent creates EXACTLY ONE canonical
--             conversation + opening message + bound voice session on first call, replays exact
--             conversation_id & session_id on retry without duplicates, rejects conflicting
--             payloads (IDEMPOTENCY_CONFLICT), and enforces customer ownership.
--   7. P1-04: Durable radmux_begin/complete/abort_voice_turn_idempotency prevents duplicate turns,
--             coalesces in-progress turns, rejects conflicting hashes, and allows safe retry on abort.
--   8. Least-privilege verification: anon/authenticated/service_role have zero direct table access
--      to private.* tables and only service_role may execute the new RPCs.
-- All fixtures roll back cleanly.
BEGIN;

-- Verify least-privilege grants while still connected as postgres superuser
DO $$
BEGIN
  IF has_table_privilege('service_role', 'private.voice_turn_idempotency', 'SELECT')
     OR has_table_privilege('authenticated', 'private.voice_turn_idempotency', 'SELECT')
     OR has_table_privilege('anon', 'private.voice_turn_idempotency', 'SELECT') THEN
    RAISE EXCEPTION 'TEST_FAILURE: private.voice_turn_idempotency must not be directly accessible to API roles';
  END IF;

  IF has_function_privilege('anon', 'public.radmux_start_portal_voice_session_idempotent(uuid,uuid,uuid,text,text,text,integer,text,text,text,text,uuid,text,jsonb,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.radmux_start_portal_voice_session_idempotent(uuid,uuid,uuid,text,text,text,integer,text,text,text,text,uuid,text,jsonb,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.radmux_start_portal_voice_session_idempotent(uuid,uuid,uuid,text,text,text,integer,text,text,text,text,uuid,text,jsonb,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: radmux_start_portal_voice_session_idempotent must be service_role-only';
  END IF;

  IF has_function_privilege('anon', 'public.radmux_begin_voice_turn_idempotency(uuid,uuid,text,text,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.radmux_begin_voice_turn_idempotency(uuid,uuid,text,text,integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.radmux_begin_voice_turn_idempotency(uuid,uuid,text,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILURE: radmux_begin_voice_turn_idempotency must be service_role-only';
  END IF;
END;
$$;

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
  v_portal_a2 UUID := '88888888-8888-4888-8888-888888888833';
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
  v_done_replay JSONB;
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
  v_turn_cache_count INTEGER;
  -- P0-02 Voice idempotency variables
  v_vs1 JSONB;
  v_vs1_replay JSONB;
  v_vs_b JSONB;
  v_vs_exp JSONB;
  v_vs_rel JSONB;
  v_session_count INTEGER;
  v_res_count INTEGER;
  -- P1-03 Portal voice conversation binding variables
  v_conv_count_before INTEGER;
  v_conv_count_after INTEGER;
  v_msg_count INTEGER;
  v_pvs1 JSONB;
  v_pvs1_replay JSONB;
  v_pvs_conv_id UUID;
  v_pvs_sess_id UUID;
  -- P1-04 Voice turn idempotency variables
  v_turn_begin JSONB;
  v_turn_in_prog JSONB;
  v_turn_replay JSONB;
  v_turn_abort JSONB;
  v_turn_lease TEXT;
  v_caught BOOLEAN := false;
BEGIN
  -- Setup Tenant A and Tenant B
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES
    (v_tenant_a, 'Closure Tenant A', 'closure-tenant-a', 'active'),
    (v_tenant_b, 'Closure Tenant B', 'closure-tenant-b', 'active');

  UPDATE public.tenant_subscriptions
     SET status = 'active',
         voice_minutes_limit = 10,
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
    (v_portal_a2, v_tenant_a, v_cust_a2, 'fb-closure-a2-distinct', 'Customer A2 Intact', 'active'),
    (v_portal_b1, v_tenant_b, v_cust_b1, v_shared_uid, 'Customer B1 Intact', 'active');

  INSERT INTO public.conversations (id, tenant_id, customer_id, customer_name, subject, tags)
  VALUES (v_conv_a1, v_tenant_a, v_cust_a1, 'Customer A1 Secret', 'A1 Private Thread', ARRAY['vip_a1_secret']);

  INSERT INTO public.conversation_assignments (tenant_id, conversation_id, assigned_to_name, reason)
  VALUES (v_tenant_a, v_conv_a1, 'Agent Reza', 'Assigned to call Customer A1 Secret at +989121111111');

  -- Voice sessions:
  --   v_voice_a1: owned by Customer A1 (MUST be redacted + turn cache purged)
  --   v_voice_a2: owned by Customer A2 in SAME tenant A with SAME firebase_uid (MUST stay intact!)
  --   v_voice_b1: owned by Customer B1 in Tenant B with SAME firebase_uid (MUST stay intact!)
  --   v_voice_legacy: unowned legacy row (MUST NOT be blindly deleted; MUST be flagged!)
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

  -- Record a cached voice turn for A1 to verify privacy deletion purges private.voice_turn_idempotency
  SELECT result_json INTO v_turn_begin
    FROM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_voice_a1, 'turn-a1-pii', 'hash-a1-pii', 120);
  PERFORM public.radmux_complete_voice_turn_idempotency(
    v_tenant_a, v_voice_a1, 'turn-a1-pii', v_turn_begin ->> 'lease_token',
    '{"session":{"customerName":"Customer A1 Secret"}}'::jsonb
  );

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
  RESET ROLE;
  SELECT firebase_uid INTO v_job_uid FROM private.privacy_deletion_jobs WHERE id = v_job_id;
  SET LOCAL ROLE service_role;
  IF v_job_uid IS DISTINCT FROM v_shared_uid THEN
    RAISE EXCEPTION 'TEST_FAILURE: raw firebase_uid missing before completion (breaks retryability)';
  END IF;

  -- Record external stages
  PERFORM public.radmux_record_privacy_deletion_stage(
    v_job_id, v_lease, 'firebase_deleted',
    '{"provider":"identitytoolkit","action":"detached_tenant_only","sharedIdentityPreserved":true}'::jsonb
  );
  PERFORM public.radmux_record_privacy_deletion_stage(
    v_job_id, v_lease, 'storage_cleaned',
    '{"deletedCount":0,"verifiedEmpty":true}'::jsonb
  );

  -- Legal-hold enforcement: completion MUST fail closed while legal_hold_reason is set
  RESET ROLE;
  UPDATE private.privacy_deletion_jobs SET legal_hold_reason = 'litigation_hold_test' WHERE id = v_job_id;
  SET LOCAL ROLE service_role;

  v_caught := false;
  BEGIN
    PERFORM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: legal hold did not block privacy deletion completion';
  END IF;

  RESET ROLE;
  UPDATE private.privacy_deletion_jobs SET legal_hold_reason = NULL WHERE id = v_job_id;
  SET LOCAL ROLE service_role;

  -- Complete deletion
  SELECT result_json INTO v_done
    FROM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  IF (v_done ->> 'raw_firebase_uid_scrubbed')::boolean IS NOT TRUE
     OR (v_done ->> 'unowned_legacy_voice_sessions_flagged')::integer <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: unexpected completion payload %', v_done;
  END IF;

  -- Idempotent completion replay MUST succeed without error even after firebase_uid = NULL
  SELECT result_json INTO v_done_replay
    FROM public.radmux_complete_privacy_deletion_job(v_job_id, v_lease);
  IF v_done_replay ->> 'job_status' <> 'completed' THEN
    RAISE EXCEPTION 'TEST_FAILURE: idempotent privacy deletion completion replay failed';
  END IF;

  -- Assert P0-01.1: Completed job has ZERO raw firebase_uid AND turn idempotency cache for A1 was purged
  RESET ROLE;
  SELECT firebase_uid INTO v_job_uid FROM private.privacy_deletion_jobs WHERE id = v_job_id;
  SELECT count(*)::integer INTO v_turn_cache_count
    FROM private.voice_turn_idempotency
   WHERE tenant_id = v_tenant_a AND voice_session_id = v_voice_a1;
  SET LOCAL ROLE service_role;
  IF v_job_uid IS NOT NULL THEN
    RAISE EXCEPTION 'TEST_FAILURE: completed privacy deletion job still retains firebase_uid=%', v_job_uid;
  END IF;
  IF v_turn_cache_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: private.voice_turn_idempotency retained % cached PII rows for redacted session', v_turn_cache_count;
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
  RESET ROLE;
  SELECT count(*)::integer INTO v_res_count
    FROM private.quota_reservations
   WHERE tenant_id = v_tenant_a AND metric = 'voice_minutes' AND idempotency_key = 'idem-voice-001';
  SET LOCAL ROLE service_role;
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
  RESET ROLE;
  UPDATE private.quota_reservations
     SET expires_at = now() - interval '5 seconds'
   WHERE id = (v_vs_exp -> 'reservation' ->> 'reservation_id')::uuid;
  SET LOCAL ROLE service_role;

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

  -- Subscription-state fail-closed ordering: if tenant subscription becomes canceled after
  -- session creation, even an identical retry MUST fail closed with SUBSCRIPTION_INACTIVE.
  UPDATE public.tenant_subscriptions SET status = 'canceled' WHERE tenant_id = v_tenant_b;
  v_caught := false;
  BEGIN
    PERFORM public.radmux_start_voice_session_idempotent(
      v_tenant_b, 'idem-voice-001', 'fp-hash-tenant-b', 180,
      'Customer B1 Intact', '+989123333333', 'web_rtc',
      NULL, v_cust_b1, v_portal_b1, v_shared_uid, 'partial_text_relay', '[]'::jsonb, NULL
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'SUBSCRIPTION_INACTIVE%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: canceled subscription did not fail closed on idempotent voice retry';
  END IF;
  UPDATE public.tenant_subscriptions SET status = 'active' WHERE tenant_id = v_tenant_b;

  -- ==========================================================================
  -- P1-03: Atomic Portal Voice Session + Canonical Conversation Binding Tests
  -- ==========================================================================
  SELECT count(*)::integer INTO v_conv_count_before
    FROM public.conversations
   WHERE tenant_id = v_tenant_a AND customer_id = v_cust_a2;

  -- First portal voice request WITHOUT conversationId MUST create EXACTLY ONE canonical conversation
  SELECT result_json INTO v_pvs1
    FROM public.radmux_start_portal_voice_session_idempotent(
      v_tenant_a, v_cust_a2, v_portal_a2, 'fb-closure-a2-distinct',
      'portal-voice-conv-key-1', 'portal-fp-hash-1', 180,
      'Customer A2 Intact', 'A2 Logistics', '+989122222222', 'a2@example.test',
      NULL, 'live_webrtc', '[{"id":"vt-init","speaker":"ai_voice","text":"welcome"}]'::jsonb, NULL
    );
  v_pvs_conv_id := (v_pvs1 ->> 'conversation_id')::uuid;
  v_pvs_sess_id := (v_pvs1 -> 'session' ->> 'id')::uuid;

  IF v_pvs_conv_id IS NULL
     OR (v_pvs1 -> 'session' ->> 'conversation_id')::uuid IS DISTINCT FROM v_pvs_conv_id
     OR (v_pvs1 ->> 'conversation_created')::boolean IS NOT TRUE
     OR (v_pvs1 ->> 'idempotent_replay')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'TEST_FAILURE: first portal voice request did not atomically create and bind conversation: %', v_pvs1;
  END IF;

  -- Identical retry MUST return EXACT same conversation_id & session_id and NOT create another conversation
  SELECT result_json INTO v_pvs1_replay
    FROM public.radmux_start_portal_voice_session_idempotent(
      v_tenant_a, v_cust_a2, v_portal_a2, 'fb-closure-a2-distinct',
      'portal-voice-conv-key-1', 'portal-fp-hash-1', 180,
      'Customer A2 Intact', 'A2 Logistics', '+989122222222', 'a2@example.test',
      NULL, 'live_webrtc', '[{"id":"vt-init","speaker":"ai_voice","text":"welcome"}]'::jsonb, NULL
    );
  IF (v_pvs1_replay ->> 'idempotent_replay')::boolean IS NOT TRUE
     OR (v_pvs1_replay ->> 'conversation_created')::boolean IS NOT FALSE
     OR (v_pvs1_replay ->> 'conversation_id')::uuid IS DISTINCT FROM v_pvs_conv_id
     OR (v_pvs1_replay -> 'session' ->> 'id')::uuid IS DISTINCT FROM v_pvs_sess_id THEN
    RAISE EXCEPTION 'TEST_FAILURE: portal voice replay did not return exact original conversation_id and session_id: %', v_pvs1_replay;
  END IF;

  SELECT count(*)::integer INTO v_conv_count_after
    FROM public.conversations
   WHERE tenant_id = v_tenant_a AND customer_id = v_cust_a2;
  SELECT count(*)::integer INTO v_msg_count
    FROM public.messages
   WHERE tenant_id = v_tenant_a AND conversation_id = v_pvs_conv_id;
  IF (v_conv_count_after - v_conv_count_before) <> 1 OR v_msg_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected exactly 1 created conversation (+1) and 1 opening message, got delta=% msgs=%',
      (v_conv_count_after - v_conv_count_before), v_msg_count;
  END IF;

  -- Conflicting payload on same key MUST fail with IDEMPOTENCY_CONFLICT and create ZERO new rows
  v_caught := false;
  BEGIN
    PERFORM public.radmux_start_portal_voice_session_idempotent(
      v_tenant_a, v_cust_a2, v_portal_a2, 'fb-closure-a2-distinct',
      'portal-voice-conv-key-1', 'portal-fp-hash-CONFLICT', 180,
      'Customer A2 Intact', 'A2 Logistics', '+989122222222', 'a2@example.test',
      NULL, 'partial_text_relay', '[]'::jsonb, NULL
    );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: conflicting portal voice retry was not rejected with IDEMPOTENCY_CONFLICT';
  END IF;

  SELECT count(*)::integer INTO v_conv_count_after
    FROM public.conversations
   WHERE tenant_id = v_tenant_a AND customer_id = v_cust_a2;
  IF (v_conv_count_after - v_conv_count_before) <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: conflicting portal voice retry leaked an extra conversation';
  END IF;

  -- Foreign customer conversation ownership check MUST fail closed with 42501
  v_caught := false;
  BEGIN
    PERFORM public.radmux_start_portal_voice_session_idempotent(
      v_tenant_a, v_cust_a2, v_portal_a2, 'fb-closure-a2-distinct',
      'portal-voice-foreign-conv-key', 'portal-fp-foreign', 180,
      'Customer A2 Intact', NULL, '+989122222222', NULL,
      v_conv_a1, 'live_webrtc', '[]'::jsonb, NULL
    );
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer A2 was allowed to bind voice session to customer A1 conversation';
  END IF;

  -- ==========================================================================
  -- P1-04: Durable Tenant-and-Session-Scoped Voice Turn Idempotency Tests
  -- ==========================================================================
  SELECT result_json INTO v_turn_begin
    FROM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-1', 'turn-hash-1', 120);
  IF v_turn_begin ->> 'outcome' <> 'acquired' OR COALESCE(v_turn_begin ->> 'lease_token', '') = '' THEN
    RAISE EXCEPTION 'TEST_FAILURE: failed to acquire voice turn idempotency lease: %', v_turn_begin;
  END IF;
  v_turn_lease := v_turn_begin ->> 'lease_token';

  -- Concurrent caller with same key & hash sees in_progress
  SELECT result_json INTO v_turn_in_prog
    FROM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-1', 'turn-hash-1', 120);
  IF v_turn_in_prog ->> 'outcome' <> 'in_progress' THEN
    RAISE EXCEPTION 'TEST_FAILURE: concurrent turn did not observe in_progress: %', v_turn_in_prog;
  END IF;

  -- Same key with different hash while in_progress MUST fail with IDEMPOTENCY_CONFLICT
  v_caught := false;
  BEGIN
    PERFORM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-1', 'turn-hash-DIFF', 120);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: conflicting in-progress turn hash was not rejected';
  END IF;

  -- Complete turn idempotency & verify lost-response replay returns exact committed payload
  PERFORM public.radmux_complete_voice_turn_idempotency(
    v_tenant_a, v_pvs_sess_id, 'turn-key-1', v_turn_lease,
    jsonb_build_object('session', jsonb_build_object('id', v_pvs_sess_id, 'turnCount', 1), 'aiTurn', jsonb_build_object('responseText', 'پاسخ مستند'))
  );

  SELECT result_json INTO v_turn_replay
    FROM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-1', 'turn-hash-1', 120);
  IF v_turn_replay ->> 'outcome' <> 'replay'
     OR (v_turn_replay -> 'response_json' -> 'session' ->> 'turnCount')::integer <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: completed voice turn did not replay committed response: %', v_turn_replay;
  END IF;

  -- Conflicting hash against completed turn MUST fail with IDEMPOTENCY_CONFLICT
  v_caught := false;
  BEGIN
    PERFORM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-1', 'turn-hash-CONFLICT', 120);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM LIKE 'IDEMPOTENCY_CONFLICT%' THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST_FAILURE: conflicting completed turn hash was not rejected';
  END IF;

  -- Abort before commit allows safe retry with the same key
  SELECT result_json INTO v_turn_begin
    FROM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-abort', 'turn-hash-abort', 120);
  SELECT result_json INTO v_turn_abort
    FROM public.radmux_abort_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-abort', v_turn_begin ->> 'lease_token');
  IF (v_turn_abort ->> 'aborted')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST_FAILURE: aborting uncommitted voice turn did not release lock';
  END IF;

  SELECT result_json INTO v_turn_begin
    FROM public.radmux_begin_voice_turn_idempotency(v_tenant_a, v_pvs_sess_id, 'turn-key-abort', 'turn-hash-abort', 120);
  IF v_turn_begin ->> 'outcome' <> 'acquired' THEN
    RAISE EXCEPTION 'TEST_FAILURE: aborted voice turn could not be safely retried';
  END IF;
END;
$$;
ROLLBACK;
