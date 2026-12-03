/**
 * RADMUX V1 Frontend API Client
 * Connects the React RTL workspace and Embeddable Website Widget to `/api/v1/*` serverless routes.
 */

import {
  buildTypedPortalApiFailure,
  createSafeCorrelationId,
  CustomerPortalApiError,
  isNetworkFetchError,
  isWebKitDomSyntaxError,
  readSafeJsonApiResponse,
  sanitizeAsciiHeaderValue,
  type ApiResponseOrigin,
  type CustomerRegistrationStage,
  type ResponseBodyClassification,
} from './portal-diagnostics.ts';

export {
  classifyCustomerAuthFailure,
  createSafeCorrelationId,
  CustomerPortalApiError,
  isWebKitDomSyntaxError,
  readSafeJsonApiResponse,
  sanitizeAsciiHeaderValue,
  type ApiResponseOrigin,
  type ClassifiedCustomerAuthError,
  type CustomerAuthDiagnosticTrace,
  type CustomerAuthErrorCategory,
  type CustomerAuthStageRecord,
  type CustomerRegistrationStage,
  type ResponseBodyClassification,
} from './portal-diagnostics.ts';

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
  readonly sourceProvenance?: {
    readonly sourceCapturedAt: string | null;
    readonly sourceKind: string | null;
    readonly sourceVersion: string | null;
    readonly repositoryLatestVersion: string | null;
    readonly sourceFreshnessPolicy: string | null;
    readonly sourceFactValidation: string | null;
    readonly publicationScope: 'customer_facing_reference' | 'historical_only';
    readonly publicationAuthorizationBasis?: string | null;
    readonly reingestionRequired: boolean;
  };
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
  readonly semanticEmbeddingModel?: string | null;
  readonly semanticEmbeddingDimension?: number | null;
  readonly semanticEmbeddingCount?: number;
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
  readonly transcriptRedactedByConsent?: boolean;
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
  readonly aiResolutionRatePercent: number | null;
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

export type V1PriorityApiInput = 'low' | 'normal' | 'medium' | 'high' | 'urgent';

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
  readonly priority: 'low' | 'normal' | 'medium' | 'high' | 'urgent';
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

export type V1CustomerMemoryType = 'fact' | 'preference' | 'intent' | 'summary';
export type V1CustomerMemoryApprovalState =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'revoked';

export interface V1CustomerMemoryQueueDto {
  readonly memories: readonly V1CustomerMemoryReviewDto[];
  readonly canReview: boolean;
}

export interface V1CustomerMemoryReviewDto {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly memoryType: V1CustomerMemoryType;
  readonly content: string;
  readonly confidence: number;
  readonly sourceConversationId: string | null;
  readonly sourceMessageId: string | null;
  readonly sourceType: string;
  readonly verificationStatus: 'unverified' | 'customer_confirmed' | 'staff_verified';
  readonly approvalState: V1CustomerMemoryApprovalState;
  readonly sensitivity: string;
  readonly approvedByUserId: string | null;
  readonly decisionReason: string | null;
  readonly approvedAt: string | null;
  readonly expiresAt: string | null;
  readonly isActive: boolean;
  readonly createdByUserId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface V1CustomerPortalAccountSummaryDto {
  readonly portalAccountId: string;
  readonly status: 'active' | 'suspended' | 'deletion_requested' | 'pending_verification';
  readonly email: string;
  readonly emailVerified: boolean;
  readonly registeredAt: string;
  readonly lastLoginAt: string;
  readonly lastSeenAt: string;
  readonly privacyConsent: boolean;
  readonly recordingConsent: boolean;
  readonly aiConversationStorage: boolean;
  readonly voiceTranscriptStorage: boolean;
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
  readonly voiceSessionsCount?: number;
  readonly portalAccount?: V1CustomerPortalAccountSummaryDto | null;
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
  readonly embeddingModel?: string;
  readonly voiceModel?: string;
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
    | 'tenant_owner'
    | 'tenant_admin'
    | 'sales_manager'
    | 'operations_manager'
    | 'support_agent'
    | 'sales_agent'
    | 'ai_supervisor'
    | 'marketer'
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
  readonly customerPortalRegistrationEnabled?: boolean;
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

export type V1CapabilityLayerStateDto =
  | 'VERIFIED'
  | 'SANDBOX_ONLY'
  | 'PARTIAL'
  | 'BLOCKED'
  | 'NOT_APPLICABLE';

export interface V1ProductCapabilityEvidenceDto {
  readonly uiStatus: V1CapabilityLayerStateDto;
  readonly apiStatus: V1CapabilityLayerStateDto;
  readonly databaseStatus: V1CapabilityLayerStateDto;
  readonly authRlsStatus: V1CapabilityLayerStateDto;
  readonly storageStatus: V1CapabilityLayerStateDto;
  readonly providerStatus: V1CapabilityLayerStateDto;
  readonly workerStatus: V1CapabilityLayerStateDto;
  readonly deploymentStatus: V1CapabilityLayerStateDto;
  readonly lastVerificationTest: string;
  readonly knownLimitationsFa: readonly string[];
  readonly blockersFa: readonly string[];
  readonly relatedFiles: readonly string[];
  readonly relatedTests: readonly string[];
}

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
  readonly summaryFa?: string;
  readonly verificationEvidence: string;
  readonly missingDependencies: readonly string[];
  readonly nextActionFa: string;
  readonly evidence?: V1ProductCapabilityEvidenceDto;
}

export interface V1ProductHealthReadinessMatrixDto {
  readonly generatedAt: string;
  readonly runtimeMode?: 'live_supabase' | 'sandbox_memory';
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
  readonly status: 'active' | 'suspended' | 'deletion_requested' | 'pending_verification';
  readonly preferredLanguage: 'fa-IR';
  readonly emailVerified?: boolean;
  readonly recordingConsent: boolean;
  readonly privacyConsent: boolean;
  readonly deletionRequestedAt: string | null;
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
  readonly tenantBranding?: {
    readonly tenantId: string;
    readonly tenantSlug: string;
    readonly displayNameFa: string;
    readonly supportPhone: string;
    readonly supportEmail: string;
    readonly workingHoursFa: string;
  };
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
  readonly tenantId?: string;
  readonly tenantSlug?: string;
  readonly claimToken?: string;
  readonly email?: string;
  readonly fullName?: string;
  readonly phone?: string;
  readonly companyName?: string;
  readonly correlationId?: string;
  readonly fetchImpl?: typeof fetch;
}

let activeV1TenantContext: { tenantId?: string; tenantSlug?: string } = {};

export function setActiveV1TenantContext(ctx: {
  readonly tenantId?: string;
  readonly tenantSlug?: string;
}): void {
  activeV1TenantContext = {
    tenantId: ctx.tenantId?.trim() || undefined,
    tenantSlug: ctx.tenantSlug?.trim() || undefined,
  };
}

export function getActiveV1TenantContext(): {
  readonly tenantId?: string;
  readonly tenantSlug?: string;
} {
  return activeV1TenantContext;
}

export function isClientDevSandboxHeaderEnabled(
  envOverride?: Readonly<{ DEV?: boolean; VITE_ENABLE_SANDBOX_HEADER?: string }>,
): boolean {
  const metaEnv =
    envOverride ??
    ((import.meta as unknown as { env?: { DEV?: boolean; VITE_ENABLE_SANDBOX_HEADER?: string } })
      .env ?? {});
  return Boolean(metaEnv.DEV && metaEnv.VITE_ENABLE_SANDBOX_HEADER === 'true');
}

/**
 * Strictly validates a Bearer ID token before placing it in an `Authorization`
 * HTTP header. Rejects CR/LF, control bytes, whitespace, or non-ASCII characters
 * instead of silently rewriting an invalid token.
 */
export function validateStrictBearerToken(
  rawToken: string | null | undefined,
  correlationId?: string,
): string | null {
  if (rawToken === null || rawToken === undefined) return null;
  if (typeof rawToken !== 'string') {
    throw new CustomerPortalApiError({
      category: 'token_refresh_failure',
      stage: 'FIREBASE_ID_TOKEN_REFRESH',
      operation: 'validateBearerToken',
      errorClass: 'InvalidAuthorizationTokenError',
      safeErrorCode: 'INVALID_AUTHORIZATION_TOKEN',
      correlationId: correlationId ?? createSafeCorrelationId('rmx'),
      userMessageFa:
        'توکن احراز هویت نامعتبر است. لطفاً یک بار دیگر وارد حساب کاربری خود شوید.',
    });
  }
  // Reject any CR/LF or control character BEFORE trimming so header injection is never silently stripped
  if (/[\r\n\u0000-\u001f\u007f]/.test(rawToken)) {
    throw new CustomerPortalApiError({
      category: 'token_refresh_failure',
      stage: 'FIREBASE_ID_TOKEN_REFRESH',
      operation: 'validateBearerToken',
      errorClass: 'InvalidAuthorizationTokenError',
      safeErrorCode: 'INVALID_AUTHORIZATION_TOKEN',
      correlationId: correlationId ?? createSafeCorrelationId('rmx'),
      userMessageFa:
        'ساختار توکن احراز هویت نامعتبر است و ارسال نشد. لطفاً دوباره وارد حساب کاربری خود شوید.',
    });
  }
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  // Reject any internal whitespace or non-ASCII byte (never silently rewrite tokens!)
  if (/\s/.test(trimmed) || /[^\x21-\x7e]/.test(trimmed)) {
    throw new CustomerPortalApiError({
      category: 'token_refresh_failure',
      stage: 'FIREBASE_ID_TOKEN_REFRESH',
      operation: 'validateBearerToken',
      errorClass: 'InvalidAuthorizationTokenError',
      safeErrorCode: 'INVALID_AUTHORIZATION_TOKEN',
      correlationId: correlationId ?? createSafeCorrelationId('rmx'),
      userMessageFa:
        'ساختار توکن احراز هویت نامعتبر است و ارسال نشد. لطفاً دوباره وارد حساب کاربری خود شوید.',
    });
  }

  return trimmed;
}

function buildWorkspaceHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const validToken = validateStrictBearerToken(idToken);
  if (validToken) {
    headers.Authorization = `Bearer ${validToken}`;
  } else if (isClientDevSandboxHeaderEnabled()) {
    headers['x-radmux-dev-sandbox'] = 'true';
  }
  const safeTenantId = sanitizeAsciiHeaderValue(activeV1TenantContext.tenantId, {
    encodeNonAscii: true,
  });
  if (safeTenantId) {
    headers['x-radmux-tenant-id'] = safeTenantId;
  }
  const safeTenantSlug = sanitizeAsciiHeaderValue(activeV1TenantContext.tenantSlug, {
    encodeNonAscii: true,
  });
  if (safeTenantSlug) {
    headers['x-radmux-tenant-slug'] = safeTenantSlug;
  }
  return headers;
}

