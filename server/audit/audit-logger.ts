/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Server-Side Audit Logger & Recursive Sensitive-Key Redaction Guard
 *
 * Aligned with:
 * - supabase/migrations/0001_phase0_foundation_rbac_events.sql (`public.jsonb_contains_sensitive_keys`)
 * - 05_DATABASE_DATA_MODEL_FA.md (§2.1 `audit_logs`, §2.6 `events`)
 * - U0-1 Remediation Finding A (safe recursive traversal across scalar, object, array, and mixed nested JSON)
 */

import type {
  AuditActorType,
  AuditLogRecord,
  FirebaseUid,
} from '../types/foundation.ts';

const FORBIDDEN_KEY_PATTERN =
  /(password|passwd|secret|private_key|service_role|api_key|apikey|access_token|refresh_token|id_token|authorization|bearer|cookie|set_cookie|session_encryption_key|cron_secret|job_signing_secret|client_secret)/i;

const FORBIDDEN_SECRET_VALUE_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|^Bearer\s+[A-Za-z0-9\-._~+/]+=*$|^AIza[0-9A-Za-z\-_]{20,}|^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;

export const REDACTED_PLACEHOLDER = '[REDACTED_SENSITIVE_VALUE]';

/**
 * Mirrors `public.jsonb_contains_sensitive_keys(p_payload JSONB)` from U0-1 migration.
 * Safely traverses null, boolean, number, string, array, nested object, and mixed nested arrays
 * without throwing on scalar elements.
 */
export function containsSensitiveKeys(payload: unknown): boolean {
  if (payload === null || payload === undefined) {
    return false;
  }

  if (typeof payload === 'string') {
    return FORBIDDEN_SECRET_VALUE_PATTERN.test(payload);
  }

  if (typeof payload !== 'object') {
    return false;
  }

  if (Array.isArray(payload)) {
    for (const element of payload) {
      if (containsSensitiveKeys(element)) {
        return true;
      }
    }
    return false;
  }

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) {
      return true;
    }
    if (typeof value === 'string' && FORBIDDEN_SECRET_VALUE_PATTERN.test(value)) {
      return true;
    }
    if (value !== null && typeof value === 'object' && containsSensitiveKeys(value)) {
      return true;
    }
  }

  return false;
}

/**
 * Recursively sanitizes a JSON-compatible object or value so that any forbidden key
 * or raw secret/token string is replaced with `[REDACTED_SENSITIVE_VALUE]` before
 * persistence into `audit_logs.metadata_json` or `events.payload_json`.
 *
 * Notice that in `U0-1`, `audit_logs` has a CHECK constraint:
 * `NOT public.jsonb_contains_sensitive_keys(metadata_json)`
 * which rejects forbidden key names as well as raw secret values. Therefore, when a key name
 * matches `FORBIDDEN_KEY_PATTERN`, we rename the key to `redacted_<sanitized_index>` so the
 * resulting JSONB is 100% compliant with the database CHECK constraint!
 */
export function redactSensitiveMetadata(
  input: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }

  return sanitizeObject(input);
}

function sanitizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string') {
    if (FORBIDDEN_SECRET_VALUE_PATTERN.test(value)) {
      return REDACTED_PLACEHOLDER;
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }

  if (typeof value === 'object') {
    return sanitizeObject(value as Record<string, unknown>);
  }

  return String(value);
}

function sanitizeObject(obj: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  let redactedCount = 0;

  for (const [rawKey, rawVal] of Object.entries(obj)) {
    if (FORBIDDEN_KEY_PATTERN.test(rawKey)) {
      redactedCount += 1;
      output[`redacted_field_${redactedCount}`] = REDACTED_PLACEHOLDER;
      continue;
    }
    output[rawKey] = sanitizeValue(rawVal);
  }

  return output;
}

export interface CreateAuditLogInput {
  tenantId: string;
  actorUserId?: string | null;
  actorFirebaseUid?: FirebaseUid | null;
  actorType: AuditActorType;
  action: string;
  targetType: string;
  targetId?: string | null;
  requestId?: string | null;
  ipHash?: string | null;
  userAgentSummary?: string | null;
  metadata?: Record<string, unknown>;
  now?: Date;
}

export interface AuditLogSinkPort {
  appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord>;
}

/**
 * Constructs a validated, secret-free `AuditLogRecord` ready for append-only persistence.
 */
export function buildAuditLogRecord(input: CreateAuditLogInput): AuditLogRecord {
  const action = input.action.trim();
  const targetType = input.targetType.trim();

  if (!input.tenantId || input.tenantId.trim().length === 0) {
    throw new Error('AUDIT_LOG_INVALID_TENANT_ID: tenantId is required.');
  }
  if (action.length === 0 || action.length > 120) {
    throw new Error('AUDIT_LOG_INVALID_ACTION: action must be 1..120 characters.');
  }
  if (targetType.length === 0 || targetType.length > 80) {
    throw new Error('AUDIT_LOG_INVALID_TARGET_TYPE: targetType must be 1..80 characters.');
  }
  if (
    input.actorFirebaseUid !== undefined &&
    input.actorFirebaseUid !== null &&
    (input.actorFirebaseUid.trim().length === 0 || input.actorFirebaseUid.length > 128)
  ) {
    throw new Error(
      'AUDIT_LOG_INVALID_FIREBASE_UID: actorFirebaseUid must be 1..128 characters when provided.',
    );
  }

  const sanitizedMetadata = redactSensitiveMetadata(input.metadata);
  if (containsSensitiveKeys(sanitizedMetadata)) {
    throw new Error(
      'AUDIT_LOG_SENSITIVE_METADATA_REJECTED: metadata still contains forbidden sensitive keys or values.',
    );
  }

  const createdAt = (input.now ?? new Date()).toISOString();

  return {
    id: globalThis.crypto.randomUUID(),
    tenant_id: input.tenantId,
    actor_user_id: input.actorUserId ?? null,
    actor_firebase_uid: input.actorFirebaseUid ?? null,
    actor_type: input.actorType,
    action,
    target_type: targetType,
    target_id: input.targetId ?? null,
    request_id: input.requestId ?? null,
    ip_hash: input.ipHash ?? null,
    user_agent_summary: input.userAgentSummary
      ? input.userAgentSummary.slice(0, 256)
      : null,
    metadata_json: sanitizedMetadata,
    created_at: createdAt,
  };
}
