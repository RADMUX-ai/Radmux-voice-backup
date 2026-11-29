-- Consolidate equivalent customer-memory read policies and remove a duplicate index.
-- Preserves the existing SELECT authorization semantics exactly:
-- conversations.read OR tenant.settings.manage.
BEGIN;

DROP INDEX IF EXISTS public.idx_customer_memories_tenant_customer;

DROP POLICY IF EXISTS customer_memories_manage_select_policy
  ON public.customer_memories;
DROP POLICY IF EXISTS customer_memories_select_policy
  ON public.customer_memories;

CREATE POLICY customer_memories_select_policy
  ON public.customer_memories
  FOR SELECT
  TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'conversations.read')
    OR private.has_tenant_permission(tenant_id, 'tenant.settings.manage')
  );

COMMIT;
