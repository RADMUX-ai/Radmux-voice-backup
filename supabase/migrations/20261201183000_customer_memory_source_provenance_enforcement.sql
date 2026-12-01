-- Enforce source-backed customer memory writes and least-privilege review decisions.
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

-- Authenticated staff can append review events directly only when the exact
-- staff actor, tenant permission, source conversation, source message and
-- verification state all pass the row-level policy.
DROP POLICY IF EXISTS customer_memory_reviews_insert_policy
  ON public.customer_memory_reviews;
CREATE POLICY customer_memory_reviews_insert_policy
  ON public.customer_memory_reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (
    reviewer_user_id IS NOT NULL
    AND reviewer_user_id = private.current_app_user_id()
    AND reviewer_portal_account_id IS NULL
    AND private.has_tenant_permission(
      customer_memory_reviews.tenant_id,
      'tenant.settings.manage'::text
    )
    AND (
      customer_memory_reviews.review_state <> 'approved'
      OR (
        customer_memory_reviews.verification_status = 'staff_verified'
        AND (
          customer_memory_reviews.expires_at IS NULL
          OR customer_memory_reviews.expires_at > pg_catalog.clock_timestamp()
        )
        AND EXISTS (
          SELECT 1
            FROM public.customer_memories memory
            JOIN public.conversations source_conversation
              ON source_conversation.id = memory.source_conversation_id
             AND source_conversation.tenant_id = memory.tenant_id
             AND source_conversation.customer_id = memory.customer_id
            JOIN public.messages source_message
              ON source_message.id = memory.source_message_id
             AND source_message.tenant_id = memory.tenant_id
             AND source_message.conversation_id = source_conversation.id
           WHERE memory.id = customer_memory_reviews.memory_id
             AND memory.tenant_id = customer_memory_reviews.tenant_id
             AND memory.customer_id = customer_memory_reviews.customer_id
             AND memory.sensitivity = 'normal'
             AND source_message.is_internal_note = false
             AND source_message.sender_type IN ('customer', 'human_agent')
             AND pg_catalog.btrim(source_message.body) <> ''
             AND memory.source_type = CASE source_message.sender_type
               WHEN 'customer' THEN 'customer_stated'
               WHEN 'human_agent' THEN 'staff_entered'
             END
        )
      )
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.customer_memory_reviews
  FROM authenticated, anon;
GRANT SELECT, INSERT ON TABLE public.customer_memory_reviews TO authenticated;

CREATE OR REPLACE FUNCTION public.radmux_review_customer_memory(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_memory_id uuid,
  p_review_state text,
  p_verification_status text,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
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
     OR p_verification_status IS NULL THEN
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
    expires_at
  )
  VALUES (
    p_tenant_id,
    p_customer_id,
    p_memory_id,
    p_review_state,
    p_verification_status,
    v_reviewer_user_id,
    NULL,
    CASE WHEN p_review_state = 'approved' THEN p_expires_at ELSE NULL END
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
    'expires_at', v_review.expires_at,
    'created_at', v_review.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_review_customer_memory(
  uuid, uuid, uuid, text, text, timestamptz
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.radmux_review_customer_memory(
  uuid, uuid, uuid, text, text, timestamptz
) TO authenticated;

COMMENT ON FUNCTION public.radmux_review_customer_memory(
  uuid, uuid, uuid, text, text, timestamptz
) IS
  'Security-invoker, authenticated staff review RPC. RLS enforces the exact staff actor, manager permission and immutable insert-only review semantics; approvals require a tenant/customer-owned non-internal customer or human-agent source message.';

NOTIFY pgrst, 'reload schema';
COMMIT;
