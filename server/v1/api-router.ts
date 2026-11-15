/**
 * RADMUX V1 Unified API Router & Request Evaluator
 *
 * Handles all `/api/v1/*` operational endpoints (excluding `/api/v1/identity/*` which has dedicated U0-1/U0-3 handlers):
 *  - GET  /api/v1/diagnostics/env
 *  - GET  /api/v1/dashboard/metrics
 *  - GET | POST | PATCH /api/v1/customers
 *  - GET | POST | PATCH /api/v1/conversations
 *  - POST /api/v1/conversations/messages
 *  - GET | POST | PATCH /api/v1/tickets
 *  - GET  /api/v1/knowledge/documents
 *  - POST /api/v1/knowledge/ingest
 *  - PATCH /api/v1/knowledge/documents
 *  - POST /api/v1/knowledge/retrieve
 *  - GET | PUT /api/v1/assistant/config
 *  - POST /api/v1/assistant/respond
 *  - GET | PUT /api/v1/widget/config
 *  - POST /api/v1/public/widget/session
 *  - POST /api/v1/public/widget/messages
 *  - POST /api/v1/public/portal/tickets
 *  - GET | POST /api/v1/voice/sessions
 *  - POST /api/v1/voice/turns
 *  - GET | POST /api/v1/team/memberships
 *  - GET | PUT /api/v1/settings/workspace
 */

