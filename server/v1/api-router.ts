/**
 * RADMUX V1 Unified API Router & Request Evaluator
 *
 * Remediated Security & Persistence Guarantees (R1, R2, R4, R5, R6, R7):
 *  - Cryptographically verifies Firebase ID Tokens (no `x-radmux-role` trust, no silent owner fallback)
 *  - Resolves real `app_users` + active `memberships` from `FoundationRepositoryPort` (Supabase PostgreSQL)
 *  - Gates test tokens & dev sandbox strictly behind `NODE_ENV !== 'production' && RADMUX_ENABLE_V1_SANDBOX === 'true'`
 *  - Uses trusted HTTP `Origin`/`Referer` headers (ignoring spoofable `body.originDomain`) for Widget & Portal
 *  - Supports binary PDF/DOCX/CSV/TXT/MD upload payloads in `/api/v1/knowledge/ingest`
 *  - Supports public widget session revocation (`POST /api/v1/public/widget/session/revoke`)
 *  - Awaits all persistent `V1DomainRepository` operations
 */

import { randomUUID, timingSafeEqual } from 'node:crypto';
import {
  resolveTenantContext,
  TenantAuthorizationError,
} from '../auth/authorize-tenant.ts';
import type { ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import { verifyFirebaseIdToken } from '../auth/verify-token.ts';
import { detectUnsupportedLiveBusinessDataIntent } from './ai-orchestrator.ts';
import {
  FirstOwnerProvisioningError,
  provisionInitialTenantOwner,
  type FirstOwnerProvisioningRepositoryPort,
} from '../identity/first-owner-provisioning.ts';
import { FirebaseAuthConfigError } from '../auth/firebase-admin.ts';
import { evaluateEnvironmentDiagnosticsWithProbes } from '../config/env-diagnostics.ts';
import {
  type FoundationRepositoryPort,
  SupabaseAdminRestRepository,
  SupabaseConfigError,
} from '../supabase/admin-client.ts';
import {
  assertTenantBoundary,
  DEFAULT_SANDBOX_TENANT_ID,
  getDefaultV1DomainRepository,
  isV1SandboxAllowed,
  normalizeOriginHostname,
  ROLE_PERMISSION_MATRIX,
  SupabaseV1DomainRepository,
  V1AuthError,
  type V1DomainRepository,
} from './domain-repository.ts';
import type {
  SystemRoleName,
  V1CallerContext,
  V1CustomerPortalCallerContext,
  V1Priority,
} from './types.ts';
import {
  GoogleFirebaseUserDeleter,
  runPrivacyDeletionWorkerBatch,
  SupabasePortalStorageCleaner,
  SupabasePrivacyDeletionQueueAdapter,
  type FirebaseUserDeleterPort,
  type PortalStorageCleanerPort,
  type PrivacyDeletionQueuePort,
} from './privacy-deletion-worker.ts';
import {
  runWebhookDispatcherBatch,
  SupabaseWebhookOutboxAdapter,
  type WebhookOutboxPort,
} from './webhook-dispatcher.ts';

export { V1AuthError };

/**
 * Compatibility boundary for older portal/workspace clients. PostgreSQL stores
 * the canonical value "medium"; legacy "normal" is normalized here, while
 * unknown values fail closed before reaching PostgREST.
 */
type CustomerPortalMemoryRecord =
  Awaited<ReturnType<V1DomainRepository['listCustomerPortalMemories']>>[number];

function toCustomerPortalMemoryDto(memory: CustomerPortalMemoryRecord) {
  return {
    id: memory.id,
    memoryType: memory.memoryType,
    content: memory.content,
    confidence: memory.confidence,
    sourceType: memory.sourceType,
    verificationStatus: memory.verificationStatus,
    approvalState: memory.approvalState,
    expiresAt: memory.expiresAt ?? null,
    isActive: memory.isActive,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
  };
}

function readV1Priority(value: unknown): V1Priority | undefined {
  if (value === undefined || value === null) return undefined;
  if (value === 'normal') return 'medium';
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'urgent') return value;
  throw new V1AuthError(400, 'INVALID_PRIORITY', 'مقدار اولویت گفتگو یا تیکت معتبر نیست.');
}

export interface V1ApiHttpRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Record<string, string | string[] | undefined>;
  readonly body?: unknown;
}

export interface V1ApiHttpResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}

export interface V1ApiRouterDeps {
  readonly repo?: V1DomainRepository;
  readonly foundationRepo?: FoundationRepositoryPort;
  readonly firstOwnerRepo?: FirstOwnerProvisioningRepositoryPort;
  readonly verifyToken?: typeof verifyFirebaseIdToken;
  readonly env?: ServerEnvironmentMap;
  readonly privacyWorkerDeps?: {
    readonly queue?: PrivacyDeletionQueuePort;
    readonly firebaseDeleter?: FirebaseUserDeleterPort;
    readonly storageCleaner?: PortalStorageCleanerPort;
  };
  readonly webhookWorkerDeps?: {
    readonly outbox?: WebhookOutboxPort;
    readonly fetchImpl?: typeof fetch;
  };
}

function assertFirstOwnerProvisioningAuthorized(
  req: V1ApiHttpRequest,
  env: ServerEnvironmentMap,
): void {
  const configured = (env.RADMUX_FIRST_OWNER_PROVISIONING_SECRET ?? '').trim();
  if (!configured || configured.length < 32) {
    throw new V1AuthError(
      503,
      'FIRST_OWNER_OPERATOR_SECRET_UNCONFIGURED',
      'کلید اختصاصی عملیات ایجاد مالک اولیه در محیط سرور تنظیم نشده است.',
    );
  }
  const candidate = readHeader(req.headers, 'x-radmux-first-owner-secret')?.trim() ?? '';
  if (!candidate) {
    throw new V1AuthError(
      401,
      'FIRST_OWNER_OPERATOR_UNAUTHORIZED',
      'مجوز اختصاصی عملیات ایجاد مالک اولیه ارسال نشده است.',
    );
  }
  const expectedBytes = Buffer.from(configured, 'utf8');
  const candidateBytes = Buffer.from(candidate, 'utf8');
  if (expectedBytes.length !== candidateBytes.length || !timingSafeEqual(expectedBytes, candidateBytes)) {
    throw new V1AuthError(
      401,
      'FIRST_OWNER_OPERATOR_UNAUTHORIZED',
      'مجوز اختصاصی عملیات ایجاد مالک اولیه نامعتبر است.',
    );
  }
}

export function assertInternalWorkerAuthorized(
  req: V1ApiHttpRequest,
  env: ServerEnvironmentMap,
): void {
  const configuredSecrets = [env.RADMUX_WORKER_SECRET, env.CRON_SECRET]
    .map((value) => (value ?? '').trim())
    .filter((value) => value.length >= 16);

  if (configuredSecrets.length === 0) {
    throw new V1AuthError(
      503,
      'WORKER_SECRET_UNCONFIGURED',
      'کلید امنیتی اجرای کارگر پس‌زمینه در سرور تنظیم نشده است.',
    );
  }

  const auth = readHeader(req.headers, 'authorization') ?? '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const headerSecret = readHeader(req.headers, 'x-radmux-worker-secret')?.trim() ?? '';
  const candidate = bearer || headerSecret;
  if (!candidate) {
    throw new V1AuthError(401, 'WORKER_UNAUTHORIZED', 'توکن احراز هویت کارگر پس‌زمینه ارسال نشده است.');
  }

  const candidateBytes = Buffer.from(candidate, 'utf8');
  let matched = false;
  for (const configured of configuredSecrets) {
    const expectedBytes = Buffer.from(configured, 'utf8');
    const equal =
      expectedBytes.length === candidateBytes.length &&
      timingSafeEqual(expectedBytes, candidateBytes);
    matched = matched || equal;
  }

  if (!matched) {
    throw new V1AuthError(401, 'WORKER_UNAUTHORIZED', 'توکن احراز هویت کارگر پس‌زمینه نامعتبر است.');
  }
}

const DEFAULT_JSON_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'X-Radmux-Api-Origin': 'radmux-v1-router',
};

