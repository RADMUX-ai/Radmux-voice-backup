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

import { randomUUID } from 'node:crypto';
import {
  resolveTenantContext,
  TenantAuthorizationError,
} from '../auth/authorize-tenant';
import type { ServerEnvironmentMap } from '../auth/firebase-admin';
import { verifyFirebaseIdToken } from '../auth/verify-token';
import { evaluateEnvironmentDiagnostics } from '../config/env-diagnostics';
import {
  type FoundationRepositoryPort,
  SupabaseAdminRestRepository,
  SupabaseConfigError,
} from '../supabase/admin-client';
import {
  assertTenantBoundary,
  DEFAULT_SANDBOX_TENANT_ID,
  getDefaultV1DomainRepository,
  isV1SandboxAllowed,
  normalizeOriginHostname,
  ROLE_PERMISSION_MATRIX,
  V1AuthError,
  type V1DomainRepository,
} from './domain-repository';
import type { SystemRoleName, V1CallerContext } from './types';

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
  readonly verifyToken?: typeof verifyFirebaseIdToken;
  readonly env?: ServerEnvironmentMap;
}

const DEFAULT_JSON_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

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

    if (token.startsWith('wsession_')) {
      throw new V1AuthError(
        403,
        'WIDGET_TOKEN_FORBIDDEN_ON_INTERNAL_API',
        'توکن عمومی ویجت اجازه دسترسی به APIهای داخلی محیط کار را ندارد.',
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
    } catch {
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

  try {
    // ------------------------------------------------------------------------
    // 0. Environment & Provider Diagnostics (GET /api/v1/diagnostics/env)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/diagnostics/env' && method === 'GET') {
      const report = evaluateEnvironmentDiagnostics(env);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, diagnostics: report },
      };
    }

    const repo = deps.repo ?? getDefaultV1DomainRepository(env);

    // ------------------------------------------------------------------------
    // 1. Public Website Widget & Portal Endpoints
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/public/widget/session' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const publicWidgetKey = String(body.publicWidgetKey ?? '').trim();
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

      const created = await repo.createPublicWidgetSession({
        publicWidgetKey,
        originDomain: trustedOrigin,
        visitorName: String(body.visitorName ?? 'بازدیدکننده وب‌سایت'),
        visitorPhone: String(body.visitorPhone ?? ''),
        visitorEmail: body.visitorEmail ? String(body.visitorEmail) : undefined,
        clientIp: extractClientIp(req),
      });

      return {
        statusCode: 201,
        headers: DEFAULT_JSON_HEADERS,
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

      const result = await repo.sendPublicWidgetMessage({
        sessionToken,
        body: String(body.body ?? ''),
        originDomain: trustedOrigin || undefined,
      });

      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: true,
          conversation: result.conversation,
          customerMessage: result.customerMessage,
          aiTurn: result.aiTurn,
        },
      };
    }

    if (pathname === '/api/v1/public/widget/session/revoke' && method === 'POST') {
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
        const revoked = await repo.revokePublicWidgetSession({
          sessionToken: candidateWidgetToken,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ...revoked },
        };
      }

      const caller = await resolveCallerContext(req, deps, env);
      const sessionId = String(body.sessionId ?? '').trim();
      const revoked = await repo.revokePublicWidgetSession({
        sessionId,
        caller,
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...revoked },
      };
    }

    if (pathname === '/api/v1/public/portal/tickets' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const publicWidgetKey = String(body.publicWidgetKey ?? '').trim();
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

      const ticket = await repo.createPublicPortalTicket({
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
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ticket },
      };
    }

    // ------------------------------------------------------------------------
    // Authenticate & Authorize Internal Workspace Caller
    // ------------------------------------------------------------------------
    const caller = await resolveCallerContext(req, deps, env);

    // ------------------------------------------------------------------------
    // 2. Dashboard Metrics (GET /api/v1/dashboard/metrics)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/dashboard/metrics' && method === 'GET') {
      const metrics = await repo.getDashboardMetrics(caller);
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, metrics },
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
        const created = await repo.createConversation(caller, {
          customerId: body.customerId ? String(body.customerId) : null,
          customerName: String(body.customerName ?? ''),
          customerCompany: body.customerCompany ? String(body.customerCompany) : undefined,
          customerPhone: body.customerPhone ? String(body.customerPhone) : undefined,
          subject: String(body.subject ?? ''),
          channel: body.channel as any,
          priority: body.priority as any,
          initialMessage: body.initialMessage ? String(body.initialMessage) : undefined,
          autoAiReply: body.autoAiReply !== false,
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
          priority: body.priority as any,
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
          priority: body.priority as any,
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
          priority: body.priority as any,
          assigneeName: body.assigneeName ? String(body.assigneeName) : undefined,
          commentBody: body.commentBody ? String(body.commentBody) : undefined,
          resolutionSummary: body.resolutionSummary ? String(body.resolutionSummary) : undefined,
        });
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, ticket },
        };
      }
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
    }

    if (pathname === '/api/v1/knowledge/ingest' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const ingestion = await repo.ingestKnowledgeDocument(caller, {
        code: String(body.code ?? ''),
        title: String(body.title ?? ''),
        category: (body.category as any) ?? 'general',
        fileType: String(body.fileType ?? 'MD'),
        content: body.content !== undefined ? String(body.content) : undefined,
        fileBytesBase64: body.fileBytesBase64 ? String(body.fileBytesBase64) : undefined,
        fileName: body.fileName ? String(body.fileName) : undefined,
        mimeType: body.mimeType ? String(body.mimeType) : undefined,
        version: body.version ? String(body.version) : '1.0',
        summary: body.summary ? String(body.summary) : undefined,
        authoritativeFor: Array.isArray(body.authoritativeFor)
          ? body.authoritativeFor.map(String)
          : undefined,
        publishImmediately: body.publishImmediately !== false,
      });
      return {
        statusCode: 201,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ingestion },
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
    // 7. AI Assistant Config & Orchestration (/api/v1/assistant/*)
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
        const config = await repo.updateAssistantConfig(caller, body as any);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, config },
        };
      }
    }

    if (pathname === '/api/v1/assistant/respond' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const result = await repo.runAiAssistantQuery(caller, {
        queryText: String(body.queryText ?? ''),
        conversationId: body.conversationId ? String(body.conversationId) : null,
        customerName: body.customerName ? String(body.customerName) : undefined,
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
        const session = await repo.startVoiceSession(caller, {
          customerName: String(body.customerName ?? 'مشتری تماس صوتی'),
          customerPhone: body.customerPhone ? String(body.customerPhone) : undefined,
          direction: body.direction as any,
        });
        return {
          statusCode: 201,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, session },
        };
      }
    }

    if (pathname === '/api/v1/voice/turns' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const sessionId = String(body.sessionId ?? '');
      const turnResult = await repo.processVoiceTurn(caller, sessionId, {
        spokenText: String(body.spokenText ?? ''),
        endSession: Boolean(body.endSession),
      });
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, ...turnResult },
      };
    }

    // ------------------------------------------------------------------------
    // 10. Team Memberships & Workspace Settings (/api/v1/team/memberships & /api/v1/settings/workspace)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/team/memberships') {
      if (method === 'GET') {
        const members = await repo.listTeamMembers(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, members },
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
          body: { ok: true, member },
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
        const settings = await repo.updateWorkspaceSettings(caller, body as any);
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
        headers: DEFAULT_JSON_HEADERS,
        body: {
          ok: false,
          error: {
            code: err.errorCode,
            message: err.message,
          },
        },
      };
    }

    const message = err instanceof Error ? err.message : 'خطای داخلی سرور';
    return {
      statusCode: 500,
      headers: DEFAULT_JSON_HEADERS,
      body: {
        ok: false,
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message,
        },
      },
    };
  }
}
