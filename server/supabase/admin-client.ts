/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Server-Side Supabase Foundation Repository & Admin PostgREST Adapter
 *
 * Security & Architectural Contract (`20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` §4):
 * - Server-only module (`/server/supabase/admin-client.ts`). NEVER import into `src/**`.
 * - Reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` exclusively from server environment.
 * - Service-role access bypasses RLS and therefore MUST ONLY be invoked inside controlled
 *   server workflows AFTER explicit Firebase ID token verification and RBAC authorization checks.
 * - Includes `InMemoryFoundationRepository` pre-seeded with the exact U0-1 `arasb-diesel`
 *   tenant shell (`00000000-0000-4000-8000-000000000001`), the 6 canonical system roles,
 *   and the 17 canonical permissions for deterministic offline verification.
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
  SYSTEM_ROLE_HIERARCHY,
  SYSTEM_ROLE_PERMISSIONS,
  type SystemRoleSlug,
  type TenantRecord,
} from '../types/foundation.ts';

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

export function resolveSupabaseAdminConfig(
  overrideEnv?: ServerEnvironmentMap,
): SupabaseAdminConfig {
  const env = getServerEnv(overrideEnv);
  const supabaseUrl = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new SupabaseConfigError(
      'Server environment variables SUPABASE_URL and/or SUPABASE_SERVICE_ROLE_KEY are not configured. Failing closed.',
    );
  }

  return { supabaseUrl, serviceRoleKey };
}

export interface UpsertAppUserByFirebaseUidInput {
  firebaseUid: FirebaseUid;
  email?: string | null;
  emailVerified?: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  locale?: string;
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

export const ARASB_DIESEL_TENANT_ID = '00000000-0000-4000-8000-000000000001';
export const ARASB_DIESEL_TENANT_SLUG = 'arasb-diesel';

export const ARASB_SYSTEM_ROLE_IDS: Readonly<Record<SystemRoleSlug, string>> = Object.freeze({
  tenant_owner: '00000000-0000-4000-8000-000000000101',
  tenant_admin: '00000000-0000-4000-8000-000000000102',
  sales_manager: '00000000-0000-4000-8000-000000000103',
  support_agent: '00000000-0000-4000-8000-000000000104',
  ai_supervisor: '00000000-0000-4000-8000-000000000105',
  viewer: '00000000-0000-4000-8000-000000000106',
});

/**
 * Deterministic in-memory implementation of `FoundationRepositoryPort` matching U0-1 constraints,
 * pre-seeded with the `arasb-diesel` tenant shell, 6 system roles, and 17 permissions.
 */
export class InMemoryFoundationRepository implements FoundationRepositoryPort {
  private readonly tenants = new Map<string, TenantRecord>();
  private readonly usersById = new Map<string, AppUserRecord>();
  private readonly userIdsByFirebaseUid = new Map<FirebaseUid, string>();
  private readonly rolesById = new Map<string, RoleRecord>();
  private readonly rolePermissions = new Map<string, Set<CanonicalPermissionKey>>();
  private readonly membershipsById = new Map<string, MembershipRecord>();
  private readonly auditLogs: AuditLogRecord[] = [];

  constructor() {
    this.seedArasbDieselFoundation();
  }

  private seedArasbDieselFoundation(): void {
    const nowIso = '2026-11-08T00:00:00.000Z';
    this.tenants.set(ARASB_DIESEL_TENANT_ID, {
      id: ARASB_DIESEL_TENANT_ID,
      slug: ARASB_DIESEL_TENANT_SLUG,
      display_name_fa: 'ارس خودرو دیزل (آراسب دیزل)',
      display_name_en: 'Arasb Diesel (Aras Khodro Diesel)',
      status: 'active',
      default_locale: 'fa-IR',
      timezone: 'Asia/Tehran',
      created_at: nowIso,
      updated_at: nowIso,
    });

    const roleMeta: ReadonlyArray<{
      slug: SystemRoleSlug;
      name_fa: string;
      name_en: string;
      description: string;
    }> = [
      {
        slug: 'tenant_owner',
        name_fa: 'مالک مستأجر',
        name_en: 'Tenant Owner',
        description: 'Full administrative and ownership authority within the tenant.',
      },
      {
        slug: 'tenant_admin',
        name_fa: 'مدیر سیستم مستأجر',
        name_en: 'Tenant Administrator',
        description: 'Administrative management of users, settings, knowledge, and operations.',
      },
      {
        slug: 'sales_manager',
        name_fa: 'مدیر فروش',
        name_en: 'Sales Manager',
        description: 'Manages sales inquiries, customer records, conversations, and tickets.',
      },
      {
        slug: 'support_agent',
        name_fa: 'کارشناس پشتیبانی و فروش',
        name_en: 'Support & Sales Agent',
        description: 'Handles customer conversations, tickets, and approved knowledge lookup.',
      },
      {
        slug: 'ai_supervisor',
        name_fa: 'ناظر هوش مصنوعی و دانش',
        name_en: 'AI & Knowledge Supervisor',
        description: 'Supervises AI interactions, knowledge base governance, and audit logs.',
      },
      {
        slug: 'viewer',
        name_fa: 'مشاهده‌گر (فقط خواندنی)',
        name_en: 'Read-Only Viewer',
        description: 'Read-only access to permitted tenant resources.',
      },
    ];

    for (const meta of roleMeta) {
      const roleId = ARASB_SYSTEM_ROLE_IDS[meta.slug];
      this.rolesById.set(roleId, {
        id: roleId,
        tenant_id: ARASB_DIESEL_TENANT_ID,
        slug: meta.slug,
        name_fa: meta.name_fa,
        name_en: meta.name_en,
        description: meta.description,
        is_system: true,
        hierarchy_level: SYSTEM_ROLE_HIERARCHY[meta.slug],
        created_at: nowIso,
        updated_at: nowIso,
      });
      this.rolePermissions.set(
        roleId,
        new Set<CanonicalPermissionKey>(SYSTEM_ROLE_PERMISSIONS[meta.slug]),
      );
    }
  }

  public seedTenant(tenant: TenantRecord): void {
    this.tenants.set(tenant.id, { ...tenant });
  }

  public seedRole(role: RoleRecord, permissions: readonly CanonicalPermissionKey[]): void {
    this.rolesById.set(role.id, { ...role });
    this.rolePermissions.set(role.id, new Set(permissions));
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
      throw new Error(
        'COMPOSITE_FK_VIOLATION: membership (tenant_id, role_id) must reference a role in the same tenant.',
      );
    }
    this.membershipsById.set(membership.id, { ...membership });
  }

  public getAuditLogs(): readonly AuditLogRecord[] {
    return [...this.auditLogs];
  }

  public async findAppUserByFirebaseUid(firebaseUid: FirebaseUid): Promise<AppUserRecord | null> {
    const userId = this.userIdsByFirebaseUid.get(firebaseUid);
    if (!userId) {
      return null;
    }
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
        email_verified:
          input.emailVerified !== undefined ? input.emailVerified : existing.email_verified,
        display_name:
          input.displayName !== undefined && input.displayName !== null
            ? input.displayName
            : existing.display_name,
        avatar_url:
          input.avatarUrl !== undefined && input.avatarUrl !== null
            ? input.avatarUrl
            : existing.avatar_url,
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
      email_verified: Boolean(input.emailVerified),
      display_name: input.displayName ?? null,
      avatar_url: input.avatarUrl ?? null,
      locale: input.locale ?? 'fa-IR',
      status: 'active',
      last_seen_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.usersById.set(createdUser.id, createdUser);
    this.userIdsByFirebaseUid.set(uid, createdUser.id);
    return { user: { ...createdUser }, created: true };
  }

  public async listActiveMembershipsForUser(
    userId: string,
  ): Promise<ResolvedTenantMembership[]> {
    const results: ResolvedTenantMembership[] = [];

    for (const membership of this.membershipsById.values()) {
      if (membership.user_id !== userId || membership.status !== 'active') {
        continue;
      }
      const tenant = this.tenants.get(membership.tenant_id);
      if (!tenant || tenant.status !== 'active') {
        continue;
      }
      const role = this.rolesById.get(membership.role_id);
      if (!role || role.tenant_id !== tenant.id) {
        continue;
      }
      const perms = Array.from(this.rolePermissions.get(role.id) ?? []);
      results.push({
        membership_id: membership.id,
        tenant_id: tenant.id,
        tenant_slug: tenant.slug,
        tenant_display_name_fa: tenant.display_name_fa,
        tenant_display_name_en: tenant.display_name_en,
        tenant_status: tenant.status,
        role_id: role.id,
        role_slug: role.slug,
        role_name_fa: role.name_fa,
        role_name_en: role.name_en,
        hierarchy_level: role.hierarchy_level,
        is_default: membership.is_default,
        membership_status: membership.status,
        permissions: perms,
      });
    }

    return results;
  }

  public async getRoleWithPermissions(
    tenantId: string,
    roleId: string,
  ): Promise<{ role: RoleRecord; permissions: CanonicalPermissionKey[] } | null> {
    const role = this.rolesById.get(roleId);
    if (!role || role.tenant_id !== tenantId) {
      return null;
    }
    const permissions = Array.from(this.rolePermissions.get(roleId) ?? []);
    return {
      role: { ...role },
      permissions,
    };
  }

  public async appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord> {
    if (containsSensitiveKeys(entry.metadata_json)) {
      throw new Error(
        'AUDIT_LOG_CHECK_VIOLATION: metadata_json failed jsonb_contains_sensitive_keys check.',
      );
    }
    const copy: AuditLogRecord = {
      ...entry,
      metadata_json: { ...entry.metadata_json },
    };
    this.auditLogs.push(copy);
    return copy;
  }
}

/**
 * Production Server-Only Supabase PostgREST Repository using `SUPABASE_SERVICE_ROLE_KEY`.
 * Never imported into browser code.
 */
export class SupabaseAdminRestRepository implements FoundationRepositoryPort {
  private readonly config: SupabaseAdminConfig;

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

  public async findAppUserByFirebaseUid(firebaseUid: FirebaseUid): Promise<AppUserRecord | null> {
    const encodedUid = encodeURIComponent(firebaseUid);
    const url = `${this.config.supabaseUrl}/rest/v1/app_users?firebase_uid=eq.${encodedUid}&limit=1`;
    const res = await globalThis.fetch(url, {
      method: 'GET',
      headers: this.buildHeaders(),
    });
    if (!res.ok) {
      throw new Error(`SUPABASE_QUERY_FAILED: findAppUserByFirebaseUid returned HTTP ${res.status}`);
    }
    const rows = (await res.json()) as AppUserRecord[];
    return rows[0] ?? null;
  }

  public async upsertAppUserOnBootstrap(
    input: UpsertAppUserByFirebaseUidInput,
  ): Promise<{ user: AppUserRecord; created: boolean }> {
    const existing = await this.findAppUserByFirebaseUid(input.firebaseUid);
    const nowIso = (input.now ?? new Date()).toISOString();

    if (existing) {
      const encodedId = encodeURIComponent(existing.id);
      const url = `${this.config.supabaseUrl}/rest/v1/app_users?id=eq.${encodedId}`;
      const patchBody: Record<string, unknown> = {
        last_seen_at: nowIso,
      };
      if (input.email !== undefined) patchBody.email = input.email;
      if (input.emailVerified !== undefined) patchBody.email_verified = input.emailVerified;
      if (input.displayName !== undefined && input.displayName !== null) {
        patchBody.display_name = input.displayName;
      }
      if (input.avatarUrl !== undefined && input.avatarUrl !== null) {
        patchBody.avatar_url = input.avatarUrl;
      }

      const res = await globalThis.fetch(url, {
        method: 'PATCH',
        headers: this.buildHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(patchBody),
      });
      if (!res.ok) {
        throw new Error(`SUPABASE_UPDATE_FAILED: upsertAppUserOnBootstrap PATCH HTTP ${res.status}`);
      }
      const rows = (await res.json()) as AppUserRecord[];
      return { user: rows[0] ?? existing, created: false };
    }

    const url = `${this.config.supabaseUrl}/rest/v1/app_users`;
    const insertBody = {
      firebase_uid: input.firebaseUid,
      email: input.email ?? null,
      email_verified: Boolean(input.emailVerified),
      display_name: input.displayName ?? null,
      avatar_url: input.avatarUrl ?? null,
      locale: input.locale ?? 'fa-IR',
      status: 'active',
      last_seen_at: nowIso,
    };

    const res = await globalThis.fetch(url, {
      method: 'POST',
      headers: this.buildHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(insertBody),
    });
    if (!res.ok) {
      throw new Error(`SUPABASE_INSERT_FAILED: upsertAppUserOnBootstrap POST HTTP ${res.status}`);
    }
    const rows = (await res.json()) as AppUserRecord[];
    if (!rows[0]) {
      throw new Error('SUPABASE_INSERT_EMPTY: app_users insert returned no representation.');
    }
    return { user: rows[0], created: true };
  }

  public async listActiveMembershipsForUser(
    userId: string,
  ): Promise<ResolvedTenantMembership[]> {
    const encodedUserId = encodeURIComponent(userId);
    const selectClause = encodeURIComponent(
      'id,tenant_id,role_id,status,is_default,tenants!inner(id,slug,display_name_fa,display_name_en,status),roles!inner(id,slug,name_fa,name_en,hierarchy_level,role_permissions(permission_key))',
    );
    const url = `${this.config.supabaseUrl}/rest/v1/memberships?user_id=eq.${encodedUserId}&status=eq.active&select=${selectClause}`;
    const res = await globalThis.fetch(url, {
      method: 'GET',
      headers: this.buildHeaders(),
    });
    if (!res.ok) {
      throw new Error(
        `SUPABASE_QUERY_FAILED: listActiveMembershipsForUser returned HTTP ${res.status}`,
      );
    }

    interface JoinedMembershipRow {
      id: string;
      tenant_id: string;
      role_id: string;
      status: 'active';
      is_default: boolean;
      tenants: {
        id: string;
        slug: string;
        display_name_fa: string;
        display_name_en: string | null;
        status: 'active' | 'suspended' | 'archived';
      };
      roles: {
        id: string;
        slug: string;
        name_fa: string;
        name_en: string;
        hierarchy_level: number;
        role_permissions?: Array<{ permission_key: CanonicalPermissionKey }>;
      };
    }

    const rows = (await res.json()) as JoinedMembershipRow[];
    const activeMemberships: ResolvedTenantMembership[] = [];

    for (const row of rows) {
      if (!row.tenants || row.tenants.status !== 'active' || !row.roles) {
        continue;
      }
      const permissions = (row.roles.role_permissions ?? []).map((rp) => rp.permission_key);
      activeMemberships.push({
        membership_id: row.id,
        tenant_id: row.tenants.id,
        tenant_slug: row.tenants.slug,
        tenant_display_name_fa: row.tenants.display_name_fa,
        tenant_display_name_en: row.tenants.display_name_en,
        tenant_status: row.tenants.status,
        role_id: row.roles.id,
        role_slug: row.roles.slug,
        role_name_fa: row.roles.name_fa,
        role_name_en: row.roles.name_en,
        hierarchy_level: row.roles.hierarchy_level,
        is_default: row.is_default,
        membership_status: row.status,
        permissions,
      });
    }

    return activeMemberships;
  }

  public async getRoleWithPermissions(
    tenantId: string,
    roleId: string,
  ): Promise<{ role: RoleRecord; permissions: CanonicalPermissionKey[] } | null> {
    const encodedTenantId = encodeURIComponent(tenantId);
    const encodedRoleId = encodeURIComponent(roleId);
    const selectClause = encodeURIComponent(
      'id,tenant_id,slug,name_fa,name_en,description,is_system,hierarchy_level,created_at,updated_at,role_permissions(permission_key)',
    );
    const url = `${this.config.supabaseUrl}/rest/v1/roles?tenant_id=eq.${encodedTenantId}&id=eq.${encodedRoleId}&select=${selectClause}&limit=1`;
    const res = await globalThis.fetch(url, {
      method: 'GET',
      headers: this.buildHeaders(),
    });
    if (!res.ok) {
      throw new Error(`SUPABASE_QUERY_FAILED: getRoleWithPermissions returned HTTP ${res.status}`);
    }
    const rows = (await res.json()) as Array<
      RoleRecord & { role_permissions?: Array<{ permission_key: CanonicalPermissionKey }> }
    >;
    const first = rows[0];
    if (!first) {
      return null;
    }
    const permissions = (first.role_permissions ?? []).map((rp) => rp.permission_key);
    const { role_permissions: _omitted, ...roleRecord } = first;
    return {
      role: roleRecord,
      permissions,
    };
  }

  public async appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord> {
    if (containsSensitiveKeys(entry.metadata_json)) {
      throw new Error(
        'AUDIT_LOG_CHECK_VIOLATION: metadata_json failed jsonb_contains_sensitive_keys check.',
      );
    }
    const url = `${this.config.supabaseUrl}/rest/v1/audit_logs`;
    const res = await globalThis.fetch(url, {
      method: 'POST',
      headers: this.buildHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(entry),
    });
    if (!res.ok) {
      throw new Error(`SUPABASE_INSERT_FAILED: appendAuditLog returned HTTP ${res.status}`);
    }
    const rows = (await res.json()) as AuditLogRecord[];
    return rows[0] ?? entry;
  }
}