export function buildCustomerPortalHeaders(
  options?: PortalCallerSessionOptions,
  correlationId?: string,
): Record<string, string> {
  const effectiveCorrelationId = correlationId ?? options?.correlationId;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const safeRequestId = sanitizeAsciiHeaderValue(effectiveCorrelationId, {
    encodeNonAscii: false,
  });
  if (safeRequestId) {
    headers['X-Request-Id'] = safeRequestId;
  }

  // Strictly validate Bearer Authorization token (never silently rewrite invalid tokens)
  const validToken = validateStrictBearerToken(options?.idToken, safeRequestId ?? undefined);
  if (validToken) {
    headers.Authorization = `Bearer ${validToken}`;
  } else if (isClientDevSandboxHeaderEnabled() && options?.portalUid) {
    // Controlled dev-only Sandbox contract (strictly disabled in Preview and Production)
    headers['x-radmux-dev-sandbox'] = 'true';
    const safeUid = sanitizeAsciiHeaderValue(options.portalUid, { encodeNonAscii: true });
    if (safeUid) headers['x-radmux-portal-uid'] = safeUid;
    const safeEmail = sanitizeAsciiHeaderValue(options.email, { encodeNonAscii: true });
    if (safeEmail) headers['x-radmux-portal-email'] = safeEmail;
  }

  // Tenant scope headers only when provided
  const safeTenantId = sanitizeAsciiHeaderValue(options?.tenantId, { encodeNonAscii: true });
  if (safeTenantId) {
    headers['x-radmux-tenant-id'] = safeTenantId;
  }
  const safeTenantSlug = sanitizeAsciiHeaderValue(options?.tenantSlug, { encodeNonAscii: true });
  if (safeTenantSlug) {
    headers['x-radmux-tenant-slug'] = safeTenantSlug;
  }

  // Claim-token header only when explicitly required (e.g., GET /api/v1/portal/me);
  // personal profile data (fullName, phone, companyName) belongs in the POST/PATCH JSON body, NOT headers.
  const safeClaim = sanitizeAsciiHeaderValue(options?.claimToken, { encodeNonAscii: true });
  if (safeClaim) {
    headers['x-radmux-portal-claim-token'] = safeClaim;
  }

  return headers;
}

