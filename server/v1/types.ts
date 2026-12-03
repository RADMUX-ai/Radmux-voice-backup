/**
 * RADMUX V1 Operational Domain Contracts (Server & API Layer)
 */

import type { CanonicalPermissionKey } from '../types/foundation.ts';

export type PermissionKey = CanonicalPermissionKey;
export type SystemRoleName =
  | 'tenant_owner'
  | 'tenant_admin'
  | 'sales_manager'
  | 'operations_manager'
  | 'support_agent'
  | 'sales_agent'
  | 'ai_supervisor'
  | 'marketer'
  | 'viewer';

export type CustomerSegment =
  | 'fleet_enterprise'
  | 'owner_operator'
  | 'dealer_partner'
  | 'prospect'
  | 'general';

export type CustomerLeadStage =
  | 'new_lead'
  | 'qualified'
  | 'proforma_issued'
  | 'financially_approved'
  | 'after_sales';

export interface V1CustomerPortalAccountSummary {
  readonly portalAccountId: string;
  readonly status: 'active' | 'suspended' | 'deletion_requested' | 'pending_verification';
  readonly emailVerified: boolean;
  readonly registeredAt: string;
  readonly lastLoginAt: string | null;
  readonly lastSeenAt: string | null;
  readonly privacyConsent: boolean;
  readonly recordingConsent: boolean;
  readonly aiConversationStorage: boolean;
  readonly voiceTranscriptStorage: boolean;
}

export interface V1CustomerRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly externalRef: string | null;
  readonly fullName: string;
  readonly companyName: string;
  readonly phone: string;
  readonly email: string;
  readonly city: string;
  readonly segment: CustomerSegment;
  readonly leadStage: CustomerLeadStage;
  readonly interestedProduct: string;
  readonly tags: readonly string[];
  readonly notesSummary: string;
  readonly openTicketsCount?: number;
  readonly totalConversationsCount?: number;
  readonly voiceSessionsCount?: number;
  readonly portalAccount?: V1CustomerPortalAccountSummary | null;
  readonly lastInteractionAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type V1CustomerMemorySourceType =
  | 'customer_stated'
  | 'staff_entered'
  | 'agent_inferred'
  | 'system_derived';

export type V1CustomerMemoryVerificationStatus =
  | 'unverified'
  | 'customer_confirmed'
  | 'staff_verified';

export type V1CustomerMemoryApprovalState =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'revoked';

export type V1CustomerMemorySensitivity = 'normal' | 'sensitive' | 'restricted';

export interface V1CustomerMemoryRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly memoryType: 'fact' | 'preference' | 'intent' | 'summary';
  readonly content: string;
  readonly confidence: number;
  readonly sourceConversationId?: string | null;
  readonly sourceMessageId?: string | null;
  readonly sourceType: V1CustomerMemorySourceType;
  readonly verificationStatus: V1CustomerMemoryVerificationStatus;
  readonly approvalState: V1CustomerMemoryApprovalState;
  readonly sensitivity: V1CustomerMemorySensitivity;
  readonly approvedByUserId?: string | null;
  /** Portal account actor on a customer-authenticated confirmation/revocation event. */
  readonly reviewedByPortalAccountId?: string | null;
  readonly decisionReason?: string | null;
  readonly approvedAt?: string | null;
  readonly expiresAt?: string | null;
  readonly isActive: boolean;
  readonly createdByUserId?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type V1ConversationChannel =
  | 'web_chat'
  | 'voice_live'
  | 'whatsapp'
  | 'phone_inbound'
  | 'customer_portal'
  | 'website_widget';

export type V1ConversationStatus =
  | 'open'
  | 'ai_handling'
  | 'handoff_pending'
  | 'human_assigned'
  | 'waiting_customer'
  | 'resolved'
  | 'closed';

export type V1Priority = 'low' | 'medium' | 'high' | 'urgent';

export interface V1CitationProvenance {
  /** The source's own publication/capture date; null means it was not recorded. */
  readonly sourceCapturedAt: string | null;
  readonly sourceKind: string | null;
  readonly sourceVersion: string | null;
  readonly repositoryLatestVersion: string | null;
  readonly sourceFreshnessPolicy: string | null;
  readonly sourceFactValidation: string | null;
  readonly publicationScope: 'customer_facing_reference' | 'historical_only';
  /** Safe authorization basis used by server-side dated-commercial disclosure checks. */
  readonly publicationAuthorizationBasis?: string | null;
  readonly reingestionRequired: boolean;
}

