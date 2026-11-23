# First Tenant Owner Provisioning — Protected API & Controlled Fallback Runbook

**Scope:** Initial owner assignment for the pre-seeded `arasb-diesel` tenant only.  
**Execution point:** After Firebase Auth is configured, the user has signed in, the first-login bridge-claim flow has returned `409 AUTH_CLAIMS_REFRESH_REQUIRED`, the client has force-refreshed its Firebase ID token, and `POST /api/v1/identity/bootstrap` has created the matching active `app_users` row.  
**Authority:** Project owner / trusted database administrator only. Never expose this operation as a public endpoint or client action.

## 1. Preconditions

1. Verify the real Firebase UID (`sub`) from a cryptographically verified ID token issued by project `gen-lang-client-0822250250`.
2. Verify the same Firebase user’s email out-of-band and confirm the email belongs to the intended first tenant owner.
3. Confirm the app user exists in Supabase with `status = 'active'` and the same opaque `firebase_uid` and email.
4. Confirm the `arasb-diesel` tenant is active and has the canonical `tenant_owner` system role.
5. Use the Supabase SQL Editor / privileged database session. Do not run this from the browser or with a client-provided role field.

## 2. Preferred production path — protected operator API (Migration #24)

The normal first-owner path is now the server-only endpoint:

`POST /api/v1/internal/identity/provision-first-owner`

It is intentionally **not** a browser action and is never callable through Dev Quick Access. The endpoint requires all of the following:

1. Migration `20261123000000_first_owner_operator_api.sql` has been applied and the RPC `public.radmux_provision_initial_tenant_owner` is present.
2. The owner has signed in to the existing Firebase project `gen-lang-client-0822250250`.
3. The Firebase ID token is verified server-side, has the authenticated role claim and contains `email_verified=true`.
4. The matching active `app_users` row already exists for that exact Firebase UID and verified email (complete `POST /api/v1/identity/bootstrap` first).
5. The server environment has `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` set to a random value of at least 32 characters. Never place it in browser code, `VITE_*`, repository files, chat messages, or logs.

Example operator request (run from a trusted operator workstation; substitute the freshly obtained Firebase ID token and keep both secrets in a local secret manager/environment, not in shell history):

```bash
curl --fail-with-body --silent --show-error \
  -X POST "$RADMUX_API_BASE_URL/api/v1/internal/identity/provision-first-owner" \
  -H "Authorization: Bearer $FIREBASE_OWNER_ID_TOKEN" \
  -H "x-radmux-first-owner-secret: $RADMUX_FIRST_OWNER_PROVISIONING_SECRET" \
  -H "Content-Type: application/json" \
  -d '{
    "tenantSlug": "arasb-diesel",
    "operatorId": "radmux-platform-owner",
    "reason": "Initial owner activation approved by the project owner"
  }'
```

Expected first execution: HTTP `201`, `ok=true`, `created=true`, `auditRecorded=true`.
An exact retry for the same existing owner: HTTP `200`, `created=false`; it must not create another membership or duplicate audit row.
A different user attempting to become a second owner: HTTP `409 TENANT_ALREADY_HAS_ACTIVE_OWNER`.
Unverified email: HTTP `403 VERIFIED_OWNER_EMAIL_REQUIRED`.
Missing/wrong operator secret: HTTP `401 FIRST_OWNER_OPERATOR_UNAUTHORIZED`.
Missing server secret: HTTP `503 FIRST_OWNER_OPERATOR_SECRET_UNCONFIGURED`.

The database RPC locks the active tenant row, matches the verified Firebase UID/email against the already-bootstrapped app user, requires the canonical `tenant_owner` system role, rejects non-owner/inactive memberships and any second active owner, and writes the membership and audit event in one PostgreSQL transaction. The RPC is executable by `service_role` only.

After a successful response, verify `GET /api/v1/identity/me`, then sign out and sign in again to confirm that the membership is resolved from PostgreSQL. Do not send the operator secret to the browser or use the Dev Quick Access path for this operation.

## 3. Emergency fallback — one-time SQL runbook

Use the privileged SQL procedure below only if the protected API cannot be used and the project owner explicitly authorizes a database operator to perform the fallback. Do not run both paths for the same owner without first checking the existing membership and audit row.



Replace both placeholder values with the exact verified Firebase UID and email. Do not use a UUID-shaped guess for the Firebase UID; it is opaque TEXT.

