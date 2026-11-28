-- Customer memory governance: inferred memories stay private and unusable until independently verified and approved.
ALTER TABLE public.customer_memories
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'agent_inferred',
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS approval_state text NOT NULL DEFAULT 'pending_review',
  ADD COLUMN IF NOT EXISTS sensitivity text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS source_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.customer_memories
  ADD CONSTRAINT customer_memories_source_type_check
    CHECK (source_type IN ('customer_stated', 'staff_entered', 'agent_inferred', 'system_derived')),
  ADD CONSTRAINT customer_memories_verification_status_check
    CHECK (verification_status IN ('unverified', 'customer_confirmed', 'staff_verified')),
  ADD CONSTRAINT customer_memories_approval_state_check
    CHECK (approval_state IN ('pending_review', 'approved', 'rejected', 'revoked')),
  ADD CONSTRAINT customer_memories_sensitivity_check
    CHECK (sensitivity IN ('normal', 'sensitive', 'restricted')),
  ADD CONSTRAINT customer_memories_confidence_range_check
    CHECK (confidence >= 0 AND confidence <= 1),
  ADD CONSTRAINT customer_memories_approval_requires_verification_check
    CHECK (
      approval_state <> 'approved'
      OR (
        verification_status IN ('customer_confirmed', 'staff_verified')
        AND approved_by_user_id IS NOT NULL
        AND approved_at IS NOT NULL
        AND sensitivity = 'normal'
      )
    );

CREATE INDEX IF NOT EXISTS customer_memories_approved_context_idx
  ON public.customer_memories (tenant_id, customer_id, created_at DESC)
  WHERE is_active = true
    AND approval_state = 'approved'
    AND verification_status IN ('customer_confirmed', 'staff_verified')
    AND sensitivity = 'normal';

DROP POLICY IF EXISTS customer_memories_update_policy ON public.customer_memories;
CREATE POLICY customer_memories_update_policy
  ON public.customer_memories
  FOR UPDATE
  TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'::text))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'::text));

DROP POLICY IF EXISTS customer_memories_delete_policy ON public.customer_memories;
CREATE POLICY customer_memories_delete_policy
  ON public.customer_memories
  FOR DELETE
  TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'tenant.settings.manage'::text));

GRANT UPDATE, DELETE ON public.customer_memories TO authenticated;

COMMENT ON COLUMN public.customer_memories.approval_state IS
  'Customer-facing AI may use only approved memories. New and historical rows default to pending_review.';
COMMENT ON COLUMN public.customer_memories.verification_status IS
  'AI-inferred memories remain unverified until explicitly confirmed by the customer or verified by staff.';
COMMENT ON COLUMN public.customer_memories.sensitivity IS
  'Only normal-sensitivity memories are eligible for customer-facing AI context.';
