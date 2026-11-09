-- =============================================================================
-- RADMUX AI Support & Sales OS × ARASB DIESEL
-- Migration: 0001_phase0_foundation_rbac_events.sql (Remediated v1.1)
-- Unit: U0-1 — Phase 0 Foundation Schema, Multi-Tenant RBAC, Audit & Events
-- Authority:
--   - 05_DATABASE_DATA_MODEL_FA.md (§1, §2.1, §2.6, §3, §4, §5, §7)
--   - 20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md (§3, §4)
--   - PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md (Rows 2, 3, 4)
--   - DECISIONS.md (ADR-0001, ADR-0002, ADR-0004, ADR-0005)
-- =============================================================================
-- Security & Architectural Invariants:
--   1. Supabase PostgreSQL is the sole system of record (zero Firestore usage).
--   2. Firebase UID (`sub`) is an opaque TEXT identifier (`app_users.firebase_uid`).
--      Never cast `auth.jwt()->>'sub'` to UUID and never call `auth.uid()`.
--   3. Trusted identity boundary (`public.is_expected_firebase_project()`) enforces:
--      - `role` is a JSON string equal to `'authenticated'`
--      - `aud` is a JSON string equal to `public.expected_firebase_project_id()`
--      - `iss` is a JSON string equal to `'https://securetoken.google.com/' || expected_firebase_project_id()`
--      - `sub` is a JSON string (`jsonb_typeof = 'string'`), non-empty after trim, length <= 128
--      - `exp` is mandatory (`v_claims ? 'exp'`), must be a JSON number (`jsonb_typeof = 'number'`),
--        finite/positive, and strictly in the future (`to_timestamp(exp) > now()`).
--   4. `public.expected_firebase_project_id()` reads ONLY database-level configuration
--      from `pg_catalog.pg_db_role_setting` (`ALTER DATABASE ... SET app.expected_firebase_project_id`)
--      with fallback to `'gen-lang-client-0822250250'`. Session/request-level `SET` or
--      `set_config('app.expected_firebase_project_id', ...)` is ignored so client sessions
--      can never override the trusted Firebase project boundary.
--   5. Every tenant-owned table enforces both `ENABLE ROW LEVEL SECURITY` and
--      `FORCE ROW LEVEL SECURITY` with `AS RESTRICTIVE` boundary policies and
--      least-privilege `AS PERMISSIVE` policies (`tenant.read`, `roles.read`, etc.).
--   6. `public.is_jwt_authenticated_context()` distinguishes ordinary client contexts
--      (`authenticated`, `anon`) from privileged server-side `service_role` / migration
--      contexts so server-side provisioning works cleanly while client sessions cannot
--      self-escalate or provision privileged records.
--   7. `audit_logs` and `events` are append-only ledgers with type-guarded recursive
--      JSONB secret/token redaction checks (`public.jsonb_contains_sensitive_keys()`).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Required Extensions
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Utility & Security Validation Functions (Pre-Table Definitions)
-- -----------------------------------------------------------------------------

-- 1.1 Updated-at timestamp trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

-- 1.2 Type-guarded recursive JSONB inspection to reject unredacted secrets or tokens
-- Remediated Finding A:
--   Guards inputs to `jsonb_each(...)` and `jsonb_array_elements(...)` using
--   `CASE WHEN jsonb_typeof(jt.val) = 'object' ...` and `CASE WHEN jsonb_typeof(jt.val) = 'array' ...`
--   so scalar values, empty objects, nested objects, nested arrays, and mixed arrays
--   are safely traversed without PostgreSQL set-returning function evaluation errors.
CREATE OR REPLACE FUNCTION public.jsonb_contains_sensitive_keys(p_payload JSONB)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  WITH RECURSIVE json_tree AS (
    SELECT
      NULL::TEXT AS key_name,
      p_payload AS val
    WHERE p_payload IS NOT NULL
    UNION ALL
    SELECT
      child.key_name,
      child.val
    FROM json_tree jt
    CROSS JOIN LATERAL (
      SELECT
        e.key AS key_name,
        e.value AS val
      FROM jsonb_each(
        CASE
          WHEN jsonb_typeof(jt.val) = 'object' THEN jt.val
          ELSE '{}'::jsonb
        END
      ) AS e
      WHERE jsonb_typeof(jt.val) = 'object'
      UNION ALL
      SELECT
        NULL::TEXT AS key_name,
        elem.value AS val
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(jt.val) = 'array' THEN jt.val
          ELSE '[]'::jsonb
        END
      ) AS elem(value)
      WHERE jsonb_typeof(jt.val) = 'array'
    ) AS child
  )
  SELECT EXISTS (
    SELECT 1
    FROM json_tree
    WHERE
      -- Check forbidden secret/token key names (case-insensitive)
      (
        key_name IS NOT NULL
        AND lower(key_name) ~ '(^|_|-)(password|passwd|pwd|secret|private_key|service_role|service_role_key|api_key|apikey|access_token|refresh_token|id_token|firebase_token|jwt|bearer|authorization|cookie|set_cookie|client_secret|session_encryption_key|cron_secret|job_signing_secret)($|_|-)'
      )
      OR
      -- Check string values for raw JWTs, Bearer tokens, PEM private keys, or raw API keys
      (
        jsonb_typeof(val) = 'string'
        AND (
          (val #>> '{}') ~* '^\s*Bearer\s+[A-Za-z0-9_\-\.=]+\s*$'
          OR (val #>> '{}') ~ '^eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}$'
          OR (val #>> '{}') ~ '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----'
          OR (val #>> '{}') ~ '^AIza[0-9A-Za-z_\-]{35}$'
          OR (val #>> '{}') ~ '^sb_secret_[0-9A-Za-z_\-]+$'
        )
      )
  );
$$;

-- -----------------------------------------------------------------------------
-- 2. Core Phase 0 Tables (9 Canonical Tables)
-- -----------------------------------------------------------------------------

-- 2.1 tenants
CREATE TABLE public.tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 200),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 100),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'pending_setup', 'archived')),
  plan_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tenants_status ON public.tenants (status);

CREATE TRIGGER trg_tenants_set_updated_at
  BEFORE UPDATE ON public.tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 2.2 tenant_settings
CREATE TABLE public.tenant_settings (
  tenant_id UUID PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  locale TEXT NOT NULL DEFAULT 'fa-IR' CHECK (btrim(locale) <> '' AND char_length(locale) <= 35),
  timezone TEXT NOT NULL DEFAULT 'Asia/Tehran' CHECK (btrim(timezone) <> '' AND char_length(timezone) <= 64),
  support_policy JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(support_policy) = 'object' AND NOT public.jsonb_contains_sensitive_keys(support_policy)),
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(settings_json) = 'object' AND NOT public.jsonb_contains_sensitive_keys(settings_json)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_tenant_settings_set_updated_at
  BEFORE UPDATE ON public.tenant_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 2.3 app_users
-- Mandatory Requirement 1 & 2: firebase_uid is an opaque TEXT identifier,
-- never assumed or cast to UUID.
CREATE TABLE public.app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid TEXT NOT NULL UNIQUE
    CHECK (btrim(firebase_uid) <> '' AND char_length(firebase_uid) <= 128),
  email TEXT NULL CHECK (email IS NULL OR (btrim(email) <> '' AND char_length(email) <= 320)),
  display_name TEXT NOT NULL CHECK (btrim(display_name) <> '' AND char_length(display_name) <= 200),
  avatar_path TEXT NULL CHECK (avatar_path IS NULL OR char_length(avatar_path) <= 1024),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'invited', 'suspended', 'deactivated')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NULL
);

