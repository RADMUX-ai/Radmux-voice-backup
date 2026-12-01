-- Enforce source-backed customer memory writes, RPC-only review and decision reasons.
-- The review ledger remains append-only; authenticated staff receive only INSERT
-- permission protected by RLS, so the public review RPC no longer needs SECURITY DEFINER.
BEGIN;

CREATE OR REPLACE FUNCTION private.enforce_customer_memory_source_provenance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_sender_type text;
BEGIN
  IF NEW.source_conversation_id IS NULL OR NEW.source_message_id IS NULL THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_SOURCE_REQUIRED';
  END IF;

  SELECT source_message.sender_type
    INTO v_sender_type
    FROM public.conversations source_conversation
    JOIN public.messages source_message
      ON source_message.conversation_id = source_conversation.id
     AND source_message.tenant_id = source_conversation.tenant_id
   WHERE source_conversation.id = NEW.source_conversation_id
     AND source_conversation.tenant_id = NEW.tenant_id
     AND source_conversation.customer_id = NEW.customer_id
     AND source_message.id = NEW.source_message_id
     AND source_message.is_internal_note = false
     AND source_message.sender_type IN ('customer', 'human_agent')
     AND pg_catalog.btrim(source_message.body) <> '';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_SOURCE_MESSAGE_INVALID';
  END IF;

  NEW.source_type := CASE v_sender_type
    WHEN 'customer' THEN 'customer_stated'
    WHEN 'human_agent' THEN 'staff_entered'
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_customer_memory_source_provenance()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS customer_memories_source_provenance_before_insert
  ON public.customer_memories;
CREATE TRIGGER customer_memories_source_provenance_before_insert
  BEFORE INSERT ON public.customer_memories
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_customer_memory_source_provenance();

DROP POLICY IF EXISTS customer_memory_reviews_insert_policy
  ON public.customer_memory_reviews;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.customer_memory_reviews
  FROM authenticated, anon;
GRANT SELECT ON TABLE public.customer_memory_reviews TO authenticated;

ALTER TABLE public.customer_memory_reviews
  ADD COLUMN decision_reason text,
  ADD CONSTRAINT customer_memory_reviews_decision_reason_length_check
    CHECK (decision_reason IS NULL OR pg_catalog.char_length(pg_catalog.btrim(decision_reason)) BETWEEN 8 AND 500);

DROP FUNCTION public.radmux_review_customer_memory(uuid, uuid, uuid, text, text, timestamptz);

CREATE FUNCTION public.radmux_review_customer_memory(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_memory_id uuid,
  p_review_state text,
  p_verification_status text,
  p_expires_at timestamptz,
  p_decision_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $
DECLARE
  v_memory public.customer_memories%ROWTYPE;
  v_review public.customer_memory_reviews%ROWTYPE;
  v_role text := current_setting('request.jwt.claim.role', true);
  v_reviewer_user_id uuid := private.current_app_user_id();
  v_source_sender_type text;
BEGIN
  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_AUTHENTICATION_REQUIRED';
  END IF;

  IF p_tenant_id IS NULL OR p_customer_id IS NULL OR p_memory_id IS NULL
     OR p_review_state IS NULL
     OR p_verification_status IS NULL
     OR p_decision_reason IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_decision_reason)) NOT BETWEEN 8 AND 500 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_ARGUMENT_REQUIRED';
  END IF;

  IF v_reviewer_user_id IS NULL THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_ACTOR_UNRESOLVED';
  END IF;

  IF NOT private.has_tenant_permission(p_tenant_id, 'tenant.settings.manage'::text) THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_FORBIDDEN';
  END IF;

  IF p_review_state NOT IN ('approved', 'rejected', 'revoked') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_STATE_INVALID';
  END IF;

  IF p_verification_status NOT IN ('unverified', 'staff_verified') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_VERIFICATION_STATUS_INVALID';
  END IF;

  SELECT *
    INTO v_memory
    FROM public.customer_memories
   WHERE id = p_memory_id
     AND tenant_id = p_tenant_id
     AND customer_id = p_customer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_NOT_FOUND';
  END IF;

  IF p_review_state = 'approved' THEN
    IF v_memory.sensitivity <> 'normal' THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_SENSITIVITY_BLOCKS_APPROVAL';
    END IF;

    IF p_verification_status <> 'staff_verified' THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_REQUIRES_INDEPENDENT_VERIFICATION';
    END IF;

    IF p_expires_at IS NOT NULL AND p_expires_at <= pg_catalog.clock_timestamp() THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_EXPIRY_MUST_BE_IN_FUTURE';
    END IF;

    SELECT source_message.sender_type
      INTO v_source_sender_type
      FROM public.conversations source_conversation
      JOIN public.messages source_message
        ON source_message.conversation_id = source_conversation.id
       AND source_message.tenant_id = source_conversation.tenant_id
     WHERE source_conversation.id = v_memory.source_conversation_id
       AND source_conversation.tenant_id = p_tenant_id
       AND source_conversation.customer_id = p_customer_id
       AND source_message.id = v_memory.source_message_id
       AND source_message.is_internal_note = false
       AND source_message.sender_type IN ('customer', 'human_agent')
       AND pg_catalog.btrim(source_message.body) <> '';

    IF NOT FOUND
       OR (v_source_sender_type = 'customer' AND v_memory.source_type <> 'customer_stated')
       OR (v_source_sender_type = 'human_agent' AND v_memory.source_type <> 'staff_entered') THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_SOURCE_PROVENANCE_INVALID';
    END IF;
  END IF;

  INSERT INTO public.customer_memory_reviews (
    tenant_id,
    customer_id,
    memory_id,
    review_state,
    verification_status,
    reviewer_user_id,
    reviewer_portal_account_id,
    expires_at,
    decision_reason
  )
  VALUES (
    p_tenant_id,
    p_customer_id,
    p_memory_id,
    p_review_state,
    p_verification_status,
    v_reviewer_user_id,
    NULL,
    CASE WHEN p_review_state = 'approved' THEN p_expires_at ELSE NULL END,
    pg_catalog.btrim(p_decision_reason)
  )
  RETURNING * INTO v_review;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_review.id,
    'tenant_id', v_review.tenant_id,
    'customer_id', v_review.customer_id,
    'memory_id', v_review.memory_id,
    'review_state', v_review.review_state,
    'verification_status', v_review.verification_status,
    'reviewer_user_id', v_review.reviewer_user_id,
    'reviewer_portal_account_id', v_review.reviewer_portal_account_id,
    'decision_reason', v_review.decision_reason,
    'expires_at', v_review.expires_at,
    'created_at', v_review.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_review_customer_memory(
  uuid, uuid, uuid, text, text, timestamptz, text
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.radmux_review_customer_memory(
  uuid, uuid, uuid, text, text, timestamptz, text
) TO authenticated;

COMMENT ON FUNCTION public.radmux_review_customer_memory(
  uuid, uuid, uuid, text, text, timestamptz, text
) IS
  'Hardened SECURITY DEFINER authenticated-only RPC is the sole staff review write path. It checks actor, tenant permission, tenant/customer ownership, source message provenance, sensitivity, verification, expiry and a required immutable decision reason. Direct table DML remains revoked.';

NOTIFY pgrst, 'reload schema';
COMMIT;
