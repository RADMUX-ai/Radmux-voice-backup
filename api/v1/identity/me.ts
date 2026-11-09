/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Route: GET /api/v1/identity/me
 * Runtime: Stateless Vercel Node.js Serverless Function
 *
 * Lifecycle (`20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` §3 & ADR-0005):
 * 1. Enforce HTTP method (`GET` only; `405` with `Allow: GET` otherwise).
 * 2. Verify optional App Check header when enforcement is enabled.
 * 3. Extract and cryptographically verify Firebase ID Token (`Authorization: Bearer <token>`).
 * 4. Resolve internal `public.app_users` record and active `public.memberships`.
 * 5. If `x-tenant-id` / `x-tenant-slug` (or `?tenantId=` / `?tenantSlug=`) is supplied,
 *    verify active membership in that tenant and require `tenant.read` permission (`403` on
 *    cross-tenant or unauthorized access).
 * 6. Return verified user profile, active tenant context, role, and granted permissions.
 */

import {
  TenantAuthorizationError,
  requireTenantPermission,
  resolveAuthenticatedIdentity,
  resolveTenantContext,
} from '../../../server/auth/authorize-tenant.ts';
import {
  FirebaseAuthConfigError,
  type JwksProviderPort,
  type ServerEnvironmentMap,
} from '../../../server/auth/firebase-admin.ts';
import {
  AppCheckConfigError,
  AppCheckVerificationError,
  verifyAppCheckHeader,
} from '../../../server/auth/verify-app-check.ts';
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
import type { IdentityApiErrorPayload, NodeResponseLike } from './bootstrap.ts';

export interface IdentityMeSuccessPayload {
  ok: true;
  service: 'radmux-support-os';
  requestId: string;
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
  activeTenant: ResolvedTenantMembership | null;
  memberships: ResolvedTenantMembership[];
  timestamp: string;
}

export type IdentityMePayload = IdentityMeSuccessPayload | IdentityApiErrorPayload;

export interface IdentityMeHttpOutcome {
  statusCode: 200 | 401 | 403 | 405 | 503;
  headers: Record<string, string>;
  body: IdentityMePayload;
}

export interface EvaluateIdentityMeRequestInput {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  requestId?: string;
  now?: Date;
  env?: ServerEnvironmentMap;
  jwksProvider?: JwksProviderPort;
  repository?: FoundationRepositoryPort;
}

const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
});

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

function parseQueryParams(rawUrl: string | undefined): {
  tenantId?: string;
  tenantSlug?: string;
} {
  if (!rawUrl || !rawUrl.includes('?')) {
    return {};
  }
  const queryString = rawUrl.slice(rawUrl.indexOf('?') + 1);
  const params = new URLSearchParams(queryString);
  const tenantId = params.get('tenantId') ?? params.get('tenant_id') ?? undefined;
  const tenantSlug = params.get('tenantSlug') ?? params.get('tenant_slug') ?? undefined;
  return { tenantId, tenantSlug };
}

export async function evaluateIdentityMeRequest(
  input: EvaluateIdentityMeRequestInput,
): Promise<IdentityMeHttpOutcome> {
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
  if (normalizedMethod !== 'GET') {
    return {
      statusCode: 405,
      headers: {
        ...headers,
        Allow: 'GET',
      },
      body: {
        ok: false,
        service: 'radmux-support-os',
        requestId,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: 'Only GET is supported on /api/v1/identity/me.',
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
      requireAuthenticatedRoleClaim: true,
    });

    const repository =
      input.repository ?? new SupabaseAdminRestRepository(input.env);

    const query = parseQueryParams(input.url);
    const requestedTenantId =
      getHeaderCaseInsensitive(input.headers, 'x-tenant-id') ?? query.tenantId ?? null;
    const requestedTenantSlug =
      getHeaderCaseInsensitive(input.headers, 'x-tenant-slug') ?? query.tenantSlug ?? null;

    if (requestedTenantId || requestedTenantSlug) {
      const tenantContext = await resolveTenantContext({
        requestId,
        tokenClaims: verifiedClaims,
        repository,
        requestedTenantId,
        requestedTenantSlug,
      });

      requireTenantPermission(tenantContext, 'tenant.read');

      return {
        statusCode: 200,
        headers,
        body: {
          ok: true,
          service: 'radmux-support-os',
          requestId,
          user: {
            id: tenantContext.user.id,
            firebaseUid: tenantContext.user.firebase_uid,
            email: tenantContext.user.email,
            emailVerified: Boolean(verifiedClaims.email_verified),
            displayName: tenantContext.user.display_name,
            avatarPath: tenantContext.user.avatar_path,
            avatarUrl: verifiedClaims.picture ?? null,
            status: tenantContext.user.status,
            lastSeenAt: tenantContext.user.last_seen_at,
          },
          activeTenant: tenantContext.activeMembership,
          memberships: tenantContext.allActiveMemberships,
          timestamp: now.toISOString(),
        },
      };
    }

    const { user, memberships } = await resolveAuthenticatedIdentity({
      tokenClaims: verifiedClaims,
      repository,
    });

    const defaultTenant = memberships[0] ?? null; // oldest active membership; U0-1 has no default flag.

    return {
      statusCode: 200,
      headers,
      body: {
        ok: true,
        service: 'radmux-support-os',
        requestId,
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
        activeTenant: defaultTenant,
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

    if (err instanceof TenantAuthorizationError) {
      return {
        statusCode: 403,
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
      err instanceof AppCheckConfigError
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

    return {
      statusCode: 503,
      headers,
      body: {
        ok: false,
        service: 'radmux-support-os',
        requestId,
        error: {
          code: 'IDENTITY_ME_UNAVAILABLE',
          message: 'Identity service encountered an unexpected upstream error.',
        },
        timestamp: now.toISOString(),
      },
    };
  }
}

export interface NodeGetRequestLike {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
}

export default async function handler(
  req: NodeGetRequestLike,
  res: NodeResponseLike,
): Promise<void> {
  const outcome = await evaluateIdentityMeRequest({
    method: req?.method,
    url: req?.url,
    headers: req?.headers,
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
