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
  readonly audioBase64Wav?: string | null;
  readonly interrupted?: boolean;
}

export interface V1VoiceSessionDto {
  readonly id: string;
  readonly conversationId: string | null;
  readonly customerId?: string | null;
  readonly portalAccountId?: string | null;
  readonly firebaseUid?: string | null;
  readonly customerName: string;
  readonly customerPhone: string;
  readonly direction: 'inbound' | 'outbound' | 'web_rtc';
  readonly status: 'active' | 'handoff_queued' | 'completed' | 'failed';
  readonly modelUsed: string;
  readonly connectionMode:
    | 'live_webrtc'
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
  readonly audioOutputBase64Wav?: string | null;
  readonly audioMimeType?: string | null;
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

export interface V1ConversationMessageDto {
  readonly id: string;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly senderType: 'customer' | 'ai_assistant' | 'human_agent' | 'system_note';
  readonly senderName: string;
  readonly body: string;
  readonly confidence: number | null;
  readonly abstained: boolean;
  readonly isInternalNote: boolean;
  readonly citations: readonly V1CitationDto[];
  readonly createdAt: string;
}

export interface V1ConversationServerDto {
  readonly id: string;
  readonly tenantId: string;
  readonly code: string;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly customerCompany: string;
  readonly customerPhone: string;
  readonly channel: 'web_widget' | 'web_chat' | 'voice' | 'whatsapp' | 'phone' | 'portal';
  readonly status: 'open' | 'ai_handling' | 'needs_human' | 'assigned_human' | 'resolved';
  readonly priority: 'low' | 'normal' | 'high' | 'urgent';
  readonly subject: string;
  readonly assignedAgentName: string | null;
  readonly handoffReason: string | null;
  readonly unreadCount: number;
  readonly lastMessagePreview: string;
  readonly updatedAt: string;
  readonly createdAt: string;
  readonly messages: readonly V1ConversationMessageDto[];
}

export interface V1CustomerMemoryDto {
  readonly id: string;
  readonly memoryType: 'fact' | 'preference' | 'summary' | 'purchase_intent';
  readonly content: string;
  readonly confidence: number;
  readonly updatedAt: string;
}

export interface V1CustomerServerDto {
  readonly id: string;
  readonly tenantId: string;
  readonly fullName: string;
  readonly companyName: string;
  readonly phone: string;
  readonly email: string;
  readonly city: string;
  readonly segment: 'fleet_corporate' | 'owner_operator' | 'dealer_partner' | 'prospect';
  readonly leadStage: 'new_lead' | 'qualified' | 'negotiation' | 'won_customer' | 'after_sales';
  readonly interestedProduct: string;
  readonly estimatedFleetSize: number;
  readonly assignedOwnerName: string;
  readonly tags: readonly string[];
  readonly notesSummary: string;
  readonly memories: readonly V1CustomerMemoryDto[];
  readonly openTicketsCount: number;
  readonly totalConversationsCount: number;
  readonly lastContactAt: string;
  readonly createdAt: string;
}

export interface V1TicketEventDto {
  readonly id: string;
  readonly ticketId: string;
  readonly actorName: string;
  readonly eventType:
    | 'created'
    | 'status_changed'
    | 'assigned'
    | 'internal_comment'
    | 'customer_reply'
    | 'resolved';
  readonly fromStatus?: string;
  readonly toStatus?: string;
  readonly commentBody?: string;
  readonly createdAt: string;
}

export interface V1TicketServerDto {
  readonly id: string;
  readonly tenantId: string;
  readonly ticketCode: string;
  readonly title: string;
  readonly description: string;
  readonly category:
    | 'price_inquiry'
    | 'leasing_Circular'
    | 'warranty_claim'
    | 'spare_parts'
    | 'technical_support'
    | 'general_inquiry';
  readonly priority: 'low' | 'medium' | 'high' | 'critical';
  readonly status:
    | 'open'
    | 'in_progress'
    | 'waiting_customer'
    | 'escalated'
    | 'resolved'
    | 'closed';
  readonly customerId: string | null;
  readonly customerName: string;
  readonly linkedConversationId: string | null;
  readonly assigneeName: string;
  readonly slaDueAt: string;
  readonly resolutionSummary: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly events: readonly V1TicketEventDto[];
}

export interface V1AssistantConfigDto {
  readonly tenantId: string;
  readonly assistantNameFa: string;
  readonly primaryModel: string;
  readonly fallbackModel: string;
  readonly temperature: number;
  readonly confidenceThreshold: number;
  readonly strictGroundingMode: boolean;
  readonly priceDisclosurePolicy: 'strict_verification_first' | 'allow_catalog_ranges';
  readonly abstainOnMissingCitation: boolean;
  readonly autoCreateTicketOnHandoff: boolean;
  readonly systemInstructionFa: string;
  readonly safetyGuardrailsFa: readonly string[];
  readonly updatedAt: string;
}

export interface V1AssistantPromptVersionDto {
  readonly id: string;
  readonly tenantId: string;
  readonly versionNumber: number;
  readonly labelFa: string;
  readonly systemInstructionFa: string;
  readonly primaryModel: string;
  readonly fallbackModel: string;
  readonly temperature: number;
  readonly confidenceThreshold: number;
  readonly strictGroundingMode: boolean;
  readonly priceDisclosurePolicy: 'strict_verification_first' | 'allow_catalog_ranges';
  readonly abstainOnMissingCitation: boolean;
  readonly autoCreateTicketOnHandoff: boolean;
  readonly safetyGuardrailsFa: readonly string[];
  readonly createdByName: string;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface V1AiRunDto {
  readonly id: string;
  readonly tenantId: string;
  readonly conversationId: string | null;
  readonly modelUsed: string;
  readonly providerMode: V1AiProviderMode;
  readonly queryText: string;
  readonly responseText: string;
  readonly confidence: number | null;
  readonly abstained: boolean;
  readonly handoffTriggered: boolean;
  readonly handoffReason: string | null;
  readonly promptInjectionDetected: boolean;
  readonly citations: readonly V1CitationDto[];
  readonly createdTicketId: string | null;
  readonly latencyMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly createdAt: string;
}

export interface V1TeamMemberDto {
  readonly id: string;
  readonly tenantId: string;
  readonly fullName: string;
  readonly email: string;
  readonly roleName:
    | 'platform_operator'
    | 'tenant_owner'
    | 'tenant_admin'
    | 'sales_manager'
    | 'support_agent'
    | 'viewer';
  readonly roleTitleFa: string;
  readonly departmentFa: string;
  readonly status: 'active' | 'invited' | 'suspended';
  readonly permissions: readonly string[];
  readonly activeConversations: number;
  readonly lastActiveAt: string;
}

export interface V1WorkspaceSettingsDto {
  readonly tenantId: string;
  readonly tenantSlug: string;
  readonly displayNameFa: string;
  readonly legalNameFa: string;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly primaryDomain: string;
  readonly updatedAt: string;
}

export interface V1NotificationDto {
  readonly id: string;
  readonly tenantId: string;
  readonly recipientType: 'operator' | 'customer_portal';
  readonly recipientUserId: string | null;
  readonly recipientCustomerId: string | null;
  readonly category: 'handoff' | 'ticket_update' | 'conversation_reply' | 'security' | 'system';
  readonly severity: 'info' | 'warning' | 'urgent' | 'success';
  readonly title: string;
  readonly body: string;
  readonly actionUrl: string | null;
  readonly referenceType: 'conversation' | 'ticket' | 'document' | 'voice_session' | null;
  readonly referenceId: string | null;
  readonly isRead: boolean;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export type V1ProductCapabilityStatus =
  | 'LIVE'
  | 'PARTIAL'
  | 'DEMO'
  | 'BLOCKED'
  | 'NOT_BUILT';

export interface V1ProductHealthCapabilityItemDto {
  readonly id: string;
  readonly domain:
    | 'auth_tenancy'
    | 'admin_workspace'
    | 'customer_portal'
    | 'ai_rag_voice'
    | 'widget_channels'
    | 'database_ops';
  readonly domainLabelFa: string;
  readonly nameFa: string;
  readonly nameEn: string;
  readonly status: V1ProductCapabilityStatus;
  readonly completionPercent: number;
  readonly verificationEvidence: string;
  readonly missingDependencies: readonly string[];
  readonly nextActionFa: string;
}

export interface V1ProductHealthReadinessMatrixDto {
  readonly generatedAt: string;
  readonly overallReadinessPercent: number;
  readonly counts: {
    readonly live: number;
    readonly partial: number;
    readonly demo: number;
    readonly blocked: number;
    readonly notBuilt: number;
    readonly total: number;
  };
  readonly capabilities: readonly V1ProductHealthCapabilityItemDto[];
}

export interface V1CustomerPortalAccountDto {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly firebaseUid: string;
  readonly email: string;
  readonly phone: string;
  readonly fullName: string;
  readonly companyName: string;
  readonly status: 'active' | 'suspended' | 'pending_verification';
  readonly preferredLanguage: 'fa-IR';
  readonly notificationPreferences: {
    readonly emailAlerts: boolean;
    readonly smsAlerts: boolean;
    readonly inAppAlerts: boolean;
  };
  readonly consentPreferences: {
    readonly aiConversationStorage: boolean;
    readonly voiceTranscriptStorage: boolean;
    readonly marketingFollowup: boolean;
  };
  readonly lastLoginAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface V1CustomerPortalOverviewDto {
  readonly account: V1CustomerPortalAccountDto;
  readonly customer: V1CustomerServerDto;
  readonly tenantDisplayNameFa: string;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly stats: {
    readonly activeConversationsCount: number;
    readonly openTicketsCount: number;
    readonly resolvedTicketsCount: number;
    readonly unreadNotificationsCount: number;
  };
  readonly recentConversations: readonly V1ConversationServerDto[];
  readonly recentTickets: readonly V1TicketServerDto[];
  readonly unreadNotifications: readonly V1NotificationDto[];
}

export interface PortalCallerSessionOptions {
  readonly idToken?: string | null;
  readonly portalUid?: string;
  readonly customerId?: string;
  readonly claimToken?: string;
  readonly email?: string;
  readonly fullName?: string;
  readonly phone?: string;
  readonly companyName?: string;
}

function buildWorkspaceHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken && idToken.trim()) {
    headers.Authorization = `Bearer ${idToken.trim()}`;
  } else if (
    import.meta.env.DEV &&
    import.meta.env.VITE_ENABLE_SANDBOX_HEADER !== 'false'
  ) {
    headers['x-radmux-dev-sandbox'] = 'true';
  }
  return headers;
}

function buildCustomerPortalHeaders(
  options?: PortalCallerSessionOptions,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options?.idToken && options.idToken.trim()) {
    // Production path: server derives identity strictly from the verified Firebase ID token
    headers.Authorization = `Bearer ${options.idToken.trim()}`;
  } else if (
    import.meta.env.DEV &&
    import.meta.env.VITE_ENABLE_SANDBOX_HEADER !== 'false' &&
    options?.portalUid
  ) {
    // Development sandbox fallback: strictly requires an explicit ephemeral sandbox UID (never a shared static customer ID)
    headers['x-radmux-dev-sandbox'] = 'true';
    headers['x-radmux-portal-uid'] = encodeURIComponent(options.portalUid);
    if (options.email) headers['x-radmux-portal-email'] = encodeURIComponent(options.email);
  }
  if (options?.claimToken) {
    headers['x-radmux-portal-claim-token'] = encodeURIComponent(options.claimToken);
  }
  if (options?.fullName) headers['x-radmux-portal-name'] = encodeURIComponent(options.fullName);
  if (options?.phone) headers['x-radmux-portal-phone'] = encodeURIComponent(options.phone);
  if (options?.companyName)
    headers['x-radmux-portal-company'] = encodeURIComponent(options.companyName);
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

export async function fetchV1ProductReadinessMatrix(
  idToken?: string | null,
): Promise<V1ProductHealthReadinessMatrixDto> {
  const res = await fetch('/api/v1/health/product-readiness', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت ماتریس سلامت و پیشرفت محصول');
  }
  return data.readiness as V1ProductHealthReadinessMatrixDto;
}

export async function fetchV1Conversations(
  idToken?: string | null,
): Promise<readonly V1ConversationServerDto[]> {
  const res = await fetch('/api/v1/conversations', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت فهرست گفتگوها');
  }
  return data.conversations as V1ConversationServerDto[];
}

export async function createV1ConversationApi(
  input: {
    readonly customerId?: string | null;
    readonly customerName: string;
    readonly customerCompany?: string;
    readonly customerPhone?: string;
    readonly subject: string;
    readonly channel?: string;
    readonly priority?: string;
    readonly initialMessage?: string;
    readonly autoAiReply?: boolean;
  },
  idToken?: string | null,
): Promise<{ readonly conversation: V1ConversationServerDto; readonly aiTurn?: V1AiTurnDto }> {
  const res = await fetch('/api/v1/conversations', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ایجاد گفتگوی جدید');
  }
  return {
    conversation: data.conversation as V1ConversationServerDto,
    aiTurn: data.aiTurn as V1AiTurnDto | undefined,
  };
}

export async function appendV1ConversationMessageApi(
  input: {
    readonly conversationId: string;
    readonly senderType?: 'customer' | 'human_agent' | 'system_note';
    readonly senderName?: string;
    readonly body: string;
    readonly isInternalNote?: boolean;
    readonly triggerAiReply?: boolean;
  },
  idToken?: string | null,
): Promise<{
  readonly conversation: V1ConversationServerDto;
  readonly addedMessage: V1ConversationMessageDto;
  readonly aiTurn?: V1AiTurnDto;
}> {
  const res = await fetch('/api/v1/conversations/messages', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ارسال پیام در گفتگو');
  }
  return {
    conversation: data.conversation as V1ConversationServerDto,
    addedMessage: data.addedMessage as V1ConversationMessageDto,
    aiTurn: data.aiTurn as V1AiTurnDto | undefined,
  };
}

export async function updateV1ConversationStatusApi(
  input: {
    readonly id: string;
    readonly status?: 'open' | 'ai_handling' | 'needs_human' | 'assigned_human' | 'resolved';
    readonly assignedAgentName?: string;
    readonly handoffReason?: string | null;
    readonly priority?: 'low' | 'normal' | 'high' | 'urgent';
  },
  idToken?: string | null,
): Promise<V1ConversationServerDto> {
  const res = await fetch('/api/v1/conversations', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بروزرسانی وضعیت گفتگو');
  }
  return data.conversation as V1ConversationServerDto;
}

export async function fetchV1Customers(
  idToken?: string | null,
): Promise<readonly V1CustomerServerDto[]> {
  const res = await fetch('/api/v1/customers', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت فهرست مشتریان');
  }
  return data.customers as V1CustomerServerDto[];
}

export async function createV1CustomerApi(
  input: {
    readonly fullName: string;
    readonly companyName?: string;
    readonly phone: string;
    readonly email?: string;
    readonly city?: string;
    readonly interestedProduct?: string;
    readonly segment?: string;
    readonly leadStage?: string;
    readonly notesSummary?: string;
  },
  idToken?: string | null,
): Promise<V1CustomerServerDto> {
  const res = await fetch('/api/v1/customers', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت پرونده مشتری');
  }
  return data.customer as V1CustomerServerDto;
}

export async function updateV1CustomerApi(
  input: {
    readonly id: string;
    readonly fullName?: string;
    readonly companyName?: string;
    readonly phone?: string;
    readonly email?: string;
    readonly city?: string;
    readonly leadStage?: string;
    readonly interestedProduct?: string;
    readonly notesSummary?: string;
    readonly addMemory?: {
      readonly memoryType: 'fact' | 'preference' | 'summary' | 'purchase_intent';
      readonly content: string;
      readonly confidence?: number;
    };
  },
  idToken?: string | null,
): Promise<V1CustomerServerDto> {
  const res = await fetch('/api/v1/customers', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بروزرسانی پرونده مشتری');
  }
  return data.customer as V1CustomerServerDto;
}

export async function fetchV1Tickets(
  idToken?: string | null,
): Promise<readonly V1TicketServerDto[]> {
  const res = await fetch('/api/v1/tickets', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت تیکت‌ها');
  }
  return data.tickets as V1TicketServerDto[];
}

export async function createV1TicketApi(
  input: {
    readonly title: string;
    readonly description?: string;
    readonly category?: string;
    readonly priority?: string;
    readonly customerId?: string | null;
    readonly customerName: string;
    readonly linkedConversationId?: string | null;
    readonly assigneeName?: string;
  },
  idToken?: string | null,
): Promise<V1TicketServerDto> {
  const res = await fetch('/api/v1/tickets', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت تیکت');
  }
  return data.ticket as V1TicketServerDto;
}

export async function updateV1TicketApi(
  input: {
    readonly id: string;
    readonly status?: string;
    readonly priority?: string;
    readonly assigneeName?: string;
    readonly commentBody?: string;
    readonly commentVisibility?: 'public' | 'internal';
    readonly resolutionSummary?: string;
  },
  idToken?: string | null,
): Promise<V1TicketServerDto> {
  const res = await fetch('/api/v1/tickets', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بروزرسانی تیکت');
  }
  return data.ticket as V1TicketServerDto;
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

export async function updateV1KnowledgeDocumentStateApi(
  input: {
    readonly id: string;
    readonly status?: string;
    readonly approvalState?: string;
  },
  idToken?: string | null,
): Promise<V1KnowledgeDocumentServerDto> {
  const res = await fetch('/api/v1/knowledge/documents', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در تغییر وضعیت سند پایگاه دانش');
  }
  return data.document as V1KnowledgeDocumentServerDto;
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

function normalizeAssistantConfigDto(raw: Record<string, unknown>): V1AssistantConfigDto {
  return {
    tenantId: String(raw.tenantId ?? 'tenant-arasb-001'),
    assistantNameFa: String(
      raw.assistantNameFa ?? raw.assistantName ?? 'مشاور هوشمند فروش و خدمات آراسب دیزل',
    ),
    primaryModel: String(raw.primaryModel ?? raw.textModel ?? 'gemini-2.5-flash'),
    fallbackModel: String(raw.fallbackModel ?? 'deterministic-policy-v1'),
    temperature: typeof raw.temperature === 'number' ? raw.temperature : 0.2,
    confidenceThreshold:
      typeof raw.confidenceThreshold === 'number' ? raw.confidenceThreshold : 0.78,
    strictGroundingMode: Boolean(raw.strictGroundingMode ?? raw.strictGroundingOnly ?? true),
    priceDisclosurePolicy:
      raw.priceDisclosurePolicy === 'allow_catalog_ranges'
        ? 'allow_catalog_ranges'
        : 'strict_verification_first',
    abstainOnMissingCitation: Boolean(
      raw.abstainOnMissingCitation ?? raw.strictGroundingOnly ?? true,
    ),
    autoCreateTicketOnHandoff: Boolean(raw.autoCreateTicketOnHandoff ?? true),
    systemInstructionFa: String(
      raw.systemInstructionFa ??
        raw.personaInstructions ??
        'شما دستیار رسمی فروش، لیزینگ و خدمات پس از فروش شرکت ارس خودرو دیزل (آراسپ دیزل) هستید.',
    ),
    safetyGuardrailsFa: Array.isArray(raw.safetyGuardrailsFa)
      ? (raw.safetyGuardrailsFa as string[])
      : Array.isArray(raw.escalationTriggers)
        ? (raw.escalationTriggers as string[])
        : [
            'هرگونه ابهام قیمتی در بخشنامه‌های فروش (مانند SRC-SHA-061) باید به کارشناس انسانی ارجاع شود.',
            'استناد صرفاً به اسناد منتشرشده (Published) مجاز است؛ اسناد پیش‌نویس (Draft) مسدود هستند.',
          ],
    updatedAt: String(raw.updatedAt ?? new Date().toISOString()),
  };
}

export async function fetchV1AssistantConfig(
  idToken?: string | null,
): Promise<V1AssistantConfigDto> {
  const res = await fetch('/api/v1/assistant/config', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت تنظیمات دستیار هوشمند');
  }
  return normalizeAssistantConfigDto((data.config ?? {}) as Record<string, unknown>);
}

export async function updateV1AssistantConfig(
  patch: Partial<V1AssistantConfigDto> & { readonly versionLabelFa?: string },
  idToken?: string | null,
): Promise<V1AssistantConfigDto> {
  const payload = {
    ...patch,
    assistantName: patch.assistantNameFa,
    personaInstructions: patch.systemInstructionFa,
    strictGroundingOnly: patch.strictGroundingMode,
    priceDisclosureGuardrail: patch.priceDisclosurePolicy === 'strict_verification_first',
    versionLabel: patch.versionLabelFa,
  };
  const res = await fetch('/api/v1/assistant/config', {
    method: 'PUT',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ذخیره تنظیمات دستیار هوشمند');
  }
  return normalizeAssistantConfigDto((data.config ?? {}) as Record<string, unknown>);
}

export async function fetchV1AssistantVersions(
  idToken?: string | null,
): Promise<readonly V1AssistantPromptVersionDto[]> {
  const res = await fetch('/api/v1/assistant/versions', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت تاریخچه نسخه‌های پرامپت');
  }
  const rawList = Array.isArray(data.versions) ? data.versions : [];
  return rawList.map((item: Record<string, unknown>, idx: number) => ({
    id: String(item.id ?? `ver-${idx}`),
    tenantId: String(item.tenantId ?? 'tenant-arasb-001'),
    versionNumber: typeof item.versionNumber === 'number' ? item.versionNumber : idx + 1,
    labelFa: String(item.labelFa ?? item.versionLabel ?? `نسخه شماره ${idx + 1}`),
    systemInstructionFa: String(
      item.systemInstructionFa ?? item.personaInstructions ?? '',
    ),
    primaryModel: String(item.primaryModel ?? item.textModel ?? 'gemini-2.5-flash'),
    fallbackModel: String(item.fallbackModel ?? 'deterministic-policy-v1'),
    temperature: typeof item.temperature === 'number' ? item.temperature : 0.2,
    confidenceThreshold:
      typeof item.confidenceThreshold === 'number' ? item.confidenceThreshold : 0.78,
    strictGroundingMode: Boolean(item.strictGroundingMode ?? item.strictGroundingOnly ?? true),
    priceDisclosurePolicy:
      item.priceDisclosurePolicy === 'allow_catalog_ranges'
        ? 'allow_catalog_ranges'
        : 'strict_verification_first',
    abstainOnMissingCitation: Boolean(item.abstainOnMissingCitation ?? true),
    autoCreateTicketOnHandoff: Boolean(item.autoCreateTicketOnHandoff ?? true),
    safetyGuardrailsFa: Array.isArray(item.safetyGuardrailsFa)
      ? (item.safetyGuardrailsFa as string[])
      : [],
    createdByName: String(item.createdByName ?? item.actorName ?? 'مدیر سیستم آراسب دیزل'),
    isActive: Boolean(item.isActive ?? idx === 0),
    createdAt: String(item.createdAt ?? new Date().toISOString()),
  }));
}

export async function rollbackV1AssistantVersion(
  versionId: string,
  idToken?: string | null,
): Promise<V1AssistantConfigDto> {
  const res = await fetch('/api/v1/assistant/versions/rollback', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ versionId }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بازگردانی نسخه پرامپت');
  }
  return normalizeAssistantConfigDto((data.config ?? {}) as Record<string, unknown>);
}

export async function fetchV1AssistantRuns(
  idToken?: string | null,
): Promise<readonly V1AiRunDto[]> {
  const res = await fetch('/api/v1/assistant/runs', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت گزارش اجراهای هوش مصنوعی');
  }
  return data.runs as V1AiRunDto[];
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

export async function fetchV1TeamMembers(
  idToken?: string | null,
): Promise<readonly V1TeamMemberDto[]> {
  const res = await fetch('/api/v1/team/memberships', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت اعضای تیم');
  }
  return data.members as V1TeamMemberDto[];
}

export async function inviteV1TeamMemberApi(
  input: {
    readonly fullName: string;
    readonly email: string;
    readonly roleName: V1TeamMemberDto['roleName'];
    readonly departmentFa?: string;
  },
  idToken?: string | null,
): Promise<V1TeamMemberDto> {
  const res = await fetch('/api/v1/team/memberships', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دعوت عضو جدید');
  }
  return data.member as V1TeamMemberDto;
}

export async function updateV1TeamMemberApi(
  input: {
    readonly id: string;
    readonly roleName?: V1TeamMemberDto['roleName'];
    readonly status?: V1TeamMemberDto['status'];
    readonly departmentFa?: string;
  },
  idToken?: string | null,
): Promise<V1TeamMemberDto> {
  const res = await fetch('/api/v1/team/memberships', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در تغییر وضعیت یا نقش عضو تیم');
  }
  return data.member as V1TeamMemberDto;
}

export async function fetchV1WorkspaceSettings(
  idToken?: string | null,
): Promise<V1WorkspaceSettingsDto> {
  const res = await fetch('/api/v1/settings/workspace', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت تنظیمات محیط کار');
  }
  return data.settings as V1WorkspaceSettingsDto;
}

export async function updateV1WorkspaceSettingsApi(
  patch: Partial<V1WorkspaceSettingsDto>,
  idToken?: string | null,
): Promise<V1WorkspaceSettingsDto> {
  const res = await fetch('/api/v1/settings/workspace', {
    method: 'PUT',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ذخیره تنظیمات محیط کار');
  }
  return data.settings as V1WorkspaceSettingsDto;
}

export async function fetchV1OperatorNotifications(
  idToken?: string | null,
): Promise<readonly V1NotificationDto[]> {
  const res = await fetch('/api/v1/notifications', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت اعلان‌ها');
  }
  return data.notifications as V1NotificationDto[];
}

export async function markV1OperatorNotificationReadApi(
  id: string | 'all',
  idToken?: string | null,
): Promise<void> {
  const res = await fetch('/api/v1/notifications', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ id }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بروزرسانی وضعیت اعلان');
  }
}

// ============================================================================
// Customer Portal API Client (`/api/v1/portal/*`)
// ============================================================================

export async function fetchV1CustomerPortalOverview(
  options?: PortalCallerSessionOptions,
): Promise<V1CustomerPortalOverviewDto> {
  const res = await fetch('/api/v1/portal/me', {
    method: 'GET',
    headers: buildCustomerPortalHeaders(options),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت اطلاعات حساب پرتال مشتری');
  }
  return data.overview as V1CustomerPortalOverviewDto;
}

export async function associateV1CustomerPortalAccount(
  input: {
    readonly claimToken?: string;
    readonly fullName?: string;
    readonly phone?: string;
    readonly companyName?: string;
    readonly city?: string;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1CustomerPortalOverviewDto> {
  const res = await fetch('/api/v1/portal/auth/associate', {
    method: 'POST',
    headers: buildCustomerPortalHeaders({
      ...options,
      claimToken: input.claimToken ?? options?.claimToken,
      fullName: input.fullName ?? options?.fullName,
      phone: input.phone ?? options?.phone,
      companyName: input.companyName ?? options?.companyName,
    }),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در همگام‌سازی و ثبت حساب مشتری در سرور');
  }
  return data.overview as V1CustomerPortalOverviewDto;
}

export async function updateV1CustomerPortalProfile(
  patch: {
    readonly fullName?: string;
    readonly companyName?: string;
    readonly phone?: string;
    readonly notificationPreferences?: Partial<
      V1CustomerPortalAccountDto['notificationPreferences']
    >;
    readonly consentPreferences?: Partial<V1CustomerPortalAccountDto['consentPreferences']>;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1CustomerPortalAccountDto> {
  const res = await fetch('/api/v1/portal/profile', {
    method: 'PATCH',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بروزرسانی پروفایل پرتال مشتری');
  }
  return data.account as V1CustomerPortalAccountDto;
}

export async function fetchV1CustomerPortalConversations(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1ConversationServerDto[]> {
  const res = await fetch('/api/v1/portal/conversations', {
    method: 'GET',
    headers: buildCustomerPortalHeaders(options),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت گفتگوهای مشتری');
  }
  return data.conversations as V1ConversationServerDto[];
}

export async function createV1CustomerPortalConversation(
  input: {
    readonly subject: string;
    readonly initialMessage: string;
    readonly priority?: 'low' | 'normal' | 'high' | 'urgent';
  },
  options?: PortalCallerSessionOptions,
): Promise<{ readonly conversation: V1ConversationServerDto; readonly aiTurn?: V1AiTurnDto }> {
  const res = await fetch('/api/v1/portal/conversations', {
    method: 'POST',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت گفتگوی جدید در پرتال');
  }
  return {
    conversation: data.conversation as V1ConversationServerDto,
    aiTurn: data.aiTurn as V1AiTurnDto | undefined,
  };
}

export async function sendV1CustomerPortalMessage(
  input: {
    readonly conversationId: string;
    readonly body: string;
  },
  options?: PortalCallerSessionOptions,
): Promise<{
  readonly conversation: V1ConversationServerDto;
  readonly addedMessage: V1ConversationMessageDto;
  readonly aiTurn?: V1AiTurnDto;
}> {
  const res = await fetch('/api/v1/portal/conversations/messages', {
    method: 'POST',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ارسال پیام در پرتال مشتریان');
  }
  return {
    conversation: data.conversation as V1ConversationServerDto,
    addedMessage: data.addedMessage as V1ConversationMessageDto,
    aiTurn: data.aiTurn as V1AiTurnDto | undefined,
  };
}

export async function updateV1CustomerPortalConversationStatus(
  input: {
    readonly conversationId: string;
    readonly action: 'request_human_handoff' | 'mark_resolved';
    readonly reason?: string;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1ConversationServerDto> {
  const res = await fetch('/api/v1/portal/conversations', {
    method: 'PATCH',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در تغییر وضعیت گفتگو در پرتال');
  }
  return data.conversation as V1ConversationServerDto;
}

export async function fetchV1CustomerPortalTickets(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1TicketServerDto[]> {
  const res = await fetch('/api/v1/portal/tickets', {
    method: 'GET',
    headers: buildCustomerPortalHeaders(options),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت تیکت‌های مشتری');
  }
  return data.tickets as V1TicketServerDto[];
}

export async function createV1CustomerPortalTicket(
  input: {
    readonly title: string;
    readonly description: string;
    readonly category?: string;
    readonly priority?: string;
    readonly linkedConversationId?: string | null;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1TicketServerDto> {
  const res = await fetch('/api/v1/portal/tickets', {
    method: 'POST',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت تیکت پشتیبانی در پرتال');
  }
  return data.ticket as V1TicketServerDto;
}

export async function replyV1CustomerPortalTicket(
  input: {
    readonly ticketId: string;
    readonly commentBody: string;
    readonly reopenIfResolved?: boolean;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1TicketServerDto> {
  const res = await fetch('/api/v1/portal/tickets/reply', {
    method: 'POST',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت پاسخ روی تیکت');
  }
  return data.ticket as V1TicketServerDto;
}

export async function fetchV1CustomerPortalVoiceSessions(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1VoiceSessionDto[]> {
  const res = await fetch('/api/v1/portal/voice/sessions', {
    method: 'GET',
    headers: buildCustomerPortalHeaders(options),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت نشست‌های صوتی مشتری');
  }
  return data.sessions as V1VoiceSessionDto[];
}

export async function startV1CustomerPortalVoiceSession(
  options?: PortalCallerSessionOptions,
  input?: {
    readonly conversationId?: string | null;
    readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
  },
): Promise<V1VoiceSessionDto> {
  const res = await fetch('/api/v1/portal/voice/sessions', {
    method: 'POST',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify({
      conversationId: input?.conversationId ?? null,
      connectionMode: input?.connectionMode ?? 'live_webrtc',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در شروع تماس صوتی هوشمند در پرتال');
  }
  return data.session as V1VoiceSessionDto;
}

export async function sendV1CustomerPortalVoiceTurn(
  input: {
    readonly sessionId: string;
    readonly spokenText?: string;
    readonly audioBase64?: string;
    readonly audioMimeType?: string;
    readonly interrupted?: boolean;
    readonly endSession?: boolean;
  },
  options?: PortalCallerSessionOptions,
): Promise<{
  readonly session: V1VoiceSessionDto;
  readonly aiTurn?: V1AiTurnDto;
  readonly audioOutputBase64Wav?: string | null;
  readonly audioMimeType?: string | null;
}> {
  const res = await fetch('/api/v1/portal/voice/turns', {
    method: 'POST',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در پردازش نوبت صوتی پرتال');
  }
  return {
    session: data.session as V1VoiceSessionDto,
    aiTurn: data.aiTurn as V1AiTurnDto | undefined,
    audioOutputBase64Wav: (data.audioOutputBase64Wav ??
      data.session?.audioOutputBase64Wav ??
      null) as string | null,
    audioMimeType: (data.audioMimeType ?? data.session?.audioMimeType ?? 'audio/wav') as
      | string
      | null,
  };
}

export async function fetchV1CustomerPortalNotifications(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1NotificationDto[]> {
  const res = await fetch('/api/v1/portal/notifications', {
    method: 'GET',
    headers: buildCustomerPortalHeaders(options),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت اعلان‌های پرتال مشتری');
  }
  return data.notifications as V1NotificationDto[];
}

export async function markV1CustomerPortalNotificationRead(
  id: string | 'all',
  options?: PortalCallerSessionOptions,
): Promise<void> {
  const res = await fetch('/api/v1/portal/notifications', {
    method: 'PATCH',
    headers: buildCustomerPortalHeaders(options),
    body: JSON.stringify({ id }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در علامت‌گذاری اعلان پرتال مشتری');
  }
}
