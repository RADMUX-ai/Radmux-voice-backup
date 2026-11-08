/**
 * Server-side tenant resolution and RBAC.
 * Tenant membership and permission decisions are derived from verified database relationships,
 * never from Firebase custom claims or client-provided role/permission fields.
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

export type AuthorizationErrorCode =
  | 'USER_NOT_BOOTSTRAPPED'
  | 'USER_NOT_ACTIVE'
  | 'NO_ACTIVE_TENANT_MEMBERSHIP'
  | 'TENANT_ACCESS_DENIED'
  | 'INSUFFICIENT_PERMISSION'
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

export async function resolveAuthenticatedIdentity(input: {
  tokenClaims: VerifiedFirebaseTokenClaims;
  repository: FoundationRepositoryPort;
}): Promise<{ user: AppUserRecord; memberships: ResolvedTenantMembership[] }> {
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
      `User account status is "${user.status}". Only active users may access tenant resources.`,
    );
  }

  const memberships = (await input.repository.listActiveMembershipsForUser(user.id))
    .filter((membership) => membership.membership_status === 'active' && membership.tenant_status === 'active')
    .sort((a, b) => a.created_at.localeCompare(b.created_at)
      || a.membership_id.localeCompare(b.membership_id));

  return { user, memberships };
}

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
      (membership) => membership.tenant_id === requestedId
        && membership.tenant_slug.toLowerCase() === requestedSlug,
    );
  } else if (requestedId) {
    selectedMembership = memberships.find((membership) => membership.tenant_id === requestedId);
  } else if (requestedSlug) {
    selectedMembership = memberships.find(
      (membership) => membership.tenant_slug.toLowerCase() === requestedSlug,
    );
  } else {
    // U0-1 does not persist a default-membership flag. The canonical fallback is oldest active
    // membership, with UUID as a stable tie-breaker (same order returned by the repository).
    selectedMembership = memberships[0];
  }

  if (!selectedMembership) {
    const requested = requestedId || requestedSlug || 'default tenant';
    throw new TenantAuthorizationError(
      'TENANT_ACCESS_DENIED',
      `No active membership grants access to requested tenant "${requested}".`,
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
 * Grant rules follow the real U0-1 permission catalog:
 * - actor must hold memberships.manage;
 * - self-membership mutation is forbidden;
 * - only a current tenant_owner can grant tenant_owner;
 * - a grantor cannot assign permissions they do not personally hold.
 *
 * The deployed schema has no hierarchy_level column; permission-set containment is the
 * authoritative least-privilege check for built-in and custom roles.
 */
export async function assertMembershipGrantAllowed(input: {
  actorContext: AuthenticatedTenantContext;
  targetUserId: string;
  targetRoleId: string;
  repository: FoundationRepositoryPort;
}): Promise<void> {
  const { actorContext, targetUserId, targetRoleId, repository } = input;
  requireTenantPermission(actorContext, 'memberships.manage');

  if (targetUserId === actorContext.user.id) {
    throw new TenantAuthorizationError(
      'SELF_ESCALATION_FORBIDDEN',
      'Users cannot create, elevate, or mutate their own tenant membership.',
    );
  }

  const roleBundle = await repository.getRoleWithPermissions(
    actorContext.activeMembership.tenant_id,
    targetRoleId,
  );
  if (!roleBundle) {
    throw new TenantAuthorizationError(
      'TENANT_ACCESS_DENIED',
      'Target role does not exist in the active tenant.',
    );
  }

  if (
    roleBundle.role.name === 'tenant_owner'
    && actorContext.activeMembership.role_slug !== 'tenant_owner'
  ) {
    throw new TenantAuthorizationError(
      'OWNER_ROLE_REQUIRED',
      'Only an active tenant_owner may grant the tenant_owner role.',
    );
  }

  const actorPermissions = new Set(actorContext.activeMembership.permissions);
  const unheldPermission = roleBundle.permissions.find((permission) => !actorPermissions.has(permission));
  if (unheldPermission) {
    throw new TenantAuthorizationError(
      'PRIVILEGE_ESCALATION_FORBIDDEN',
      `Actor cannot grant role "${roleBundle.role.name}" because it includes permission "${unheldPermission}" not held by the actor.`,
    );
  }
}

export async function recordTenantAuditLog(input: {
  repository: FoundationRepositoryPort;
  tenantId: string;
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
  now?: Date;
}): Promise<void> {
  const record = buildAuditLogRecord({
    tenantId: input.tenantId,
    actorId: input.actorUserId,
    actorType: 'user',
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId ?? null,
    requestId: input.requestId ?? null,
    metadata: input.metadata,
    now: input.now,
  });
  await input.repository.appendAuditLog(record);
}

/** Exposes a type-level check so downstream role-admin APIs use only seeded role names. */
export function isSystemRoleSlug(value: string): value is SystemRoleSlug {
  return value === 'tenant_owner'
    || value === 'tenant_admin'
    || value === 'sales_manager'
    || value === 'support_agent'
    || value === 'ai_supervisor'
    || value === 'viewer';
}