export interface V1CitationItem {
  readonly sourceCode: string;
  readonly sourceTitle: string;
  readonly excerpt: string;
  readonly documentId?: string;
  readonly chunkId?: string;
  readonly similarityScore?: number;
  /** Source lineage for both text and Gemini Live grounding. */
  readonly sourceProvenance?: V1CitationProvenance;
}

export interface V1MessageRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly senderType: 'customer' | 'ai_assistant' | 'human_agent' | 'system_note';
  readonly senderName: string;
  readonly body: string;
  readonly isInternalNote: boolean;
  readonly confidence: number | null;
  readonly citations: readonly V1CitationItem[];
  readonly createdAt: string;
}

export interface V1ConversationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly customerCompany: string;
  readonly customerPhone: string;
  readonly customerEmail?: string;
  readonly subject: string;
  readonly channel: V1ConversationChannel;
  readonly status: V1ConversationStatus;
  readonly priority: V1Priority;
  readonly assignedAgentName: string;
  readonly aiHandled: boolean;
  readonly aiConfidence: number | null;
  readonly handoffReason: string | null;
  readonly unreadCount: number;
  readonly tags: readonly string[];
  readonly lastMessagePreview: string;
  readonly lastMessageAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: readonly V1MessageRecord[];
}

export type V1TicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_on_customer'
  | 'waiting_on_ai'
  | 'escalated'
  | 'resolved'
  | 'closed';

export type V1TicketCategory =
  | 'sales_proforma'
  | 'warranty_service'
  | 'spare_parts'
  | 'leasing_finance'
  | 'technical_escalation'
  | 'general_inquiry';

export interface V1TicketEventRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly ticketId: string;
  readonly actorName: string;
  readonly eventType:
    | 'created'
    | 'status_changed'
    | 'priority_changed'
    | 'assigned'
    | 'internal_comment'
    | 'public_reply'
    | 'customer_reply'
    | 'resolved';
  readonly fromStatus?: V1TicketStatus;
  readonly toStatus?: V1TicketStatus;
  readonly commentBody?: string;
  readonly createdAt: string;
}

export interface V1TicketRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly ticketCode: string;
  readonly title: string;
  readonly description: string;
  readonly category: V1TicketCategory;
  readonly priority: V1Priority;
  readonly status: V1TicketStatus;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly linkedConversationId: string | null;
  readonly assigneeName: string;
  readonly slaDueAt: string;
  readonly resolutionSummary: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly events: readonly V1TicketEventRecord[];
}

export type V1KnowledgeDocumentCategory =
  | 'vehicle_catalog'
  | 'parts_catalog'
  | 'price_policy'
  | 'sales_campaign'
  | 'warranty_terms'
  | 'website_page'
  | 'general';

export type V1KnowledgeFileType = 'PDF' | 'DOCX' | 'CSV' | 'TXT' | 'MD';

export type V1KnowledgeDocumentStatus =
  | 'draft'
  | 'processing'
  | 'published'
  | 'failed'
  | 'archived';

export type V1KnowledgeApprovalState =
  | 'draft'
  | 'approved'
  | 'published'
  | 'rejected'
  | 'archived';

export type V1EmbeddingProviderId = 'gemini_embedding_2' | 'deterministic_hybrid_64d';

export interface V1KnowledgeReindexProgress {
  readonly documentId: string;
  readonly processed: number;
  readonly nextOffset: number;
  readonly remaining: number;
  readonly complete: boolean;
}

