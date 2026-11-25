/**
 * RADMUX server-only Supabase repository.
 *
 * All REST projections and payloads are intentionally limited to columns that exist in
 * supabase/migrations/0001_phase0_foundation_rbac_events.sql.
 * Never import this module from browser code; the service-role key remains server-only.
 */

import { containsSensitiveKeys } from '../audit/audit-logger.ts';
import { getServerEnv, type ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import {
  type AppUserRecord,
  type AuditLogRecord,
  type CanonicalPermissionKey,
  type FirebaseUid,
  type MembershipRecord,
  type ResolvedTenantMembership,
  type RoleRecord,
  type SystemRoleSlug,
  type TenantRecord,
  SYSTEM_ROLE_LABELS_FA,
  SYSTEM_ROLE_PERMISSIONS,
  isCanonicalPermissionKey,
} from '../types/foundation.ts';
import {
  FirstOwnerProvisioningError,
  type FirstOwnerProvisioningRepositoryPort,
  type TenantMembershipWithRole,
} from '../identity/first-owner-provisioning.ts';
import {
  isNonPlaceholderServerSecret,
  isValidSupabaseServerUrl,
} from './config-validator.ts';

export class SupabaseConfigError extends Error {
  public readonly code = 'SUPABASE_CONFIG_MISSING' as const;
  public readonly statusCode = 503 as const;
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseConfigError';
  }
}

export interface SupabaseAdminConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
}

export function resolveSupabaseAdminConfig(overrideEnv?: ServerEnvironmentMap): SupabaseAdminConfig {
  const env = getServerEnv(overrideEnv);
  const supabaseUrl = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  if (!isValidSupabaseServerUrl(supabaseUrl) || !isNonPlaceholderServerSecret(serviceRoleKey)) {
    throw new SupabaseConfigError(
      'Valid server Supabase configuration (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) is required.',
    );
  }
  return { supabaseUrl, serviceRoleKey };
}

export interface UpsertAppUserByFirebaseUidInput {
  firebaseUid: FirebaseUid;
  email?: string | null;
  displayName?: string | null;
  now?: Date;
}

export interface FoundationRepositoryPort {
  findAppUserByFirebaseUid(firebaseUid: FirebaseUid): Promise<AppUserRecord | null>;
  upsertAppUserOnBootstrap(input: UpsertAppUserByFirebaseUidInput): Promise<{
    user: AppUserRecord;
    created: boolean;
  }>;
  listActiveMembershipsForUser(userId: string): Promise<ResolvedTenantMembership[]>;
  getRoleWithPermissions(tenantId: string, roleId: string): Promise<{
    role: RoleRecord;
    permissions: CanonicalPermissionKey[];
  } | null>;
  appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord>;
}

/** Deterministic test fixtures only. Never use these IDs to seed production rows. */
export const ARASB_DIESEL_TENANT_ID = '00000000-0000-4000-8000-000000000001';
export const ARASB_DIESEL_TENANT_SLUG = 'arasb-diesel';

export const ARASB_SYSTEM_ROLE_IDS: Readonly<Record<SystemRoleSlug, string>> = Object.freeze({
  tenant_owner: '00000000-0000-4000-8000-000000000101',
  tenant_admin: '00000000-0000-4000-8000-000000000102',
  sales_manager: '00000000-0000-4000-8000-000000000103',
  support_agent: '00000000-0000-4000-8000-000000000104',
  ai_supervisor: '00000000-0000-4000-8000-000000000105',
  viewer: '00000000-0000-4000-8000-000000000106',
  operations_manager: '00000000-0000-4000-8000-000000000107',
  sales_agent: '00000000-0000-4000-8000-000000000108',
  marketer: '00000000-0000-4000-8000-000000000109',
});

function fallbackDisplayName(email: string | null | undefined, firebaseUid: string): string {
  const localPart = email?.split('@')[0]?.trim();
  if (localPart) return localPart.slice(0, 200);
  return `Firebase user ${firebaseUid.slice(0, 12)}`;
}

function roleNameFa(roleName: string): string {
  return roleName in SYSTEM_ROLE_LABELS_FA
    ? SYSTEM_ROLE_LABELS_FA[roleName as SystemRoleSlug]
    : roleName;
}