CREATE INDEX idx_app_users_status ON public.app_users (status);
CREATE INDEX idx_app_users_email_lower ON public.app_users (lower(email)) WHERE email IS NOT NULL;

CREATE TRIGGER trg_app_users_set_updated_at
  BEFORE UPDATE ON public.app_users
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 2.4 roles
-- Includes composite unique key (tenant_id, id) so memberships can enforce
-- same-tenant role integrity at the database constraint level.
CREATE TABLE public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 100),
  description TEXT NULL CHECK (description IS NULL OR char_length(description) <= 500),
  is_system BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_roles_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_roles_tenant_name UNIQUE (tenant_id, name)
);

CREATE INDEX idx_roles_tenant_id ON public.roles (tenant_id);

-- 2.5 permissions
CREATE TABLE public.permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE
    CHECK (key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$' AND char_length(key) <= 120),
  description TEXT NOT NULL CHECK (btrim(description) <> '' AND char_length(description) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.6 role_permissions
CREATE TABLE public.role_permissions (
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES public.permissions(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

CREATE INDEX idx_role_permissions_permission_id ON public.role_permissions (permission_id);

-- 2.7 memberships
-- Composite FK (tenant_id, role_id) REFERENCES public.roles(tenant_id, id)
-- guarantees a membership in Tenant A can never reference a role from Tenant B.
CREATE TABLE public.memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  app_user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  role_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'invited', 'suspended', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_memberships_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_memberships_tenant_user UNIQUE (tenant_id, app_user_id),
  CONSTRAINT fk_memberships_tenant_role
    FOREIGN KEY (tenant_id, role_id)
    REFERENCES public.roles(tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX idx_memberships_tenant_status ON public.memberships (tenant_id, status);
CREATE INDEX idx_memberships_user_status ON public.memberships (app_user_id, status);
CREATE INDEX idx_memberships_tenant_role ON public.memberships (tenant_id, role_id);

CREATE TRIGGER trg_memberships_set_updated_at
  BEFORE UPDATE ON public.memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 2.8 audit_logs
-- Append-only security & operational audit ledger.
-- `actor_id` uses `ON DELETE SET NULL` reconciled with `prevent_audit_logs_mutation()`
-- so a server-authorized hard deletion of a purged/deactivated `app_users` record
-- can null out `actor_id` via FK cascade while preserving the immutable audit row.
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL
    CHECK (actor_type IN ('user', 'system', 'service', 'ai_agent', 'anonymous')),
  actor_id UUID NULL REFERENCES public.app_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (btrim(action) <> '' AND char_length(action) <= 150),
  resource_type TEXT NOT NULL CHECK (btrim(resource_type) <> '' AND char_length(resource_type) <= 120),
  resource_id TEXT NULL CHECK (resource_id IS NULL OR char_length(resource_id) <= 255),
  request_id TEXT NULL CHECK (request_id IS NULL OR char_length(request_id) <= 128),
  metadata_redacted JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(metadata_redacted) = 'object'
      AND NOT public.jsonb_contains_sensitive_keys(metadata_redacted)
    ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_audit_logs_tenant_id_id UNIQUE (tenant_id, id)
);

CREATE INDEX idx_audit_logs_tenant_created ON public.audit_logs (tenant_id, created_at DESC);
CREATE INDEX idx_audit_logs_tenant_actor ON public.audit_logs (tenant_id, actor_id, created_at DESC)
  WHERE actor_id IS NOT NULL;
CREATE INDEX idx_audit_logs_tenant_resource ON public.audit_logs (tenant_id, resource_type, resource_id);

-- 2.9 events
-- Append-only domain event log (05_DATABASE_DATA_MODEL_FA.md §2.6, §3, §4).
-- Composite unique key (tenant_id, id) supports composite FKs from Phase 0B outbox tables.
-- Enforces aggregate sequence ordering, tenant idempotency, and secret/token redaction.
CREATE TABLE public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (btrim(event_type) <> '' AND char_length(event_type) <= 150),
  aggregate_type TEXT NOT NULL CHECK (btrim(aggregate_type) <> '' AND char_length(aggregate_type) <= 120),
  aggregate_id UUID NOT NULL,
  sequence_no BIGINT NOT NULL CHECK (sequence_no >= 1),
  actor_type TEXT NOT NULL
    CHECK (actor_type IN ('user', 'customer', 'system', 'service', 'ai_agent')),
  actor_id UUID NULL,
  correlation_id UUID NOT NULL,
  causation_id UUID NULL,
  idempotency_key TEXT NOT NULL CHECK (btrim(idempotency_key) <> '' AND char_length(idempotency_key) <= 255),
  payload_version INT NOT NULL DEFAULT 1 CHECK (payload_version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (
      jsonb_typeof(payload_json) = 'object'
      AND NOT public.jsonb_contains_sensitive_keys(payload_json)
    ),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_events_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_events_aggregate_sequence UNIQUE (tenant_id, aggregate_type, aggregate_id, sequence_no),
  CONSTRAINT uq_events_tenant_idempotency UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX idx_events_tenant_recorded ON public.events (tenant_id, recorded_at DESC);
CREATE INDEX idx_events_tenant_correlation ON public.events (tenant_id, correlation_id);
CREATE INDEX idx_events_tenant_type_occurred ON public.events (tenant_id, event_type, occurred_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Trusted Identity Boundary & Tenant RBAC Helper Functions
-- -----------------------------------------------------------------------------

-- 3.1 Expected Firebase project identifier (Remediated Finding F)
-- Reads ONLY database-level configuration persisted in `pg_catalog.pg_db_role_setting`
-- (set by a database owner/superuser via `ALTER DATABASE <db> SET app.expected_firebase_project_id = '...'`
-- for independent staging/production environments), falling back to `'gen-lang-client-0822250250'`.
-- Deliberately ignores session/transaction-level `current_setting('app.expected_firebase_project_id')`
-- so a client-controlled session setting can NEVER override or weaken the trusted Firebase project boundary.
CREATE OR REPLACE FUNCTION public.expected_firebase_project_id()
RETURNS TEXT
LANGUAGE sql
STABLE
PARALLEL SAFE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(
    (
      SELECT NULLIF(
        btrim(regexp_replace(cfg, '^app\.expected_firebase_project_id=', '')),
        ''
      )
      FROM pg_catalog.pg_db_role_setting s
      INNER JOIN pg_catalog.pg_database d
        ON d.oid = s.setdatabase
      CROSS JOIN LATERAL unnest(s.setconfig) AS cfg
      WHERE d.datname = current_database()
        AND s.setrole = 0
        AND cfg LIKE 'app.expected_firebase_project_id=%'
      LIMIT 1
    ),
    'gen-lang-client-0822250250'
  );
$$;

-- 3.2 Safe JWT claims extractor
-- Works seamlessly with Supabase `auth.jwt()` and PostgREST `request.jwt.claims`.
CREATE OR REPLACE FUNCTION public.current_jwt_claims()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := COALESCE(
    NULLIF(btrim(current_setting('request.jwt.claims', true)), ''),
    NULLIF(btrim(current_setting('request.jwt.claim', true)), '')
  );

  IF v_raw IS NOT NULL THEN
    RETURN v_raw::jsonb;
  END IF;

  IF to_regprocedure('auth.jwt()') IS NOT NULL THEN
    EXECUTE 'SELECT auth.jwt()' INTO v_raw;
    IF v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
      RETURN v_raw::jsonb;
    END IF;
  END IF;

  RETURN '{}'::jsonb;
EXCEPTION
  WHEN OTHERS THEN
    RETURN '{}'::jsonb;
END;
$$;

-- 3.3 Trusted Firebase Third-Party Auth boundary validator (Remediated Finding B)
-- Enforces Mandatory Requirements 1, 2, 4 & Remediation Finding B:
--   - `role` must be a JSON string equal to `'authenticated'`
--   - `aud` must be a JSON string equal to `public.expected_firebase_project_id()`
--   - `iss` must be a JSON string equal to `'https://securetoken.google.com/' || expected_firebase_project_id()`
--   - `sub` must exist, be a JSON string (`jsonb_typeof = 'string'`), non-empty after trim, length <= 128
--     (preserved as opaque TEXT; never cast to UUID)
--   - `exp` is MANDATORY (`v_claims ? 'exp'`), must be a JSON number (`jsonb_typeof = 'number'`),
--     finite/positive, and strictly in the future (`to_timestamp(exp) > now()`).
CREATE OR REPLACE FUNCTION public.is_expected_firebase_project()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_claims JSONB;
  v_project_id TEXT;
  v_sub TEXT;
  v_exp_text TEXT;
  v_exp_epoch DOUBLE PRECISION;
BEGIN
  v_claims := public.current_jwt_claims();
  IF v_claims IS NULL OR jsonb_typeof(v_claims) <> 'object' THEN
    RETURN false;
  END IF;

  v_project_id := public.expected_firebase_project_id();

  -- 1. Validate `role` is a JSON string equal to 'authenticated'
  IF jsonb_typeof(v_claims -> 'role') IS DISTINCT FROM 'string'
     OR (v_claims ->> 'role') IS DISTINCT FROM 'authenticated'
  THEN
    RETURN false;
  END IF;

  -- 2. Validate `aud` is a JSON string equal to expected Firebase project ID
  IF jsonb_typeof(v_claims -> 'aud') IS DISTINCT FROM 'string'
     OR (v_claims ->> 'aud') IS DISTINCT FROM v_project_id
  THEN
    RETURN false;
  END IF;

  -- 3. Validate `iss` is a JSON string equal to https://securetoken.google.com/<project_id>
  IF jsonb_typeof(v_claims -> 'iss') IS DISTINCT FROM 'string'
     OR (v_claims ->> 'iss') IS DISTINCT FROM ('https://securetoken.google.com/' || v_project_id)
  THEN
    RETURN false;
  END IF;

  -- 4. Validate `sub` is a JSON string (reject numbers, booleans, arrays, objects, null)
  --    and is non-empty opaque TEXT within 1..128 characters (never cast to UUID)
  IF NOT (v_claims ? 'sub')
     OR jsonb_typeof(v_claims -> 'sub') IS DISTINCT FROM 'string'
  THEN
    RETURN false;
  END IF;

  v_sub := v_claims ->> 'sub';
  IF v_sub IS NULL OR btrim(v_sub) = '' OR char_length(v_sub) > 128 THEN
    RETURN false;
  END IF;

  -- 5. Mandatory `exp` validation: must exist, be a numeric JSON claim, and be > now()
  IF NOT (v_claims ? 'exp')
     OR jsonb_typeof(v_claims -> 'exp') IS DISTINCT FROM 'number'
  THEN
    RETURN false;
  END IF;

  v_exp_text := v_claims ->> 'exp';
  IF v_exp_text IS NULL OR v_exp_text !~ '^[0-9]+(\.[0-9]+)?$' THEN
    RETURN false;
  END IF;

  v_exp_epoch := v_exp_text::DOUBLE PRECISION;
  IF v_exp_epoch <= 0 OR to_timestamp(v_exp_epoch) <= now() THEN
    RETURN false;
  END IF;

  RETURN true;
EXCEPTION
  WHEN OTHERS THEN
    RETURN false;
END;
$$;

-- 3.4 Extract validated opaque Firebase UID (`TEXT`) from JWT `sub`
-- Never casts `sub` to UUID and returns NULL unless the Firebase boundary check passes.
CREATE OR REPLACE FUNCTION public.current_firebase_uid()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN public.is_expected_firebase_project()
      THEN btrim(public.current_jwt_claims() ->> 'sub')
    ELSE NULL
  END;
$$;

-- 3.5 Resolve internal `app_users.id` (UUID) from opaque `firebase_uid` (TEXT)
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id
  FROM public.app_users u
  WHERE public.is_expected_firebase_project()
    AND u.firebase_uid = public.current_firebase_uid()
    AND u.status = 'active'
  LIMIT 1;
$$;

-- 3.6 Check whether the current user is an active member of an active tenant
CREATE OR REPLACE FUNCTION public.is_active_tenant_member(p_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    INNER JOIN public.tenants t
      ON t.id = m.tenant_id
    WHERE p_tenant_id IS NOT NULL
      AND public.is_expected_firebase_project()
      AND m.tenant_id = p_tenant_id
      AND m.app_user_id = public.current_app_user_id()
      AND m.status = 'active'
      AND t.status = 'active'
  );
$$;

-- 3.7 Check whether the current user holds any of the specified role names in a tenant
CREATE OR REPLACE FUNCTION public.has_tenant_role(p_tenant_id UUID, p_role_names TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    INNER JOIN public.tenants t
      ON t.id = m.tenant_id
    INNER JOIN public.roles r
      ON r.tenant_id = m.tenant_id
     AND r.id = m.role_id
    WHERE p_tenant_id IS NOT NULL
      AND p_role_names IS NOT NULL
      AND public.is_expected_firebase_project()
      AND m.tenant_id = p_tenant_id
      AND m.app_user_id = public.current_app_user_id()
      AND m.status = 'active'
      AND t.status = 'active'
      AND r.name = ANY(p_role_names)
  );
$$;

-- 3.8 Check whether the current user holds a specific permission key in a tenant
CREATE OR REPLACE FUNCTION public.has_tenant_permission(p_tenant_id UUID, p_permission_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    INNER JOIN public.tenants t
      ON t.id = m.tenant_id
    INNER JOIN public.roles r
      ON r.tenant_id = m.tenant_id
     AND r.id = m.role_id
    INNER JOIN public.role_permissions rp
      ON rp.role_id = r.id
    INNER JOIN public.permissions p
      ON p.id = rp.permission_id
    WHERE p_tenant_id IS NOT NULL
      AND p_permission_key IS NOT NULL
      AND public.is_expected_firebase_project()
      AND m.tenant_id = p_tenant_id
      AND m.app_user_id = public.current_app_user_id()
      AND m.status = 'active'
      AND t.status = 'active'
      AND p.key = p_permission_key
  );
$$;

-- 3.9 Distinguish untrusted client JWT contexts (`authenticated`, `anon`) from
-- privileged server-side `service_role` / database administrator contexts
-- (Remediated Finding C).
--   - If the active PostgreSQL role is `authenticated` or `anon`, ALWAYS returns `true`
--     (even if `request.jwt.claims` is empty or tampered with).
--   - If `request.jwt.claims` / `request.jwt.claim` is populated, returns `true` UNLESS
--     the JWT `role` claim is a JSON string equal to `'service_role'` (which PostgREST
--     sets only for server-side `SUPABASE_SERVICE_ROLE_KEY` requests running under
--     `service_role`).
--   - Returns `false` for privileged server-side `service_role` and direct migration/admin
--     connections so legitimate server-side provisioning of `tenants`, system `roles`,
--     `app_users`, and initial `memberships` succeeds without weakening client triggers.
CREATE OR REPLACE FUNCTION public.is_jwt_authenticated_context()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT
    current_user IN ('authenticated', 'anon')
    OR (
      (
        NULLIF(btrim(current_setting('request.jwt.claims', true)), '') IS NOT NULL
        OR NULLIF(btrim(current_setting('request.jwt.claim', true)), '') IS NOT NULL
      )
      AND (
        jsonb_typeof(public.current_jwt_claims() -> 'role') IS DISTINCT FROM 'string'
        OR (public.current_jwt_claims() ->> 'role') IS DISTINCT FROM 'service_role'
      )
    );
$$;

-- -----------------------------------------------------------------------------
-- 4. Anti-Privilege-Escalation & Append-Only Integrity Triggers
-- -----------------------------------------------------------------------------

-- 4.1 Prevent self-escalation or immutable identity tampering on `app_users`
-- (Remediated Finding D):
--   - Blocks direct client (`authenticated`/`anon`) `INSERT` or `DELETE` on `app_users`.
--   - Blocks client modification of immutable fields (`id`, `firebase_uid`, `email`,
--     `status`, `created_at`).
--   - Returns `OLD` on permitted server-side `DELETE` so server-side user deletion is
--     not silently suppressed by returning `NEW` (`NULL`).
CREATE OR REPLACE FUNCTION public.enforce_app_users_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF public.is_jwt_authenticated_context() THEN
    IF TG_OP = 'INSERT' OR TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'ERR_UNAUTHORIZED_APP_USER_MUTATION: direct client INSERT/DELETE on app_users is prohibited'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id
         OR NEW.firebase_uid IS DISTINCT FROM OLD.firebase_uid
         OR NEW.email IS DISTINCT FROM OLD.email
         OR NEW.status IS DISTINCT FROM OLD.status
         OR NEW.created_at IS DISTINCT FROM OLD.created_at
      THEN
        RAISE EXCEPTION 'ERR_IMMUTABLE_IDENTITY_FIELD: id, firebase_uid, email, status, and created_at cannot be modified by client sessions'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_app_users_security
  BEFORE INSERT OR UPDATE OR DELETE ON public.app_users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_app_users_security();

-- 4.2 Prevent system role tampering on `roles`
CREATE OR REPLACE FUNCTION public.enforce_roles_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_system THEN
      RAISE EXCEPTION 'ERR_SYSTEM_ROLE_IMMUTABLE: system roles cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'ERR_ROLE_TENANT_IMMUTABLE: role tenant_id cannot be changed'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.is_system AND (
      NEW.name IS DISTINCT FROM OLD.name
      OR NEW.is_system IS DISTINCT FROM OLD.is_system
    ) THEN
      RAISE EXCEPTION 'ERR_SYSTEM_ROLE_IMMUTABLE: system role name and is_system flag cannot be modified'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' AND public.is_jwt_authenticated_context() THEN
    IF NEW.is_system THEN
      RAISE EXCEPTION 'ERR_SYSTEM_ROLE_CREATION_FORBIDDEN: client sessions cannot create is_system roles'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_roles_security
  BEFORE INSERT OR UPDATE OR DELETE ON public.roles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_roles_security();

-- 4.3 Prevent privilege escalation on `role_permissions`
-- Ensures client sessions cannot alter system role permissions and cannot grant
-- a permission to a custom role unless the actor already holds that permission.
CREATE OR REPLACE FUNCTION public.enforce_role_permissions_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role_id UUID;
  v_tenant_id UUID;
  v_is_system BOOLEAN;
  v_perm_key TEXT;
BEGIN
  v_role_id := COALESCE(NEW.role_id, OLD.role_id);

  SELECT r.tenant_id, r.is_system
    INTO v_tenant_id, v_is_system
  FROM public.roles r
  WHERE r.id = v_role_id;

  IF public.is_jwt_authenticated_context() THEN
    IF v_is_system THEN
      RAISE EXCEPTION 'ERR_SYSTEM_ROLE_PERMISSIONS_IMMUTABLE: permissions of system roles cannot be modified by client sessions'
        USING ERRCODE = '42501';
    END IF;

    IF NOT public.has_tenant_permission(v_tenant_id, 'roles.manage') THEN
      RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: caller lacks roles.manage permission in target tenant'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT p.key INTO v_perm_key
      FROM public.permissions p
      WHERE p.id = NEW.permission_id;

      IF v_perm_key IS NULL OR NOT public.has_tenant_permission(v_tenant_id, v_perm_key) THEN
        RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: caller cannot grant a permission (%) they do not possess', COALESCE(v_perm_key, 'unknown')
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_role_permissions_security
  BEFORE INSERT OR UPDATE OR DELETE ON public.role_permissions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_role_permissions_security();

-- 4.4 Prevent unauthorized membership creation & self-role escalation on `memberships`
-- Enforces Mandatory Requirement 5:
--   - Users cannot create or modify their own membership (`app_user_id = current_app_user_id()`).
--   - Caller must hold `memberships.manage` in the target tenant.
--   - Only an active `tenant_owner` can grant, modify, or revoke the `tenant_owner` role.
CREATE OR REPLACE FUNCTION public.enforce_memberships_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_user_id UUID;
  v_target_tenant_id UUID;
  v_new_role_name TEXT;
  v_old_role_name TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.app_user_id IS DISTINCT FROM OLD.app_user_id
    THEN
      RAISE EXCEPTION 'ERR_MEMBERSHIP_IDENTITY_IMMUTABLE: tenant_id and app_user_id cannot be changed on an existing membership'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF public.is_jwt_authenticated_context() THEN
    v_actor_user_id := public.current_app_user_id();
    v_target_tenant_id := COALESCE(NEW.tenant_id, OLD.tenant_id);

    IF v_actor_user_id IS NULL THEN
      RAISE EXCEPTION 'ERR_UNAUTHENTICATED: valid Firebase identity required'
        USING ERRCODE = '42501';
    END IF;

    -- Must hold memberships.manage in the target tenant
    IF NOT public.has_tenant_permission(v_target_tenant_id, 'memberships.manage') THEN
      RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: caller lacks memberships.manage permission in tenant %', v_target_tenant_id
        USING ERRCODE = '42501';
    END IF;

    -- Prevent self-grant or self-modification of membership/role/status
    IF (TG_OP IN ('INSERT', 'UPDATE') AND NEW.app_user_id = v_actor_user_id)
       OR (TG_OP IN ('UPDATE', 'DELETE') AND OLD.app_user_id = v_actor_user_id)
    THEN
      RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: users cannot create, elevate, or modify their own tenant membership'
        USING ERRCODE = '42501';
    END IF;

    -- Prevent non-owners from granting or revoking `tenant_owner`
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT r.name INTO v_new_role_name
      FROM public.roles r
      WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.role_id;

      IF v_new_role_name = 'tenant_owner'
         AND NOT public.has_tenant_role(v_target_tenant_id, ARRAY['tenant_owner'])
      THEN
        RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: only an active tenant_owner can assign the tenant_owner role'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      SELECT r.name INTO v_old_role_name
      FROM public.roles r
      WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.role_id;

      IF v_old_role_name = 'tenant_owner'
         AND NOT public.has_tenant_role(v_target_tenant_id, ARRAY['tenant_owner'])
      THEN
        RAISE EXCEPTION 'ERR_PRIVILEGE_ESCALATION: only an active tenant_owner can modify or revoke an existing tenant_owner membership'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_memberships_security
  BEFORE INSERT OR UPDATE OR DELETE ON public.memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_memberships_security();

-- 4.5 Append-only immutability triggers for `audit_logs` and `events`
-- (Remediated Finding D):
--   - `events` is strictly append-only (no `UPDATE` or `DELETE` ever allowed).
--   - `audit_logs` is strictly append-only against all direct `UPDATE` and `DELETE`
--     operations. The sole permitted internal `UPDATE` on `audit_logs` is the
--     PostgreSQL referential integrity `ON DELETE SET NULL` cascade on `actor_id`
--     when a privileged server-side operation hard-deletes a purged `app_users` row
--     (verified by checking that `NOT is_jwt_authenticated_context()`, `OLD.actor_id`
--     no longer exists in `public.app_users`, `NEW.actor_id IS NULL`, and every other
--     column on `audit_logs` is completely unchanged).
CREATE OR REPLACE FUNCTION public.prevent_audit_logs_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NOT public.is_jwt_authenticated_context()
     AND OLD.actor_id IS NOT NULL
     AND NEW.actor_id IS NULL
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id
     AND NEW.actor_type IS NOT DISTINCT FROM OLD.actor_type
     AND NEW.action IS NOT DISTINCT FROM OLD.action
     AND NEW.resource_type IS NOT DISTINCT FROM OLD.resource_type
     AND NEW.resource_id IS NOT DISTINCT FROM OLD.resource_id
     AND NEW.request_id IS NOT DISTINCT FROM OLD.request_id
     AND NEW.metadata_redacted IS NOT DISTINCT FROM OLD.metadata_redacted
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
     AND NOT EXISTS (
       SELECT 1 FROM public.app_users u WHERE u.id = OLD.actor_id
     )
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'ERR_IMMUTABLE_LEDGER: table %.% is append-only; % operations are prohibited',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'ERR_IMMUTABLE_LEDGER: table %.% is append-only; % operations are prohibited',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_logs_mutation();

CREATE TRIGGER trg_events_immutable
  BEFORE UPDATE OR DELETE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ledger_mutation();

-- -----------------------------------------------------------------------------
-- 5. Canonical Permissions Catalog & Automatic Tenant Role Bootstrap
-- -----------------------------------------------------------------------------

INSERT INTO public.permissions (key, description)
VALUES
  ('tenant.read', 'View tenant profile and basic configuration'),
  ('tenant.settings.manage', 'Update tenant settings, locale, timezone, and support policies'),
  ('memberships.read', 'View tenant memberships and staff directory'),
  ('memberships.manage', 'Invite, suspend, revoke, and assign roles to tenant members'),
  ('roles.read', 'View tenant roles and assigned permissions'),
  ('roles.manage', 'Create, update, and delete custom tenant roles'),
  ('audit_logs.read', 'View redacted security and operational audit logs'),
  ('audit_logs.write', 'Record user-scoped audit log entries'),
  ('events.read', 'View tenant domain events'),
  ('events.write', 'Record tenant domain events'),
  ('conversations.read', 'View customer conversations and transcripts'),
  ('conversations.write', 'Respond to and manage customer conversations'),
  ('tickets.read', 'View support and sales tickets'),
  ('tickets.write', 'Create, assign, and update tickets'),
  ('knowledge.read', 'Search and view tenant knowledge base documents'),
  ('knowledge.manage', 'Ingest, verify, and manage knowledge base documents'),
  ('campaigns.approve', 'Approve commercial circulars and price disclosure status')
ON CONFLICT (key) DO NOTHING;

-- Automatically bootstrap default `tenant_settings` and the 6 canonical system
-- roles (`tenant_owner`, `tenant_admin`, `sales_manager`, `support_agent`,
-- `ai_supervisor`, `viewer`) whenever a new tenant is created.
CREATE OR REPLACE FUNCTION public.bootstrap_new_tenant_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_owner_role_id UUID;
  v_admin_role_id UUID;
  v_sales_role_id UUID;
  v_support_role_id UUID;
  v_ai_supervisor_role_id UUID;
  v_viewer_role_id UUID;
BEGIN
  -- 1. Provision default Persian/Tehran tenant_settings
  INSERT INTO public.tenant_settings (tenant_id, locale, timezone)
  VALUES (NEW.id, 'fa-IR', 'Asia/Tehran')
  ON CONFLICT (tenant_id) DO NOTHING;

  -- 2. Provision the 6 canonical system roles
  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'tenant_owner', 'مالک مستأجر با دسترسی کامل حاکمیتی و تجاری', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_owner_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'tenant_admin', 'مدیر سیستم مستأجر با دسترسی مدیریت کاربران و تنظیمات', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_admin_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'sales_manager', 'مدیر فروش با مجوز بررسی و تایید بخشنامه‌ها و تیکت‌های فروش', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_sales_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'support_agent', 'کارشناس پشتیبانی و پاسخگویی به مکالمات و تیکت‌ها', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_support_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'ai_supervisor', 'ناظر هوش مصنوعی و پایگاه دانش', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_ai_supervisor_role_id;

  INSERT INTO public.roles (tenant_id, name, description, is_system)
  VALUES (NEW.id, 'viewer', 'مشاهده‌گر فقط-خواندنی', true)
  ON CONFLICT (tenant_id, name) DO UPDATE SET is_system = true
  RETURNING id INTO v_viewer_role_id;

  -- 3. Bind canonical permissions to system roles
  -- tenant_owner: all permissions
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_owner_role_id, p.id FROM public.permissions p
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- tenant_admin: all except owner-exclusive campaign approval unless explicitly granted
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_admin_role_id, p.id
  FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'tenant.settings.manage',
    'memberships.read', 'memberships.manage',
    'roles.read', 'roles.manage',
    'audit_logs.read', 'audit_logs.write',
    'events.read', 'events.write',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'knowledge.manage'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- sales_manager
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_sales_role_id, p.id
  FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'campaigns.approve',
    'audit_logs.write', 'events.read', 'events.write'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- support_agent
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_support_role_id, p.id
  FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'audit_logs.write', 'events.write'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- ai_supervisor
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_ai_supervisor_role_id, p.id
  FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'tickets.read',
    'knowledge.read', 'knowledge.manage',
    'audit_logs.read', 'audit_logs.write', 'events.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  -- viewer
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_viewer_role_id, p.id
  FROM public.permissions p
  WHERE p.key IN (
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'tickets.read', 'knowledge.read'
  )
  ON CONFLICT (role_id, permission_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_tenants_bootstrap_defaults
  AFTER INSERT ON public.tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.bootstrap_new_tenant_defaults();

-- -----------------------------------------------------------------------------
-- 6. Row-Level Security (RLS) Enablement & Force Enforcement
-- -----------------------------------------------------------------------------

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;

ALTER TABLE public.tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users FORCE ROW LEVEL SECURITY;

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 7. Restrictive Identity Boundary Policies (`AS RESTRICTIVE`)
-- Every authenticated/anon query MUST pass `public.is_expected_firebase_project()`
-- before any permissive policy is evaluated.
-- -----------------------------------------------------------------------------

CREATE POLICY rls_tenants_restrict_firebase_project
  ON public.tenants
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_tenant_settings_restrict_firebase_project
  ON public.tenant_settings
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_app_users_restrict_firebase_project
  ON public.app_users
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_roles_restrict_firebase_project
  ON public.roles
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_permissions_restrict_firebase_project
  ON public.permissions
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_role_permissions_restrict_firebase_project
  ON public.role_permissions
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_memberships_restrict_firebase_project
  ON public.memberships
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_audit_logs_restrict_firebase_project
  ON public.audit_logs
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

CREATE POLICY rls_events_restrict_firebase_project
  ON public.events
  AS RESTRICTIVE
  FOR ALL
  TO PUBLIC
  USING (public.is_expected_firebase_project())
  WITH CHECK (public.is_expected_firebase_project());

-- -----------------------------------------------------------------------------
-- 8. Permissive Tenant-Scoped & Least-Privilege RBAC Policies (`AS PERMISSIVE`)
-- (Remediated Finding E: reconciled policy expressions with explicit permission keys)
-- -----------------------------------------------------------------------------

-- 8.1 `tenants` Policies
-- SELECT: Active members of the tenant who hold `tenant.read`
CREATE POLICY rls_tenants_select_member
  ON public.tenants
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (public.has_tenant_permission(id, 'tenant.read'));

-- UPDATE: Only active `tenant_owner` of the tenant
-- Direct client INSERT/DELETE on `tenants` is denied (handled by server-side provisioning).
CREATE POLICY rls_tenants_update_admin
  ON public.tenants
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (public.has_tenant_role(id, ARRAY['tenant_owner']))
  WITH CHECK (public.has_tenant_role(id, ARRAY['tenant_owner']));

-- 8.2 `tenant_settings` Policies
-- SELECT: Active members of the tenant who hold `tenant.read`
CREATE POLICY rls_tenant_settings_select_member
  ON public.tenant_settings
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (public.has_tenant_permission(tenant_id, 'tenant.read'));

-- UPDATE: Active members of the tenant who hold `tenant.settings.manage`
CREATE POLICY rls_tenant_settings_update_manage
  ON public.tenant_settings
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (public.has_tenant_permission(tenant_id, 'tenant.settings.manage'))
  WITH CHECK (public.has_tenant_permission(tenant_id, 'tenant.settings.manage'));

-- 8.3 `app_users` Policies
-- SELECT: A user can read their own row (`firebase_uid = current_firebase_uid()`)
-- OR read co-members within shared active tenants where the caller holds `memberships.read`.
CREATE POLICY rls_app_users_select_self_or_comember
  ON public.app_users
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (
    firebase_uid = public.current_firebase_uid()
    OR EXISTS (
      SELECT 1
      FROM public.memberships m_target
      WHERE m_target.app_user_id = public.app_users.id
        AND public.has_tenant_permission(m_target.tenant_id, 'memberships.read')
    )
  );

-- UPDATE: Users may update only their own profile row (immutable identity columns
-- are additionally locked by `trg_app_users_security`).
CREATE POLICY rls_app_users_update_self
  ON public.app_users
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (
    id = public.current_app_user_id()
    AND firebase_uid = public.current_firebase_uid()
  )
  WITH CHECK (
    id = public.current_app_user_id()
    AND firebase_uid = public.current_firebase_uid()
  );

-- 8.4 `roles` Policies
-- SELECT: Active members of the tenant who hold `roles.read`
CREATE POLICY rls_roles_select_member
  ON public.roles
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (public.has_tenant_permission(tenant_id, 'roles.read'));

CREATE POLICY rls_roles_insert_custom
  ON public.roles
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
    is_system = false
    AND public.has_tenant_permission(tenant_id, 'roles.manage')
  );

CREATE POLICY rls_roles_update_custom
  ON public.roles
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (
    is_system = false
    AND public.has_tenant_permission(tenant_id, 'roles.manage')
  )
  WITH CHECK (
    is_system = false
    AND public.has_tenant_permission(tenant_id, 'roles.manage')
  );

CREATE POLICY rls_roles_delete_custom
  ON public.roles
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (
    is_system = false
    AND public.has_tenant_permission(tenant_id, 'roles.manage')
  );

-- 8.5 `permissions` Policies
-- Read-only catalog for authenticated users; no client INSERT/UPDATE/DELETE.
CREATE POLICY rls_permissions_select_authenticated
  ON public.permissions
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (public.current_app_user_id() IS NOT NULL);

-- 8.6 `role_permissions` Policies
-- SELECT: Active members of the role's tenant who hold `roles.read`
CREATE POLICY rls_role_permissions_select_member
  ON public.role_permissions
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (
    EXISTS (
      SELECT 1
      FROM public.roles r
      WHERE r.id = public.role_permissions.role_id
        AND public.has_tenant_permission(r.tenant_id, 'roles.read')
    )
  );

CREATE POLICY rls_role_permissions_insert_manage
  ON public.role_permissions
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.roles r
      INNER JOIN public.permissions p
        ON p.id = public.role_permissions.permission_id
      WHERE r.id = public.role_permissions.role_id
        AND r.is_system = false
        AND public.has_tenant_permission(r.tenant_id, 'roles.manage')
        AND public.has_tenant_permission(r.tenant_id, p.key)
    )
  );

CREATE POLICY rls_role_permissions_delete_manage
  ON public.role_permissions
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (
    EXISTS (
      SELECT 1
      FROM public.roles r
      WHERE r.id = public.role_permissions.role_id
        AND r.is_system = false
        AND public.has_tenant_permission(r.tenant_id, 'roles.manage')
    )
  );

-- 8.7 `memberships` Policies
-- SELECT: User can view their own membership row OR view memberships in a tenant
-- where they hold `memberships.read`.
CREATE POLICY rls_memberships_select_self_or_tenant
  ON public.memberships
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (
    app_user_id = public.current_app_user_id()
    OR public.has_tenant_permission(tenant_id, 'memberships.read')
  );

-- INSERT: Requires `memberships.manage` in `tenant_id`, cannot target self,
-- and cannot assign `tenant_owner` unless caller is already `tenant_owner`.
CREATE POLICY rls_memberships_insert_manage
  ON public.memberships
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
    public.has_tenant_permission(tenant_id, 'memberships.manage')
    AND app_user_id <> public.current_app_user_id()
    AND (
      NOT EXISTS (
        SELECT 1
        FROM public.roles r
        WHERE r.tenant_id = public.memberships.tenant_id
          AND r.id = public.memberships.role_id
          AND r.name = 'tenant_owner'
      )
      OR public.has_tenant_role(tenant_id, ARRAY['tenant_owner'])
    )
  );

-- UPDATE: Requires `memberships.manage`, cannot modify own row, and cannot
-- elevate to or modify `tenant_owner` unless caller is `tenant_owner`.
CREATE POLICY rls_memberships_update_manage
  ON public.memberships
  AS PERMISSIVE
  FOR UPDATE
  TO PUBLIC
  USING (
    public.has_tenant_permission(tenant_id, 'memberships.manage')
    AND app_user_id <> public.current_app_user_id()
  )
  WITH CHECK (
    public.has_tenant_permission(tenant_id, 'memberships.manage')
    AND app_user_id <> public.current_app_user_id()
    AND (
      NOT EXISTS (
        SELECT 1
        FROM public.roles r
        WHERE r.tenant_id = public.memberships.tenant_id
          AND r.id = public.memberships.role_id
          AND r.name = 'tenant_owner'
      )
      OR public.has_tenant_role(tenant_id, ARRAY['tenant_owner'])
    )
  );

-- DELETE: Requires `memberships.manage` and cannot delete own membership.
CREATE POLICY rls_memberships_delete_manage
  ON public.memberships
  AS PERMISSIVE
  FOR DELETE
  TO PUBLIC
  USING (
    public.has_tenant_permission(tenant_id, 'memberships.manage')
    AND app_user_id <> public.current_app_user_id()
  );

-- 8.8 `audit_logs` Policies (Append-Only)
-- SELECT: Only members with `audit_logs.read` in that tenant
CREATE POLICY rls_audit_logs_select_authorized
  ON public.audit_logs
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (public.has_tenant_permission(tenant_id, 'audit_logs.read'));

-- INSERT: Active member with `audit_logs.write` recording an entry under their own `actor_id`
CREATE POLICY rls_audit_logs_insert_authorized
  ON public.audit_logs
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
    public.has_tenant_permission(tenant_id, 'audit_logs.write')
    AND actor_type = 'user'
    AND actor_id = public.current_app_user_id()
  );

-- 8.9 `events` Policies (Append-Only)
-- SELECT: Only members with `events.read` in that tenant
CREATE POLICY rls_events_select_authorized
  ON public.events
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (public.has_tenant_permission(tenant_id, 'events.read'));

-- INSERT: Active member with `events.write` recording an event under their own `actor_id`
CREATE POLICY rls_events_insert_authorized
  ON public.events
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
    public.has_tenant_permission(tenant_id, 'events.write')
    AND actor_type = 'user'
    AND actor_id = public.current_app_user_id()
  );

