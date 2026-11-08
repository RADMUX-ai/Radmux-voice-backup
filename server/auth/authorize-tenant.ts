/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Server-Side Tenant Context Resolution, RBAC Authorization & Anti-Escalation Guard
 *
 * Enforces the mandatory identity & tenancy chain (Master Contract v4.0 Section 7 & ADR-0005):
 *   Firebase identity -> verified server session -> app_users -> tenant membership -> role and permissions -> authorized operation
 *
 * Non-Negotiable Rules:
 * 1. Never trust `tenant_id`, `role`, `permissions`, or `user_id` supplied by the client without
 *    verifying an active `memberships` record in an `active` tenant.
 * 2. Suspended or disabled `app_users` are rejected (`403 USER_NOT_ACTIVE`).
 * 3. Cross-tenant access attempts are rejected (`403 TENANT_ACCESS_DENIED`).
 * 4. Missing permission keys or insufficient role hierarchy are rejected (`403 INSUFFICIENT_PERMISSION`).
 * 5. Self-escalation and unheld permission grants are rejected (`403 SELF_ESCALATION_FORBIDDEN` /
 *    `403 OWNER_ROLE_REQUIRED` / `403 PRIVILEGE_ESCALATION_FORBIDDEN`), mirroring U0-1 SQL policies.
 */

import { buildAuditLogRecord } from '../audit/audit-logger.ts';
import type { FoundationRepositoryPort } from '../supabase/admin-client.ts';
import type {
  AppUserRecord,
  AuthenticatedTenantContext,
  CanonicalPermissionKey,
  ResolvedTenantMembership,
  SystemRoleSlug,
  VerifiedFirebaseTokenClaims,
} from '../types/foundation.ts';
import { SYSTEM_ROLE_HIERARCHY } from '../types/foundation.ts';

export type AuthorizationErrorCode =
  | 'USER_NOT_BOOTSTRAPPED'
  | 'USER_NOT_ACTIVE'
  | 'NO_ACTIVE_TENANT_MEMBERSHIP'
  | 'TENANT_ACCESS_DENIED'
  | 'INSUFFICIENT_PERMISSION'
  | 'INSUFFICIENT_ROLE_HIERARCHY'
  | 'SELF_ESCALATION_FORBIDDEN'
  | 'OWNER_ROLE_REQUIRED'
  | 'PRIVILEGE_ESCALATION_FORBIDDEN'
  | 'CLIENT_IDENTITY_SPOOFING_REJECTED';

export class TenantAuthorizationError extends Error {
  public readonly code: AuthorizationErrorCode;
  public readonly statusCode: 403;

  constructor(code: AuthorizationErrorCode, message: string) {
    super(message);
    this.name = 'TenantAuthorizationError';
    this.code = code;
    this.statusCode = 403;
  }
}

export interface ResolveTenantContextInput {
  requestId: string;
  tokenClaims: VerifiedFirebaseTokenClaims;
  repository: FoundationRepositoryPort;
  requestedTenantId?: string | null;
  requestedTenantSlug?: string | null;
}

/**
 * Resolves the caller's internal `app_users` record and active tenant memberships.
 * Does NOT require a tenant membership if `requireActiveTenant` is false (e.g., right after bootstrap).
 */
export async function resolveAuthenticatedIdentity(input: {
  tokenClaims: VerifiedFirebaseTokenClaims;
  repository: FoundationRepositoryPort;
}): Promise<{
  user: AppUserRecord;
  memberships: ResolvedTenantMembership[];
}> {
  const user = await input.repository.findAppUserByFirebaseUid(input.tokenClaims.sub);
  if (!user) {
    throw new TenantAuthorizationError(
      'USER_NOT_BOOTSTRAPPED',
      'Authenticated Firebase identity has not been bootstrapped into app_users yet.',
    );
  }

  if (user.status !== 'active') {
    throw new TenantAuthorizationError(
      'USER_NOT_ACTIVE',
      `User account status is "${user.status}". Only "active" users may access tenant resources.`,
    );
  }

  const memberships = await input.repository.listActiveMembershipsForUser(user.id);
  return { user, memberships };
}

/**
 * Resolves the caller's active tenant context, validating any requested `tenantId` or `tenantSlug`
 * strictly against the caller's verified active memberships in `public.memberships` (`ADR-0005`).
 */
export async function resolveTenantContext(
  input: ResolveTenantContextInput,
): Promise<AuthenticatedTenantContext> {
  const { user, memberships } = await resolveAuthenticatedIdentity({
    tokenClaims: input.tokenClaims,
    repository: input.repository,
  });

  if (memberships.length === 0) {
    throw new TenantAuthorizationError(
      'NO_ACTIVE_TENANT_MEMBERSHIP',
      'User does not hold any active tenant membership.',
    );
  }

  const requestedId = (input.requestedTenantId ?? '').trim();
  const requestedSlug = (input.requestedTenantSlug ?? '').trim().toLowerCase();

  let selectedMembership: ResolvedTenantMembership | undefined;

  if (requestedId && requestedSlug) {
    selectedMembership = memberships.find(
      (m) => m.tenant_id === requestedId && m.tenant_slug.toLowerCase() === requestedSlug,
    );
    if (!selectedMembership) {
      throw new TenantAuthorizationError(
        'TENANT_ACCESS_DENIED',
        `Access denied for requested tenant (${requestedId} / ${requestedSlug}). Cross-tenant access is prohibited.`,
      );
    }
  } else if (requestedId) {
    selectedMembership = memberships.find((m) => m.tenant_id === requestedId);
    if (!selectedMembership) {
      throw new TenantAuthorizationError(
        'TENANT_ACCESS_DENIED',
        `Access denied for requested tenant ID "${requestedId}". Cross-tenant access is prohibited.`,
      );
    }
  } else if (requestedSlug) {
    selectedMembership = memberships.find(
      (m) => m.tenant_slug.toLowerCase() === requestedSlug,
    );
    if (!selectedMembership) {
      throw new TenantAuthorizationError(
        'TENANT_ACCESS_DENIED',
        `Access denied for requested tenant slug "${requestedSlug}". Cross-tenant access is prohibited.`,
      );
    }
  } else {
    selectedMembership =
      memberships.find((m) => m.is_default) ?? memberships[0];
  }

  if (!selectedMembership) {
    throw new TenantAuthorizationError(
      'TENANT_ACCESS_DENIED',
      'Unable to resolve an active tenant membership for the authenticated user.',
    );
  }

  return {
    requestId: input.requestId,
    tokenClaims: input.tokenClaims,
    user,
    activeMembership: selectedMembership,
    allActiveMemberships: memberships,
  };
}