```sql
BEGIN;

DO $first_owner$
DECLARE
  v_tenant_slug CONSTANT TEXT := 'arasb-diesel';
  v_firebase_uid CONSTANT TEXT := 'REPLACE_WITH_VERIFIED_FIREBASE_UID';
  v_verified_email CONSTANT TEXT := 'REPLACE_WITH_VERIFIED_OWNER_EMAIL';

  v_tenant_id UUID;
  v_user_id UUID;
  v_owner_role_id UUID;
  v_existing_membership_id UUID;
  v_existing_role_name TEXT;
  v_existing_membership_status TEXT;
  v_active_owner_count BIGINT := 0;
  v_membership_id UUID;
BEGIN
  IF v_firebase_uid LIKE 'REPLACE_WITH_%'
     OR btrim(v_firebase_uid) = ''
     OR char_length(v_firebase_uid) > 128
  THEN
    RAISE EXCEPTION 'STOP: replace the Firebase UID placeholder with the verified opaque UID (1..128 characters).';
  END IF;

  IF v_verified_email LIKE 'REPLACE_WITH_%'
     OR position('@' IN v_verified_email) < 2
  THEN
    RAISE EXCEPTION 'STOP: replace the email placeholder with the verified owner email.';
  END IF;

  SELECT t.id
    INTO STRICT v_tenant_id
  FROM public.tenants t
  WHERE t.slug = v_tenant_slug
    AND t.status = 'active'
  FOR UPDATE;

  SELECT u.id
    INTO STRICT v_user_id
  FROM public.app_users u
  WHERE u.firebase_uid = v_firebase_uid
    AND lower(u.email) = lower(v_verified_email)
    AND u.status = 'active';

  SELECT r.id
    INTO STRICT v_owner_role_id
  FROM public.roles r
  WHERE r.tenant_id = v_tenant_id
    AND r.name = 'tenant_owner'
    AND r.is_system = true;

  SELECT m.id, r.name, m.status
    INTO v_existing_membership_id, v_existing_role_name, v_existing_membership_status
  FROM public.memberships m
  INNER JOIN public.roles r
    ON r.tenant_id = m.tenant_id
   AND r.id = m.role_id
  WHERE m.tenant_id = v_tenant_id
    AND m.app_user_id = v_user_id
  FOR UPDATE OF m;

  SELECT count(*)
    INTO v_active_owner_count
  FROM public.memberships m
  INNER JOIN public.roles r
    ON r.tenant_id = m.tenant_id
   AND r.id = m.role_id
  WHERE m.tenant_id = v_tenant_id
    AND r.name = 'tenant_owner'
    AND m.status = 'active';

  IF v_existing_membership_id IS NOT NULL THEN
    IF v_active_owner_count <> 1 THEN
      RAISE EXCEPTION
        'STOP: tenant currently has % active tenant_owner memberships; investigate before continuing.',
        v_active_owner_count;
    END IF;
    IF v_existing_role_name <> 'tenant_owner' THEN
      RAISE EXCEPTION
        'STOP: this user already has role %, not tenant_owner. Do not silently elevate or overwrite an existing membership.',
        v_existing_role_name;
    END IF;

    IF v_existing_membership_status <> 'active' THEN
      RAISE EXCEPTION
        'STOP: existing tenant_owner membership is %, do not reactivate it through the initial-owner runbook.',
        v_existing_membership_status;
    END IF;

    v_membership_id := v_existing_membership_id;
  ELSE
    IF v_active_owner_count <> 0 THEN
      RAISE EXCEPTION
        'STOP: tenant already has % active tenant_owner membership(s). Do not create another initial owner.',
        v_active_owner_count;
    END IF;

    INSERT INTO public.memberships (
      tenant_id,
      app_user_id,
      role_id,
      status
    )
    VALUES (
      v_tenant_id,
      v_user_id,
      v_owner_role_id,
      'active'
    )
    RETURNING id INTO v_membership_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.audit_logs a
    WHERE a.tenant_id = v_tenant_id
      AND a.action = 'tenant.owner.initial_provision'
      AND a.resource_type = 'memberships'
      AND a.resource_id = v_membership_id::TEXT
  ) THEN
    INSERT INTO public.audit_logs (
      tenant_id,
      actor_type,
      actor_id,
      action,
      resource_type,
      resource_id,
      request_id,
      metadata_redacted
    )
    VALUES (
      v_tenant_id,
      'system',
      NULL,
      'tenant.owner.initial_provision',
      'memberships',
      v_membership_id::TEXT,
      'manual-first-owner-' || left(replace(gen_random_uuid()::TEXT, '-', ''), 16),
      jsonb_build_object(
        'provisioning_method', 'privileged_sql_runbook',
        'firebase_uid_verified', true,
        'owner_email_verified', true,
        'role', 'tenant_owner'
      )
    );
  END IF;

  RAISE NOTICE
    'First owner state verified: tenant_id=%, app_user_id=%, membership_id=%',
    v_tenant_id, v_user_id, v_membership_id;
END;
$first_owner$;

COMMIT;
```

## 3. Verification after commit

Run this read-only query and confirm exactly one active owner membership for the intended user:

```sql
SELECT
  t.slug AS tenant_slug,
  u.firebase_uid,
  u.email,
  r.name AS role_name,
  m.status AS membership_status,
  m.created_at
FROM public.memberships m
JOIN public.tenants t
  ON t.id = m.tenant_id
JOIN public.app_users u
  ON u.id = m.app_user_id
JOIN public.roles r
  ON r.tenant_id = m.tenant_id
 AND r.id = m.role_id
WHERE t.slug = 'arasb-diesel'
  AND u.firebase_uid = 'REPLACE_WITH_VERIFIED_FIREBASE_UID'
  AND r.name = 'tenant_owner'
  AND m.status = 'active';
```

Then sign in again / force-refresh the Firebase ID token, call `GET /api/v1/identity/me` with `x-tenant-slug: arasb-diesel`, and verify the returned role and permissions are loaded from Supabase. The server-side RBAC guard and database RLS remain authoritative; the Firebase claim is only `role: authenticated`.

## 4. Safety rules

- Never seed a placeholder Firebase UID, test UID, guessed email, or invented UUID into production.
- Never accept `tenant_id`, `role`, or `permissions` from the browser as authority.
- Never add tenant role names or permission lists to Firebase custom claims.
- Never grant the first owner through the public identity bootstrap endpoint.
- If the SQL detects an existing non-owner, suspended or revoked membership, stop and investigate rather than upgrading or reactivating it. If any other active owner already exists, stop; this is strictly a first-owner operation.
- The script locks the tenant row to serialize concurrent initial-owner attempts, is idempotent for the same already-active owner, and writes an audit record only when it actually creates the membership.
- Keep the audit log row; do not update or delete the append-only audit entry.
