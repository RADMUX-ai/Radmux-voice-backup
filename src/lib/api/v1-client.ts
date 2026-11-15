/**
 * RADMUX V1 Frontend API Client
 * Connects the React RTL workspace and Embeddable Website Widget to `/api/v1/*` serverless routes.
 */

export interface V1WidgetConfigDto {
  readonly id: string;
  readonly tenantId?: string;
  readonly publicWidgetKey: string;
  readonly widgetTitle: string;
  readonly welcomeMessage: string;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly position: 'bottom-left' | 'bottom-right';
  readonly allowedDomains?: readonly string[];
  readonly enableVoiceBeta: boolean;
  readonly enableProactiveGreeting: boolean;
  readonly rateLimitPerMinute?: number;
  readonly isActive?: boolean;
  readonly updatedAt?: string;
}

export interface V1CitationDto {
  readonly sourceCode: string;
  readonly sourceTitle: string;
  readonly excerpt: string;
  readonly documentId?: string;
  readonly chunkId?: string;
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
  readonly handoffTriggered?: boolean;
  readonly handoffReason?: string | null;
  readonly messages: readonly V1WidgetMessageDto[];
}

export type V1AiProviderMode =
  | 'gemini_live_api'
  | 'deterministic_grounded_policy'
  | 'deterministic_fallback'
  | 'policy_guardrail'
  | 'prompt_injection_shield';

export interface V1AiTurnDto {
  readonly responseText: string;
  readonly confidence: number | null;
  readonly abstained: boolean;
  readonly handoffTriggered: boolean;
  readonly handoffReason: string | null;
  readonly promptInjectionDetected: boolean;
  readonly citations: readonly V1CitationDto[];
  readonly providerMode: V1AiProviderMode;
  readonly providerError?: string | null;
  readonly aiRun: {
    readonly id: string;
    readonly createdTicketId: string | null;
    readonly latencyMs: number;
    readonly inputTokens?: number;
    readonly outputTokens?: number;
  };
}

export interface V1KnowledgeChunkSummaryDto {
  readonly id: string;
  readonly chunkIndex: number;
  readonly headingContext: string;
  readonly content: string;
  readonly embeddingProvider: string;
  readonly embeddingModel: string;
  readonly embeddingDimension: number;
}

export interface V1KnowledgeDocumentServerDto {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly category: string;
  readonly fileType: 'PDF' | 'DOCX' | 'CSV' | 'TXT' | 'MD';
  readonly fileSizeBytes: number;
  readonly storagePath: string | null;
  readonly version: string;
  readonly status: 'draft' | 'processing' | 'published' | 'failed' | 'archived';
  readonly approvalState: 'draft' | 'approved' | 'published' | 'rejected' | 'archived';
  readonly checksumSha256: string;
  readonly summary: string;
  readonly chunkCount: number;
  readonly embeddingProvider: string;
  readonly embeddingModel: string;
  readonly embeddingDimension: number;
  readonly authoritativeFor: readonly string[];
  readonly updatedAt: string;
}

export interface V1KnowledgeIngestionResultDto {
  readonly document: V1KnowledgeDocumentServerDto;
  readonly chunks: readonly V1KnowledgeChunkSummaryDto[];
  readonly deduplicated: boolean;
  readonly embeddingProvider: string;
  readonly embeddingModel: string;
  readonly embeddingDimension: number;
}

export interface V1VoiceTurnEntryDto {
  readonly id: string;
  readonly speaker: 'customer' | 'ai_voice' | 'human_supervisor';
  readonly speakerLabel: string;
  readonly text: string;
  readonly timestamp: string;
  readonly confidence?: number | null;
  readonly citations?: readonly V1CitationDto[];
}

