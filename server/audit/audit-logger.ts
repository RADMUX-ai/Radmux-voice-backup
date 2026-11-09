/**
 * Server-side audit redaction and builder.
 * Key/value checks mirror public.jsonb_contains_sensitive_keys(JSONB) in U0-1.
 */

import type { AuditActorType, AuditLogRecord } from '../types/foundation.ts';

const FORBIDDEN_KEY_PATTERN =
  /(^|_|-)(password|passwd|pwd|secret|private_key|service_role|service_role_key|api_key|apikey|access_token|refresh_token|id_token|firebase_token|jwt|bearer|authorization|cookie|set_cookie|client_secret|session_encryption_key|cron_secret|job_signing_secret)($|_|-)/i;

const BEARER_VALUE_PATTERN = /^\s*Bearer\s+[A-Za-z0-9_\-.=]+\s*$/i;
const JWT_VALUE_PATTERN = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;
const PRIVATE_KEY_VALUE_PATTERN = /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/;
const GOOGLE_API_KEY_PATTERN = /^AIza[0-9A-Za-z_-]{35}$/;
const SUPABASE_SECRET_PATTERN = /^sb_secret_[0-9A-Za-z_-]+$/;

export const REDACTED_PLACEHOLDER = '[REDACTED_SENSITIVE_VALUE]';

function isSensitiveString(value: string): boolean {
  return BEARER_VALUE_PATTERN.test(value)
    || JWT_VALUE_PATTERN.test(value)
    || PRIVATE_KEY_VALUE_PATTERN.test(value)
    || GOOGLE_API_KEY_PATTERN.test(value)
    || SUPABASE_SECRET_PATTERN.test(value);
}

/** Mirrors the recursive SQL check, including scalar values nested in arrays. */
export function containsSensitiveKeys(payload: unknown): boolean {
  if (typeof payload === 'string') return isSensitiveString(payload);
  if (payload === null || payload === undefined || typeof payload !== 'object') return false;

  if (Array.isArray(payload)) return payload.some((element) => containsSensitiveKeys(element));

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) return true;
    if (containsSensitiveKeys(value)) return true;
  }
  return false;
}

export function redactSensitiveMetadata(
  input: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return sanitizeObject(input);
}

function sanitizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return isSensitiveString(value) ? REDACTED_PLACEHOLDER : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item));
  if (typeof value === 'object') return sanitizeObject(value as Record<string, unknown>);
  return String(value);
}

function sanitizeObject(input: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  let redactedIndex = 0;

  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (FORBIDDEN_KEY_PATTERN.test(rawKey)) {
      do {
        redactedIndex += 1;
      } while (Object.prototype.hasOwnProperty.call(output, `redacted_field_${redactedIndex}`));
      output[`redacted_field_${redactedIndex}`] = REDACTED_PLACEHOLDER;
      continue;
    }
    output[rawKey] = sanitizeValue(rawValue);
  }
  return output;
}

export interface CreateAuditLogInput {
  tenantId: string;
  actorId?: string | null;
  actorType: AuditActorType;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
  now?: Date;
}

export interface AuditLogSinkPort {
  appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord>;
}

export function buildAuditLogRecord(input: CreateAuditLogInput): AuditLogRecord {
  const action = input.action.trim();
  const resourceType = input.resourceType.trim();
  const resourceId = input.resourceId?.trim() || null;
  const requestId = input.requestId?.trim() || null;

  if (!input.tenantId || input.tenantId.trim().length === 0) {
    throw new Error('AUDIT_LOG_INVALID_TENANT_ID: tenantId is required.');
  }
  if (action.length === 0 || action.length > 150) {
    throw new Error('AUDIT_LOG_INVALID_ACTION: action must be 1..150 characters.');
  }
  if (resourceType.length === 0 || resourceType.length > 120) {
    throw new Error('AUDIT_LOG_INVALID_RESOURCE_TYPE: resourceType must be 1..120 characters.');
  }
  if (resourceId !== null && resourceId.length > 255) {
    throw new Error('AUDIT_LOG_INVALID_RESOURCE_ID: resourceId must be at most 255 characters.');
  }
  if (requestId !== null && requestId.length > 128) {
    throw new Error('AUDIT_LOG_INVALID_REQUEST_ID: requestId must be at most 128 characters.');
  }
  if (input.actorId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.actorId)) {
    throw new Error('AUDIT_LOG_INVALID_ACTOR_ID: actorId must be a UUID or null.');
  }

  const metadataRedacted = redactSensitiveMetadata(input.metadata);
  if (containsSensitiveKeys(metadataRedacted)) {
    throw new Error('AUDIT_LOG_SENSITIVE_METADATA_REJECTED: redaction did not satisfy SQL constraints.');
  }

  return {
    id: globalThis.crypto.randomUUID(),
    tenant_id: input.tenantId,
    actor_type: input.actorType,
    actor_id: input.actorId ?? null,
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    request_id: requestId,
    metadata_redacted: metadataRedacted,
    created_at: (input.now ?? new Date()).toISOString(),
  };
}
