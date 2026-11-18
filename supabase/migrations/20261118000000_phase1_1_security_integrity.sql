-- ============================================================================
-- RADMUX AI Phase 1.1 — Security and Integrity Hardening
-- Scope:
--   1. Keep encrypted webhook signing material outside client-readable records.
--   2. Provide service-role-only RPCs for storing/retrieving encrypted secrets.
--   3. Enforce one active verified primary domain per tenant domain.
--   4. Reconcile database role permissions to the canonical TypeScript matrix.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Private-at-rest Webhook Secret Storage
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.webhook_endpoint_secrets (
  webhook_endpoint_id UUID PRIMARY KEY
    REFERENCES public.webhook_endpoints(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL
    REFERENCES public.tenants(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL
    CHECK (btrim(secret_ciphertext) <> '' AND char_length(secret_ciphertext) <= 4096),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.webhook_endpoint_secrets OWNER TO postgres;
ALTER TABLE public.webhook_endpoint_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_endpoint_secrets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_endpoint_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.webhook_endpoint_secrets TO service_role;

-- A secret may only be stored for an endpoint belonging to the same tenant.
CREATE OR REPLACE FUNCTION public.store_webhook_endpoint_secret(
  p_webhook_endpoint_id UUID,
  p_tenant_id UUID,
  p_secret_ciphertext TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_secret_ciphertext IS NULL
     OR btrim(p_secret_ciphertext) = ''
     OR char_length(p_secret_ciphertext) > 4096 THEN
    RAISE EXCEPTION 'INVALID_WEBHOOK_SECRET_CIPHERTEXT'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.webhook_endpoints e
    WHERE e.id = p_webhook_endpoint_id
      AND e.tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'WEBHOOK_ENDPOINT_TENANT_MISMATCH'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.webhook_endpoint_secrets (
    webhook_endpoint_id, tenant_id, secret_ciphertext, created_at, updated_at
  )
  VALUES (
    p_webhook_endpoint_id, p_tenant_id, p_secret_ciphertext, now(), now()
  )
  ON CONFLICT (webhook_endpoint_id) DO UPDATE
    SET tenant_id = EXCLUDED.tenant_id,
        secret_ciphertext = EXCLUDED.secret_ciphertext,
        updated_at = now();
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_webhook_endpoint_secret(
  p_webhook_endpoint_id UUID,
  p_tenant_id UUID
)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT s.secret_ciphertext
  FROM public.webhook_endpoint_secrets s
  JOIN public.webhook_endpoints e
    ON e.id = s.webhook_endpoint_id
   AND e.tenant_id = s.tenant_id
  WHERE s.webhook_endpoint_id = p_webhook_endpoint_id
    AND s.tenant_id = p_tenant_id;
$function$;

ALTER FUNCTION public.store_webhook_endpoint_secret(UUID, UUID, TEXT) OWNER TO postgres;
ALTER FUNCTION public.get_webhook_endpoint_secret(UUID, UUID) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.store_webhook_endpoint_secret(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_webhook_endpoint_secret(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_webhook_endpoint_secret(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_webhook_endpoint_secret(UUID, UUID) TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Unique Verified Primary Domains
-- ----------------------------------------------------------------------------
DO $function$
BEGIN
  IF EXISTS (
    SELECT lower(primary_domain)
    FROM public.tenants
    WHERE status = 'active'
      AND primary_domain IS NOT NULL
      AND domain_verified_at IS NOT NULL
    GROUP BY lower(primary_domain)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'PHASE_1_1_DOMAIN_DUPLICATES: resolve duplicate verified tenant domains before applying this migration';
  END IF;
END;
$function$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tenants_active_verified_primary_domain
  ON public.tenants (lower(primary_domain))
  WHERE status = 'active'
    AND primary_domain IS NOT NULL
    AND domain_verified_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Canonical Role Permissions — exact parity with ROLE_PERMISSION_MATRIX
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.reconcile_tenant_system_role_permissions(
  p_tenant_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  DELETE FROM public.role_permissions rp
  USING public.roles r
  WHERE rp.role_id = r.id
    AND r.tenant_id = p_tenant_id
    AND r.is_system = true;

  -- tenant_owner receives the full canonical permission catalog.
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM public.roles r
  CROSS JOIN public.permissions p
  WHERE r.tenant_id = p_tenant_id
    AND r.name = 'tenant_owner'
    AND r.is_system = true
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- All other system roles are synchronized to the least-privilege
  -- TypeScript ROLE_PERMISSION_MATRIX. No broader legacy grants survive.
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM public.roles r
  JOIN (
    VALUES
      ('tenant_admin', 'tenant.read'),
      ('tenant_admin', 'tenant.settings.manage'),
      ('tenant_admin', 'memberships.read'),
      ('tenant_admin', 'memberships.manage'),
      ('tenant_admin', 'roles.read'),
      ('tenant_admin', 'audit_logs.read'),
      ('tenant_admin', 'events.read'),
      ('tenant_admin', 'events.write'),
      ('tenant_admin', 'conversations.read'),
      ('tenant_admin', 'conversations.write'),
      ('tenant_admin', 'tickets.read'),
      ('tenant_admin', 'tickets.write'),
      ('tenant_admin', 'knowledge.read'),
      ('tenant_admin', 'knowledge.manage'),

      ('sales_manager', 'tenant.read'),
      ('sales_manager', 'memberships.read'),
      ('sales_manager', 'events.read'),
      ('sales_manager', 'conversations.read'),
      ('sales_manager', 'conversations.write'),
      ('sales_manager', 'tickets.read'),
      ('sales_manager', 'tickets.write'),
      ('sales_manager', 'knowledge.read'),
      ('sales_manager', 'knowledge.manage'),

      ('operations_manager', 'tenant.read'),
      ('operations_manager', 'memberships.read'),
      ('operations_manager', 'audit_logs.read'),
      ('operations_manager', 'events.read'),
      ('operations_manager', 'conversations.read'),
      ('operations_manager', 'conversations.write'),
      ('operations_manager', 'tickets.read'),
      ('operations_manager', 'tickets.write'),
      ('operations_manager', 'knowledge.read'),
      ('operations_manager', 'knowledge.manage'),

      ('support_agent', 'tenant.read'),
      ('support_agent', 'conversations.read'),
      ('support_agent', 'conversations.write'),
      ('support_agent', 'tickets.read'),
      ('support_agent', 'tickets.write'),
      ('support_agent', 'knowledge.read'),

      ('sales_agent', 'tenant.read'),
      ('sales_agent', 'conversations.read'),
      ('sales_agent', 'conversations.write'),
      ('sales_agent', 'tickets.read'),
      ('sales_agent', 'tickets.write'),
      ('sales_agent', 'knowledge.read'),

      ('ai_supervisor', 'tenant.read'),
      ('ai_supervisor', 'audit_logs.read'),
      ('ai_supervisor', 'events.read'),
      ('ai_supervisor', 'conversations.read'),
      ('ai_supervisor', 'conversations.write'),
      ('ai_supervisor', 'tickets.read'),
      ('ai_supervisor', 'tickets.write'),
      ('ai_supervisor', 'knowledge.read'),
      ('ai_supervisor', 'knowledge.manage'),

      ('marketer', 'tenant.read'),
      ('marketer', 'knowledge.read'),
      ('marketer', 'events.read'),

      ('viewer', 'tenant.read'),
      ('viewer', 'conversations.read'),
      ('viewer', 'tickets.read'),
      ('viewer', 'knowledge.read')
  ) AS expected(role_name, permission_key)
    ON expected.role_name = r.name
  JOIN public.permissions p
    ON p.key = expected.permission_key
  WHERE r.tenant_id = p_tenant_id
    AND r.is_system = true
    AND r.name <> 'tenant_owner'
  ON CONFLICT (role_id, permission_id) DO NOTHING;
END;
$function$;

ALTER FUNCTION private.reconcile_tenant_system_role_permissions(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.reconcile_tenant_system_role_permissions(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reconcile_tenant_system_role_permissions(UUID)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_tenant_roles_after_bootstrap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
BEGIN
  PERFORM private.reconcile_tenant_system_role_permissions(NEW.id);
  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.reconcile_tenant_roles_after_bootstrap() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reconcile_tenant_roles_after_bootstrap()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_tenant_roles_after_bootstrap() TO service_role;

DROP TRIGGER IF EXISTS trg_tenants_role_permissions_reconcile ON public.tenants;
CREATE TRIGGER trg_tenants_role_permissions_reconcile
  AFTER INSERT ON public.tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.reconcile_tenant_roles_after_bootstrap();

-- Reconcile existing tenants as well as all future tenants.
SELECT private.reconcile_tenant_system_role_permissions(t.id)
FROM public.tenants t;

NOTIFY pgrst, 'reload schema';

COMMIT;
