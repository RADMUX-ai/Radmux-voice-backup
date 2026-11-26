/**
 * RADMUX AI — Controlled First Tenant Owner Provisioning Workflow (Server-Only)
 *
 * Implements the exact invariant contract of `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`:
 * - Server-only repository workflow: never imported by browser code and never accepts client-supplied role, tenant ID, Firebase UID, or operator authorization. A narrowly allowlisted onboarding handler may delegate here only after exact server-side tenant/email allowlist checks, verified Firebase claims, and prior identity bootstrap.
 * - Tenant-scoped (resolves active tenant + canonical `is_system` `tenant_owner` role).
 * - Requires prior RS256 Firebase bootstrap (`app_users` active row matching verified `firebase_uid`
 *   AND `lower(email)`).
 * - Serializes concurrent attempts per tenant (matching SQL `SELECT ... FROM tenants FOR UPDATE`).
 * - Refuses placeholder values (`REPLACE_WITH_*`), silent role elevation of existing non-owners,
 *   silent reactivation of suspended/revoked owners, or creating a second active owner.
 * - Idempotent for the exact same already-active `tenant_owner` and recoverable if interrupted
 *   between membership insert and immutable `tenant.owner.initial_provision` audit log append.
 *
 * LIVE DATABASE EXECUTION BOUNDARY:
 * - Against live Staging/Production PostgreSQL, operators execute the atomic `BEGIN; ... FOR UPDATE ... COMMIT;`
 *   SQL runbook in `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md` inside a privileged database session.
 * - This server module enforces and tests the identical state-machine & concurrency contract
 *   against `FirstOwnerProvisioningRepositoryPort` without faking owner state via `seedMembership`.
 */

import type {
  AppUserRecord,
  AuditLogRecord,
  MembershipRecord,
  RoleRecord,
  TenantRecord,
} from '../types/foundation.ts';

export type FirstOwnerProvisioningErrorCode =
  | 'OPERATOR_AUTHORIZATION_REQUIRED'
  | 'INVALID_PROVISIONING_INPUT'
  | 'TENANT_NOT_FOUND_OR_INACTIVE'
  | 'OWNER_APP_USER_NOT_BOOTSTRAPPED'
  | 'OWNER_ROLE_MISSING'
  | 'EXISTING_NON_OWNER_MEMBERSHIP'
  | 'EXISTING_INACTIVE_OWNER_MEMBERSHIP'
  | 'TENANT_ALREADY_HAS_ACTIVE_OWNER'
  | 'TENANT_OWNER_STATE_INCONSISTENT';

export class FirstOwnerProvisioningError extends Error {
  public readonly code: FirstOwnerProvisioningErrorCode;

  constructor(code: FirstOwnerProvisioningErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'FirstOwnerProvisioningError';
    this.code = code;
  }
}

export interface PrivilegedOperatorAuthorization {
  readonly mode: 'privileged_operator_runbook' | 'privileged_operator_api';
  readonly operatorId: string;
  readonly reason: string;
  readonly firebaseUidVerifiedOutOfBand: true;
  readonly ownerEmailVerifiedOutOfBand: true;
}

export interface ProvisionInitialTenantOwnerInput {
  readonly tenantSlug: string;
  readonly verifiedFirebaseUid: string;
  readonly verifiedOwnerEmail: string;
  readonly authorization: PrivilegedOperatorAuthorization;
  readonly requestId?: string;
  readonly now?: Date;
}

export interface TenantMembershipWithRole {
  readonly membership: MembershipRecord;
  readonly roleName: string;
}