function checkedPermissions(rawKeys: readonly string[]): CanonicalPermissionKey[] {
  const unique = new Set<CanonicalPermissionKey>();
  for (const key of rawKeys) {
    if (!isCanonicalPermissionKey(key)) {
      throw new Error(`SCHEMA_CONTRACT_VIOLATION: unknown database permission key "${key}".`);
    }
    unique.add(key);
  }
  return Array.from(unique);
}

/**
 * In-memory adapter used only by deterministic unit tests.
 * The fixture mirrors the real schema row shapes but is never a production fallback.
 */
export class InMemoryFoundationRepository
  implements FoundationRepositoryPort, FirstOwnerProvisioningRepositoryPort
{
  private readonly tenants = new Map<string, TenantRecord>();
  private readonly usersById = new Map<string, AppUserRecord>();
  private readonly userIdsByFirebaseUid = new Map<FirebaseUid, string>();
  private readonly rolesById = new Map<string, RoleRecord>();
  private readonly rolePermissions = new Map<string, Set<CanonicalPermissionKey>>();
  private readonly membershipsById = new Map<string, MembershipRecord>();
  private readonly auditLogs: AuditLogRecord[] = [];
  private readonly tenantProvisioningLocks = new Map<string, Promise<void>>();

  constructor() {
    this.seedArasbDieselFoundation();
  }

  private seedArasbDieselFoundation(): void {
    const nowIso = '2026-11-08T00:00:00.000Z';
    this.tenants.set(ARASB_DIESEL_TENANT_ID, {
      id: ARASB_DIESEL_TENANT_ID,
      name: 'ارس خودرو دیزل (آراسب دیزل)',
      slug: ARASB_DIESEL_TENANT_SLUG,
      status: 'active',
      plan_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    const roleNames: readonly SystemRoleSlug[] = [
      'tenant_owner',
      'tenant_admin',
      'sales_manager',
      'operations_manager',
      'support_agent',
      'sales_agent',
      'ai_supervisor',
      'marketer',
      'viewer',
    ];
    for (const name of roleNames) {
      const id = ARASB_SYSTEM_ROLE_IDS[name];
      this.rolesById.set(id, {
        id,
        tenant_id: ARASB_DIESEL_TENANT_ID,
        name,
        description: SYSTEM_ROLE_LABELS_FA[name],
        is_system: true,
        created_at: nowIso,
      });
      this.rolePermissions.set(id, new Set(SYSTEM_ROLE_PERMISSIONS[name]));
    }
  }

  public seedTenant(tenant: TenantRecord): void {
    this.tenants.set(tenant.id, { ...tenant });
  }

  public seedRole(role: RoleRecord, permissions: readonly CanonicalPermissionKey[]): void {
    this.rolesById.set(role.id, { ...role });
    this.rolePermissions.set(role.id, new Set(checkedPermissions(permissions)));
  }

  public seedUser(user: AppUserRecord): void {
    if (!user.firebase_uid || user.firebase_uid.trim().length === 0 || user.firebase_uid.length > 128) {
      throw new Error('INVALID_FIREBASE_UID: firebase_uid must be 1..128 opaque TEXT characters.');
    }
    this.usersById.set(user.id, { ...user });
    this.userIdsByFirebaseUid.set(user.firebase_uid, user.id);
  }

  public seedMembership(membership: MembershipRecord): void {
    const role = this.rolesById.get(membership.role_id);
    if (!role || role.tenant_id !== membership.tenant_id) {
      throw new Error('COMPOSITE_FK_VIOLATION: membership role must belong to the same tenant.');
    }
    if (!this.usersById.has(membership.app_user_id)) {
      throw new Error('MEMBERSHIP_USER_NOT_FOUND: app_user_id does not exist in the test repository.');
    }
    this.membershipsById.set(membership.id, { ...membership });
  }

  public getAuditLogs(): readonly AuditLogRecord[] {
    return this.auditLogs.map((entry) => ({
      ...entry,
      metadata_redacted: { ...entry.metadata_redacted },
    }));
  }

  public async findAppUserByFirebaseUid(firebaseUid: FirebaseUid): Promise<AppUserRecord | null> {
    const userId = this.userIdsByFirebaseUid.get(firebaseUid);
    if (!userId) return null;
    const found = this.usersById.get(userId);
    return found ? { ...found } : null;
  }

  public async upsertAppUserOnBootstrap(
    input: UpsertAppUserByFirebaseUidInput,
  ): Promise<{ user: AppUserRecord; created: boolean }> {
    const uid = input.firebaseUid;
    if (!uid || typeof uid !== 'string' || uid.trim().length === 0 || uid.length > 128) {
      throw new Error('INVALID_FIREBASE_UID: firebaseUid must be 1..128 opaque TEXT characters.');
    }

    const nowIso = (input.now ?? new Date()).toISOString();
    const existingId = this.userIdsByFirebaseUid.get(uid);

    if (existingId) {
      const existing = this.usersById.get(existingId)!;
      const updated: AppUserRecord = {
        ...existing,
        email: input.email !== undefined ? input.email : existing.email,
        display_name:
          input.displayName?.trim() || existing.display_name,
        last_seen_at: nowIso,
        updated_at: nowIso,
      };
      this.usersById.set(existing.id, updated);
      return { user: { ...updated }, created: false };
    }

    const createdUser: AppUserRecord = {
      id: globalThis.crypto.randomUUID(),
      firebase_uid: uid,
      email: input.email ?? null,
      display_name: input.displayName?.trim() || fallbackDisplayName(input.email, uid),
      avatar_path: null,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
      last_seen_at: nowIso,
    };
    this.usersById.set(createdUser.id, createdUser);
    this.userIdsByFirebaseUid.set(uid, createdUser.id);
    return { user: { ...createdUser }, created: true };
  }

  public async listActiveMembershipsForUser(userId: string): Promise<ResolvedTenantMembership[]> {
    const rows = Array.from(this.membershipsById.values())
      .filter((membership) => membership.app_user_id === userId && membership.status === 'active')
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));

    const result: ResolvedTenantMembership[] = [];
    for (const membership of rows) {
      const tenant = this.tenants.get(membership.tenant_id);
      const role = this.rolesById.get(membership.role_id);
      if (!tenant || tenant.status !== 'active' || !role || role.tenant_id !== tenant.id) continue;

      result.push({
        membership_id: membership.id,
        tenant_id: tenant.id,
        tenant_slug: tenant.slug,
        tenant_name: tenant.name,
        tenant_status: tenant.status,
        role_id: role.id,
        role_slug: role.name,
        role_name: role.name,
        role_name_fa: roleNameFa(role.name),
        role_description: role.description,
        role_is_system: role.is_system,
        membership_status: membership.status,
        created_at: membership.created_at,
        permissions: checkedPermissions(Array.from(this.rolePermissions.get(role.id) ?? [])),
      });
    }
    return result;
  }

  public async getRoleWithPermissions(
    tenantId: string,
    roleId: string,
  ): Promise<{ role: RoleRecord; permissions: CanonicalPermissionKey[] } | null> {
    const role = this.rolesById.get(roleId);
    if (!role || role.tenant_id !== tenantId) return null;
    return {
      role: { ...role },
      permissions: checkedPermissions(Array.from(this.rolePermissions.get(roleId) ?? [])),
    };
  }

  public async appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord> {
    if (containsSensitiveKeys(entry.metadata_redacted)) {
      throw new Error('AUDIT_LOG_CHECK_VIOLATION: metadata_redacted failed database-compatible check.');
    }
    const copy: AuditLogRecord = {
      ...entry,
      metadata_redacted: { ...entry.metadata_redacted },
    };
    this.auditLogs.push(copy);
    return copy;
  }

  public async findActiveTenantBySlug(slug: string): Promise<TenantRecord | null> {
    const normalized = slug.trim().toLowerCase();
    for (const tenant of this.tenants.values()) {
      if (tenant.slug.toLowerCase() === normalized && tenant.status === 'active') {
        return { ...tenant };
      }
    }
    return null;
  }

  public async findActiveAppUserByUidAndEmail(
    firebaseUid: string,
    normalizedEmail: string,
  ): Promise<AppUserRecord | null> {
    const userId = this.userIdsByFirebaseUid.get(firebaseUid);
    if (!userId) return null;
    const found = this.usersById.get(userId);
    if (!found || found.status !== 'active') return null;
    if ((found.email ?? '').trim().toLowerCase() !== normalizedEmail.trim().toLowerCase()) {
      return null;
    }
    return { ...found };
  }

  public async findCanonicalSystemRoleForTenant(
    tenantId: string,
    roleName: 'tenant_owner',
  ): Promise<RoleRecord | null> {
    for (const role of this.rolesById.values()) {
      if (role.tenant_id === tenantId && role.name === roleName && role.is_system) {
        return { ...role };
      }
    }
    return null;
  }

  public async listTenantMembershipsWithRoles(tenantId: string): Promise<TenantMembershipWithRole[]> {
    const rows: TenantMembershipWithRole[] = [];
    for (const membership of this.membershipsById.values()) {
      if (membership.tenant_id !== tenantId) continue;
      const role = this.rolesById.get(membership.role_id);
      if (!role || role.tenant_id !== tenantId) continue;
      rows.push({
        membership: { ...membership },
        roleName: role.name,
      });
    }
    return rows;
  }

  public async insertInitialOwnerMembership(input: {
    tenantId: string;
    appUserId: string;
    roleId: string;
    firebaseUid: string;
    normalizedEmail: string;
    operatorId: string;
    reason: string;
    nowIso: string;
  }): Promise<MembershipRecord> {
    const role = this.rolesById.get(input.roleId);
    if (!role || role.tenant_id !== input.tenantId) {
      throw new Error('COMPOSITE_FK_VIOLATION: membership role must belong to the same tenant.');
    }
    const user = this.usersById.get(input.appUserId);
    if (!user) {
      throw new Error('MEMBERSHIP_USER_NOT_FOUND: app_user_id does not exist.');
    }
    if (
      user.firebase_uid !== input.firebaseUid ||
      (user.email ?? '').trim().toLowerCase() !== input.normalizedEmail.trim().toLowerCase()
    ) {
      throw new Error('OWNER_IDENTITY_MISMATCH: verified Firebase identity does not match the stored app user.');
    }
    if (!input.operatorId.trim() || !input.reason.trim()) {
      throw new Error('OPERATOR_AUTHORIZATION_REQUIRED: operator identity and reason are required.');
    }
    const created: MembershipRecord = {
      id: globalThis.crypto.randomUUID(),
      tenant_id: input.tenantId,
      app_user_id: input.appUserId,
      role_id: input.roleId,
      status: 'active',
      created_at: input.nowIso,
      updated_at: input.nowIso,
    };
    this.membershipsById.set(created.id, created);
    return { ...created };
  }

  public async hasInitialOwnerProvisionAuditLog(
    tenantId: string,
    membershipId: string,
  ): Promise<boolean> {
    return this.auditLogs.some(
      (entry) =>
        entry.tenant_id === tenantId &&
        entry.action === 'tenant.owner.initial_provision' &&
        entry.resource_type === 'memberships' &&
        entry.resource_id === membershipId,
    );
  }

  public async withTenantProvisioningLock<T>(
    tenantSlug: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const key = tenantSlug.trim().toLowerCase();
    const prior = this.tenantProvisioningLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prior.then(() => current);
    this.tenantProvisioningLocks.set(key, chained);

    await prior;
    try {
      return await fn();
    } finally {
      release();
      if (this.tenantProvisioningLocks.get(key) === chained) {
        this.tenantProvisioningLocks.delete(key);
      }
    }
  }
}