/**
 * Enforces that the resolved tenant context holds the required permission key (`U0-1` `public.has_tenant_permission`).
 */
export function requireTenantPermission(
  context: AuthenticatedTenantContext,
  requiredPermission: CanonicalPermissionKey,
): void {
  if (!context.activeMembership.permissions.includes(requiredPermission)) {
    throw new TenantAuthorizationError(
      'INSUFFICIENT_PERMISSION',
      `Role "${context.activeMembership.role_slug}" in tenant "${context.activeMembership.tenant_slug}" lacks required permission "${requiredPermission}".`,
    );
  }
}

/**
 * Enforces that the resolved tenant context meets or exceeds the minimum role hierarchy level.
 */
export function requireMinimumRoleHierarchy(
  context: AuthenticatedTenantContext,
  minimumRole: SystemRoleSlug,
): void {
  const requiredLevel = SYSTEM_ROLE_HIERARCHY[minimumRole];
  if (context.activeMembership.hierarchy_level < requiredLevel) {
    throw new TenantAuthorizationError(
      'INSUFFICIENT_ROLE_HIERARCHY',
      `Role "${context.activeMembership.role_slug}" (level ${context.activeMembership.hierarchy_level}) is below required "${minimumRole}" (level ${requiredLevel}).`,
    );
  }
}

/**
 * Enforces U0-1's anti-self-escalation & least-privilege membership grant rules in application logic:
 * 1. Grantor must hold `users.manage` in the target tenant.
 * 2. Grantor cannot create or mutate their own membership (`targetUserId !== context.user.id`).
 * 3. Only `tenant_owner` (`role_slug === 'tenant_owner'`) may grant/modify a role with
 *    `hierarchy_level >= 100` or `slug === 'tenant_owner'`.
 * 4. Grantor's own hierarchy_level must be >= target role's hierarchy_level.
 * 5. Target role must not possess any permission key that the grantor does not personally hold
 *    in that tenant (`NOT EXISTS (... EXCEPT ...)`).
 */
export async function assertMembershipGrantAllowed(input: {
  actorContext: AuthenticatedTenantContext;
  targetUserId: string;
  targetRoleId: string;
  repository: FoundationRepositoryPort;
}): Promise<void> {
  const { actorContext, targetUserId, targetRoleId, repository } = input;

  requireTenantPermission(actorContext, 'users.manage');

  if (targetUserId === actorContext.user.id) {
    throw new TenantAuthorizationError(
      'SELF_ESCALATION_FORBIDDEN',
      'Users are strictly prohibited from granting or elevating their own tenant membership.',
    );
  }

  const targetRoleBundle = await repository.getRoleWithPermissions(
    actorContext.activeMembership.tenant_id,
    targetRoleId,
  );

  if (!targetRoleBundle) {
    throw new TenantAuthorizationError(
      'TENANT_ACCESS_DENIED',
      'Target role does not exist in the active tenant.',
    );
  }

  const { role: targetRole, permissions: targetPermissions } = targetRoleBundle;

  if (
    (targetRole.slug === 'tenant_owner' || targetRole.hierarchy_level >= 100) &&
    actorContext.activeMembership.role_slug !== 'tenant_owner'
  ) {
    throw new TenantAuthorizationError(
      'OWNER_ROLE_REQUIRED',
      'Only an active tenant_owner may grant or modify a tenant_owner / level-100 membership.',
    );
  }

  if (actorContext.activeMembership.hierarchy_level < targetRole.hierarchy_level) {
    throw new TenantAuthorizationError(
      'PRIVILEGE_ESCALATION_FORBIDDEN',
      `Actor hierarchy level (${actorContext.activeMembership.hierarchy_level}) cannot grant higher role "${targetRole.slug}" (level ${targetRole.hierarchy_level}).`,
    );
  }

  const actorPermSet = new Set(actorContext.activeMembership.permissions);
  for (const perm of targetPermissions) {
    if (!actorPermSet.has(perm)) {
      throw new TenantAuthorizationError(
        'PRIVILEGE_ESCALATION_FORBIDDEN',
        `Actor cannot grant role "${targetRole.slug}" because it includes permission "${perm}" not held by the actor.`,
      );
    }
  }
}

/**
 * Helper to record a tenant-scoped audit log via the repository with automatic secret redaction.
 */
export async function recordTenantAuditLog(input: {
  repository: FoundationRepositoryPort;
  tenantId: string;
  actorUserId: string | null;
  actorFirebaseUid: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
  now?: Date;
}): Promise<void> {
  const record = buildAuditLogRecord({
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    actorFirebaseUid: input.actorFirebaseUid,
    actorType: 'user',
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    requestId: input.requestId ?? null,
    metadata: input.metadata,
    now: input.now,
  });

  await input.repository.appendAuditLog(record);
}
