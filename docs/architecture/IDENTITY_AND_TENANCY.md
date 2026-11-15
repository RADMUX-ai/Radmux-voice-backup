# RADMUX AI — Identity, Multi-Tenancy & Customer Ownership Model

## 1. Three Distinct Principal Types

RADMUX enforces strict separation between three caller principals:

### A. Internal Workspace Operators (`V1CallerContext`)
- **Identity Source:** Firebase Authentication ID Token (`Authorization: Bearer <idToken>`) verified via `verifyFirebaseIdToken`.
- **Database Resolution:** Mapped via `firebase_uid` to `public.app_users` and joined against active `public.memberships` + `public.roles` + `public.role_permissions`.
- **RBAC Roles (6 Canonical Roles):**
  1. `platform_operator`
  2. `tenant_owner`
  3. `tenant_admin`
  4. `sales_manager`
  5. `support_agent`
  6. `viewer`
- **Tenant Isolation:** Every query and mutation checks `assertCallerPermission(caller, permission, targetTenantId)` and PostgreSQL `FORCE ROW LEVEL SECURITY` via `private.is_tenant_member(tenant_id)` and `private.has_permission(tenant_id, permission_key)`.

### B. Customer Portal Users (`V1CustomerPortalCallerContext`)
- **Identity Source:** Firebase Authentication ID Token (or sandbox customer headers when `RADMUX_ENABLE_V1_SANDBOX=true` outside production).
- **Database Resolution:** Bound in `public.customer_portal_accounts` (`tenant_id`, `customer_id`, `firebase_uid`, `status = 'active'`).
- **PostgreSQL Helper:** `private.current_customer_id_for_tenant(p_tenant_id UUID)` resolves the caller's exact `customer_id` from `private.current_firebase_uid()`.
- **Customer Ownership Enforcement:**
  - Customer Portal callers can only read or mutate rows where `tenant_id = portalCaller.tenantId AND customer_id = portalCaller.customerId`.
  - Attempting to read, reply to, or resolve another customer's conversation or ticket throws `403 CUSTOMER_OWNERSHIP_VIOLATION`.
  - Attempting to use a customer portal token on Admin `/api/v1/*` routes throws `403 PORTAL_TOKEN_FORBIDDEN_ON_ADMIN_API`.
- **Server-Side Sanitization:**
  - `sanitizeConversationForCustomerPortal()` removes all messages with `isInternalNote === true` or `senderType === 'system_note'`.
  - `sanitizeTicketForCustomerPortal()` removes all ticket events with `eventType === 'internal_comment'`.

### C. Public Website Widget Visitors (`wsession_*`)
- **Bootstrap:** External host page loads `/widget/radmux-loader.js` with `data-radmux-key="<publicWidgetKey>"`.
- **Origin Validation:** Server extracts the trusted HTTP `Origin` / `Referer` hostname (ignoring any spoofable body fields) and validates it against `widget_installations.allowed_domains`.
- **Token Scope:** Widget session tokens (`wsession_*`) are SHA-256 hashed in `widget_sessions.session_token_hash`, expire after 24 hours, can be revoked via `POST /api/v1/public/widget/session/revoke`, and are rejected with `403` on both Admin (`/api/v1/*`) and Customer Portal (`/api/v1/portal/*`) endpoints.