async function fetchCustomerPortalJson<T extends Record<string, unknown>>(params: {
  readonly url: string;
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly options?: PortalCallerSessionOptions;
  readonly extraHeaders?: Record<string, string>;
  readonly body?: unknown;
  readonly stage: CustomerRegistrationStage;
  readonly operation: string;
  readonly defaultFailureCategory:
    | 'portal_association_failure'
    | 'profile_update_failure'
    | 'unknown_internal_failure';
  readonly defaultFailureMessageFa: string;
}): Promise<T> {
  const correlationId = params.options?.correlationId?.trim() || createSafeCorrelationId('rmx');
  const fetchFn = params.options?.fetchImpl ?? fetch;

  let headers: Record<string, string>;
  try {
    headers = {
      ...buildCustomerPortalHeaders(params.options, correlationId),
      ...(params.extraHeaders ?? {}),
    };
  } catch (headerErr) {
    if (headerErr instanceof CustomerPortalApiError) {
      throw headerErr;
    }
    throw new CustomerPortalApiError({
      category: isWebKitDomSyntaxError(headerErr)
        ? 'webkit_dom_syntax_error'
        : 'unknown_internal_failure',
      stage: params.stage,
      operation: params.operation,
      errorClass: headerErr instanceof Error ? headerErr.constructor.name : 'HeaderError',
      safeErrorCode: isWebKitDomSyntaxError(headerErr)
        ? 'WEBKIT_HEADER_SYNTAX_ERROR'
        : 'PORTAL_HEADER_BUILD_ERROR',
      correlationId,
      userMessageFa:
        'آماده‌سازی درخواست برای ارسال به درگاه مشتریان با خطا مواجه شد. لطفاً صفحه را تازه‌سازی کنید.',
    });
  }

  let res: Response;
  try {
    res = await fetchFn(params.url, {
      method: params.method,
      headers,
      body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (fetchErr) {
    if (isWebKitDomSyntaxError(fetchErr)) {
      throw new CustomerPortalApiError({
        category: 'webkit_dom_syntax_error',
        stage: params.stage,
        operation: params.operation,
        errorClass: fetchErr instanceof Error ? fetchErr.constructor.name : 'DOMException',
        safeErrorCode: 'WEBKIT_FETCH_SYNTAX_ERROR',
        correlationId,
        userMessageFa: `مرورگر نتوانست درخواست را به سرویس API ارسال کند (خطای سازگاری WebKit/Safari). لطفاً صفحه را تازه‌سازی کرده و دوباره تلاش نمایید (کد پیگیری: ${correlationId}).`,
      });
    }
    throw new CustomerPortalApiError({
      category: isNetworkFetchError(fetchErr) ? 'fetch_network_failure' : 'fetch_network_failure',
      stage: params.stage,
      operation: params.operation,
      errorClass: fetchErr instanceof Error ? fetchErr.constructor.name : 'NetworkError',
      safeErrorCode: 'API_NETWORK_UNREACHABLE',
      correlationId,
      userMessageFa:
        'امکان برقراری ارتباط با سرویس درگاه مشتریان در این لحظه وجود ندارد. اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید.',
    });
  }

  const parsed = await readSafeJsonApiResponse<T>(res, {
    correlationId,
    stage: params.stage,
    operation: params.operation,
  });

  if (!parsed.ok || !parsed.data || parsed.data.ok !== true) {
    throw buildTypedPortalApiFailure({
      parsed,
      stage: params.stage,
      operation: params.operation,
      defaultFailureCategory: params.defaultFailureCategory,
      defaultFailureMessageFa: params.defaultFailureMessageFa,
    });
  }

  return parsed.data;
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

export type V1EvidenceVerificationStatus =
  | 'LIVE_VERIFIED'
  | 'CONFIGURED_UNVERIFIED'
  | 'PARTIAL'
  | 'BLOCKED'
  | 'SANDBOX_ONLY'
  | 'NOT_TESTED';

export interface V1EnvironmentDiagnosticsDto {
  readonly timestamp: string;
  readonly nodeEnv: string;
  readonly runtimeEnvironment: {
    readonly nodeEnv: string;
    readonly isProduction: boolean;
    readonly appUrlConfigured: boolean;
  };
  readonly allowDevSandbox: boolean;
  readonly sandboxEnabled: boolean;
  readonly sandboxPolicy: 'disabled_fail_closed' | 'explicit_local_opt_in';
  readonly selectedRepositoryType:
    | 'SupabaseV1DomainRepository'
    | 'InMemoryV1DomainRepository'
    | 'none';
  readonly dataMode: 'live_supabase' | 'sandbox_memory' | 'unconfigured';
  readonly apiReachability: {
    readonly reachable: boolean;
    readonly endpoint: string;
    readonly verificationStatus?: V1EvidenceVerificationStatus;
  };
  readonly firebaseAuth: {
    readonly configured: boolean;
    readonly jwksProjectIdConfigured: boolean;
    readonly operationalMode:
      | 'live_verified'
      | 'configured_unverified'
      | 'partial'
      | 'sandbox_fallback'
      | 'unconfigured';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly safeErrorCode: string | null;
    readonly missingVariables: readonly string[];
    readonly summaryFa: string;
  };
  readonly authenticationState: {
    readonly requestAuthenticated: boolean;
    readonly status: 'verified_firebase_bearer' | 'unauthenticated' | 'invalid_or_unverified_bearer';
    readonly safeErrorCode: string | null;
  };
  readonly supabaseDatabase: {
    readonly configured: boolean;
    readonly operationalMode:
      | 'live_verified'
      | 'configured_unverified'
      | 'partial'
      | 'sandbox_fallback'
      | 'unconfigured';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly safeErrorCode: string | null;
    readonly missingVariables: readonly string[];
    readonly summaryFa: string;
  };
  readonly publicSupabaseClient?: {
    readonly urlConfigured: boolean;
    readonly publishableKeyConfigured: boolean;
    readonly configured: boolean;
    readonly verificationStatus: V1EvidenceVerificationStatus;
    readonly summaryFa: string;
  };
  readonly databaseHealth: {
    readonly status: 'healthy' | 'unreachable' | 'unconfigured' | 'not_probed';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly httpStatus: number | null;
    readonly safeErrorCode: string | null;
    readonly probedAt: string | null;
  };
  readonly geminiAi: {
    readonly configured: boolean;
    readonly operationalMode:
      | 'live_verified'
      | 'configured_unverified'
      | 'partial'
      | 'sandbox_fallback'
      | 'unconfigured';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly safeErrorCode: string | null;
    readonly missingVariables: readonly string[];
    readonly textModel: string;
    readonly liveModel: string | null;
    readonly embeddingModel: string;
    readonly summaryFa: string;
  };
  readonly geminiLiveTokenProvisioning: {
    readonly status: 'configured_unverified' | 'invalid_model' | 'unconfigured' | 'sandbox_relay_only';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly model: string | null;
    readonly safeErrorCode: string | null;
    readonly summaryFa: string;
  };
  readonly storageAvailability: {
    readonly status: 'healthy' | 'not_probed' | 'configured_unverified' | 'unreachable' | 'unconfigured';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly uploadWorkflowStatus?: 'NOT_TESTED';
    readonly bucketName: string;
    readonly httpStatus: number | null;
    readonly safeErrorCode: string | null;
  };
  readonly workerScheduling: {
    readonly workerSecretConfigured: boolean;
    readonly cronFallbackConfigured: boolean;
    readonly webhookEncryptionKeyConfigured: boolean;
    readonly firstOwnerProvisioningSecretConfigured: boolean;
    readonly sessionEncryptionKeyConfigured: boolean;
    readonly schedulerStatus: 'not_verified_external';
    readonly verificationStatus?: V1EvidenceVerificationStatus;
    readonly summaryFa: string;
  };
}

export async function fetchV1EnvironmentDiagnostics(
  idToken?: string | null,
  options?: { readonly probeLive?: boolean },
): Promise<V1EnvironmentDiagnosticsDto> {
  const query = options?.probeLive === false ? '?probe=false' : '';
  const headers: Record<string, string> = {};
  if (idToken && idToken.trim()) {
    headers.Authorization = `Bearer ${idToken.trim()}`;
  }
  const res = await fetch(`/api/v1/diagnostics/env${query}`, {
    method: 'GET',
    headers,
  });
  const text = await res.text();
  interface DiagnosticsApiResponse {
    readonly ok?: boolean;
    readonly diagnostics?: V1EnvironmentDiagnosticsDto;
    readonly error?: { readonly message?: string };
  }
  let data: DiagnosticsApiResponse | null = null;
  try {
    data = text ? (JSON.parse(text) as DiagnosticsApiResponse) : null;
  } catch {
    data = null;
  }
  if (!res.ok || !data?.ok || !data.diagnostics) {
    throw new Error(data?.error?.message || 'خطا در دریافت تشخیص محیط اجرایی سرور');
  }
  return data.diagnostics;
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
    readonly priority?: V1PriorityApiInput;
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
    readonly priority?: V1PriorityApiInput;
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

export async function fetchV1CustomerMemoriesApi(
  customerId: string,
  idToken?: string | null,
): Promise<V1CustomerMemoryQueueDto> {
  const query = new URLSearchParams({ customerId });
  const res = await fetch(`/api/v1/customers/memories?${query.toString()}`, {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت حافظه‌های پرونده مشتری');
  }
  return {
    memories: Array.isArray(data.memories) ? (data.memories as V1CustomerMemoryReviewDto[]) : [],
    canReview: data.canReview === true,
  };
}

export async function createV1CustomerMemoryApi(
  input: {
    readonly customerId: string;
    readonly memoryType: V1CustomerMemoryType;
    readonly content: string;
    readonly confidence?: number;
    readonly sourceConversationId: string;
    readonly sourceMessageId: string;
  },
  idToken?: string | null,
): Promise<V1CustomerMemoryReviewDto> {
  const res = await fetch('/api/v1/customers/memories', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok || !data.memory) {
    throw new Error(data.error?.message || 'ذخیره حافظه مشتری تأیید نشد');
  }
  return data.memory as V1CustomerMemoryReviewDto;
}

export async function reviewV1CustomerMemoryApi(
  input: {
    readonly customerId: string;
    readonly memoryId: string;
    readonly reviewState: 'approved' | 'rejected' | 'revoked';
    readonly verificationStatus?: 'staff_verified';
    readonly expiresAt?: string | null;
    readonly decisionReason: string;
  },
  idToken?: string | null,
): Promise<V1CustomerMemoryReviewDto> {
  const res = await fetch('/api/v1/customers/memories', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok || !data.memory) {
    throw new Error(data.error?.message || 'ثبت تصمیم بازبینی حافظه انجام نشد');
  }
  return data.memory as V1CustomerMemoryReviewDto;
}

export interface V1CustomerClaimInvitationDto {
  readonly invitationId?: string;
  readonly customerId: string;
  readonly invitedEmail?: string | null;
  readonly claimToken: string;
  readonly rawClaimToken?: string;
  readonly expiresAt: string;
}

export async function createV1CustomerClaimTokenApi(
  input: {
    readonly customerId: string;
    readonly invitedEmail?: string;
    readonly expiresInHours?: number;
  },
  idToken?: string | null,
): Promise<V1CustomerClaimInvitationDto> {
  const res = await fetch('/api/v1/customers/claim-token', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در صدور کد دعوت اختصاصی مشتری');
  }
  const inv = data.invitation && typeof data.invitation === 'object' ? data.invitation : null;
  return {
    invitationId: inv?.id ? String(inv.id) : data.invitationId ? String(data.invitationId) : undefined,
    customerId: String(inv?.customerId ?? data.customerId ?? input.customerId),
    invitedEmail: inv?.invitedEmail
      ? String(inv.invitedEmail)
      : data.invitedEmail
        ? String(data.invitedEmail)
        : input.invitedEmail ?? null,
    claimToken: String(data.claimToken ?? data.rawClaimToken ?? ''),
    rawClaimToken: String(data.rawClaimToken ?? data.claimToken ?? ''),
    expiresAt: String(inv?.expiresAt ?? data.expiresAt ?? ''),
  };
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
    tenantId: String(raw.tenantId ?? activeV1TenantContext.tenantId ?? ''),
    assistantNameFa: String(
      raw.assistantNameFa ?? raw.assistantName ?? 'مشاور هوشمند فروش و پشتیبانی',
    ),
    primaryModel: String(raw.primaryModel ?? raw.textModel ?? 'gemini-3.5-flash-lite'),
    embeddingModel: String(raw.embeddingModel ?? 'gemini-embedding-2'),
    voiceModel: String(raw.voiceModel ?? 'gemini-3.1-flash-live-preview'),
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
        'شما دستیار رسمی فروش، پشتیبانی و خدمات مشتریان سازمان هستید.',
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
  patch: Partial<V1AssistantConfigDto> & {
    readonly textModel?: string;
    readonly changeNote?: string;
    readonly versionLabelFa?: string;
  },
  idToken?: string | null,
): Promise<V1AssistantConfigDto> {
  const payload = {
    ...patch,
    textModel: patch.textModel ?? patch.primaryModel,
    embeddingModel: patch.embeddingModel,
    voiceModel: patch.voiceModel,
    assistantName: patch.assistantNameFa,
    personaInstructions: patch.systemInstructionFa,
    strictGroundingOnly: patch.strictGroundingMode,
    ...(patch.priceDisclosurePolicy !== undefined
      ? { priceDisclosureGuardrail: patch.priceDisclosurePolicy === 'strict_verification_first' }
      : {}),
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
    tenantId: String(item.tenantId ?? activeV1TenantContext.tenantId ?? ''),
    versionNumber: typeof item.versionNumber === 'number' ? item.versionNumber : idx + 1,
    labelFa: String(item.labelFa ?? item.versionLabel ?? `نسخه شماره ${idx + 1}`),
    systemInstructionFa: String(
      item.systemInstructionFa ?? item.personaInstructions ?? '',
    ),
    primaryModel: String(item.primaryModel ?? item.textModel ?? 'gemini-3.8-flash'),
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
    createdByName: String(item.createdByName ?? item.actorName ?? 'مدیر سیستم'),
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
    readonly customerId?: string | null;
    readonly conversationId?: string | null;
    readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
    readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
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
    readonly interrupted?: boolean;
    readonly liveResponseText?: string;
    readonly liveKnowledgeQuery?: string;
    readonly idempotencyKey?: string;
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

export async function requestV1VoiceLiveToken(
  sessionId: string,
  idToken?: string | null,
): Promise<V1VoiceLiveTokenDto> {
  const res = await fetch('/api/v1/voice/live-token', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ sessionId }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت توکن تماس زنده Gemini Live');
  }
  return (data.liveToken ?? data) as V1VoiceLiveTokenDto;
}

export type V1VoiceKnowledgePolicyWarningType = 'dated_snapshot' | 'price_conflict' | 'strict_handoff';

export interface V1VoiceKnowledgeSearchResult {
  readonly matches: readonly { readonly citation: V1CitationDto; readonly content: string }[];
  readonly policyWarning: string | null;
  readonly policyWarningType: V1VoiceKnowledgePolicyWarningType | null;
}

export async function requestV1VoiceKnowledgeSearch(
  input: { readonly sessionId: string; readonly query: string },
  idToken?: string | null,
): Promise<V1VoiceKnowledgeSearchResult> {
  const res = await fetch('/api/v1/voice/knowledge-search', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'جست‌وجوی پایگاه دانش برای تماس زنده ناموفق بود.');
  }
  return {
    matches: (data.matches ?? []) as readonly { readonly citation: V1CitationDto; readonly content: string }[],
    policyWarning: typeof data.policyWarning === 'string' ? data.policyWarning : null,
    policyWarningType:
      data.policyWarningType === 'dated_snapshot' ||
      data.policyWarningType === 'price_conflict' ||
      data.policyWarningType === 'strict_handoff'
        ? data.policyWarningType
        : null,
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
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly overview: V1CustomerPortalOverviewDto;
  }>({
    url: '/api/v1/portal/me',
    method: 'GET',
    options,
    stage: 'CUSTOMER_PORTAL_ASSOCIATE',
    operation: 'GET /api/v1/portal/me',
    defaultFailureCategory: 'portal_association_failure',
    defaultFailureMessageFa: 'خطا در دریافت اطلاعات حساب پرتال مشتری.',
  });
  return data.overview;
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
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly overview: V1CustomerPortalOverviewDto;
  }>({
    url: '/api/v1/portal/auth/associate',
    method: 'POST',
    options: {
      ...options,
      claimToken: input.claimToken ?? options?.claimToken,
      fullName: input.fullName ?? options?.fullName,
      phone: input.phone ?? options?.phone,
      companyName: input.companyName ?? options?.companyName,
    },
    body: input,
    stage: 'CUSTOMER_PORTAL_ASSOCIATE',
    operation: 'POST /api/v1/portal/auth/associate',
    defaultFailureCategory: 'portal_association_failure',
    defaultFailureMessageFa: 'خطا در همگام‌سازی و ثبت حساب مشتری در سرور.',
  });
  return data.overview;
}

export async function updateV1CustomerPortalProfile(
  patch: {
    readonly fullName?: string;
    readonly companyName?: string;
    readonly phone?: string;
    readonly city?: string;
    readonly recordingConsent?: boolean;
    readonly privacyConsent?: boolean;
    readonly notificationPreferences?: Partial<
      V1CustomerPortalAccountDto['notificationPreferences']
    >;
    readonly consentPreferences?: Partial<V1CustomerPortalAccountDto['consentPreferences']>;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1CustomerPortalAccountDto> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly account: V1CustomerPortalAccountDto;
  }>({
    url: '/api/v1/portal/profile',
    method: 'PATCH',
    options,
    body: patch,
    stage: 'CUSTOMER_PROFILE_UPDATE',
    operation: 'PATCH /api/v1/portal/profile',
    defaultFailureCategory: 'profile_update_failure',
    defaultFailureMessageFa: 'خطا در بروزرسانی پروفایل پرتال مشتری.',
  });
  return data.account;
}

export async function fetchV1CustomerPortalConversations(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1ConversationServerDto[]> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly conversations: V1ConversationServerDto[];
  }>({
    url: '/api/v1/portal/conversations',
    method: 'GET',
    options,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'GET /api/v1/portal/conversations',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در دریافت گفتگوهای مشتری.',
  });
  return data.conversations;
}

export async function createV1CustomerPortalConversation(
  input: {
    readonly subject: string;
    readonly initialMessage: string;
    readonly priority?: V1PriorityApiInput;
  },
  options?: PortalCallerSessionOptions,
): Promise<{ readonly conversation: V1ConversationServerDto; readonly aiTurn?: V1AiTurnDto }> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly conversation: V1ConversationServerDto;
    readonly aiTurn?: V1AiTurnDto;
  }>({
    url: '/api/v1/portal/conversations',
    method: 'POST',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/conversations',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در ثبت گفتگوی جدید در پرتال.',
  });
  return {
    conversation: data.conversation,
    aiTurn: data.aiTurn,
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
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly conversation: V1ConversationServerDto;
    readonly addedMessage: V1ConversationMessageDto;
    readonly aiTurn?: V1AiTurnDto;
  }>({
    url: '/api/v1/portal/conversations/messages',
    method: 'POST',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/conversations/messages',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در ارسال پیام در پرتال مشتریان.',
  });
  return {
    conversation: data.conversation,
    addedMessage: data.addedMessage,
    aiTurn: data.aiTurn,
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
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly conversation: V1ConversationServerDto;
  }>({
    url: '/api/v1/portal/conversations',
    method: 'PATCH',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'PATCH /api/v1/portal/conversations',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در تغییر وضعیت گفتگو در پرتال.',
  });
  return data.conversation;
}

export async function fetchV1CustomerPortalTickets(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1TicketServerDto[]> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly tickets: V1TicketServerDto[];
  }>({
    url: '/api/v1/portal/tickets',
    method: 'GET',
    options,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'GET /api/v1/portal/tickets',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در دریافت تیکت‌های مشتری.',
  });
  return data.tickets;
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
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly ticket: V1TicketServerDto;
  }>({
    url: '/api/v1/portal/tickets',
    method: 'POST',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/tickets',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در ثبت تیکت پشتیبانی در پرتال.',
  });
  return data.ticket;
}