export interface V1KnowledgeChunkRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly documentId: string;
  readonly documentCode: string;
  readonly documentTitle: string;
  readonly documentVersion: string;
  readonly chunkIndex: number;
  readonly headingContext: string;
  readonly content: string;
  readonly normalizedContent: string;
  readonly tokenEstimate: number;
  readonly checksumSha256: string;
  readonly embedding: readonly number[];
  readonly semanticEmbedding?: readonly number[] | null;
  readonly semanticEmbeddingModel?: string | null;
  /** Server-authored per-chunk publication and freshness metadata. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly embeddingProvider: V1EmbeddingProviderId;
  readonly embeddingModel: string;
  readonly embeddingDimension: number;
  readonly createdAt: string;
}

export interface V1KnowledgeDocumentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly code: string;
  readonly title: string;
  readonly category: V1KnowledgeDocumentCategory;
  readonly fileType: V1KnowledgeFileType;
  readonly fileSizeBytes: number;
  readonly storagePath: string | null;
  readonly version: string;
  readonly status: V1KnowledgeDocumentStatus;
  readonly approvalState: V1KnowledgeApprovalState;
  readonly checksumSha256: string;
  readonly normalizedContent: string;
  readonly summary: string;
  readonly chunkCount: number;
  readonly embeddingProvider: V1EmbeddingProviderId;
  readonly embeddingModel: string;
  readonly embeddingDimension: number;
  readonly semanticEmbeddingModel?: string | null;
  readonly semanticEmbeddingDimension?: number | null;
  readonly semanticEmbeddingCount?: number;
  readonly authoritativeFor: readonly string[];
  readonly errorMessage: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface V1AssistantConfigRecord {
  readonly tenantId: string;
  readonly assistantName: string;
  readonly personaInstructions: string;
  readonly tone: 'formal_technical' | 'consultative_sales' | 'empathetic_support';
  readonly primaryLanguage: 'fa-IR';
  readonly textModel: string;
  readonly embeddingModel: string;
  readonly voiceModel: string;
  readonly confidenceThreshold: number;
  readonly strictGroundingOnly: boolean;
  readonly priceDisclosureGuardrail: boolean;
  readonly promptInjectionShield: boolean;
  readonly autoCreateTicketOnHandoff: boolean;
  readonly fallbackMessage: string;
  readonly escalationTriggers: readonly string[];
  readonly updatedAt: string;
}

export type V1AiProviderMode =
  | 'gemini_live_api'
  | 'deterministic_grounded_policy'
  | 'deterministic_fallback'
  | 'policy_guardrail'
  | 'prompt_injection_shield';

export interface V1AiRunRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly conversationId: string | null;
  readonly queryText: string;
  readonly normalizedQuery: string;
  readonly modelUsed: string;
  readonly providerMode: V1AiProviderMode;
  readonly confidence: number | null;
  readonly retrievalSimilarityScore?: number | null;
  readonly groundingStatus?: 'grounded' | 'abstained' | 'unverified';
  readonly executedTools?: readonly string[];
  readonly abstained: boolean;
  readonly handoffTriggered: boolean;
  readonly handoffReason: string | null;
  readonly promptInjectionDetected: boolean;
  readonly responseText: string;
  readonly citations: readonly V1CitationItem[];
  readonly createdTicketId: string | null;
  readonly latencyMs: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly providerError?: string | null;
  readonly createdAt: string;
}

export interface V1WidgetInstallationRecord {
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

/** Sanitized widget installation returned to public website visitors (no tenantId/allowedDomains). */
export interface V1PublicWidgetInstallationDto {
  readonly id: string;
  readonly publicWidgetKey: string;
  readonly widgetTitle: string;
  readonly welcomeMessage: string;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly position: 'bottom-left' | 'bottom-right';
  readonly enableVoiceBeta: boolean;
  readonly enableProactiveGreeting: boolean;
}

export type V1WidgetSessionStatus = 'active' | 'revoked' | 'expired';

/** Stored record: persists ONLY sessionTokenHash (never raw sessionToken). */
export interface V1WidgetSessionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly widgetInstallationId: string;
  readonly sessionTokenHash: string;
  readonly status: V1WidgetSessionStatus;
  readonly revokedAt: string | null;
  readonly visitorName: string;
  readonly visitorPhone: string;
  readonly visitorEmail: string;
  readonly originDomain: string;
  readonly conversationId: string;
  readonly messageCount: number;
  readonly windowMessageCount: number;
  readonly lastMessageWindowStart: string;
  readonly clientIpHash: string | null;
  readonly expiresAt: string;
  readonly lastActiveAt: string;
  readonly createdAt: string;
}

