-- Customer memories are append-only. Their review lifecycle is recorded as immutable events.
-- Existing and newly captured facts remain pending until a manager explicitly verifies them.

BEGIN;

ALTER TABLE public.customer_memories
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'agent_inferred',
  ADD COLUMN IF NOT EXISTS sensitivity text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS source_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL;

ALTER TABLE public.customer_memories
  ADD CONSTRAINT customer_memories_source_type_check
    CHECK (source_type IN ('customer_stated', 'staff_entered', 'agent_inferred', 'system_derived')),
  ADD CONSTRAINT customer_memories_sensitivity_check
    CHECK (sensitivity IN ('normal', 'sensitive', 'restricted')),
  ADD CONSTRAINT customer_memories_confidence_range_check
    CHECK (confidence >= 0 AND confidence <= 1);

CREATE UNIQUE INDEX IF NOT EXISTS customer_memories_id_tenant_customer_uidx
  ON public.customer_memories (id, tenant_id, customer_id);

CREATE INDEX IF NOT EXISTS customer_memories_tenant_customer_created_idx
  ON public.customer_memories (tenant_id, customer_id, created_at DESC);

CREATE TABLE public.customer_memory_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  memory_id uuid NOT NULL,
  review_state text NOT NULL CHECK (review_state IN ('approved', 'rejected', 'revoked')),
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'customer_confirmed', 'staff_verified')),
  reviewer_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_memory_reviews_memory_tenant_customer_fk
    FOREIGN KEY (memory_id, tenant_id, customer_id)
    REFERENCES public.customer_memories(id, tenant_id, customer_id)
    ON DELETE CASCADE,
  CONSTRAINT customer_memory_reviews_approved_verification_check
    CHECK (
      review_state <> 'approved'
      OR verification_status IN ('customer_confirmed', 'staff_verified')
    )
);

CREATE INDEX customer_memory_reviews_latest_idx
  ON public.customer_memory_reviews (tenant_id, customer_id, memory_id, created_at DESC, id DESC);

ALTER TABLE public.customer_memory_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_memory_reviews FORCE ROW LEVEL SECURITY;

CREATE POLICY customer_memory_reviews_select_policy
  ON public.customer_memory_reviews
  FOR SELECT
  TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'conversations.read'::text)
    OR private.has_tenant_permission(tenant_id, 'tenant.settings.manage'::text)
  );

CREATE POLICY customer_memories_manage_select_policy
  ON public.customer_memories
  FOR SELECT
  TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'::text));

GRANT SELECT ON public.customer_memory_reviews TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.customer_memory_reviews
  FROM authenticated, anon;

-- A review is a new immutable event; no UPDATE/DELETE grants or policies are added
-- to either append-only memory table. The SECURITY DEFINER RPC is the only write path.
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
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_memory public.customer_memories%ROWTYPE;
  v_review public.customer_memory_reviews%ROWTYPE;
  v_role text := current_setting('request.jwt.claim.role', true);
  v_reviewer_user_id uuid := private.current_app_user_id();
BEGIN
  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'CUSTOMER_MEMORY_REVIEW_AUTHENTICATION_REQUIRED';
  END IF;

  IF p_tenant_id IS NULL OR p_customer_id IS NULL OR p_memory_id IS NULL THEN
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
    IF v_memory.source_type NOT IN ('customer_stated', 'staff_entered') THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_PROVENANCE_BLOCKS_APPROVAL';
    END IF;
    -- This administrative path may attest only staff verification. Customer confirmation
    -- must be written by a separately authenticated customer-portal confirmation flow.
    IF p_verification_status <> 'staff_verified' THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_REQUIRES_INDEPENDENT_VERIFICATION';
    END IF;
    IF p_expires_at IS NOT NULL AND p_expires_at <= pg_catalog.now() THEN
      RAISE EXCEPTION 'CUSTOMER_MEMORY_EXPIRY_MUST_BE_IN_FUTURE';
    END IF;
  END IF;

  INSERT INTO public.customer_memory_reviews (
    tenant_id,
    customer_id,
    memory_id,
    review_state,
    verification_status,
    reviewer_user_id,
    expires_at
  )
  VALUES (
    p_tenant_id,
    p_customer_id,
    p_memory_id,
    p_review_state,
    p_verification_status,
    v_reviewer_user_id,
    p_expires_at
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
    'expires_at', v_review.expires_at,
    'created_at', v_review.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_review_customer_memory(uuid, uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.radmux_review_customer_memory(uuid, uuid, uuid, text, text, timestamptz) TO authenticated;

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
  COALESCE(r.created_at, m.created_at) AS updated_at
FROM public.customer_memories m
LEFT JOIN LATERAL (
  SELECT review_state, verification_status, reviewer_user_id, expires_at, created_at
    FROM public.customer_memory_reviews review
   WHERE review.memory_id = m.id
     AND review.tenant_id = m.tenant_id
     AND review.customer_id = m.customer_id
   ORDER BY review.created_at DESC, review.id DESC
   LIMIT 1
) r ON true;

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
FROM public.customer_memory_review_queue
WHERE approval_state = 'approved'
  AND verification_status IN ('customer_confirmed', 'staff_verified')
  AND sensitivity = 'normal'
  AND source_type IN ('customer_stated', 'staff_entered')
  AND is_active = true
  AND memory_type IN ('fact', 'preference', 'intent')
  AND (expires_at IS NULL OR expires_at > now());

GRANT SELECT ON public.customer_memory_review_queue, public.customer_memory_ai_context TO authenticated;

COMMENT ON TABLE public.customer_memories IS
  'Append-only customer memory content and provenance. Review state is stored as immutable customer_memory_reviews events.';
COMMENT ON TABLE public.customer_memory_reviews IS
  'Append-only verification, approval, rejection and revocation events for customer memories. Never UPDATE or DELETE review events.';
COMMENT ON VIEW public.customer_memory_ai_context IS
  'Only approved, independently verified, normal-sensitivity, active, non-expired same-customer memories may enter customer-facing AI context.';

COMMIT;