export async function replyV1CustomerPortalTicket(
  input: {
    readonly ticketId: string;
    readonly commentBody: string;
    readonly reopenIfResolved?: boolean;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1TicketServerDto> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly ticket: V1TicketServerDto;
  }>({
    url: '/api/v1/portal/tickets/reply',
    method: 'POST',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/tickets/reply',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در ثبت پاسخ روی تیکت.',
  });
  return data.ticket;
}

export async function fetchV1CustomerPortalVoiceSessions(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1VoiceSessionDto[]> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly sessions: V1VoiceSessionDto[];
  }>({
    url: '/api/v1/portal/voice/sessions',
    method: 'GET',
    options,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'GET /api/v1/portal/voice/sessions',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در دریافت نشست‌های صوتی مشتری.',
  });
  return data.sessions;
}

export async function startV1CustomerPortalVoiceSession(
  options?: PortalCallerSessionOptions,
  input?: {
    readonly conversationId?: string | null;
    readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
    readonly idempotencyKey?: string;
  },
): Promise<V1VoiceSessionDto> {
  const idempotencyKey = input?.idempotencyKey?.trim() || globalThis.crypto.randomUUID();
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly session: V1VoiceSessionDto;
  }>({
    url: '/api/v1/portal/voice/sessions',
    method: 'POST',
    options,
    extraHeaders: {
      'Idempotency-Key': idempotencyKey,
    },
    body: {
      conversationId: input?.conversationId ?? null,
      connectionMode: input?.connectionMode ?? 'live_webrtc',
      idempotencyKey,
    },
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/voice/sessions',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در شروع تماس صوتی هوشمند در پرتال.',
  });
  return data.session;
}

export interface V1PortalVoiceKnowledgeMatch {
  readonly citation: V1CitationDto;
  readonly content: string;
}

export interface V1PortalVoiceKnowledgeSearchResult {
  readonly matches: readonly V1PortalVoiceKnowledgeMatch[];
  readonly policyWarning: string | null;
  readonly policyWarningType: V1VoiceKnowledgePolicyWarningType | null;
}

export async function requestV1PortalVoiceKnowledgeSearch(
  input: { readonly sessionId: string; readonly query: string },
  options?: PortalCallerSessionOptions,
): Promise<V1PortalVoiceKnowledgeSearchResult> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly matches?: V1PortalVoiceKnowledgeMatch[];
    readonly policyWarning?: string | null;
    readonly policyWarningType?: V1VoiceKnowledgePolicyWarningType | null;
  }>({
    url: '/api/v1/portal/voice/knowledge-search',
    method: 'POST',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/voice/knowledge-search',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در جست‌وجوی پایگاه دانش کسب‌وکار.',
  });
  return {
    matches: Array.isArray(data.matches) ? data.matches : [],
    policyWarning: typeof data.policyWarning === 'string' ? data.policyWarning : null,
    policyWarningType:
      data.policyWarningType === 'dated_snapshot' ||
      data.policyWarningType === 'price_conflict' ||
      data.policyWarningType === 'strict_handoff'
        ? data.policyWarningType
        : null,
  };
}

export async function sendV1CustomerPortalVoiceTurn(
  input: {
    readonly sessionId: string;
    readonly spokenText?: string;
    readonly audioBase64?: string;
    readonly audioMimeType?: string;
    readonly interrupted?: boolean;
    readonly endSession?: boolean;
    readonly idempotencyKey?: string;
    readonly liveResponseText?: string;
    readonly liveKnowledgeQuery?: string;
  },
  options?: PortalCallerSessionOptions,
): Promise<{
  readonly session: V1VoiceSessionDto;
  readonly aiTurn?: V1AiTurnDto;
  readonly audioOutputBase64Wav?: string | null;
  readonly audioMimeType?: string | null;
}> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly session: V1VoiceSessionDto;
    readonly aiTurn?: V1AiTurnDto;
    readonly audioOutputBase64Wav?: string | null;
    readonly audioMimeType?: string | null;
  }>({
    url: '/api/v1/portal/voice/turns',
    method: 'POST',
    options,
    body: input,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/voice/turns',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در پردازش نوبت صوتی پرتال.',
  });
  return {
    session: data.session,
    aiTurn: data.aiTurn,
    audioOutputBase64Wav: (data.audioOutputBase64Wav ??
      data.session?.audioOutputBase64Wav ??
      null) as string | null,
    audioMimeType: (data.audioMimeType ?? data.session?.audioMimeType ?? 'audio/wav') as
      | string
      | null,
  };
}

export interface V1CustomerPortalMemoryDto {
  readonly id: string;
  readonly memoryType: 'fact' | 'preference' | 'intent';
  readonly content: string;
  readonly confidence: number;
  readonly sourceType: 'customer_stated' | 'staff_entered';
  readonly verificationStatus: 'unverified' | 'customer_confirmed' | 'staff_verified';
  readonly approvalState: 'pending_review' | 'approved' | 'rejected' | 'revoked';
  readonly expiresAt?: string | null;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export async function fetchV1CustomerPortalMemories(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1CustomerPortalMemoryDto[]> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly memories: V1CustomerPortalMemoryDto[];
  }>({
    url: '/api/v1/portal/customer-memories',
    method: 'GET',
    options,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'GET /api/v1/portal/customer-memories',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در دریافت حافظه‌های ثبت‌شده برای حساب شما.',
  });
  return data.memories;
}

export async function reviewV1CustomerPortalMemory(
  input: {
    readonly memoryId: string;
    readonly action: 'confirm' | 'revoke';
    readonly expiresAt?: string | null;
  },
  options?: PortalCallerSessionOptions,
): Promise<V1CustomerPortalMemoryDto> {
  const url =
    input.action === 'confirm'
      ? '/api/v1/portal/customer-memories/confirm'
      : '/api/v1/portal/customer-memories/revoke';
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly memory: V1CustomerPortalMemoryDto;
  }>({
    url,
    method: 'POST',
    options,
    body: {
      memoryId: input.memoryId,
      ...(input.action === 'confirm' && input.expiresAt !== undefined
        ? { expiresAt: input.expiresAt }
        : {}),
    },
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: `${input.action.toUpperCase()} /api/v1/portal/customer-memories`,
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa:
      input.action === 'confirm'
        ? 'تأیید حافظه مشتری ثبت نشد.'
        : 'لغو تأیید حافظه مشتری ثبت نشد.',
  });
  return data.memory;
}

export async function fetchV1CustomerPortalNotifications(
  options?: PortalCallerSessionOptions,
): Promise<readonly V1NotificationDto[]> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly notifications: V1NotificationDto[];
  }>({
    url: '/api/v1/portal/notifications',
    method: 'GET',
    options,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'GET /api/v1/portal/notifications',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در دریافت اعلان‌های پرتال مشتری.',
  });
  return data.notifications;
}

export async function markV1CustomerPortalNotificationRead(
  id: string | 'all',
  options?: PortalCallerSessionOptions,
): Promise<void> {
  await fetchCustomerPortalJson<{ readonly ok: true }>({
    url: '/api/v1/portal/notifications',
    method: 'PATCH',
    options,
    body: { id },
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'PATCH /api/v1/portal/notifications',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در علامت‌گذاری اعلان پرتال مشتری.',
  });
}

