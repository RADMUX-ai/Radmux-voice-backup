-- Customer-confirmed memory is an authenticated portal action, not a staff identity.
-- Preserve the immutable review ledger while allowing a Firebase-verified portal account
-- to confirm or revoke only its own tenant/customer memory records.

BEGIN;

ALTER TABLE public.customer_memory_reviews
  ALTER COLUMN reviewer_user_id DROP NOT NULL,
  ADD COLUMN reviewer_portal_account_id uuid,
  ADD COLUMN decision_reason text,
  ADD CONSTRAINT customer_memory_reviews_decision_reason_length_check
    CHECK (decision_reason IS NULL OR pg_catalog.char_length(pg_catalog.btrim(decision_reason)) BETWEEN 8 AND 500);

-- Review events are append-only and latest-state resolution depends on event ordering.
-- clock_timestamp() avoids transaction-stable now() giving several events the same timestamp.
ALTER TABLE public.customer_memory_reviews
  ALTER COLUMN created_at SET DEFAULT pg_catalog.clock_timestamp();

ALTER TABLE public.customer_memory_reviews
  ADD CONSTRAINT customer_memory_reviews_exactly_one_actor_check
  CHECK (num_nonnulls(reviewer_user_id, reviewer_portal_account_id) = 1);

CREATE INDEX customer_memory_reviews_portal_actor_idx
  ON public.customer_memory_reviews (reviewer_portal_account_id, created_at DESC)
  WHERE reviewer_portal_account_id IS NOT NULL;

COMMENT ON COLUMN public.customer_memory_reviews.reviewer_portal_account_id IS
  'Stable customer_portal_accounts.id of the independently authenticated customer actor. Intentionally stored as a non-FK audit reference so immutable review history survives portal-account deletion.';