export interface FirstOwnerProvisioningRepositoryPort {
  findActiveTenantBySlug(slug: string): Promise<TenantRecord | null>;
  findActiveAppUserByUidAndEmail(
    firebaseUid: string,
    normalizedEmail: string,
  ): Promise<AppUserRecord | null>;
  findCanonicalSystemRoleForTenant(
    tenantId: string,
    roleName: 'tenant_owner',
  ): Promise<RoleRecord | null>;
  listTenantMembershipsWithRoles(tenantId: string): Promise<TenantMembershipWithRole[]>;
  insertInitialOwnerMembership(input: {
    tenantId: string;
    appUserId: string;
    roleId: string;
    firebaseUid: string;
    normalizedEmail: string;
    operatorId: string;
    reason: string;
    nowIso: string;
  }): Promise<MembershipRecord>;
  hasInitialOwnerProvisionAuditLog(tenantId: string, membershipId: string): Promise<boolean>;
  appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord>;
  withTenantProvisioningLock<T>(tenantSlug: string, fn: () => Promise<T>): Promise<T>;
}

export interface ProvisionInitialTenantOwnerResult {
  readonly tenantId: string;
  readonly tenantSlug: string;
  readonly appUserId: string;
  readonly membershipId: string;
  readonly created: boolean;
  readonly auditRecorded: boolean;
  readonly provisioningMethod: 'privileged_operator_runbook' | 'privileged_operator_api';
}

function validateProvisioningInput(input: ProvisionInitialTenantOwnerInput): {
  tenantSlug: string;
  firebaseUid: string;
  normalizedEmail: string;
} {
  if (
    !input.authorization ||
    !['privileged_operator_runbook', 'privileged_operator_api'].includes(input.authorization.mode) ||
    !input.authorization.operatorId?.trim() ||
    input.authorization.operatorId.trim().length > 120 ||
    !input.authorization.reason?.trim() ||
    input.authorization.reason.trim().length > 500 ||
    input.authorization.firebaseUidVerifiedOutOfBand !== true ||
    input.authorization.ownerEmailVerifiedOutOfBand !== true
  ) {
    throw new FirstOwnerProvisioningError(
      'OPERATOR_AUTHORIZATION_REQUIRED',
      'Initial tenant owner provisioning requires explicit server-side privileged operator authorization.',
    );
  }

  const tenantSlug = (input.tenantSlug ?? '').trim().toLowerCase();
  const firebaseUid = (input.verifiedFirebaseUid ?? '').trim();
  const emailRaw = (input.verifiedOwnerEmail ?? '').trim();

  if (!tenantSlug || !/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(tenantSlug)) {
    throw new FirstOwnerProvisioningError(
      'INVALID_PROVISIONING_INPUT',
      'Invalid tenantSlug.',
    );
  }

  if (
    !firebaseUid ||
    firebaseUid.startsWith('REPLACE_WITH_') ||
    firebaseUid.length > 128
  ) {
    throw new FirstOwnerProvisioningError(
      'INVALID_PROVISIONING_INPUT',
      'verifiedFirebaseUid must be a real opaque Firebase UID (1..128 characters, never a placeholder).',
    );
  }

  const atIndex = emailRaw.indexOf('@');
  if (
    !emailRaw ||
    emailRaw.startsWith('REPLACE_WITH_') ||
    atIndex < 1 ||
    atIndex === emailRaw.length - 1
  ) {
    throw new FirstOwnerProvisioningError(
      'INVALID_PROVISIONING_INPUT',
      'verifiedOwnerEmail must be a valid verified email address (never a placeholder).',
    );
  }

  return {
    tenantSlug,
    firebaseUid,
    normalizedEmail: emailRaw.toLowerCase(),
  };
}

/**
 * Controlled, serialized, idempotent, auditable initial `tenant_owner` provisioning workflow.
 */
