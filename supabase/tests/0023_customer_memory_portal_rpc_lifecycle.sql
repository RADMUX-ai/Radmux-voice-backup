-- Real PostgreSQL lifecycle test for the customer memory portal RPCs.
-- All synthetic records are transaction-scoped and rolled back.
BEGIN;

INSERT INTO public.tenants (id, name, slug)
VALUES (
  '33333333-3333-4333-8333-333333333301',
  'Customer Memory RPC Test',
  'customer-memory-rpc-test'
);

INSERT INTO public.app_users (id, firebase_uid, email, display_name)
VALUES (
  '33333333-3333-4333-8333-333333333306',
  'firebase-memory-rpc-staff-test',
  'memory-rpc-staff@example.invalid',
  'Memory RPC Test Staff'
);

INSERT INTO public.customers (id, tenant_id, full_name)
VALUES
  ('33333333-3333-4333-8333-333333333302', '33333333-3333-4333-8333-333333333301', 'Customer One'),
  ('33333333-3333-4333-8333-333333333303', '33333333-3333-4333-8333-333333333301', 'Customer Two'),
  ('33333333-3333-4333-8333-333333333304', '33333333-3333-4333-8333-333333333301', 'Customer Three'),
  ('33333333-3333-4333-8333-333333333305', '33333333-3333-4333-8333-333333333301', 'Customer Four');

