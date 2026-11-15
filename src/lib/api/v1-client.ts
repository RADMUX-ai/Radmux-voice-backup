/**
 * RADMUX V1 Frontend API Client
 * Connects the React RTL workspace and Embeddable Website Widget to `/api/v1/*` serverless routes.
 */

export interface V1WidgetConfigDto {
  readonly id: string;
  readonly tenantId: string;
  readonly publicWidgetKey: string;
  readonly widgetTitle: string;
  readonly welcomeMessage: string;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly position: 'bottom-left' | 'bottom-right';
  readonly allowedDomains: readonly string[];
  readonly enableVoiceBeta: boolean;
  readonly enableProactiveGreeting: boolean;
  readonly rateLimitPerMinute: number;
  readonly isActive: boolean;
  readonly updatedAt: string;
}

export interface V1CitationDto {
  readonly sourceCode: string;
  readonly sourceTitle: string;
  readonly excerpt: string;
  readonly similarityScore?: number;
}

export interface V1WidgetMessageDto {
  readonly id: string;
  readonly senderType: 'customer' | 'ai_assistant' | 'human_agent' | 'system_note';
  readonly senderName: string;
  readonly body: string;
  readonly confidence: number | null;
  readonly citations: readonly V1CitationDto[];
  readonly createdAt: string;
}

export interface V1WidgetConversationDto {
  readonly id: string;
  readonly status: string;
  readonly handoffReason: string | null;
  readonly messages: readonly V1WidgetMessageDto[];
}

export interface V1AiTurnDto {
  readonly responseText: string;
  readonly confidence: number;
  readonly abstained: boolean;
  readonly handoffTriggered: boolean;
  readonly handoffReason: string | null;
  readonly promptInjectionDetected: boolean;
  readonly citations: readonly V1CitationDto[];
  readonly providerMode: 'gemini_live_api' | 'deterministic_grounded_policy';
  readonly aiRun: {
    readonly id: string;
    readonly createdTicketId: string | null;
    readonly latencyMs: number;
  };
}

export interface V1DashboardMetricsDto {
  readonly tenantId: string;
  readonly dataMode: 'live_supabase' | 'sandbox_memory';
  readonly totalConversations: number;
  readonly activeConversations: number;
  readonly aiHandledConversations: number;
  readonly handoffPendingConversations: number;
  readonly aiResolutionRatePercent: number;
  readonly openTicketsCount: number;
  readonly urgentTicketsCount: number;
  readonly resolvedTicketsCount: number;
  readonly totalCustomersCount: number;
  readonly publishedDocumentsCount: number;
  readonly totalKnowledgeChunksCount: number;
  readonly activeVoiceSessionsCount: number;
  readonly recentAiRunsCount: number;
}

function buildWorkspaceHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-radmux-dev-sandbox': 'true',
  };
  if (idToken && idToken.trim()) {
    headers.Authorization = `Bearer ${idToken.trim()}`;
  }
  return headers;
}

export async function fetchV1DashboardMetrics(
  idToken?: string | null,
): Promise<V1DashboardMetricsDto | null> {
  try {
    const res = await fetch('/api/v1/dashboard/metrics', {
      method: 'GET',
      headers: buildWorkspaceHeaders(idToken),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.ok ? (data.metrics as V1DashboardMetricsDto) : null;
  } catch {
    return null;
  }
}

export async function fetchV1WidgetConfig(
  idToken?: string | null,
): Promise<V1WidgetConfigDto | null> {
  try {
    const res = await fetch('/api/v1/widget/config', {
      method: 'GET',
      headers: buildWorkspaceHeaders(idToken),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.ok ? (data.installation as V1WidgetConfigDto) : null;
  } catch {
    return null;
  }
}

export async function updateV1WidgetConfig(
  patch: Partial<V1WidgetConfigDto>,
  idToken?: string | null,
): Promise<V1WidgetConfigDto> {
  const res = await fetch('/api/v1/widget/config', {
    method: 'PUT',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ذخیره تنظیمات ویجت');
  }
  return data.installation as V1WidgetConfigDto;
}

export async function startPublicWidgetSession(input: {
  readonly publicWidgetKey: string;
  readonly visitorName: string;
  readonly visitorPhone: string;
  readonly visitorEmail?: string;
}): Promise<{
  readonly sessionToken: string;
  readonly installation: V1WidgetConfigDto;
  readonly conversation: V1WidgetConversationDto;
}> {
  const res = await fetch('/api/v1/public/widget/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...input,
      originDomain: window.location.hostname || 'localhost',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در راه‌اندازی نشست ویجت وب‌سایت');
  }
  return {
    sessionToken: data.session.sessionToken as string,
    installation: data.installation as V1WidgetConfigDto,
    conversation: data.conversation as V1WidgetConversationDto,
  };
}

export async function sendPublicWidgetChatTurn(input: {
  readonly sessionToken: string;
  readonly body: string;
}): Promise<{
  readonly conversation: V1WidgetConversationDto;
  readonly aiTurn: V1AiTurnDto;
}> {
  const res = await fetch('/api/v1/public/widget/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.sessionToken}`,
    },
    body: JSON.stringify({
      sessionToken: input.sessionToken,
      body: input.body,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ارسال پیام ویجت');
  }
  return {
    conversation: data.conversation as V1WidgetConversationDto,
    aiTurn: data.aiTurn as V1AiTurnDto,
  };
}

export async function ingestV1KnowledgeDocumentApi(
  input: {
    readonly code: string;
    readonly title: string;
    readonly category: string;
    readonly fileType: string;
    readonly content: string;
    readonly version?: string;
    readonly publishImmediately?: boolean;
  },
  idToken?: string | null,
): Promise<{
  readonly chunkCount: number;
  readonly deduplicated: boolean;
  readonly code: string;
  readonly title: string;
}> {
  const res = await fetch('/api/v1/knowledge/ingest', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در پردازش و نمایه‌سازی سند');
  }
  return {
    chunkCount: data.ingestion.chunks.length,
    deduplicated: data.ingestion.deduplicated,
    code: data.ingestion.document.code,
    title: data.ingestion.document.title,
  };
}

export async function executeV1AiAssistantQuery(
  queryText: string,
  idToken?: string | null,
): Promise<V1AiTurnDto> {
  const res = await fetch('/api/v1/assistant/respond', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ queryText }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در اجرای موتور ارکستراسیون هوش مصنوعی');
  }
  return data.result as V1AiTurnDto;
}

export async function createV1CustomerApi(
  input: {
    readonly fullName: string;
    readonly companyName?: string;
    readonly phone: string;
    readonly email?: string;
    readonly city?: string;
    readonly interestedProduct?: string;
  },
  idToken?: string | null,
): Promise<void> {
  await fetch('/api/v1/customers', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
}

export async function createV1TicketApi(
  input: {
    readonly title: string;
    readonly description?: string;
    readonly priority?: string;
    readonly customerName: string;
  },
  idToken?: string | null,
): Promise<void> {
  await fetch('/api/v1/tickets', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
}
