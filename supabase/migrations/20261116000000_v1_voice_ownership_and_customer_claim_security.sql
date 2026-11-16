-- ============================================================================
-- RADMUX V1 Voice Session Ownership Isolation & Customer Claim Token Security
-- File: 20261116000000_v1_voice_ownership_and_customer_claim_security.sql
--
-- Additive and non-destructive security hardening migration:
--   1. Adds durable customer ownership keys (`customer_id`, `portal_account_id`,
--      `firebase_uid`, `connection_mode`, `implementation_status`) to
--      `public.voice_sessions` so customer voice history is NEVER filtered by
--      customer name or phone number.
--   2. Adds `public.customer_claim_invitations` with SHA-256 hashed single-use
--      claim tokens and expiration timestamps for secure CRM account linking.
--   3. Extends `public.customer_portal_accounts` with `email_verified` and
--      `pending_verification` status support.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Durable Ownership Columns on `public.voice_sessions`
-- ----------------------------------------------------------------------------
ALTER TABLE public.voice_sessions
  ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS portal_account_id UUID REFERENCES public.customer_portal_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS firebase_uid TEXT,
  ADD COLUMN IF NOT EXISTS connection_mode TEXT NOT NULL DEFAULT 'unconfigured'
    CHECK (connection_mode IN ('live_ephemeral_session', 'live_server_relay', 'partial_text_relay', 'unconfigured')),
  ADD COLUMN IF NOT EXISTS implementation_status TEXT NOT NULL DEFAULT 'UNCONFIGURED'
    CHECK (implementation_status IN ('LIVE', 'PARTIAL', 'UNCONFIGURED'));

CREATE INDEX IF NOT EXISTS idx_voice_sessions_tenant_portal_account
  ON public.voice_sessions (tenant_id, portal_account_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_voice_sessions_tenant_customer_id
  ON public.voice_sessions (tenant_id, customer_id, started_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Extend `public.customer_portal_accounts` for Verified Claims & Pending State
-- ----------------------------------------------------------------------------
ALTER TABLE public.customer_portal_accounts
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS company_name TEXT;

ALTER TABLE public.customer_portal_accounts
  DROP CONSTRAINT IF EXISTS customer_portal_accounts_status_check;

ALTER TABLE public.customer_portal_accounts
  ADD CONSTRAINT customer_portal_accounts_status_check
  CHECK (status IN ('active', 'suspended', 'deletion_requested', 'pending_verification'));

-- ----------------------------------------------------------------------------
-- 3. Authorized Single-Use CRM Claim Invitations (`public.customer_claim_invitations`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customer_claim_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  claim_token_hash TEXT NOT NULL UNIQUE,
  invited_email TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'redeemed', 'expired', 'revoked')),
  redeemed_by_firebase_uid TEXT,
  redeemed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_claim_invitations_tenant_customer
  ON public.customer_claim_invitations (tenant_id, customer_id, status);

ALTER TABLE public.customer_claim_invitations OWNER TO postgres;
ALTER TABLE public.customer_claim_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_claim_invitations FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.customer_claim_invitations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.customer_claim_invitations TO authenticated;
REVOKE DELETE ON TABLE public.customer_claim_invitations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.customer_claim_invitations TO service_role;

DROP POLICY IF EXISTS customer_claim_invitations_operator_policy ON public.customer_claim_invitations;
CREATE POLICY customer_claim_invitations_operator_policy ON public.customer_claim_invitations
  FOR ALL TO authenticated
  USING (private.has_tenant_permission(tenant_id, 'conversations.write'))
  WITH CHECK (private.has_tenant_permission(tenant_id, 'conversations.write'));

-- ----------------------------------------------------------------------------
-- 4. Update `public.voice_sessions` RLS for Durable Customer Ownership
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS voice_sessions_select_policy ON public.voice_sessions;
CREATE POLICY voice_sessions_select_policy ON public.voice_sessions
  FOR SELECT TO authenticated
  USING (
    private.has_tenant_permission(tenant_id, 'conversations.read')
    OR (
      customer_id IS NOT NULL
      AND customer_id = private.current_customer_id_for_tenant(tenant_id)
    )
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