/** Returned ONLY once on session creation. */
export interface V1CreatedWidgetSessionDto {
  readonly id: string;
  readonly widgetInstallationId: string;
  readonly sessionToken: string;
  readonly visitorName: string;
  readonly originDomain: string;
  readonly conversationId: string;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface V1PublicWidgetMessageDto {
  readonly id: string;
  readonly senderType: 'customer' | 'ai_assistant' | 'human_agent';
  readonly senderName: string;
  readonly body: string;
  readonly confidence: number | null;
  readonly citations: readonly V1CitationItem[];
  readonly createdAt: string;
}

export interface V1PublicWidgetConversationDto {
  readonly id: string;
  readonly status: V1ConversationStatus;
  readonly handoffTriggered: boolean;
  readonly messages: readonly V1PublicWidgetMessageDto[];
}

export interface V1VoiceTurnEntry {
  readonly id: string;
  readonly speaker: 'customer' | 'ai_voice' | 'human_supervisor';
  readonly speakerLabel: string;
  readonly text: string;
  readonly timestamp: string;
  readonly confidence?: number | null;
  readonly citations?: readonly V1CitationItem[];
  readonly audioBase64Wav?: string | null;
  readonly interrupted?: boolean;
}

export type V1VoiceConnectionMode =
  | 'live_webrtc'
  | 'live_ephemeral_session'
  | 'live_server_relay'
  | 'partial_text_relay'
  | 'unconfigured';

export type V1VoiceImplementationStatus = 'LIVE' | 'PARTIAL' | 'UNCONFIGURED';

export interface V1VoiceSessionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId?: string | null;
  readonly portalAccountId?: string | null;
  readonly firebaseUid?: string | null;
  readonly conversationId: string | null;
  readonly customerName: string;
  readonly customerPhone: string;
  readonly direction: 'inbound' | 'outbound' | 'web_rtc';
  readonly status: 'active' | 'handoff_queued' | 'completed' | 'failed';
  readonly modelUsed: string;
  readonly connectionMode: V1VoiceConnectionMode;
  readonly implementationStatus: V1VoiceImplementationStatus;
  readonly ephemeralTokenSupported: boolean;
  readonly diagnosticReasonFa: string;
  readonly turnCount: number;
  readonly durationSeconds: number;
  readonly transcript: readonly V1VoiceTurnEntry[];
  readonly detectedEntities: readonly string[];
  readonly groundedCitations: readonly V1CitationItem[];
  readonly audioOutputBase64Wav?: string | null;
  readonly audioMimeType?: string | null;
  readonly transcriptRedactedByConsent?: boolean;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface V1CustomerClaimInvitationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly claimTokenHash: string;
  readonly invitedEmail: string | null;
  readonly status: 'pending' | 'redeemed' | 'expired' | 'revoked';
  readonly redeemedByFirebaseUid: string | null;
  readonly redeemedAt: string | null;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface V1TeamMemberRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly fullName: string;
  readonly email: string;
  readonly roleName: SystemRoleName;
  readonly roleTitleFa: string;
  readonly departmentFa: string;
  readonly status: 'active' | 'invited' | 'suspended';
  readonly permissions: readonly PermissionKey[];
  readonly activeConversations: number;
  readonly lastActiveAt: string;
}

export interface V1WorkspaceSettingsRecord {
  readonly tenantId: string;
  readonly tenantSlug: string;
  readonly displayNameFa: string;
  readonly legalNameFa: string;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly primaryDomain: string;
  readonly customerPortalRegistrationEnabled: boolean;
  readonly updatedAt: string;
}

export interface V1DashboardMetricsSnapshot {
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
  readonly recentActivity: readonly {
    readonly id: string;
    readonly type: 'conversation' | 'ticket' | 'knowledge' | 'handoff' | 'voice';
    readonly title: string;
    readonly subtitle: string;
    readonly timestamp: string;
  }[];
}

export interface V1CallerContext {
  readonly tenantId: string;
  readonly appUserId: string;
  readonly firebaseUid: string;
  readonly firebaseIdToken?: string;
  readonly email: string | null;
  readonly displayName: string;
  readonly roleName: SystemRoleName;
  readonly permissions: readonly PermissionKey[];
  readonly isSandboxMode: boolean;
}

