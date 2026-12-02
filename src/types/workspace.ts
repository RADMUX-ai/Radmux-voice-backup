import type {
  CompleteIdentityHandshakeResult,
  IdentityHandshakeStepRecord,
  IdentityMeSuccessPayload,
} from '../auth/identity-bootstrap.ts';
import type {
  FirebaseLiveProviderProbeResult,
  FirebaseSignInAttemptResult,
} from '../lib/firebase/client.ts';
import type { SupabaseRlsProbeResult } from '../lib/supabase/client.ts';

export type WorkspaceSurfaceMode = 'operator_workspace' | 'customer_portal';

export type OperatorNavKey =
  | 'overview'
  | 'conversations'
  | 'customers'
  | 'tickets'
  | 'knowledge'
  | 'assistant'
  | 'channels'
  | 'widget'
  | 'voice'
  | 'team'
  | 'analytics'
  | 'integrations'
  | 'settings'
  | 'health'
  | 'identity';

export type CustomerPortalNavKey =
  | 'chat'
  | 'home'
  | 'ai_chat'
  | 'voice'
  | 'conversations'
  | 'tickets'
  | 'notifications'
  | 'profile';

export type WorkspaceDataOrigin = 'live_empty_or_pending' | 'dev_sample_fixtures';

export type DateRangePreset = 'today' | '7d' | '30d' | 'quarter';

export type ConversationFolderFilter =
  | 'all'
  | 'open'
  | 'unread'
  | 'assigned_to_me'
  | 'unassigned'
  | 'resolved';

export type ConversationPriority = 'low' | 'normal' | 'high' | 'urgent';

export type ConversationChannel = 'web_chat' | 'voice_call' | 'portal_ticket';

export interface SourceCitationReference {
  sourceId: string;
  documentTitle: string;
  versionLabel: string;
  chunkRef: string;
  approvalStatus: 'published' | 'pending_review';
  excerptFa: string;
}

export interface ConversationMessageItem {
  id: string;
  senderType: 'customer' | 'ai_assistant' | 'human_operator' | 'internal_note';
  senderNameFa: string;
  createdAtFa: string;
  createdAtIso: string;
  bodyFa: string;
  isVoiceTranscript?: boolean;
  voiceDurationSec?: number;
  decisionType?: 'answer' | 'clarify' | 'abstain' | 'handoff';
  confidenceBand?: 'high' | 'medium' | 'low';
  citations?: readonly SourceCitationReference[];
}

export interface SupportConversationRecord {
  id: string;
  code: string;
  customerId: string;
  customerNameFa: string;
  customerCompanyFa: string;
  customerPhone: string;
  customerEmail: string;
  subjectFa: string;
  channel: ConversationChannel;
  status: 'open' | 'waiting_customer' | 'escalated' | 'resolved';
  priority: ConversationPriority;
  unreadCount: number;
  assignedToMe: boolean;
  assignedOperatorFa: string | null;
  lastActivityFa: string;
  lastMessagePreviewFa: string;
  vehicleInterestFa: string;
  relatedTicketIds: readonly string[];
  tagsFa: readonly string[];
  messages: readonly ConversationMessageItem[];
}

export type CustomerLifecycleStatus =
  | 'lead'
  | 'active_buyer'
  | 'fleet_account'
  | 'after_sales'
  | 'inactive';

export interface CustomerMemoryRecord {
  id: string;
  category: 'short_term' | 'episodic_summary' | 'structured_fact';
  labelFa: string;
  valueFa: string;
  verificationStatus: 'verified' | 'unverified';
  provenance: string;
  updatedAtFa: string;
}

export interface CustomerActivityEvent {
  id: string;
  type: 'conversation' | 'voice_call' | 'ticket' | 'note';
  titleFa: string;
  summaryFa: string;
  timestampFa: string;
  actorFa: string;
  isInternalOnly: boolean;
}

export interface CustomerCrmRecord {
  id: string;
  code: string;
  fullNameFa: string;
  organizationFa: string;
  phone: string;
  email: string;
  cityFa: string;
  lifecycleStatus: CustomerLifecycleStatus;
  assignedOwnerFa: string;
  tagsFa: readonly string[];
  totalConversations: number;
  openTicketsCount: number;
  lastInteractionFa: string;
  interestedProductsFa: readonly string[];
  publicSummaryFa: string;
  internalOperatorNotesFa: readonly {
    id: string;
    authorFa: string;
    createdAtFa: string;
    bodyFa: string;
  }[];
  memories: readonly CustomerMemoryRecord[];
  timeline: readonly CustomerActivityEvent[];
}

export type TicketLifecycleStatus =
  | 'new'
  | 'open'
  | 'in_progress'
  | 'waiting_customer'
  | 'escalated'
  | 'resolved'
  | 'closed';

export interface TicketHistoryEntry {
  id: string;
  timestampFa: string;
  actorFa: string;
  actionFa: string;
  visibility: 'public' | 'internal';
}

export interface SupportTicketRecord {
  id: string;
  code: string;
  titleFa: string;
  descriptionFa: string;
  customerId: string;
  customerNameFa: string;
  customerCompanyFa: string;
  priority: ConversationPriority;
  status: TicketLifecycleStatus;
  assignedAgentFa: string | null;
  createdAtFa: string;
  updatedAtFa: string;
  dueDateFa: string;
  relatedConversationCode: string;
  categoryFa: string;
  history: readonly TicketHistoryEntry[];
}

