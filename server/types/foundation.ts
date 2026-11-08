/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Canonical Foundation Domain Types & RBAC Contracts
 *
 * Aligned with:
 * - supabase/migrations/0001_phase0_foundation_rbac_events.sql (U0-1 Remediated)
 * - 05_DATABASE_DATA_MODEL_FA.md (§2.1, §2.6)
 * - 20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md (§2, §3, §4)
 * - ADR-0001, ADR-0002, ADR-0003, ADR-0004, ADR-0005
 */

export type TenantStatus = 'active' | 'suspended' | 'archived';

export type AppUserStatus = 'active' | 'invited' | 'suspended' | 'disabled';

export type MembershipStatus = 'active' | 'invited' | 'suspended' | 'revoked';

export type AuditActorType = 'user' | 'system' | 'ai_agent' | 'service_role';

export type DomainEventProducerType = 'user' | 'system' | 'ai_agent' | 'cron' | 'webhook';

/**
 * Opaque Firebase Authentication UID (`auth.jwt()->>'sub'`).
 * MANDATORY INVARIANT (ADR-0001 / ADR-0005 / U0-1):
 * - Always treated as an opaque TEXT identifier (1..128 chars).
 * - NEVER cast to or validated as a PostgreSQL UUID.
 */
export type FirebaseUid = string;

/**
 * Canonical system role slugs seeded in U0-1 (`0001_phase0_foundation_rbac_events.sql`).
 */
export type SystemRoleSlug =
  | 'tenant_owner'
  | 'tenant_admin'
  | 'sales_manager'
  | 'support_agent'
  | 'ai_supervisor'
  | 'viewer';

/**
 * Canonical 17 permission keys seeded in U0-1 (`0001_phase0_foundation_rbac_events.sql`).
 */
export type CanonicalPermissionKey =
  | 'tenant.read'
  | 'tenant.manage'
  | 'tenant.settings.manage'
  | 'users.read'
  | 'users.manage'
  | 'roles.read'
  | 'roles.manage'
  | 'audit_logs.read'
  | 'events.read'
  | 'events.write'
  | 'customers.read'
  | 'customers.write'
  | 'conversations.read'
  | 'conversations.write'
  | 'tickets.read'
  | 'tickets.write'
  | 'knowledge.read'
  | 'knowledge.manage';

export const CANONICAL_PERMISSION_KEYS: readonly CanonicalPermissionKey[] = Object.freeze([
  'tenant.read',
  'tenant.manage',
  'tenant.settings.manage',
  'users.read',
  'users.manage',
  'roles.read',
  'roles.manage',
  'audit_logs.read',
  'events.read',
  'events.write',
  'customers.read',
  'customers.write',
  'conversations.read',
  'conversations.write',
  'tickets.read',
  'tickets.write',
  'knowledge.read',
]);

export const SYSTEM_ROLE_HIERARCHY: Readonly<Record<SystemRoleSlug, number>> = Object.freeze({
  tenant_owner: 100,
  tenant_admin: 80,
  sales_manager: 60,
  ai_supervisor: 50,
  support_agent: 40,
  viewer: 10,
});

export const SYSTEM_ROLE_PERMISSIONS: Readonly<
  Record<SystemRoleSlug, readonly CanonicalPermissionKey[]>