// ----------------------------------------------------------------------------
// 11. Customer Portal, Notifications, Prompt Versions & Product Health Matrix
// ----------------------------------------------------------------------------

export interface V1CustomerPortalAccountRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly appUserId: string | null;
  readonly firebaseUid: string;
  readonly email: string;
  readonly phone: string;
  readonly fullName: string;
  readonly companyName: string;
  readonly status: 'active' | 'suspended' | 'deletion_requested' | 'pending_verification';
  readonly locale: string;
  readonly preferredLanguage: 'fa-IR';
  readonly timezone: string;
  readonly notificationPreferences: {
    readonly emailReplies: boolean;
    readonly inAppReplies: boolean;
    readonly ticketStatusUpdates: boolean;
    readonly emailAlerts: boolean;
    readonly smsAlerts: boolean;
    readonly inAppAlerts: boolean;
  };
  readonly consentPreferences: {
    readonly aiConversationStorage: boolean;
    readonly voiceTranscriptStorage: boolean;
    readonly marketingFollowup: boolean;
  };
  readonly recordingConsent: boolean;
  readonly privacyConsent: boolean;
  readonly emailVerified?: boolean;
  readonly consentVersion?: string;
  readonly consentUpdatedAt?: string | null;
  readonly consentRevokedAt?: string | null;
  readonly consentSource?: string | null;
  readonly deletionRequestedAt: string | null;
  readonly lastSeenAt: string;
  readonly lastLoginAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface V1CustomerPortalCallerContext {
  readonly tenantId: string;
  readonly customerId: string;
  readonly portalAccountId: string;
  readonly firebaseUid: string;
  readonly firebaseIdToken?: string;
  readonly email: string;
  readonly phone: string;
  readonly fullName: string;
  readonly companyName?: string;
  /** true only after the caller was verified by Firebase or an explicitly gated non-production sandbox */
  readonly emailVerified: boolean;
  readonly isSandboxMode: boolean;
}

export interface V1CustomerPortalOverviewDto {
  readonly account: V1CustomerPortalAccountRecord;
  readonly customer: V1CustomerRecord;
  readonly tenantDisplayNameFa: string;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly tenantBranding: {
    readonly tenantId: string;
    readonly tenantSlug: string;
    readonly displayNameFa: string;
    readonly supportPhone: string;
    readonly supportEmail: string;
    readonly workingHoursFa: string;
  };
  readonly stats: {
    readonly activeConversationsCount: number;
    readonly openConversationsCount: number;
    readonly totalConversationsCount: number;
    readonly openTicketsCount: number;
    readonly resolvedTicketsCount: number;
    readonly totalTicketsCount: number;
    readonly unreadNotificationsCount: number;
    readonly voiceSessionsCount: number;
  };
  readonly recentConversations: readonly V1ConversationRecord[];
  readonly recentTickets: readonly V1TicketRecord[];
  readonly unreadNotifications: readonly V1NotificationRecord[];
}

export interface V1NotificationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly recipientScope: 'operator' | 'customer';
  readonly recipientType?: 'operator' | 'customer_portal';
  readonly recipientAppUserId: string | null;
  readonly recipientUserId?: string | null;
  readonly recipientCustomerId: string | null;
  readonly category:
    | 'handoff'
    | 'human_reply'
    | 'conversation_reply'
    | 'ticket_update'
    | 'knowledge_review'
    | 'security'
    | 'system';
  readonly severity: 'info' | 'warning' | 'urgent' | 'success';
  readonly title: string;
  readonly body: string;
  readonly actionUrl?: string | null;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
  readonly isRead: boolean;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface V1AssistantPromptVersionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly versionNumber: number;
  readonly versionLabel: string;
  readonly assistantName: string;
  readonly personaInstructions: string;
  readonly tone: V1AssistantConfigRecord['tone'];
  readonly confidenceThreshold: number;
  readonly strictGroundingOnly: boolean;
  readonly priceDisclosureGuardrail: boolean;
  readonly promptInjectionShield: boolean;
  readonly autoCreateTicketOnHandoff: boolean;
  readonly fallbackMessage: string;
  readonly escalationTriggers: readonly string[];
  readonly changeNote: string;
  readonly createdByName: string;
  readonly createdAt: string;
}