INSERT INTO public.customer_portal_accounts (
  id, tenant_id, customer_id, firebase_uid, email, status, email_verified, deletion_requested_at
)
VALUES
  ('33333333-3333-4333-8333-333333333307', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302', 'firebase-memory-customer-one', 'customer-one@example.invalid', 'active', true, NULL),
  ('33333333-3333-4333-8333-333333333308', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333303', 'firebase-memory-customer-two', 'customer-two@example.invalid', 'active', false, NULL),
  ('33333333-3333-4333-8333-333333333309', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333304', 'firebase-memory-customer-three', 'customer-three@example.invalid', 'suspended', true, NULL),
  ('33333333-3333-4333-8333-333333333310', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333305', 'firebase-memory-customer-four', 'customer-four@example.invalid', 'active', true, now());

INSERT INTO public.conversations (
  id, tenant_id, customer_id, customer_name, subject, channel, status, priority
)
VALUES (
  '33333333-3333-4333-8333-333333333314',
  '33333333-3333-4333-8333-333333333301',
  '33333333-3333-4333-8333-333333333302',
  'Customer One',
  'Source provenance test conversation',
  'web_chat',
  'resolved',
  'medium'
);

INSERT INTO public.messages (
  id, tenant_id, conversation_id, sender_type, sender_name, body, is_internal_note
)
VALUES
  ('33333333-3333-4333-8333-333333333315', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333314', 'human_agent', 'Sales Agent', 'The customer requested phone follow-up.', false),
  ('33333333-3333-4333-8333-333333333316', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333314', 'customer', 'Customer One', 'Please call me for order follow-up.', false),
  ('33333333-3333-4333-8333-333333333317', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333314', 'ai_assistant', 'AI Assistant', 'AI-generated content is not provenance.', false),
  ('33333333-3333-4333-8333-333333333318', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333314', 'human_agent', 'Sales Agent', 'Internal note must not be used as evidence.', true);

INSERT INTO public.customer_memories (
  id, tenant_id, customer_id, memory_type, content, confidence,
  source_conversation_id, source_message_id, source_type, sensitivity, created_by_user_id
)
VALUES
  ('33333333-3333-4333-8333-333333333311', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302', 'fact', 'Customer prefers phone follow-up.', 0.95, '33333333-3333-4333-8333-333333333314', '33333333-3333-4333-8333-333333333315', 'agent_inferred', 'normal', '33333333-3333-4333-8333-333333333306'),
  ('33333333-3333-4333-8333-333333333312', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302', 'preference', 'Customer prefers afternoon calls.', 0.90, '33333333-3333-4333-8333-333333333314', '33333333-3333-4333-8333-333333333316', 'agent_inferred', 'normal', '33333333-3333-4333-8333-333333333306'),
  ('33333333-3333-4333-8333-333333333313', '33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302', 'fact', 'Sensitive test record must never be exposed.', 0.99, '33333333-3333-4333-8333-333333333314', '33333333-3333-4333-8333-333333333315', 'agent_inferred', 'sensitive', '33333333-3333-4333-8333-333333333306');


-- AI-generated messages and internal notes can never establish customer-memory provenance.
DO $$
DECLARE
  v_message text;
BEGIN
  BEGIN
    INSERT INTO public.customer_memories (
      tenant_id, customer_id, memory_type, content, confidence,
      source_conversation_id, source_message_id, source_type, sensitivity, created_by_user_id
    )
    VALUES (
      '33333333-3333-4333-8333-333333333301',
      '33333333-3333-4333-8333-333333333302',
      'fact',
      'AI content is not a trusted source.',
      0.9,
      '33333333-3333-4333-8333-333333333314',
      '33333333-3333-4333-8333-333333333317',
      'customer_stated',
      'normal',
      '33333333-3333-4333-8333-333333333306'
    );
    RAISE EXCEPTION 'EXPECTED_AI_MESSAGE_PROVENANCE_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_SOURCE_MESSAGE_INVALID' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    INSERT INTO public.customer_memories (
      tenant_id, customer_id, memory_type, content, confidence,
      source_conversation_id, source_message_id, source_type, sensitivity, created_by_user_id
    )
    VALUES (
      '33333333-3333-4333-8333-333333333301',
      '33333333-3333-4333-8333-333333333302',
      'fact',
      'Internal notes are not a trusted source.',
      0.9,
      '33333333-3333-4333-8333-333333333314',
      '33333333-3333-4333-8333-333333333318',
      'staff_entered',
      'normal',
      '33333333-3333-4333-8333-333333333306'
    );
    RAISE EXCEPTION 'EXPECTED_INTERNAL_MESSAGE_PROVENANCE_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_SOURCE_MESSAGE_INVALID' THEN
      RAISE;
    END IF;
  END;
END;
$$;

-- Staff review is represented by a distinct immutable app-user actor.
INSERT INTO public.customer_memory_reviews (
  tenant_id, customer_id, memory_id, review_state, verification_status, reviewer_user_id, decision_reason
)
VALUES
  ('33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302', '33333333-3333-4333-8333-333333333311', 'approved', 'staff_verified', '33333333-3333-4333-8333-333333333306', 'The source message confirms the phone follow-up preference.'),
  ('33333333-3333-4333-8333-333333333301', '33333333-3333-4333-8333-333333333302', '33333333-3333-4333-8333-333333333313', 'approved', 'staff_verified', '33333333-3333-4333-8333-333333333306', 'Sensitive memory is seeded to verify portal exclusion.');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_tenant uuid := '33333333-3333-4333-8333-333333333301';
  v_customer uuid := '33333333-3333-4333-8333-333333333302';
  v_portal uuid := '33333333-3333-4333-8333-333333333307';
  v_memory uuid := '33333333-3333-4333-8333-333333333311';
  v_pending_memory uuid := '33333333-3333-4333-8333-333333333312';
  v_sensitive_memory uuid := '33333333-3333-4333-8333-333333333313';
  v_result jsonb;
  v_count integer;
  v_message text;
BEGIN
  SELECT count(*) INTO v_count
    FROM public.radmux_list_customer_portal_memories(
      v_tenant, v_customer, v_portal, 'firebase-memory-customer-one'
    );
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_LIST_MUST_RETURN_ONLY_STAFF_REVIEWED_NORMAL_RECORDS: %', v_count;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.customer_memory_ai_context
   WHERE id = v_memory;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'STAFF_ENTERED_MEMORY_MUST_NOT_ENTER_AI_CONTEXT_BEFORE_CUSTOMER_CONSENT';
  END IF;

  BEGIN
    PERFORM public.radmux_customer_confirm_memory(
      v_tenant, v_customer, v_pending_memory, v_portal,
      'firebase-memory-customer-one', 'confirm', NULL
    );
    RAISE EXCEPTION 'EXPECTED_PENDING_MEMORY_CONFIRMATION_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_REVIEW_STATE_NOT_CONFIRMABLE' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    PERFORM public.radmux_customer_confirm_memory(
      v_tenant, v_customer, v_sensitive_memory, v_portal,
      'firebase-memory-customer-one', 'confirm', NULL
    );
    RAISE EXCEPTION 'EXPECTED_SENSITIVE_MEMORY_CONFIRMATION_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_NOT_CUSTOMER_CONFIRMABLE' THEN
      RAISE;
    END IF;
  END;

  v_result := public.radmux_customer_confirm_memory(
    v_tenant, v_customer, v_memory, v_portal,
    'firebase-memory-customer-one', 'confirm', NULL
  );
  IF v_result->>'verification_status' <> 'customer_confirmed'
     OR v_result->>'reviewer_portal_account_id' <> v_portal::text THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_CONFIRMATION_MUST_RECORD_PORTAL_ACTOR';
  END IF;

  SELECT count(*) INTO v_count
    FROM public.customer_memory_reviews
   WHERE memory_id = v_memory;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_CONFIRMATION_MUST_APPEND_ONE_REVIEW_EVENT: %', v_count;
  END IF;

  PERFORM public.radmux_customer_confirm_memory(
    v_tenant, v_customer, v_memory, v_portal,
    'firebase-memory-customer-one', 'confirm', NULL
  );
  SELECT count(*) INTO v_count
    FROM public.customer_memory_reviews
   WHERE memory_id = v_memory;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_CONFIRMATION_MUST_BE_IDEMPOTENT: %', v_count;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.customer_memory_ai_context
   WHERE id = v_memory;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'CUSTOMER_CONFIRMED_MEMORY_MUST_ENTER_AI_CONTEXT: %', v_count;
  END IF;

  v_result := public.radmux_customer_confirm_memory(
    v_tenant, v_customer, v_memory, v_portal,
    'firebase-memory-customer-one', 'revoke', NULL
  );
  IF v_result->>'review_state' <> 'revoked' THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVOCATION_STATE_INVALID';
  END IF;

  SELECT count(*) INTO v_count
    FROM public.customer_memory_ai_context
   WHERE id = v_memory;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'REVOKED_CUSTOMER_MEMORY_MUST_LEAVE_AI_CONTEXT';
  END IF;

  PERFORM public.radmux_customer_confirm_memory(
    v_tenant, v_customer, v_memory, v_portal,
    'firebase-memory-customer-one', 'revoke', NULL
  );
  SELECT count(*) INTO v_count
    FROM public.customer_memory_reviews
   WHERE memory_id = v_memory;
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVOCATION_MUST_BE_IDEMPOTENT: %', v_count;
  END IF;

  PERFORM public.radmux_customer_confirm_memory(
    v_tenant, v_customer, v_memory, v_portal,
    'firebase-memory-customer-one', 'confirm', NULL
  );
  SELECT count(*) INTO v_count
    FROM public.customer_memory_ai_context
   WHERE id = v_memory;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'RECONFIRMED_CUSTOMER_MEMORY_MUST_REENTER_AI_CONTEXT: %', v_count;
  END IF;

  BEGIN
    PERFORM public.radmux_list_customer_portal_memories(
      v_tenant, v_customer, v_portal, 'wrong-firebase-uid'
    );
    RAISE EXCEPTION 'EXPECTED_WRONG_FIREBASE_UID_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    PERFORM public.radmux_list_customer_portal_memories(
      v_tenant, '33333333-3333-4333-8333-333333333303', v_portal, 'firebase-memory-customer-one'
    );
    RAISE EXCEPTION 'EXPECTED_CUSTOMER_MISMATCH_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    PERFORM public.radmux_list_customer_portal_memories(
      v_tenant, '33333333-3333-4333-8333-333333333303', '33333333-3333-4333-8333-333333333308',
      'firebase-memory-customer-two'
    );
    RAISE EXCEPTION 'EXPECTED_UNVERIFIED_EMAIL_ACCOUNT_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    PERFORM public.radmux_list_customer_portal_memories(
      v_tenant, '33333333-3333-4333-8333-333333333304', '33333333-3333-4333-8333-333333333309',
      'firebase-memory-customer-three'
    );
    RAISE EXCEPTION 'EXPECTED_SUSPENDED_ACCOUNT_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED' THEN
      RAISE;
    END IF;
  END;

  BEGIN
    PERFORM public.radmux_list_customer_portal_memories(
      v_tenant, '33333333-3333-4333-8333-333333333305', '33333333-3333-4333-8333-333333333310',
      'firebase-memory-customer-four'
    );
    RAISE EXCEPTION 'EXPECTED_DELETION_REQUESTED_ACCOUNT_TO_FAIL';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED' THEN
      RAISE;
    END IF;
  END;
END;
$$;

ROLLBACK;
