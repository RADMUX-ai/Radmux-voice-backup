/**
 * RADMUX AI Support & Sales OS — canonical U0-1 / U0-2 contracts.
 *
 * Database row interfaces below mirror the deployed 0001 migration exactly.
 * API/view DTOs are defined separately and may contain derived display fields.
 */

export type TenantStatus = 'active' | 'suspended' | 'pending_setup' | 'archived';
export type AppUserStatus = 'active' | 'invited' | 'suspended' | 'deactivated';
export type MembershipStatus = 'active' | 'invited' | 'suspended' | 'revoked';
export type AuditActorType = 'user' | 'system' | 'service' | 'ai_agent' | 'anonymous';
export type DomainEventActorType = 'user' | 'customer' | 'system' | 'service' | 'ai_agent';

/** Firebase UID is opaque TEXT; never parse or cast it to UUID. */
export type FirebaseUid = string;

export type SystemRoleSlug =
  | 'tenant_owner'
  | 'tenant_admin'
  | 'sales_manager'
  | 'operations_manager'
  | 'support_agent'
  | 'sales_agent'
  | 'ai_supervisor'
  | 'marketer'
  | 'viewer';

/** Exact 17-key permission catalog seeded by U0-1. */
export type CanonicalPermissionKey =
  | 'tenant.read'
  | 'tenant.settings.manage'
  | 'memberships.read'
  | 'memberships.manage'
  | 'roles.read'
  | 'roles.manage'
  | 'audit_logs.read'
  | 'audit_logs.write'
  | 'events.read'
  | 'events.write'
  | 'conversations.read'
  | 'conversations.write'
  | 'tickets.read'
  | 'tickets.write'
  | 'knowledge.read'
  | 'knowledge.manage'
  | 'campaigns.approve';

export const CANONICAL_PERMISSION_KEYS: readonly CanonicalPermissionKey[] = Object.freeze([
  'tenant.read',
  'tenant.settings.manage',
  'memberships.read',
  'memberships.manage',
  'roles.read',
  'roles.manage',
  'audit_logs.read',
  'audit_logs.write',
  'events.read',
  'events.write',
  'conversations.read',
  'conversations.write',
  'tickets.read',
  'tickets.write',
  'knowledge.read',
  'knowledge.manage',
  'campaigns.approve',
]);

const PERMISSION_KEY_SET: ReadonlySet<string> = new Set(CANONICAL_PERMISSION_KEYS);

export function isCanonicalPermissionKey(value: string): value is CanonicalPermissionKey {
  return PERMISSION_KEY_SET.has(value);
}

export const SYSTEM_ROLE_PERMISSIONS: Readonly<
  Record<SystemRoleSlug, readonly CanonicalPermissionKey[]>
> = Object.freeze({
  tenant_owner: CANONICAL_PERMISSION_KEYS,
  tenant_admin: [
    'tenant.read', 'tenant.settings.manage',
    'memberships.read', 'memberships.manage',
    'roles.read', 'roles.manage',
    'audit_logs.read', 'audit_logs.write',
    'events.read', 'events.write',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write',
    'knowledge.read', 'knowledge.manage',
  ],
  sales_manager: [
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write', 'knowledge.read',
    'knowledge.manage', 'campaigns.approve', 'audit_logs.write', 'events.read', 'events.write',
  ],
  operations_manager: [
    'tenant.read', 'memberships.read', 'roles.read',
    'audit_logs.read', 'audit_logs.write', 'events.read', 'events.write',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write', 'knowledge.read', 'knowledge.manage',
  ],
  support_agent: [
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write', 'knowledge.read',
    'audit_logs.write', 'events.write',
  ],
  sales_agent: [
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write', 'knowledge.read',
    'audit_logs.write', 'events.write',
  ],
  ai_supervisor: [
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'conversations.write',
    'tickets.read', 'tickets.write', 'knowledge.read',
    'knowledge.manage', 'audit_logs.read', 'audit_logs.write', 'events.read',
  ],
  marketer: [
    'tenant.read', 'knowledge.read', 'events.read', 'campaigns.approve',
  ],
  viewer: [
    'tenant.read', 'memberships.read', 'roles.read',
    'conversations.read', 'tickets.read', 'knowledge.read',
  ],
});

export const SYSTEM_ROLE_LABELS_FA: Readonly<Record<SystemRoleSlug, string>> = Object.freeze({
  tenant_owner: 'مالک مستأجر',
  tenant_admin: 'مدیر سیستم مستأجر',
  sales_manager: 'مدیر فروش',
  operations_manager: 'مدیر عملیات',
  support_agent: 'کارشناس پشتیبانی و فروش',
  sales_agent: 'کارشناس فروش',
  ai_supervisor: 'ناظر هوش مصنوعی و دانش',
  marketer: 'کارشناس بازاریابی',
  viewer: 'مشاهده‌گر',
});

/** Exact row shape for public.tenants. */
export interface TenantRecord {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  plan_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Exact row shape for public.tenant_settings. */
export interface TenantSettingsRecord {
  tenant_id: string;
  locale: string;
  timezone: string;
  support_policy: Record<string, unknown>;
  settings_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/** Exact row shape for public.app_users. */
export interface AppUserRecord {
  id: string;
  firebase_uid: FirebaseUid;
  email: string | null;
  display_name: string;
  avatar_path: string | null;
  status: AppUserStatus;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
}

/** Exact row shape for public.roles. */
export interface RoleRecord {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  created_at: string;
}

/** Exact row shape for public.memberships. */
export interface MembershipRecord {
  id: string;
  tenant_id: string;
  app_user_id: string;
  role_id: string;
  status: MembershipStatus;
  created_at: string;
  updated_at: string;
}

/** Exact row shape for public.audit_logs. */
export interface AuditLogRecord {
  id: string;
  tenant_id: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  request_id: string | null;
  metadata_redacted: Record<string, unknown>;
  created_at: string;
}

/** Exact row shape for public.events. */
export interface DomainEventRecord {
  id: string;
  tenant_id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  sequence_no: number;
  actor_type: DomainEventActorType;
  actor_id: string | null;
  correlation_id: string;
  causation_id: string | null;
  idempotency_key: string;
  payload_version: number;
  payload_json: Record<string, unknown>;
  occurred_at: string;
  recorded_at: string;
}

/** Claims retained only after Firebase ID-token cryptographic verification. */
export interface VerifiedFirebaseTokenClaims {
  sub: FirebaseUid;
  iss: string;
  aud: string;
  exp: number;
  iat: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  role?: string;
  sign_in_provider?: string;
}

/** Application DTO: all fields are derived from real tenant, role and membership rows. */
export interface ResolvedTenantMembership {
  membership_id: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_name: string;
  tenant_status: TenantStatus;
  role_id: string;
  role_slug: string;
  role_name: string;
  role_name_fa: string;
  role_description: string | null;
  role_is_system: boolean;
  membership_status: MembershipStatus;
  created_at: string;
  permissions: CanonicalPermissionKey[];
}

export interface AuthenticatedTenantContext {
  requestId: string;
  tokenClaims: VerifiedFirebaseTokenClaims;
  user: AppUserRecord;
  activeMembership: ResolvedTenantMembership;
  allActiveMemberships: ResolvedTenantMembership[];
}