// ============================================================================
// Multi-Tenancy, Invitations, Analytics, Integrations, Billing, Privacy & SSE
// ============================================================================

export interface V1PublicTenantBrandingDto {
  readonly tenantId: string;
  readonly tenantSlug: string;
  readonly displayNameFa: string;
  readonly legalNameFa: string;
  readonly primaryDomain: string;
  readonly domainVerifiedAt: string | null;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly customerPortalRegistrationEnabled?: boolean;
  readonly isDefaultDemo: boolean;
}

export interface V1BusinessRegistrationResultDto {
  readonly tenant: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly status: 'active' | 'suspended' | 'pending_setup' | 'archived';
    readonly displayNameFa: string;
    readonly supportPhone: string;
    readonly supportEmail: string;
    readonly workingHoursFa: string;
    readonly primaryDomain: string;
    readonly createdAt: string;
    readonly updatedAt: string;
  };
  readonly ownerMembership: {
    readonly id: string;
    readonly tenantId: string;
    readonly email: string;
    readonly fullName: string;
    readonly roleName: 'tenant_owner';
    readonly status: 'active';
  };
  readonly customerPortalRegistrationEnabled: boolean;
  readonly idempotentReplay: boolean;
}

export interface V1TenantSummaryDto {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: 'active' | 'suspended' | 'pending_setup' | 'archived';
  readonly planId: string | null;
  readonly primaryDomain: string;
  readonly domainVerifiedAt: string | null;
  readonly displayNameFa: string;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface V1TeamInvitationDto {
  readonly id: string;
  readonly tenantId: string;
  readonly email: string;
  readonly fullName: string;
  readonly roleName: V1TeamMemberDto['roleName'];
  readonly departmentFa: string;
  readonly status: 'pending' | 'accepted' | 'revoked' | 'expired';
  readonly invitedByName: string;
  readonly acceptedByUserId: string | null;
  readonly acceptedAt: string | null;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface V1DataPrivacyRequestDto {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerEmail: string;
  readonly portalAccountId: string | null;
  readonly requestType: 'export' | 'deletion';
  readonly status: 'pending' | 'in_review' | 'completed' | 'rejected';
  readonly reason: string;
  readonly requestedAt: string;
  readonly reviewedAt: string | null;
  readonly reviewedByName: string | null;
  readonly notes: string | null;
}

export type V1ChannelIntegrationType =
  | 'web_chat'
  | 'website_widget'
  | 'customer_portal'
  | 'voice_live'
  | 'whatsapp'
  | 'telegram'
  | 'phone_inbound'
  | 'email';

export interface V1ChannelIntegrationDto {
  readonly id: string;
  readonly tenantId: string;
  readonly channelType: V1ChannelIntegrationType;
  readonly displayNameFa: string;
  readonly status: 'connected' | 'configured' | 'disconnected' | 'error';
  readonly endpointUrl: string;
  readonly configSummary: string;
  readonly lastVerifiedAt: string | null;
  readonly updatedAt: string;
}

export interface V1WebhookEndpointDto {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  readonly targetUrl: string;
  readonly subscribedEvents: readonly string[];
  readonly signingSecretPreview: string;
  readonly isActive: boolean;
  readonly lastDeliveryAt: string | null;
  readonly lastStatusCode: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface V1WebhookDeliveryLogDto {
  readonly id: string;
  readonly tenantId: string;
  readonly endpointId: string;
  readonly endpointName: string;
  readonly eventType: string;
  readonly requestId: string;
  readonly statusCode: number;
  readonly latencyMs: number;
  readonly success: boolean;
  readonly signatureHeader: string;
  readonly responsePreview: string;
  readonly deliveredAt: string;
}

export interface V1TenantSubscriptionDto {
  readonly tenantId: string;
  readonly planCode: 'starter' | 'growth' | 'enterprise';
  readonly planNameFa: string;
  readonly status: 'active' | 'trialing' | 'past_due';
  readonly monthlyMessagesQuota: number;
  readonly monthlyMessagesUsed: number;
  readonly voiceMinutesQuota: number;
  readonly voiceMinutesUsed: number;
  readonly knowledgeDocsQuota: number;
  readonly knowledgeDocsUsed: number;
  readonly seatsQuota: number;
  readonly seatsUsed: number;
  readonly billingCycleStart: string;
  readonly billingCycleEnd: string;
  readonly updatedAt: string;
}

export interface V1AnalyticsOverviewDto {
  readonly tenantId: string;
  readonly rangeDays: number;
  readonly channelFilter: string;
  readonly generatedAt: string;
  readonly totals: {
    readonly totalConversations: number;
    readonly aiHandledConversations: number;
    readonly humanHandoffConversations: number;
    readonly resolvedConversations: number;
    readonly openTickets: number;
    readonly resolvedTickets: number;
    readonly totalAiRuns: number;
    readonly abstainedAiRuns: number;
    readonly voiceSessionsCount: number;
    readonly averageAiLatencyMs: number;
    readonly aiResolutionRatePercent: number;
    readonly abstentionRatePercent: number;
    readonly citationCoveragePercent: number;
  };
  readonly dailySeries: readonly {
    readonly date: string;
    readonly conversations: number;
    readonly aiRuns: number;
    readonly handoffs: number;
    readonly tickets: number;
  }[];
  readonly channelBreakdown: readonly {
    readonly channel: string;
    readonly labelFa: string;
    readonly count: number;
    readonly aiResolvedCount: number;
  }[];
  readonly topCitations: readonly {
    readonly sourceCode: string;
    readonly sourceTitle: string;
    readonly hits: number;
  }[];
}

export interface V1VoiceLiveTokenDto {
  readonly mode: 'gemini_live_ephemeral' | 'server_relay_webrtc';
  readonly model: string;
  readonly sessionId: string;
  readonly wsEndpointHint: string | null;
  readonly ephemeralToken: string | null;
  readonly audioWorkletSampleRateHz: 16000;
  readonly outputSampleRateHz: 24000;
  readonly supportsBargeIn: true;
  readonly diagnosticReasonFa: string;
  readonly expiresAt: string;
}

export interface V1DuplicateCustomerGroupDto {
  readonly key: string;
  readonly matchReason: 'phone' | 'email';
  readonly customers: readonly V1CustomerServerDto[];
}

export type PublicTenantBrandingErrorKind =
  | 'backend_unconfigured'
  | 'tenant_not_found'
  | 'network_unreachable'
  | 'invalid_response'
  | 'server_error';

export class PublicTenantBrandingError extends Error {
  public readonly kind: PublicTenantBrandingErrorKind;
  public readonly httpStatus: number | null;
  public readonly safeErrorCode: string | null;
  public readonly contentType: string | null;
  public readonly bodyClassification: ResponseBodyClassification;
  public readonly apiOrigin: ApiResponseOrigin;
  public readonly isHtmlProxyResponse: boolean;
  public readonly correlationId: string;
  public readonly userMessageFa: string;

  constructor(params: {
    readonly kind: PublicTenantBrandingErrorKind;
    readonly httpStatus: number | null;
    readonly safeErrorCode: string | null;
    readonly contentType?: string | null;
    readonly bodyClassification?: ResponseBodyClassification;
    readonly apiOrigin?: ApiResponseOrigin;
    readonly isHtmlProxyResponse?: boolean;
    readonly correlationId?: string;
    readonly userMessageFa: string;
  }) {
    super(params.userMessageFa);
    this.name = 'PublicTenantBrandingError';
    this.kind = params.kind;
    this.httpStatus = params.httpStatus;
    this.safeErrorCode = params.safeErrorCode;
    this.contentType = params.contentType ?? null;
    this.bodyClassification = params.bodyClassification ?? 'unknown';
    this.apiOrigin = params.apiOrigin ?? 'upstream_proxy_or_unknown';
    this.isHtmlProxyResponse = params.isHtmlProxyResponse ?? false;
    this.correlationId = params.correlationId ?? createSafeCorrelationId('rmx');
    this.userMessageFa = params.userMessageFa;
  }
}

export function classifyPublicTenantBrandingFailure(input: {
  readonly httpStatus?: number | null;
  readonly safeErrorCode?: string | null;
  readonly invalidJson?: boolean;
  readonly contentType?: string | null;
  readonly bodyClassification?: ResponseBodyClassification;
  readonly apiOrigin?: ApiResponseOrigin;
  readonly correlationId?: string;
  readonly rawError?: unknown;
}): PublicTenantBrandingError {
  const httpStatus = input.httpStatus ?? null;
  const safeErrorCode = input.safeErrorCode?.trim() || null;
  const contentType = input.contentType ?? null;
  const apiOrigin = input.apiOrigin ?? 'upstream_proxy_or_unknown';
  const correlationId = input.correlationId?.trim() || createSafeCorrelationId('rmx');

  const isHtmlBody =
    input.bodyClassification === 'html_document' ||
    Boolean(contentType && contentType.toLowerCase().includes('text/html'));

  // Upstream HTML proxy response (e.g., AI Studio Cloud Run 302/HTML auth gateway) MUST NOT be confused with JSON 503
  if (isHtmlBody) {
    return new PublicTenantBrandingError({
      kind: 'invalid_response',
      httpStatus,
      safeErrorCode: safeErrorCode ?? 'UPSTREAM_HTML_PROXY_RESPONSE',
      contentType,
      bodyClassification: 'html_document',
      apiOrigin,
      isHtmlProxyResponse: true,
      correlationId,
      userMessageFa: `پاسخ غیرمعتبر از درگاه میانی (HTML/Proxy) دریافت شد و درخواست به سرویس API نرسید؛ اطلاعات زنده سازمان در این محیط در دسترس نیست (کد پیگیری: ${correlationId}).`,
    });
  }

  // Structured JSON 503 / V1_STORAGE_UNAVAILABLE
  if (
    (httpStatus === 503 && input.invalidJson !== true) ||
    safeErrorCode === 'V1_STORAGE_UNAVAILABLE' ||
    safeErrorCode === 'SUPABASE_CONFIG_MISSING'
  ) {
    return new PublicTenantBrandingError({
      kind: 'backend_unconfigured',
      httpStatus: httpStatus ?? 503,
      safeErrorCode: safeErrorCode ?? 'V1_STORAGE_UNAVAILABLE',
      contentType,
      bodyClassification: input.bodyClassification ?? 'valid_json',
      apiOrigin,
      isHtmlProxyResponse: false,
      correlationId,
      userMessageFa:
        'در محیط پیش‌نمایش فعلی، پایگاه داده عملیاتی متصل نیست؛ اطلاعات زنده سازمان نمایش داده نمی‌شود، اما دسترسی به صفحات ورود فعال است.',
    });
  }

  if (httpStatus === 404 || safeErrorCode === 'TENANT_NOT_FOUND') {
    return new PublicTenantBrandingError({
      kind: 'tenant_not_found',
      httpStatus: httpStatus ?? 404,
      safeErrorCode: safeErrorCode ?? 'TENANT_NOT_FOUND',
      contentType,
      bodyClassification: input.bodyClassification ?? 'valid_json',
      apiOrigin,
      isHtmlProxyResponse: false,
      correlationId,
      userMessageFa: 'سازمانی با این شناسه در سامانه یافت نشد.',
    });
  }

  const rawMessage =
    input.rawError instanceof Error
      ? input.rawError.message
      : typeof input.rawError === 'string'
        ? input.rawError
        : '';
  const looksLikeSyntaxOrPatternError =
    input.invalidJson === true ||
    input.bodyClassification === 'malformed_json' ||
    input.bodyClassification === 'empty_body' ||
    input.bodyClassification === 'non_json_text' ||
    isWebKitDomSyntaxError(input.rawError) ||
    input.rawError instanceof SyntaxError ||
    /did not match the expected pattern|unexpected token|json/i.test(rawMessage) ||
    (Boolean(contentType) && !contentType!.toLowerCase().includes('application/json'));

  if (looksLikeSyntaxOrPatternError) {
    return new PublicTenantBrandingError({
      kind: 'invalid_response',
      httpStatus,
      safeErrorCode: safeErrorCode ?? 'INVALID_API_RESPONSE',
      contentType,
      bodyClassification: input.bodyClassification ?? 'malformed_json',
      apiOrigin,
      isHtmlProxyResponse: false,
      correlationId,
      userMessageFa: `پاسخ معتبری از سرویس API دریافت نشد؛ اطلاعات زنده سازمان در این محیط در دسترس نیست (کد پیگیری: ${correlationId}).`,
    });
  }

  if (httpStatus === null || isNetworkFetchError(input.rawError) || input.rawError instanceof TypeError) {
    return new PublicTenantBrandingError({
      kind: 'network_unreachable',
      httpStatus: null,
      safeErrorCode: safeErrorCode ?? 'API_NETWORK_UNREACHABLE',
      contentType,
      bodyClassification: 'unknown',
      apiOrigin,
      isHtmlProxyResponse: false,
      correlationId,
      userMessageFa:
        'امکان برقراری ارتباط با سرویس API در این لحظه وجود ندارد. اتصال شبکه یا وضعیت سرور را بررسی کنید.',
    });
  }

  return new PublicTenantBrandingError({
    kind: 'server_error',
    httpStatus,
    safeErrorCode: safeErrorCode ?? `HTTP_${httpStatus}`,
    contentType,
    bodyClassification: input.bodyClassification ?? 'unknown',
    apiOrigin,
    isHtmlProxyResponse: false,
    correlationId,
    userMessageFa: `دریافت اطلاعات عمومی سازمان در این لحظه امکان‌پذیر نیست (کد پیگیری: ${correlationId}).`,
  });
}

export async function fetchPublicTenantBranding(params?: {
  readonly slug?: string;
  readonly tenantId?: string;
  readonly domain?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<V1PublicTenantBrandingDto> {
  const qs = new URLSearchParams();
  if (params?.slug) qs.set('slug', params.slug);
  if (params?.tenantId) qs.set('tenantId', params.tenantId);
  if (params?.domain) qs.set('domain', params.domain);
  const queryStr = qs.toString();
  const correlationId = createSafeCorrelationId('rmx');
  const fetchFn = params?.fetchImpl ?? fetch;

  let res: Response;
  try {
    res = await fetchFn(`/api/v1/public/tenant${queryStr ? `?${queryStr}` : ''}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Request-Id': correlationId,
      },
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (err) {
    throw classifyPublicTenantBrandingFailure({ correlationId, rawError: err });
  }

  let parsed;
  try {
    parsed = await readSafeJsonApiResponse<{
      readonly ok?: boolean;
      readonly code?: string;
      readonly tenant?: V1PublicTenantBrandingDto;
      readonly error?: { readonly code?: string; readonly message?: string };
    }>(res, {
      correlationId,
      stage: 'CUSTOMER_AUTH_INITIALIZATION',
      operation: 'GET /api/v1/public/tenant',
    });
  } catch (err) {
    throw classifyPublicTenantBrandingFailure({
      httpStatus: res.status,
      contentType: res.headers.get('content-type'),
      correlationId,
      rawError: err,
    });
  }

  if (!parsed.ok || !parsed.data?.ok || !parsed.data.tenant) {
    throw classifyPublicTenantBrandingFailure({
      httpStatus: parsed.httpStatus,
      safeErrorCode: parsed.safeErrorCode,
      contentType: parsed.contentType,
      bodyClassification: parsed.bodyClassification,
      apiOrigin: parsed.apiOrigin,
      correlationId: parsed.correlationId,
      invalidJson: parsed.bodyClassification !== 'valid_json',
    });
  }

  return parsed.data.tenant;
}

export async function fetchV1Tenants(
  idToken?: string | null,
): Promise<readonly V1TenantSummaryDto[]> {
  const res = await fetch('/api/v1/tenants', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت فهرست سازمان‌ها');
  }
  return data.tenants as V1TenantSummaryDto[];
}

export async function createV1TenantProvisioningApi(
  input: {
    readonly name: string;
    readonly slug: string;
    readonly primaryDomain?: string;
    readonly supportPhone?: string;
    readonly supportEmail?: string;
    readonly workingHoursFa?: string;
    readonly planCode?: 'starter' | 'growth' | 'enterprise';
  },
  idToken?: string | null,
): Promise<V1TenantSummaryDto> {
  const res = await fetch('/api/v1/tenants', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ایجاد سازمان جدید');
  }
  return data.tenant as V1TenantSummaryDto;
}

export async function registerV1BusinessAccountApi(
  input: {
    readonly ownerFullName: string;
    readonly companyName: string;
    readonly tenantSlug: string;
    readonly primaryDomain?: string;
    readonly supportPhone?: string;
    readonly supportEmail?: string;
    readonly workingHoursFa?: string;
    readonly planCode?: 'starter' | 'growth' | 'enterprise';
    readonly termsAccepted: boolean;
    readonly customerPortalRegistrationEnabled?: boolean;
    readonly idempotencyKey?: string;
  },
  idToken: string,
): Promise<V1BusinessRegistrationResultDto> {
  const token = idToken.trim();
  if (!token) {
    throw new Error('برای ثبت شرکت جدید، توکن معتبر احراز هویت Firebase الزامی است.');
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (input.idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = input.idempotencyKey.trim();
  }
  const res = await fetch('/api/v1/onboarding/register-business', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });

  // Read API responses defensively. Vercel may return a plain-text/HTML 404
  // when a rewrite does not match; calling response.json() directly masks the
  // real routing failure as "Unexpected token 'T'".
  const parsed = await readSafeJsonApiResponse<Record<string, unknown>>(res, {
    correlationId: createSafeCorrelationId('rmx-business'),
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'business_owner_claim',
  });
  const data = parsed.data;
  if (!parsed.ok || !data || data.ok !== true) {
    const isNonJson = parsed.bodyClassification !== 'valid_json';
    const isUpstreamRouteMiss =
      parsed.httpStatus === 404 &&
      isNonJson &&
      parsed.apiOrigin === 'upstream_proxy_or_unknown';
    const errorObject =
      data?.error && typeof data.error === 'object' && !Array.isArray(data.error)
        ? (data.error as Record<string, unknown>)
        : null;
    const rawCode =
      typeof errorObject?.code === 'string'
        ? errorObject.code
        : typeof data?.code === 'string'
          ? data.code
          : '';
    const safeCode = /^[A-Za-z0-9_./:-]{2,64}$/.test(rawCode) ? rawCode : null;
    const message =
      parsed.serverSafeMessageFa ||
      (isUpstreamRouteMiss
        ? `مسیر API فعال‌سازی مالک سازمان در Vercel پیدا نشد (HTTP ${parsed.httpStatus}). تنظیمات مسیر‌دهی سرور باید اصلاح شود. کد پیگیری: ${parsed.correlationId}`
        : isNonJson
          ? `پاسخ استاندارد JSON از سرویس فعال‌سازی مالک دریافت نشد (HTTP ${parsed.httpStatus}). کد پیگیری: ${parsed.correlationId}`
          : 'سرور نتوانست فعال‌سازی مالک سازمان را تکمیل کند.');
    const err = new Error(message) as Error & {
      code?: string;
      status?: number;
      correlationId?: string;
      contentType?: string | null;
      apiOrigin?: string;
    };
    err.code =
      parsed.safeErrorCode ||
      safeCode ||
      (isUpstreamRouteMiss
        ? 'API_ROUTE_NOT_FOUND'
        : isNonJson
          ? 'API_NON_JSON_RESPONSE'
          : `HTTP_${parsed.httpStatus}`);
    err.status = parsed.httpStatus;
    err.correlationId = parsed.correlationId;
    err.contentType = parsed.contentType;
    err.apiOrigin = parsed.apiOrigin;
    throw err;
  }

  return (data.result ?? {
    tenant: data.tenant,
    ownerMembership: data.ownerMembership,
    customerPortalRegistrationEnabled: Boolean(data.customerPortalRegistrationEnabled),
    idempotentReplay: Boolean(data.idempotentReplay),
  }) as V1BusinessRegistrationResultDto;
}

export async function fetchV1AnalyticsOverview(
  params?: { readonly rangeDays?: number; readonly channel?: string },
  idToken?: string | null,
): Promise<V1AnalyticsOverviewDto> {
  const qs = new URLSearchParams();
  if (params?.rangeDays) qs.set('rangeDays', String(params.rangeDays));
  if (params?.channel) qs.set('channel', params.channel);
  const res = await fetch(`/api/v1/analytics/overview${qs.toString() ? `?${qs.toString()}` : ''}`, {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت گزارش‌های تحلیلی');
  }
  return data.analytics as V1AnalyticsOverviewDto;
}

export async function bulkUpdateV1ConversationsApi(
  input: {
    readonly conversationIds: readonly string[];
    readonly status?:
      | 'open'
      | 'ai_handling'
      | 'handoff_pending'
      | 'human_assigned'
      | 'waiting_customer'
      | 'needs_human'
      | 'assigned_human'
      | 'resolved'
      | 'closed';
    readonly assignedAgentName?: string;
    readonly priority?: 'low' | 'normal' | 'medium' | 'high' | 'urgent';
  },
  idToken?: string | null,
): Promise<{ readonly updatedCount: number; readonly conversations: readonly V1ConversationServerDto[] }> {
  const res = await fetch('/api/v1/conversations/bulk', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در اعمال عملیات گروهی گفتگوها');
  }
  return {
    updatedCount: Number(data.updatedCount ?? 0),
    conversations: (data.conversations ?? []) as V1ConversationServerDto[],
  };
}

export async function bulkUpdateV1TicketsApi(
  input: {
    readonly ticketIds: readonly string[];
    readonly status?:
      | 'open'
      | 'in_progress'
      | 'waiting_on_customer'
      | 'waiting_customer'
      | 'escalated'
      | 'resolved'
      | 'closed';
    readonly priority?: 'low' | 'medium' | 'high' | 'urgent' | 'critical';
    readonly assigneeName?: string;
  },
  idToken?: string | null,
): Promise<{ readonly updatedCount: number; readonly tickets: readonly V1TicketServerDto[] }> {
  const res = await fetch('/api/v1/tickets/bulk', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در اعمال عملیات گروهی تیکت‌ها');
  }
  return {
    updatedCount: Number(data.updatedCount ?? 0),
    tickets: (data.tickets ?? []) as V1TicketServerDto[],
  };
}

export async function scanV1CrmDuplicates(
  idToken?: string | null,
): Promise<{ readonly groups: readonly V1DuplicateCustomerGroupDto[]; readonly scannedCount: number }> {
  const res = await fetch('/api/v1/customers/duplicates', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در اسکن مشتریان تکراری');
  }
  const rawGroups = Array.isArray(data.groups)
    ? data.groups
    : Array.isArray(data.duplicateGroups)
      ? data.duplicateGroups
      : [];
  const normalizedGroups: V1DuplicateCustomerGroupDto[] = rawGroups.map(
    (g: Record<string, unknown>) => ({
      key: String(g.key ?? g.matchKey ?? ''),
      matchReason: g.matchReason === 'email' ? 'email' : 'phone',
      customers: (Array.isArray(g.customers) ? g.customers : []) as V1CustomerServerDto[],
    }),
  );
  return {
    groups: normalizedGroups,
    scannedCount: Number(data.scannedCount ?? normalizedGroups.reduce((acc, g) => acc + g.customers.length, 0)),
  };
}

export async function archiveOrDeleteV1KnowledgeDocumentApi(
  documentId: string,
  mode: 'archive' | 'soft_delete' = 'archive',
  idToken?: string | null,
): Promise<{ readonly id: string; readonly status: string; readonly removedChunks: number }> {
  const res = await fetch('/api/v1/knowledge/documents/archive', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ id: documentId, mode }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بایگانی یا حذف سند دانش');
  }
  return data.result as { readonly id: string; readonly status: string; readonly removedChunks: number };
}

export interface V1KnowledgeReindexProgressDto {
  readonly documentId: string;
  readonly processed: number;
  readonly nextOffset: number;
  readonly remaining: number;
  readonly complete: boolean;
}

export async function reindexV1KnowledgeDocumentEmbeddingsApi(
  documentId: string,
  offset = 0,
  batchSize = 16,
  idToken?: string | null,
): Promise<V1KnowledgeReindexProgressDto> {
  const res = await fetch('/api/v1/knowledge/reindex', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ documentId, offset, batchSize }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بازسازی Embedding معنایی سند');
  }
  return data.progress as V1KnowledgeReindexProgressDto;
}

export interface V1KnowledgeRetrievedMatchDto {
  readonly chunk: V1KnowledgeChunkSummaryDto & {
    readonly documentCode?: string;
    readonly documentTitle?: string;
    readonly documentVersion?: string;
  };
  readonly score: number;
}

export async function retrieveV1KnowledgeApi(
  query: string,
  topK = 4,
  idToken?: string | null,
): Promise<readonly V1KnowledgeRetrievedMatchDto[]> {
  const res = await fetch('/api/v1/knowledge/retrieve', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ query, topK }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در جستجوی معنایی پایگاه دانش');
  }
  const rawMatches = Array.isArray(data.matches) ? data.matches : [];
  return rawMatches.map((m: Record<string, unknown>) => {
    const chunk = (m.chunk ?? {}) as Record<string, unknown>;
    const doc = (m.document ?? {}) as Record<string, unknown>;
    const rawScore = typeof m.similarityScore === 'number'
      ? m.similarityScore
      : typeof m.score === 'number'
        ? m.score
        : 0;
    return {
      chunk: {
        id: String(chunk.id ?? ''),
        chunkIndex: Number(chunk.chunkIndex ?? 0),
        headingContext: String(chunk.headingContext ?? ''),
        content: String(chunk.content ?? ''),
        embeddingProvider: String(chunk.embeddingProvider ?? ''),
        embeddingModel: String(chunk.embeddingModel ?? ''),
        embeddingDimension: Number(chunk.embeddingDimension ?? 0),
        documentCode: String(chunk.documentCode ?? doc.code ?? ''),
        documentTitle: String(chunk.documentTitle ?? doc.title ?? ''),
        documentVersion: String(chunk.documentVersion ?? doc.version ?? ''),
      },
      score: rawScore,
    };
  });
}

export async function fetchV1TeamInvitations(
  idToken?: string | null,
): Promise<readonly V1TeamInvitationDto[]> {
  const res = await fetch('/api/v1/team/invitations', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت دعوت‌نامه‌های تیم');
  }
  return (data.invitations ?? []) as V1TeamInvitationDto[];
}

export async function createV1TeamInvitationApi(
  input: {
    readonly email: string;
    readonly fullName: string;
    readonly roleName: V1TeamMemberDto['roleName'];
    readonly departmentFa?: string;
    readonly expiresInHours?: number;
  },
  idToken?: string | null,
): Promise<{ readonly invitation: V1TeamInvitationDto; readonly rawInviteToken: string }> {
  const res = await fetch('/api/v1/team/invitations', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در صدور دعوت‌نامه همکار');
  }
  return {
    invitation: data.invitation as V1TeamInvitationDto,
    rawInviteToken: String(data.rawInviteToken ?? ''),
  };
}

export async function revokeV1TeamInvitationApi(
  invitationId: string,
  idToken?: string | null,
): Promise<V1TeamInvitationDto> {
  const res = await fetch('/api/v1/team/invitations/revoke', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ invitationId }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در لغو دعوت‌نامه');
  }
  return data.invitation as V1TeamInvitationDto;
}

export async function acceptV1TeamInvitationApi(input: {
  readonly token: string;
  readonly email: string;
  readonly fullName?: string;
  readonly idToken?: string | null;
  readonly sandboxUid?: string;
}): Promise<{ readonly member: V1TeamMemberDto; readonly tenantId: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (input.idToken && input.idToken.trim()) {
    headers.Authorization = `Bearer ${input.idToken.trim()}`;
  } else if (isClientDevSandboxHeaderEnabled()) {
    headers['x-radmux-dev-sandbox'] = 'true';
    headers['x-radmux-sandbox-uid'] =
      input.sandboxUid?.trim() || `fb-invite-${input.email.trim().toLowerCase()}`;
    headers['x-radmux-sandbox-email'] = input.email.trim().toLowerCase();
  }
  const res = await fetch('/api/v1/team/invitations/accept', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      token: input.token,
      email: input.email,
      fullName: input.fullName,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در پذیرش دعوت‌نامه همکار');
  }
  return {
    member: data.member as V1TeamMemberDto,
    tenantId: String(data.tenantId ?? ''),
  };
}

export async function fetchV1PrivacyRequests(
  idToken?: string | null,
): Promise<readonly V1DataPrivacyRequestDto[]> {
  const res = await fetch('/api/v1/privacy/requests', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت درخواست‌های حریم خصوصی');
  }
  return (data.requests ?? []) as V1DataPrivacyRequestDto[];
}

export async function reviewV1PrivacyRequestApi(
  input: { readonly id: string; readonly status: 'completed' | 'rejected'; readonly notes?: string },
  idToken?: string | null,
): Promise<V1DataPrivacyRequestDto> {
  const res = await fetch('/api/v1/privacy/requests', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در بررسی درخواست حریم خصوصی');
  }
  return data.request as V1DataPrivacyRequestDto;
}

export async function fetchV1ChannelIntegrations(
  idToken?: string | null,
): Promise<readonly V1ChannelIntegrationDto[]> {
  const res = await fetch('/api/v1/integrations/channels', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت کانال‌های یکپارچه');
  }
  return (data.channels ?? []) as V1ChannelIntegrationDto[];
}

export async function upsertV1ChannelIntegrationApi(
  input: {
    readonly channelType: V1ChannelIntegrationType;
    readonly displayNameFa?: string;
    readonly status?: V1ChannelIntegrationDto['status'];
    readonly endpointUrl?: string;
    readonly configSummary?: string;
  },
  idToken?: string | null,
): Promise<V1ChannelIntegrationDto> {
  const res = await fetch('/api/v1/integrations/channels', {
    method: 'PUT',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ذخیره پیکربندی کانال');
  }
  return data.channel as V1ChannelIntegrationDto;
}

export async function fetchV1WebhookEndpoints(
  idToken?: string | null,
): Promise<readonly V1WebhookEndpointDto[]> {
  const res = await fetch('/api/v1/integrations/webhooks', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت وب‌هوک‌ها');
  }
  return (data.webhooks ?? []) as V1WebhookEndpointDto[];
}

export async function createV1WebhookEndpointApi(
  input: { readonly name: string; readonly targetUrl: string; readonly subscribedEvents: readonly string[] },
  idToken?: string | null,
): Promise<{ readonly webhook: V1WebhookEndpointDto; readonly signingSecret: string }> {
  const res = await fetch('/api/v1/integrations/webhooks', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ثبت وب‌هوک جدید');
  }
  return {
    webhook: data.webhook as V1WebhookEndpointDto,
    signingSecret: String(data.signingSecret ?? ''),
  };
}

export async function updateV1WebhookEndpointApi(
  input: { readonly id: string; readonly name?: string; readonly targetUrl?: string; readonly isActive?: boolean; readonly subscribedEvents?: readonly string[] },
  idToken?: string | null,
): Promise<V1WebhookEndpointDto> {
  const res = await fetch('/api/v1/integrations/webhooks', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ویرایش وب‌هوک');
  }
  return data.webhook as V1WebhookEndpointDto;
}

export async function deleteV1WebhookEndpointApi(
  id: string,
  idToken?: string | null,
): Promise<void> {
  const res = await fetch(`/api/v1/integrations/webhooks?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در حذف وب‌هوک');
  }
}

export async function testV1WebhookEndpointApi(
  endpointId: string,
  eventType = 'conversation.handoff',
  idToken?: string | null,
): Promise<V1WebhookDeliveryLogDto> {
  const res = await fetch('/api/v1/integrations/webhooks/test', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ endpointId, eventType }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در ارسال تست وب‌هوک');
  }
  return data.deliveryLog as V1WebhookDeliveryLogDto;
}

export async function rotateV1WebhookSecretApi(
  endpointId: string,
  idToken?: string | null,
): Promise<{ readonly endpoint: V1WebhookEndpointDto; readonly signingSecret: string }> {
  const res = await fetch('/api/v1/integrations/webhooks/rotate-secret', {
    method: 'POST',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ endpointId }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در چرخش کلید امضای وب‌هوک');
  }
  return {
    endpoint: data.endpoint as V1WebhookEndpointDto,
    signingSecret: String(data.signingSecret ?? ''),
  };
}

export async function fetchV1WebhookLogs(
  endpointId?: string,
  idToken?: string | null,
): Promise<readonly V1WebhookDeliveryLogDto[]> {
  const qs = endpointId ? `?endpointId=${encodeURIComponent(endpointId)}` : '';
  const res = await fetch(`/api/v1/integrations/webhooks/logs${qs}`, {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت لاگ ارسال وب‌هوک');
  }
  return (data.logs ?? []) as V1WebhookDeliveryLogDto[];
}

export async function fetchV1TenantSubscription(
  idToken?: string | null,
): Promise<V1TenantSubscriptionDto> {
  const res = await fetch('/api/v1/billing/subscription', {
    method: 'GET',
    headers: buildWorkspaceHeaders(idToken),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در دریافت وضعیت اشتراک و سهمیه');
  }
  return data.subscription as V1TenantSubscriptionDto;
}

export async function updateV1TenantSubscriptionApi(
  planCode: 'starter' | 'growth' | 'enterprise',
  idToken?: string | null,
): Promise<V1TenantSubscriptionDto> {
  const res = await fetch('/api/v1/billing/subscription', {
    method: 'PATCH',
    headers: buildWorkspaceHeaders(idToken),
    body: JSON.stringify({ planCode }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || 'خطا در تغییر پلن اشتراک');
  }
  return data.subscription as V1TenantSubscriptionDto;
}

export async function exportV1CustomerPortalData(
  options?: PortalCallerSessionOptions,
): Promise<Record<string, unknown>> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly exportData?: Record<string, unknown>;
  }>({
    url: '/api/v1/portal/account/export',
    method: 'GET',
    options,
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'GET /api/v1/portal/account/export',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در استخراج فایل داده‌های شخصی.',
  });
  return (data.exportData ?? data) as Record<string, unknown>;
}

export async function requestV1CustomerPortalDeletion(
  reason: string,
  options?: PortalCallerSessionOptions,
): Promise<V1DataPrivacyRequestDto> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly request: V1DataPrivacyRequestDto;
  }>({
    url: '/api/v1/portal/account/deletion-request',
    method: 'POST',
    options,
    body: { reason },
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/account/deletion-request',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در ثبت درخواست حذف حساب.',
  });
  return data.request;
}

export async function requestV1PortalVoiceLiveToken(
  sessionId?: string | null,
  options?: PortalCallerSessionOptions,
): Promise<V1VoiceLiveTokenDto> {
  const data = await fetchCustomerPortalJson<{
    readonly ok: true;
    readonly liveToken?: V1VoiceLiveTokenDto;
  }>({
    url: '/api/v1/portal/voice/live-token',
    method: 'POST',
    options,
    body: { sessionId: sessionId ?? null },
    stage: 'CUSTOMER_SESSION_ESTABLISH',
    operation: 'POST /api/v1/portal/voice/live-token',
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'خطا در دریافت توکن تماس صوتی زنده.',
  });
  return (data.liveToken ?? data) as V1VoiceLiveTokenDto;
}

export interface V1RealtimeStreamEvent {
  readonly id?: string;
  readonly event: string;
  readonly data: Record<string, unknown>;
}

export function subscribeV1RealtimeStream(params: {
  readonly scope: 'operator' | 'portal';
  readonly idToken?: string | null;
  readonly portalOptions?: PortalCallerSessionOptions;
  readonly onEvent: (ev: V1RealtimeStreamEvent) => void;
  readonly onStatusChange?: (status: 'connecting' | 'connected' | 'disconnected') => void;
}): () => void {
  let stopped = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let finishRetryWait: (() => void) | null = null;
  let lastEventId: string | null = null;
  let retryDelayMs = 1_000;
  let serverRetryDelayMs: number | null = null;
  const seenEventIds = new Set<string>();

  const headers: Record<string, string> =
    params.scope === 'portal'
      ? buildCustomerPortalHeaders(params.portalOptions)
      : buildWorkspaceHeaders(params.idToken);
  delete headers['Content-Type'];
  headers.Accept = 'text/event-stream';

  const url =
    params.scope === 'portal'
      ? `/api/v1/events/stream?scope=portal${params.portalOptions?.tenantSlug ? `&tenantSlug=${encodeURIComponent(params.portalOptions.tenantSlug)}` : ''}`
      : '/api/v1/events/stream';

  const waitBeforeReconnect = (delayMs: number) =>
    new Promise<void>((resolve) => {
      finishRetryWait = resolve;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        finishRetryWait = null;
        resolve();
      }, delayMs);
    });

  const runStream = async () => {
    while (!stopped) {
      params.onStatusChange?.('connecting');
      const controller = new AbortController();
      activeController = controller;

      try {
        const requestHeaders = { ...headers };
        if (lastEventId) requestHeaders['Last-Event-ID'] = lastEventId;
        const response = await fetch(url, {
          method: 'GET',
          headers: requestHeaders,
          signal: controller.signal,
          cache: 'no-store',
        });

        if (!response.ok || !response.body) {
          // Authentication, authorization and route errors do not improve by retrying.
          if ([400, 401, 403, 404, 405].includes(response.status)) break;
          throw new Error(`SSE stream unavailable (HTTP ${response.status})`);
        }

        params.onStatusChange?.('connected');
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        try {
          while (!stopped) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split(/\r?\n\r?\n/);
            buffer = blocks.pop() ?? '';

            for (const block of blocks) {
              if (!block.trim()) continue;
              let eventName = 'message';
              let eventId: string | undefined;
              const dataLines: string[] = [];

              for (const line of block.split(/\r?\n/)) {
                if (!line || line.startsWith(':')) continue;
                if (line.startsWith('event:')) eventName = line.slice(6).trim();
                else if (line.startsWith('id:')) {
                  const candidate = line.slice(3).trim();
                  if (!candidate.includes('\0')) eventId = candidate;
                } else if (line.startsWith('retry:')) {
                  const candidate = Number.parseInt(line.slice(6).trim(), 10);
                  if (Number.isFinite(candidate) && candidate > 0) {
                    serverRetryDelayMs = Math.max(250, Math.min(30_000, candidate));
                  }
                } else if (line.startsWith('data:')) {
                  dataLines.push(line.slice(5).replace(/^ /, ''));
                }
              }

              if (eventId) lastEventId = eventId;
              if (dataLines.length === 0) continue;
              if (eventId && seenEventIds.has(eventId)) continue;
              if (eventId) {
                seenEventIds.add(eventId);
                if (seenEventIds.size > 500) {
                  const oldest = seenEventIds.values().next().value;
                  if (oldest) seenEventIds.delete(oldest);
                }
              }

              try {
                const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
                try {
                  params.onEvent({ id: eventId, event: eventName, data: parsed });
                } catch {
                  // A UI callback must not terminate the shared event stream.
                }
              } catch {
                // Ignore non-JSON frames while retaining the Last-Event-ID cursor.
              }
            }
          }
        } finally {
          try {
            await reader.cancel();
          } catch {
            // The server may already have ended the response.
          }
          reader.releaseLock();
        }
      } catch {
        // An aborted request is expected during cleanup; other failures reconnect.
      } finally {
        activeController = null;
        if (!stopped) params.onStatusChange?.('disconnected');
      }

      if (stopped) break;
      const requestedDelay = serverRetryDelayMs;
      serverRetryDelayMs = null;
      await waitBeforeReconnect(requestedDelay ?? retryDelayMs);
      retryDelayMs = requestedDelay ?? Math.min(15_000, retryDelayMs * 2);
    }
    if (!stopped) params.onStatusChange?.('disconnected');
  };

  void runStream();

  return () => {
    stopped = true;
    activeController?.abort();
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    finishRetryWait?.();
    finishRetryWait = null;
  };
}