import { evaluateEnvironmentDiagnostics } from '../config/env-diagnostics';
import { verifyFirebaseIdToken } from '../auth/verify-token';
import {
  assertTenantBoundary,
  DEFAULT_SANDBOX_TENANT_ID,
  getDefaultV1DomainRepository,
  InMemoryV1DomainRepository,
  ROLE_PERMISSION_MATRIX,
  V1AuthError,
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

async function resolveCallerContext(req: V1ApiHttpRequest): Promise<V1CallerContext> {
  const authHeader = readHeader(req.headers, 'authorization');
  const sandboxHeader = readHeader(req.headers, 'x-radmux-dev-sandbox');
  const requestedTenantHeader = readHeader(req.headers, 'x-radmux-tenant-id')?.trim();
  const targetTenantHeader = readHeader(req.headers, 'x-radmux-target-tenant-id')?.trim();
  const requestedRoleHeader = readHeader(req.headers, 'x-radmux-role')?.trim() as
    | SystemRoleName
    | undefined;

  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();

    if (token.startsWith('wsession_')) {
      throw new V1AuthError(
        403,
        'WIDGET_TOKEN_FORBIDDEN_ON_INTERNAL_API',
        'توکن عمومی ویجت اجازه دسترسی به APIهای داخلی محیط کار را ندارد.',
      );
    }

    // Deterministic test tokens for automated security & E2E test suites
    if (token.startsWith('test_token_') && process.env.NODE_ENV !== 'production') {
      // Format: test_token_<tenantId>__<roleName>__<userId>
      const parts = token.replace(/^test_token_/, '').split('__');
      const tenantId = parts[0] || DEFAULT_SANDBOX_TENANT_ID;
      const roleName = (parts[1] as SystemRoleName) || 'tenant_owner';
      const userId = parts[2] || `user-${tenantId}`;
      const caller: V1CallerContext = {
        tenantId,
        appUserId: userId,
        firebaseUid: `fb-${userId}`,
        email: `${userId}@example.ir`,
        displayName: `کاربر تست (${roleName})`,
        roleName,
        permissions: ROLE_PERMISSION_MATRIX[roleName] ?? ROLE_PERMISSION_MATRIX.viewer,
        isSandboxMode: true,
      };
      if (targetTenantHeader) {
        assertTenantBoundary(caller, targetTenantHeader);
      }
      return caller;
    }

    // Real Firebase ID Token verification
    try {
      const verified = await verifyFirebaseIdToken(token);
      const roleName: SystemRoleName =
        requestedRoleHeader && ROLE_PERMISSION_MATRIX[requestedRoleHeader]
          ? requestedRoleHeader
          : 'tenant_owner';
      const tenantId = requestedTenantHeader || DEFAULT_SANDBOX_TENANT_ID;
      const caller: V1CallerContext = {
        tenantId,
        appUserId: `appuser-${verified.sub.slice(0, 12)}`,
        firebaseUid: verified.sub,
        email: verified.email ?? null,
        displayName: verified.name ?? verified.email ?? 'کاربر احرازهویت‌شده',
        roleName,
        permissions: ROLE_PERMISSION_MATRIX[roleName],
        isSandboxMode: false,
      };
      if (targetTenantHeader) {
        assertTenantBoundary(caller, targetTenantHeader);
      }
      return caller;
    } catch {
      if (sandboxHeader !== 'true' || process.env.NODE_ENV === 'production') {
        throw new V1AuthError(
          401,
          'INVALID_BEARER_TOKEN',
          'توکن احراز هویت Firebase نامعتبر یا منقضی شده است.',
        );
      }
    }
  }

  // Explicit Development Sandbox Mode (allowed only when NODE_ENV !== 'production')
  if (sandboxHeader === 'true' && process.env.NODE_ENV !== 'production') {
    const roleName: SystemRoleName =
      requestedRoleHeader && ROLE_PERMISSION_MATRIX[requestedRoleHeader]
        ? requestedRoleHeader
        : 'tenant_owner';
    const tenantId = requestedTenantHeader || DEFAULT_SANDBOX_TENANT_ID;
    const caller: V1CallerContext = {
      tenantId,
      appUserId: 'sandbox-operator-01',
      firebaseUid: 'sandbox-fb-uid-01',
      email: 'operator@arasbdiesel.com',
      displayName: 'اپراتور محیط کار (Sandbox)',
      roleName,
      permissions: ROLE_PERMISSION_MATRIX[roleName],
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
    'برای دسترسی به این سرویس، هدر Authorization معتبر الزامی است.',
  );
}

export async function evaluateV1ApiRequest(
  req: V1ApiHttpRequest,
  repo: InMemoryV1DomainRepository = getDefaultV1DomainRepository(),
): Promise<V1ApiHttpResponse> {
  const method = (req.method ?? 'GET').toUpperCase();
  const rawUrl = req.url ?? '/api/v1/dashboard/metrics';
  const parsedUrl = new URL(rawUrl, 'http://localhost:3000');
  const pathname = parsedUrl.pathname.replace(/\/+$/, '');

  try {
    // ------------------------------------------------------------------------
    // 0. Environment & Provider Diagnostics (GET /api/v1/diagnostics/env)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/diagnostics/env' && method === 'GET') {
      const report = evaluateEnvironmentDiagnostics();
      return {
        statusCode: 200,
        headers: DEFAULT_JSON_HEADERS,
        body: { ok: true, diagnostics: report },
      };
    }

    // ------------------------------------------------------------------------
    // 1. Public Website Widget & Portal Endpoints (No internal session required)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/public/widget/session' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const originHeader =
        readHeader(req.headers, 'origin') ||
        readHeader(req.headers, 'host') ||
        String(body.originDomain ?? 'localhost');

      const created = repo.createPublicWidgetSession({
        publicWidgetKey: String(body.publicWidgetKey ?? 'wdg_arasb_live_v1'),
        originDomain: String(body.originDomain ?? originHeader),
        visitorName: String(body.visitorName ?? 'بازدیدکننده وب‌سایت'),
        visitorPhone: String(body.visitorPhone ?? '09120000000'),
        visitorEmail: body.visitorEmail ? String(body.visitorEmail) : undefined,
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
      const sessionToken = String(body.sessionToken ?? tokenFromHeader ?? '');

      const result = await repo.sendPublicWidgetMessage({
        sessionToken,
        body: String(body.body ?? ''),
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

    if (pathname === '/api/v1/public/portal/tickets' && method === 'POST') {
      const body = parseJsonBody(req.body);
      const portalCaller: V1CallerContext = {
        tenantId: DEFAULT_SANDBOX_TENANT_ID,
        appUserId: 'portal-visitor',
        firebaseUid: 'portal-visitor',
        email: body.customerEmail ? String(body.customerEmail) : null,
        displayName: String(body.customerName ?? 'مشتری پرتال'),
        roleName: 'support_agent',
        permissions: ROLE_PERMISSION_MATRIX.support_agent,
        isSandboxMode: true,
      };
      const ticket = repo.createTicket(portalCaller, {
        title: String(body.title ?? ''),
        description: String(body.description ?? ''),
        category: (body.category as any) ?? 'general_inquiry',
        priority: (body.priority as any) ?? 'medium',
        customerName: String(body.customerName ?? ''),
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
    const caller = await resolveCallerContext(req);

    // ------------------------------------------------------------------------
    // 2. Dashboard Metrics (GET /api/v1/dashboard/metrics)
    // ------------------------------------------------------------------------
    if (pathname === '/api/v1/dashboard/metrics' && method === 'GET') {
      const metrics = repo.getDashboardMetrics(caller);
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
          const customer = repo.getCustomerById(caller, customerId);
          return {
            statusCode: 200,
            headers: DEFAULT_JSON_HEADERS,
            body: { ok: true, customer },
          };
        }
        const customers = repo.listCustomers(caller);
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
        const customer = repo.createCustomer(caller, {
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
        const customer = repo.updateCustomer(caller, customerId, body as any);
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
        const conversations = repo.listConversations(caller);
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
        const conversation = repo.updateConversationStatus(caller, conversationId, {
          status: body.status as any,
          assignedAgentName: body.assignedAgentName ? String(body.assignedAgentName) : undefined,
          handoffReason: body.handoffReason !== undefined ? String(body.handoffReason) : undefined,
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
        const tickets = repo.listTickets(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, tickets },
        };
      }

      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const ticket = repo.createTicket(caller, {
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
        const ticket = repo.updateTicket(caller, ticketId, {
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
        const documents = repo.listKnowledgeDocuments(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, documents },
        };
      }

      if (method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const documentId = String(body.id ?? '');
        const document = repo.updateKnowledgeDocumentState(caller, documentId, {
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
        content: String(body.content ?? ''),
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
      const matches = repo.retrieveKnowledgeForTenant(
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
        const config = repo.getAssistantConfig(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, config },
        };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const config = repo.updateAssistantConfig(caller, body as any);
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
        const installation = repo.getWidgetInstallation(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, installation },
        };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const installation = repo.updateWidgetInstallation(caller, body as any);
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
        const sessions = repo.listVoiceSessions(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, sessions },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const session = repo.startVoiceSession(caller, {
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
        const members = repo.listTeamMembers(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, members },
        };
      }
      if (method === 'POST') {
        const body = parseJsonBody(req.body);
        const member = repo.inviteTeamMember(caller, {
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
        const settings = repo.getWorkspaceSettings(caller);
        return {
          statusCode: 200,
          headers: DEFAULT_JSON_HEADERS,
          body: { ok: true, settings },
        };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = parseJsonBody(req.body);
        const settings = repo.updateWorkspaceSettings(caller, body as any);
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