> = Object.freeze({
  tenant_owner: CANONICAL_PERMISSION_KEYS,
  tenant_admin: [
    'tenant.read',
    'tenant.settings.manage',
    'users.read',
    'users.manage',
    'roles.read',
    'audit_logs.read',
    'events.read',
    'events.write',
    'customers.read',
    'customers.write',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  sales_manager: [
    'tenant.read',
    'users.read',
    'roles.read',
    'events.read',
    'events.write',
    'customers.read',
    'customers.write',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
  ],
  support_agent: [
    'tenant.read',
    'roles.read',
    'events.read',
    'events.write',
    'customers.read',
    'customers.write',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
  ],
  ai_supervisor: [
    'tenant.read',
    'roles.read',
    'audit_logs.read',
    'events.read',
    'customers.read',
    'conversations.read',
    'tickets.read',
    'knowledge.read',
    'knowledge.manage',
  ],
  viewer: [
    'tenant.read',
    'roles.read',
    'customers.read',
    'conversations.read',
    'tickets.read',
    'knowledge.read',
  ],
});

/**
 * Canonical `public.tenants` row (`U0-1` Table 1).
 */
export interface TenantRecord {
  id: string;
  slug: string;
  display_name_fa: string;
  display_name_en: string | null;
  status: TenantStatus;
  default_locale: string;
  timezone: string;
  created_at: string;
  updated_at: string;
}

/**
 * Canonical `public.tenant_settings` row (`U0-1` Table 2).
 */
export interface TenantSettingsRecord {
  id: string;
  tenant_id: string;
  ai_text_enabled: boolean;
  ai_voice_enabled: boolean;
  price_disclosure_mode: 'strict_policy_controlled' | 'disabled' | 'catalog_only';
  support_hours_json: Record<string, unknown>;
  escalation_policy_json: Record<string, unknown>;
  feature_flags_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/**
 * Canonical `public.app_users` row (`U0-1` Table 3).
 * Maps internal UUID (`id`) to opaque TEXT `firebase_uid`.
 */
export interface AppUserRecord {
  id: string;
  firebase_uid: FirebaseUid;
  email: string | null;
  email_verified: boolean;
  display_name: string | null;
  avatar_url: string | null;
  locale: string;
  status: AppUserStatus;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Canonical `public.roles` row (`U0-1` Table 4).
 */
export interface RoleRecord {
  id: string;
  tenant_id: string;
  slug: string;
  name_fa: string;
  name_en: string;
  description: string | null;
  is_system: boolean;
  hierarchy_level: number;
  created_at: string;
  updated_at: string;
}

/**
 * Canonical `public.memberships` row (`U0-1` Table 7).
 */
export interface MembershipRecord {
  id: string;
  tenant_id: string;
  user_id: string;
  role_id: string;
  status: MembershipStatus;
  is_default: boolean;
  invited_by_user_id: string | null;
  joined_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Canonical `public.audit_logs` row (`U0-1` Table 8).
 */
export interface AuditLogRecord {
  id: string;
  tenant_id: string;
  actor_user_id: string | null;
  actor_firebase_uid: FirebaseUid | null;
  actor_type: AuditActorType;
  action: string;
  target_type: string;
  target_id: string | null;
  request_id: string | null;
  ip_hash: string | null;
  user_agent_summary: string | null;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

/**
 * Canonical `public.events` row (`U0-1` Table 9).
 */
export interface DomainEventRecord {
  id: string;
  tenant_id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  actor_user_id: string | null;
  producer_type: DomainEventProducerType;
  correlation_id: string | null;
  causation_id: string | null;
  idempotency_key: string | null;
  schema_version: number;
  payload_json: Record<string, unknown>;
  occurred_at: string;
  created_at: string;
}

/**
 * Verified Firebase ID Token claims after cryptographic & semantic checks.
 */
export interface VerifiedFirebaseTokenClaims {
  /** Opaque TEXT Firebase UID (`sub` claim, 1..128 chars, never cast to UUID). */
  sub: FirebaseUid;
  /** Issuer (`https://securetoken.google.com/<projectId>`). */
  iss: string;
  /** Audience (`<projectId>`). */
  aud: string;
  /** Expiration time (Unix seconds). */
  exp: number;
  /** Issued-at time (Unix seconds). */
  iat: number;
  /** Authentication time (Unix seconds, optional in some test tokens). */
  auth_time?: number;
  /** Optional email claim from Firebase Auth. */
  email?: string;
  /** Optional email_verified boolean from Firebase Auth. */
  email_verified?: boolean;
  /** Optional display name from Firebase Auth. */
  name?: string;
  /** Optional profile picture URL from Firebase Auth. */
  picture?: string;
  /** Supabase Third-Party Auth bridge claim (`authenticated`). */
  role?: string;
  /** Sign-in provider (`password`, `google.com`, `custom`, etc.). */
  sign_in_provider?: string;
}

/**
 * Resolved tenant membership summary with role & permissions.
 */
export interface ResolvedTenantMembership {
  membership_id: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_display_name_fa: string;
  tenant_display_name_en: string | null;
  tenant_status: TenantStatus;
  role_id: string;
  role_slug: string;
  role_name_fa: string;
  role_name_en: string;
  hierarchy_level: number;
  is_default: boolean;
  membership_status: MembershipStatus;
  permissions: CanonicalPermissionKey[];
}

/**
 * Authenticated user + resolved tenant context (`ADR-0005`).
 */
export interface AuthenticatedTenantContext {
  requestId: string;
  tokenClaims: VerifiedFirebaseTokenClaims;
  user: AppUserRecord;
  activeMembership: ResolvedTenantMembership;
  allActiveMemberships: ResolvedTenantMembership[];
}
