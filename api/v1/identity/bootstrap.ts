/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Route: POST /api/v1/identity/bootstrap
 * Runtime: Stateless Vercel Node.js Serverless Function
 *
 * Lifecycle (`20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` §3):
 * 1. Enforce HTTP method (`POST` only; `405` with `Allow: POST` otherwise).
 * 2. Verify optional App Check header when enforcement is enabled.
 * 3. Extract and cryptographically verify Firebase ID Token (`Authorization: Bearer <token>`).
 * 4. Reject any client body attempting to spoof `firebase_uid`, `id`, `status`, `tenant_id`,
 *    `role`, or `permissions` (`403 CLIENT_IDENTITY_SPOOFING_REJECTED`, ADR-0005).
 * 5. Upsert/synchronize internal `public.app_users` record keyed by opaque TEXT `firebase_uid`.
 * 6. Load active tenant memberships and permissions from `public.memberships`.
 * 7. Record redacted `public.audit_logs` entry (`identity.bootstrap`) for active tenant(s).
 * 8. Return sanitized identity & tenant membership payload with `X-Request-Id`.
 */

import { buildAuditLogRecord } from '../../../server/audit/audit-logger.ts';
import {
  FirebaseAuthConfigError,
  buildSupabaseBridgeCustomClaims,
  type JwksProviderPort,
  type ServerEnvironmentMap,
} from '../../../server/auth/firebase-admin.ts';
import {
  AppCheckConfigError,
  AppCheckVerificationError,
  verifyAppCheckHeader,
} from '../../../server/auth/verify-app-check.ts';
import {
  FirebaseCustomClaimsConfigError,
  FirebaseCustomClaimsProvisioningError,
  FirebaseCustomClaimsRefreshRequiredError,
  getFirebaseCustomClaimsProvisioner,
  type FirebaseCustomClaimsProvisionerPort,
} from '../../../server/auth/firebase-custom-claims.ts';
import {
  FirebaseTokenVerificationError,
  extractBearerToken,
  verifyFirebaseIdToken,
} from '../../../server/auth/verify-token.ts';
import {
  type FoundationRepositoryPort,
  SupabaseAdminRestRepository,
  SupabaseConfigError,
} from '../../../server/supabase/admin-client.ts';
import type {
  AppUserStatus,
  FirebaseUid,
  ResolvedTenantMembership,
} from '../../../server/types/foundation.ts';

export interface IdentityBootstrapSuccessPayload {
  ok: true;
  service: 'radmux-support-os';
  requestId: string;
  bootstrapped: true;
  created: boolean;
  supabaseBridgeClaims: {
    role: 'authenticated';
  };
  user: {
    id: string;
    firebaseUid: FirebaseUid;
    email: string | null;
    emailVerified: boolean;
    displayName: string;
    avatarPath: string | null;
    avatarUrl: string | null;
    status: AppUserStatus;
    lastSeenAt: string | null;
  };
  memberships: ResolvedTenantMembership[];
  timestamp: string;
}

export interface IdentityApiErrorPayload {
  ok: false;
  service: 'radmux-support-os';
  requestId: string;
  error: {
    code: string;
    message: string;
  };
  timestamp: string;
}

export type IdentityBootstrapPayload =
  | IdentityBootstrapSuccessPayload
  | IdentityApiErrorPayload;

export interface IdentityBootstrapHttpOutcome {
  statusCode: 200 | 400 | 401 | 403 | 405 | 409 | 503;
  headers: Record<string, string>;
  body: IdentityBootstrapPayload;
}

export interface EvaluateBootstrapRequestInput {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  requestId?: string;
  now?: Date;
  env?: ServerEnvironmentMap;
  jwksProvider?: JwksProviderPort;
  customClaimsProvisioner?: FirebaseCustomClaimsProvisionerPort;
  repository?: FoundationRepositoryPort;
}

const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
});

const FORBIDDEN_BOOTSTRAP_BODY_KEYS = new Set([
  'id',
  'user_id',
  'userid',
  'firebase_uid',
  'firebaseuid',
  'uid',
  'sub',
  'status',
  'tenant_id',
  'tenantid',
  'role',
  'role_id',
  'roleid',
  'permissions',
  'is_owner',
  'hierarchy_level',
]);

function getHeaderCaseInsensitive(
  headers: Record<string, string | string[] | undefined> | undefined,
  targetName: string,
): string | undefined {
  if (!headers) {
    return undefined;
  }
  const lower = targetName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      if (Array.isArray(value)) {
        return value[0];
      }
      return value;
    }
  }
  return undefined;
}