export async function provisionInitialTenantOwner(
  repository: FirstOwnerProvisioningRepositoryPort,
  input: ProvisionInitialTenantOwnerInput,
): Promise<ProvisionInitialTenantOwnerResult> {
  const { tenantSlug, firebaseUid, normalizedEmail } = validateProvisioningInput(input);

  return repository.withTenantProvisioningLock(tenantSlug, async () => {
    const nowIso = (input.now ?? new Date()).toISOString();

    const tenant = await repository.findActiveTenantBySlug(tenantSlug);
    if (!tenant || tenant.status !== 'active') {
      throw new FirstOwnerProvisioningError(
        'TENANT_NOT_FOUND_OR_INACTIVE',
        `Active tenant "${tenantSlug}" was not found.`,
      );
    }

    const appUser = await repository.findActiveAppUserByUidAndEmail(firebaseUid, normalizedEmail);
    if (!appUser || appUser.status !== 'active') {
      throw new FirstOwnerProvisioningError(
        'OWNER_APP_USER_NOT_BOOTSTRAPPED',
        'Target owner must complete Firebase Auth login and POST /api/v1/identity/bootstrap before owner provisioning.',
      );
    }

    const ownerRole = await repository.findCanonicalSystemRoleForTenant(tenant.id, 'tenant_owner');
    if (!ownerRole || !ownerRole.is_system || ownerRole.name !== 'tenant_owner') {
      throw new FirstOwnerProvisioningError(
        'OWNER_ROLE_MISSING',
        `Canonical system tenant_owner role not found for tenant "${tenantSlug}".`,
      );
    }

    const memberships = await repository.listTenantMembershipsWithRoles(tenant.id);
    const existingForUser = memberships.find((m) => m.membership.app_user_id === appUser.id);
    const activeOwners = memberships.filter(
      (m) => m.roleName === 'tenant_owner' && m.membership.status === 'active',
    );

    let membershipId: string;
    let created = false;

    if (existingForUser) {
      if (activeOwners.length !== 1) {
        throw new FirstOwnerProvisioningError(
          'TENANT_OWNER_STATE_INCONSISTENT',
          `Tenant "${tenantSlug}" currently has ${activeOwners.length} active tenant_owner memberships; investigate before continuing.`,
        );
      }
      if (existingForUser.roleName !== 'tenant_owner') {
        throw new FirstOwnerProvisioningError(
          'EXISTING_NON_OWNER_MEMBERSHIP',
          `User already holds role "${existingForUser.roleName}". Do not silently elevate an existing membership.`,
        );
      }
      if (existingForUser.membership.status !== 'active') {
        throw new FirstOwnerProvisioningError(
          'EXISTING_INACTIVE_OWNER_MEMBERSHIP',
          `Existing tenant_owner membership is "${existingForUser.membership.status}". Do not silently reactivate via initial-owner provisioning.`,
        );
      }
      membershipId = existingForUser.membership.id;
    } else {
      if (activeOwners.length !== 0) {
        throw new FirstOwnerProvisioningError(
          'TENANT_ALREADY_HAS_ACTIVE_OWNER',
          `Tenant "${tenantSlug}" already has ${activeOwners.length} active tenant_owner membership(s). Initial owner provisioning is strictly one-time.`,
        );
      }
      const inserted = await repository.insertInitialOwnerMembership({
        tenantId: tenant.id,
        appUserId: appUser.id,
        roleId: ownerRole.id,
        firebaseUid,
        normalizedEmail,
        operatorId: input.authorization.operatorId.trim(),
        reason: input.authorization.reason.trim(),
        nowIso,
      });
      membershipId = inserted.id;
      created = true;
    }

    // Recoverable & idempotent immutable audit log append
    let auditRecorded = await repository.hasInitialOwnerProvisionAuditLog(tenant.id, membershipId);
    if (!auditRecorded) {
      await repository.appendAuditLog({
        id: globalThis.crypto.randomUUID(),
        tenant_id: tenant.id,
        actor_type: 'system',
        actor_id: null,
        action: 'tenant.owner.initial_provision',
        resource_type: 'memberships',
        resource_id: membershipId,
        request_id:
          input.requestId?.trim() ||
          `manual-first-owner-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        metadata_redacted: {
          provisioning_method: input.authorization.mode,
          operator_id: input.authorization.operatorId.trim(),
          firebase_uid_verified: true,
          owner_email_verified: true,
          role: 'tenant_owner',
        },
        created_at: nowIso,
      });
      auditRecorded = true;
    }

    return {
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      appUserId: appUser.id,
      membershipId,
      created,
      auditRecorded,
      provisioningMethod: input.authorization.mode,
    };
  });
}