function sanitizeIncomingRequestId(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed && /^[A-Za-z0-9_.-]{4,64}$/.test(trimmed)) {
    return trimmed;
  }
  return `rmx-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function buildPublicCorsHeaders(req: V1ApiHttpRequest): Readonly<Record<string, string>> {
  const originHeader = readHeader(req.headers, 'origin')?.trim();
  const allowOrigin =
    originHeader && originHeader.toLowerCase() !== 'null' ? originHeader : '*';
  return {
    ...DEFAULT_JSON_HEADERS,
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Radmux-Widget-Key, X-Request-Id',
    'Access-Control-Expose-Headers': 'X-Radmux-Api-Origin, X-Radmux-Request-Id',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/**
 * Shared response-finalization layer guaranteeing every JSON response from the
 * V1 router consistently carries origin, correlation ID, cache-control, and
 * nosniff headers while preserving route-specific CORS headers.
 */
export function finalizeV1JsonResponse(
  response: V1ApiHttpResponse,
  context: {
    readonly requestCorrelationId: string;
    readonly isPublicEndpoint: boolean;
    readonly req: V1ApiHttpRequest;
  },
): V1ApiHttpResponse {
  const baseHeaders = context.isPublicEndpoint
    ? buildPublicCorsHeaders(context.req)
    : DEFAULT_JSON_HEADERS;
  const mergedHeaders: Record<string, string> = {
    ...baseHeaders,
    ...response.headers,
    'X-Radmux-Api-Origin': response.headers['X-Radmux-Api-Origin'] || 'radmux-v1-router',
    'X-Radmux-Request-Id': context.requestCorrelationId,
    'Cache-Control': response.headers['Cache-Control'] || 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
  };
  return {
    ...response,
    headers: mergedHeaders,
  };
}

function readHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function parseJsonBody(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'object' && !Buffer.isBuffer(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new V1AuthError(400, 'INVALID_JSON_BODY', 'ساختار JSON بدنه درخواست معتبر نیست.');
  }
}

function extractTrustedOriginHostname(req: V1ApiHttpRequest): string {
  const originHeader = readHeader(req.headers, 'origin')?.trim();
  if (originHeader && originHeader.toLowerCase() !== 'null') {
    const host = normalizeOriginHostname(originHeader);
    if (host) return host;
  }
  const refererHeader = readHeader(req.headers, 'referer')?.trim();
  if (refererHeader) {
    const host = normalizeOriginHostname(refererHeader);
    if (host) return host;
  }
  return '';
}

function extractClientIp(req: V1ApiHttpRequest): string | undefined {
  const forwardedFor = readHeader(req.headers, 'x-forwarded-for');
  if (forwardedFor) {
    const firstHop = forwardedFor.split(',')[0]?.trim();
    if (firstHop) return firstHop;
  }
  const realIp = readHeader(req.headers, 'x-real-ip')?.trim();
  return realIp || undefined;
}

const BUSINESS_REGISTRATION_RATE_WINDOW_MS = 10 * 60_000;
const BUSINESS_REGISTRATION_MAX_ATTEMPTS = 8;
const businessRegistrationRateBuckets = new Map<string, { windowStartMs: number; count: number }>();

export function resetBusinessRegistrationRateLimitsForTest(): void {
  businessRegistrationRateBuckets.clear();
}

function assertBusinessRegistrationRateLimit(key: string): void {
  const now = Date.now();
  const bucket = businessRegistrationRateBuckets.get(key);
  if (!bucket || now - bucket.windowStartMs > BUSINESS_REGISTRATION_RATE_WINDOW_MS) {
    businessRegistrationRateBuckets.set(key, { windowStartMs: now, count: 1 });
    return;
  }
  if (bucket.count >= BUSINESS_REGISTRATION_MAX_ATTEMPTS) {
    throw new V1AuthError(
      429,
      'BUSINESS_REGISTRATION_RATE_LIMITED',
      'تعداد درخواست‌های ثبت کسب‌وکار بیش از حد مجاز است. لطفاً چند دقیقه دیگر دوباره تلاش کنید.',
    );
  }
  bucket.count += 1;
}

function isV1DomainRepo(candidate: unknown): candidate is V1DomainRepository {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    typeof (candidate as V1DomainRepository).getDashboardMetrics === 'function'
  );
}

function mapRoleSlugToSystemRoleName(slug: string): SystemRoleName {
  if (slug in ROLE_PERMISSION_MATRIX) {
    return slug as SystemRoleName;
  }
  return 'viewer';
}

async function resolveCallerContext(
  req: V1ApiHttpRequest,
  deps: V1ApiRouterDeps,
  env: ServerEnvironmentMap,
): Promise<V1CallerContext> {
  const authHeader = readHeader(req.headers, 'authorization');
  const sandboxHeader = readHeader(req.headers, 'x-radmux-dev-sandbox');
  const requestedTenantHeader = readHeader(req.headers, 'x-radmux-tenant-id')?.trim();
  const requestedTenantSlugHeader = readHeader(req.headers, 'x-radmux-tenant-slug')?.trim();
  const targetTenantHeader = readHeader(req.headers, 'x-radmux-target-tenant-id')?.trim();

  const sandboxAllowed = isV1SandboxAllowed(env);

  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new V1AuthError(
        401,
        'UNAUTHENTICATED',
        'توکن Bearer در هدر Authorization خالی است.',
      );
    }

    if (token.startsWith('wsession_') || token.startsWith('wdg_tok_')) {
      throw new V1AuthError(
        403,
        'WIDGET_TOKEN_FORBIDDEN_ON_INTERNAL_API',
        'توکن عمومی ویجت اجازه دسترسی به APIهای داخلی محیط کار را ندارد.',
      );
    }

    if (token.startsWith('test_portal_token_') || token.startsWith('portal_test_token_')) {
      throw new V1AuthError(
        403,
        'PORTAL_TOKEN_FORBIDDEN_ON_ADMIN_API',
        'توکن پرتال مشتریان مجاز به فراخوانی APIهای مدیریت داخلی نیست.',
      );
    }

    // Deterministic test tokens: ONLY permitted when sandbox is explicitly enabled outside production
    if (token.startsWith('test_token_') && sandboxAllowed) {
      const parts = token.replace(/^test_token_/, '').split('__');
      const tenantId = parts[0] || DEFAULT_SANDBOX_TENANT_ID;
      const roleName = mapRoleSlugToSystemRoleName(parts[1] || 'viewer');
      const userId = parts[2] || `user-${tenantId}`;
      const caller: V1CallerContext = {
        tenantId,
        appUserId: userId,
        firebaseUid: `fb-${userId}`,
        email: `${userId}@example.ir`,
        displayName: `کاربر تست (${roleName})`,
        roleName,
        permissions: ROLE_PERMISSION_MATRIX[roleName],
        isSandboxMode: true,
      };
      if (targetTenantHeader) {
        assertTenantBoundary(caller, targetTenantHeader);
      }
      return caller;
    }

    // Real cryptographic Firebase ID Token verification + Database Membership & RBAC resolution
    const verifyFn = deps.verifyToken ?? verifyFirebaseIdToken;
    let verified;
    try {
      verified = await verifyFn(token, { env });
    } catch (err) {
      if (err instanceof FirebaseAuthConfigError) {
        throw new V1AuthError(503, err.code, err.message);
      }
      throw new V1AuthError(
        401,
        'INVALID_BEARER_TOKEN',
        'توکن احراز هویت Firebase نامعتبر یا منقضی شده است.',
      );
    }

    let foundationRepo: FoundationRepositoryPort;
    try {
      foundationRepo = deps.foundationRepo ?? new SupabaseAdminRestRepository(env);
    } catch (err) {
      if (err instanceof SupabaseConfigError) {
        throw new V1AuthError(
          503,
          'V1_STORAGE_UNAVAILABLE',
          'پایگاه داده Supabase برای راستی‌آزمایی عضویت و مجوزهای کاربر در سرور تنظیم نشده است.',
        );
      }
      throw err;
    }

    try {
      const tenantCtx = await resolveTenantContext({
        requestId: randomUUID(),
        tokenClaims: verified,
        repository: foundationRepo,
        requestedTenantId: requestedTenantHeader || null,
        requestedTenantSlug: requestedTenantSlugHeader || null,
      });

      const roleName = mapRoleSlugToSystemRoleName(tenantCtx.activeMembership.role_slug);
      const caller: V1CallerContext = {
        tenantId: tenantCtx.activeMembership.tenant_id,
        appUserId: tenantCtx.user.id,
        firebaseUid: tenantCtx.user.firebase_uid,
        firebaseIdToken: token,
        email: tenantCtx.user.email,
        displayName: tenantCtx.user.display_name,
        roleName,
        permissions: tenantCtx.activeMembership.permissions,
        isSandboxMode: false,
      };

      if (targetTenantHeader) {
        assertTenantBoundary(caller, targetTenantHeader);
      }
      return caller;
    } catch (err) {
      if (err instanceof TenantAuthorizationError) {
        if (err.code === 'NO_ACTIVE_TENANT_MEMBERSHIP') {
          throw new V1AuthError(
            403,
            'ACCESS_PENDING',
            'حساب کاربری شما احراز هویت شده اما هنوز عضویت فعالی در هیچ مستأجری ندارد.',
          );
        }
        throw new V1AuthError(403, err.code, err.message);
      }
      throw err;
    }
  }

  // Explicit Development Sandbox Header (allowed ONLY when NODE_ENV !== 'production' AND RADMUX_ENABLE_V1_SANDBOX === 'true')
  if (sandboxHeader === 'true' && sandboxAllowed) {
    const tenantId = requestedTenantHeader || DEFAULT_SANDBOX_TENANT_ID;
    const caller: V1CallerContext = {
      tenantId,
      appUserId: 'sandbox-operator-01',
      firebaseUid: 'sandbox-fb-uid-01',
      email: 'operator@arasbdiesel.com',
      displayName: 'اپراتور محیط کار (Sandbox)',
      roleName: 'tenant_owner',
      permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
      isSandboxMode: true,
    };
    if (targetTenantHeader) {
      assertTenantBoundary(caller, targetTenantHeader);
    }
    return caller;
  }

  throw new V1AuthError(
    401,
    'UNAUTHENTICATED',
    'برای دسترسی به این سرویس، هدر Authorization (توکن Firebase معتبر) الزامی است.',
  );
}

async function resolveRequestedPortalTenantId(
  req: V1ApiHttpRequest,
  parsedUrl: URL,
  repo: V1DomainRepository,
  env: ServerEnvironmentMap,
): Promise<string> {
  const requestedTenantHeader = readHeader(req.headers, 'x-radmux-tenant-id')?.trim();
  const requestedSlugHeader = readHeader(req.headers, 'x-radmux-tenant-slug')?.trim();
  const tenantIdQuery = parsedUrl.searchParams.get('tenantId')?.trim() || undefined;
  const slugQuery = parsedUrl.searchParams.get('slug')?.trim() || undefined;
  const tenantSlugQuery = parsedUrl.searchParams.get('tenantSlug')?.trim() || undefined;

  const tenantIdentifiers = [requestedTenantHeader, tenantIdQuery].filter(
    (value): value is string => Boolean(value),
  );
  const slugIdentifiers = [requestedSlugHeader, slugQuery, tenantSlugQuery].filter(
    (value): value is string => Boolean(value),
  );
  const distinctTenantIds = new Set(tenantIdentifiers);
  const distinctSlugs = new Set(slugIdentifiers.map((value) => value.toLowerCase()));
  if (distinctTenantIds.size > 1 || distinctSlugs.size > 1) {
    throw new V1AuthError(
      403,
      'TENANT_CONTEXT_MISMATCH',
      'شناسه‌های تکراری ارسال‌شده برای فضای کاری با یکدیگر تطابق ندارند.',
    );
  }

  const requestedTenantId = tenantIdentifiers[0];
  const requestedSlug = slugIdentifiers[0];
  if (requestedTenantId || requestedSlug) {
    const branding = await repo.resolvePublicTenantBranding({
      tenantId: requestedTenantId,
      slug: requestedSlug,
    });
    return branding.tenantId;
  }

  if (repo instanceof SupabaseV1DomainRepository) {
    const hostHeader = readHeader(req.headers, 'x-forwarded-host') ?? readHeader(req.headers, 'host');
    const cleanHost = hostHeader ? normalizeOriginHostname(hostHeader.split(',')[0].trim()) : '';
    if (cleanHost && cleanHost !== 'localhost' && cleanHost !== '127.0.0.1') {
      try {
        const domainBranding = await repo.resolvePublicTenantBranding({ domain: cleanHost });
        return domainBranding.tenantId;
      } catch (err) {
        if ((err as { errorCode?: string })?.errorCode !== 'TENANT_NOT_FOUND') throw err;
        // Continue only to a deliberately configured RADMUX_DEFAULT_TENANT_ID below.
      }
    }

    const configuredDefaultTenantId = (env.RADMUX_DEFAULT_TENANT_ID ?? '').trim();
    if (configuredDefaultTenantId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(configuredDefaultTenantId)) {
        throw new V1AuthError(503, 'DEFAULT_TENANT_CONFIGURATION_INVALID', 'RADMUX_DEFAULT_TENANT_ID باید یک UUID معتبر باشد.');
      }
      const defaultBranding = await repo.resolvePublicTenantBranding({ tenantId: configuredDefaultTenantId });
      return defaultBranding.tenantId;
    }
    throw new V1AuthError(400, 'TENANT_CONTEXT_REQUIRED', 'برای پرتال مشتری باید Tenant Slug یا Domain تأییدشده ارسال شود.');
  }

  // InMemory is only selected in explicitly enabled non-production sandbox mode.
  return DEFAULT_SANDBOX_TENANT_ID;
}

async function resolveCustomerPortalCallerContext(
  req: V1ApiHttpRequest,
  deps: V1ApiRouterDeps,
  env: ServerEnvironmentMap,
  repo: V1DomainRepository,
  parsedUrlArg?: URL,
): Promise<V1CustomerPortalCallerContext> {
  const parsedUrl = parsedUrlArg ?? new URL(req.url ?? '/api/v1/portal/overview', 'http://localhost:3000');
  const authHeader = readHeader(req.headers, 'authorization');
  const sandboxHeader = readHeader(req.headers, 'x-radmux-dev-sandbox');
  const targetTenantHeader = readHeader(req.headers, 'x-radmux-target-tenant-id')?.trim();
  const sandboxAllowed = isV1SandboxAllowed(env);

  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new V1AuthError(401, 'UNAUTHENTICATED', 'توکن احراز هویت پرتال مشتری خالی است.');
    }

    if (token.startsWith('wsession_') || token.startsWith('wdg_tok_')) {
      throw new V1AuthError(
        403,
        'WIDGET_TOKEN_FORBIDDEN_ON_PORTAL_API',
        'توکن عمومی ویجت مجاز به دسترسی به پرتال اختصاصی مشتریان نیست.',
      );
    }

    if (
      (token.startsWith('test_portal_token_') || token.startsWith('portal_test_token_')) &&
      sandboxAllowed
    ) {
      const isPortalTestTokenPrefix = token.startsWith('portal_test_token_');
      const parts = token
        .replace(/^(test_portal_token_|portal_test_token_)/, '')
        .split('__');
      const resolvedFallbackTenantId = await resolveRequestedPortalTenantId(req, parsedUrl, repo, env);
      const tenantId = parts[0] || resolvedFallbackTenantId;
      if (targetTenantHeader && targetTenantHeader !== tenantId) {
        throw new V1AuthError(
          403,
          'CROSS_TENANT_ACCESS_DENIED',
          'دسترسی بین‌مستأجری در پرتال مشتری مسدود است.',
        );
      }
      // Support both:
      //  - portal_test_token_<tenantId>__<customerId>__<firebaseUid>
      //  - test_portal_token_<tenantId>__<firebaseUid>__<customerId>__<email>__<fullName>
      const customerId = isPortalTestTokenPrefix
        ? parts[1] || 'cust-arasb-101'
        : parts[2] || (parts[1]?.startsWith('cust-') ? parts[1] : 'cust-arasb-101');
      const firebaseUid = isPortalTestTokenPrefix
        ? parts[2] || `portal-${customerId}`
        : parts[1] || 'portal-customer-arasb-101';
      const email = parts[3] || `${firebaseUid}@example.ir`;
      const fullName =
        parts[4] ||
        (customerId === 'cust-arasb-102'
          ? 'مهندس کاوه نادری (معادن زاگرس)'
          : 'حاج محمود رضایی (باربری رضایی)');
      const overview = await repo.associateOrGetCustomerPortalOverview({
        tenantId,
        firebaseUid,
        trustedTestCustomerId: customerId,
        email,
        emailVerified: true,
        phone: customerId === 'cust-arasb-102' ? '09123334455' : '09123456789',
        fullName,
        companyName:
          customerId === 'cust-arasb-102'
            ? 'شرکت معادن و راه‌سازی زاگرس'
            : 'باربری و حمل‌ونقل رضایی',
      });
      return {
        tenantId: overview.account.tenantId,
        portalAccountId: overview.account.id,
        customerId: overview.account.customerId,
        firebaseUid: overview.account.firebaseUid,
        email: overview.account.email,
        phone: overview.account.phone,
        fullName: overview.account.fullName,
        companyName: overview.account.companyName,
        emailVerified: true,
        isSandboxMode: true,
      };
    }

    const verifyFn = deps.verifyToken ?? verifyFirebaseIdToken;
    let verified;
    try {
      verified = await verifyFn(token, { env });
    } catch (err) {
      if (err instanceof FirebaseAuthConfigError) {
        throw new V1AuthError(503, err.code, err.message);
      }
      throw new V1AuthError(
        401,
        'INVALID_BEARER_TOKEN',
        'توکن احراز هویت Firebase پرتال مشتری نامعتبر یا منقضی شده است.',
      );
    }

    // Customer Portal accounts and CRM claims must be anchored to a Firebase-verified mailbox.
    // Do this before tenant lookup, profile creation, or claim-token redemption.
    const verifiedEmailClaim = (verified as { readonly email_verified?: boolean }).email_verified;
    if (verifiedEmailClaim !== true || !verified.email?.trim()) {
      throw new V1AuthError(
        403,
        'EMAIL_VERIFICATION_REQUIRED',
        'برای ثبت‌نام، ورود به پرتال مشتریان و اتصال به پرونده فروش، ابتدا ایمیل خود را در Firebase تأیید کنید.',
      );
    }

    const tenantId = await resolveRequestedPortalTenantId(req, parsedUrl, repo, env);
    if (targetTenantHeader && targetTenantHeader !== tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به مستأجر دیگر مجاز نیست.',
      );
    }

    const decodeHeaderVal = (raw?: string): string | undefined => {
      const trimmed = raw?.trim();
      if (!trimmed) return undefined;
      try {
        return decodeURIComponent(trimmed);
      } catch {
        return trimmed;
      }
    };

    const portalNameHeader = decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-name'));
    const portalPhoneHeader = decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-phone'));
    const portalCompanyHeader = decodeHeaderVal(
      readHeader(req.headers, 'x-radmux-portal-company'),
    );
    const portalClaimTokenHeader = decodeHeaderVal(
      readHeader(req.headers, 'x-radmux-portal-claim-token'),
    );

    const bodyPayload =
      req.method?.toUpperCase() === 'POST' && req.body ? parseJsonBody(req.body) : {};
    const bodyClaimToken =
      typeof bodyPayload.claimToken === 'string' && bodyPayload.claimToken.trim()
        ? bodyPayload.claimToken.trim()
        : undefined;
    const bodyFullName =
      typeof bodyPayload.fullName === 'string' && bodyPayload.fullName.trim()
        ? bodyPayload.fullName.trim()
        : undefined;
    const bodyPhone =
      typeof bodyPayload.phone === 'string' && bodyPayload.phone.trim()
        ? bodyPayload.phone.trim()
        : undefined;
    const bodyCompany =
      typeof bodyPayload.companyName === 'string' && bodyPayload.companyName.trim()
        ? bodyPayload.companyName.trim()
        : undefined;

    const overview = await repo.associateOrGetCustomerPortalOverview({
      tenantId,
      firebaseUid: verified.sub,
      email: verified.email ?? '',
      emailVerified: Boolean((verified as { email_verified?: boolean }).email_verified),
      claimToken: bodyClaimToken || portalClaimTokenHeader,
      phone: bodyPhone || portalPhoneHeader || '',
      fullName:
        bodyFullName ||
        portalNameHeader ||
        verified.name ||
        verified.email?.split('@')[0] ||
        'مشتری درگاه آنلاین',
      companyName: bodyCompany || portalCompanyHeader || '',
    });
    return {
      tenantId: overview.account.tenantId,
      portalAccountId: overview.account.id,
      customerId: overview.account.customerId,
      firebaseUid: overview.account.firebaseUid,
      firebaseIdToken: token,
      email: overview.account.email,
      phone: overview.account.phone,
      fullName: overview.account.fullName,
      companyName: overview.account.companyName,
      emailVerified: true,
      isSandboxMode: false,
    };
  }

  if (sandboxHeader === 'true' && sandboxAllowed) {
    const decodeHeaderVal = (raw?: string): string | undefined => {
      const trimmed = raw?.trim();
      if (!trimmed) return undefined;
      try {
        return decodeURIComponent(trimmed);
      } catch {
        return trimmed;
      }
    };
    const tenantId = await resolveRequestedPortalTenantId(req, parsedUrl, repo, env);
    if (targetTenantHeader && targetTenantHeader !== tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به مستأجر دیگر مجاز نیست.',
      );
    }
    const firebaseUid = decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-uid'));
    if (!firebaseUid) {
      throw new V1AuthError(
        401,
        'UNAUTHENTICATED',
        'شناسه یکتای نشست مشتری در حالت Sandbox ارسال نشده است. دسترسی پیش‌فرض به مشتریان دیگر مسدود است.',
      );
    }
    const bodyPayload =
      req.method?.toUpperCase() === 'POST' && req.body ? parseJsonBody(req.body) : {};
    const bodyClaimToken =
      typeof bodyPayload.claimToken === 'string' && bodyPayload.claimToken.trim()
        ? bodyPayload.claimToken.trim()
        : undefined;
    const bodyFullName =
      typeof bodyPayload.fullName === 'string' && bodyPayload.fullName.trim()
        ? bodyPayload.fullName.trim()
        : undefined;
    const bodyPhone =
      typeof bodyPayload.phone === 'string' && bodyPayload.phone.trim()
        ? bodyPayload.phone.trim()
        : undefined;
    const bodyCompany =
      typeof bodyPayload.companyName === 'string' && bodyPayload.companyName.trim()
        ? bodyPayload.companyName.trim()
        : undefined;

    const claimToken =
      bodyClaimToken || decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-claim-token'));
    const email =
      decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-email')) ||
      `${firebaseUid}@portal.radmux.ir`;
    const fullName =
      bodyFullName ||
      decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-name')) ||
      'مشتری درگاه آنلاین';
    const phone =
      bodyPhone || decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-phone')) || '';
    const companyName =
      bodyCompany || decodeHeaderVal(readHeader(req.headers, 'x-radmux-portal-company')) || '';

    const overview = await repo.associateOrGetCustomerPortalOverview({
      tenantId,
      firebaseUid,
      claimToken,
      email,
      // This branch is reachable only when the server-side sandbox gate is enabled
      // and NODE_ENV is not production. Treat its explicitly synthetic identity as
      // verified for deterministic local/test flows; real Firebase tokens are checked
      // against email_verified above and never use this branch.
      emailVerified: true,
      phone,
      fullName,
      companyName,
    });
    return {
      tenantId: overview.account.tenantId,
      portalAccountId: overview.account.id,
      customerId: overview.account.customerId,
      firebaseUid: overview.account.firebaseUid,
      email: overview.account.email,
      phone: overview.account.phone,
      fullName: overview.account.fullName,
      companyName: overview.account.companyName,
      emailVerified: true,
      isSandboxMode: true,
    };
  }

  throw new V1AuthError(
    401,
    'UNAUTHENTICATED',
    'برای ورود به پرتال مشتریان، احراز هویت الزامی است.',
  );
}

export async function resolveAnyV1StreamCaller(
  req: V1ApiHttpRequest,
  deps: V1ApiRouterDeps,
  env: ServerEnvironmentMap,
): Promise<{
  readonly scope: 'operator' | 'customer_portal';
  readonly tenantId: string;
  readonly customerId: string | null;
}> {
  const repo = deps.repo ?? getDefaultV1DomainRepository(env);
  const parsedUrl = new URL(req.url ?? '/api/v1/events/stream', 'http://localhost:3000');
  const authHeader = readHeader(req.headers, 'authorization') ?? '';
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const portalUidHeader = readHeader(req.headers, 'x-radmux-portal-uid')?.trim();
  const requestedScope = parsedUrl.searchParams.get('scope')?.trim();

  if (
    token.startsWith('test_portal_token_') ||
    token.startsWith('portal_test_token_') ||
    Boolean(portalUidHeader) ||
    requestedScope === 'portal'
  ) {
    const portalCaller = await resolveCustomerPortalCallerContext(
      req,
      deps,
      env,
      repo,
      parsedUrl,
    );
    return {
      scope: 'customer_portal',
      tenantId: portalCaller.tenantId,
      customerId: portalCaller.customerId,
    };
  }

  const operatorCaller = await resolveCallerContext(req, deps, env);
  return {
    scope: 'operator',
    tenantId: operatorCaller.tenantId,
    customerId: null,
  };
}

const KNOWN_PUBLIC_V1_PATHS = new Set<string>([
  '/api/v1/public/tenant',
  '/api/v1/public/widget/config',
  '/api/v1/public/widget/session',
  '/api/v1/public/widget/messages',
  '/api/v1/public/widget/session/revoke',
  '/api/v1/public/widget/revoke',
  '/api/v1/public/portal/tickets',
]);

const KNOWN_PORTAL_V1_PATHS = new Set<string>([
  '/api/v1/portal/me',
  '/api/v1/portal/overview',
  '/api/v1/portal/auth/associate',
  '/api/v1/portal/profile',
  '/api/v1/portal/conversations',
  '/api/v1/portal/conversations/messages',
  '/api/v1/portal/tickets',
  '/api/v1/portal/tickets/reply',
  '/api/v1/portal/voice/sessions',
  '/api/v1/portal/voice/knowledge-search',
  '/api/v1/portal/voice/turns',
  '/api/v1/portal/notifications',
  '/api/v1/portal/customer-memories',
  '/api/v1/portal/customer-memories/confirm',
  '/api/v1/portal/customer-memories/revoke',
  '/api/v1/portal/account/export',
  '/api/v1/portal/account/deletion-request',
  '/api/v1/portal/voice/live-token',
]);

const KNOWN_WORKSPACE_V1_PATHS = new Set<string>([
  '/api/v1/dashboard/metrics',
  '/api/v1/health/product-readiness',
  '/api/v1/customers',
  '/api/v1/customers/memories',
  '/api/v1/tenants',
  '/api/v1/analytics/overview',
  '/api/v1/customers/duplicates',
  '/api/v1/customers/claim-token',
  '/api/v1/conversations',
  '/api/v1/conversations/messages',
  '/api/v1/conversations/bulk',
  '/api/v1/tickets',
  '/api/v1/tickets/bulk',
  '/api/v1/knowledge/documents',
  '/api/v1/knowledge/documents/archive',
  '/api/v1/knowledge/ingest',
  '/api/v1/knowledge/reindex',
  '/api/v1/knowledge/retrieve',
  '/api/v1/assistant/config',
  '/api/v1/assistant/versions',
  '/api/v1/assistant/versions/rollback',
  '/api/v1/assistant/runs',
  '/api/v1/assistant/respond',
  '/api/v1/widget/config',
  '/api/v1/voice/sessions',
  '/api/v1/voice/live-token',
  '/api/v1/voice/knowledge-search',
  '/api/v1/voice/turns',
  '/api/v1/team/memberships',
  '/api/v1/team/invitations',
  '/api/v1/team/invitations/revoke',
  '/api/v1/privacy/requests',
  '/api/v1/integrations/channels',
  '/api/v1/integrations/webhooks',
  '/api/v1/integrations/webhooks/rotate-secret',
  '/api/v1/integrations/webhooks/test',
  '/api/v1/integrations/webhooks/logs',
  '/api/v1/billing/subscription',
  '/api/v1/notifications',
  '/api/v1/settings/workspace',
]);

export async function evaluateV1ApiRequest(
  req: V1ApiHttpRequest,
  repoOrDeps?: V1DomainRepository | V1ApiRouterDeps,
): Promise<V1ApiHttpResponse> {
  const deps: V1ApiRouterDeps = isV1DomainRepo(repoOrDeps)
    ? { repo: repoOrDeps }
    : (repoOrDeps ?? {});
  const env: ServerEnvironmentMap = deps.env ?? (process.env as ServerEnvironmentMap);

  const method = (req.method ?? 'GET').toUpperCase();
  const rawUrl = req.url ?? '/api/v1/dashboard/metrics';
  const parsedUrl = new URL(rawUrl, 'http://localhost:3000');
  const pathname = parsedUrl.pathname.replace(/\/+$/, '');
  const isPublicEndpoint = pathname.startsWith('/api/v1/public/');
  const requestCorrelationId = sanitizeIncomingRequestId(readHeader(req.headers, 'x-request-id'));
  const responseHeaders: Readonly<Record<string, string>> = {
    ...(isPublicEndpoint ? buildPublicCorsHeaders(req) : DEFAULT_JSON_HEADERS),
    'X-Radmux-Request-Id': requestCorrelationId,
  };

  const rawResponse = await evaluateV1ApiRequestCore({
    req,
    deps,
    env,
    method,
    parsedUrl,
    pathname,
    isPublicEndpoint,
    responseHeaders,
  });
  return finalizeV1JsonResponse(rawResponse, {
    requestCorrelationId,
    isPublicEndpoint,
    req,
  });
}

async function evaluateV1ApiRequestCore(ctx: {
  readonly req: V1ApiHttpRequest;
  readonly deps: V1ApiRouterDeps;
  readonly env: ServerEnvironmentMap;
  readonly method: string;
  readonly parsedUrl: URL;
  readonly pathname: string;
  readonly isPublicEndpoint: boolean;
  readonly responseHeaders: Readonly<Record<string, string>>;
}): Promise<V1ApiHttpResponse> {
  const { req, deps, env, method, parsedUrl, pathname, isPublicEndpoint, responseHeaders } = ctx;

  try {
    // ------------------------------------------------------------------------
    // 0. Environment & Provider Diagnostics (GET /api/v1/diagnostics/env)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/diagnostics/env' && method === 'GET') {
      const probeLive = parsedUrl.searchParams.get('probe') !== 'false';
      const report = await evaluateEnvironmentDiagnosticsWithProbes(env, {
        probeLive,
        authorizationHeader: readHeader(req.headers, 'authorization'),
        verifyToken: deps.verifyToken,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, diagnostics: report },
      };
    }

    // ------------------------------------------------------------------------
    // 0.2 Self-Serve Business Account Registration (Authenticated Firebase User -> Atomic Tenant + Owner)
    // Requires a cryptographically verified Firebase ID token with email_verified === true.
    // Never trusts client-supplied role, tenantId, or appUserId; never calls the privileged operator API.
    // ------------------------------------------------------------------------
    if (
      (pathname === '/api/v1/onboarding/register-business' ||
        pathname === '/api/v1/business/register') &&
      method === 'POST'
    ) {
      const authHeader = readHeader(req.headers, 'authorization') ?? '';
      const firebaseToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      if (!firebaseToken) {
        throw new V1AuthError(
          401,
          'FIREBASE_ID_TOKEN_REQUIRED',
          'برای ثبت کسب‌وکار، توکن معتبر احراز هویت Firebase در هدر Authorization الزامی است.',
        );
      }
      if (
        firebaseToken.startsWith('wsession_') ||
        firebaseToken.startsWith('wdg_tok_') ||
        firebaseToken.startsWith('test_portal_token_') ||
        firebaseToken.startsWith('portal_test_token_')
      ) {
        throw new V1AuthError(
          403,
          'INVALID_REGISTRATION_TOKEN_TYPE',
          'این نوع توکن مجاز به ثبت کسب‌وکار جدید نیست.',
        );
      }

      const verifyFn = deps.verifyToken ?? verifyFirebaseIdToken;
      let verified;
      try {
        verified = await verifyFn(firebaseToken, { env });
      } catch (error) {
        if (error instanceof FirebaseAuthConfigError) {
          throw new V1AuthError(503, error.code, error.message);
        }
        throw new V1AuthError(
          401,
          'INVALID_FIREBASE_ID_TOKEN',
          'توکن احراز هویت Firebase نامعتبر یا منقضی شده است.',
        );
      }

      if (verified.email_verified !== true || !verified.email?.trim()) {
        throw new V1AuthError(
          403,
          'EMAIL_VERIFICATION_REQUIRED',
          'برای ایجاد حساب کسب‌وکار و مالکیت سازمان، ابتدا باید ایمیل خود را در Firebase تأیید کنید.',
        );
      }

      const body = parseJsonBody(req.body);
      const configuredFirstOwnerSlug = (env.RADMUX_FIRST_OWNER_TENANT_SLUG ?? '').trim().toLowerCase();
      const requestedBusinessSlug =
        typeof body.tenantSlug === 'string' ? body.tenantSlug.trim().toLowerCase() : '';
      const isConfiguredFirstOwnerClaim = Boolean(
        configuredFirstOwnerSlug && requestedBusinessSlug === configuredFirstOwnerSlug,
      );
      const allowedFirstOwnerEmail = (env.RADMUX_FIRST_OWNER_EMAIL ?? '').trim().toLowerCase();
      const firstOwnerOperatorSecret = (env.RADMUX_FIRST_OWNER_PROVISIONING_SECRET ?? '').trim();

      // Reject disallowed identities before app_users bootstrap: an unauthorized
      // email must not create even an orphaned identity record in Production.
      if (isConfiguredFirstOwnerClaim) {
        if (!allowedFirstOwnerEmail || firstOwnerOperatorSecret.length < 32) {
          throw new V1AuthError(
            503,
            'FIRST_OWNER_CLAIM_NOT_CONFIGURED',
            'راه‌اندازی امن مالک اولیه برای این سازمان هنوز در تنظیمات سرور کامل نشده است.',
          );
        }
        if (verified.email.trim().toLowerCase() !== allowedFirstOwnerEmail) {
          throw new V1AuthError(
            403,
            'FIRST_OWNER_EMAIL_NOT_ALLOWED',
            'این حساب Google مجاز به Claim مالکیت اولیه این سازمان نیست.',
          );
        }
        if (verified.role !== 'authenticated') {
          throw new V1AuthError(
            409,
            'AUTH_CLAIMS_REFRESH_REQUIRED',
            'برای تکمیل ثبت مالک، نشست Firebase را یک بار تازه‌سازی و دوباره تلاش کنید.',
          );
        }
        if (body.termsAccepted !== true) {
          throw new V1AuthError(
            400,
            'BUSINESS_TERMS_ACCEPTANCE_REQUIRED',
            'برای فعال‌سازی مالکیت سازمان، پذیرش قوانین سرویس و حریم خصوصی الزامی است.',
          );
        }
      }

      const ownerFullName =
        typeof body.ownerFullName === 'string' && body.ownerFullName.trim()
          ? body.ownerFullName.trim()
          : (verified.name ?? '').trim();

      const repo = deps.repo ?? getDefaultV1DomainRepository(env);
      const clientIp = extractClientIp(req);
      const rateLimitKeys = [`uid:${verified.sub}`, ...(clientIp ? [`ip:${clientIp}`] : [])];
      for (const key of rateLimitKeys) {
        const allowed =
          repo instanceof SupabaseV1DomainRepository
            ? await repo.consumeBusinessRegistrationRateLimit(key)
            : (assertBusinessRegistrationRateLimit(key), true);
        if (!allowed) {
          throw new V1AuthError(
            429,
            'BUSINESS_REGISTRATION_RATE_LIMITED',
            'تعداد درخواست‌های ثبت کسب‌وکار بیش از حد مجاز است. لطفاً چند دقیقه دیگر دوباره تلاش کنید.',
          );
        }
      }

      let appUserId = `app-user-${verified.sub}`;
      let foundationRepository: FoundationRepositoryPort | null = deps.foundationRepo ?? null;
      if (foundationRepository || repo instanceof SupabaseV1DomainRepository) {
        try {
          foundationRepository = foundationRepository ?? new SupabaseAdminRestRepository(env);
        } catch (err) {
          if (err instanceof SupabaseConfigError) {
            throw new V1AuthError(503, 'V1_STORAGE_UNAVAILABLE', err.message);
          }
          throw err;
        }
        const bootstrapped = await foundationRepository.upsertAppUserOnBootstrap({
          firebaseUid: verified.sub,
          email: verified.email.trim().toLowerCase(),
          displayName: ownerFullName || verified.email.split('@')[0] || 'مالک کسب‌وکار',
        });
        appUserId = bootstrapped.user.id;
      }

      // A pre-seeded tenant is never recreated through self-serve registration.
      // The exception is bound to one server-configured tenant and one exact,
      // email-verified Firebase identity. The operator secret stays server-side.
      if (isConfiguredFirstOwnerClaim) {
        if (!foundationRepository) {
          throw new V1AuthError(
            503,
            'V1_STORAGE_UNAVAILABLE',
            'مخزن هویت Supabase برای تکمیل مالکیت سازمان در دسترس نیست.',
          );
        }

        let firstOwnerRepository: FirstOwnerProvisioningRepositoryPort | null =
          deps.firstOwnerRepo ?? null;
        if (!firstOwnerRepository && foundationRepository instanceof SupabaseAdminRestRepository) {
          firstOwnerRepository = foundationRepository;
        }
        if (!firstOwnerRepository) {
          throw new V1AuthError(
            503,
            'FIRST_OWNER_REPOSITORY_UNAVAILABLE',
            'مخزن امن تخصیص مالک اولیه در دسترس نیست.',
          );
        }

        try {
          const provisioning = await provisionInitialTenantOwner(firstOwnerRepository, {
            tenantSlug: configuredFirstOwnerSlug,
            verifiedFirebaseUid: verified.sub,
            verifiedOwnerEmail: verified.email.trim().toLowerCase(),
            authorization: {
              mode: 'privileged_operator_api',
              operatorId: 'radmux-allowlisted-onboarding',
              reason: 'One-time initial tenant owner activation explicitly approved by the project owner; exact Firebase email allowlist and verified ID token enforced server-side.',
              firebaseUidVerifiedOutOfBand: true,
              ownerEmailVerifiedOutOfBand: true,
            },
            requestId: readHeader(req.headers, 'x-request-id')?.trim() || randomUUID(),
          });

          const tenant = await firstOwnerRepository.findActiveTenantBySlug(configuredFirstOwnerSlug);
          const ownerUser = await foundationRepository.findAppUserByFirebaseUid(verified.sub);
          if (!tenant || !ownerUser || ownerUser.status !== 'active') {
            throw new Error('FIRST_OWNER_POST_PROVISIONING_READBACK_FAILED');
          }

          const memberships = await foundationRepository.listActiveMembershipsForUser(ownerUser.id);
          const ownerMembership = memberships.find(
            (membership) =>
              membership.tenant_id === tenant.id &&
              membership.role_slug === 'tenant_owner' &&
              membership.membership_status === 'active',
          );
          if (!ownerMembership) {
            throw new Error('FIRST_OWNER_MEMBERSHIP_READBACK_FAILED');
          }

          const registrationResult = {
            tenant: {
              id: tenant.id,
              name: tenant.name,
              slug: tenant.slug,
              status: tenant.status,
              displayNameFa: tenant.name,
              supportPhone: '',
              supportEmail: '',
              workingHoursFa: '',
              primaryDomain: '',
              createdAt: tenant.created_at,
              updatedAt: tenant.updated_at,
            },
            ownerMembership: {
              id: ownerMembership.membership_id,
              tenantId: ownerMembership.tenant_id,
              email: ownerUser.email || verified.email.trim().toLowerCase(),
              fullName: ownerUser.display_name,
              roleName: 'tenant_owner' as const,
              status: 'active' as const,
            },
            customerPortalRegistrationEnabled: false,
            idempotentReplay: !provisioning.created,
          };

          return {
            statusCode: provisioning.created ? 201 : 200,
            headers: DEFAULT_JSON_HEADERS,
            body: {
              ok: true,
              result: registrationResult,
              tenant: registrationResult.tenant,
              ownerMembership: registrationResult.ownerMembership,
              customerPortalRegistrationEnabled: false,
              idempotentReplay: !provisioning.created,
            },
          };
        } catch (error) {
          if (error instanceof FirstOwnerProvisioningError) {
            const conflictCodes = new Set([
              'TENANT_NOT_FOUND_OR_INACTIVE',
              'OWNER_APP_USER_NOT_BOOTSTRAPPED',
              'OWNER_ROLE_MISSING',
              'EXISTING_NON_OWNER_MEMBERSHIP',
              'EXISTING_INACTIVE_OWNER_MEMBERSHIP',
              'TENANT_ALREADY_HAS_ACTIVE_OWNER',
              'TENANT_OWNER_STATE_INCONSISTENT',
            ]);
            const statusCode = error.code === 'INVALID_PROVISIONING_INPUT' ? 400
              : error.code === 'OPERATOR_AUTHORIZATION_REQUIRED' ? 403
              : conflictCodes.has(error.code) ? 409 : 500;
            return {
              statusCode,
              headers: DEFAULT_JSON_HEADERS,
              body: {
                ok: false,
                code: error.code,
                error: { code: error.code, message: error.message },
              },
            };
          }
          throw error;
        }
      }

      const idempotencyKey =
        readHeader(req.headers, 'idempotency-key')?.trim() ||
        readHeader(req.headers, 'x-idempotency-key')?.trim() ||
        (typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : undefined);

      const result = await repo.registerBusinessTenant({
        verifiedFirebaseUid: verified.sub,
        verifiedEmail: verified.email.trim().toLowerCase(),
        appUserId,
        ownerFullName,
        companyName: typeof body.companyName === 'string' ? body.companyName : '',
        tenantSlug: typeof body.tenantSlug === 'string' ? body.tenantSlug : '',
        primaryDomain: typeof body.primaryDomain === 'string' ? body.primaryDomain : undefined,
        supportPhone: typeof body.supportPhone === 'string' ? body.supportPhone : undefined,
        supportEmail: typeof body.supportEmail === 'string' ? body.supportEmail : undefined,
        workingHoursFa: typeof body.workingHoursFa === 'string' ? body.workingHoursFa : undefined,
        planCode:
          body.planCode === 'starter' || body.planCode === 'enterprise' || body.planCode === 'growth'
            ? body.planCode
            : undefined,
        termsAccepted: body.termsAccepted === true,
        customerPortalRegistrationEnabled: body.customerPortalRegistrationEnabled === true,
        idempotencyKey,
      });

      return {
        statusCode: result.idempotentReplay ? 200 : 201,
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: true,
          result,
          tenant: result.tenant,
          ownerMembership: result.ownerMembership,
          customerPortalRegistrationEnabled: result.customerPortalRegistrationEnabled,
          idempotentReplay: result.idempotentReplay,
        },
      };
    }

    // ------------------------------------------------------------------------
    // 0.25 One-time initial Tenant Owner provisioning — private operator API.
    // Requires BOTH a server-only operator secret and a verified Firebase ID token.
    // This is intentionally not exposed to any browser UI or Dev Quick Access path.
    // ------------------------------------------------------------------------
    if (
      pathname === '/api/v1/internal/identity/provision-first-owner' &&
      method === 'POST'
    ) {
      assertFirstOwnerProvisioningAuthorized(req, env);

      const authHeader = readHeader(req.headers, 'authorization') ?? '';
      const firebaseToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      if (!firebaseToken) {
        throw new V1AuthError(
          401,
          'FIREBASE_ID_TOKEN_REQUIRED',
          'برای ایجاد مالک اولیه، توکن معتبر Firebase در هدر Authorization لازم است.',
        );
      }

      const verifyFn = deps.verifyToken ?? verifyFirebaseIdToken;
      let verified;
      try {
        verified = await verifyFn(firebaseToken, {
          env,
          requireAuthenticatedRoleClaim: true,
        });
      } catch (error) {
        if (error instanceof FirebaseAuthConfigError) {
          throw new V1AuthError(503, error.code, error.message);
        }
        throw new V1AuthError(
          401,
          'INVALID_FIREBASE_ID_TOKEN',
          'توکن Firebase مالک اولیه معتبر، تازه یا متعلق به پروژه‌ی متصل نیست.',
        );
      }

      if (verified.email_verified !== true || !verified.email?.trim()) {
        throw new V1AuthError(
          403,
          'VERIFIED_OWNER_EMAIL_REQUIRED',
          'ایمیل حساب مالک باید توسط Firebase تأیید شده باشد.',
        );
      }

      const body = parseJsonBody(req.body);
      const tenantSlug = typeof body.tenantSlug === 'string' ? body.tenantSlug.trim() : '';
      const operatorId = typeof body.operatorId === 'string' ? body.operatorId.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!tenantSlug || !operatorId || !reason) {
        throw new V1AuthError(
          400,
          'FIRST_OWNER_OPERATOR_CONTEXT_REQUIRED',
          'tenantSlug، operatorId و reason برای ثبت امن عملیات الزامی هستند.',
        );
      }

      let ownerRepository: FirstOwnerProvisioningRepositoryPort;
      try {
        ownerRepository = deps.firstOwnerRepo ?? new SupabaseAdminRestRepository(env);
      } catch (error) {
        if (error instanceof SupabaseConfigError) {
          throw new V1AuthError(503, 'V1_STORAGE_UNAVAILABLE', error.message);
        }
        throw error;
      }

      try {
        const result = await provisionInitialTenantOwner(ownerRepository, {
          tenantSlug,
          verifiedFirebaseUid: verified.sub,
          verifiedOwnerEmail: verified.email,
          authorization: {
            mode: 'privileged_operator_api',
            operatorId,
            reason,
            firebaseUidVerifiedOutOfBand: true,
            ownerEmailVerifiedOutOfBand: true,
          },
          requestId: readHeader(req.headers, 'x-request-id')?.trim() || randomUUID(),
        });
        return {
          statusCode: result.created ? 201 : 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, result },
        };
      } catch (error) {
        if (error instanceof FirstOwnerProvisioningError) {
          const conflictCodes = new Set([
            'TENANT_NOT_FOUND_OR_INACTIVE',
            'OWNER_APP_USER_NOT_BOOTSTRAPPED',
            'OWNER_ROLE_MISSING',
            'EXISTING_NON_OWNER_MEMBERSHIP',
            'EXISTING_INACTIVE_OWNER_MEMBERSHIP',
            'TENANT_ALREADY_HAS_ACTIVE_OWNER',
            'TENANT_OWNER_STATE_INCONSISTENT',
          ]);
          const statusCode = error.code === 'INVALID_PROVISIONING_INPUT' ? 400
            : error.code === 'OPERATOR_AUTHORIZATION_REQUIRED' ? 403
            : conflictCodes.has(error.code) ? 409 : 500;
          return {
            statusCode,
            headers: DEFAULT_JSON_HEADERS,
            body: {
              ok: false,
              code: error.code,
              error: { code: error.code, message: error.message },
            },
          };
        }
        throw error;
      }
    }

    // ------------------------------------------------------------------------
    // 0.5 Secured Internal Bounded Batch Workers (Cron / Scheduler Only)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/internal/workers/privacy-deletions' && method === 'POST') {
      assertInternalWorkerAuthorized(req, env);
      const body = req.body ? parseJsonBody(req.body) : {};
      const batch = await runPrivacyDeletionWorkerBatch({
        queue: deps.privacyWorkerDeps?.queue ?? new SupabasePrivacyDeletionQueueAdapter({ overrideEnv: env }),
        firebaseDeleter: deps.privacyWorkerDeps?.firebaseDeleter ?? new GoogleFirebaseUserDeleter({ overrideEnv: env }),
        storageCleaner: deps.privacyWorkerDeps?.storageCleaner ?? new SupabasePortalStorageCleaner({ overrideEnv: env }),
        workerId: typeof body.workerId === 'string' ? body.workerId : undefined,
        maxJobs: typeof body.maxJobs === 'number' ? body.maxJobs : undefined,
        leaseSeconds: typeof body.leaseSeconds === 'number' ? body.leaseSeconds : undefined,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, batch },
      };
    }

    if (pathname === '/api/v1/internal/workers/webhooks' && method === 'POST') {
      assertInternalWorkerAuthorized(req, env);
      const body = req.body ? parseJsonBody(req.body) : {};
      const batch = await runWebhookDispatcherBatch({
        outbox: deps.webhookWorkerDeps?.outbox ?? new SupabaseWebhookOutboxAdapter({ overrideEnv: env }),
        overrideEnv: env,
        fetchImpl: deps.webhookWorkerDeps?.fetchImpl,
        workerId: typeof body.workerId === 'string' ? body.workerId : undefined,
        maxDeliveries: typeof body.maxDeliveries === 'number' ? body.maxDeliveries : undefined,
        leaseSeconds: typeof body.leaseSeconds === 'number' ? body.leaseSeconds : undefined,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, batch },
      };
    }

    let cachedRepo: V1DomainRepository | null = deps.repo ?? null;
    const getRepo = (): V1DomainRepository => {
      if (!cachedRepo) {
        cachedRepo = getDefaultV1DomainRepository(env);
      }
      return cachedRepo;
    };

    // Temporary, tightly scoped one-off trigger for the owner-authorized Arasb corpus.
    // Uses POST + Authorization header so the one-time token never appears in URLs,
    // query strings, browser history, or ordinary access-log request targets.
    // Remove this route and both Vercel secrets as soon as the reindex is verified.
    if (pathname === '/api/v1/internal/workers/knowledge-reindex-once' && method === 'POST') {
      const configuredToken = (env.RADMUX_KB_REINDEX_ONE_TIME_TOKEN ?? '').trim();
      const expiresAtRaw = (env.RADMUX_KB_REINDEX_ONE_TIME_EXPIRES_AT ?? '').trim();
      const tokenExpiresAt = Date.parse(expiresAtRaw);
      if (
        !configuredToken ||
        configuredToken.length < 32 ||
        !Number.isFinite(tokenExpiresAt) ||
        Date.now() > tokenExpiresAt
      ) {
        throw new V1AuthError(410, 'KNOWLEDGE_REINDEX_TRIGGER_EXPIRED', 'مجوز اجرای یک‌باره بازسازی منقضی یا پیکربندی‌نشده است.');
      }

      const auth = readHeader(req.headers, 'authorization') ?? '';
      const suppliedToken = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
      const expectedBytes = Buffer.from(configuredToken, 'utf8');
      const suppliedBytes = Buffer.from(suppliedToken, 'utf8');
      if (
        expectedBytes.length === 0 ||
        expectedBytes.length !== suppliedBytes.length ||
        !timingSafeEqual(expectedBytes, suppliedBytes)
      ) {
        throw new V1AuthError(401, 'KNOWLEDGE_REINDEX_TRIGGER_UNAUTHORIZED', 'مجوز اجرای یک‌باره بازسازی معتبر نیست.');
      }

      const body = req.body ? parseJsonBody(req.body) : {};
      const tenantId = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';
      const documentCode = typeof body.documentCode === 'string' ? body.documentCode.trim() : '';
      const allowedDocumentCodes = new Set([
        'ARASB-COMPLETE-WEBSITE-KB',
        'ARASB-INITIAL-COMMERCIAL-FACTS',
        'ARASB-UPLOADED-DOCS-REGISTER',
        'ARASB-WEBSITE-SOURCE-2026-11-01',
      ]);
      if (!allowedDocumentCodes.has(documentCode)) {
        throw new V1AuthError(400, 'KNOWLEDGE_REINDEX_INVALID_SCOPE', 'کد سند برای این اجرای محدود معتبر نیست.');
      }
      const offset = typeof body.offset === 'number' ? body.offset : 0;
      const batchSize = typeof body.batchSize === 'number' ? body.batchSize : 16;
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 100_000 ||
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 16
      ) {
        throw new V1AuthError(400, 'KNOWLEDGE_REINDEX_INVALID_BATCH', 'بازه بازسازی معتبر نیست.');
      }

      const internalCaller: V1CallerContext = {
        tenantId,
        appUserId: 'radmux-owner-authorized-knowledge-reindex',
        firebaseUid: 'radmux-owner-authorized-knowledge-reindex',
        email: null,
        displayName: 'RADMUX Owner-Authorized Knowledge Reindex',
        roleName: 'tenant_owner',
        permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
        isSandboxMode: false,
      };
      const repository = getRepo();
      const documents = await repository.listKnowledgeDocuments(internalCaller);
      const document = documents.find((item) => item.code === documentCode && item.tenantId === tenantId);
      if (!document || document.status !== 'published' || document.approvalState !== 'published') {
        throw new V1AuthError(404, 'PUBLISHED_DOCUMENT_NOT_FOUND', 'سند منتشرشده در این فضای کاری یافت نشد.');
      }
      const progress = await repository.reindexKnowledgeDocumentEmbeddings(
        internalCaller,
        document.id,
        offset,
        batchSize,
      );

      // A real, auditable Gemini/RAG probe is optional and only permitted after
      // the complete four-document corpus has all 1536d semantic vectors.
      // It writes one ai_runs record, but does not create or modify any conversation,
      // ticket, customer, or publication state.
      let aiProbe: Record<string, unknown> | null = null;
      if (body.aiProbe === true && progress.complete) {
        const refreshedDocuments = await repository.listKnowledgeDocuments(internalCaller);
        const corpusComplete = [...allowedDocumentCodes].every((code) => {
          const item = refreshedDocuments.find((entry) => entry.code === code && entry.tenantId === tenantId);
          return Boolean(
            item &&
            item.status === 'published' &&
            item.approvalState === 'published' &&
            item.semanticEmbeddingModel === 'gemini-embedding-2' &&
            item.semanticEmbeddingDimension === 1536 &&
            item.semanticEmbeddingCount === item.chunkCount
          );
        });
        if (corpusComplete) {
          const answer = await repository.runAiAssistantQuery(internalCaller, {
            queryText: 'مشخصات فنی کشنده امپاور BD500 و BD560 از نظر قدرت موتور و گشتاور چه تفاوتی دارند؟',
            conversationId: null,
            idempotencyKey: 'arasb-corpus-semantic-release-probe-2026-12-02',
          });
          aiProbe = {
            modelUsed: answer.aiRun.modelUsed,
            providerMode: answer.providerMode,
            groundingStatus: answer.groundingStatus,
            abstained: answer.abstained,
            handoffTriggered: answer.handoffTriggered,
            responseText: answer.responseText.slice(0, 1800),
            citations: answer.citations.map((citation) => ({
              sourceCode: citation.sourceCode,
              sourceTitle: citation.sourceTitle,
              excerpt: citation.excerpt.slice(0, 300),
              documentId: citation.documentId ?? null,
              chunkId: citation.chunkId ?? null,
              similarityScore: citation.similarityScore ?? null,
            })),
            providerError: answer.providerError,
          };
        } else {
          aiProbe = { skipped: true, reason: 'CORPUS_SEMANTIC_INDEX_INCOMPLETE' };
        }
      }

      return {
        statusCode: 200,
        headers: {
          ...DEFAULT_JSON_HEADERS,
          'Cache-Control': 'no-store, max-age=0',
          'Referrer-Policy': 'no-referrer',
        },
        body: { ok: true, documentCode, status: document.status, approvalState: document.approvalState, progress, aiProbe },
      };
    }

    // Bounded internal worker for semantic reindexing of DRAFT knowledge only.
    // Uses the same authenticated worker secret as the existing privacy/webhook workers.
    if (pathname === '/api/v1/internal/workers/knowledge-reindex' && method === 'POST') {
      assertInternalWorkerAuthorized(req, env);
      const body = req.body ? parseJsonBody(req.body) : {};
      const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
      const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : '';
      const offset = typeof body.offset === 'number' ? body.offset : 0;
      const batchSize = typeof body.batchSize === 'number' ? body.batchSize : 16;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

      if (!uuidPattern.test(tenantId) || !uuidPattern.test(documentId)) {
        throw new V1AuthError(400, 'KNOWLEDGE_REINDEX_INVALID_SCOPE', 'شناسه مستأجر یا سند معتبر نیست.');
      }
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 100_000 ||
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 16
      ) {
        throw new V1AuthError(400, 'KNOWLEDGE_REINDEX_INVALID_BATCH', 'بازه بازسازی معتبر نیست.');
      }

      const internalCaller: V1CallerContext = {
        tenantId,
        appUserId: 'radmux-internal-knowledge-reindex',
        firebaseUid: 'radmux-internal-knowledge-reindex',
        email: null,
        displayName: 'RADMUX Internal Knowledge Reindex Worker',
        roleName: 'tenant_owner',
        permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
        isSandboxMode: false,
      };
      const repository = getRepo();
      const documents = await repository.listKnowledgeDocuments(internalCaller);
      const document = documents.find((item) => item.id === documentId && item.tenantId === tenantId);
      if (!document) {
        throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند در فضای کاری مشخص‌شده یافت نشد.');
      }
      if (document.status === 'archived' || document.approvalState === 'archived' || document.approvalState === 'rejected') {
        throw new V1AuthError(409, 'KNOWLEDGE_REINDEX_DOCUMENT_NOT_REINDEXABLE', 'سند بایگانی‌شده یا ردشده قابل بازسازی نیست.');
      }

      const progress = await repository.reindexKnowledgeDocumentEmbeddings(
        internalCaller,
        documentId,
        offset,
        batchSize,
      );
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: true,
          documentId,
          processed: progress.processed,
          nextOffset: progress.nextOffset,
          remaining: progress.remaining,
          complete: progress.complete,
          publicationChanged: false,
        },
      };
    }

    // ------------------------------------------------------------------------
    // 1. Public Website Widget & Portal Endpoints (with CORS & OPTIONS preflight)
    // ------------------------------------------------------------------------
    if (isPublicEndpoint) {
      if (method === 'OPTIONS') {
        const widgetKeyParam =
          parsedUrl.searchParams.get('key')?.trim() ||
          parsedUrl.searchParams.get('publicWidgetKey')?.trim() ||
          readHeader(req.headers, 'x-radmux-widget-key')?.trim();
        const trustedOrigin = extractTrustedOriginHostname(req);
        if (widgetKeyParam && trustedOrigin) {
          await getRepo().getPublicWidgetConfigByKey({
            publicWidgetKey: widgetKeyParam,
            originDomain: trustedOrigin,
          });
        }
        return {
          statusCode: 204,
          headers: responseHeaders,
          body: { ok: true },
        };
      }

      if (!KNOWN_PUBLIC_V1_PATHS.has(pathname)) {
        return {
          statusCode: 404,
          headers: responseHeaders,
          body: {
            ok: false,
            code: 'ENDPOINT_NOT_FOUND',
            error: {
              code: 'ENDPOINT_NOT_FOUND',
              message: `مسیر درخواستی (${method} ${pathname}) در API نسخه ۱ یافت نشد.`,
            },
          },
        };
      }
    }

    if (pathname === '/api/v1/public/tenant' && method === 'GET') {
      const repo = getRepo();
      const branding = await repo.resolvePublicTenantBranding({
        tenantId: parsedUrl.searchParams.get('tenantId') ?? undefined,
        slug:
          parsedUrl.searchParams.get('slug') ??
          parsedUrl.searchParams.get('tenantSlug') ??
          undefined,
        domain: parsedUrl.searchParams.get('domain') ?? undefined,
      });
      return {
        statusCode: 200,
        headers: responseHeaders,
        body: { ok: true, tenant: branding, branding },
      };
    }

    if (pathname === '/api/v1/public/widget/config' && method === 'GET') {
      const publicWidgetKey =
        parsedUrl.searchParams.get('key')?.trim() ||
        parsedUrl.searchParams.get('publicWidgetKey')?.trim() ||
        readHeader(req.headers, 'x-radmux-widget-key')?.trim() ||
        '';
      if (!publicWidgetKey) {
        throw new V1AuthError(
          400,
          'INVALID_WIDGET_KEY',
          'کلید عمومی ویجت (key یا هدر X-Radmux-Widget-Key) الزامی است.',
        );
      }
      const trustedOrigin = extractTrustedOriginHostname(req) || 'localhost';
      const configRes = await getRepo().getPublicWidgetConfigByKey({
        publicWidgetKey,
        originDomain: trustedOrigin,
      });
      return {
        statusCode: 200,
        headers: responseHeaders,
        body: {
          ok: true,
          installation: configRes.installation,
          widget: configRes.installation,
          allowedDomains: configRes.allowedDomains,
          verifiedOrigin: configRes.verifiedOrigin,
        },
      };
    }

    if (pathname === '/api/v1/public/widget/session' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const publicWidgetKey = String(
        body.publicWidgetKey ?? readHeader(req.headers, 'x-radmux-widget-key') ?? '',
      ).trim();
      if (!publicWidgetKey) {
        throw new V1AuthError(400, 'INVALID_WIDGET_KEY', 'کلید عمومی ویجت (publicWidgetKey) الزامی است.');
      }

      // Strictly derive Origin from trusted HTTP headers (ignore spoofable body.originDomain)
      const trustedOrigin = extractTrustedOriginHostname(req);
      if (!trustedOrigin) {
        throw new V1AuthError(
          403,
          'WIDGET_ORIGIN_REQUIRED',
          'هدر معتبر Origin یا Referer برای شروع نشست عمومی ویجت الزامی است.',
        );
      }

      const created = await getRepo().createPublicWidgetSession({
        publicWidgetKey,
        originDomain: trustedOrigin,
        visitorName: String(body.visitorName ?? 'بازدیدکننده وب‌سایت'),
        visitorPhone: String(body.visitorPhone ?? ''),
        visitorEmail: body.visitorEmail ? String(body.visitorEmail) : undefined,
        clientIp: extractClientIp(req),
      });

      return {
        statusCode: 201,
        headers: responseHeaders,
        body: {
          ok: true,
          session: created.session,
          installation: created.installation,
          conversation: created.conversation,
        },
      };
    }

    if (pathname === '/api/v1/public/widget/messages' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const authHeader = readHeader(req.headers, 'authorization');
      const tokenFromHeader =
        authHeader && authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : undefined;
      const sessionToken = String(tokenFromHeader ?? body.sessionToken ?? '').trim();
      const trustedOrigin = extractTrustedOriginHostname(req);

      const result = await getRepo().sendPublicWidgetMessage({
        sessionToken,
        body: String(body.body ?? ''),
        originDomain: trustedOrigin || undefined,
      });

      return {
        statusCode: 200,
        headers: responseHeaders,
        body: {
          ok: true,
          conversation: result.conversation,
          customerMessage: result.customerMessage,
          aiTurn: result.aiTurn,
        },
      };
    }

    if (
      (pathname === '/api/v1/public/widget/session/revoke' ||
        pathname === '/api/v1/public/widget/revoke') &&
      method === 'POST'
    ) {
      const body = parseJsonBody(req.body);
      const authHeader = readHeader(req.headers, 'authorization');
      const tokenFromHeader =
        authHeader && authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : undefined;
      const candidateWidgetToken =
        tokenFromHeader && tokenFromHeader.startsWith('wsession_')
          ? tokenFromHeader
          : body.sessionToken
            ? String(body.sessionToken).trim()
            : undefined;

      if (candidateWidgetToken) {
        const revoked = await getRepo().revokePublicWidgetSession({
          sessionToken: candidateWidgetToken,
        });
        return {
          statusCode: 200,
          headers: responseHeaders,
          body: { ok: true, ...revoked },
        };
      }

      const caller = await resolveCallerContext(req, deps, env);
      const sessionId = String(body.sessionId ?? '').trim();
      const revoked = await getRepo().revokePublicWidgetSession({
        sessionId,
        caller,
      });
      return {
        statusCode: 200,
        headers: responseHeaders,
        body: { ok: true, ...revoked },
      };
    }

    if (pathname === '/api/v1/public/portal/tickets' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const publicWidgetKey = String(
        body.publicWidgetKey ?? readHeader(req.headers, 'x-radmux-widget-key') ?? '',
      ).trim();
      if (!publicWidgetKey) {
        throw new V1AuthError(
          400,
          'INVALID_WIDGET_KEY',
          'ثبت تیکت عمومی بدون کلید معتبر نصب ویجت (publicWidgetKey) مجاز نیست.',
        );
      }

      const trustedOrigin = extractTrustedOriginHostname(req);
      if (!trustedOrigin) {
        throw new V1AuthError(
          403,
          'WIDGET_ORIGIN_REQUIRED',
          'هدر معتبر Origin یا Referer برای ثبت تیکت پرتال عمومی الزامی است.',
        );
      }

      const ticket = await getRepo().createPublicPortalTicket({
        publicWidgetKey,
        originDomain: trustedOrigin,
        title: String(body.title ?? ''),
        description: body.description ? String(body.description) : undefined,
        category: (body.category as any) ?? 'general_inquiry',
        priority: (body.priority as any) ?? 'medium',
        customerName: String(body.customerName ?? ''),
        customerEmail: body.customerEmail ? String(body.customerEmail) : undefined,
      });

      return {
        statusCode: 201,
        headers: responseHeaders,
        body: { ok: true, ticket },
      };
    }

    // ------------------------------------------------------------------------
    // 1A. Team Invitation Redemption (/api/v1/team/invitations/accept)
    //     Caller is authenticated via Firebase ID Token (or dev/test sandbox)
    //     but does NOT yet hold an active tenant membership.
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/team/invitations/accept' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const authHeader = readHeader(req.headers, 'authorization');
      const sandboxHeader = readHeader(req.headers, 'x-radmux-dev-sandbox');
      const sandboxAllowed = isV1SandboxAllowed(env);

      let firebaseUid = '';
      let email = '';
      let emailVerified = false;
      let fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';

      if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
        const bearerToken = authHeader.slice(7).trim();
        if (bearerToken.startsWith('test_invite_acceptor_') && sandboxAllowed) {
          const parts = bearerToken.replace(/^test_invite_acceptor_/, '').split('__');
          firebaseUid = parts[0] || `fb-invite-${Date.now().toString(36)}`;
          email = parts[1] || String(body.email ?? '');
          emailVerified = true;
        } else {
          const verifyFn = deps.verifyToken ?? verifyFirebaseIdToken;
          try {
            const claims = await verifyFn(bearerToken, { env });
            firebaseUid = claims.sub;
            email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
            emailVerified = (claims as unknown as { readonly email_verified?: boolean }).email_verified === true;
            fullName = fullName || claims.name || '';
          } catch (err) {
            if (err instanceof FirebaseAuthConfigError) {
              throw new V1AuthError(503, err.code, err.message);
            }
            throw new V1AuthError(401, 'INVALID_BEARER_TOKEN', 'توکن احراز هویت برای پذیرش دعوت‌نامه معتبر نیست.');
          }
        }
      } else if (sandboxHeader === 'true' && sandboxAllowed) {
        firebaseUid =
          readHeader(req.headers, 'x-radmux-sandbox-uid')?.trim() ||
          (typeof body.firebaseUid === 'string' ? body.firebaseUid.trim() : '');
        email =
          readHeader(req.headers, 'x-radmux-sandbox-email')?.trim() ||
          (typeof body.email === 'string' ? body.email.trim() : '');
        emailVerified = true;
        if (!firebaseUid) {
          throw new V1AuthError(401, 'UNAUTHENTICATED', 'شناسه کاربر برای پذیرش دعوت‌نامه ارسال نشده است.');
        }
      } else {
        throw new V1AuthError(
          401,
          'UNAUTHENTICATED',
          'برای پذیرش دعوت‌نامه همکار، ورود به حساب کاربری الزامی است.',
        );
      }

      if (!email || !emailVerified) {
        throw new V1AuthError(403, 'INVITE_EMAIL_NOT_VERIFIED', 'برای پذیرش دعوت‌نامه، ورود با ایمیل تأییدشده Firebase الزامی است.');
      }

      const accepted = await getRepo().acceptTeamInvitation({
        token: String(body.token ?? body.inviteToken ?? ''),
        firebaseUid,
        email,
        fullName: fullName || undefined,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...accepted },
      };
    }

    // ------------------------------------------------------------------------
    // 1B. Customer Portal Application Endpoints (/api/v1/portal/*)
    // ------------------------------------------------------------------------
    if (pathname.startsWith('/api/v1/portal/')) {
      if (!KNOWN_PORTAL_V1_PATHS.has(pathname)) {
        return {
          statusCode: 404,
          headers: DEFAULT_JSON_HEADERS,
          body: {
            ok: false,
            code: 'PORTAL_ENDPOINT_NOT_FOUND',
            error: {
              code: 'PORTAL_ENDPOINT_NOT_FOUND',
              message: `مسیر پرتال مشتریان (${method} ${pathname}) یافت نشد.`,
            },
          },
        };
      }

      const repo = getRepo();
      const portalCaller = await resolveCustomerPortalCallerContext(
        req,
        deps,
        env,
        repo,
        parsedUrl,
      );
      const portalMemoryDto = (memory: CustomerPortalMemoryRecord) =>
        toCustomerPortalMemoryDto(memory);

      if (
        (pathname === '/api/v1/portal/me' && method === 'GET') ||
        (pathname === '/api/v1/portal/overview' && method === 'GET') ||
        (pathname === '/api/v1/portal/auth/associate' && method === 'POST')
      ) {
        const body = method === 'POST' ? parseJsonBody(req.body) : {};
        let overview = await repo.associateOrGetCustomerPortalOverview({
          tenantId: portalCaller.tenantId,
          firebaseUid: portalCaller.firebaseUid,
          // resolveCustomerPortalCallerContext already verified the Firebase email
          // or explicitly resolved a server-gated non-production sandbox identity.
          // Preserve that decision across this idempotent second repository call.
          emailVerified: portalCaller.emailVerified,
          email: portalCaller.email,
          phone: typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : portalCaller.phone,
          fullName:
            typeof body.fullName === 'string' && body.fullName.trim()
              ? body.fullName.trim()
              : portalCaller.fullName,
          companyName:
            typeof body.companyName === 'string' && body.companyName.trim()
              ? body.companyName.trim()
              : portalCaller.companyName,
        });
        if (
          method === 'POST' &&
          (body.fullName !== undefined ||
            body.phone !== undefined ||
            body.companyName !== undefined ||
            body.city !== undefined)
        ) {
          overview = await repo.updateCustomerPortalProfile(
            {
              ...portalCaller,
              portalAccountId: overview.account.id,
              customerId: overview.account.customerId,
            },
            {
              fullName: typeof body.fullName === 'string' ? body.fullName : undefined,
              phone: typeof body.phone === 'string' ? body.phone : undefined,
              companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
              city: typeof body.city === 'string' ? body.city : undefined,
            },
          );
        }
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, overview, account: overview.account, customer: overview.customer },
        };
      }

      if (pathname === '/api/v1/portal/customer-memories' && method === 'GET') {
        const memories = await repo.listCustomerPortalMemories(portalCaller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, memories: memories.map(portalMemoryDto) },
        };
      }

      if (
        (pathname === '/api/v1/portal/customer-memories/confirm' ||
          pathname === '/api/v1/portal/customer-memories/revoke') &&
        method === 'POST'
      ) {
        const body = parseJsonBody(req.body);
        const memoryId = typeof body.memoryId === 'string' ? body.memoryId.trim() : '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(memoryId)) {
          throw new V1AuthError(400, 'CUSTOMER_MEMORY_ID_INVALID', 'شناسه حافظه معتبر نیست.');
        }
        const action = pathname.endsWith('/confirm') ? 'confirm' : 'revoke';
        if (
          action === 'confirm' &&
          body.expiresAt !== undefined &&
          body.expiresAt !== null &&
          (typeof body.expiresAt !== 'string' || body.expiresAt.length > 64)
        ) {
          throw new V1AuthError(400, 'CUSTOMER_MEMORY_EXPIRY_INVALID', 'زمان انقضای حافظه معتبر نیست.');
        }
        const expiresAt =
          action === 'confirm' && typeof body.expiresAt === 'string' ? body.expiresAt : null;
        const memory = await repo.reviewCustomerPortalMemory(portalCaller, memoryId, {
          action,
          expiresAt,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, memory: portalMemoryDto(memory) },
        };
      }

      if (pathname === '/api/v1/portal/profile' && (method === 'PATCH' || method === 'PUT')) {
        const body = parseJsonBody(req.body);
        const overview = await repo.updateCustomerPortalProfile(portalCaller, body as any);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, overview, account: overview.account },
        };
      }

      if (pathname === '/api/v1/portal/conversations') {
        if (method === 'GET') {
          const conversations = await repo.listCustomerPortalConversations(portalCaller);
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, conversations },
          };
        }
        if (method === 'POST') {
          const body = parseJsonBody(req.body);
          const created = await repo.createCustomerPortalConversation(portalCaller, {
            subject: String(body.subject ?? ''),
            initialMessage: String(body.initialMessage ?? ''),
            priority: readV1Priority(body.priority),
          });
          return {
            statusCode: 201,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, ...created },
          };
        }
        if (method === 'PATCH') {
          const body = parseJsonBody(req.body);
          const conversationId = String(body.conversationId ?? body.id ?? '');
          const conversation = await repo.updateCustomerPortalConversationStatus(
            portalCaller,
            conversationId,
            {
              action:
                body.action === 'mark_resolved' ? 'mark_resolved' : 'request_human_handoff',
              reason: body.reason ? String(body.reason) : undefined,
            },
          );
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, conversation },
          };
        }
      }

      if (pathname === '/api/v1/portal/conversations/messages' && method === 'POST') {
        const body = parseJsonBody(req.body);
        const conversationId = String(body.conversationId ?? '');
        const result = await repo.appendCustomerPortalMessage(portalCaller, conversationId, {
          body: String(body.body ?? ''),
          requestHumanHandoff: Boolean(body.requestHumanHandoff),
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...result },
        };
      }

      if (pathname === '/api/v1/portal/tickets') {
        if (method === 'GET') {
          const rawTickets = await repo.listCustomerPortalTickets(portalCaller);
          const tickets = rawTickets.map((t) => ({
            ...t,
            comments: (t.events ?? [])
              .filter((e) => Boolean(e.commentBody))
              .map((e) => ({
                id: e.id,
                body: e.commentBody ?? '',
                visibility: e.eventType === 'internal_comment' ? 'internal_comment' : 'public',
                actorName: e.actorName,
                createdAt: e.createdAt,
              })),
          }));
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, tickets },
          };
        }
        if (method === 'POST') {
          const body = parseJsonBody(req.body);
          const rawTicket = await repo.createCustomerPortalTicket(portalCaller, {
            title: String(body.title ?? ''),
            description: String(body.description ?? ''),
            category: (body.category as any) ?? 'general_inquiry',
            priority: (body.priority as any) ?? 'medium',
            linkedConversationId: body.linkedConversationId
              ? String(body.linkedConversationId)
              : null,
          });
          const ticket = {
            ...rawTicket,
            comments: (rawTicket.events ?? [])
              .filter((e) => Boolean(e.commentBody))
              .map((e) => ({
                id: e.id,
                body: e.commentBody ?? '',
                visibility: e.eventType === 'internal_comment' ? 'internal_comment' : 'public',
                actorName: e.actorName,
                createdAt: e.createdAt,
              })),
          };
          return {
            statusCode: 201,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, ticket },
          };
        }
      }

      if (pathname === '/api/v1/portal/tickets/reply' && method === 'POST') {
        const body = parseJsonBody(req.body);
        const ticketId = String(body.ticketId ?? body.id ?? '');
        const rawTicket = await repo.replyCustomerPortalTicket(portalCaller, ticketId, {
          commentBody: String(body.commentBody ?? body.body ?? ''),
          reopenIfResolved: body.reopenIfResolved !== false,
        });
        const ticket = {
          ...rawTicket,
          comments: (rawTicket.events ?? [])
            .filter((e) => Boolean(e.commentBody))
            .map((e) => ({
              id: e.id,
              body: e.commentBody ?? '',
              visibility: e.eventType === 'internal_comment' ? 'internal_comment' : 'public',
              actorName: e.actorName,
              createdAt: e.createdAt,
            })),
        };
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ticket },
        };
      }

      if (pathname === '/api/v1/portal/voice/sessions') {
        if (method === 'GET') {
          const sessions = await repo.listCustomerPortalVoiceSessions(portalCaller);
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, sessions },
          };
        }
        if (method === 'POST') {
          const body = parseJsonBody(req.body);
          const reqIdemKey =
            readHeader(req.headers, 'idempotency-key') ??
            readHeader(req.headers, 'x-idempotency-key') ??
            (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);
          const session = await repo.startCustomerPortalVoiceSession(portalCaller, {
            conversationId: body.conversationId ? String(body.conversationId) : null,
            connectionMode:
              body.connectionMode === 'partial_text_relay' ? 'partial_text_relay' : 'live_webrtc',
            idempotencyKey: reqIdemKey,
          });
          return {
            statusCode: 201,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, session },
          };
        }
      }

      if (pathname === '/api/v1/portal/voice/knowledge-search' && method === 'POST') {
        const body = parseJsonBody(req.body);
        const sessionId = String(body.sessionId ?? '').trim();
        const query = String(body.query ?? '').trim();
        if (!sessionId || !query || query.length > 500) {
          throw new V1AuthError(
            400,
            'VOICE_KNOWLEDGE_QUERY_INVALID',
            'شناسه نشست یا عبارت جست‌وجوی دانش معتبر نیست.',
          );
        }
        const policyWarning = detectUnsupportedLiveBusinessDataIntent(query, {
          tenantId: portalCaller.tenantId,
        });
        const matches = policyWarning
          ? []
          : await repo.searchCustomerPortalVoiceKnowledge(portalCaller, sessionId, query, 5);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: {
            ok: true,
            query,
            policyWarning,
            matches: matches.map((match) => ({
              citation: match.citation,
              content: match.content,
            })),
          },
        };
      }

      if (pathname === '/api/v1/portal/voice/turns' && method === 'POST') {
        const body = parseJsonBody(req.body);
        const sessionId = String(body.sessionId ?? '');
        const reqIdemKey =
          readHeader(req.headers, 'idempotency-key') ??
          readHeader(req.headers, 'x-idempotency-key') ??
          (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);
        const turnResult = await repo.processCustomerPortalVoiceTurn(portalCaller, sessionId, {
          spokenText: String(body.spokenText ?? body.callerTranscript ?? ''),
          audioBase64: typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined,
          audioMimeType: typeof body.audioMimeType === 'string' ? body.audioMimeType : undefined,
          interrupted: Boolean(body.interrupted),
          endSession: Boolean(body.endSession),
          idempotencyKey: reqIdemKey,
          liveResponseText: typeof body.liveResponseText === 'string' ? body.liveResponseText : undefined,
          liveKnowledgeQuery: typeof body.liveKnowledgeQuery === 'string' ? body.liveKnowledgeQuery : undefined,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...turnResult },
        };
      }

      if (pathname === '/api/v1/portal/notifications') {
        if (method === 'GET') {
          const notifications = await repo.listCustomerPortalNotifications(portalCaller);
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, notifications },
          };
        }
        if (method === 'PATCH') {
          const body = parseJsonBody(req.body);
          const notificationId = String(body.id ?? body.notificationId ?? 'all');
          const res = await repo.markCustomerPortalNotificationRead(
            portalCaller,
            notificationId,
          );
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, ...res },
          };
        }
      }

      if (pathname === '/api/v1/portal/account/export' && method === 'GET') {
        const exportBundle = await repo.exportCustomerPortalData(portalCaller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, exportData: exportBundle, ...exportBundle },
        };
      }

      if (pathname === '/api/v1/portal/account/deletion-request' && method === 'POST') {
        const body = parseJsonBody(req.body);
        const request = await repo.requestCustomerPortalDeletion(
          portalCaller,
          typeof body.reason === 'string' ? body.reason : undefined,
        );
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, request },
        };
      }

      if (pathname === '/api/v1/portal/voice/live-token' && method === 'POST') {
        const body = parseJsonBody(req.body);
        const liveToken = await repo.createCustomerPortalVoiceLiveToken(portalCaller, {
          sessionId: typeof body.sessionId === 'string' ? body.sessionId : null,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, liveToken, ...liveToken },
        };
      }

      return {
        statusCode: 404,
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: false,
          error: {
            code: 'PORTAL_ENDPOINT_NOT_FOUND',
            message: `مسیر پرتال مشتریان (${method} ${pathname}) یافت نشد.`,
          },
        },
      };
    }

    if (!KNOWN_WORKSPACE_V1_PATHS.has(pathname)) {
      return {
        statusCode: 404,
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: false,
          code: 'ENDPOINT_NOT_FOUND',
          error: {
            code: 'ENDPOINT_NOT_FOUND',
            message: `مسیر درخواستی (${method} ${pathname}) در API نسخه ۱ یافت نشد.`,
          },
        },
      };
    }

    // ------------------------------------------------------------------------
    // Authenticate & Authorize Internal Workspace Caller (Application A)
    // ------------------------------------------------------------------------
    const repo = getRepo();
    const caller = await resolveCallerContext(req, deps, env);

    // ------------------------------------------------------------------------
    // 2. Dashboard Metrics & Product Readiness
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/dashboard/metrics' && method === 'GET') {
      const metrics = await repo.getDashboardMetrics(caller);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, metrics },
      };
    }

    if (pathname === '/api/v1/health/product-readiness' && method === 'GET') {
      const allowedHealthRoles = new Set([
        'super_admin',
        'tenant_owner',
        'tenant_admin',
        'operations_manager',
      ]);
      if (!allowedHealthRoles.has(caller.roleName)) {
        return {
          statusCode: 403,
          headers: DEFAULT_JSON_HEADERS,
          body: {
            ok: false,
            error: {
              code: 'PRODUCT_HEALTH_FORBIDDEN',
              message:
                'دسترسی به مرکز سلامت محصول فقط برای نقش‌های مدیریتی و مهندسی مجاز است.',
            },
          },
        };
      }
      const readiness = await repo.getProductHealthReadinessMatrix(caller);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, readiness, matrix: readiness },
      };
    }

    // ------------------------------------------------------------------------
    // 3. CRM Customers (/api/v1/customers)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/customers') {
      if (method === 'GET') {
        const customerId = parsedUrl.searchParams.get('id');
        if (customerId) {
          const customer = await repo.getCustomerById(caller, customerId);
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, customer },
          };
        }
        const customers = await repo.listCustomers(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, customers },
        };
      }

      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        if (body.tenantId && String(body.tenantId) !== caller.tenantId) {
          assertTenantBoundary(caller, String(body.tenantId));
        }
        const customer = await repo.createCustomer(caller, {
          fullName: String(body.fullName ?? ''),
          companyName: body.companyName ? String(body.companyName) : undefined,
          phone: String(body.phone ?? ''),
          email: body.email ? String(body.email) : undefined,
          city: body.city ? String(body.city) : undefined,
          segment: body.segment as any,
          leadStage: body.leadStage as any,
          interestedProduct: body.interestedProduct ? String(body.interestedProduct) : undefined,
          tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
          notesSummary: body.notesSummary ? String(body.notesSummary) : undefined,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, customer },
        };
      }

      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const customerId = String(body.id ?? parsedUrl.searchParams.get('id') ?? '');
        const customer = await repo.updateCustomer(caller, customerId, body as any);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, customer },
        };
      }
    }

    // ------------------------------------------------------------------------
    // 2A.4 Customer Memory Review Queue (tenant/customer scoped, never auto-approved)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/customers/memories') {
      if (method === 'GET') {
        const customerId = String(parsedUrl.searchParams.get('customerId') ?? '').trim();
        if (!customerId) {
          throw new V1AuthError(400, 'CUSTOMER_ID_REQUIRED', 'شناسه مشتری برای دریافت حافظه‌ها الزامی است.');
        }
        const memories = await repo.listCustomerMemories(caller, customerId);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: {
            ok: true,
            memories,
            canReview: caller.permissions.includes('tenant.settings.manage'),
          },
        };
      }

      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const customerId = String(body.customerId ?? '').trim();
        const memoryType = String(body.memoryType ?? 'fact');
        if (!customerId) {
          throw new V1AuthError(400, 'CUSTOMER_ID_REQUIRED', 'شناسه مشتری برای ثبت حافظه الزامی است.');
        }
        if (!['fact', 'preference', 'intent', 'summary'].includes(memoryType)) {
          throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_TYPE', 'نوع حافظه مشتری معتبر نیست.');
        }
        const sourceConversationId = typeof body.sourceConversationId === 'string' ? body.sourceConversationId.trim() : '';
        const sourceMessageId = typeof body.sourceMessageId === 'string' ? body.sourceMessageId.trim() : '';
        if (!sourceConversationId || !sourceMessageId) {
          throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_REQUIRED', 'برای ثبت حافظه، گفتگوی منبع و پیام معتبر همان مشتری الزامی است.');
        }
        const memory = await repo.createCustomerMemory(caller, customerId, {
          memoryType: memoryType as 'fact' | 'preference' | 'intent' | 'summary',
          content: String(body.content ?? ''),
          confidence: body.confidence === undefined ? undefined : Number(body.confidence),
          sourceConversationId,
          sourceMessageId,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, memory },
        };
      }

      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const customerId = String(body.customerId ?? parsedUrl.searchParams.get('customerId') ?? '').trim();
        const memoryId = String(body.memoryId ?? parsedUrl.searchParams.get('memoryId') ?? '').trim();
        const reviewState = String(body.reviewState ?? '');
        const verificationStatus = body.verificationStatus
          ? String(body.verificationStatus)
          : undefined;
        const decisionReason = typeof body.decisionReason === 'string' ? body.decisionReason.trim() : '';
        if (decisionReason.length < 8 || decisionReason.length > 500) {
          throw new V1AuthError(400, 'CUSTOMER_MEMORY_REVIEW_REASON_REQUIRED', 'دلیل تصمیم باید بین ۸ تا ۵۰۰ نویسه باشد.');
        }
        if (!customerId || !memoryId) {
          throw new V1AuthError(400, 'CUSTOMER_MEMORY_ID_REQUIRED', 'شناسه مشتری و حافظه برای بررسی الزامی است.');
        }
        if (!['approved', 'rejected', 'revoked'].includes(reviewState)) {
          throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_REVIEW_STATE', 'وضعیت بررسی حافظه معتبر نیست.');
        }
        if (verificationStatus && verificationStatus !== 'staff_verified') {
          throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_VERIFICATION', 'مسیر مدیریتی فقط اجازه تأیید کارشناسی را دارد.');
        }
        const memory = await repo.reviewCustomerMemory(caller, customerId, memoryId, {
          reviewState: reviewState as 'approved' | 'rejected' | 'revoked',
          verificationStatus: verificationStatus as 'staff_verified' | undefined,
          expiresAt: body.expiresAt ? String(body.expiresAt) : null,
          decisionReason,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, memory },
        };
      }
    }

    // ------------------------------------------------------------------------
    // 2B. Multi-Tenant Provisioning & Analytics (/api/v1/tenants, /api/v1/analytics/overview)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/tenants') {
      if (method === 'GET') {
        const tenants = await repo.listTenantsForCaller(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, tenants },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const tenant = await repo.createTenantProvisioning(caller, {
          name: String(body.name ?? ''),
          slug: String(body.slug ?? ''),
          primaryDomain: body.primaryDomain ? String(body.primaryDomain) : undefined,
          supportPhone: body.supportPhone ? String(body.supportPhone) : undefined,
          supportEmail: body.supportEmail ? String(body.supportEmail) : undefined,
          workingHoursFa: body.workingHoursFa ? String(body.workingHoursFa) : undefined,
          planCode: (body.planCode as any) ?? 'growth',
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, tenant },
        };
      }
    }

    if (pathname === '/api/v1/analytics/overview' && method === 'GET') {
      const rangeDaysParam = parsedUrl.searchParams.get('rangeDays');
      const channelParam = parsedUrl.searchParams.get('channel');
      const analytics = await repo.getAnalyticsOverview(caller, {
        rangeDays: rangeDaysParam ? Number(rangeDaysParam) : 14,
        channel: channelParam ?? 'all',
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, analytics },
      };
    }

    if (pathname === '/api/v1/customers/duplicates' && method === 'GET') {
      const duplicates = await repo.scanCrmDuplicates(caller);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...duplicates },
      };
    }

    if (pathname === '/api/v1/customers/claim-token' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const created = await repo.createCustomerClaimInvitation(caller, {
        customerId: String(body.customerId ?? ''),
        invitedEmail: body.invitedEmail ? String(body.invitedEmail) : undefined,
        expiresInHours: typeof body.expiresInHours === 'number' ? body.expiresInHours : 48,
      });
      return {
        statusCode: 201,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, claimToken: created.rawClaimToken, ...created },
      };
    }

    // ------------------------------------------------------------------------
    // 4. Conversations & Messages (/api/v1/conversations & /api/v1/conversations/messages)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/conversations') {
      if (method === 'GET') {
        const conversations = await repo.listConversations(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, conversations },
        };
      }

      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        if (body.conversationId) {
          const result = await repo.appendConversationMessage(
            caller,
            String(body.conversationId),
            {
              senderType:
                body.senderType === 'internal_note'
                  ? 'system_note'
                  : ((body.senderType as any) ?? 'human_agent'),
              senderName: body.senderName ? String(body.senderName) : undefined,
              body: String(body.body ?? ''),
              isInternalNote: Boolean(body.isInternalNote || body.senderType === 'internal_note'),
              triggerAiReply: Boolean(body.triggerAiReply),
            },
          );
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, ...result },
          };
        }
        const reqIdemKey =
          readHeader(req.headers, 'idempotency-key') ??
          readHeader(req.headers, 'x-idempotency-key') ??
          (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);
        const created = await repo.createConversation(caller, {
          customerId: body.customerId ? String(body.customerId) : null,
          customerName: String(body.customerName ?? ''),
          customerCompany: body.customerCompany ? String(body.customerCompany) : undefined,
          customerPhone: body.customerPhone ? String(body.customerPhone) : undefined,
          subject: String(body.subject ?? ''),
          channel: body.channel as any,
          priority: readV1Priority(body.priority),
          initialMessage: body.initialMessage ? String(body.initialMessage) : undefined,
          autoAiReply: body.autoAiReply !== false,
          idempotencyKey: reqIdemKey,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...created },
        };
      }

      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const conversationId = String(body.id ?? parsedUrl.searchParams.get('id') ?? '');
        const conversation = await repo.updateConversationStatus(caller, conversationId, {
          status: body.status as any,
          assignedAgentName: body.assignedAgentName ? String(body.assignedAgentName) : undefined,
          handoffReason:
            body.handoffReason !== undefined
              ? body.handoffReason === null
                ? null
                : String(body.handoffReason)
              : undefined,
          priority: readV1Priority(body.priority),
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, conversation },
        };
      }
    }

    if (pathname === '/api/v1/conversations/messages' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const conversationId = String(body.conversationId ?? '');
      const result = await repo.appendConversationMessage(caller, conversationId, {
        senderType: (body.senderType as any) ?? 'human_agent',
        senderName: body.senderName ? String(body.senderName) : undefined,
        body: String(body.body ?? ''),
        isInternalNote: Boolean(body.isInternalNote),
        triggerAiReply: Boolean(body.triggerAiReply),
      });
      return {
        statusCode: 201,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...result },
      };
    }

    if (pathname === '/api/v1/conversations/bulk' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const ids = Array.isArray(body.conversationIds) ? body.conversationIds.map(String) : [];
      const result = await repo.bulkUpdateConversations(caller, {
        conversationIds: ids,
        status: body.status as any,
        assignedAgentName: body.assignedAgentName ? String(body.assignedAgentName) : undefined,
        priority: readV1Priority(body.priority),
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...result },
      };
    }

    // ------------------------------------------------------------------------
    // 5. Tickets (/api/v1/tickets)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/tickets') {
      if (method === 'GET') {
        const tickets = await repo.listTickets(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, tickets },
        };
      }

      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const ticket = await repo.createTicket(caller, {
          title: String(body.title ?? ''),
          description: body.description ? String(body.description) : undefined,
          category: body.category as any,
          priority: readV1Priority(body.priority),
          customerId: body.customerId ? String(body.customerId) : null,
          customerName: String(body.customerName ?? ''),
          linkedConversationId: body.linkedConversationId
            ? String(body.linkedConversationId)
            : null,
          assigneeName: body.assigneeName ? String(body.assigneeName) : undefined,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ticket },
        };
      }

      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const ticketId = String(body.id ?? parsedUrl.searchParams.get('id') ?? '');
        const ticket = await repo.updateTicket(caller, ticketId, {
          status: body.status as any,
          priority: readV1Priority(body.priority),
          assigneeName: body.assigneeName ? String(body.assigneeName) : undefined,
          commentBody: body.commentBody ? String(body.commentBody) : undefined,
          commentVisibility:
            body.commentVisibility === 'public' ? 'public' : 'internal',
          resolutionSummary: body.resolutionSummary ? String(body.resolutionSummary) : undefined,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ticket },
        };
      }
    }

    if (pathname === '/api/v1/tickets/bulk' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const ids = Array.isArray(body.ticketIds) ? body.ticketIds.map(String) : [];
      const result = await repo.bulkUpdateTickets(caller, {
        ticketIds: ids,
        status: body.status as any,
        priority: readV1Priority(body.priority),
        assigneeName: body.assigneeName ? String(body.assigneeName) : undefined,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...result },
      };
    }

    // ------------------------------------------------------------------------
    // 6. Knowledge Base & RAG (/api/v1/knowledge/*)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/knowledge/documents') {
      if (method === 'GET') {
        const documents = await repo.listKnowledgeDocuments(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, documents },
        };
      }

      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const documentId = String(body.id ?? '');
        const document = await repo.updateKnowledgeDocumentState(caller, documentId, {
          status: body.status as any,
          approvalState: body.approvalState as any,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, document },
        };
      }

      if (method === 'DELETE') {
        const body = req.body ? parseJsonBody(req.body) : {};
        const documentId = String(body.id ?? parsedUrl.searchParams.get('id') ?? '');
        const modeParam = body.mode ?? parsedUrl.searchParams.get('mode');
        const mode = modeParam === 'soft_delete' ? 'soft_delete' : 'archive';
        const result = await repo.archiveOrDeleteKnowledgeDocument(caller, documentId, mode);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, result },
        };
      }
    }

    if (pathname === '/api/v1/knowledge/documents/archive' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const documentId = String(body.id ?? body.documentId ?? '');
      const mode = body.mode === 'soft_delete' ? 'soft_delete' : 'archive';
      const result = await repo.archiveOrDeleteKnowledgeDocument(caller, documentId, mode);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, result },
      };
    }

    if (pathname === '/api/v1/knowledge/ingest' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const rawBase64 = body.fileBytesBase64 ?? body.base64Data;
      const ingestion = await repo.ingestKnowledgeDocument(caller, {
        code: String(body.code ?? ''),
        title: String(body.title ?? ''),
        category: (body.category as any) ?? 'general',
        fileType: String(body.fileType ?? 'MD'),
        content: body.content !== undefined ? String(body.content) : undefined,
        fileBytesBase64: rawBase64 ? String(rawBase64) : undefined,
        fileName: body.fileName ? String(body.fileName) : undefined,
        mimeType: body.mimeType ? String(body.mimeType) : undefined,
        version: body.version ? String(body.version) : '1.0',
        summary: body.summary ? String(body.summary) : undefined,
        authoritativeFor: Array.isArray(body.authoritativeFor)
          ? body.authoritativeFor.map(String)
          : undefined,
        publishImmediately: body.publishImmediately === true,
      });
      return {
        statusCode: 201,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, deduplicated: ingestion.deduplicated, ingestion },
      };
    }

    if (pathname === '/api/v1/knowledge/reindex' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const documentId = String(body.documentId ?? '').trim();
      if (!documentId) {
        throw new V1AuthError(400, 'KNOWLEDGE_DOCUMENT_ID_REQUIRED', 'شناسه سند برای بازسازی Embedding الزامی است.');
      }
      const offset = body.offset === undefined ? 0 : Number(body.offset);
      const batchSize = body.batchSize === undefined ? 8 : Number(body.batchSize);
      if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 16) {
        throw new V1AuthError(400, 'INVALID_KNOWLEDGE_REINDEX_BATCH', 'بازه بازسازی باید offset غیرمنفی و batchSize بین ۱ تا ۱۶ داشته باشد.');
      }

      // Semantic reindex is a non-destructive maintenance operation. It may
      // refresh published documents too; publication and customer eligibility
      // are never changed by this endpoint.
      const reindexDocuments = await repo.listKnowledgeDocuments(caller);
      const reindexDocument = reindexDocuments.find(
        (document) => document.id === documentId && document.tenantId === caller.tenantId,
      );
      if (!reindexDocument) {
        throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند در فضای کاری شما یافت نشد.');
      }
      if (
        reindexDocument.status === 'archived' ||
        reindexDocument.approvalState === 'archived' ||
        reindexDocument.approvalState === 'rejected'
      ) {
        throw new V1AuthError(
          409,
          'KNOWLEDGE_REINDEX_DOCUMENT_NOT_REINDEXABLE',
          'سند بایگانی‌شده یا ردشده قابل بازسازی نیست.',
        );
      }

      const progress = await repo.reindexKnowledgeDocumentEmbeddings(caller, documentId, offset, batchSize);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, progress },
      };
    }

    if (pathname === '/api/v1/knowledge/retrieve' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const matches = await repo.retrieveKnowledgeForTenant(
        caller,
        String(body.query ?? ''),
        typeof body.topK === 'number' ? body.topK : 4,
      );
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, matches },
      };
    }

    // ------------------------------------------------------------------------
    // 7. AI Assistant Config, Versioning, Runs & Orchestration (/api/v1/assistant/*)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/assistant/config') {
      if (method === 'GET') {
        const config = await repo.getAssistantConfig(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, config },
        };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const config = await repo.updateAssistantConfig(caller, {
          ...(body as any),
          changeNote:
            body.changeNote ?? body.changeSummary
              ? String(body.changeNote ?? body.changeSummary)
              : undefined,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, config },
        };
      }
    }

    if (pathname === '/api/v1/assistant/versions' && method === 'GET') {
      const versions = await repo.listAssistantPromptVersions(caller);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, versions },
      };
    }

    if (pathname === '/api/v1/assistant/versions/rollback' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const targetVersion =
        typeof body.versionNumber === 'number'
          ? body.versionNumber
          : String(body.versionId ?? body.id ?? '');
      const config = await repo.rollbackAssistantPromptVersion(caller, targetVersion);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, config },
      };
    }

    if (pathname === '/api/v1/assistant/runs' && method === 'GET') {
      const runs = await repo.listAiRuns(caller);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, runs },
      };
    }

    if (pathname === '/api/v1/assistant/respond' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const reqIdemKey =
        readHeader(req.headers, 'idempotency-key') ??
        readHeader(req.headers, 'x-idempotency-key') ??
        (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);
      const result = await repo.runAiAssistantQuery(caller, {
        queryText: String(body.queryText ?? ''),
        conversationId: body.conversationId ? String(body.conversationId) : null,
        customerName: body.customerName ? String(body.customerName) : undefined,
        idempotencyKey: reqIdemKey,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, result },
      };
    }

    // ------------------------------------------------------------------------
    // 8. Website Widget Configuration (/api/v1/widget/config)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/widget/config') {
      if (method === 'GET') {
        const installation = await repo.getWidgetInstallation(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, installation },
        };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const installation = await repo.updateWidgetInstallation(caller, body as any);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, installation },
        };
      }
    }

    // ------------------------------------------------------------------------
    // 9. Voice Sessions & Turns (/api/v1/voice/sessions & /api/v1/voice/turns)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/voice/sessions') {
      if (method === 'GET') {
        const sessions = await repo.listVoiceSessions(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, sessions },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const reqIdemKey =
          readHeader(req.headers, 'idempotency-key') ??
          readHeader(req.headers, 'x-idempotency-key') ??
          (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);
        const session = await repo.startVoiceSession(caller, {
          customerName: String(body.customerName ?? 'مشتری تماس صوتی'),
          customerPhone: body.customerPhone ? String(body.customerPhone) : undefined,
          customerId: body.customerId ? String(body.customerId) : null,
          portalAccountId: body.portalAccountId ? String(body.portalAccountId) : null,
          conversationId: body.conversationId ? String(body.conversationId) : null,
          firebaseUid: body.firebaseUid ? String(body.firebaseUid) : null,
          direction: body.direction as any,
          connectionMode:
            body.connectionMode === 'live_webrtc' ? 'live_webrtc' : 'partial_text_relay',
          idempotencyKey: reqIdemKey,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, session },
        };
      }
    }

    if (pathname === '/api/v1/voice/live-token' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      if (!sessionId) {
        throw new V1AuthError(400, 'VOICE_SESSION_ID_REQUIRED', 'شناسه نشست صوتی ارسال نشده است.');
      }
      const liveToken = await repo.createVoiceLiveToken(caller, { sessionId });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, liveToken, ...liveToken },
      };
    }

    if (pathname === '/api/v1/voice/knowledge-search' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (!sessionId || !query || query.length > 500) {
        throw new V1AuthError(400, 'VOICE_KNOWLEDGE_QUERY_INVALID', 'شناسه نشست یا عبارت جست‌وجوی دانش معتبر نیست.');
      }
      const policyWarning = detectUnsupportedLiveBusinessDataIntent(query, {
        tenantId: caller.tenantId,
      });
      const matches = policyWarning ? [] : await repo.searchVoiceKnowledge(caller, sessionId, query, 5);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: true,
          query,
          policyWarning,
          matches: matches.map((match) => ({
            citation: match.citation,
            content: match.content,
          })),
        },
      };
    }

    if (pathname === '/api/v1/voice/turns' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const sessionId = String(body.sessionId ?? '');
      const reqIdemKey =
        readHeader(req.headers, 'idempotency-key') ??
        readHeader(req.headers, 'x-idempotency-key') ??
        (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);
      const turnResult = await repo.processVoiceTurn(caller, sessionId, {
        spokenText: String(body.spokenText ?? ''),
        audioBase64: typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined,
        audioMimeType: typeof body.audioMimeType === 'string' ? body.audioMimeType : undefined,
        interrupted: Boolean(body.interrupted),
        endSession: Boolean(body.endSession),
        idempotencyKey: reqIdemKey,
        liveResponseText: typeof body.liveResponseText === 'string' ? body.liveResponseText : undefined,
        liveKnowledgeQuery: typeof body.liveKnowledgeQuery === 'string' ? body.liveKnowledgeQuery : undefined,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...turnResult },
      };
    }

    // ------------------------------------------------------------------------
    // 10. Team Memberships, Notifications & Workspace Settings
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/team/memberships') {
      if (method === 'GET') {
        const members = await repo.listTeamMembers(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, members, memberships: members },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const member = await repo.inviteTeamMember(caller, {
          fullName: String(body.fullName ?? ''),
          email: String(body.email ?? ''),
          roleName: (body.roleName as SystemRoleName) ?? 'support_agent',
          departmentFa: body.departmentFa ? String(body.departmentFa) : undefined,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, member, membership: member },
        };
      }
      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const membershipId = String(body.id ?? body.membershipId ?? '');
        const member = await repo.updateTeamMember(caller, membershipId, {
          roleName: body.roleName ? (body.roleName as SystemRoleName) : undefined,
          status: body.status as any,
          departmentFa: body.departmentFa ? String(body.departmentFa) : undefined,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, member, membership: member },
        };
      }
    }

    if (pathname === '/api/v1/team/invitations') {
      if (method === 'GET') {
        const invitations = await repo.listTeamInvitations(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, invitations },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const created = await repo.createTeamInvitation(caller, {
          email: String(body.email ?? ''),
          fullName: String(body.fullName ?? ''),
          roleName: (body.roleName as SystemRoleName) ?? 'support_agent',
          departmentFa: body.departmentFa ? String(body.departmentFa) : undefined,
          expiresInHours: typeof body.expiresInHours === 'number' ? body.expiresInHours : undefined,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...created },
        };
      }
    }

    if (pathname === '/api/v1/team/invitations/revoke' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const invitation = await repo.revokeTeamInvitation(
        caller,
        String(body.invitationId ?? body.id ?? ''),
      );
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, invitation },
      };
    }

    if (pathname === '/api/v1/privacy/requests') {
      if (method === 'GET') {
        const requests = await repo.listDataPrivacyRequests(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, requests },
        };
      }
      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const request = await repo.reviewDataPrivacyRequest(
          caller,
          String(body.id ?? body.requestId ?? ''),
          {
            status: body.status === 'rejected' ? 'rejected' : 'completed',
            notes: body.notes ? String(body.notes) : undefined,
          },
        );
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, request },
        };
      }
    }

    if (pathname === '/api/v1/integrations/channels') {
      if (method === 'GET') {
        const channels = await repo.listChannelIntegrations(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, channels },
        };
      }
      if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
        const body = parseJsonBody(req.body);
        const channel = await repo.upsertChannelIntegration(caller, {
          channelType: body.channelType as any,
          displayNameFa: body.displayNameFa ? String(body.displayNameFa) : undefined,
          status: body.status as any,
          endpointUrl: body.endpointUrl !== undefined ? String(body.endpointUrl) : undefined,
          configSummary: body.configSummary ? String(body.configSummary) : undefined,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, channel },
        };
      }
    }

    if (pathname === '/api/v1/integrations/webhooks') {
      if (method === 'GET') {
        const webhooks = await repo.listWebhookEndpoints(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, webhooks },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const created = await repo.createWebhookEndpoint(caller, {
          name: String(body.name ?? ''),
          targetUrl: String(body.targetUrl ?? ''),
          subscribedEvents: Array.isArray(body.subscribedEvents)
            ? body.subscribedEvents.map(String)
            : ['conversation.handoff', 'ticket.created'],
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...created },
        };
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = parseJsonBody(req.body);
        const webhook = await repo.updateWebhookEndpoint(
          caller,
          String(body.id ?? ''),
          {
            name: body.name ? String(body.name) : undefined,
            targetUrl: body.targetUrl ? String(body.targetUrl) : undefined,
            subscribedEvents: Array.isArray(body.subscribedEvents)
              ? body.subscribedEvents.map(String)
              : undefined,
            isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
          },
        );
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, webhook },
        };
      }
      if (method === 'DELETE') {
        const body = req.body ? parseJsonBody(req.body) : {};
        const endpointId = String(body.id ?? parsedUrl.searchParams.get('id') ?? '');
        const deleted = await repo.deleteWebhookEndpoint(caller, endpointId);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...deleted },
        };
      }
    }

    if (pathname === '/api/v1/integrations/webhooks/rotate-secret' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const rotated = await repo.rotateWebhookEndpointSecret(
        caller,
        String(body.endpointId ?? body.id ?? ''),
      );
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...rotated },
      };
    }

    if (pathname === '/api/v1/integrations/webhooks/test' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const deliveryLog = await repo.testDispatchWebhook(
        caller,
        String(body.endpointId ?? body.id ?? ''),
        body.eventType ? String(body.eventType) : undefined,
      );
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, deliveryLog },
      };
    }

    if (pathname === '/api/v1/integrations/webhooks/logs' && method === 'GET') {
      const endpointId = parsedUrl.searchParams.get('endpointId') ?? undefined;
      const logs = await repo.listWebhookDeliveryLogs(caller, endpointId);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, logs },
      };
    }

    if (pathname === '/api/v1/billing/subscription') {
      if (method === 'GET') {
        const subscription = await repo.getTenantSubscription(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, subscription },
        };
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = parseJsonBody(req.body);
        const subscription = await repo.updateTenantSubscription(caller, {
          planCode: (body.planCode as any) ?? 'growth',
          status: body.status as any,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, subscription },
        };
      }
    }

    if (pathname === '/api/v1/notifications') {
      if (method === 'GET') {
        const notifications = await repo.listOperatorNotifications(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, notifications },
        };
      }
      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const notificationId = String(body.id ?? body.notificationId ?? 'all');
        const notification = await repo.markOperatorNotificationRead(caller, notificationId);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, notification },
        };
      }
    }

    if (pathname === '/api/v1/settings/workspace') {
      if (method === 'GET') {
        const settings = await repo.getWorkspaceSettings(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, settings },
        };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const sanitizedPatch: Record<string, unknown> = {};
        if (typeof body.displayNameFa === 'string') sanitizedPatch.displayNameFa = body.displayNameFa.trim();
        if (typeof body.legalNameFa === 'string') sanitizedPatch.legalNameFa = body.legalNameFa.trim();
        if (typeof body.supportPhone === 'string') sanitizedPatch.supportPhone = body.supportPhone.trim();
        if (typeof body.supportEmail === 'string') sanitizedPatch.supportEmail = body.supportEmail.trim();
        if (typeof body.workingHoursFa === 'string') sanitizedPatch.workingHoursFa = body.workingHoursFa.trim();
        if (typeof body.primaryDomain === 'string') sanitizedPatch.primaryDomain = body.primaryDomain.trim();
        if (typeof body.customerPortalRegistrationEnabled === 'boolean') {
          sanitizedPatch.customerPortalRegistrationEnabled = body.customerPortalRegistrationEnabled;
        }
        const settings = await repo.updateWorkspaceSettings(caller, sanitizedPatch as any);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, settings },
        };
      }
    }

    return {
      statusCode: 404,
      headers: DEFAULT_JSON_HEADERS,
      body: {
        ok: false,
        code: 'ENDPOINT_NOT_FOUND',
        error: {
          code: 'ENDPOINT_NOT_FOUND',
          message: `مسیر درخواستی (${method} ${pathname}) در API نسخه ۱ یافت نشد.`,
        },
      },
    };
  } catch (err) {
    if (err instanceof V1AuthError) {
      return {
        statusCode: err.statusCode,
        headers: responseHeaders,
        body: {
          ok: false,
          code: err.errorCode,
          error: {
            code: err.errorCode,
            message: err.message,
          },
        },
      };
    }

    const message = err instanceof Error ? err.message : 'خطای داخلی سرور';
    if (message.startsWith('ERR_STORAGE_UPLOAD_FAILED:')) {
      return {
        statusCode: 502,
        headers: responseHeaders,
        body: {
          ok: false,
          code: 'STORAGE_UPLOAD_FAILED',
          error: {
            code: 'STORAGE_UPLOAD_FAILED',
            message,
          },
        },
      };
    }

    return {
      statusCode: 500,
      headers: responseHeaders,
      body: {
        ok: false,
        code: 'INTERNAL_SERVER_ERROR',
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message,
        },
      },
    };
  }
}