function validateBootstrapBody(rawBody: unknown): {
  displayName?: string;
} {
  if (rawBody === undefined || rawBody === null || rawBody === '') {
    return {};
  }

  let parsed: unknown = rawBody;
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (trimmed.length === 0) {
      return {};
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const err = new Error('Request body must be valid JSON.');
      (err as { code?: string; statusCode?: number }).code = 'INVALID_JSON_BODY';
      (err as { code?: string; statusCode?: number }).statusCode = 400;
      throw err;
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    const err = new Error('Request body must be a JSON object.');
    (err as { code?: string; statusCode?: number }).code = 'INVALID_JSON_BODY';
    (err as { code?: string; statusCode?: number }).statusCode = 400;
    throw err;
  }

  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_BOOTSTRAP_BODY_KEYS.has(key.toLowerCase())) {
      const err = new Error(
        `Client body may not supply protected identity/privilege field "${key}" (ADR-0005).`,
      );
      (err as { code?: string; statusCode?: number }).code =
        'CLIENT_IDENTITY_SPOOFING_REJECTED';
      (err as { code?: string; statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  let displayName: string | undefined;
  if (record.displayName !== undefined) {
    if (
      typeof record.displayName !== 'string' ||
      record.displayName.trim().length === 0 ||
      record.displayName.trim().length > 120
    ) {
      const err = new Error('displayName must be a string between 1 and 120 characters.');
      (err as { code?: string; statusCode?: number }).code = 'INVALID_DISPLAY_NAME';
      (err as { code?: string; statusCode?: number }).statusCode = 400;
      throw err;
    }
    displayName = record.displayName.trim();
  }

  return { displayName };
}

export async function evaluateBootstrapRequest(
  input: EvaluateBootstrapRequestInput,
): Promise<IdentityBootstrapHttpOutcome> {
  const now = input.now ?? new Date();
  const requestId =
    input.requestId ||
    getHeaderCaseInsensitive(input.headers, 'x-request-id') ||
    globalThis.crypto.randomUUID();

  const headers: Record<string, string> = {
    ...BASE_SECURITY_HEADERS,
    'X-Request-Id': requestId,
  };

  const normalizedMethod = (input.method ?? 'GET').toUpperCase().trim();
  if (normalizedMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: {
        ...headers,
        Allow: 'POST',
      },
      body: {
        ok: false,
        service: 'radmux-support-os',
        requestId,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: 'Only POST is supported on /api/v1/identity/bootstrap.',
        },
        timestamp: now.toISOString(),
      },
    };
  }

  try {
    await verifyAppCheckHeader(
      getHeaderCaseInsensitive(input.headers, 'x-firebase-appcheck'),
      input.env,
    );

    const authHeader = getHeaderCaseInsensitive(input.headers, 'authorization');
    const rawToken = extractBearerToken(authHeader);
    const verifiedClaims = await verifyFirebaseIdToken(rawToken, {
      env: input.env,
      jwksProvider: input.jwksProvider,
      now,
    });

    if (verifiedClaims.role !== 'authenticated') {
      if (verifiedClaims.role !== undefined) {
        throw new FirebaseTokenVerificationError(
          'TOKEN_INVALID_ROLE_CLAIM',
          'Firebase custom claim role must equal "authenticated" for Supabase access.',
        );
      }
      const claimsProvisioner =
        input.customClaimsProvisioner ?? getFirebaseCustomClaimsProvisioner(input.env);
      await claimsProvisioner.ensureSupabaseBridgeClaim(verifiedClaims.sub);
      throw new FirebaseCustomClaimsRefreshRequiredError();
    }

    const sanitizedBody = validateBootstrapBody(input.body);
    const repository =
      input.repository ?? new SupabaseAdminRestRepository(input.env);

    const { user, created } = await repository.upsertAppUserOnBootstrap({
      firebaseUid: verifiedClaims.sub,
      email: verifiedClaims.email ?? null,
      displayName: verifiedClaims.name ?? sanitizedBody.displayName ?? null,
      now,
    });

    if (user.status !== 'active') {
      return {
        statusCode: 403,
        headers,
        body: {
          ok: false,
          service: 'radmux-support-os',
          requestId,
          error: {
            code: 'USER_NOT_ACTIVE',
            message: `User account status is "${user.status}". Bootstrap denied.`,
          },
          timestamp: now.toISOString(),
        },
      };
    }

    const memberships = await repository.listActiveMembershipsForUser(user.id);

    // Record tenant-scoped audit log for each active membership (or default tenant when present)
    for (const membership of memberships) {
      const auditEntry = buildAuditLogRecord({
        tenantId: membership.tenant_id,
        actorId: user.id,
        actorType: 'user',
        action: 'identity.bootstrap',
        resourceType: 'app_users',
        resourceId: user.id,
        requestId,
        metadata: {
          created,
          sign_in_provider: verifiedClaims.sign_in_provider ?? 'firebase',
          role_slug: membership.role_slug,
        },
        now,
      });
      await repository.appendAuditLog(auditEntry);
    }

    return {
      statusCode: 200,
      headers,
      body: {
        ok: true,
        service: 'radmux-support-os',
        requestId,
        bootstrapped: true,
        created,
        supabaseBridgeClaims: buildSupabaseBridgeCustomClaims(),
        user: {
          id: user.id,
          firebaseUid: user.firebase_uid,
          email: user.email,
          emailVerified: Boolean(verifiedClaims.email_verified),
          displayName: user.display_name,
          avatarPath: user.avatar_path,
          avatarUrl: verifiedClaims.picture ?? null,
          status: user.status,
          lastSeenAt: user.last_seen_at,
        },
        memberships,
        timestamp: now.toISOString(),
      },
    };
  } catch (err: unknown) {
    if (
      err instanceof FirebaseTokenVerificationError ||
      err instanceof AppCheckVerificationError
    ) {
      return {
        statusCode: 401,
        headers,
        body: {
          ok: false,
          service: 'radmux-support-os',
          requestId,
          error: {
            code: err.code,
            message: err.message,
          },
          timestamp: now.toISOString(),
        },
      };
    }

    if (
      err instanceof FirebaseAuthConfigError ||
      err instanceof SupabaseConfigError ||
      err instanceof AppCheckConfigError ||
      err instanceof FirebaseCustomClaimsConfigError ||
      err instanceof FirebaseCustomClaimsProvisioningError
    ) {
      return {
        statusCode: 503,
        headers,
        body: {
          ok: false,
          service: 'radmux-support-os',
          requestId,
          error: {
            code: err.code,
            message: err.message,
          },
          timestamp: now.toISOString(),
        },
      };
    }

    const customCode = (err as { code?: string })?.code;
    const customStatus = (err as { statusCode?: number })?.statusCode;
    if (err instanceof FirebaseCustomClaimsRefreshRequiredError) {
      return {
        statusCode: 409,
        headers,
        body: {
          ok: false,
          service: 'radmux-support-os',
          requestId,
          error: {
            code: err.code,
            message: err.message,
          },
          timestamp: now.toISOString(),
        },
      };
    }

    if (customCode && (customStatus === 400 || customStatus === 403)) {
      return {
        statusCode: customStatus,
        headers,
        body: {
          ok: false,
          service: 'radmux-support-os',
          requestId,
          error: {
            code: customCode,
            message: err instanceof Error ? err.message : 'Request validation failed.',
          },
          timestamp: now.toISOString(),
        },
      };
    }

    return {
      statusCode: 503,
      headers,
      body: {
        ok: false,
        service: 'radmux-support-os',
        requestId,
        error: {
          code: 'IDENTITY_BOOTSTRAP_UNAVAILABLE',
          message: 'Identity bootstrap service encountered an unexpected upstream error.',
        },
        timestamp: now.toISOString(),
      },
    };
  }
}