CREATE OR REPLACE FUNCTION public.radmux_customer_confirm_memory(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_memory_id uuid,
  p_portal_account_id uuid,
  p_firebase_uid text,
  p_action text,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role text := current_setting('request.jwt.claim.role', true);
  v_account public.customer_portal_accounts%ROWTYPE;
  v_memory public.customer_memories%ROWTYPE;
  v_source_sender_type text;
  v_latest public.customer_memory_reviews%ROWTYPE;
  v_review public.customer_memory_reviews%ROWTYPE;
BEGIN
  -- This RPC is only callable by the trusted application server using its service role.
  -- The server resolves this identity only after verifying the Firebase ID token.
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_AUTHENTICATION_REQUIRED';
  END IF;

  IF p_tenant_id IS NULL
     OR p_customer_id IS NULL
     OR p_memory_id IS NULL
     OR p_portal_account_id IS NULL
     OR pg_catalog.length(pg_catalog.btrim(COALESCE(p_firebase_uid, ''))) = 0
     OR p_action IS NULL
     OR p_action NOT IN ('confirm', 'revoke') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_ARGUMENT_INVALID';
  END IF;

  -- Lock the portal account and require exact ownership, verified email and active status.
  SELECT *
    INTO v_account
    FROM public.customer_portal_accounts
   WHERE id = p_portal_account_id
     AND tenant_id = p_tenant_id
     AND customer_id = p_customer_id
     AND firebase_uid = p_firebase_uid
     AND email_verified = true
     AND status = 'active'
     AND deletion_requested_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED';
  END IF;

  -- Serialize all review actions for this memory and bind it to the same tenant/customer.
  SELECT *
    INTO v_memory
    FROM public.customer_memories
   WHERE id = p_memory_id
     AND tenant_id = p_tenant_id
     AND customer_id = p_customer_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_NOT_FOUND';
  END IF;

  IF v_memory.sensitivity <> 'normal'
     OR v_memory.source_type NOT IN ('customer_stated', 'staff_entered')
     OR v_memory.memory_type NOT IN ('fact', 'preference', 'intent') THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_NOT_CUSTOMER_CONFIRMABLE';
  END IF;

  IF p_action = 'confirm' THEN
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

  IF p_expires_at IS NOT NULL AND p_expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_EXPIRY_MUST_BE_IN_FUTURE';
  END IF;

  SELECT *
    INTO v_latest
    FROM public.customer_memory_reviews
   WHERE memory_id = p_memory_id
     AND tenant_id = p_tenant_id
     AND customer_id = p_customer_id
   ORDER BY created_at DESC, id DESC
   LIMIT 1;

  IF p_action = 'confirm' THEN
    -- Idempotency: repeating the same confirmation does not append duplicate events.
    IF FOUND
       AND v_latest.review_state = 'approved'
       AND v_latest.verification_status = 'customer_confirmed'
       AND v_latest.reviewer_portal_account_id = p_portal_account_id
       AND (v_latest.expires_at IS NULL OR v_latest.expires_at > pg_catalog.now()) THEN
      RETURN pg_catalog.jsonb_build_object(
        'id', v_latest.id,
        'tenant_id', v_latest.tenant_id,
        'customer_id', v_latest.customer_id,
        'memory_id', v_latest.memory_id,
        'review_state', v_latest.review_state,
        'verification_status', v_latest.verification_status,
        'reviewer_user_id', v_latest.reviewer_user_id,
        'reviewer_portal_account_id', v_latest.reviewer_portal_account_id,
        'decision_reason', v_latest.decision_reason,
        'expires_at', v_latest.expires_at,
        'created_at', v_latest.created_at
      );
    END IF;

    IF NOT FOUND
       OR v_latest.review_state NOT IN ('approved', 'revoked')
       OR v_latest.verification_status NOT IN ('staff_verified', 'customer_confirmed') THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_STATE_NOT_CONFIRMABLE';
    END IF;

    INSERT INTO public.customer_memory_reviews (
      tenant_id, customer_id, memory_id, review_state, verification_status,
      reviewer_user_id, reviewer_portal_account_id, expires_at, decision_reason
    )
    VALUES (
      p_tenant_id, p_customer_id, p_memory_id, 'approved', 'customer_confirmed',
      NULL, p_portal_account_id, p_expires_at, 'customer_confirmed_by_portal_account'
    )
    RETURNING * INTO v_review;
  ELSE
    -- Idempotency for repeat revocation requests.
    IF FOUND
       AND v_latest.review_state = 'revoked'
       AND v_latest.reviewer_portal_account_id = p_portal_account_id THEN
      RETURN pg_catalog.jsonb_build_object(
        'id', v_latest.id,
        'tenant_id', v_latest.tenant_id,
        'customer_id', v_latest.customer_id,
        'memory_id', v_latest.memory_id,
        'review_state', v_latest.review_state,
        'verification_status', v_latest.verification_status,
        'reviewer_user_id', v_latest.reviewer_user_id,
        'reviewer_portal_account_id', v_latest.reviewer_portal_account_id,
        'expires_at', v_latest.expires_at,
        'created_at', v_latest.created_at
      );
    END IF;

    -- Customers may withdraw an active approval, including an approval previously made by staff.
    IF NOT FOUND OR v_latest.review_state <> 'approved'
       OR v_latest.verification_status NOT IN ('staff_verified', 'customer_confirmed')
       OR (v_latest.expires_at IS NOT NULL AND v_latest.expires_at <= pg_catalog.now()) THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_NOT_ACTIVE_FOR_REVOCATION';
    END IF;

    INSERT INTO public.customer_memory_reviews (
      tenant_id, customer_id, memory_id, review_state, verification_status,
      reviewer_user_id, reviewer_portal_account_id, expires_at, decision_reason
    )
    VALUES (
      p_tenant_id, p_customer_id, p_memory_id, 'revoked', 'customer_confirmed',
      NULL, p_portal_account_id, NULL, 'customer_revoked_by_portal_account'
    )
    RETURNING * INTO v_review;
  END IF;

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

REVOKE ALL ON FUNCTION public.radmux_customer_confirm_memory(
  uuid, uuid, uuid, uuid, text, text, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_customer_confirm_memory(
  uuid, uuid, uuid, uuid, text, text, timestamptz
) TO service_role;

CREATE OR REPLACE VIEW public.customer_memory_review_queue
WITH (security_invoker = true)
AS
SELECT
  m.id,
  m.tenant_id,
  m.customer_id,
  m.memory_type,
  m.content,
  m.confidence,
  m.source_conversation_id,
  m.source_message_id,
  m.source_type,
  m.sensitivity,
  m.created_by_user_id,
  m.created_at,
  COALESCE(r.review_state, 'pending_review') AS approval_state,
  COALESCE(r.verification_status, 'unverified') AS verification_status,
  CASE WHEN r.review_state = 'approved' THEN r.reviewer_user_id ELSE NULL END AS approved_by_user_id,
  CASE WHEN r.review_state = 'approved' THEN r.created_at ELSE NULL END AS approved_at,
  r.expires_at,
  (r.review_state = 'approved' AND (r.expires_at IS NULL OR r.expires_at > now())) AS is_active,
  COALESCE(r.created_at, m.created_at) AS updated_at,
  r.reviewer_portal_account_id,
  CASE WHEN r.review_state = 'approved' THEN r.reviewer_portal_account_id ELSE NULL END
    AS approved_by_portal_account_id,
  r.decision_reason
FROM public.customer_memories m
LEFT JOIN LATERAL (
  SELECT review_state, verification_status, reviewer_user_id,
         reviewer_portal_account_id, expires_at, created_at, decision_reason
    FROM public.customer_memory_reviews review
   WHERE review.memory_id = m.id
     AND review.tenant_id = m.tenant_id
     AND review.customer_id = m.customer_id
   ORDER BY review.created_at DESC, review.id DESC
   LIMIT 1
) r ON true;

CREATE OR REPLACE FUNCTION public.radmux_list_customer_portal_memories(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_portal_account_id uuid,
  p_firebase_uid text
)
RETURNS SETOF public.customer_memory_review_queue
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role text := current_setting('request.jwt.claim.role', true);
BEGIN
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_AUTHENTICATION_REQUIRED';
  END IF;

  IF p_tenant_id IS NULL
     OR p_customer_id IS NULL
     OR p_portal_account_id IS NULL
     OR pg_catalog.length(pg_catalog.btrim(COALESCE(p_firebase_uid, ''))) = 0 THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_ARGUMENT_INVALID';
  END IF;

  PERFORM 1
    FROM public.customer_portal_accounts
   WHERE id = p_portal_account_id
     AND tenant_id = p_tenant_id
     AND customer_id = p_customer_id
     AND firebase_uid = p_firebase_uid
     AND email_verified = true
     AND status = 'active'
     AND deletion_requested_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED';
  END IF;

  RETURN QUERY
  SELECT q.*
    FROM public.customer_memory_review_queue q
   WHERE q.tenant_id = p_tenant_id
     AND q.customer_id = p_customer_id
     AND q.sensitivity = 'normal'
     AND q.source_type IN ('customer_stated', 'staff_entered')
     AND q.memory_type IN ('fact', 'preference', 'intent')
     AND q.approval_state IN ('approved', 'revoked')
     AND q.verification_status IN ('staff_verified', 'customer_confirmed')
     AND EXISTS (
       SELECT 1
         FROM public.conversations source_conversation
         JOIN public.messages source_message
           ON source_message.conversation_id = source_conversation.id
          AND source_message.tenant_id = source_conversation.tenant_id
        WHERE source_conversation.id = q.source_conversation_id
          AND source_conversation.tenant_id = q.tenant_id
          AND source_conversation.customer_id = q.customer_id
          AND source_message.id = q.source_message_id
          AND source_message.is_internal_note = false
          AND source_message.sender_type IN ('customer', 'human_agent')
          AND pg_catalog.btrim(source_message.body) <> ''
          AND q.source_type = CASE source_message.sender_type
            WHEN 'customer' THEN 'customer_stated'
            WHEN 'human_agent' THEN 'staff_entered'
          END
     )
   ORDER BY q.updated_at DESC;
END;
$$;

CREATE OR REPLACE VIEW public.customer_memory_ai_context
WITH (security_invoker = true)
AS
SELECT
  id,
  tenant_id,
  customer_id,
  memory_type,
  content,
  confidence,
  source_conversation_id,
  source_message_id,
  source_type,
  verification_status,
  approval_state,
  sensitivity,
  approved_by_user_id,
  approved_at,
  expires_at,
  is_active,
  created_at,
  updated_at
FROM public.customer_memory_review_queue q
WHERE q.approval_state = 'approved'
  AND q.sensitivity = 'normal'
  AND q.source_type IN ('customer_stated', 'staff_entered')
  AND q.memory_type IN ('fact', 'preference', 'intent')
  AND q.is_active = true
  AND (q.expires_at IS NULL OR q.expires_at > now())
  AND (
    q.verification_status = 'customer_confirmed'
    OR (q.verification_status = 'staff_verified' AND q.source_type = 'customer_stated')
  )
  AND EXISTS (
    SELECT 1
      FROM public.conversations source_conversation
      JOIN public.messages source_message
        ON source_message.conversation_id = source_conversation.id
       AND source_message.tenant_id = source_conversation.tenant_id
     WHERE source_conversation.id = q.source_conversation_id
       AND source_conversation.tenant_id = q.tenant_id
       AND source_conversation.customer_id = q.customer_id
       AND source_message.id = q.source_message_id
       AND source_message.is_internal_note = false
       AND source_message.sender_type IN ('customer', 'human_agent')
       AND pg_catalog.btrim(source_message.body) <> ''
       AND q.source_type = CASE source_message.sender_type
         WHEN 'customer' THEN 'customer_stated'
         WHEN 'human_agent' THEN 'staff_entered'
       END
  );

REVOKE ALL ON FUNCTION public.radmux_list_customer_portal_memories(uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_list_customer_portal_memories(uuid, uuid, uuid, text)
  TO service_role;

COMMENT ON FUNCTION public.radmux_list_customer_portal_memories(uuid, uuid, uuid, text) IS
  'Service-role-only read RPC for customer portal memory. Requires a Firebase-verified portal context and revalidates active account, tenant, customer, Firebase UID, email verification and deletion state before returning only staff-reviewed approved/revoked normal-sensitivity customer-confirmable memories.';

COMMENT ON VIEW public.customer_memory_ai_context IS
  'Customer-facing AI memory gate: only approved, active, non-expired, normal-sensitivity fact/preference/intent records with valid provenance. Staff-entered memories require independent customer confirmation; customer-stated memories may be used after staff verification.';

COMMENT ON FUNCTION public.radmux_customer_confirm_memory(
  uuid, uuid, uuid, uuid, text, text, timestamptz
) IS
  'Service-role-only RPC for customer confirmation/revocation. The application server must first verify the Firebase ID token; this function revalidates the active, verified portal account, tenant, customer and Firebase UID before appending an immutable review event.';

COMMIT;