export type V1ProductCapabilityStatus =
  | 'LIVE'
  | 'PARTIAL'
  | 'DEMO'
  | 'BLOCKED'
  | 'NOT_BUILT';

export type V1CapabilityLayerState =
  | 'VERIFIED'
  | 'SANDBOX_ONLY'
  | 'PARTIAL'
  | 'BLOCKED'
  | 'NOT_APPLICABLE';

export interface V1ProductCapabilityEvidence {
  readonly uiStatus: V1CapabilityLayerState;
  readonly apiStatus: V1CapabilityLayerState;
  readonly databaseStatus: V1CapabilityLayerState;
  readonly authRlsStatus: V1CapabilityLayerState;
  readonly storageStatus: V1CapabilityLayerState;
  readonly providerStatus: V1CapabilityLayerState;
  readonly workerStatus: V1CapabilityLayerState;
  readonly deploymentStatus: V1CapabilityLayerState;
  readonly lastVerificationTest: string;
  readonly knownLimitationsFa: readonly string[];
  readonly blockersFa: readonly string[];
  readonly relatedFiles: readonly string[];
  readonly relatedTests: readonly string[];
}

export interface V1ProductHealthCapabilityItem {
  readonly id: string;
  readonly capabilityId: string;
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
  readonly completionPercent: number;
  readonly missingDependencies: readonly string[];
  readonly nextActionFa: string;
  readonly application: 'business_admin' | 'customer_portal' | 'shared_platform';
  readonly categoryFa: string;
  readonly titleFa: string;
  readonly status: V1ProductCapabilityStatus;
  readonly summaryFa: string;
  readonly verificationEvidence: string;
  readonly missingDependency: string | null;
  readonly nextEngineeringActionFa: string;
  readonly evidence: V1ProductCapabilityEvidence;
}

export interface V1ProductHealthReadinessMatrix {
  readonly generatedAt: string;
  readonly tenantId: string;
  readonly runtimeMode: 'live_supabase' | 'sandbox_memory';
  readonly overallReadinessPercent: number;
  readonly counts: {
    readonly live: number;
    readonly partial: number;
    readonly demo: number;
    readonly blocked: number;
    readonly notBuilt: number;
    readonly total: number;
  };
  readonly summaryCounts: Record<V1ProductCapabilityStatus, number>;
  readonly capabilities: readonly V1ProductHealthCapabilityItem[];
  readonly modules: readonly V1ProductHealthCapabilityItem[];
}

// ----------------------------------------------------------------------------
// 12. Multi-Tenant Provisioning, Invitations, Analytics, Webhooks, Billing & Privacy
// ----------------------------------------------------------------------------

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

export interface V1BusinessRegistrationResult {
  readonly tenant: V1TenantSummaryDto;
  readonly ownerMembership: {
    readonly appUserId: string;
    readonly email: string;
    readonly displayName: string;
    readonly roleSlug: 'tenant_owner';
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

export interface V1TeamInvitationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly email: string;
  readonly fullName: string;
  readonly roleName: SystemRoleName;
  readonly departmentFa: string;
  readonly status: 'pending' | 'accepted' | 'revoked' | 'expired';
  readonly invitedByName: string;
  readonly acceptedByUserId: string | null;
  readonly acceptedAt: string | null;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface V1DataPrivacyRequestRecord {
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

export interface V1ChannelIntegrationRecord {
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

export interface V1WebhookEndpointRecord {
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

export interface V1WebhookDeliveryLogRecord {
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

export interface V1TenantSubscriptionRecord {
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

export interface V1CustomerDataExportDto {
  readonly exportedAt: string;
  readonly tenant: V1PublicTenantBrandingDto;
  readonly account: V1CustomerPortalAccountRecord;
  readonly customer: V1CustomerRecord;
  readonly conversations: readonly V1ConversationRecord[];
  readonly tickets: readonly V1TicketRecord[];
  readonly voiceSessions: readonly V1VoiceSessionRecord[];
  readonly notifications: readonly V1NotificationRecord[];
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