/** Production server-only PostgREST adapter. */
export class SupabaseAdminRestRepository
  implements FoundationRepositoryPort, FirstOwnerProvisioningRepositoryPort
{
  private readonly config: SupabaseAdminConfig;
  private readonly tenantProvisioningLocks = new Map<string, Promise<void>>();

  constructor(overrideEnv?: ServerEnvironmentMap) {
    this.config = resolveSupabaseAdminConfig(overrideEnv);
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      apikey: this.config.serviceRoleKey,
      Authorization: `Bearer ${this.config.serviceRoleKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...extra,
    };
  }

  private async fetchRows<T>(url: string, init: RequestInit): Promise<T[]> {
    const response = await globalThis.fetch(url, init);
    if (!response.ok) {
      // Keep upstream error bodies and SQL details out of public API error payloads.
      throw new Error(`SUPABASE_REST_FAILED: HTTP ${response.status}.`);
    }
    return (await response.json()) as T[];
  }

  public async findAppUserByFirebaseUid(firebaseUid: FirebaseUid): Promise<AppUserRecord | null> {
    const params = new URLSearchParams({
      select: 'id,firebase_uid,email,display_name,avatar_path,status,created_at,updated_at,last_seen_at',
      firebase_uid: `eq.${firebaseUid}`,
      limit: '1',
    });
    const rows = await this.fetchRows<AppUserRecord>(
      `${this.config.supabaseUrl}/rest/v1/app_users?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    return rows[0] ?? null;
  }

  public async upsertAppUserOnBootstrap(
    input: UpsertAppUserByFirebaseUidInput,
  ): Promise<{ user: AppUserRecord; created: boolean }> {
    const uid = input.firebaseUid;
    if (!uid || uid.trim().length === 0 || uid.length > 128) {
      throw new Error('INVALID_FIREBASE_UID: firebaseUid must be 1..128 opaque TEXT characters.');
    }

    const nowIso = (input.now ?? new Date()).toISOString();
    const existing = await this.findAppUserByFirebaseUid(uid);
    if (existing) {
      const params = new URLSearchParams({ id: `eq.${existing.id}`, select: 'id,firebase_uid,email,display_name,avatar_path,status,created_at,updated_at,last_seen_at' });
      const patch: Record<string, unknown> = { last_seen_at: nowIso };
      if (input.email !== undefined) patch.email = input.email;
      if (input.displayName?.trim()) patch.display_name = input.displayName.trim().slice(0, 200);

      const rows = await this.fetchRows<AppUserRecord>(
        `${this.config.supabaseUrl}/rest/v1/app_users?${params.toString()}`,
        {
          method: 'PATCH',
          headers: this.buildHeaders({ Prefer: 'return=representation' }),
          body: JSON.stringify(patch),
        },
      );
      if (!rows[0]) throw new Error('SUPABASE_UPDATE_EMPTY: app_users PATCH returned no row.');
      return { user: rows[0], created: false };
    }

    const insert = {
      firebase_uid: uid,
      email: input.email ?? null,
      display_name: (input.displayName?.trim() || fallbackDisplayName(input.email, uid)).slice(0, 200),
      status: 'active',
      last_seen_at: nowIso,
    };

    const insertUrl = `${this.config.supabaseUrl}/rest/v1/app_users?select=id,firebase_uid,email,display_name,avatar_path,status,created_at,updated_at,last_seen_at`;
    const response = await globalThis.fetch(insertUrl, {
      method: 'POST',
      headers: this.buildHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(insert),
    });

    if (response.status === 409) {
      // Idempotent concurrent first-login race: re-read the winner, then update last_seen_at.
      const winner = await this.findAppUserByFirebaseUid(uid);
      if (!winner) throw new Error('SUPABASE_UPSERT_CONFLICT: duplicate UID winner could not be reloaded.');
      const params = new URLSearchParams({ id: `eq.${winner.id}`, select: 'id,firebase_uid,email,display_name,avatar_path,status,created_at,updated_at,last_seen_at' });
      const rows = await this.fetchRows<AppUserRecord>(
        `${this.config.supabaseUrl}/rest/v1/app_users?${params.toString()}`,
        {
          method: 'PATCH',
          headers: this.buildHeaders({ Prefer: 'return=representation' }),
          body: JSON.stringify({ last_seen_at: nowIso }),
        },
      );
      if (!rows[0]) throw new Error('SUPABASE_UPSERT_CONFLICT: winning user disappeared.');
      return { user: rows[0], created: false };
    }

    if (!response.ok) throw new Error(`SUPABASE_INSERT_FAILED: HTTP ${response.status}.`);
    const rows = (await response.json()) as AppUserRecord[];
    if (!rows[0]) throw new Error('SUPABASE_INSERT_EMPTY: app_users insert returned no row.');
    return { user: rows[0], created: true };
  }

  public async listActiveMembershipsForUser(userId: string): Promise<ResolvedTenantMembership[]> {
    const params = new URLSearchParams({
      select: 'id,tenant_id,role_id,status,created_at,tenants!inner(id,name,slug,status),roles!fk_memberships_tenant_role!inner(id,name,description,is_system,role_permissions(permissions(key)))',
      app_user_id: `eq.${userId}`,
      status: 'eq.active',
      'tenants.status': 'eq.active',
      order: 'created_at.asc,id.asc',
    });
    type JoinedMembership = {
      id: string;
      tenant_id: string;
      role_id: string;
      status: MembershipRecord['status'];
      created_at: string;
      tenants: { id: string; name: string; slug: string; status: TenantRecord['status'] };
      roles: {
        id: string;
        name: string;
        description: string | null;
        is_system: boolean;
        role_permissions?: Array<{ permissions: { key: string } | null }>;
      };
    };

    const rows = await this.fetchRows<JoinedMembership>(
      `${this.config.supabaseUrl}/rest/v1/memberships?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );

    const result: ResolvedTenantMembership[] = [];
    for (const row of rows) {
      if (!row.tenants || row.tenants.status !== 'active' || !row.roles) continue;
      const permissionKeys = (row.roles.role_permissions ?? [])
        .map((entry) => entry.permissions?.key)
        .filter((key): key is string => typeof key === 'string');

      result.push({
        membership_id: row.id,
        tenant_id: row.tenants.id,
        tenant_slug: row.tenants.slug,
        tenant_name: row.tenants.name,
        tenant_status: row.tenants.status,
        role_id: row.roles.id,
        role_slug: row.roles.name,
        role_name: row.roles.name,
        role_name_fa: roleNameFa(row.roles.name),
        role_description: row.roles.description,
        role_is_system: row.roles.is_system,
        membership_status: row.status,
        created_at: row.created_at,
        permissions: checkedPermissions(permissionKeys),
      });
    }
    return result;
  }

  public async getRoleWithPermissions(
    tenantId: string,
    roleId: string,
  ): Promise<{ role: RoleRecord; permissions: CanonicalPermissionKey[] } | null> {
    const params = new URLSearchParams({
      select: 'id,tenant_id,name,description,is_system,created_at,role_permissions(permissions(key))',
      tenant_id: `eq.${tenantId}`,
      id: `eq.${roleId}`,
      limit: '1',
    });
    type RoleWithPermissions = RoleRecord & {
      role_permissions?: Array<{ permissions: { key: string } | null }>;
    };
    const rows = await this.fetchRows<RoleWithPermissions>(
      `${this.config.supabaseUrl}/rest/v1/roles?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    const row = rows[0];
    if (!row) return null;

    const permissions = checkedPermissions(
      (row.role_permissions ?? [])
        .map((entry) => entry.permissions?.key)
        .filter((key): key is string => typeof key === 'string'),
    );
    const { role_permissions: _ignored, ...role } = row;
    return { role, permissions };
  }

  public async findActiveTenantBySlug(slug: string): Promise<TenantRecord | null> {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return null;
    const params = new URLSearchParams({
      select: 'id,name,slug,status,plan_id,created_at,updated_at',
      slug: `eq.${normalized}`,
      status: 'eq.active',
      limit: '1',
    });
    const rows = await this.fetchRows<TenantRecord>(
      `${this.config.supabaseUrl}/rest/v1/tenants?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    return rows[0] ?? null;
  }

  public async findActiveAppUserByUidAndEmail(
    firebaseUid: string,
    normalizedEmail: string,
  ): Promise<AppUserRecord | null> {
    const uid = firebaseUid.trim();
    const email = normalizedEmail.trim().toLowerCase();
    if (!uid || uid.length > 128 || !email) return null;
    const params = new URLSearchParams({
      select: 'id,firebase_uid,email,display_name,avatar_path,status,created_at,updated_at,last_seen_at',
      firebase_uid: `eq.${uid}`,
      status: 'eq.active',
      limit: '2',
    });
    const rows = await this.fetchRows<AppUserRecord>(
      `${this.config.supabaseUrl}/rest/v1/app_users?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    if (rows.length !== 1) return null;
    const user = rows[0];
    if (
      user.status !== 'active' ||
      (user.email ?? '').trim().toLowerCase() !== email ||
      user.firebase_uid !== uid
    ) return null;
    return user;
  }

  public async findCanonicalSystemRoleForTenant(
    tenantId: string,
    roleName: 'tenant_owner',
  ): Promise<RoleRecord | null> {
    const params = new URLSearchParams({
      select: 'id,tenant_id,name,description,is_system,created_at',
      tenant_id: `eq.${tenantId}`,
      name: `eq.${roleName}`,
      is_system: 'eq.true',
      limit: '2',
    });
    const rows = await this.fetchRows<RoleRecord>(
      `${this.config.supabaseUrl}/rest/v1/roles?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    if (rows.length !== 1) return null;
    const role = rows[0];
    return role.tenant_id === tenantId && role.name === roleName && role.is_system ? role : null;
  }

  public async listTenantMembershipsWithRoles(tenantId: string): Promise<TenantMembershipWithRole[]> {
    const params = new URLSearchParams({
      select: 'id,tenant_id,app_user_id,role_id,status,created_at,updated_at,roles!fk_memberships_tenant_role!inner(name)',
      tenant_id: `eq.${tenantId}`,
      order: 'created_at.asc,id.asc',
    });
    type JoinedMembership = MembershipRecord & {
      roles: { name: string };
    };
    const rows = await this.fetchRows<JoinedMembership>(
      `${this.config.supabaseUrl}/rest/v1/memberships?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    return rows.map((row) => {
      if (!row.roles || row.tenant_id !== tenantId) {
        throw new Error('SUPABASE_OWNER_MEMBERSHIP_SHAPE_INVALID: role join or tenant scope is missing.');
      }
      const { roles, ...membership } = row;
      return { membership, roleName: roles.name };
    });
  }

  public async insertInitialOwnerMembership(input: {
    tenantId: string;
    appUserId: string;
    roleId: string;
    firebaseUid: string;
    normalizedEmail: string;
    operatorId: string;
    reason: string;
    nowIso: string;
  }): Promise<MembershipRecord> {
    const payload = {
      p_tenant_id: input.tenantId,
      p_app_user_id: input.appUserId,
      p_role_id: input.roleId,
      p_firebase_uid: input.firebaseUid,
      p_verified_email: input.normalizedEmail,
      p_operator_id: input.operatorId,
      p_reason: input.reason,
      p_now: input.nowIso,
    };
    const response = await globalThis.fetch(
      `${this.config.supabaseUrl}/rest/v1/rpc/radmux_provision_initial_tenant_owner`,
      {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
      },
    );
    const responseText = await response.text();
    let responseJson: unknown = null;
    try {
      responseJson = responseText ? JSON.parse(responseText) : null;
    } catch {
      responseJson = null;
    }

    if (!response.ok) {
      const upstreamMessage =
        typeof responseJson === 'object' && responseJson !== null && !Array.isArray(responseJson) &&
        typeof (responseJson as Record<string, unknown>).message === 'string'
          ? (responseJson as Record<string, unknown>).message as string
          : '';

      const knownFailures = [
        {
          marker: 'TENANT_NOT_FOUND_OR_INACTIVE',
          code: 'TENANT_NOT_FOUND_OR_INACTIVE' as const,
          message: 'Tenant برای ایجاد مالک اولیه وجود ندارد یا غیرفعال است.',
        },
        {
          marker: 'OWNER_APP_USER_NOT_BOOTSTRAPPED_OR_IDENTITY_MISMATCH',
          code: 'OWNER_APP_USER_NOT_BOOTSTRAPPED' as const,
          message: 'حساب Firebase هنوز به یک app_user فعال با همان UID و ایمیل تأییدشده متصل نشده است.',
        },
        {
          marker: 'CANONICAL_TENANT_OWNER_ROLE_NOT_FOUND',
          code: 'OWNER_ROLE_MISSING' as const,
          message: 'نقش سیستمی tenant_owner برای این Tenant پیدا نشد.',
        },
        {
          marker: 'EXISTING_NON_OWNER_MEMBERSHIP',
          code: 'EXISTING_NON_OWNER_MEMBERSHIP' as const,
          message: 'این کاربر از قبل عضویت غیرمالک دارد؛ ارتقای خودکار ممنوع است.',
        },
        {
          marker: 'EXISTING_INACTIVE_OWNER_MEMBERSHIP',
          code: 'EXISTING_INACTIVE_OWNER_MEMBERSHIP' as const,
          message: 'عضویت مالک موجود غیرفعال است؛ فعال‌سازی مجدد خودکار ممنوع است.',
        },
        {
          marker: 'EXISTING_MEMBERSHIP_REQUIRES_MANUAL_REVIEW',
          code: 'EXISTING_NON_OWNER_MEMBERSHIP' as const,
          message: 'عضویت قبلی نیازمند بررسی دستی است و به مالک ارتقا داده نشد.',
        },
        {
          marker: 'TENANT_ALREADY_HAS_ACTIVE_OWNER',
          code: 'TENANT_ALREADY_HAS_ACTIVE_OWNER' as const,
          message: 'این Tenant از قبل مالک فعال دارد.',
        },
        {
          marker: 'TENANT_OWNER_STATE_INCONSISTENT',
          code: 'TENANT_OWNER_STATE_INCONSISTENT' as const,
          message: 'وضعیت مالک‌های Tenant ناسازگار است و به بررسی دستی نیاز دارد.',
        },
      ] as const;
      const knownFailure = knownFailures.find((entry) => upstreamMessage.includes(entry.marker));
      if (knownFailure) {
        throw new FirstOwnerProvisioningError(knownFailure.code, knownFailure.message);
      }
      // Never forward raw PostgREST or PostgreSQL error text to the public API.
      throw new Error(`SUPABASE_OWNER_PROVISIONING_RPC_FAILED: HTTP ${response.status}.`);
    }

    const rows: MembershipRecord[] = Array.isArray(responseJson)
      ? responseJson as MembershipRecord[]
      : [];
    const membership = rows[0];
    if (
      !membership ||
      membership.tenant_id !== input.tenantId ||
      membership.app_user_id !== input.appUserId ||
      membership.role_id !== input.roleId ||
      membership.status !== 'active'
    ) {
      throw new Error('SUPABASE_OWNER_PROVISIONING_RPC_INVALID_RESULT: membership was not confirmed.');
    }
    return membership;
  }

  public async hasInitialOwnerProvisionAuditLog(
    tenantId: string,
    membershipId: string,
  ): Promise<boolean> {
    const params = new URLSearchParams({
      select: 'id',
      tenant_id: `eq.${tenantId}`,
      action: 'eq.tenant.owner.initial_provision',
      resource_type: 'eq.memberships',
      resource_id: `eq.${membershipId}`,
      limit: '1',
    });
    const rows = await this.fetchRows<{ id: string }>(
      `${this.config.supabaseUrl}/rest/v1/audit_logs?${params.toString()}`,
      { method: 'GET', headers: this.buildHeaders() },
    );
    return rows.length === 1;
  }

  public async withTenantProvisioningLock<T>(
    tenantSlug: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const key = tenantSlug.trim().toLowerCase();
    const prior = this.tenantProvisioningLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const chained = prior.then(() => current);
    this.tenantProvisioningLocks.set(key, chained);
    await prior;
    try {
      return await fn();
    } finally {
      release();
      if (this.tenantProvisioningLocks.get(key) === chained) {
        this.tenantProvisioningLocks.delete(key);
      }
    }
  }

  public async appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord> {
    if (containsSensitiveKeys(entry.metadata_redacted)) {
      throw new Error('AUDIT_LOG_CHECK_VIOLATION: metadata_redacted failed database-compatible check.');
    }
    const payload = {
      id: entry.id,
      tenant_id: entry.tenant_id,
      actor_type: entry.actor_type,
      actor_id: entry.actor_id,
      action: entry.action,
      resource_type: entry.resource_type,
      resource_id: entry.resource_id,
      request_id: entry.request_id,
      metadata_redacted: entry.metadata_redacted,
      created_at: entry.created_at,
    };
    const rows = await this.fetchRows<AuditLogRecord>(
      `${this.config.supabaseUrl}/rest/v1/audit_logs`,
      {
        method: 'POST',
        headers: this.buildHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(payload),
      },
    );
    return rows[0] ?? entry;
  }
}