export type KnowledgeDocumentStatus =
  | 'uploaded'
  | 'pending_processing'
  | 'processing'
  | 'indexed'
  | 'needs_review'
  | 'failed'
  | 'archived';

export type KnowledgeCategory =
  | 'all'
  | 'vehicle_catalog'
  | 'sales_circular'
  | 'parts_warranty'
  | 'company_brochure'
  | 'website_corpus';

export interface KnowledgeDocumentRecord {
  id: string;
  sourceId: string;
  titleFa: string;
  fileName: string;
  category: Exclude<KnowledgeCategory, 'all'>;
  categoryLabelFa: string;
  version: string;
  status: KnowledgeDocumentStatus;
  approvalState: 'published' | 'pending_human_review' | 'blocked_conflict' | 'rejected' | 'archived';
  customerEligible: boolean;
  fileType: 'PDF' | 'DOCX' | 'MD' | 'JSON' | 'CSV';
  fileSizeLabel: string;
  chunksCount: number;
  semanticEmbeddingModel?: string | null;
  semanticEmbeddingCount?: number;
  embeddingStatusFa: string;
  updatedAtFa: string;
  sha256Preview: string;
  provenanceFa: string;
  limitationsFa: readonly string[];
  sampleChunksFa: readonly {
    chunkId: string;
    headingFa: string;
    contentFa: string;
  }[];
}

export type VoiceConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'reconnecting'
  | 'finished'
  | 'failed';

export type MicrophonePermissionState =
  | 'prompt'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unsupported';

export interface VoiceTranscriptSegment {
  id: string;
  speaker: 'customer' | 'assistant' | 'system';
  speakerLabelFa: string;
  timestampFa: string;
  textFa: string;
  citationRef?: string;
}

export interface TeamRoleDefinition {
  roleSlug:
    | 'tenant_owner'
    | 'tenant_admin'
    | 'sales_manager'
    | 'operations_manager'
    | 'support_agent'
    | 'sales_agent'
    | 'ai_supervisor'
    | 'marketer'
    | 'viewer';
  roleNameFa: string;
  hierarchyLevel: number;
  descriptionFa: string;
  permissions: readonly string[];
}

export interface TeamMemberSampleRecord {
  id: string;
  fullNameFa: string;
  email: string;
  roleSlug: TeamRoleDefinition['roleSlug'];
  roleNameFa: string;
  status: 'active' | 'invited' | 'suspended';
  departmentFa: string;
  lastActiveFa: string;
  assignedConversations: number;
}

export interface OverviewMetricsSnapshot {
  rangeLabelFa: string;
  totalConversations: number;
  openConversations: number;
  unresolvedTickets: number;
  activeCustomers: number;
  aiResolutionRatePercent: number;
  avgFirstResponseSec: number;
  escalationRatePercent: number;
  voiceSessionsCount: number;
  dailyTrend: readonly {
    dayLabelFa: string;
    totalConversations: number;
    aiResolved: number;
    escalatedToHuman: number;
  }[];
  ticketDistribution: readonly {
    status: TicketLifecycleStatus;
    labelFa: string;
    count: number;
  }[];
  recentActivity: readonly {
    id: string;
    timeFa: string;
    actorFa: string;
    eventFa: string;
    referenceCode: string;
  }[];
}

export interface PreservedIdentityDiagnosticsProps {
  firebasePublicConfig: {
    projectId: string;
    authDomain: string;
    apiKey: string;
    appId: string;
    source: string;
  };
  supabasePublicResolution:
    | {
        configured: true;
        config: { url: string; publishableKey: string };
      }
    | {
        configured: false;
        code: 'MISSING_PUBLIC_ENV' | 'BLOCKED_INVALID_PUBLIC_KEY';
        missingKeys: ('VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY')[];
        reasonFa: string;
      };
  providerProbe: FirebaseLiveProviderProbeResult | null;
  providerProbeLoading: boolean;
  onRefreshProviderProbe: () => void;
  authInitialized: boolean;
  firebaseUserEmail: string | null;
  firebaseUserUid: string | null;
  authActionBusy: boolean;
  lastSignInAttempt: FirebaseSignInAttemptResult | null;
  emailInput: string;
  passwordInput: string;
  onEmailChange: (val: string) => void;
  onPasswordChange: (val: string) => void;
  onGoogleSignIn: (preferRedirect: boolean) => void;
  onEmailPasswordSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onSignOut: () => void;
  tenantSlugFilter: string;
  onTenantSlugFilterChange: (val: string) => void;
  handshakeLoading: boolean;
  handshakeResult: CompleteIdentityHandshakeResult | null;
  handshakeError: {
    httpStatus: number | null;
    apiCode: string;
    message: string;
  } | null;
  displayedSteps: readonly IdentityHandshakeStepRecord[];
  meSnapshot: IdentityMeSuccessPayload | null;
  onRetryFullHandshake: () => void;
  onRefreshMeOnly: () => void;
  supabaseRlsResult: SupabaseRlsProbeResult | null;
  supabaseRlsLoading: boolean;
  onProbeSupabaseRls: () => void;
  healthState: {
    loading: boolean;
    httpStatus: number | null;
    payload: {
      ok: boolean;
      service?: string;
      status?: string;
      phase?: string;
      scope?: string;
      version?: string;
      timestamp?: string;
    } | null;
    errorMessage: string | null;
    checkedAtIso: string | null;
  };
  onCheckHealth: () => void;
}