export interface NodeRequestWithBodyLike {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  on?: (event: string, listener: (chunk?: unknown) => void) => void;
}

export interface NodeResponseLike {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
  end?: (chunk?: string) => void;
  status?: (code: number) => NodeResponseLike;
  json?: (body: unknown) => void;
}

async function readRequestBodyIfNeeded(req: NodeRequestWithBodyLike): Promise<unknown> {
  if (req.body !== undefined) {
    return req.body;
  }
  if (typeof req.on !== 'function') {
    return undefined;
  }
  return new Promise<string>((resolve, reject) => {
    const chunks: string[] = [];
    let totalLength = 0;
    req.on!('data', (chunk: unknown) => {
      const str = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk as Uint8Array);
      totalLength += str.length;
      if (totalLength > 16 * 1024) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(str);
    });
    req.on!('end', () => resolve(chunks.join('')));
    req.on!('error', (err: unknown) => reject(err));
  });
}

export default async function handler(
  req: NodeRequestWithBodyLike,
  res: NodeResponseLike,
): Promise<void> {
  let body: unknown;
  if ((req?.method ?? '').toUpperCase().trim() === 'POST') {
    try {
      body = await readRequestBodyIfNeeded(req);
    } catch {
      body = '__INVALID_JSON__';
    }
  }

  const outcome = await evaluateBootstrapRequest({
    method: req?.method,
    headers: req?.headers,
    body,
  });

  if (typeof res.setHeader === 'function') {
    for (const [headerName, headerValue] of Object.entries(outcome.headers)) {
      res.setHeader(headerName, headerValue);
    }
  }

  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const statusTarget = res.status(outcome.statusCode);
    if (typeof statusTarget?.json === 'function') {
      statusTarget.json(outcome.body);
    } else {
      res.json(outcome.body);
    }
    return;
  }

  res.statusCode = outcome.statusCode;
  if (typeof res.end === 'function') {
    res.end(JSON.stringify(outcome.body));
  }
}
