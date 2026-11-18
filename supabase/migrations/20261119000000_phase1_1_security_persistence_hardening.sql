-- ============================================================================
-- RADMUX AI Phase 1.1 — Security, Domain Resolution, Webhook Secret & Usage Hardening
-- Additive only. Existing webhook hashes cannot be reversed; old endpoints are
-- marked for secret rotation and dispatch code fails closed until recreated.
-- ============================================================================
BEGIN;

ALTER TABLE public.webhook_endpoints
  ADD COLUMN IF NOT EXISTS signing_secret_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS secret_key_version SMALLINT,
  ADD COLUMN IF NOT EXISTS secret_rotation_required BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.webhook_endpoints
  DROP CONSTRAINT IF EXISTS webhook_secret_ciphertext_version_check;
ALTER TABLE public.webhook_endpoints
  ADD CONSTRAINT webhook_secret_ciphertext_version_check
  CHECK (
    signing_secret_ciphertext IS NULL
    OR (secret_key_version IS NOT NULL AND secret_key_version > 0)
  ) NOT VALID;
ALTER TABLE public.webhook_endpoints
  VALIDATE CONSTRAINT webhook_secret_ciphertext_version_check;

DO $$
BEGIN
  IF EXISTS (
    SELECT lower(btrim(primary_domain))
    FROM public.tenants
    WHERE domain_verified_at IS NOT NULL
      AND nullif(btrim(primary_domain), '') IS NOT NULL
    GROUP BY lower(btrim(primary_domain))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate verified tenant domains exist; resolve duplicates before applying Phase 1.1 domain uniqueness.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS tenants_verified_primary_domain_unique_idx
  ON public.tenants (lower(btrim(primary_domain)))
  WHERE domain_verified_at IS NOT NULL
    AND nullif(btrim(primary_domain), '') IS NOT NULL;

-- Reconcile the SQL permissions with ROLE_PERMISSION_MATRIX in TypeScript.
DO $$
DECLARE
  v_role_name TEXT;
  v_allowed_keys TEXT[];
BEGIN
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM public.roles r
  CROSS JOIN public.permissions p
  WHERE r.name = 'tenant_owner'
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  FOR v_role_name, v_allowed_keys IN
    SELECT * FROM (VALUES
      ('tenant_admin', ARRAY['tenant.read','tenant.settings.manage','memberships.read','memberships.manage','roles.read','audit_logs.read','events.read','events.write','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('sales_manager', ARRAY['tenant.read','memberships.read','events.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('operations_manager', ARRAY['tenant.read','memberships.read','audit_logs.read','events.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('support_agent', ARRAY['tenant.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read']::text[]),
      ('sales_agent', ARRAY['tenant.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read']::text[]),
      ('ai_supervisor', ARRAY['tenant.read','audit_logs.read','events.read','conversations.read','conversations.write','tickets.read','tickets.write','knowledge.read','knowledge.manage']::text[]),
      ('marketer', ARRAY['tenant.read','knowledge.read','events.read']::text[]),
      ('viewer', ARRAY['tenant.read','conversations.read','tickets.read','knowledge.read']::text[])
    ) AS role_contract(role_name, allowed_keys)
  LOOP
    DELETE FROM public.role_permissions rp
    USING public.roles r, public.permissions p
    WHERE rp.role_id = r.id
      AND rp.permission_id = p.id
      AND r.name = v_role_name
      AND NOT (p.key = ANY(v_allowed_keys));

    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM public.roles r
    CROSS JOIN public.permissions p
    WHERE r.name = v_role_name
      AND p.key = ANY(v_allowed_keys)
    ON CONFLICT (role_id, permission_id) DO NOTHING;
  END LOOP;
END;
$$;

-- One exact tenant-scoped usage aggregate prevents PostgREST row-limit undercounting.
CREATE OR REPLACE FUNCTION public.radmux_get_tenant_usage(
  p_tenant_id UUID,
  p_period_start TIMESTAMPTZ,
  p_period_end TIMESTAMPTZ
)
RETURNS TABLE (
  ai_runs_used BIGINT,
  knowledge_docs_used BIGINT,
  seats_used BIGINT,
  voice_minutes_used NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required for tenant usage aggregation'
      USING ERRCODE = '42501';
  END IF;
  IF p_tenant_id IS NULL OR p_period_start IS NULL OR p_period_end IS NULL OR p_period_end <= p_period_start THEN
    RAISE EXCEPTION 'invalid tenant usage period' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    (SELECT count(*)::bigint
       FROM public.ai_runs ar
      WHERE ar.tenant_id = p_tenant_id
        AND ar.created_at >= p_period_start
        AND ar.created_at < p_period_end),
    (SELECT count(*)::bigint
       FROM public.knowledge_documents kd
      WHERE kd.tenant_id = p_tenant_id
        AND kd.deleted_at IS NULL),
    (
      (SELECT count(*)::bigint
         FROM public.memberships m
        WHERE m.tenant_id = p_tenant_id
          AND m.status = 'active')
      +
      (SELECT count(*)::bigint
         FROM public.team_invitations ti
        WHERE ti.tenant_id = p_tenant_id
          AND ti.status = 'pending'
          AND ti.expires_at > now())
    ),
    (SELECT COALESCE(sum(vs.duration_seconds), 0)::numeric / 60
       FROM public.voice_sessions vs
      WHERE vs.tenant_id = p_tenant_id
        AND vs.started_at >= p_period_start
        AND vs.started_at < p_period_end
        AND vs.status IN ('active','handoff_queued','completed'));
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_get_tenant_usage(UUID, TIMESTAMPTZ, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_get_tenant_usage(UUID, TIMESTAMPTZ, TIMESTAMPTZ)
  TO service_role;

COMMENT ON COLUMN public.webhook_endpoints.signing_secret_ciphertext IS
  'AES-256-GCM envelope encrypted with server-only RADMUX_WEBHOOK_ENCRYPTION_KEY; never returned to clients.';
COMMENT ON COLUMN public.webhook_endpoints.secret_rotation_required IS
  'Legacy rows remain blocked until the endpoint secret is recreated and encrypted.';

NOTIFY pgrst, 'reload schema';
COMMIT;