export interface V1VoiceSessionDto {
  readonly id: string;
  readonly conversationId: string | null;
  readonly customerName: string;
  readonly customerPhone: string;
  readonly direction: 'inbound' | 'outbound' | 'web_rtc';
  readonly status: 'active' | 'handoff_queued' | 'completed' | 'failed';
  readonly modelUsed: string;
  readonly connectionMode:
    | 'live_ephemeral_session'
    | 'live_server_relay'
    | 'partial_text_relay'
    | 'unconfigured';
  readonly implementationStatus: 'LIVE' | 'PARTIAL' | 'UNCONFIGURED';
  readonly ephemeralTokenSupported: boolean;
  readonly diagnosticReasonFa: string;
  readonly turnCount: number;
  readonly durationSeconds: number;
  readonly transcript: readonly V1VoiceTurnEntryDto[];
  readonly detectedEntities: readonly string[];
  readonly groundedCitations: readonly V1CitationDto[];
  readonly startedAt: string;
  readonly endedAt: string | null;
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
  };
  if (idToken && idToken.trim()) {
    headers.Authorization = `Bearer ${idToken.trim()}`;
  } else if (
    import.meta.env.DEV &&
    import.meta.env.VITE_ENABLE_SANDBOX_HEADER === 'true'
  ) {
    headers['x-radmux-dev-sandbox'] = 'true';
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
  const res = await fetch('/api/v1/widget/config', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'دسترسی به پیکربندی ویجت امکان‌پذیر نشد');
  }
  return data.installation as V1WidgetConfigDto;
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
      publicWidgetKey: input.publicWidgetKey,
      visitorName: input.visitorName,
      visitorPhone: input.visitorPhone,
      visitorEmail: input.visitorEmail,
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

export async function revokePublicWidgetSessionApi(input: {
  readonly sessionToken?: string;
  readonly sessionId?: string;
  readonly idToken?: string | null;
}): Promise<void> {
  const headers: Record<string, string> = input.sessionToken
    ? {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.sessionToken}`,
      }
    : buildWorkspaceHeaders(input.idToken);
  const res = await fetch('/api/v1/public/widget/session/revoke', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionToken: input.sessionToken,
      sessionId: input.sessionId,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ابطال نشست ویجت');
  }
}

export async function fetchV1KnowledgeDocuments(
  idToken?: string | null,
): Promise<readonly V1KnowledgeDocumentServerDto[]> {
  const res = await fetch('/api/v1/knowledge/documents', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت فهرست اسناد پایگاه دانش');
  }
  return data.documents as V1KnowledgeDocumentServerDto[];
}

export async function ingestV1KnowledgeDocumentApi(
  input: {
    readonly code: string;
    readonly title: string;
    readonly category: string;
    readonly fileType: string;
    readonly content?: string;
    readonly fileBytesBase64?: string;
    readonly fileName?: string;
    readonly mimeType?: string;
    readonly version?: string;
    readonly publishImmediately?: boolean;
  },
  idToken?: string | null,
): Promise<V1KnowledgeIngestionResultDto> {
  const res = await fetch('/api/v1/knowledge/ingest', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در پردازش و نمایه‌سازی سند');
  }
  return data.ingestion as V1KnowledgeIngestionResultDto;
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

export async function listV1VoiceSessions(
  idToken?: string | null,
): Promise<readonly V1VoiceSessionDto[]> {
  const res = await fetch('/api/v1/voice/sessions', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در واکشی نشست‌های صوتی');
  }
  return data.sessions as V1VoiceSessionDto[];
}

export async function startV1VoiceSession(
  input: {
    readonly customerName: string;
    readonly customerPhone?: string;
    readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
  },
  idToken?: string | null,
): Promise<V1VoiceSessionDto> {
  const res = await fetch('/api/v1/voice/sessions', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در راه‌اندازی نشست صوتی');
  }
  return data.session as V1VoiceSessionDto;
}

export async function sendV1VoiceTurn(
  input: {
    readonly sessionId: string;
    readonly spokenText: string;
    readonly endSession?: boolean;
  },
  idToken?: string | null,
): Promise<{ readonly session: V1VoiceSessionDto; readonly aiTurn?: V1AiTurnDto }> {
  const res = await fetch('/api/v1/voice/turns', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در پردازش نوبت مکالمه صوتی');
  }
  return {
    session: data.session as V1VoiceSessionDto,
    aiTurn: data.aiTurn as V1AiTurnDto | undefined,
  };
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
  const res = await fetch('/api/v1/customers', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت پرونده مشتری');
  }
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
  const res = await fetch('/api/v1/tickets', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت تیکت');
  }
}