-- -----------------------------------------------------------------------------
-- 9. Function Execution Privilege Hardening
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.jsonb_contains_sensitive_keys(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.expected_firebase_project_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_jwt_claims() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_expected_firebase_project() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_firebase_uid() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_app_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_tenant_member(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_tenant_role(UUID, TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_tenant_permission(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_jwt_authenticated_context() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.jsonb_contains_sensitive_keys(JSONB) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.expected_firebase_project_id() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.current_jwt_claims() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.is_expected_firebase_project() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.current_firebase_uid() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.is_active_tenant_member(UUID) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.has_tenant_role(UUID, TEXT[]) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.has_tenant_permission(UUID, TEXT) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.is_jwt_authenticated_context() TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.jsonb_contains_sensitive_keys(JSONB) TO service_role;
    GRANT EXECUTE ON FUNCTION public.expected_firebase_project_id() TO service_role;
    GRANT EXECUTE ON FUNCTION public.current_jwt_claims() TO service_role;
    GRANT EXECUTE ON FUNCTION public.is_expected_firebase_project() TO service_role;
    GRANT EXECUTE ON FUNCTION public.current_firebase_uid() TO service_role;
    GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO service_role;
    GRANT EXECUTE ON FUNCTION public.is_active_tenant_member(UUID) TO service_role;
    GRANT EXECUTE ON FUNCTION public.has_tenant_role(UUID, TEXT[]) TO service_role;
    GRANT EXECUTE ON FUNCTION public.has_tenant_permission(UUID, TEXT) TO service_role;
    GRANT EXECUTE ON FUNCTION public.is_jwt_authenticated_context() TO service_role;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. Initial Tenant Bootstrap Seed (`arasb-diesel`)
-- Note: Seeds only the tenant shell & system roles/settings via trigger.
-- Does NOT seed any Phase 4 catalogs, documents, or commercial prices.
-- -----------------------------------------------------------------------------
INSERT INTO public.tenants (name, slug, status)
VALUES ('آراسب دیزل (Arasb Diesel)', 'arasb-diesel', 'active')
ON CONFLICT (slug) DO NOTHING;

COMMIT;
