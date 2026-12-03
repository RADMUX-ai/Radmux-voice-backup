/**
 * RADMUX V1 Operational Domain Repository
 *
 * Implements:
 *  - Strict multi-tenant isolation (`tenantId` boundary on every operation)
 *  - Role & Permission authorization (`PermissionKey` checks)
 *  - `SupabaseV1DomainRepository`: Persistent PostgreSQL / PostgREST + Storage adapter
 *    using user-scoped JWT headers (RLS-enforced) when available and narrow service-role
 *    gateway only for verified public widget/portal endpoints or server-side ops.
 *  - `InMemoryV1DomainRepository`: Explicit opt-in sandbox repository gated behind
 *    `RADMUX_ENABLE_V1_SANDBOX=true` outside production.
 */

import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import { resolveSupabaseAdminConfig } from '../supabase/admin-client.ts';
import {
  computeSupabaseRepoCacheFingerprint,
  hasSupabaseServerConfig as hasSharedSupabaseServerConfig,
  isNonPlaceholderServerSecret,
  isValidSupabaseServerUrl as isSharedValidSupabaseServerUrl,
} from '../supabase/config-validator.ts';
import { createUserScopedRestHeaders } from '../supabase/user-client.ts';
import { CANONICAL_PERMISSION_KEYS } from '../types/foundation.ts';
import { createGeminiLiveEphemeralToken, GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL, GeminiLiveProvisioningError, resolveGeminiLiveModel } from './gemini-live.ts';
import { buildProfessionalPersianLiveVoicePrompt } from './live-voice-persona.ts';
import { createTicketCode } from './ticket-code.ts';
import {
  computeHonestAiResolutionRatePercent,
  isSimplePersianConversationalTurn,
  validateBusinessRegistrationPayload,
} from './business-registration-rules.ts';
import {
  detectPriceAmbiguityGuardrail,
  detectUnsupportedLiveBusinessDataIntent,
  executeAiOrchestrationTurn,
  isOwnerAuthorizedDatedCommercialEvidenceMatch,
  formatCustomerOperationalEvidenceResponse,
  resolveCustomerOperationalEvidence,
  HONEST_PERSIAN_ABSTENTION_MESSAGE,
  synthesizePersianSpeechWavBase64,
  transcribeCustomerAudioBase64,
  type AiModelProviderAdapter,
  type OrchestrateAiTurnOutput,
} from './ai-orchestrator.ts';
import { publishTenantRealtimeEvent } from './realtime-bus.ts';
import {
  approveKnowledgeChunkMetadata,
  computeDeterministicVector64,
  computeSha256Hex,
  normalizePersianKnowledgeText,
  generateConsistentEmbedding,
  GEMINI_EMBEDDING_DIMENSION,
  retrieveTenantGroundedChunks,
  runDocumentIngestionPipeline,
  type DocumentIngestionInput,
  type DocumentIngestionResult,
  type EmbeddingProviderAdapter,
  type RetrievedChunkMatch,
} from './rag-pipeline.ts';
import {
  buildProductHealthReadinessMatrix,
  sanitizeConversationForCustomerPortal,
  sanitizeTicketForCustomerPortal,
} from './product-readiness.ts';
import type {
  CustomerLeadStage,
  CustomerSegment,
  PermissionKey,
  SystemRoleName,
  V1AiProviderMode,
  V1AiRunRecord,
  V1AnalyticsOverviewDto,
  V1AssistantConfigRecord,
  V1AssistantPromptVersionRecord,
  V1BusinessRegistrationResult,
  V1CallerContext,
  V1ChannelIntegrationRecord,
  V1ChannelIntegrationType,
  V1CitationItem,
  V1ConversationChannel,
  V1ConversationRecord,
  V1ConversationStatus,
  V1CustomerPortalAccountSummary,
  V1CreatedWidgetSessionDto,
  V1CustomerClaimInvitationRecord,
  V1CustomerDataExportDto,
  V1CustomerMemoryRecord,
  V1CustomerPortalAccountRecord,
  V1CustomerPortalCallerContext,
  V1CustomerPortalOverviewDto,
  V1CustomerRecord,
  V1DashboardMetricsSnapshot,
  V1DataPrivacyRequestRecord,
  V1EmbeddingProviderId,
  V1KnowledgeChunkRecord,
  V1KnowledgeDocumentCategory,
  V1KnowledgeDocumentRecord,
  V1KnowledgeReindexProgress,
  V1KnowledgeFileType,
  V1MessageRecord,
  V1NotificationRecord,
  V1Priority,
  V1ProductHealthReadinessMatrix,
  V1PublicTenantBrandingDto,
  V1PublicWidgetConversationDto,
  V1PublicWidgetInstallationDto,
  V1PublicWidgetMessageDto,
  V1TeamInvitationRecord,
  V1TeamMemberRecord,
  V1TenantSubscriptionRecord,
  V1TenantSummaryDto,
  V1TicketCategory,
  V1TicketEventRecord,
  V1TicketRecord,
  V1TicketStatus,
  V1VoiceLiveTokenDto,
  V1VoiceSessionRecord,
  V1VoiceTurnEntry,
  V1WebhookDeliveryLogRecord,
  V1WebhookEndpointRecord,
  V1WidgetInstallationRecord,
  V1WidgetSessionRecord,
  V1WorkspaceSettingsRecord,
} from './types.ts';


function isUuidString(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}

export function normalizeIdempotencyKeyStrict(
  providedKey: string | undefined | null,
  fallbackPrefix: string,
): string {
  const cleaned = (providedKey ?? '').trim();
  if (!cleaned) {
    return `${fallbackPrefix}:${randomUUID()}`;
  }
  if (cleaned.length > 200 || !/^[A-Za-z0-9._:@/-]+$/.test(cleaned)) {
    throw new V1AuthError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'کلید Idempotency-Key باید بین ۱ تا ۲۰۰ کاراکتر مجاز (حروف، اعداد و . _ : @ / -) باشد.',
    );
  }
  return cleaned;
}

/**
 * Deterministic server-side SHA-256 request fingerprint for startVoiceSession.
 * Covers ALL semantically relevant fields, canonicalized with zero timestamps
 * or random values, and NEVER trusts any client-supplied hash.
 */
export function computeVoiceSessionStartRequestHash(input: {
  readonly tenantId: string;
  readonly customerId?: string | null;
  readonly portalAccountId?: string | null;
  readonly conversationId?: string | null;
  readonly customerName?: string | null;
  readonly customerPhone?: string | null;
  readonly firebaseUid?: string | null;
  readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
  readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
}): string {
  const canonical = {
    connectionMode: input.connectionMode === 'live_webrtc' ? 'live_webrtc' : 'partial_text_relay',
    conversationId: input.conversationId?.trim() || null,
    customerId: input.customerId?.trim() || null,
    customerName: (input.customerName ?? '').trim() || 'مشتری تماس صوتی',
    customerPhone: (input.customerPhone ?? '').trim(),
    direction:
      input.direction === 'inbound' || input.direction === 'outbound' || input.direction === 'web_rtc'
        ? input.direction
        : 'web_rtc',
    firebaseUid: input.firebaseUid?.trim() || null,
    op: 'startVoiceSession',
    portalAccountId: input.portalAccountId?.trim() || null,
    tenantId: input.tenantId.trim(),
  };
  return computeSha256Hex(JSON.stringify({ metric: 'voice_minutes', amount: 1, fingerprint: canonical }));
}

/**
 * Deterministic server-side SHA-256 request fingerprint for startCustomerPortalVoiceSession.
 * Covers tenant, customer, portal account, optional explicit conversationId, customer metadata,
 * and connectionMode so identical retries with omitted conversationId converge on the exact
 * single conversation + voice session created on the first request.
 */
export function computePortalVoiceSessionStartRequestHash(input: {
  readonly tenantId: string;
  readonly customerId: string;
  readonly portalAccountId: string;
  readonly conversationId?: string | null;
  readonly customerName?: string | null;
  readonly customerPhone?: string | null;
  readonly firebaseUid?: string | null;
  readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
}): string {
  const canonical = {
    connectionMode: input.connectionMode === 'partial_text_relay' ? 'partial_text_relay' : 'live_webrtc',
    conversationId: input.conversationId?.trim() || null,
    customerId: input.customerId.trim(),
    customerName: (input.customerName ?? '').trim() || 'مشتری تماس صوتی',
    customerPhone: (input.customerPhone ?? '').trim(),
    firebaseUid: input.firebaseUid?.trim() || null,
    op: 'startCustomerPortalVoiceSession',
    portalAccountId: input.portalAccountId.trim(),
    tenantId: input.tenantId.trim(),
  };
  return computeSha256Hex(JSON.stringify({ metric: 'voice_minutes', amount: 1, fingerprint: canonical }));
}

/**
 * Deterministic server-side SHA-256 request fingerprint for processVoiceTurn.
 * Hashes spokenText, audioBase64 digest, audioMimeType, interrupted, and endSession
 * scoped to (tenantId, sessionId). Never trusts client-supplied hashes.
 */
export function computeVoiceTurnRequestHash(input: {
  readonly tenantId: string;
  readonly sessionId: string;
  readonly spokenText?: string | null;
  readonly audioBase64?: string | null;
  readonly audioMimeType?: string | null;
  readonly interrupted?: boolean;
  readonly endSession?: boolean;
  readonly liveResponseText?: string | null;
  readonly liveKnowledgeQuery?: string | null;
}): string {
  const trimmedAudio = (input.audioBase64 ?? '').trim();
  const canonical = {
    audioMimeType: trimmedAudio ? (input.audioMimeType?.trim() || 'audio/wav') : null,
    audioSha256: trimmedAudio ? computeSha256Hex(trimmedAudio) : null,
    endSession: Boolean(input.endSession),
    interrupted: Boolean(input.interrupted),
    liveKnowledgeQuery: (input.liveKnowledgeQuery ?? '').trim(),
    liveResponseSha256: input.liveResponseText?.trim()
      ? computeSha256Hex(input.liveResponseText.trim())
      : null,
    op: 'processVoiceTurn',
    sessionId: input.sessionId.trim(),
    spokenText: (input.spokenText ?? '').trim(),
    tenantId: input.tenantId.trim(),
  };
  return computeSha256Hex(JSON.stringify({ op: 'processVoiceTurn', fingerprint: canonical }));
}

const PLAN_CATALOG: Record<
  'starter' | 'growth' | 'enterprise',
  {
    readonly planNameFa: string;
    readonly monthlyMessagesQuota: number;
    readonly voiceMinutesQuota: number;
    readonly knowledgeDocsQuota: number;
    readonly seatsQuota: number;
  }
> = {
  starter: {
    planNameFa: 'پایه (Starter)',
    monthlyMessagesQuota: 5000,
    voiceMinutesQuota: 120,
    knowledgeDocsQuota: 50,
    seatsQuota: 5,
  },
  growth: {
    planNameFa: 'رشد (Growth)',
    monthlyMessagesQuota: 25000,
    voiceMinutesQuota: 600,
    knowledgeDocsQuota: 250,
    seatsQuota: 20,
  },
  enterprise: {
    planNameFa: 'سازمانی (Enterprise)',
    monthlyMessagesQuota: 250000,
    voiceMinutesQuota: 5000,
    knowledgeDocsQuota: 2000,
    seatsQuota: 200,
  },
};

export class V1AuthError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;

  constructor(statusCode: number, errorCode: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

export const ROLE_PERMISSION_MATRIX: Readonly<Record<SystemRoleName, readonly PermissionKey[]>> = {
  tenant_owner: CANONICAL_PERMISSION_KEYS,
  tenant_admin: [
    'tenant.read',
    'tenant.settings.manage',
    'memberships.read',
    'memberships.manage',
    'roles.read',
    'audit_logs.read',
    'events.read',
    'events.write',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  sales_manager: [
    'tenant.read',
    'memberships.read',
    'events.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  operations_manager: [
    'tenant.read',
    'memberships.read',
    'audit_logs.read',
    'events.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  support_agent: [
    'tenant.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
  ],
  sales_agent: [
    'tenant.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
  ],
  ai_supervisor: [
    'tenant.read',
    'audit_logs.read',
    'events.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  marketer: ['tenant.read', 'knowledge.read', 'events.read'],
  viewer: ['tenant.read', 'conversations.read', 'tickets.read', 'knowledge.read'],
};


const INVITABLE_ROLE_MATRIX: Readonly<Record<SystemRoleName, readonly SystemRoleName[]>> = {
  tenant_owner: ['tenant_admin', 'sales_manager', 'operations_manager', 'support_agent', 'sales_agent', 'ai_supervisor', 'marketer', 'viewer'],
  tenant_admin: ['sales_manager', 'operations_manager', 'support_agent', 'sales_agent', 'ai_supervisor', 'marketer', 'viewer'],
  sales_manager: [],
  operations_manager: [],
  support_agent: [],
  sales_agent: [],
  ai_supervisor: [],
  marketer: [],
  viewer: [],
};

function assertCanInviteRole(caller: V1CallerContext, targetRole: SystemRoleName): void {
  if (!INVITABLE_ROLE_MATRIX[caller.roleName]?.includes(targetRole)) {
    throw new V1AuthError(
      403,
      'ROLE_ASSIGNMENT_FORBIDDEN',
      'نقش انتخاب‌شده بالاتر از سطح مجاز دعوت‌کننده است یا از طریق دعوت قابل اعطا نیست.',
    );
  }
}

function assertTenantOwner(caller: V1CallerContext): void {
  assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
  if (caller.roleName !== 'tenant_owner') {
    throw new V1AuthError(403, 'TENANT_PROVISIONING_FORBIDDEN', 'ایجاد مستأجر جدید فقط برای مالک مستأجر مجاز است.');
  }
}

function isNonPublicWebhookAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const octets = address.split('.').map(Number);
    if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    const [a, b, c] = octets;
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (
        b === 168 || (b === 0 && (c === 0 || c === 2)) ||
        (b === 52 && c === 193) || (b === 88 && c === 99) || (b === 175 && c === 48)
      )) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (version === 6) {
    const normalized = address.toLowerCase().split('%')[0];
    if (normalized.startsWith('::ffff:')) return isNonPublicWebhookAddress(normalized.slice(7));
    const hextets = normalized.split(':');
    const firstHextet = Number.parseInt(hextets[0] || '0', 16);
    const secondHextet = Number.parseInt(hextets[1] || '0', 16);
    // Only ordinary global-unicast 2000::/3 addresses are accepted. Also
    // block protocol-assignment, ORCHID/documentation, and 6to4 transition
    // prefixes that are not suitable webhook destinations.
    return (
      !(firstHextet >= 0x2000 && firstHextet <= 0x3fff) ||
      (firstHextet === 0x2001 && secondHextet <= 0x01ff) ||
      firstHextet === 0x2002 ||
      normalized.startsWith('2001:db8:')
    );
  }
  return true;
}

type ResolvedWebhookTarget = {
  readonly url: URL;
  readonly hostname: string;
  readonly addresses: readonly { readonly address: string; readonly family: number }[];
};

export async function resolveValidatedWebhookTargetUrl(
  raw: string,
  env: ServerEnvironmentMap,
): Promise<ResolvedWebhookTarget> {
  let url: URL;
  try {
    url = new URL((raw ?? '').trim());
  } catch {
    throw new V1AuthError(400, 'INVALID_WEBHOOK_URL', 'نشانی Webhook معتبر نیست.');
  }
  const hostname = url.hostname.toLowerCase().replace(/\\.$/, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443') ||
    !hostname ||
    isIP(hostname) !== 0 ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.test') ||
    hostname.endsWith('.invalid')
  ) {
    throw new V1AuthError(400, 'UNSAFE_WEBHOOK_URL', 'Webhook فقط باید از HTTPS عمومی و بدون IP/دامنه داخلی استفاده کند.');
  }

  if ((env.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
    const allowlist = (env.RADMUX_WEBHOOK_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase().replace(/^\\.|\\.$/g, ''))
      .filter(Boolean);
    if (allowlist.length === 0) {
      throw new V1AuthError(503, 'WEBHOOK_EGRESS_ALLOWLIST_REQUIRED', 'برای ارسال Webhook در Production باید RADMUX_WEBHOOK_ALLOWED_HOSTS تنظیم شود.');
    }
    if (!allowlist.some((allowed) => allowed.startsWith('*.') ? hostname.endsWith(allowed.slice(1)) && hostname !== allowed.slice(2) : hostname === allowed)) {
      throw new V1AuthError(403, 'WEBHOOK_HOST_NOT_ALLOWED', 'دامنه مقصد Webhook در فهرست مجاز سرور نیست.');
    }

    let resolved: Array<{ address: string; family: number }>;
    try {
      resolved = await lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new V1AuthError(400, 'WEBHOOK_DNS_RESOLUTION_FAILED', 'دامنه مقصد Webhook قابل Resolve نیست.');
    }
    if (resolved.length === 0 || resolved.some((record) => isNonPublicWebhookAddress(record.address))) {
      throw new V1AuthError(403, 'WEBHOOK_PRIVATE_ADDRESS_BLOCKED', 'Webhook به IP خصوصی، رزروشده یا غیرعمومی اشاره می‌کند.');
    }
    return { url, hostname, addresses: resolved };
  }

  return { url, hostname, addresses: [] };
}

async function validateWebhookTargetUrl(raw: string, env: ServerEnvironmentMap): Promise<string> {
  const target = await resolveValidatedWebhookTargetUrl(raw, env);
  return target.url.toString();
}

export async function postWebhookOverPinnedHttps(
  target: ResolvedWebhookTarget,
  payload: string,
  headers: Record<string, string>,
): Promise<{ readonly status: number; readonly ok: boolean; readonly bodyPreview: string }> {
  const pinned = target.addresses[0];
  if (!pinned || isNonPublicWebhookAddress(pinned.address)) {
    throw new V1AuthError(403, 'WEBHOOK_PRIVATE_ADDRESS_BLOCKED', 'IP عمومی و تأییدشده‌ای برای مقصد Webhook موجود نیست.');
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const request = httpsRequest({
      protocol: 'https:',
      hostname: target.hostname,
      servername: target.hostname,
      port: 443,
      path: `${target.url.pathname}${target.url.search}`,
      method: 'POST',
      headers: {
        ...headers,
        Host: target.url.host,
        'Content-Length': String(Buffer.byteLength(payload)),
      },
      agent: false,
      rejectUnauthorized: true,
      timeout: 8000,
      maxHeaderSize: 16 * 1024,
      // Pin the connection to the exact public IP returned by the validated
      // DNS lookup. Node must not perform a second, attacker-controlled lookup.
      lookup: ((
        _hostname: string,
        _options: unknown,
        callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void,
      ) => callback(null, pinned.address, pinned.family)) as never,
    }, (response) => {
      const chunks: Buffer[] = [];
      let receivedBytes = 0;
      response.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        receivedBytes += bytes.length;
        if (receivedBytes > 64 * 1024) {
          response.destroy(new Error('WEBHOOK_RESPONSE_TOO_LARGE'));
          return;
        }
        chunks.push(bytes);
      });
      response.on('end', () => {
        if (settled) return;
        settled = true;
        const status = response.statusCode ?? 502;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          bodyPreview: Buffer.concat(chunks).toString('utf8').slice(0, 200) || `HTTP ${status}`,
        });
      });
      response.on('error', fail);
    });

    request.on('timeout', () => request.destroy(new Error('WEBHOOK_TIMEOUT')));
    request.on('error', fail);
    request.end(payload);
  });
}

function webhookEncryptionKey(env: ServerEnvironmentMap): Buffer {
  const raw = (env.RADMUX_WEBHOOK_ENCRYPTION_KEY ?? '').trim();
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) key = Buffer.from(raw, 'hex');
  else {
    try { key = Buffer.from(raw, 'base64url'); } catch { key = Buffer.alloc(0); }
  }
  if (key.length !== 32) {
    throw new V1AuthError(503, 'WEBHOOK_ENCRYPTION_KEY_UNAVAILABLE', 'کلید ۳۲ بایتی RADMUX_WEBHOOK_ENCRYPTION_KEY در سرور تنظیم نشده است.');
  }
  return key;
}

export function encryptWebhookSecret(secret: string, env: ServerEnvironmentMap): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', webhookEncryptionKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join(':');
}

export function decryptWebhookSecret(envelope: string, env: ServerEnvironmentMap): string {
  const [version, ivPart, tagPart, encryptedPart] = (envelope ?? '').split(':');
  if (version !== 'v1' || !ivPart || !tagPart || !encryptedPart) {
    throw new V1AuthError(409, 'WEBHOOK_SECRET_ROTATION_REQUIRED', 'Secret قدیمی Webhook باید با Secret جدید جایگزین شود.');
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', webhookEncryptionKey(env), Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new V1AuthError(503, 'WEBHOOK_SECRET_DECRYPTION_FAILED', 'امکان رمزگشایی امن Secret مربوط به Webhook وجود ندارد.');
  }
}

export function isV1SandboxAllowed(env: Record<string, string | undefined> = process.env): boolean {
  const nodeEnv = (env.NODE_ENV ?? 'development').trim().toLowerCase();
  return nodeEnv !== 'production' && env.RADMUX_ENABLE_V1_SANDBOX === 'true';
}

export function assertTenantBoundary(caller: V1CallerContext, targetTenantId: string): void {
  if (!caller || !caller.tenantId) {
    throw new V1AuthError(401, 'UNAUTHENTICATED', 'نشست کاربری معتبر یافت نشد.');
  }
  if (caller.tenantId !== targetTenantId) {
    throw new V1AuthError(
      403,
      'CROSS_TENANT_ACCESS_DENIED',
      'دسترسی به داده‌های مستأجر دیگر مجاز نیست (نقض مرز ایزولاسیون چندمستأجری).',
    );
  }
}

export function assertCallerPermission(
  caller: V1CallerContext,
  requiredPermission: PermissionKey,
  targetTenantId?: string,
): void {
  if (targetTenantId) {
    assertTenantBoundary(caller, targetTenantId);
  }
  if (!caller.permissions.includes(requiredPermission)) {
    throw new V1AuthError(
      403,
      'INSUFFICIENT_PERMISSION',
      `نقش کاربری شما (${caller.roleName}) مجوز «${requiredPermission}» را برای انجام این عملیات ندارد.`,
    );
  }
}

export const DEFAULT_SANDBOX_TENANT_ID = 'tenant-arasb-001';

export function sanitizePublicWidgetInstallation(
  installation: V1WidgetInstallationRecord,
): V1PublicWidgetInstallationDto {
  return {
    id: installation.id,
    publicWidgetKey: installation.publicWidgetKey,
    widgetTitle: installation.widgetTitle,
    welcomeMessage: installation.welcomeMessage,
    primaryColor: installation.primaryColor,
    accentColor: installation.accentColor,
    position: installation.position,
    enableVoiceBeta: installation.enableVoiceBeta,
    enableProactiveGreeting: installation.enableProactiveGreeting,
  };
}

export function sanitizePublicWidgetConversation(
  conversation: V1ConversationRecord,
  handoffTriggered = conversation.status === 'handoff_pending',
): V1PublicWidgetConversationDto {
  const publicMessages: V1PublicWidgetMessageDto[] = conversation.messages
    .filter((m) => !m.isInternalNote && m.senderType !== 'system_note')
    .map((m) => ({
      id: m.id,
      senderType:
        m.senderType === 'customer' || m.senderType === 'human_agent'
          ? m.senderType
          : 'ai_assistant',
      senderName: m.senderName,
      body: m.body,
      confidence: m.confidence,
      citations: m.citations,
      createdAt: m.createdAt,
    }));

  return {
    id: conversation.id,
    status: conversation.status,
    handoffTriggered,
    messages: publicMessages,
  };
}

export function normalizeOriginHostname(rawOrigin: string): string {
  const trimmed = (rawOrigin ?? '').trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    return parsed.hostname.toLowerCase();
  } catch {
    return trimmed
      .replace(/^https?:\/\//i, '')
      .split(':')[0]!
      .split('/')[0]!
      .trim()
      .toLowerCase();
  }
}

export function isWidgetOriginAllowed(
  allowedDomains: readonly string[],
  originHostname: string,
): boolean {
  if (!originHostname) return false;
  return allowedDomains.some((d) => {
    const clean = d.trim().toLowerCase();
    return Boolean(clean) && (clean === originHostname || originHostname.endsWith(`.${clean}`));
  });
}

export interface V1DomainRepository {
  getDashboardMetrics(caller: V1CallerContext): Promise<V1DashboardMetricsSnapshot>;

  listCustomers(caller: V1CallerContext): Promise<V1CustomerRecord[]>;
  getCustomerById(caller: V1CallerContext, customerId: string): Promise<V1CustomerRecord>;
  listCustomerMemories(caller: V1CallerContext, customerId: string): Promise<V1CustomerMemoryRecord[]>;
  createCustomerMemory(
    caller: V1CallerContext,
    customerId: string,
    input: {
      readonly memoryType: 'fact' | 'preference' | 'intent' | 'summary';
      readonly content: string;
      readonly confidence?: number;
      readonly sourceConversationId: string;
      readonly sourceMessageId: string;
    },
  ): Promise<V1CustomerMemoryRecord>;
  reviewCustomerMemory(
    caller: V1CallerContext,
    customerId: string,
    memoryId: string,
    input: {
      readonly reviewState: 'approved' | 'rejected' | 'revoked';
      readonly verificationStatus?: 'staff_verified';
      readonly expiresAt?: string | null;
      readonly decisionReason: string;
    },
  ): Promise<V1CustomerMemoryRecord>;
  listCustomerPortalMemories(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1CustomerMemoryRecord[]>;
  reviewCustomerPortalMemory(
    portalCaller: V1CustomerPortalCallerContext,
    memoryId: string,
    input: {
      readonly action: 'confirm' | 'revoke';
      readonly expiresAt?: string | null;
    },
  ): Promise<V1CustomerMemoryRecord>;
  createCustomer(
    caller: V1CallerContext,
    input: {
      readonly fullName: string;
      readonly companyName?: string;
      readonly phone: string;
      readonly email?: string;
      readonly city?: string;
      readonly segment?: CustomerSegment;
      readonly leadStage?: CustomerLeadStage;
      readonly interestedProduct?: string;
      readonly tags?: readonly string[];
      readonly notesSummary?: string;
    },
  ): Promise<V1CustomerRecord>;
  updateCustomer(
    caller: V1CallerContext,
    customerId: string,
    patch: Partial<{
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
    }>,
  ): Promise<V1CustomerRecord>;

  listConversations(caller: V1CallerContext): Promise<V1ConversationRecord[]>;
  createConversation(
    caller: V1CallerContext,
    input: {
      readonly customerId?: string | null;
      readonly customerName: string;
      readonly customerCompany?: string;
      readonly customerPhone?: string;
      readonly subject: string;
      readonly channel?: V1ConversationChannel;
      readonly priority?: V1Priority;
      readonly initialMessage?: string;
      readonly autoAiReply?: boolean;
      readonly idempotencyKey?: string;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }>;
  appendConversationMessage(
    caller: V1CallerContext,
    conversationId: string,
    input: {
      readonly senderType: 'customer' | 'human_agent' | 'system_note';
      readonly senderName?: string;
      readonly body: string;
      readonly isInternalNote?: boolean;
      readonly triggerAiReply?: boolean;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }>;
  updateConversationStatus(
    caller: V1CallerContext,
    conversationId: string,
    patch: {
      readonly status?: V1ConversationStatus;
      readonly assignedAgentName?: string;
      readonly handoffReason?: string | null;
      readonly priority?: V1Priority;
    },
  ): Promise<V1ConversationRecord>;

  listTickets(caller: V1CallerContext): Promise<V1TicketRecord[]>;
  createTicket(
    caller: V1CallerContext,
    input: {
      readonly title: string;
      readonly description?: string;
      readonly category?: V1TicketCategory;
      readonly priority?: V1Priority;
      readonly customerId?: string | null;
      readonly customerName: string;
      readonly linkedConversationId?: string | null;
      readonly assigneeName?: string;
    },
  ): Promise<V1TicketRecord>;
  updateTicket(
    caller: V1CallerContext,
    ticketId: string,
    patch: {
      readonly status?: V1TicketStatus;
      readonly priority?: V1Priority;
      readonly assigneeName?: string;
      readonly commentBody?: string;
      readonly commentVisibility?: 'public' | 'internal';
      readonly resolutionSummary?: string;
    },
  ): Promise<V1TicketRecord>;

  listKnowledgeDocuments(caller: V1CallerContext): Promise<V1KnowledgeDocumentRecord[]>;
  ingestKnowledgeDocument(
    caller: V1CallerContext,
    input: Omit<DocumentIngestionInput, 'tenantId'>,
  ): Promise<DocumentIngestionResult>;
  updateKnowledgeDocumentState(
    caller: V1CallerContext,
    documentId: string,
    patch: {
      readonly status?: V1KnowledgeDocumentRecord['status'];
      readonly approvalState?: V1KnowledgeDocumentRecord['approvalState'];
    },
  ): Promise<V1KnowledgeDocumentRecord>;
  reindexKnowledgeDocumentEmbeddings(
    caller: V1CallerContext,
    documentId: string,
    offset?: number,
    batchSize?: number,
  ): Promise<V1KnowledgeReindexProgress>;
  retrieveKnowledgeForTenant(
    caller: V1CallerContext,
    query: string,
    topK?: number,
  ): Promise<readonly RetrievedChunkMatch[]>;

  getAssistantConfig(caller: V1CallerContext): Promise<V1AssistantConfigRecord>;
  updateAssistantConfig(
    caller: V1CallerContext,
    patch: Partial<Omit<V1AssistantConfigRecord, 'tenantId' | 'updatedAt'>> & {
      readonly changeNote?: string;
    },
  ): Promise<V1AssistantConfigRecord>;
  listAssistantPromptVersions(
    caller: V1CallerContext,
  ): Promise<V1AssistantPromptVersionRecord[]>;
  rollbackAssistantPromptVersion(
    caller: V1CallerContext,
    versionIdOrNumber: number | string,
  ): Promise<V1AssistantConfigRecord>;
  listAiRuns(caller: V1CallerContext): Promise<V1AiRunRecord[]>;
  runAiAssistantQuery(
    caller: V1CallerContext,
    input: {
      readonly queryText: string;
      readonly conversationId?: string | null;
      readonly customerName?: string;
      readonly idempotencyKey?: string;
    },
  ): Promise<OrchestrateAiTurnOutput>;

  getWidgetInstallation(caller: V1CallerContext): Promise<V1WidgetInstallationRecord>;
  updateWidgetInstallation(
    caller: V1CallerContext,
    patch: Partial<
      Pick<
        V1WidgetInstallationRecord,
        | 'widgetTitle'
        | 'welcomeMessage'
        | 'primaryColor'
        | 'accentColor'
        | 'position'
        | 'allowedDomains'
        | 'enableVoiceBeta'
        | 'enableProactiveGreeting'
        | 'isActive'
      >
    >,
  ): Promise<V1WidgetInstallationRecord>;
  getPublicWidgetConfigByKey(input: {
    readonly publicWidgetKey: string;
    readonly originDomain?: string;
  }): Promise<{
    readonly installation: V1PublicWidgetInstallationDto;
    readonly allowedDomains: readonly string[];
    readonly verifiedOrigin: string | null;
  }>;
  createPublicWidgetSession(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly visitorName: string;
    readonly visitorPhone: string;
    readonly visitorEmail?: string;
    readonly clientIp?: string;
  }): Promise<{
    readonly session: V1CreatedWidgetSessionDto;
    readonly installation: V1PublicWidgetInstallationDto;
    readonly conversation: V1PublicWidgetConversationDto;
  }>;
  sendPublicWidgetMessage(input: {
    readonly sessionToken: string;
    readonly body: string;
    readonly originDomain?: string;
  }): Promise<{
    readonly conversation: V1PublicWidgetConversationDto;
    readonly customerMessage: V1PublicWidgetMessageDto;
    readonly aiTurn: OrchestrateAiTurnOutput;
  }>;
  revokePublicWidgetSession(input: {
    readonly sessionToken?: string;
    readonly sessionId?: string;
    readonly caller?: V1CallerContext;
  }): Promise<{ readonly revoked: boolean; readonly sessionId: string; readonly status: 'revoked' }>;
  createPublicPortalTicket(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly title: string;
    readonly description?: string;
    readonly category?: V1TicketCategory;
    readonly priority?: V1Priority;
    readonly customerName: string;
    readonly customerEmail?: string;
  }): Promise<V1TicketRecord>;

  listVoiceSessions(caller: V1CallerContext): Promise<V1VoiceSessionRecord[]>;
  startVoiceSession(
    caller: V1CallerContext,
    input: {
      readonly customerName: string;
      readonly customerPhone?: string;
      readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
      readonly conversationId?: string | null;
      readonly customerId?: string | null;
      readonly portalAccountId?: string | null;
      readonly firebaseUid?: string | null;
      readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
      readonly idempotencyKey?: string;
    },
  ): Promise<V1VoiceSessionRecord>;
  processVoiceTurn(
    caller: V1CallerContext,
    sessionId: string,
    input: {
      readonly spokenText?: string;
      readonly audioBase64?: string;
      readonly audioMimeType?: string;
      readonly interrupted?: boolean;
      readonly endSession?: boolean;
      readonly idempotencyKey?: string;
      readonly liveResponseText?: string;
      readonly liveKnowledgeQuery?: string;
      readonly redactTranscriptByConsent?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }>;

  searchVoiceKnowledge(
    caller: V1CallerContext,
    sessionId: string,
    query: string,
    topK?: number,
  ): Promise<readonly { readonly citation: V1CitationItem; readonly content: string; readonly ownerAuthorizedDatedCommercialEvidence: boolean }[]>;
  createVoiceLiveToken(
    caller: V1CallerContext,
    options: { readonly sessionId: string },
  ): Promise<V1VoiceLiveTokenDto>;

  listTeamMembers(caller: V1CallerContext): Promise<V1TeamMemberRecord[]>;
  inviteTeamMember(
    caller: V1CallerContext,
    input: {
      readonly fullName: string;
      readonly email: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
    },
  ): Promise<V1TeamMemberRecord>;
  updateTeamMember(
    caller: V1CallerContext,
    memberId: string,
    patch: {
      readonly roleName?: SystemRoleName;
      readonly status?: 'active' | 'invited' | 'suspended';
      readonly departmentFa?: string;
    },
  ): Promise<V1TeamMemberRecord>;
  getWorkspaceSettings(caller: V1CallerContext): Promise<V1WorkspaceSettingsRecord>;
  updateWorkspaceSettings(
    caller: V1CallerContext,
    patch: Partial<Omit<V1WorkspaceSettingsRecord, 'tenantId' | 'updatedAt'>>,
  ): Promise<V1WorkspaceSettingsRecord>;

  listOperatorNotifications(caller: V1CallerContext): Promise<V1NotificationRecord[]>;
  markOperatorNotificationRead(
    caller: V1CallerContext,
    notificationId: string,
  ): Promise<V1NotificationRecord>;
  getProductHealthReadinessMatrix(
    caller: V1CallerContext,
  ): Promise<V1ProductHealthReadinessMatrix>;

  createCustomerClaimInvitation(
    caller: V1CallerContext,
    input: {
      readonly customerId: string;
      readonly invitedEmail?: string;
      readonly expiresInHours?: number;
    },
  ): Promise<{
    readonly invitation: V1CustomerClaimInvitationRecord;
    readonly rawClaimToken: string;
  }>;

  // Customer Portal (Application B) Operations with Customer Ownership Isolation
  associateOrGetCustomerPortalOverview(input: {
    readonly tenantId: string;
    readonly firebaseUid: string;
    readonly customerId?: string;
    readonly trustedTestCustomerId?: string;
    readonly emailVerified?: boolean;
    readonly claimToken?: string;
    readonly firebaseIdToken?: string;
    readonly email?: string;
    readonly phone?: string;
    readonly fullName?: string;
    readonly companyName?: string;
    readonly city?: string;
  }): Promise<V1CustomerPortalOverviewDto>;
  updateCustomerPortalProfile(
    portalCaller: V1CustomerPortalCallerContext,
    patch: Partial<{
      readonly fullName: string;
      readonly companyName: string;
      readonly phone: string;
      readonly email: string;
      readonly city: string;
      readonly interestedProduct: string;
      readonly locale: string;
      readonly timezone: string;
      readonly recordingConsent: boolean;
      readonly privacyConsent: boolean;
      readonly notificationPreferences: Partial<{
        readonly emailReplies: boolean;
        readonly inAppReplies: boolean;
        readonly ticketStatusUpdates: boolean;
        readonly emailAlerts: boolean;
        readonly smsAlerts: boolean;
        readonly inAppAlerts: boolean;
      }>;
      readonly consentPreferences: Partial<{
        readonly aiConversationStorage: boolean;
        readonly voiceTranscriptStorage: boolean;
        readonly marketingFollowup: boolean;
      }>;
      readonly requestAccountDeletion: boolean;
    }>,
  ): Promise<V1CustomerPortalOverviewDto>;
  listCustomerPortalConversations(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1ConversationRecord[]>;
  createCustomerPortalConversation(
    portalCaller: V1CustomerPortalCallerContext,
    input: {
      readonly subject: string;
      readonly initialMessage: string;
      readonly priority?: V1Priority;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }>;
  appendCustomerPortalMessage(
    portalCaller: V1CustomerPortalCallerContext,
    conversationId: string,
    input: {
      readonly body: string;
      readonly requestHumanHandoff?: boolean;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }>;
  updateCustomerPortalConversationStatus(
    portalCaller: V1CustomerPortalCallerContext,
    conversationId: string,
    patch: {
      readonly status?: 'open' | 'resolved' | 'handoff_pending';
      readonly action?: 'request_human_handoff' | 'mark_resolved';
      readonly reason?: string;
    },
  ): Promise<V1ConversationRecord>;
  listCustomerPortalTickets(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1TicketRecord[]>;
  createCustomerPortalTicket(
    portalCaller: V1CustomerPortalCallerContext,
    input: {
      readonly title: string;
      readonly description: string;
      readonly category?: V1TicketCategory;
      readonly priority?: V1Priority;
      readonly linkedConversationId?: string | null;
    },
  ): Promise<V1TicketRecord>;
  replyCustomerPortalTicket(
    portalCaller: V1CustomerPortalCallerContext,
    ticketId: string,
    input: {
      readonly commentBody?: string;
      readonly body?: string;
      readonly status?: V1TicketStatus;
      readonly reopenIfResolved?: boolean;
    },
  ): Promise<V1TicketRecord>;
  searchCustomerPortalVoiceKnowledge(
    portalCaller: V1CustomerPortalCallerContext,
    sessionId: string,
    query: string,
    topK?: number,
  ): Promise<readonly { readonly citation: V1CitationItem; readonly content: string; readonly ownerAuthorizedDatedCommercialEvidence: boolean }[]>;
  listCustomerPortalVoiceSessions(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1VoiceSessionRecord[]>;
  startCustomerPortalVoiceSession(
    portalCaller: V1CustomerPortalCallerContext,
    options?: {
      readonly conversationId?: string | null;
      readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
      readonly idempotencyKey?: string;
    },
  ): Promise<V1VoiceSessionRecord>;
  processCustomerPortalVoiceTurn(
    portalCaller: V1CustomerPortalCallerContext,
    sessionId: string,
    input: {
      readonly spokenText?: string;
      readonly audioBase64?: string;
      readonly audioMimeType?: string;
      readonly interrupted?: boolean;
      readonly endSession?: boolean;
      readonly idempotencyKey?: string;
      readonly liveResponseText?: string;
      readonly liveKnowledgeQuery?: string;
      readonly redactTranscriptByConsent?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }>;
  listCustomerPortalNotifications(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1NotificationRecord[]>;
  markCustomerPortalNotificationRead(
    portalCaller: V1CustomerPortalCallerContext,
    notificationId: string,
  ): Promise<V1NotificationRecord>;

  // Multi-Tenant Discovery, Provisioning, Bulk Ops, Invitations, Analytics, Webhooks, Billing & Privacy
  resolvePublicTenantBranding(input: {
    readonly tenantId?: string;
    readonly slug?: string;
    readonly domain?: string;
  }): Promise<V1PublicTenantBrandingDto>;
  listTenantsForCaller(caller: V1CallerContext): Promise<V1TenantSummaryDto[]>;
  createTenantProvisioning(
    caller: V1CallerContext,
    input: {
      readonly name: string;
      readonly slug: string;
      readonly primaryDomain?: string;
      readonly supportPhone?: string;
      readonly supportEmail?: string;
      readonly workingHoursFa?: string;
      readonly planCode?: 'starter' | 'growth' | 'enterprise';
      readonly customerPortalRegistrationEnabled?: boolean;
    },
  ): Promise<V1TenantSummaryDto>;
  registerBusinessTenant(input: {
    readonly verifiedFirebaseUid: string;
    readonly verifiedEmail: string;
    readonly appUserId: string;
    readonly ownerFullName?: string;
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
  }): Promise<V1BusinessRegistrationResult>;
  bulkUpdateConversations(
    caller: V1CallerContext,
    input: {
      readonly conversationIds: readonly string[];
      readonly status?: V1ConversationStatus;
      readonly assignedAgentName?: string;
      readonly priority?: V1Priority;
    },
  ): Promise<{ readonly updatedCount: number; readonly conversations: V1ConversationRecord[] }>;
  bulkUpdateTickets(
    caller: V1CallerContext,
    input: {
      readonly ticketIds: readonly string[];
      readonly status?: V1TicketStatus;
      readonly priority?: V1Priority;
      readonly assigneeName?: string;
    },
  ): Promise<{ readonly updatedCount: number; readonly tickets: V1TicketRecord[] }>;
  scanCrmDuplicates(caller: V1CallerContext): Promise<{
    readonly duplicateGroups: readonly {
      readonly matchKey: string;
      readonly matchReason: 'phone' | 'email';
      readonly customers: readonly V1CustomerRecord[];
    }[];
  }>;
  archiveOrDeleteKnowledgeDocument(
    caller: V1CallerContext,
    documentId: string,
    mode?: 'archive' | 'soft_delete',
  ): Promise<{ readonly id: string; readonly mode: 'archive' | 'soft_delete'; readonly status: string }>;
  listTeamInvitations(caller: V1CallerContext): Promise<V1TeamInvitationRecord[]>;
  createTeamInvitation(
    caller: V1CallerContext,
    input: {
      readonly email: string;
      readonly fullName: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
      readonly expiresInHours?: number;
    },
  ): Promise<{
    readonly invitation: V1TeamInvitationRecord;
    readonly rawInviteToken: string;
  }>;
  revokeTeamInvitation(
    caller: V1CallerContext,
    invitationId: string,
  ): Promise<V1TeamInvitationRecord>;
  acceptTeamInvitation(input: {
    readonly token: string;
    readonly firebaseUid: string;
    readonly email: string;
    readonly fullName?: string;
  }): Promise<{
    readonly invitation: V1TeamInvitationRecord;
    readonly member: V1TeamMemberRecord;
    readonly tenantSlug: string;
  }>;
  exportCustomerPortalData(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1CustomerDataExportDto>;
  requestCustomerPortalDeletion(
    portalCaller: V1CustomerPortalCallerContext,
    reason?: string,
  ): Promise<V1DataPrivacyRequestRecord>;
  listDataPrivacyRequests(caller: V1CallerContext): Promise<V1DataPrivacyRequestRecord[]>;
  reviewDataPrivacyRequest(
    caller: V1CallerContext,
    requestId: string,
    decision: {
      readonly status: 'completed' | 'rejected';
      readonly notes?: string;
    },
  ): Promise<V1DataPrivacyRequestRecord>;
  getAnalyticsOverview(
    caller: V1CallerContext,
    filters?: { readonly rangeDays?: number; readonly channel?: string },
  ): Promise<V1AnalyticsOverviewDto>;
  listChannelIntegrations(caller: V1CallerContext): Promise<V1ChannelIntegrationRecord[]>;
  upsertChannelIntegration(
    caller: V1CallerContext,
    input: {
      readonly channelType: V1ChannelIntegrationType;
      readonly displayNameFa?: string;
      readonly status?: V1ChannelIntegrationRecord['status'];
      readonly endpointUrl?: string;
      readonly configSummary?: string;
    },
  ): Promise<V1ChannelIntegrationRecord>;
  listWebhookEndpoints(caller: V1CallerContext): Promise<V1WebhookEndpointRecord[]>;
  createWebhookEndpoint(
    caller: V1CallerContext,
    input: {
      readonly name: string;
      readonly targetUrl: string;
      readonly subscribedEvents: readonly string[];
    },
  ): Promise<{ readonly endpoint: V1WebhookEndpointRecord; readonly signingSecret: string }>;
  updateWebhookEndpoint(
    caller: V1CallerContext,
    endpointId: string,
    patch: {
      readonly name?: string;
      readonly targetUrl?: string;
      readonly subscribedEvents?: readonly string[];
      readonly isActive?: boolean;
    },
  ): Promise<V1WebhookEndpointRecord>;
  deleteWebhookEndpoint(
    caller: V1CallerContext,
    endpointId: string,
  ): Promise<{ readonly deleted: boolean; readonly id: string }>;
  rotateWebhookEndpointSecret(
    caller: V1CallerContext,
    endpointId: string,
  ): Promise<{ readonly endpoint: V1WebhookEndpointRecord; readonly signingSecret: string }>;
  testDispatchWebhook(
    caller: V1CallerContext,
    endpointId: string,
    eventType?: string,
  ): Promise<V1WebhookDeliveryLogRecord>;
  listWebhookDeliveryLogs(
    caller: V1CallerContext,
    endpointId?: string,
  ): Promise<V1WebhookDeliveryLogRecord[]>;
  getTenantSubscription(caller: V1CallerContext): Promise<V1TenantSubscriptionRecord>;
  updateTenantSubscription(
    caller: V1CallerContext,
    patch: {
      readonly planCode: 'starter' | 'growth' | 'enterprise';
      readonly status?: V1TenantSubscriptionRecord['status'];
    },
  ): Promise<V1TenantSubscriptionRecord>;
  createCustomerPortalVoiceLiveToken(
    portalCaller: V1CustomerPortalCallerContext,
    options?: { readonly sessionId?: string | null },
  ): Promise<V1VoiceLiveTokenDto>;
}

// ============================================================================
// 1. In-Memory Sandbox Repository (Explicit DEV/Test Opt-in Only)
// ============================================================================

export class InMemoryV1DomainRepository implements V1DomainRepository {
  private readonly customers = new Map<string, V1CustomerRecord>();
  private readonly customerMemories = new Map<string, V1CustomerMemoryRecord>();
  private readonly conversations = new Map<string, V1ConversationRecord>();
  private readonly tickets = new Map<string, V1TicketRecord>();
  private readonly documents = new Map<string, V1KnowledgeDocumentRecord>();
  private readonly chunks = new Map<string, V1KnowledgeChunkRecord>();
  private readonly assistantConfigs = new Map<string, V1AssistantConfigRecord>();
  private readonly promptVersions = new Map<string, V1AssistantPromptVersionRecord[]>();
  private readonly aiRuns = new Map<string, V1AiRunRecord>();
  private readonly widgetInstallations = new Map<string, V1WidgetInstallationRecord>();
  private readonly widgetSessionsByHash = new Map<string, V1WidgetSessionRecord>();
  private readonly widgetSessionsById = new Map<string, V1WidgetSessionRecord>();
  private readonly voiceSessions = new Map<string, V1VoiceSessionRecord>();
  private readonly voiceIdempotencyBindings = new Map<
    string,
    {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly requestHash: string;
      readonly sessionId: string;
      status: 'reserved' | 'settled' | 'released' | 'expired';
      reservedAmount: number;
      settledAmount: number | null;
      expiresAtMs: number;
    }
  >();
  private readonly voiceStartInFlight = new Map<
    string,
    {
      readonly requestHash: string;
      readonly promise: Promise<V1VoiceSessionRecord>;
    }
  >();
  private readonly voiceTurnIdempotencyBindings = new Map<
    string,
    {
      readonly tenantId: string;
      readonly sessionId: string;
      readonly idempotencyKey: string;
      readonly requestHash: string;
      readonly result: {
        readonly session: V1VoiceSessionRecord;
        readonly aiTurn?: OrchestrateAiTurnOutput;
      };
    }
  >();
  private readonly voiceTurnInFlight = new Map<
    string,
    {
      readonly requestHash: string;
      readonly promise: Promise<{
        readonly session: V1VoiceSessionRecord;
        readonly aiTurn?: OrchestrateAiTurnOutput;
      }>;
    }
  >();
  private readonly teamMembers = new Map<string, V1TeamMemberRecord>();
  private readonly workspaceSettings = new Map<string, V1WorkspaceSettingsRecord>();
  private readonly portalAccounts = new Map<string, V1CustomerPortalAccountRecord>();
  private readonly customerClaimInvitations = new Map<string, V1CustomerClaimInvitationRecord>();
  private readonly notifications = new Map<string, V1NotificationRecord>();
  private readonly tenantsById = new Map<string, V1TenantSummaryDto>();
  private readonly teamInvitations = new Map<
    string,
    { readonly record: V1TeamInvitationRecord; readonly tokenHash: string }
  >();
  private readonly dataPrivacyRequests = new Map<string, V1DataPrivacyRequestRecord>();
  private readonly channelIntegrations = new Map<string, V1ChannelIntegrationRecord>();
  private readonly webhookEndpoints = new Map<
    string,
    { readonly record: V1WebhookEndpointRecord; readonly signingSecret: string }
  >();
  private readonly webhookDeliveryLogs = new Map<string, V1WebhookDeliveryLogRecord>();
  private readonly tenantSubscriptions = new Map<string, V1TenantSubscriptionRecord>();
  private readonly seededTenants = new Set<string>();
  private readonly portalRateLimits = new Map<string, { windowStartMs: number; count: number }>();
  private readonly businessRegistrationIdempotency = new Map<
    string,
    { readonly requestHash: string; readonly result: V1BusinessRegistrationResult }
  >();

  constructor(seedDefaultTenant = true) {
    if (seedDefaultTenant) {
      this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);
    }
  }

  public getRecordedAiRuns(): readonly V1AiRunRecord[] {
    return Array.from(this.aiRuns.values());
  }

  public getWidgetSessionRecordById(id: string): V1WidgetSessionRecord | undefined {
    return this.widgetSessionsById.get(id);
  }

  public setWidgetSessionExpiresAtForTest(sessionId: string, expiresAtIso: string): void {
    const existing = this.widgetSessionsById.get(sessionId);
    if (!existing) return;
    const updated: V1WidgetSessionRecord = { ...existing, expiresAt: expiresAtIso };
    this.widgetSessionsById.set(sessionId, updated);
    this.widgetSessionsByHash.set(updated.sessionTokenHash, updated);
  }

  public ensureTenantSeeded(tenantId: string): void {
    if (this.seededTenants.has(tenantId)) return;
    this.seededTenants.add(tenantId);

    if (tenantId !== DEFAULT_SANDBOX_TENANT_ID) {
      this.assistantConfigs.set(tenantId, {
        tenantId,
        assistantName: 'دستیار هوشمند سازمانی',
        personaInstructions: 'پاسخگوی رسمی و مستند به اسناد منتشرشده کسب‌وکار.',
        tone: 'formal_technical',
        primaryLanguage: 'fa-IR',
        textModel: 'gemini-4-hydrogen',
        embeddingModel: 'gemini-embedding-2',
        voiceModel: 'gemini-3.8-live',
        confidenceThreshold: 0.75,
        strictGroundingOnly: true,
        priceDisclosureGuardrail: true,
        promptInjectionShield: true,
        autoCreateTicketOnHandoff: true,
        fallbackMessage: 'برای بررسی دقیق‌تر، گفتگو به کارشناس انسانی ارجاع شد.',
        escalationTriggers: ['درخواست اپراتور انسانی', 'شکایت رسمی'],
        updatedAt: '2026-11-15T09:00:00Z',
      });
      this.widgetInstallations.set(tenantId, {
        id: `wdg-inst-${tenantId}`,
        tenantId,
        publicWidgetKey: `wdg_${tenantId.replace(/[^a-zA-Z0-9]/g, '_')}_v1`,
        widgetTitle: 'پشتیبانی آنلاین و مشاوره',
        welcomeMessage: 'سلام! چطور می‌توانم به شما کمک کنم؟',
        primaryColor: '#0F172A',
        accentColor: '#0284C7',
        position: 'bottom-left',
        allowedDomains: ['localhost', '127.0.0.1'],
        enableVoiceBeta: false,
        enableProactiveGreeting: true,
        rateLimitPerMinute: 20,
        isActive: true,
        updatedAt: '2026-11-15T09:00:00Z',
      });
      this.workspaceSettings.set(tenantId, {
        tenantId,
        tenantSlug: tenantId,
        displayNameFa: `محیط کاری (${tenantId})`,
        legalNameFa: `شرکت تجاری (${tenantId})`,
        supportPhone: '021-41482000',
        supportEmail: 'support@example.ir',
        workingHoursFa: 'شنبه تا چهارشنبه ۰۸:۳۰ تا ۱۷:۰۰',
        primaryDomain: 'localhost',
        customerPortalRegistrationEnabled: false,
        updatedAt: '2026-11-15T09:00:00Z',
      });
      if (!this.tenantsById.has(tenantId)) {
        const nowIso = new Date().toISOString();
        this.tenantsById.set(tenantId, {
          id: tenantId,
          name: `محیط کاری (${tenantId})`,
          slug: tenantId,
          status: 'active',
          planId: 'growth',
          primaryDomain: 'localhost',
          domainVerifiedAt: null,
          displayNameFa: `محیط کاری (${tenantId})`,
          supportPhone: '021-41482000',
          supportEmail: 'support@example.ir',
          workingHoursFa: 'شنبه تا چهارشنبه ۰۸:۳۰ تا ۱۷:۰۰',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      this.ensureDefaultTenantBillingAndChannels(tenantId);
      return;
    }

    const seedDocs: {
      id: string;
      code: string;
      title: string;
      category: V1KnowledgeDocumentRecord['category'];
      fileType: V1KnowledgeDocumentRecord['fileType'];
      version: string;
      status: V1KnowledgeDocumentRecord['status'];
      approvalState: V1KnowledgeDocumentRecord['approvalState'];
      summary: string;
      authoritativeFor: string[];
      content: string;
    }[] = [
      {
        id: 'doc-arasb-veh-11',
        code: 'ARASB-VEH-v1.1',
        title: 'کاتالوگ جامع خودروهای تجاری و کشنده‌های ارس خودرو دیزل (آراسب دیزل)',
        category: 'vehicle_catalog',
        fileType: 'CSV',
        version: '1.1',
        status: 'published',
        approvalState: 'published',
        summary:
          'مشخصات فنی کشنده‌های شاکمن X5000 (۵۲۰ اسب بخار)، کامیون باری L3000 و کامیونت ۶ تن شکموتو.',
        authoritativeFor: ['مشخصات فنی کشنده X5000', 'کامیون باری L3000', 'کامیونت ۶ تن شکموتو', 'کامیونت ۹ تن شکموتو'],
        content: [
          '# کشنده شاکمن X5000 (SHACMAN X5000 520HP)\nکشنده شاکمن X5000 مجهز به پیشرانه کامینز ۱۳ لیتری (Cummins ISM13) با قدرت ۵۲۰ اسب بخار و استاندارد آلایندگی یورو ۵ (EGR+SCR) است. گیربکس اتوماتیک ۱۲ سرعته Fast Gear با ریتاردر هیدرولیکی ۵ مرحله‌ای Voith، دو تخت خواب، بخاری درجا، کولر درجا و سیستم ترمز اضطراری هوشمند AEBS و رادار خط‌خوان LDWS از تجهیزات استاندارد این کشنده در ارس خودرو دیزل است.',
          '# کامیون باری شاکمن L3000 (SHACMAN L3000 19 Ton)\nکامیون باری ۱۹ تن شاکمن L3000 مناسب حمل بار بین‌شهری و پخش سراسری، مجهز به موتور کامینز ۶ سیلندر خطی با توان ۲۷۰ اسب بخار و گیربکس ۸ سرعته دستی سنکرونیزه Fast است.',
          '# کامیونت ۶ تن شکموتو (SHACMOTO 6 Ton / کامیونت کاما ۶ تن)\nکامیونت ۶ تن شکموتو (کاما) دارای موتور کامینز ۳.۸ لیتری ۱۵۴ اسب بخار، گیربکس ۶ سرعته Fast، ترمز بادی دو مداره مجهز به ABS+EBD و شاسی تقویت‌شده برای کاربری‌های مسقف، یخچال‌دار و باری فلزی است.',
          '# کامیونت ۹ تن شکموتو (SHACMOTO 9 Ton / کامیونت کاما ۹ تن)\nکامیونت ۹ تن شکموتو (کاما ۹ تن) مجهز به موتور کامینز ۴.۵ لیتری با قدرت ۱۶۸ اسب بخار، گیربکس ۶ سرعته سنکرونیزه، کروز کنترل، سیستم مالتی‌مدیا و کابین خواب‌دار استاندارد است.\n\nموعد تحویل این محصول در بخشنامه فروش نقدی ۳۰ روز کاری ثبت شده است.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-pol-price-11',
        code: 'ARASB-POL-PRICE-v1.1',
        title: 'سیاست افشای قیمت، پیش‌فاکتور و مدیریت ابهامات قیمتی (Price Disclosure Policy)',
        category: 'price_policy',
        fileType: 'MD',
        version: '1.1',
        status: 'published',
        approvalState: 'published',
        summary:
          'قواعد سخت‌گیرانه عدم اعلام قیمت بدون منبع معتبر و ارجاع اجباری پرونده‌های مبهم مانند SRC-SHA-061.',
        authoritativeFor: ['قیمت محصولات', 'شرایط لیزینگ', 'پرونده ابهام قیمت SRC-SHA-061'],
        content: [
          '# سیاست افشای قیمت و صدور پیش‌فاکتور ارس خودرو دیزل (ARASB-POL-PRICE-v1.1)\n۱. دستیار هوشمند تنها مجاز به اعلام قیمت‌های مصوبی است که در آخرین بخشنامهٔ رسمی فروش ثبت شده باشند.',
          '۲. پروندهٔ ابهام قیمت SRC-SHA-061: در منبع وب‌سایت برای کامیونت ۶ تن شکموتو میان عدد ۵,۰۰۰,۰۰۰,۰۰۰ تومان و متن «چهار میلیارد و پانصد میلیون تومان» تضاد عددی وجود دارد. اعلام قیمت قطعی برای کامیونت ۶ تن شکموتو توسط هوش مصنوعی اکیداً ممنوع است و باید فوراً به کارشناس فروش انسانی ارجاع شود.',
          '۳. پیش‌فاکتور رسمی تنها پس از استعلام کد ملی/شناسه ملی در سامانه CRM و تأیید واحد مالی صادر می‌گردد و اعتبار پیش‌فاکتورهای فروش نقدی ۴۸ ساعت کاری است.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-camp-11',
        code: 'ARASB-CAMP-v1.1',
        title: 'کمپین‌های فروش نقدی و اقساطی لیزینگ ارس خودرو دیزل',
        category: 'sales_campaign',
        fileType: 'CSV',
        version: '1.1',
        status: 'published',
        approvalState: 'published',
        summary:
          'شرایط فروش لیزینگ کشنده X5000 با پیش‌پرداخت ۵۰ درصد و بازپرداخت ۳۶ ماهه و تحویل ۳۰ روز کاری.',
        authoritativeFor: ['شرایط فروش اقساطی X5000', 'لیزینگ بانکی', 'زمان تحویل کشنده'],
        content: [
          '# شرایط فروش اقساطی و لیزینگ کشنده شاکمن X5000 (ARASB-CAMP-v1.1)\nدر طرح فروش لیزینگ پاییز ارس خودرو دیزل، کشنده شاکمن X5000 با پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام، ۱۰ درصد زمان تحویل و الباقی در قالب تسهیلات لیزینگ ۳۶ ماهه عرضه می‌شود.',
          'موعد تحویل در طرح نقدی ۳۰ روز کاری و در طرح لیزینگ ۴۵ روز کاری پس از تکمیل پرونده و تأیید ضامن بانکی است. سند خودرو تا پایان تسویه اقساط در رهن شرکت لیزینگ باقی می‌ماند و مالیات بر ارزش افزوده و هزینه شماره‌گذاری طبق تعرفه قانونی محاسبه می‌شود.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-war-10',
        code: 'ARASB-WAR-v1.0',
        title: 'ضوابط گارانتی، سرویس اولیه و تأمین قطعات یدکی (ARASB-PARTS-v1.1)',
        category: 'warranty_terms',
        fileType: 'MD',
        version: '1.0',
        status: 'published',
        approvalState: 'published',
        summary:
          'گارانتی ۲ سال یا ۲۰۰ هزار کیلومتر کشنده‌های شاکمن و الزام سرویس اولیه در ۵۰۰۰ کیلومتر.',
        authoritativeFor: ['گارانتی شاکمن', 'سرویس اولیه ۵۰۰۰ کیلومتر', 'قطعات یدکی و فیلتر واکس'],
        content: [
          '# ضوابط گارانتی و خدمات پس از فروش ارس خودرو دیزل (ARASB-WAR-v1.0)\nکلیه کشنده‌های شاکمن X5000 و محصولات تجاری دارای ۲ سال یا ۲۰۰,۰۰۰ کیلومتر (هرکدام زودتر فرا برسد) گارانتی رسمی قوای محرکه (موتور، گیربکس و دیفرانسیل) هستند.',
          'انجام سرویس اولیه در کارکرد ۴,۵۰۰ تا ۵,۵۰۰ کیلومتر در عاملیت‌های مجاز ارس خودرو دیزل الزامی است و عدم مراجعه در این بازه موجب ابطال گارانتی موتور و گیربکس می‌شود.',
          'تأمین قطعات یدکی اصلی (شامل کیت کلاچ، فیلترهای اصلی کامینز، سنسور NOx و قطعات بدنه) از انبار مرکزی شهریار ظرف ۲۴ تا ۷۲ ساعت به سراسر کشور ارسال می‌گردد.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-draft-99',
        code: 'ARASB-DRAFT-2027',
        title: 'پیش‌نویس بخشنامه آزمایشی سال آینده (غیرمنتشر - Draft)',
        category: 'general',
        fileType: 'MD',
        version: '0.1',
        status: 'draft',
        approvalState: 'draft',
        summary: 'سند پیش‌نویس داخلی که نباید در بازیابی RAG مشتریان استفاده شود.',
        authoritativeFor: [],
        content:
          'این سند پیش‌نویس آزمایشی (DRAFT_INTERNAL_ONLY_SECRET_CODE_9988) است و هنوز تصویب نشده است.',
      },
    ];

    for (const seed of seedDocs) {
      const normalized = normalizePersianKnowledgeText(seed.content);
      const checksum = computeSha256Hex(`${seed.code}:${seed.version}:${normalized}`);
      const sections = seed.content.split('\n\n').filter(Boolean);
      const docRecord: V1KnowledgeDocumentRecord = {
        id: seed.id,
        tenantId,
        code: seed.code,
        title: seed.title,
        category: seed.category,
        fileType: seed.fileType,
        fileSizeBytes: Buffer.byteLength(seed.content, 'utf8'),
        storagePath: `${tenantId}/${seed.code}/v${seed.version}/${seed.id}.${seed.fileType.toLowerCase()}`,
        version: seed.version,
        status: seed.status,
        approvalState: seed.approvalState,
        checksumSha256: checksum,
        normalizedContent: normalized,
        summary: seed.summary,
        chunkCount: sections.length,
        embeddingProvider: 'deterministic_hybrid_64d',
        embeddingModel: 'deterministic-hybrid-64d',
        embeddingDimension: 64,
        authoritativeFor: seed.authoritativeFor,
        errorMessage: null,
        createdAt: '2026-11-15T08:00:00Z',
        updatedAt: '2026-11-15T09:00:00Z',
      };
      this.documents.set(docRecord.id, docRecord);

      sections.forEach((sec, idx) => {
        const firstLine = sec.split('\n')[0]?.trim() ?? '';
        const sectionHeading = firstLine.startsWith('#')
          ? firstLine.replace(/^#+\s*/, '').trim()
          : seed.title;
        const normChunk = normalizePersianKnowledgeText(`${sectionHeading}\n${sec}`);
        const chunkId = `${seed.id}-chk-${idx + 1}`;
        this.chunks.set(chunkId, {
          id: chunkId,
          tenantId,
          documentId: seed.id,
          documentCode: seed.code,
          documentTitle: seed.title,
          documentVersion: seed.version,
          chunkIndex: idx,
          headingContext: sectionHeading,
          content: sec,
          normalizedContent: normChunk,
          tokenEstimate: Math.ceil(normChunk.split(/\s+/).length * 1.3),
          checksumSha256: computeSha256Hex(normChunk),
          embedding: computeDeterministicVector64(normChunk),
          metadata: seed.status === 'published' && seed.approvalState === 'published'
            ? approveKnowledgeChunkMetadata(
                {
                  source_version: docRecord.version,
                  source_document_ingested_at: docRecord.updatedAt,
                  source_kind: 'in_memory_published_fixture',
                  source_freshness_policy: 'fixture_only; source date not recorded',
                  source_fact_validation: 'in_memory_fixture_not_independently_verified',
                  publication_authorization: {
                    basis: 'in_memory_published_fixture',
                    recorded_at: docRecord.updatedAt,
                  },
                },
                sec,
                docRecord.updatedAt,
              ) ?? {}
            : {
                approval_status: 'pending_review',
                customer_facing_eligible: false,
                publication_scope: 'pending_review',
              },
          embeddingProvider: 'deterministic_hybrid_64d',
          embeddingModel: 'deterministic-hybrid-64d',
          embeddingDimension: 64,
          createdAt: '2026-11-15T08:00:00Z',
        });
      });
    }

    const seedCustomers: V1CustomerRecord[] = [
      {
        id: 'cust-arasb-101',
        tenantId,
        externalRef: 'CRM-ARASB-101',
        fullName: 'حاج مهدی رضایی',
        companyName: 'شرکت حمل‌ونقل بین‌المللی ستاره ترابر تبریز',
        phone: '09141158890',
        email: 'm.rezaei@setarehtarabar.ir',
        city: 'تبریز',
        segment: 'fleet_enterprise',
        leadStage: 'proforma_issued',
        interestedProduct: 'کشنده شاکمن X5000 (۳ دستگاه)',
        tags: ['خریدار ناوگانی', 'لیزینگ بانکی', 'VIP'],
        notesSummary:
          'متقاضی خرید ۳ دستگاه کشنده X5000؛ مدارک اعتبارسنجی به واحد مالی ارسال شده است.',
        lastInteractionAt: '2026-11-15T09:42:00Z',
        createdAt: '2026-11-01T10:00:00Z',
        updatedAt: '2026-11-15T09:42:00Z',
      },
      {
        id: 'cust-arasb-102',
        tenantId,
        externalRef: 'CRM-ARASB-102',
        fullName: 'مهندس کاوه شریفی',
        companyName: 'پخش مواد غذایی پارس گستر البرز',
        phone: '09123409912',
        email: 'k.sharifi@parsgostar.co.ir',
        city: 'کرج',
        segment: 'owner_operator',
        leadStage: 'qualified',
        interestedProduct: 'کامیونت ۶ تن شکموتو (یخچال‌دار)',
        tags: ['کامیونت ۶ تن', 'نیازمند اعلام قیمت کارشناس'],
        notesSummary:
          'استعلام قیمت قطعی کامیونت ۶ تن شکموتو؛ به دلیل ابهام SRC-SHA-061 در صف تماس کارشناس فروش است.',
        lastInteractionAt: '2026-11-15T09:35:00Z',
        createdAt: '2026-11-05T11:20:00Z',
        updatedAt: '2026-11-15T09:35:00Z',
      },
      {
        id: 'cust-arasb-103',
        tenantId,
        externalRef: 'CRM-ARASB-103',
        fullName: 'سهراب محمدی',
        companyName: 'راننده مالک خودران (مستقل)',
        phone: '09187114420',
        email: 'sohrab.mohammadi@gmail.com',
        city: 'سنندج',
        segment: 'owner_operator',
        leadStage: 'after_sales',
        interestedProduct: 'خدمات گارانتی و سرویس اولیه X5000',
        tags: ['سرویس اولیه ۵۰۰۰ کیلومتر', 'گارانتی فعال'],
        notesSummary:
          'خریدار کشنده X5000 تحویل آبان‌ماه؛ هماهنگی نوبت سرویس اولیه در عاملیت مجاز.',
        lastInteractionAt: '2026-11-15T08:50:00Z',
        createdAt: '2026-10-20T09:00:00Z',
        updatedAt: '2026-11-15T08:50:00Z',
      },
    ];
    for (const c of seedCustomers) {
      this.customers.set(c.id, c);
    }

    const seedConversations: V1ConversationRecord[] = [
      {
        id: 'conv-arasb-201',
        tenantId,
        customerId: 'cust-arasb-101',
        customerName: 'حاج مهدی رضایی',
        customerCompany: 'شرکت حمل‌ونقل بین‌المللی ستاره ترابر تبریز',
        customerPhone: '09141158890',
        customerEmail: 'm.rezaei@setarehtarabar.ir',
        subject: 'استعلام شرایط فروش اقساطی و پیش‌پرداخت کشنده شاکمن X5000',
        channel: 'web_chat',
        status: 'ai_handling',
        priority: 'high',
        assignedAgentName: 'دستیار هوشمند رادموکس',
        aiHandled: true,
        aiConfidence: 0.94,
        handoffReason: null,
        unreadCount: 0,
        tags: ['شاکمن X5000', 'لیزینگ ۳۶ ماهه'],
        lastMessagePreview:
          'پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام و بازپرداخت ۳۶ ماهه لیزینگ است.',
        lastMessageAt: '2026-11-15T09:42:00Z',
        createdAt: '2026-11-15T09:30:00Z',
        updatedAt: '2026-11-15T09:42:00Z',
        messages: [
          {
            id: 'msg-201-1',
            tenantId,
            conversationId: 'conv-arasb-201',
            senderType: 'customer',
            senderName: 'حاج مهدی رضایی',
            body: 'سلام، برای خرید ۳ دستگاه کشنده شاکمن X5000 شرایط اقساطی و زمان تحویل چطور است؟',
            isInternalNote: false,
            confidence: null,
            citations: [],
            createdAt: '2026-11-15T09:30:00Z',
          },
          {
            id: 'msg-201-2',
            tenantId,
            conversationId: 'conv-arasb-201',
            senderType: 'ai_assistant',
            senderName: 'دستیار هوشمند رادموکس',
            body: 'سلام جناب رضایی؛ بر اساس بخشنامه رسمی فروش (ARASB-CAMP-v1.1)، کشنده شاکمن X5000 با پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام، ۱۰ درصد زمان تحویل و تسهیلات لیزینگ ۳۶ ماهه عرضه می‌شود.',
            isInternalNote: false,
            confidence: 0.94,
            citations: [
              {
                sourceCode: 'ARASB-CAMP-v1.1',
                sourceTitle: 'کمپین‌های فروش نقدی و اقساطی لیزینگ ارس خودرو دیزل',
                excerpt:
                  'پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام، ۱۰ درصد زمان تحویل و الباقی در قالب تسهیلات لیزینگ ۳۶ ماهه عرضه می‌شود.',
              },
            ],
            createdAt: '2026-11-15T09:31:00Z',
          },
        ],
      },
      {
        id: 'conv-arasb-202',
        tenantId,
        customerId: 'cust-arasb-102',
        customerName: 'مهندس کاوه شریفی',
        customerCompany: 'پخش مواد غذایی پارس گستر البرز',
        customerPhone: '09123409912',
        customerEmail: 'k.sharifi@parsgostar.co.ir',
        subject: 'استعلام قیمت قطعی کامیونت ۶ تن شکموتو (توقف هوشمند SRC-SHA-061)',
        channel: 'website_widget',
        status: 'handoff_pending',
        priority: 'urgent',
        assignedAgentName: 'واحد فروش سازمانی (در انتظار اپراتور)',
        aiHandled: false,
        aiConfidence: null,
        handoffReason:
          'سیاست افشای قیمت (ARASB-POL-PRICE-v1.1): وجود ابهام قیمت در منبع SRC-SHA-061 برای کامیونت ۶ تن شکموتو.',
        unreadCount: 1,
        tags: ['ابهام قیمت SRC-SHA-061', 'ارجاع به کارشناس'],
        lastMessagePreview:
          'به دلیل وجود ابهام عددی در منبع SRC-SHA-061، گفتگو به کارشناس فروش ارجاع شد.',
        lastMessageAt: '2026-11-15T09:35:00Z',
        createdAt: '2026-11-15T09:33:00Z',
        updatedAt: '2026-11-15T09:35:00Z',
        messages: [
          {
            id: 'msg-202-1',
            tenantId,
            conversationId: 'conv-arasb-202',
            senderType: 'customer',
            senderName: 'مهندس کاوه شریفی',
            body: 'قیمت قطعی کامیونت ۶ تن شکموتو در سایت ۵ میلیارد است یا ۴ میلیارد و ۵۰۰ میلیون؟',
            isInternalNote: false,
            confidence: null,
            citations: [],
            createdAt: '2026-11-15T09:33:00Z',
          },
          {
            id: 'msg-202-2',
            tenantId,
            conversationId: 'conv-arasb-202',
            senderType: 'ai_assistant',
            senderName: 'دستیار هوشمند رادموکس',
            body: 'بر اساس سیاست افشای قیمت (ARASB-POL-PRICE-v1.1)، به دلیل وجود ابهام عددی در منبع SRC-SHA-061 برای کامیونت ۶ تن شکموتو، اعلام قیمت قطعی مجاز نیست و درخواست شما به کارشناس فروش ارجاع گردید.',
            isInternalNote: false,
            confidence: null,
            citations: [
              {
                sourceCode: 'ARASB-POL-PRICE-v1.1',
                sourceTitle: 'سیاست افشای قیمت، پیش‌فاکتور و مدیریت ابهامات قیمتی',
                excerpt:
                  'اعلام قیمت قطعی برای کامیونت ۶ تن شکموتو توسط هوش مصنوعی اکیداً ممنوع است.',
              },
            ],
            createdAt: '2026-11-15T09:34:00Z',
          },
        ],
      },
    ];
    for (const conv of seedConversations) {
      this.conversations.set(conv.id, conv);
    }

    const seedTickets: V1TicketRecord[] = [
      {
        id: 'tkt-arasb-301',
        tenantId,
        ticketCode: 'TKT-1405-881',
        title: 'صدور پیش‌فاکتور رسمی و رفع ابهام قیمت کامیونت ۶ تن شکموتو (SRC-SHA-061)',
        description:
          'مشتری مهندس کاوه شریفی درخواست پیش‌فاکتور رسمی برای کامیونت ۶ تن شکموتو دارد.',
        category: 'sales_proforma',
        priority: 'urgent',
        status: 'escalated',
        customerId: 'cust-arasb-102',
        customerName: 'مهندس کاوه شریفی',
        linkedConversationId: 'conv-arasb-202',
        assigneeName: 'سارا کاظمی (سرپرست فروش)',
        slaDueAt: '2026-11-15T14:00:00Z',
        resolutionSummary: null,
        createdAt: '2026-11-15T09:35:00Z',
        updatedAt: '2026-11-15T09:35:00Z',
        events: [
          {
            id: 'tevt-301-1',
            tenantId,
            ticketId: 'tkt-arasb-301',
            actorName: 'موتور ارکستراسیون رادموکس',
            eventType: 'created',
            toStatus: 'escalated',
            commentBody:
              'ایجاد خودکار تیکت پس از توقف ایمن هوش مصنوعی در پرونده ابهام قیمت SRC-SHA-061.',
            createdAt: '2026-11-15T09:35:00Z',
          },
        ],
      },
      {
        id: 'tkt-arasb-302',
        tenantId,
        ticketCode: 'TKT-1405-882',
        title: 'نوبت‌دهی سرویس اولیه ۵۰۰۰ کیلومتر کشنده شاکمن X5000 در عاملیت تبریز',
        description:
          'ثبت درخواست پذیرش گارانتی و تعویض روغن و فیلترهای اولیه کامینز برای کشنده تحویلی آبان‌ماه.',
        category: 'warranty_service',
        priority: 'medium',
        status: 'in_progress',
        customerId: 'cust-arasb-103',
        customerName: 'سهراب محمدی',
        linkedConversationId: null,
        assigneeName: 'فرهاد نوری (پشتیبانی فنی و گارانتی)',
        slaDueAt: '2026-11-16T12:00:00Z',
        resolutionSummary: null,
        createdAt: '2026-11-15T08:50:00Z',
        updatedAt: '2026-11-15T09:10:00Z',
        events: [
          {
            id: 'tevt-302-1',
            tenantId,
            ticketId: 'tkt-arasb-302',
            actorName: 'فرهاد نوری',
            eventType: 'status_changed',
            fromStatus: 'open',
            toStatus: 'in_progress',
            commentBody: 'استعلام ظرفیت پذیرش عاملیت مجاز کد ۲۱۴ انجام شد.',
            createdAt: '2026-11-15T09:10:00Z',
          },
        ],
      },
    ];
    for (const tkt of seedTickets) {
      this.tickets.set(tkt.id, tkt);
    }

    this.assistantConfigs.set(tenantId, {
      tenantId,
      assistantName: 'دستیار هوشمند رادموکس (ارس خودرو دیزل)',
      personaInstructions:
        'پاسخگوی رسمی، دقیق و مستند به کاتالوگ‌های فنی شاکمن و بخشنامه‌های فروش ارس خودرو دیزل.',
      tone: 'formal_technical',
      primaryLanguage: 'fa-IR',
      textModel: 'gemini-4-hydrogen',
      embeddingModel: 'gemini-embedding-2',
      voiceModel: 'gemini-3.8-live',
      confidenceThreshold: 0.78,
      strictGroundingOnly: true,
      priceDisclosureGuardrail: true,
      promptInjectionShield: true,
      autoCreateTicketOnHandoff: true,
      fallbackMessage:
        'برای اعلام رقم قطعی، صدور پیش‌فاکتور رسمی یا بررسی تخصصی این مورد، گفتگو به کارشناس فروش و پشتیبانی ارس خودرو دیزل ارجاع شد.',
      escalationTriggers: [
        'ابهام قیمت کامیونت ۶ تن شکموتو (SRC-SHA-061)',
        'درخواست تخفیف ویژه ناوگانی یا تهاتر',
        'شکایت گارانتی یا توقف ناوگان در جاده',
        'درخواست مستقیم اپراتور انسانی',
      ],
      updatedAt: '2026-11-15T09:00:00Z',
    });

    this.widgetInstallations.set(tenantId, {
      id: 'wdg-inst-arasb-001',
      tenantId,
      publicWidgetKey: 'fixture-public-widget-key',
      widgetTitle: 'مشاوره آنلاین فروش و خدمات ارس خودرو دیزل',
      welcomeMessage:
        'سلام! من دستیار هوشمند ارس خودرو دیزل هستم. درباره مشخصات کشنده شاکمن X5000، شرایط لیزینگ یا خدمات گارانتی بپرسید.',
      primaryColor: '#0F172A',
      accentColor: '#0284C7',
      position: 'bottom-left',
      allowedDomains: ['localhost', '127.0.0.1', 'arasbdiesel.com', 'portal.arasbdiesel.com'],
      enableVoiceBeta: false,
      enableProactiveGreeting: true,
      rateLimitPerMinute: 30,
      isActive: true,
      updatedAt: '2026-11-15T09:00:00Z',
    });

    this.voiceSessions.set('voice-arasb-401', {
      id: 'voice-arasb-401',
      tenantId,
      conversationId: 'conv-arasb-201',
      customerId: 'cust-arasb-101',
      portalAccountId: 'cpa-arasb-101',
      firebaseUid: 'portal-customer-arasb-101',
      customerName: 'حاج مهدی رضایی',
      customerPhone: '09141158890',
      direction: 'web_rtc',
      status: 'completed',
      modelUsed: 'gemini-3.8-live',
      connectionMode: 'partial_text_relay',
      implementationStatus: 'PARTIAL',
      ephemeralTokenSupported: false,
      diagnosticReasonFa:
        'نشست آزمایشی ثبت رونوشت متنی (Text-Relay Fallback). جریان صوتی دوطرفه WebSocket Gemini Live هنوز فعال نشده است.',
      turnCount: 2,
      durationSeconds: 145,
      transcript: [
        {
          id: 'vt-1',
          speaker: 'customer',
          speakerLabel: 'حاج مهدی رضایی',
          text: 'سلام، توان موتور کشنده شاکمن X5000 چند اسب بخار است و گیربکسش ساخت چه شرکتی است؟',
          timestamp: '۰۹:۲۰:۱۲',
        },
        {
          id: 'vt-2',
          speaker: 'ai_voice',
          speakerLabel: 'دستیار صوتی رادموکس',
          text: 'کشنده شاکمن X5000 مجهز به موتور کامینز ۱۳ لیتری با قدرت ۵۲۰ اسب بخار و گیربکس اتوماتیک ۱۲ سرعته Fast Gear به همراه ریتاردر ۵ مرحله‌ای Voith است.',
          timestamp: '۰۹:۲۰:۱۹',
          confidence: null,
          citations: [
            {
              sourceCode: 'ARASB-VEH-v1.1',
              sourceTitle: 'کاتالوگ جامع خودروهای تجاری و کشنده‌های ارس خودرو دیزل',
              excerpt:
                'پیشرانه کامینز ۱۳ لیتری با قدرت ۵۲۰ اسب بخار و گیربکس اتوماتیک ۱۲ سرعته Fast Gear',
            },
          ],
        },
      ],
      detectedEntities: ['شاکمن X5000', 'کامینز ۵۲۰ اسب بخار', 'Fast Gear'],
      groundedCitations: [
        {
          sourceCode: 'ARASB-VEH-v1.1',
          sourceTitle: 'کاتالوگ جامع خودروهای تجاری و کشنده‌های ارس خودرو دیزل',
          excerpt:
            'پیشرانه کامینز ۱۳ لیتری با قدرت ۵۲۰ اسب بخار و گیربکس اتوماتیک ۱۲ سرعته Fast Gear',
        },
      ],
      startedAt: '2026-11-15T09:20:00Z',
      endedAt: '2026-11-15T09:22:25Z',
    });

    const seedMembers: V1TeamMemberRecord[] = [
      {
        id: 'mem-arasb-01',
        tenantId,
        fullName: 'مهندس رادمهر کریمی',
        email: 'owner@arasbdiesel.com',
        roleName: 'tenant_owner',
        roleTitleFa: 'مالک مستأجر و مدیر ارشد سیستم (Tenant Owner)',
        departmentFa: 'مدیریت عامل و راهبری هوش مصنوعی',
        status: 'active',
        permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
        activeConversations: 1,
        lastActiveAt: '2026-11-15T09:45:00Z',
      },
      {
        id: 'mem-arasb-02',
        tenantId,
        fullName: 'سارا کاظمی',
        email: 's.kazemi@arasbdiesel.com',
        roleName: 'operations_manager',
        roleTitleFa: 'مدیر عملیات فروش و لیزینگ (Operations Manager)',
        departmentFa: 'فروش سازمانی و لیزینگ',
        status: 'active',
        permissions: ROLE_PERMISSION_MATRIX.operations_manager,
        activeConversations: 3,
        lastActiveAt: '2026-11-15T09:40:00Z',
      },
    ];
    for (const m of seedMembers) {
      this.teamMembers.set(m.id, m);
    }

    this.workspaceSettings.set(tenantId, {
      tenantId,
      tenantSlug: 'arasb-diesel',
      displayNameFa: 'ارس خودرو دیزل (آراسب دیزل — شاکمن)',
      legalNameFa: 'شرکت ارس خودرو دیزل (سهامی خاص)',
      supportPhone: '021-41482000',
      supportEmail: 'info@arasbdiesel.com',
      workingHoursFa: 'شنبه تا چهارشنبه ۰۸:۰۰ الی ۱۷:۰۰ — پنجشنبه‌ها ۰۸:۰۰ الی ۱۳:۰۰',
      primaryDomain: 'arasbdiesel.com',
      customerPortalRegistrationEnabled: true,
      updatedAt: '2026-11-15T09:00:00Z',
    });
    this.tenantsById.set(tenantId, {
      id: tenantId,
      name: 'ارس خودرو دیزل (آراسب دیزل — شاکمن)',
      slug: 'arasb-diesel',
      status: 'active',
      planId: 'enterprise',
      primaryDomain: 'arasbdiesel.com',
      domainVerifiedAt: '2026-11-15T09:00:00Z',
      displayNameFa: 'ارس خودرو دیزل (آراسب دیزل — شاکمن)',
      supportPhone: '021-41482000',
      supportEmail: 'info@arasbdiesel.com',
      workingHoursFa: 'شنبه تا چهارشنبه ۰۸:۰۰ الی ۱۷:۰۰ — پنجشنبه‌ها ۰۸:۰۰ الی ۱۳:۰۰',
      createdAt: '2026-11-01T08:00:00Z',
      updatedAt: '2026-11-15T09:00:00Z',
    });
    this.ensureDefaultTenantBillingAndChannels(tenantId);

    const initialConfig = this.assistantConfigs.get(tenantId)!;
    this.promptVersions.set(tenantId, [
      {
        id: `pv-${tenantId}-v1`,
        tenantId,
        versionNumber: 1,
        versionLabel: 'v1.0 (پیکربندی پایه مصوب)',
        assistantName: initialConfig.assistantName,
        personaInstructions: initialConfig.personaInstructions,
        tone: initialConfig.tone,
        confidenceThreshold: initialConfig.confidenceThreshold,
        strictGroundingOnly: initialConfig.strictGroundingOnly,
        priceDisclosureGuardrail: initialConfig.priceDisclosureGuardrail,
        promptInjectionShield: initialConfig.promptInjectionShield,
        autoCreateTicketOnHandoff: initialConfig.autoCreateTicketOnHandoff,
        fallbackMessage: initialConfig.fallbackMessage,
        escalationTriggers: initialConfig.escalationTriggers,
        changeNote: 'نسخه اولیه دستورالعمل پاسخگویی مستند و سیاست افشای قیمت',
        createdByName: 'مهندس رادمهر کریمی',
        createdAt: '2026-11-15T09:00:00Z',
      },
    ]);

    const seedNotifications: V1NotificationRecord[] = [
      {
        id: 'notif-op-01',
        tenantId,
        recipientScope: 'operator',
        recipientAppUserId: null,
        recipientCustomerId: null,
        category: 'handoff',
        severity: 'urgent',
        title: 'ارجاع فوری قیمت کامیونت ۶ تن شکموتو (SRC-SHA-061)',
        body: 'گفتگوی مهندس کاوه شریفی به دلیل تضاد قیمتی بخشنامه نیاز به بررسی و تماس کارشناس فروش دارد.',
        referenceType: 'conversation',
        referenceId: 'conv-arasb-202',
        isRead: false,
        readAt: null,
        createdAt: '2026-11-15T09:35:00Z',
      },
      {
        id: 'notif-op-02',
        tenantId,
        recipientScope: 'operator',
        recipientAppUserId: null,
        recipientCustomerId: null,
        category: 'knowledge_review',
        severity: 'warning',
        title: 'سند پیش‌نویس ARASB-DRAFT-2027 در انتظار بررسی و انتشار',
        body: 'سند آزمایشی بخشنامه در وضعیت پیش‌نویس قرار دارد و در بازیابی مشتریان لحاظ نمی‌شود.',
        referenceType: 'knowledge_document',
        referenceId: 'doc-arasb-draft-99',
        isRead: false,
        readAt: null,
        createdAt: '2026-11-15T09:10:00Z',
      },
      {
        id: 'notif-cust-01',
        tenantId,
        recipientScope: 'customer',
        recipientAppUserId: null,
        recipientCustomerId: 'cust-arasb-101',
        category: 'ticket_update',
        severity: 'info',
        title: 'به‌روزرسانی پرونده لیزینگ ۳ دستگاه کشنده X5000',
        body: 'مدارک اعتبارسنجی شرکت ستاره ترابر تبریز توسط واحد مالی دریافت و در حال صدور پیش‌فاکتور است.',
        referenceType: 'ticket',
        referenceId: 'tkt-arasb-302',
        isRead: false,
        readAt: null,
        createdAt: '2026-11-15T09:42:00Z',
      },
    ];
    for (const n of seedNotifications) {
      this.notifications.set(n.id, n);
    }

    const defaultPortalAccount: V1CustomerPortalAccountRecord = {
      id: 'cpa-arasb-101',
      tenantId,
      customerId: 'cust-arasb-101',
      appUserId: null,
      firebaseUid: 'portal-customer-arasb-101',
      email: 'm.rezaei@setarehtarabar.ir',
      phone: '09141158890',
      fullName: 'حاج محمود رضایی',
      companyName: 'شرکت حمل‌ونقل بین‌المللی ستاره ترابر تبریز',
      status: 'active',
      emailVerified: true,
      locale: 'fa-IR',
      preferredLanguage: 'fa-IR',
      timezone: 'Asia/Tehran',
      notificationPreferences: {
        emailReplies: true,
        inAppReplies: true,
        ticketStatusUpdates: true,
        emailAlerts: true,
        smsAlerts: true,
        inAppAlerts: true,
      },
      consentPreferences: {
        aiConversationStorage: true,
        voiceTranscriptStorage: true,
        marketingFollowup: false,
      },
      recordingConsent: true,
      privacyConsent: true,
      deletionRequestedAt: null,
      lastSeenAt: '2026-11-15T09:42:00Z',
      lastLoginAt: '2026-11-15T09:42:00Z',
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-15T09:42:00Z',
    };
    this.portalAccounts.set(`${tenantId}:portal-customer-arasb-101`, defaultPortalAccount);
    this.portalAccounts.set(`${tenantId}:portal-acc-arasb-101`, defaultPortalAccount);

    const secondPortalAccount: V1CustomerPortalAccountRecord = {
      id: 'cpa-arasb-102',
      tenantId,
      customerId: 'cust-arasb-102',
      appUserId: null,
      firebaseUid: 'portal-customer-arasb-202',
      email: 'kazemi@alborzdist.ir',
      phone: '09123409911',
      fullName: 'مهندس سهراب کاظمی',
      companyName: 'شرکت پخش سراسری البرز',
      status: 'active',
      emailVerified: true,
      locale: 'fa-IR',
      preferredLanguage: 'fa-IR',
      timezone: 'Asia/Tehran',
      notificationPreferences: {
        emailReplies: true,
        inAppReplies: true,
        ticketStatusUpdates: true,
        emailAlerts: true,
        smsAlerts: true,
        inAppAlerts: true,
      },
      consentPreferences: {
        aiConversationStorage: true,
        voiceTranscriptStorage: true,
        marketingFollowup: false,
      },
      recordingConsent: true,
      privacyConsent: true,
      deletionRequestedAt: null,
      lastSeenAt: '2026-11-15T09:42:00Z',
      lastLoginAt: '2026-11-15T09:42:00Z',
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-15T09:42:00Z',
    };
    this.portalAccounts.set(`${tenantId}:portal-customer-arasb-202`, secondPortalAccount);
    this.portalAccounts.set(`${tenantId}:portal-acc-arasb-102`, secondPortalAccount);
  }

  private ensureDefaultTenantBillingAndChannels(tenantId: string): void {
    const nowIso = new Date().toISOString();
    if (!this.tenantSubscriptions.has(tenantId)) {
      const planCode: 'starter' | 'growth' | 'enterprise' =
        tenantId === DEFAULT_SANDBOX_TENANT_ID ? 'enterprise' : 'growth';
      const catalog = PLAN_CATALOG[planCode];
      const monthEnd = new Date(Date.now() + 30 * 86400_000).toISOString();
      this.tenantSubscriptions.set(tenantId, {
        tenantId,
        planCode,
        planNameFa: catalog.planNameFa,
        status: 'active',
        monthlyMessagesQuota: catalog.monthlyMessagesQuota,
        monthlyMessagesUsed: 0,
        voiceMinutesQuota: catalog.voiceMinutesQuota,
        voiceMinutesUsed: 0,
        knowledgeDocsQuota: catalog.knowledgeDocsQuota,
        knowledgeDocsUsed: 0,
        seatsQuota: catalog.seatsQuota,
        seatsUsed: 0,
        billingCycleStart: nowIso,
        billingCycleEnd: monthEnd,
        updatedAt: nowIso,
      });
    }

    const defaultChannels: readonly {
      type: V1ChannelIntegrationType;
      titleFa: string;
      status: V1ChannelIntegrationRecord['status'];
      summary: string;
    }[] = [
      {
        type: 'website_widget',
        titleFa: 'ویجت وب‌سایت رسمی',
        status: 'connected',
        summary: 'اسکریپت نصب عمومی با احراز دامنه و کلید ویجت',
      },
      {
        type: 'customer_portal',
        titleFa: 'پرتال اختصاصی مشتریان (App B)',
        status: 'connected',
        summary: 'پرتال احراز هویت‌شده با ایزولاسیون کامل مشتری',
      },
      {
        type: 'voice_live',
        titleFa: 'دستیار صوتی زنده (Web Audio)',
        status: 'connected',
        summary: 'کپچر AudioWorklet 16kHz و خروجی ۲۴ کیلوهرتز',
      },
      {
        type: 'whatsapp',
        titleFa: 'واتساپ بیزینس (Meta Cloud API)',
        status: 'disconnected',
        summary: 'نیازمند ثبت توکن Webhook و شماره تاییدشده کسب‌وکار',
      },
      {
        type: 'telegram',
        titleFa: 'ربات تلگرام پشتیبانی',
        status: 'disconnected',
        summary: 'اتصال با Bot Token و Webhook رمزنگاری‌شده',
      },
    ];
    for (const ch of defaultChannels) {
      const key = `${tenantId}:${ch.type}`;
      if (!this.channelIntegrations.has(key)) {
        this.channelIntegrations.set(key, {
          id: `chn-${tenantId}-${ch.type}`,
          tenantId,
          channelType: ch.type,
          displayNameFa: ch.titleFa,
          status: ch.status,
          endpointUrl: '',
          configSummary: ch.summary,
          lastVerifiedAt: ch.status === 'connected' ? nowIso : null,
          updatedAt: nowIso,
        });
      }
    }
  }

  private pushNotificationInternal(
    input: Omit<V1NotificationRecord, 'id' | 'isRead' | 'readAt' | 'createdAt'>,
  ): V1NotificationRecord {
    const id = `notif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const record: V1NotificationRecord = {
      ...input,
      id,
      isRead: false,
      readAt: null,
      createdAt: new Date().toISOString(),
    };
    this.notifications.set(id, record);
    publishTenantRealtimeEvent({
      type: 'notification.created',
      tenantId: input.tenantId,
      customerId: input.recipientScope === 'customer' ? input.recipientCustomerId : null,
      resourceId: id,
      summaryFa: input.title,
    });
    return record;
  }

  public async getDashboardMetrics(caller: V1CallerContext): Promise<V1DashboardMetricsSnapshot> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const tenantConversations = Array.from(this.conversations.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );
    const tenantTickets = Array.from(this.tickets.values()).filter(
      (t) => t.tenantId === caller.tenantId,
    );
    const tenantCustomers = Array.from(this.customers.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );
    const tenantDocs = Array.from(this.documents.values()).filter(
      (d) => d.tenantId === caller.tenantId,
    );
    const tenantChunks = Array.from(this.chunks.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );
    const tenantVoice = Array.from(this.voiceSessions.values()).filter(
      (v) => v.tenantId === caller.tenantId,
    );
    const tenantAiRuns = Array.from(this.aiRuns.values()).filter(
      (r) => r.tenantId === caller.tenantId,
    );

    const activeConversations = tenantConversations.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed',
    ).length;
    const aiHandledConversations = tenantConversations.filter((c) => c.aiHandled).length;
    const handoffPendingConversations = tenantConversations.filter(
      (c) => c.status === 'handoff_pending',
    ).length;
    const aiResolutionRatePercent = computeHonestAiResolutionRatePercent(
      tenantConversations.length,
      aiHandledConversations,
    );

    const openTicketsCount = tenantTickets.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;
    const urgentTicketsCount = tenantTickets.filter(
      (t) =>
        (t.priority === 'urgent' || t.priority === 'high') &&
        t.status !== 'resolved' &&
        t.status !== 'closed',
    ).length;
    const resolvedTicketsCount = tenantTickets.filter(
      (t) => t.status === 'resolved' || t.status === 'closed',
    ).length;
    const publishedDocumentsCount = tenantDocs.filter(
      (d) => d.status === 'published' && d.approvalState === 'published',
    ).length;

    const recentActivity = [
      ...tenantConversations.slice(0, 3).map((c) => ({
        id: `act-conv-${c.id}`,
        type: (c.status === 'handoff_pending' ? 'handoff' : 'conversation') as
          | 'conversation'
          | 'handoff',
        title: `${c.customerName} — ${c.subject}`,
        subtitle: c.lastMessagePreview,
        timestamp: c.lastMessageAt,
      })),
      ...tenantTickets.slice(0, 2).map((t) => ({
        id: `act-tkt-${t.id}`,
        type: 'ticket' as const,
        title: `${t.ticketCode}: ${t.title}`,
        subtitle: `وضعیت: ${t.status} · مسئول: ${t.assigneeName}`,
        timestamp: t.updatedAt,
      })),
      ...tenantVoice.slice(0, 2).map((v) => ({
        id: `act-voice-${v.id}`,
        type: 'voice' as const,
        title: `نشست صوتی ${v.customerName}`,
        subtitle: `وضعیت: ${v.status} · ${v.turnCount} نوبت`,
        timestamp: v.endedAt ?? v.startedAt,
      })),
    ].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    return {
      tenantId: caller.tenantId,
      dataMode: 'sandbox_memory',
      totalConversations: tenantConversations.length,
      activeConversations,
      aiHandledConversations,
      handoffPendingConversations,
      aiResolutionRatePercent,
      openTicketsCount,
      urgentTicketsCount,
      resolvedTicketsCount,
      totalCustomersCount: tenantCustomers.length,
      publishedDocumentsCount,
      totalKnowledgeChunksCount: tenantChunks.length,
      activeVoiceSessionsCount: tenantVoice.filter((v) => v.status === 'active').length,
      recentAiRunsCount: tenantAiRuns.length,
      recentActivity,
    };
  }

  private enrichInMemoryCustomer(c: V1CustomerRecord): V1CustomerRecord {
    const portalAcc = Array.from(this.portalAccounts.values()).find(
      (a) => a.tenantId === c.tenantId && a.customerId === c.id,
    );
    const totalConversationsCount = Array.from(this.conversations.values()).filter(
      (conv) => conv.tenantId === c.tenantId && conv.customerId === c.id,
    ).length;
    const openTicketsCount = Array.from(this.tickets.values()).filter(
      (t) =>
        t.tenantId === c.tenantId &&
        t.customerId === c.id &&
        t.status !== 'resolved' &&
        t.status !== 'closed',
    ).length;
    const voiceSessionsCount = Array.from(this.voiceSessions.values()).filter(
      (v) => v.tenantId === c.tenantId && v.customerId === c.id,
    ).length;
    const portalAccount: V1CustomerPortalAccountSummary | null = portalAcc
      ? {
          portalAccountId: portalAcc.id,
          status: portalAcc.status,
          emailVerified: Boolean(portalAcc.emailVerified),
          registeredAt: portalAcc.createdAt,
          lastLoginAt: portalAcc.lastLoginAt ?? null,
          lastSeenAt: portalAcc.lastSeenAt ?? null,
          privacyConsent: Boolean(portalAcc.privacyConsent),
          recordingConsent: Boolean(portalAcc.recordingConsent),
          aiConversationStorage: Boolean(portalAcc.consentPreferences?.aiConversationStorage),
          voiceTranscriptStorage: Boolean(portalAcc.consentPreferences?.voiceTranscriptStorage),
        }
      : null;
    return {
      ...c,
      openTicketsCount,
      totalConversationsCount,
      voiceSessionsCount,
      portalAccount,
    };
  }

  public async listCustomers(caller: V1CallerContext): Promise<V1CustomerRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.customers.values())
      .filter((c) => c.tenantId === caller.tenantId)
      .map((c) => this.enrichInMemoryCustomer(c))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async getCustomerById(
    caller: V1CallerContext,
    customerId: string,
  ): Promise<V1CustomerRecord> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const record = this.customers.get(customerId);
    if (!record) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, record.tenantId);
    return record;
  }

  public async createCustomer(
    caller: V1CallerContext,
    input: Parameters<V1DomainRepository['createCustomer']>[1],
  ): Promise<V1CustomerRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const fullName = (input.fullName ?? '').trim();
    const phone = (input.phone ?? '').trim();
    if (!fullName) {
      throw new V1AuthError(
        400,
        'INVALID_CUSTOMER_INPUT',
        'نام کامل مشتری الزامی است؛ شماره تماس اختیاری است.',
      );
    }

    const nowIso = new Date().toISOString();
    const id = `cust-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const record: V1CustomerRecord = {
      id,
      tenantId: caller.tenantId,
      externalRef: `CRM-${id.slice(-5).toUpperCase()}`,
      fullName,
      companyName: (input.companyName ?? '').trim(),
      phone,
      email: (input.email ?? '').trim(),
      city: (input.city ?? '').trim(),
      segment: input.segment ?? 'general',
      leadStage: input.leadStage ?? 'new_lead',
      interestedProduct: (input.interestedProduct ?? '').trim() || 'استعلام عمومی محصولات',
      tags: input.tags && input.tags.length > 0 ? [...input.tags] : ['ثبت جدید'],
      notesSummary: (input.notesSummary ?? '').trim(),
      lastInteractionAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.customers.set(id, record);
    return record;
  }

  public async updateCustomer(
    caller: V1CallerContext,
    customerId: string,
    patch: Parameters<V1DomainRepository['updateCustomer']>[2],
  ): Promise<V1CustomerRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.customers.get(customerId);
    if (!existing) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const updated: V1CustomerRecord = {
      ...existing,
      fullName: patch.fullName?.trim() || existing.fullName,
      companyName:
        patch.companyName !== undefined ? patch.companyName.trim() : existing.companyName,
      phone: patch.phone?.trim() || existing.phone,
      email: patch.email !== undefined ? patch.email.trim() : existing.email,
      city: patch.city !== undefined ? patch.city.trim() : existing.city,
      segment: patch.segment ?? existing.segment,
      leadStage: patch.leadStage ?? existing.leadStage,
      interestedProduct:
        patch.interestedProduct !== undefined
          ? patch.interestedProduct.trim()
          : existing.interestedProduct,
      tags: patch.tags ? [...patch.tags] : existing.tags,
      notesSummary:
        patch.notesSummary !== undefined ? patch.notesSummary.trim() : existing.notesSummary,
      updatedAt: new Date().toISOString(),
    };

    this.customers.set(customerId, updated);
    return updated;
  }

  public async listCustomerMemories(
    caller: V1CallerContext,
    customerId: string,
  ): Promise<V1CustomerMemoryRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const customer = this.customers.get(customerId);
    if (!customer) throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    assertTenantBoundary(caller, customer.tenantId);
    return Array.from(this.customerMemories.values())
      .filter((memory) => memory.tenantId === caller.tenantId && memory.customerId === customerId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async createCustomerMemory(
    caller: V1CallerContext,
    customerId: string,
    input: Parameters<V1DomainRepository['createCustomerMemory']>[2],
  ): Promise<V1CustomerMemoryRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const customer = this.customers.get(customerId);
    if (!customer) throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    assertTenantBoundary(caller, customer.tenantId);
    if (!['fact', 'preference', 'intent', 'summary'].includes(input.memoryType)) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_TYPE', 'نوع حافظه مشتری معتبر نیست.');
    }
    const confidence = Number(input.confidence ?? 0.7);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_CONFIDENCE', 'اطمینان حافظه باید بین صفر و یک باشد.');
    }
    const content = (input.content ?? '').replace(/[<>\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!content || content.length > 2_000) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY', 'متن حافظه باید بین ۱ تا ۲۰۰۰ نویسه باشد.');
    }
    const sourceConversationId = typeof input.sourceConversationId === 'string' ? input.sourceConversationId.trim() : '';
    const sourceMessageId = typeof input.sourceMessageId === 'string' ? input.sourceMessageId.trim() : '';
    if (!sourceConversationId || !sourceMessageId) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_REQUIRED', 'برای ثبت حافظه، گفتگوی منبع و پیام معتبر همان مشتری الزامی است.');
    }
    const sourceConversation = this.conversations.get(sourceConversationId);
    if (
      !sourceConversation ||
      sourceConversation.tenantId !== caller.tenantId ||
      sourceConversation.customerId !== customerId
    ) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_OWNERSHIP_MISMATCH', 'گفتگوی منبع متعلق به همین مشتری و فضای کاری نیست.');
    }
    const sourceMessage = sourceConversation.messages.find((message) => message.id === sourceMessageId);
    if (
      !sourceMessage ||
      sourceMessage.isInternalNote ||
      !['customer', 'human_agent'].includes(sourceMessage.senderType) ||
      !sourceMessage.body.trim()
    ) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_MESSAGE_INVALID', 'پیام منبع باید پیام واقعی مشتری یا پاسخ غیر داخلی کارشناس باشد.');
    }
    const sourceType = sourceMessage.senderType === 'customer' ? 'customer_stated' : 'staff_entered';
    const now = new Date().toISOString();
    const memory: V1CustomerMemoryRecord = {
      id: randomUUID(),
      tenantId: caller.tenantId,
      customerId,
      memoryType: input.memoryType,
      content,
      confidence,
      sourceConversationId,
      sourceMessageId,
      sourceType,
      verificationStatus: 'unverified',
      approvalState: 'pending_review',
      sensitivity: 'normal',
      approvedByUserId: null,
      approvedAt: null,
      expiresAt: null,
      isActive: false,
      createdByUserId: caller.appUserId,
      createdAt: now,
      updatedAt: now,
    };
    this.customerMemories.set(memory.id, memory);
    return memory;
  }

  public async reviewCustomerMemory(
    caller: V1CallerContext,
    customerId: string,
    memoryId: string,
    input: Parameters<V1DomainRepository['reviewCustomerMemory']>[3],
  ): Promise<V1CustomerMemoryRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const decisionReason = typeof input.decisionReason === 'string' ? input.decisionReason.trim() : '';
    if (decisionReason.length < 8 || decisionReason.length > 500) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_REVIEW_REASON_REQUIRED', 'دلیل تصمیم باید بین ۸ تا ۵۰۰ نویسه باشد.');
    }
    const memory = this.customerMemories.get(memoryId);
    if (!memory || memory.tenantId !== caller.tenantId || memory.customerId !== customerId) {
      throw new V1AuthError(404, 'CUSTOMER_MEMORY_NOT_FOUND', 'حافظه مورد نظر در پرونده این مشتری یافت نشد.');
    }
    if (input.reviewState === 'approved') {
      if (input.verificationStatus !== 'staff_verified') {
        throw new V1AuthError(400, 'CUSTOMER_MEMORY_REQUIRES_VERIFICATION', 'برای تأیید حافظه، تأیید مستقل مشتری یا کارشناس لازم است.');
      }
      const sourceConversation = memory.sourceConversationId ? this.conversations.get(memory.sourceConversationId) : undefined;
      const sourceMessage = sourceConversation?.messages.find((message) => message.id === memory.sourceMessageId);
      const sourceMatches = Boolean(
        sourceConversation &&
        sourceConversation.tenantId === caller.tenantId &&
        sourceConversation.customerId === customerId &&
        sourceMessage &&
        !sourceMessage.isInternalNote &&
        sourceMessage.body.trim() &&
        ((sourceMessage.senderType === 'customer' && memory.sourceType === 'customer_stated') ||
          (sourceMessage.senderType === 'human_agent' && memory.sourceType === 'staff_entered')),
      );
      if (memory.sensitivity !== 'normal' || !sourceMatches) {
        throw new V1AuthError(409, 'CUSTOMER_MEMORY_NOT_APPROVABLE', 'منشأ واقعی و هم‌مالک پیام منبع یا سطح حساسیت حافظه تأیید نشده است.');
      }
      if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now()) {
        throw new V1AuthError(400, 'CUSTOMER_MEMORY_EXPIRY_INVALID', 'زمان انقضای حافظه باید در آینده باشد.');
      }
    }
    const now = new Date().toISOString();
    const updated: V1CustomerMemoryRecord = {
      ...memory,
      approvalState: input.reviewState,
      verificationStatus: input.reviewState === 'approved' ? input.verificationStatus! : memory.verificationStatus,
      approvedByUserId: input.reviewState === 'approved' ? caller.appUserId : null,
      reviewedByPortalAccountId: null,
      decisionReason,
      approvedAt: input.reviewState === 'approved' ? now : null,
      expiresAt: input.reviewState === 'approved' ? input.expiresAt ?? null : null,
      isActive: input.reviewState === 'approved',
      updatedAt: now,
    };
    this.customerMemories.set(memoryId, updated);
    return updated;
  }

  private assertCustomerPortalMemoryActor(portalCaller: V1CustomerPortalCallerContext): V1CustomerPortalAccountRecord {
    const account = Array.from(this.portalAccounts.values()).find(
      (candidate) =>
        candidate.id === portalCaller.portalAccountId &&
        candidate.tenantId === portalCaller.tenantId &&
        candidate.customerId === portalCaller.customerId &&
        candidate.firebaseUid === portalCaller.firebaseUid,
    );
    if (
      !portalCaller.emailVerified ||
      !account ||
      !account.emailVerified ||
      account.status !== 'active' ||
      Boolean(account.deletionRequestedAt)
    ) {
      throw new V1AuthError(
        403,
        'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
        'برای تأیید حافظه، ورود تأییدشده به حساب فعال مشتری الزامی است.',
      );
    }
    return account;
  }

  public async listCustomerPortalMemories(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1CustomerMemoryRecord[]> {
    this.assertCustomerPortalMemoryActor(portalCaller);
    return Array.from(this.customerMemories.values())
      .filter(
        (memory) =>
          memory.tenantId === portalCaller.tenantId &&
          memory.customerId === portalCaller.customerId &&
          memory.sensitivity === 'normal' &&
          ['customer_stated', 'staff_entered'].includes(memory.sourceType) &&
          ['fact', 'preference', 'intent'].includes(memory.memoryType) &&
          ['approved', 'revoked'].includes(memory.approvalState) &&
          ['staff_verified', 'customer_confirmed'].includes(memory.verificationStatus),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async reviewCustomerPortalMemory(
    portalCaller: V1CustomerPortalCallerContext,
    memoryId: string,
    input: { readonly action: 'confirm' | 'revoke'; readonly expiresAt?: string | null },
  ): Promise<V1CustomerMemoryRecord> {
    const account = this.assertCustomerPortalMemoryActor(portalCaller);
    const memory = this.customerMemories.get(memoryId);
    if (!memory || memory.tenantId !== portalCaller.tenantId || memory.customerId !== portalCaller.customerId) {
      throw new V1AuthError(404, 'CUSTOMER_MEMORY_NOT_FOUND', 'حافظه مورد نظر در پرونده شما یافت نشد.');
    }
    if (
      memory.sensitivity !== 'normal' ||
      !['customer_stated', 'staff_entered'].includes(memory.sourceType) ||
      !['fact', 'preference', 'intent'].includes(memory.memoryType)
    ) {
      throw new V1AuthError(404, 'CUSTOMER_MEMORY_NOT_FOUND', 'حافظه مورد نظر در پرونده شما یافت نشد.');
    }
    if (input.expiresAt !== undefined && input.expiresAt !== null) {
      const expiresAtMs = Date.parse(input.expiresAt);
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        throw new V1AuthError(400, 'CUSTOMER_MEMORY_EXPIRY_INVALID', 'زمان انقضای حافظه باید در آینده باشد.');
      }
    }

    const now = new Date().toISOString();
    if (input.action === 'confirm') {
      if (
        !['approved', 'revoked'].includes(memory.approvalState) ||
        !['staff_verified', 'customer_confirmed'].includes(memory.verificationStatus)
      ) {
        throw new V1AuthError(409, 'CUSTOMER_MEMORY_REVIEW_STATE_NOT_CONFIRMABLE', 'ابتدا باید کارشناس مجاز این حافظه را بازبینی و تأیید کند.');
      }
      if (
        memory.approvalState === 'approved' &&
        memory.verificationStatus === 'customer_confirmed' &&
        memory.reviewedByPortalAccountId === account.id &&
        (!memory.expiresAt || Date.parse(memory.expiresAt) > Date.now())
      ) {
        return memory;
      }
      const updated: V1CustomerMemoryRecord = {
        ...memory,
        approvalState: 'approved',
        verificationStatus: 'customer_confirmed',
        approvedByUserId: null,
        reviewedByPortalAccountId: account.id,
        decisionReason: 'customer_confirmed_by_portal_account',
        approvedAt: now,
        expiresAt: input.expiresAt ?? null,
        isActive: true,
        updatedAt: now,
      };
      this.customerMemories.set(memoryId, updated);
      return updated;
    }

    if (
      memory.approvalState === 'revoked' &&
      memory.reviewedByPortalAccountId === account.id
    ) {
      return memory;
    }
    if (
      memory.approvalState !== 'approved' ||
      !['staff_verified', 'customer_confirmed'].includes(memory.verificationStatus) ||
      (memory.expiresAt && Date.parse(memory.expiresAt) <= Date.now())
    ) {
      throw new V1AuthError(409, 'CUSTOMER_MEMORY_NOT_ACTIVE_FOR_REVOCATION', 'حافظه فعال و تأییدشده‌ای برای لغو وجود ندارد.');
    }
    const updated: V1CustomerMemoryRecord = {
      ...memory,
      approvalState: 'revoked',
      verificationStatus: 'customer_confirmed',
      approvedByUserId: null,
      reviewedByPortalAccountId: account.id,
      decisionReason: 'customer_revoked_by_portal_account',
      approvedAt: null,
      expiresAt: null,
      isActive: false,
      updatedAt: now,
    };
    this.customerMemories.set(memoryId, updated);
    return updated;
  }

  public async listConversations(caller: V1CallerContext): Promise<V1ConversationRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.conversations.values())
      .filter((c) => c.tenantId === caller.tenantId)
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  public async createConversation(
    caller: V1CallerContext,
    input: Parameters<V1DomainRepository['createConversation']>[1],
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const linkedCustomer = input.customerId ? this.customers.get(input.customerId) : undefined;
    if (input.customerId && (!linkedCustomer || linkedCustomer.tenantId !== caller.tenantId)) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'پرونده مشتری در این محیط کاری یافت نشد.');
    }
    const customerName = (linkedCustomer?.fullName ?? input.customerName ?? '').trim();
    const subject = (input.subject ?? '').trim();
    if (!customerName || !subject) {
      throw new V1AuthError(400, 'INVALID_CONVERSATION_INPUT', 'نام مشتری و موضوع گفتگو الزامی است.');
    }

    const nowIso = new Date().toISOString();
    const convId = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const initialBody = (input.initialMessage ?? subject).trim();

    const firstMsg: V1MessageRecord = {
      id: `msg-${Date.now().toString(36)}-1`,
      tenantId: caller.tenantId,
      conversationId: convId,
      senderType: 'customer',
      senderName: customerName,
      body: initialBody,
      isInternalNote: false,
      confidence: null,
      citations: [],
      createdAt: nowIso,
    };

    const record: V1ConversationRecord = {
      id: convId,
      tenantId: caller.tenantId,
      customerId: linkedCustomer?.id ?? null,
      customerName,
      customerCompany: (linkedCustomer?.companyName ?? input.customerCompany ?? '').trim() || 'مشتری',
      customerPhone: (linkedCustomer?.phone ?? input.customerPhone ?? '').trim() || '—',
      customerEmail: linkedCustomer?.email ?? undefined,
      subject,
      channel: input.channel ?? 'web_chat',
      status: 'ai_handling',
      priority: input.priority ?? 'medium',
      assignedAgentName: 'دستیار هوشمند رادموکس',
      aiHandled: true,
      aiConfidence: null,
      handoffReason: null,
      unreadCount: 0,
      tags: ['گفتگوی جدید'],
      lastMessagePreview: initialBody.slice(0, 120),
      lastMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [firstMsg],
    };

    this.conversations.set(convId, record);

    const sub = this.tenantSubscriptions.get(caller.tenantId);
    if (sub && sub.monthlyMessagesQuota > 0 && sub.monthlyMessagesUsed >= sub.monthlyMessagesQuota) {
      throw new V1AuthError(402, 'QUOTA_EXCEEDED', 'سقف پیام ماهانه پلن اشتراک این مستأجر تکمیل شده است.');
    }
    if (sub) {
      this.tenantSubscriptions.set(caller.tenantId, {
        ...sub,
        monthlyMessagesUsed: sub.monthlyMessagesUsed + 1,
        updatedAt: nowIso,
      });
    }

    publishTenantRealtimeEvent({
      type: 'conversation.updated',
      tenantId: caller.tenantId,
      customerId: record.customerId,
      resourceId: convId,
      summaryFa: record.subject,
    });

    if (input.autoAiReply !== false) {
      const aiTurn = await this.runAiAssistantQuery(caller, {
        queryText: initialBody,
        conversationId: convId,
        customerName,
      });
      return { conversation: this.conversations.get(convId)!, aiTurn };
    }

    return { conversation: record };
  }

  public async appendConversationMessage(
    caller: V1CallerContext,
    conversationId: string,
    input: Parameters<V1DomainRepository['appendConversationMessage']>[2],
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.conversations.get(conversationId);
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const cleanBody = (input.body ?? '').trim();
    if (!cleanBody) {
      throw new V1AuthError(400, 'EMPTY_MESSAGE_BODY', 'متن پیام نمی‌تواند خالی باشد.');
    }

    const sub = this.tenantSubscriptions.get(caller.tenantId);
    if (sub && sub.monthlyMessagesQuota > 0 && sub.monthlyMessagesUsed >= sub.monthlyMessagesQuota) {
      throw new V1AuthError(402, 'QUOTA_EXCEEDED', 'سقف پیام ماهانه پلن اشتراک این مستأجر تکمیل شده است.');
    }

    const nowIso = new Date().toISOString();
    const isInternalNote = Boolean(input.isInternalNote || input.senderType === 'system_note');
    const addedMessage: V1MessageRecord = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      tenantId: caller.tenantId,
      conversationId,
      senderType: isInternalNote ? 'system_note' : input.senderType,
      senderName:
        input.senderName?.trim() ||
        (input.senderType === 'customer' ? existing.customerName : caller.displayName),
      body: cleanBody,
      isInternalNote,
      confidence: null,
      citations: [],
      createdAt: nowIso,
    };

    const nextStatus: V1ConversationStatus =
      input.senderType === 'human_agent' && !isInternalNote ? 'human_assigned' : existing.status;

    const updated: V1ConversationRecord = {
      ...existing,
      status: nextStatus,
      aiHandled: input.senderType === 'human_agent' && !isInternalNote ? false : existing.aiHandled,
      assignedAgentName:
        input.senderType === 'human_agent' && !isInternalNote
          ? caller.displayName
          : existing.assignedAgentName,
      lastMessagePreview: isInternalNote ? existing.lastMessagePreview : cleanBody.slice(0, 120),
      lastMessageAt: nowIso,
      updatedAt: nowIso,
      messages: [...existing.messages, addedMessage],
    };

    this.conversations.set(conversationId, updated);
    if (sub) {
      this.tenantSubscriptions.set(caller.tenantId, {
        ...sub,
        monthlyMessagesUsed: sub.monthlyMessagesUsed + 1,
        updatedAt: nowIso,
      });
    }

    publishTenantRealtimeEvent({
      type: 'conversation.updated',
      tenantId: caller.tenantId,
      customerId: existing.customerId,
      resourceId: conversationId,
      summaryFa: isInternalNote ? undefined : cleanBody.slice(0, 80),
    });

    if (input.senderType === 'human_agent' && !isInternalNote && existing.customerId) {
      this.pushNotificationInternal({
        tenantId: caller.tenantId,
        recipientScope: 'customer',
        recipientAppUserId: null,
        recipientCustomerId: existing.customerId,
        category: 'human_reply',
        severity: 'info',
        title: `پاسخ جدید کارشناس در گفتگو: ${existing.subject}`,
        body: cleanBody.slice(0, 160),
        referenceType: 'conversation',
        referenceId: conversationId,
      });
    }

    if (input.senderType === 'customer' && input.triggerAiReply !== false && !isInternalNote) {
      const aiTurn = await this.runAiAssistantQuery(caller, {
        queryText: cleanBody,
        conversationId,
        customerName: existing.customerName,
      });
      return {
        conversation: this.conversations.get(conversationId)!,
        addedMessage,
        aiTurn,
      };
    }

    return { conversation: updated, addedMessage };
  }

  public async updateConversationStatus(
    caller: V1CallerContext,
    conversationId: string,
    patch: Parameters<V1DomainRepository['updateConversationStatus']>[2],
  ): Promise<V1ConversationRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.conversations.get(conversationId);
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const updated: V1ConversationRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      assignedAgentName: patch.assignedAgentName?.trim() || existing.assignedAgentName,
      handoffReason:
        patch.handoffReason !== undefined ? patch.handoffReason : existing.handoffReason,
      priority: patch.priority ?? existing.priority,
      aiHandled:
        patch.status === 'human_assigned' || patch.status === 'handoff_pending'
          ? false
          : patch.status === 'ai_handling'
            ? true
            : existing.aiHandled,
      updatedAt: new Date().toISOString(),
    };

    this.conversations.set(conversationId, updated);
    publishTenantRealtimeEvent({
      type: 'conversation.updated',
      tenantId: caller.tenantId,
      customerId: updated.customerId,
      resourceId: conversationId,
      summaryFa: updated.status,
    });
    return updated;
  }

  public async listTickets(caller: V1CallerContext): Promise<V1TicketRecord[]> {
    assertCallerPermission(caller, 'tickets.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.tickets.values())
      .filter((t) => t.tenantId === caller.tenantId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async createTicket(
    caller: V1CallerContext,
    input: Parameters<V1DomainRepository['createTicket']>[1],
  ): Promise<V1TicketRecord> {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const title = (input.title ?? '').trim();
    const customerName = (input.customerName ?? '').trim();
    if (!title || !customerName) {
      throw new V1AuthError(400, 'INVALID_TICKET_INPUT', 'عنوان تیکت و نام مشتری الزامی است.');
    }

    const nowIso = new Date().toISOString();
    const ticketId = `tkt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const ticketCode = createTicketCode({ suffixMinimum: 100, suffixRange: 899 });

    const initialEvent: V1TicketEventRecord = {
      id: `tevt-${Date.now().toString(36)}-1`,
      tenantId: caller.tenantId,
      ticketId,
      actorName: caller.displayName,
      eventType: 'created',
      toStatus: 'open',
      commentBody: (input.description ?? '').trim() || 'ثبت تیکت جدید در سامانه',
      createdAt: nowIso,
    };

    const record: V1TicketRecord = {
      id: ticketId,
      tenantId: caller.tenantId,
      ticketCode,
      title,
      description: (input.description ?? '').trim(),
      category: input.category ?? 'general_inquiry',
      priority: input.priority ?? 'medium',
      status: 'open',
      customerId: input.customerId ?? null,
      customerName,
      linkedConversationId: input.linkedConversationId ?? null,
      assigneeName: (input.assigneeName ?? '').trim() || 'صف پشتیبانی فنی و فروش',
      slaDueAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      resolutionSummary: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      events: [initialEvent],
    };

    this.tickets.set(ticketId, record);
    return record;
  }

  public async updateTicket(
    caller: V1CallerContext,
    ticketId: string,
    patch: Parameters<V1DomainRepository['updateTicket']>[2],
  ): Promise<V1TicketRecord> {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    const existing = this.tickets.get(ticketId);
    if (!existing) {
      throw new V1AuthError(404, 'TICKET_NOT_FOUND', 'تیکت مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const nowIso = new Date().toISOString();
    const newEvents: V1TicketEventRecord[] = [...existing.events];
    const isPublicComment = patch.commentVisibility === 'public';

    if (patch.status && patch.status !== existing.status) {
      newEvents.push({
        id: `tevt-${Date.now().toString(36)}-st`,
        tenantId: caller.tenantId,
        ticketId,
        actorName: caller.displayName,
        eventType: patch.status === 'resolved' ? 'resolved' : 'status_changed',
        fromStatus: existing.status,
        toStatus: patch.status,
        commentBody:
          isPublicComment && patch.commentBody?.trim()
            ? patch.commentBody.trim()
            : `تغییر وضعیت به ${patch.status}`,
        createdAt: nowIso,
      });
      if (!isPublicComment && patch.commentBody?.trim()) {
        newEvents.push({
          id: `tevt-${Date.now().toString(36)}-cm`,
          tenantId: caller.tenantId,
          ticketId,
          actorName: caller.displayName,
          eventType: 'internal_comment',
          commentBody: patch.commentBody.trim(),
          createdAt: nowIso,
        });
      }
    } else if (patch.commentBody?.trim()) {
      newEvents.push({
        id: `tevt-${Date.now().toString(36)}-cm`,
        tenantId: caller.tenantId,
        ticketId,
        actorName: caller.displayName,
        eventType: isPublicComment ? 'customer_reply' : 'internal_comment',
        commentBody: patch.commentBody.trim(),
        createdAt: nowIso,
      });
    }

    const updated: V1TicketRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      priority: patch.priority ?? existing.priority,
      assigneeName: patch.assigneeName?.trim() || existing.assigneeName,
      resolutionSummary:
        patch.resolutionSummary !== undefined
          ? patch.resolutionSummary.trim()
          : existing.resolutionSummary,
      updatedAt: nowIso,
      events: newEvents,
    };

    this.tickets.set(ticketId, updated);

    if (existing.customerId && (patch.status !== undefined || isPublicComment)) {
      this.pushNotificationInternal({
        tenantId: caller.tenantId,
        recipientScope: 'customer',
        recipientAppUserId: null,
        recipientCustomerId: existing.customerId,
        category: 'ticket_update',
        severity: 'info',
        title: `به‌روزرسانی تیکت ${existing.ticketCode}: ${existing.title}`,
        body:
          patch.commentBody?.trim() ||
          `وضعیت تیکت شما به «${updated.status}» تغییر یافت.`,
        referenceType: 'ticket',
        referenceId: ticketId,
      });
    }

    return updated;
  }

  public async listKnowledgeDocuments(
    caller: V1CallerContext,
  ): Promise<V1KnowledgeDocumentRecord[]> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.documents.values())
      .filter((d) => d.tenantId === caller.tenantId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async ingestKnowledgeDocument(
    caller: V1CallerContext,
    input: Omit<DocumentIngestionInput, 'tenantId'>,
  ): Promise<DocumentIngestionResult> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const tenantDocs = Array.from(this.documents.values()).filter(
      (d) => d.tenantId === caller.tenantId,
    );
    const tenantChunks = Array.from(this.chunks.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );

    try {
      const result = await runDocumentIngestionPipeline(
        {
          ...input,
          tenantId: caller.tenantId,
        },
        tenantDocs,
        tenantChunks,
      );

      if (!result.deduplicated) {
        this.documents.set(result.document.id, result.document);
        for (const chunk of result.chunks) {
          this.chunks.set(chunk.id, chunk);
        }
      }

      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در پردازش سند';
      throw new V1AuthError(400, 'INGESTION_VALIDATION_FAILED', msg);
    }
  }

  public async updateKnowledgeDocumentState(
    caller: V1CallerContext,
    documentId: string,
    patch: Parameters<V1DomainRepository['updateKnowledgeDocumentState']>[2],
  ): Promise<V1KnowledgeDocumentRecord> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const existing = this.documents.get(documentId);
    if (!existing) {
      throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const updated: V1KnowledgeDocumentRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      approvalState: patch.approvalState ?? existing.approvalState,
      updatedAt: new Date().toISOString(),
    };
    this.documents.set(documentId, updated);
    if (updated.status === 'published' && updated.approvalState === 'published') {
      const authorizedAt = new Date().toISOString();
      for (const [chunkId, chunk] of this.chunks.entries()) {
        if (chunk.documentId !== documentId || chunk.tenantId !== caller.tenantId) continue;
        const metadata = approveKnowledgeChunkMetadata(chunk.metadata, chunk.content, authorizedAt);
        if (metadata) this.chunks.set(chunkId, { ...chunk, metadata });
      }
    }
    return updated;
  }

  public async reindexKnowledgeDocumentEmbeddings(
    caller: V1CallerContext,
    documentId: string,
    offset = 0,
    batchSize = 8,
  ): Promise<V1KnowledgeReindexProgress> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const document = this.documents.get(documentId);
    if (!document) throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند مورد نظر یافت نشد.');
    assertTenantBoundary(caller, document.tenantId);
    const cursor = Math.max(0, Math.floor(offset));
    const limit = Math.max(1, Math.min(16, Math.floor(batchSize)));
    const allChunks = Array.from(this.chunks.values())
      .filter((chunk) => chunk.tenantId === caller.tenantId && chunk.documentId === documentId)
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
    const batch = allChunks
      .filter((chunk) => chunk.chunkIndex >= cursor && chunk.semanticEmbedding?.length !== GEMINI_EMBEDDING_DIMENSION)
      .slice(0, limit);

    for (const chunk of batch) {
      const semantic = await generateConsistentEmbedding({
        normalizedText: chunk.normalizedContent,
        embeddingPurpose: 'document',
        documentTitle: document.title,
        headingContext: chunk.headingContext,
        preferredProvider: 'gemini_embedding_2',
        strictProvider: true,
        dimension: GEMINI_EMBEDDING_DIMENSION,
      });
      if (semantic.vector?.length !== GEMINI_EMBEDDING_DIMENSION) {
        throw new V1AuthError(503, 'GEMINI_SEMANTIC_EMBEDDING_UNAVAILABLE', semantic.fallbackReason ?? 'Gemini Embedding 2 is unavailable.');
      }
      this.chunks.set(chunk.id, {
        ...chunk,
        semanticEmbedding: semantic.vector,
        semanticEmbeddingModel: 'gemini-embedding-2',
      });
    }

    const nextOffset = batch.length > 0 ? batch[batch.length - 1]!.chunkIndex + 1 : cursor;
    const remaining = allChunks.filter(
      (chunk) => chunk.chunkIndex >= nextOffset && chunk.semanticEmbedding?.length !== GEMINI_EMBEDDING_DIMENSION,
    ).length;
    return {
      documentId,
      processed: batch.length,
      nextOffset,
      remaining,
      complete: remaining === 0,
    };
  }

  public async retrieveKnowledgeForTenant(
    caller: V1CallerContext,
    query: string,
    topK = 4,
  ): Promise<readonly RetrievedChunkMatch[]> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const allDocs = Array.from(this.documents.values());
    const allChunks = Array.from(this.chunks.values());

    return retrieveTenantGroundedChunks(
      {
        tenantId: caller.tenantId,
        query,
        topK,
      },
      allDocs,
      allChunks,
    );
  }

  public async getAssistantConfig(caller: V1CallerContext): Promise<V1AssistantConfigRecord> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return this.assistantConfigs.get(caller.tenantId)!;
  }

  public async updateAssistantConfig(
    caller: V1CallerContext,
    patch: Partial<Omit<V1AssistantConfigRecord, 'tenantId' | 'updatedAt'>> & {
      readonly changeNote?: string;
    },
  ): Promise<V1AssistantConfigRecord> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const current = this.assistantConfigs.get(caller.tenantId)!;
    const { changeNote, ...configPatch } = patch;
    const nowIso = new Date().toISOString();

    const updated: V1AssistantConfigRecord = {
      ...current,
      ...configPatch,
      tenantId: caller.tenantId,
      updatedAt: nowIso,
    };
    this.assistantConfigs.set(caller.tenantId, updated);

    const existingVersions = this.promptVersions.get(caller.tenantId) ?? [];
    const nextNum =
      existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
    const newVersion: V1AssistantPromptVersionRecord = {
      id: `pv-${caller.tenantId}-v${nextNum}`,
      tenantId: caller.tenantId,
      versionNumber: nextNum,
      versionLabel: `v1.${nextNum - 1}`,
      assistantName: updated.assistantName,
      personaInstructions: updated.personaInstructions,
      tone: updated.tone,
      confidenceThreshold: updated.confidenceThreshold,
      strictGroundingOnly: updated.strictGroundingOnly,
      priceDisclosureGuardrail: updated.priceDisclosureGuardrail,
      promptInjectionShield: updated.promptInjectionShield,
      autoCreateTicketOnHandoff: updated.autoCreateTicketOnHandoff,
      fallbackMessage: updated.fallbackMessage,
      escalationTriggers: updated.escalationTriggers,
      changeNote:
        (changeNote ?? '').trim() || `به‌روزرسانی پیکربندی دستیار به نسخه v1.${nextNum - 1}`,
      createdByName: caller.displayName,
      createdAt: nowIso,
    };
    this.promptVersions.set(caller.tenantId, [newVersion, ...existingVersions]);

    return updated;
  }

  public async listAssistantPromptVersions(
    caller: V1CallerContext,
  ): Promise<V1AssistantPromptVersionRecord[]> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return [...(this.promptVersions.get(caller.tenantId) ?? [])].sort(
      (a, b) => b.versionNumber - a.versionNumber,
    );
  }

  public async rollbackAssistantPromptVersion(
    caller: V1CallerContext,
    versionIdOrNumber: number | string,
  ): Promise<V1AssistantConfigRecord> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const versions = this.promptVersions.get(caller.tenantId) ?? [];
    const target = versions.find(
      (v) =>
        v.versionNumber === Number(versionIdOrNumber) ||
        v.id === String(versionIdOrNumber),
    );
    if (!target) {
      throw new V1AuthError(
        404,
        'PROMPT_VERSION_NOT_FOUND',
        `نسخهٔ پرامپت (${versionIdOrNumber}) یافت نشد.`,
      );
    }
    return this.updateAssistantConfig(caller, {
      assistantName: target.assistantName,
      personaInstructions: target.personaInstructions,
      tone: target.tone,
      confidenceThreshold: target.confidenceThreshold,
      strictGroundingOnly: target.strictGroundingOnly,
      priceDisclosureGuardrail: target.priceDisclosureGuardrail,
      promptInjectionShield: target.promptInjectionShield,
      autoCreateTicketOnHandoff: target.autoCreateTicketOnHandoff,
      fallbackMessage: target.fallbackMessage,
      escalationTriggers: target.escalationTriggers,
      changeNote: `بازگشت (Rollback) به نسخه ${target.versionLabel} (#${target.versionNumber})`,
    });
  }

  public async listAiRuns(caller: V1CallerContext): Promise<V1AiRunRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.aiRuns.values())
      .filter((r) => r.tenantId === caller.tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async runAiAssistantQuery(
    caller: V1CallerContext,
    input: {
      readonly queryText: string;
      readonly conversationId?: string | null;
      readonly customerName?: string;
    },
  ): Promise<OrchestrateAiTurnOutput> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const config = this.assistantConfigs.get(caller.tenantId)!;
    const allDocs = Array.from(this.documents.values());
    const allChunks = Array.from(this.chunks.values());
    const existingConv = input.conversationId
      ? this.conversations.get(input.conversationId)
      : undefined;
    const trustedConversation =
      existingConv && existingConv.tenantId === caller.tenantId ? existingConv : undefined;
    const conversationHistory = trustedConversation
      ? trustedConversation.messages
          .filter((m) => !m.isInternalNote && m.senderType !== 'system_note')
          .map((m) => ({ senderType: m.senderType, body: m.body }))
      : undefined;
    const crmCustomer = trustedConversation?.customerId
      ? this.customers.get(trustedConversation.customerId)
      : undefined;
    const customerContext = crmCustomer?.tenantId === caller.tenantId
      ? {
          name: crmCustomer.fullName,
          companyName: crmCustomer.companyName,
          interestedProduct: crmCustomer.interestedProduct,
          tickets: Array.from(this.tickets.values())
            .filter((ticket) => ticket.tenantId === caller.tenantId && ticket.customerId === crmCustomer.id)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 8)
            .map((ticket) => ({
              ticketCode: ticket.ticketCode,
              title: ticket.title,
              category: ticket.category,
              status: ticket.status,
              createdAt: ticket.createdAt,
              updatedAt: ticket.updatedAt,
            })),
          memories: Array.from(this.customerMemories.values())
            .filter((memory) =>
              memory.tenantId === caller.tenantId &&
              memory.customerId === crmCustomer.id &&
              Boolean(memory.sourceConversationId) &&
              Boolean(memory.sourceMessageId) &&
              memory.isActive &&
              memory.approvalState === 'approved' &&
              ['customer_confirmed', 'staff_verified'].includes(memory.verificationStatus) &&
              memory.sensitivity === 'normal' &&
              ['customer_stated', 'staff_entered'].includes(memory.sourceType) &&
              ['fact', 'preference', 'intent'].includes(memory.memoryType) &&
              Boolean(memory.approvedAt) &&
              (!memory.expiresAt || Date.parse(memory.expiresAt) > Date.now()),
            )
            .slice(0, 8)
            .map((memory) => ({
              memoryType: memory.memoryType as 'fact' | 'preference' | 'intent',
              content: memory.content,
              sourceConversationId: memory.sourceConversationId!,
              sourceMessageId: memory.sourceMessageId!,
              sourceType: memory.sourceType,
              verificationStatus: memory.verificationStatus as 'customer_confirmed' | 'staff_verified',
              approvalState: 'approved' as const,
              sensitivity: 'normal' as const,
              isActive: true as const,
              confidence: memory.confidence,
              approvedAt: memory.approvedAt!,
              expiresAt: memory.expiresAt ?? undefined,
            })),
        }
      : undefined;
    const workspaceSettings = this.workspaceSettings.get(caller.tenantId);
    const businessContext = workspaceSettings
      ? {
          displayNameFa: workspaceSettings.displayNameFa,
          legalNameFa: workspaceSettings.legalNameFa,
          supportPhone: workspaceSettings.supportPhone,
          supportEmail: workspaceSettings.supportEmail,
          workingHoursFa: workspaceSettings.workingHoursFa,
          primaryDomain: workspaceSettings.primaryDomain,
        }
      : undefined;

    const result = await executeAiOrchestrationTurn({
      tenantId: caller.tenantId,
      conversationId: input.conversationId ?? null,
      queryText: input.queryText,
      customerName: customerContext?.name,
      customerContext,
      businessContext,
      assistantConfig: config,
      documents: allDocs,
      chunks: allChunks,
      conversationHistory,
    });

    let createdTicketId: string | null = null;

    if (input.conversationId) {
      const conv = this.conversations.get(input.conversationId);
      if (conv && conv.tenantId === caller.tenantId) {
        const nowIso = new Date().toISOString();
        const aiMessage: V1MessageRecord = {
          id: `msg-${Date.now().toString(36)}-ai`,
          tenantId: caller.tenantId,
          conversationId: conv.id,
          senderType: 'ai_assistant',
          senderName: config.assistantName,
          body: result.responseText,
          isInternalNote: false,
          confidence: result.confidence,
          citations: result.citations,
          createdAt: nowIso,
        };

        const updatedConv: V1ConversationRecord = {
          ...conv,
          status: result.handoffTriggered ? 'handoff_pending' : 'ai_handling',
          aiHandled: !result.handoffTriggered,
          aiConfidence: result.confidence,
          handoffReason: result.handoffReason ?? conv.handoffReason,
          assignedAgentName: result.handoffTriggered
            ? 'صف ارجاع به کارشناس انسانی'
            : config.assistantName,
          lastMessagePreview: result.responseText.slice(0, 120),
          lastMessageAt: nowIso,
          updatedAt: nowIso,
          messages: [...conv.messages, aiMessage],
        };
        this.conversations.set(conv.id, updatedConv);

        if (result.handoffTriggered) {
          this.pushNotificationInternal({
            tenantId: caller.tenantId,
            recipientScope: 'operator',
            recipientAppUserId: null,
            recipientCustomerId: conv.customerId,
            category: 'handoff',
            severity: 'urgent',
            title: `ارجاع خودکار گفتگو به کارشناس: ${conv.customerName}`,
            body: result.handoffReason ?? input.queryText.slice(0, 140),
            referenceType: 'conversation',
            referenceId: conv.id,
          });
        }

        if (result.handoffTriggered && config.autoCreateTicketOnHandoff) {
          const autoTicket = await this.createTicket(
            {
              ...caller,
              permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
            },
            {
              title: `ارجاع خودکار هوش مصنوعی: ${conv.subject.slice(0, 60)}`,
              description: `علت توقف و ارجاع: ${result.handoffReason}\n\nآخرین پرسش مشتری: ${input.queryText}`,
              category: 'technical_escalation',
              priority: 'urgent',
              customerId: conv.customerId,
              customerName: conv.customerName,
              linkedConversationId: conv.id,
            },
          );
          createdTicketId = autoTicket.id;
        }
      }
    }

    const finalAiRun: V1AiRunRecord = {
      ...result.aiRun,
      createdTicketId,
    };
    this.aiRuns.set(finalAiRun.id, finalAiRun);

    return {
      ...result,
      aiRun: finalAiRun,
    };
  }

  public async getWidgetInstallation(caller: V1CallerContext): Promise<V1WidgetInstallationRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return this.widgetInstallations.get(caller.tenantId)!;
  }

  public async updateWidgetInstallation(
    caller: V1CallerContext,
    patch: Parameters<V1DomainRepository['updateWidgetInstallation']>[1],
  ): Promise<V1WidgetInstallationRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const current = this.widgetInstallations.get(caller.tenantId)!;
    const updated: V1WidgetInstallationRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.widgetInstallations.set(caller.tenantId, updated);
    return updated;
  }

  public async getPublicWidgetConfigByKey(input: {
    readonly publicWidgetKey: string;
    readonly originDomain?: string;
  }): Promise<{
    readonly installation: V1PublicWidgetInstallationDto;
    readonly allowedDomains: readonly string[];
    readonly verifiedOrigin: string | null;
  }> {
    this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);
    const key = (input.publicWidgetKey ?? '').trim();
    if (!key) {
      throw new V1AuthError(400, 'WIDGET_KEY_REQUIRED', 'کلید عمومی ویجت الزامی است.');
    }
    const installation = Array.from(this.widgetInstallations.values()).find(
      (w) => w.publicWidgetKey === key && w.isActive,
    );
    if (!installation) {
      throw new V1AuthError(404, 'WIDGET_NOT_FOUND', 'کلید عمومی ویجت معتبر نیست یا غیرفعال است.');
    }
    const cleanOrigin = input.originDomain ? normalizeOriginHostname(input.originDomain) : '';
    if (cleanOrigin && !isWidgetOriginAllowed(installation.allowedDomains, cleanOrigin)) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin}» در فهرست دامنه‌های مجاز این ویجت قرار ندارد.`,
      );
    }
    return {
      installation: sanitizePublicWidgetInstallation(installation),
      allowedDomains: installation.allowedDomains,
      verifiedOrigin: cleanOrigin || null,
    };
  }

  public async createPublicWidgetSession(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly visitorName: string;
    readonly visitorPhone: string;
    readonly visitorEmail?: string;
    readonly clientIp?: string;
  }): Promise<{
    readonly session: V1CreatedWidgetSessionDto;
    readonly installation: V1PublicWidgetInstallationDto;
    readonly conversation: V1PublicWidgetConversationDto;
  }> {
    this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);

    const key = (input.publicWidgetKey ?? '').trim();
    if (!key) {
      throw new V1AuthError(400, 'WIDGET_KEY_REQUIRED', 'کلید عمومی ویجت الزامی است.');
    }

    const installation = Array.from(this.widgetInstallations.values()).find(
      (w) => w.publicWidgetKey === key && w.isActive,
    );
    if (!installation) {
      throw new V1AuthError(
        404,
        'WIDGET_NOT_FOUND',
        'کلید عمومی ویجت معتبر نیست یا غیرفعال شده است.',
      );
    }

    const cleanOrigin = normalizeOriginHostname(input.originDomain);
    if (!isWidgetOriginAllowed(installation.allowedDomains, cleanOrigin)) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin || 'نامشخص'}» در فهرست دامنه‌های مجاز این ویجت قرار ندارد.`,
      );
    }

    const visitorName = (input.visitorName ?? '').trim() || 'مهمان وب‌سایت';
    const visitorPhone = (input.visitorPhone ?? '').trim() || 'نامشخص';

    const systemCaller: V1CallerContext = {
      tenantId: installation.tenantId,
      appUserId: 'widget-public-gateway',
      firebaseUid: 'widget-gateway',
      email: null,
      displayName: installation.widgetTitle,
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: true,
    };

    const customer = await this.createCustomer(systemCaller, {
      fullName: visitorName,
      phone: visitorPhone,
      email: input.visitorEmail,
      companyName: 'مراجعه از ویجت وب‌سایت',
      segment: 'prospect',
      leadStage: 'new_lead',
      interestedProduct: 'گفتگو از طریق ویجت وب‌سایت',
      tags: ['ویجت وب‌سایت', cleanOrigin],
    });

    const nowIso = new Date().toISOString();
    const convId = `conv-wdg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const welcomeMsg: V1MessageRecord = {
      id: `msg-wdg-welcome-${Date.now().toString(36)}`,
      tenantId: installation.tenantId,
      conversationId: convId,
      senderType: 'ai_assistant',
      senderName: installation.widgetTitle,
      body: installation.welcomeMessage,
      isInternalNote: false,
      confidence: null,
      citations: [],
      createdAt: nowIso,
    };

    const conversation: V1ConversationRecord = {
      id: convId,
      tenantId: installation.tenantId,
      customerId: customer.id,
      customerName: visitorName,
      customerCompany: 'بازدیدکننده وب‌سایت',
      customerPhone: visitorPhone,
      customerEmail: input.visitorEmail,
      subject: `گفتگوی ویجت وب‌سایت (${visitorName})`,
      channel: 'website_widget',
      status: 'ai_handling',
      priority: 'medium',
      assignedAgentName: 'دستیار هوشمند رادموکس',
      aiHandled: true,
      aiConfidence: null,
      handoffReason: null,
      unreadCount: 1,
      tags: ['ویجت وب‌سایت'],
      lastMessagePreview: installation.welcomeMessage.slice(0, 120),
      lastMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [welcomeMsg],
    };
    this.conversations.set(convId, conversation);

    const rawSessionToken = `wsession_${randomBytes(24).toString('hex')}`;
    const tokenHash = computeSha256Hex(rawSessionToken);
    const sessionId = `ws-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

    const storedSession: V1WidgetSessionRecord = {
      id: sessionId,
      tenantId: installation.tenantId,
      widgetInstallationId: installation.id,
      sessionTokenHash: tokenHash,
      status: 'active',
      revokedAt: null,
      visitorName,
      visitorPhone,
      visitorEmail: input.visitorEmail ?? '',
      originDomain: cleanOrigin,
      conversationId: convId,
      messageCount: 0,
      windowMessageCount: 0,
      lastMessageWindowStart: nowIso,
      clientIpHash: input.clientIp ? computeSha256Hex(input.clientIp) : null,
      expiresAt,
      lastActiveAt: nowIso,
      createdAt: nowIso,
    };

    this.widgetSessionsByHash.set(tokenHash, storedSession);
    this.widgetSessionsById.set(sessionId, storedSession);

    return {
      session: {
        id: sessionId,
        widgetInstallationId: installation.id,
        sessionToken: rawSessionToken,
        visitorName,
        originDomain: cleanOrigin,
        conversationId: convId,
        expiresAt,
        createdAt: nowIso,
      },
      installation: sanitizePublicWidgetInstallation(installation),
      conversation: sanitizePublicWidgetConversation(conversation, false),
    };
  }

  public async sendPublicWidgetMessage(input: {
    readonly sessionToken: string;
    readonly body: string;
    readonly originDomain?: string;
  }): Promise<{
    readonly conversation: V1PublicWidgetConversationDto;
    readonly customerMessage: V1PublicWidgetMessageDto;
    readonly aiTurn: OrchestrateAiTurnOutput;
  }> {
    const rawToken = (input.sessionToken ?? '').trim();
    if (!rawToken || !rawToken.startsWith('wsession_')) {
      throw new V1AuthError(
        401,
        'INVALID_WIDGET_SESSION',
        'توکن نشست ویجت نامعتبر یا منقضی شده است.',
      );
    }

    const tokenHash = computeSha256Hex(rawToken);
    const session = this.widgetSessionsByHash.get(tokenHash);
    if (!session) {
      throw new V1AuthError(
        401,
        'INVALID_WIDGET_SESSION',
        'توکن نشست ویجت نامعتبر یا منقضی شده است.',
      );
    }

    if (session.status === 'revoked') {
      throw new V1AuthError(401, 'WIDGET_SESSION_REVOKED', 'نشست ویجت ابطال (Revoked) شده است.');
    }

    if (session.status === 'expired' || Date.parse(session.expiresAt) <= Date.now()) {
      const expiredRecord: V1WidgetSessionRecord = { ...session, status: 'expired' };
      this.widgetSessionsByHash.set(tokenHash, expiredRecord);
      this.widgetSessionsById.set(session.id, expiredRecord);
      throw new V1AuthError(401, 'WIDGET_SESSION_EXPIRED', 'مهلت زمانی نشست ویجت به پایان رسیده است.');
    }

    if (input.originDomain) {
      const cleanReqOrigin = normalizeOriginHostname(input.originDomain);
      if (cleanReqOrigin && cleanReqOrigin !== session.originDomain) {
        throw new V1AuthError(
          403,
          'WIDGET_ORIGIN_FORBIDDEN',
          'دامنهٔ مبدا درخواست با دامنه ثبت‌شده در نشست ویجت همخوانی ندارد.',
        );
      }
    }

    const installation = this.widgetInstallations.get(session.tenantId);
    const rateLimitPerMinute = installation?.rateLimitPerMinute ?? 20;

    const nowMs = Date.now();
    const windowAgeMs = nowMs - Date.parse(session.lastMessageWindowStart);
    const inSameWindow = Number.isFinite(windowAgeMs) && windowAgeMs < 60_000;
    const currentWindowCount = inSameWindow ? session.windowMessageCount : 0;

    if (currentWindowCount >= rateLimitPerMinute) {
      throw new V1AuthError(
        429,
        'WIDGET_RATE_LIMIT_EXCEEDED',
        'تعداد پیام‌های ارسالی از این نشست بیش از سقف مجاز در دقیقه است.',
      );
    }

    const body = (input.body ?? '').trim();
    if (!body) {
      throw new V1AuthError(400, 'EMPTY_WIDGET_MESSAGE', 'متن پیام نمی‌تواند خالی باشد.');
    }
    if (body.length > 2000) {
      throw new V1AuthError(
        400,
        'WIDGET_MESSAGE_TOO_LONG',
        'طول پیام بیش از حد مجاز (۲۰۰۰ کاراکتر) است.',
      );
    }

    const nowIso = new Date(nowMs).toISOString();
    const updatedSession: V1WidgetSessionRecord = {
      ...session,
      messageCount: session.messageCount + 1,
      windowMessageCount: currentWindowCount + 1,
      lastMessageWindowStart: inSameWindow ? session.lastMessageWindowStart : nowIso,
      lastActiveAt: nowIso,
    };
    this.widgetSessionsByHash.set(tokenHash, updatedSession);
    this.widgetSessionsById.set(session.id, updatedSession);

    const gatewayCaller: V1CallerContext = {
      tenantId: session.tenantId,
      appUserId: 'widget-public-gateway',
      firebaseUid: 'widget-gateway',
      email: null,
      displayName: session.visitorName,
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: true,
    };

    const result = await this.appendConversationMessage(gatewayCaller, session.conversationId, {
      senderType: 'customer',
      senderName: session.visitorName,
      body,
      triggerAiReply: true,
    });

    const aiTurn = result.aiTurn!;
    return {
      conversation: sanitizePublicWidgetConversation(result.conversation, aiTurn.handoffTriggered),
      customerMessage: {
        id: result.addedMessage.id,
        senderType: 'customer',
        senderName: result.addedMessage.senderName,
        body: result.addedMessage.body,
        confidence: null,
        citations: [],
        createdAt: result.addedMessage.createdAt,
      },
      aiTurn,
    };
  }

  public async revokePublicWidgetSession(input: {
    readonly sessionToken?: string;
    readonly sessionId?: string;
    readonly caller?: V1CallerContext;
  }): Promise<{ readonly revoked: boolean; readonly sessionId: string; readonly status: 'revoked' }> {
    let target: V1WidgetSessionRecord | undefined;
    if (input.sessionToken) {
      target = this.widgetSessionsByHash.get(computeSha256Hex(input.sessionToken.trim()));
    } else if (input.sessionId && input.caller) {
      assertCallerPermission(input.caller, 'tenant.settings.manage', input.caller.tenantId);
      const found = this.widgetSessionsById.get(input.sessionId.trim());
      if (found) {
        assertTenantBoundary(input.caller, found.tenantId);
        target = found;
      }
    }

    if (!target) {
      throw new V1AuthError(404, 'WIDGET_SESSION_NOT_FOUND', 'نشست ویجت مورد نظر یافت نشد.');
    }

    const revokedRecord: V1WidgetSessionRecord = {
      ...target,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
    };
    this.widgetSessionsByHash.set(target.sessionTokenHash, revokedRecord);
    this.widgetSessionsById.set(target.id, revokedRecord);

    return { revoked: true, sessionId: target.id, status: 'revoked' };
  }

  public async createPublicPortalTicket(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly title: string;
    readonly description?: string;
    readonly category?: V1TicketCategory;
    readonly priority?: V1Priority;
    readonly customerName: string;
    readonly customerEmail?: string;
  }): Promise<V1TicketRecord> {
    this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);

    const key = (input.publicWidgetKey ?? '').trim();
    if (!key) {
      throw new V1AuthError(
        401,
        'PORTAL_WIDGET_KEY_REQUIRED',
        'برای ثبت تیکت پرتال عمومی، کلید ویجت معتبر الزامی است.',
      );
    }

    const installation = Array.from(this.widgetInstallations.values()).find(
      (w) => w.publicWidgetKey === key && w.isActive,
    );
    if (!installation) {
      throw new V1AuthError(404, 'WIDGET_NOT_FOUND', 'کلید ویجت پرتال معتبر نیست یا غیرفعال است.');
    }

    const cleanOrigin = normalizeOriginHostname(input.originDomain);
    if (!isWidgetOriginAllowed(installation.allowedDomains, cleanOrigin)) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin || 'نامشخص'}» مجاز به ثبت تیکت در این پرتال نیست.`,
      );
    }

    const rateKey = `${installation.id}:${cleanOrigin}`;
    const nowMs = Date.now();
    const bucket = this.portalRateLimits.get(rateKey);
    if (bucket && nowMs - bucket.windowStartMs < 60_000) {
      if (bucket.count >= Math.min(installation.rateLimitPerMinute, 10)) {
        throw new V1AuthError(429, 'PORTAL_RATE_LIMIT_EXCEEDED', 'تعداد درخواست ثبت تیکت بیش از حد مجاز است.');
      }
      bucket.count += 1;
    } else {
      this.portalRateLimits.set(rateKey, { windowStartMs: nowMs, count: 1 });
    }

    const portalCaller: V1CallerContext = {
      tenantId: installation.tenantId,
      appUserId: 'portal-public-gateway',
      firebaseUid: 'portal-gateway',
      email: input.customerEmail ?? null,
      displayName: input.customerName?.trim() || 'مشتری پرتال',
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: true,
    };

    return this.createTicket(portalCaller, {
      title: input.title,
      description: input.description,
      category: input.category,
      priority: input.priority,
      customerName: input.customerName,
    });
  }

  public async listVoiceSessions(caller: V1CallerContext): Promise<V1VoiceSessionRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.voiceSessions.values())
      .filter((v) => v.tenantId === caller.tenantId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async searchVoiceKnowledge(
    caller: V1CallerContext,
    sessionId: string,
    query: string,
    topK = 5,
  ): Promise<readonly { readonly citation: V1CitationItem; readonly content: string; readonly ownerAuthorizedDatedCommercialEvidence: boolean }[]> {
    const cleanQuery = query.trim().slice(0, 500);
    if (!cleanQuery) {
      throw new V1AuthError(400, 'VOICE_KNOWLEDGE_QUERY_INVALID', 'عبارت جست‌وجوی پایگاه دانش معتبر نیست.');
    }
    const session = this.voiceSessions.get(sessionId);
    if (!session || session.tenantId !== caller.tenantId) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی در این فضای کاری یافت نشد.');
    }
    if (session.status !== 'active' || session.connectionMode !== 'live_webrtc') {
      throw new V1AuthError(409, 'VOICE_SESSION_NOT_LIVE', 'جست‌وجوی دانش فقط برای نشست زنده و فعال مجاز است.');
    }
    const matches = await this.retrieveKnowledgeForTenant(
      caller,
      cleanQuery,
      Math.max(1, Math.min(5, Math.floor(topK))),
    );
    return matches.map((match) => ({
      citation: match.citation,
      content: match.chunk.content.slice(0, 1800),
      ownerAuthorizedDatedCommercialEvidence: isOwnerAuthorizedDatedCommercialEvidenceMatch(cleanQuery, match),
    }));
  }

  public async createVoiceLiveToken(
    caller: V1CallerContext,
    options: { readonly sessionId: string },
  ): Promise<V1VoiceLiveTokenDto> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const sessionId = options.sessionId.trim();
    if (!sessionId) {
      throw new V1AuthError(400, 'VOICE_SESSION_ID_REQUIRED', 'شناسه نشست صوتی ارسال نشده است.');
    }
    const session = this.voiceSessions.get(sessionId);
    if (!session || session.tenantId !== caller.tenantId) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی در این فضای کاری یافت نشد.');
    }
    if (session.status !== 'active' || session.connectionMode !== 'live_webrtc') {
      throw new V1AuthError(409, 'VOICE_SESSION_NOT_LIVE', 'برای نشست غیرزنده یا پایان‌یافته نمی‌توان توکن Gemini Live صادر کرد.');
    }

    const assistantConfig = await this.getAssistantConfig(caller);
    const crmCustomer = session.customerId ? this.customers.get(session.customerId) : undefined;
    const customerContext = crmCustomer?.tenantId === caller.tenantId
      ? {
          name: crmCustomer.fullName,
          companyName: crmCustomer.companyName,
          interestedProduct: crmCustomer.interestedProduct,
          tickets: Array.from(this.tickets.values())
            .filter((ticket) => ticket.tenantId === caller.tenantId && ticket.customerId === crmCustomer.id)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 8)
            .map((ticket) => ({
              ticketCode: ticket.ticketCode,
              title: ticket.title,
              category: ticket.category,
              status: ticket.status,
              createdAt: ticket.createdAt,
              updatedAt: ticket.updatedAt,
            })),
          memories: Array.from(this.customerMemories.values())
            .filter((memory) =>
              memory.tenantId === caller.tenantId &&
              memory.customerId === crmCustomer.id &&
              Boolean(memory.sourceConversationId) &&
              Boolean(memory.sourceMessageId) &&
              memory.isActive &&
              memory.approvalState === 'approved' &&
              ['customer_confirmed', 'staff_verified'].includes(memory.verificationStatus) &&
              memory.sensitivity === 'normal' &&
              ['customer_stated', 'staff_entered'].includes(memory.sourceType) &&
              ['fact', 'preference', 'intent'].includes(memory.memoryType) &&
              Boolean(memory.approvedAt) &&
              (!memory.expiresAt || Date.parse(memory.expiresAt) > Date.now()),
            )
            .slice(0, 8)
            .map((memory) => ({
              memoryType: memory.memoryType as 'fact' | 'preference' | 'intent',
              content: memory.content,
              sourceConversationId: memory.sourceConversationId!,
              sourceMessageId: memory.sourceMessageId!,
              sourceType: memory.sourceType,
              verificationStatus: memory.verificationStatus as 'customer_confirmed' | 'staff_verified',
              approvalState: 'approved' as const,
              sensitivity: 'normal' as const,
              isActive: true as const,
              confidence: memory.confidence,
              approvedAt: memory.approvedAt!,
              expiresAt: memory.expiresAt ?? undefined,
            })),
        }
      : undefined;
    const workspaceSettings = this.workspaceSettings.get(caller.tenantId);
    const businessContext = workspaceSettings
      ? {
          displayNameFa: workspaceSettings.displayNameFa,
          legalNameFa: workspaceSettings.legalNameFa,
          supportPhone: workspaceSettings.supportPhone,
          supportEmail: workspaceSettings.supportEmail,
          workingHoursFa: workspaceSettings.workingHoursFa,
          primaryDomain: workspaceSettings.primaryDomain,
        }
      : undefined;
    const systemInstruction = buildProfessionalPersianLiveVoicePrompt(assistantConfig, {
      customerContext,
      businessContext,
    });

    let token;
    try {
      token = await createGeminiLiveEphemeralToken({
        model: resolveGeminiLiveModel(process.env.GEMINI_LIVE_MODEL),
        systemInstruction,
      });
    } catch (error) {
      if (error instanceof GeminiLiveProvisioningError) {
        throw new V1AuthError(error.statusCode, error.code, error.message);
      }
      throw error;
    }

    const updated: V1VoiceSessionRecord = {
      ...session,
      modelUsed: token.model,
      implementationStatus: 'LIVE',
      ephemeralTokenSupported: true,
      diagnosticReasonFa: 'توکن موقت Gemini Live صادر شد؛ میکروفون و WebSocket باید در مرورگر کاربر متصل شوند.',
    };
    this.voiceSessions.set(sessionId, updated);

    return {
      mode: 'gemini_live_ephemeral',
      model: token.model,
      sessionId,
      wsEndpointHint: GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL,
      ephemeralToken: token.name,
      audioWorkletSampleRateHz: 16000,
      outputSampleRateHz: 24000,
      supportsBargeIn: true,
      diagnosticReasonFa: 'توکن یک‌بارمصرف Gemini Live صادر شد؛ اعتبار شروع نشست ۶۰ ثانیه و اعتبار کل توکن ۳۰ دقیقه است.',
      expiresAt: token.expiresAt,
    };
  }

  public getVoiceIdempotencyBindingForTest(tenantId: string, idempotencyKey: string) {
    return this.voiceIdempotencyBindings.get(`${tenantId}:voice_minutes:${idempotencyKey}`) ?? null;
  }

  public setVoiceIdempotencyStatusForTest(
    tenantId: string,
    idempotencyKey: string,
    status: 'expired' | 'released',
  ): void {
    const binding = this.voiceIdempotencyBindings.get(`${tenantId}:voice_minutes:${idempotencyKey}`);
    if (!binding) return;
    binding.status = status;
    if (status === 'expired') {
      binding.expiresAtMs = Date.now() - 1_000;
    }
  }

  public countVoiceQuotaReservationsForTest(tenantId: string): number {
    let count = 0;
    for (const binding of this.voiceIdempotencyBindings.values()) {
      if (binding.tenantId === tenantId) {
        count += 1;
      }
    }
    return count;
  }

  private readonly tenantSubscriptionStatusOverride = new Map<string, string>();

  public setTenantSubscriptionStatusForTest(
    tenantId: string,
    status: V1TenantSubscriptionRecord['status'] | 'canceled' | 'suspended',
  ): void {
    this.ensureTenantSeeded(tenantId);
    this.tenantSubscriptionStatusOverride.set(tenantId, status);
  }

  private assertInMemoryVoiceSubscriptionActive(tenantId: string): void {
    const sub = this.tenantSubscriptions.get(tenantId);
    if (!sub) {
      throw new V1AuthError(
        402,
        'SUBSCRIPTION_REQUIRED',
        'برای مصرف قابلیت‌های عملیاتی، اشتراک معتبر برای این مستأجر لازم است.',
      );
    }
    const effectiveStatus = this.tenantSubscriptionStatusOverride.get(tenantId) ?? sub.status;
    if (!['active', 'trialing', 'past_due'].includes(effectiveStatus)) {
      throw new V1AuthError(
        402,
        'SUBSCRIPTION_INACTIVE',
        'وضعیت اشتراک این مستأجر اجازه مصرف سرویس را نمی‌دهد.',
      );
    }
    const periodStartMs = Date.parse(sub.billingCycleStart);
    const periodEndMs = Date.parse(sub.billingCycleEnd);
    if (!Number.isFinite(periodStartMs) || !Number.isFinite(periodEndMs) || periodEndMs <= periodStartMs) {
      throw new V1AuthError(503, 'SUBSCRIPTION_PERIOD_INVALID', 'بازه صورتحساب مستأجر معتبر نیست.');
    }
    if (Date.now() >= periodEndMs) {
      throw new V1AuthError(
        402,
        'SUBSCRIPTION_PERIOD_EXPIRED',
        'دوره اشتراک به پایان رسیده است و باید تمدید شود.',
      );
    }
  }

  public async startVoiceSession(
    caller: V1CallerContext,
    input: {
      readonly customerName: string;
      readonly customerPhone?: string;
      readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
      readonly conversationId?: string | null;
      readonly customerId?: string | null;
      readonly portalAccountId?: string | null;
      readonly firebaseUid?: string | null;
      readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
      readonly idempotencyKey?: string;
    },
  ): Promise<V1VoiceSessionRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    // Fail-closed billing governance: subscription state is validated BEFORE
    // idempotency replay so canceled/expired tenants cannot bypass billing on retry.
    this.assertInMemoryVoiceSubscriptionActive(caller.tenantId);

    const validatedKey = normalizeIdempotencyKeyStrict(input.idempotencyKey, 'voice-start');
    const requestHash = computeVoiceSessionStartRequestHash({
      tenantId: caller.tenantId,
      customerId: input.customerId ?? null,
      portalAccountId: input.portalAccountId ?? null,
      conversationId: input.conversationId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      firebaseUid: input.firebaseUid ?? null,
      direction: input.direction,
      connectionMode: input.connectionMode,
    });
    const bindingKey = `${caller.tenantId}:voice_minutes:${validatedKey}`;

    const existingBinding = this.voiceIdempotencyBindings.get(bindingKey);
    if (existingBinding) {
      if (existingBinding.status === 'reserved' && existingBinding.expiresAtMs <= Date.now()) {
        existingBinding.status = 'expired';
      }
      if (existingBinding.requestHash !== requestHash) {
        throw new V1AuthError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'کلید یکتایی (Idempotency-Key) قبلاً با مقدار یا محتوای متفاوتی ثبت شده است.',
        );
      }
      if (existingBinding.status === 'expired') {
        throw new V1AuthError(
          409,
          'RESERVATION_EXPIRED',
          'رزرو سهمیه مرتبط با این کلید یکتایی منقضی شده است و قابل استفاده مجدد نیست.',
        );
      }
      if (existingBinding.status === 'released') {
        throw new V1AuthError(
          409,
          'RESERVATION_INACTIVE',
          'رزرو سهمیه مرتبط با این کلید یکتایی آزاد یا غیرفعال شده است.',
        );
      }
      const existingSession = this.voiceSessions.get(existingBinding.sessionId);
      if (!existingSession || existingSession.tenantId !== caller.tenantId) {
        throw new V1AuthError(
          409,
          'RESERVATION_INACTIVE',
          'نشست صوتی مرتبط با این کلید یکتایی یافت نشد.',
        );
      }
      return existingSession;
    }

    const inFlight = this.voiceStartInFlight.get(bindingKey);
    if (inFlight) {
      if (inFlight.requestHash !== requestHash) {
        throw new V1AuthError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'کلید یکتایی (Idempotency-Key) قبلاً با مقدار یا محتوای متفاوتی در حال پردازش است.',
        );
      }
      return inFlight.promise;
    }

    const createPromise = (async (): Promise<V1VoiceSessionRecord> => {
      const id = `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const nowIso = new Date().toISOString();
      const isLiveModeRequested = input.connectionMode === 'live_webrtc';
      const welcomeText = isLiveModeRequested
        ? 'سلام، به بخش مکالمه زنده صوتی خوش آمدید. در خدمت شما هستم؛ بفرمایید.'
        : 'نشست ثبت نوبت صوتی (حالت PARTIAL Text-Relay) آماده است. اتصال جریان صوتی دوطرفه میکروفون هنوز فعال نشده است.';
      // Sandbox voice sessions are explicitly PARTIAL and never synthesize a fake welcome audio clip.
      const welcomeSpeech = null;

      const record: V1VoiceSessionRecord = {
        id,
        tenantId: caller.tenantId,
        conversationId: input.conversationId ?? null,
        customerId: input.customerId ?? null,
        portalAccountId: input.portalAccountId ?? null,
        firebaseUid: input.firebaseUid ?? null,
        customerName: (input.customerName ?? '').trim() || 'مشتری تماس صوتی',
        customerPhone: (input.customerPhone ?? '').trim(),
        direction: input.direction ?? 'web_rtc',
        status: 'active',
        modelUsed: 'gemini-3.8-live',
        connectionMode: isLiveModeRequested ? 'live_webrtc' : 'partial_text_relay',
        implementationStatus: 'PARTIAL',
        ephemeralTokenSupported: false,
        diagnosticReasonFa: isLiveModeRequested
          ? 'ضبط میکروفون مرورگر و رله نوبتی RAG فعال است؛ استریم دوطرفه WebSocket Gemini Live نیازمند سرور رله پایدار خارجی است.'
          : 'ارتباط صوتی دوطرفه بلادرنگ (PCM/WebSocket Gemini Live) در این نسخه فعال نیست؛ تنها حالت ثبت رونوشت متنی (Text-Relay) و ارکستراسیون RAG در دسترس است.',
        turnCount: 0,
        durationSeconds: 0,
        transcript: [
          {
            id: 'vt-init',
            speaker: 'ai_voice',
            speakerLabel: isLiveModeRequested
              ? 'دستیار صوتی رادموکس'
              : 'دستیار صوتی رادموکس (حالت متنی آزمایشی)',
            text: welcomeText,
            timestamp: new Date().toLocaleTimeString('fa-IR', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            audioBase64Wav: null,
          },
        ],
        detectedEntities: [],
        groundedCitations: [],
        audioOutputBase64Wav: null,
        audioMimeType: null,
        startedAt: nowIso,
        endedAt: null,
      };

      this.voiceSessions.set(id, record);
      this.voiceIdempotencyBindings.set(bindingKey, {
        tenantId: caller.tenantId,
        idempotencyKey: validatedKey,
        requestHash,
        sessionId: id,
        status: 'reserved',
        reservedAmount: 1,
        settledAmount: null,
        expiresAtMs: Date.now() + 180_000,
      });
      return record;
    })();

    this.voiceStartInFlight.set(bindingKey, { requestHash, promise: createPromise });
    try {
      return await createPromise;
    } finally {
      this.voiceStartInFlight.delete(bindingKey);
    }
  }

  public async processVoiceTurn(
    caller: V1CallerContext,
    sessionId: string,
    input: {
      readonly spokenText?: string;
      readonly audioBase64?: string;
      readonly audioMimeType?: string;
      readonly interrupted?: boolean;
      readonly endSession?: boolean;
      readonly idempotencyKey?: string;
      readonly liveResponseText?: string;
      readonly liveKnowledgeQuery?: string;
      readonly redactTranscriptByConsent?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const initialExisting = this.voiceSessions.get(sessionId);
    if (!initialExisting) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, initialExisting.tenantId);

    const hasExplicitTurnKey = Boolean(input.idempotencyKey && input.idempotencyKey.trim().length > 0);
    const validatedTurnKey = hasExplicitTurnKey
      ? normalizeIdempotencyKeyStrict(input.idempotencyKey, 'voice-turn')
      : null;
    const turnRequestHash = validatedTurnKey
      ? computeVoiceTurnRequestHash({
          tenantId: caller.tenantId,
          sessionId,
          spokenText: input.spokenText,
          audioBase64: input.audioBase64,
          audioMimeType: input.audioMimeType,
          interrupted: input.interrupted,
          endSession: input.endSession,
          liveResponseText: input.liveResponseText,
          liveKnowledgeQuery: input.liveKnowledgeQuery,
        })
      : null;
    const turnBindingKey = validatedTurnKey
      ? `${caller.tenantId}:${sessionId}:${validatedTurnKey}`
      : null;

    // Replay check MUST execute BEFORE existing.status === 'completed' so lost-response
    // retries of a committed turn (including endSession: true) return the exact original result.
    if (turnBindingKey && turnRequestHash) {
      const committedTurn = this.voiceTurnIdempotencyBindings.get(turnBindingKey);
      if (committedTurn) {
        if (committedTurn.requestHash !== turnRequestHash) {
          throw new V1AuthError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'کلید یکتایی نوبت صوتی (Idempotency-Key) قبلاً با محتوای متفاوتی ثبت شده است.',
          );
        }
        return committedTurn.result;
      }
      const inFlightTurn = this.voiceTurnInFlight.get(turnBindingKey);
      if (inFlightTurn) {
        if (inFlightTurn.requestHash !== turnRequestHash) {
          throw new V1AuthError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'کلید یکتایی نوبت صوتی (Idempotency-Key) با محتوای متفاوتی هم‌اکنون در حال پردازش است.',
          );
        }
        return inFlightTurn.promise;
      }
    }

    const settleInMemoryBinding = (durationSeconds: number) => {
      for (const binding of this.voiceIdempotencyBindings.values()) {
        if (binding.tenantId === caller.tenantId && binding.sessionId === sessionId && binding.status === 'reserved') {
          binding.status = 'settled';
          binding.settledAmount = Number((durationSeconds / 60).toFixed(3));
        }
      }
    };

    const executeTurn = async (): Promise<{
      readonly session: V1VoiceSessionRecord;
      readonly aiTurn?: OrchestrateAiTurnOutput;
    }> => {
      const existing = this.voiceSessions.get(sessionId);
      if (!existing) {
        throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
      }

      if (existing.status === 'completed') {
        if (input.endSession && !input.spokenText?.trim() && !input.audioBase64?.trim()) {
          settleInMemoryBinding(existing.durationSeconds);
          return { session: existing };
        }
        throw new V1AuthError(
          409,
          'VOICE_SESSION_ALREADY_COMPLETED',
          'این نشست صوتی قبلاً پایان یافته است و امکان ثبت نوبت جدید وجود ندارد.',
        );
      }

      if (input.endSession && !input.spokenText?.trim() && !input.audioBase64?.trim()) {
        const elapsedSeconds = Math.max(
          existing.durationSeconds,
          Math.max(1, Math.round((Date.now() - Date.parse(existing.startedAt)) / 1000)),
        );
        const ended: V1VoiceSessionRecord = {
          ...existing,
          status: 'completed',
          durationSeconds: elapsedSeconds,
          endedAt: new Date().toISOString(),
        };
        this.voiceSessions.set(sessionId, ended);
        settleInMemoryBinding(elapsedSeconds);
        return { session: ended };
      }

      let spokenText = (input.spokenText ?? '').trim();
      if (!spokenText && input.audioBase64?.trim()) {
        const transcribed = await transcribeCustomerAudioBase64(
          input.audioBase64,
          input.audioMimeType ?? 'audio/wav',
        );
        if (!transcribed) {
          throw new V1AuthError(
            503,
            'VOICE_TRANSCRIPTION_UNAVAILABLE',
            'سرویس تبدیل گفتار به متن (Gemini Transcribe) در این محیط فعال نیست یا صوت ارسالی قابل تشخیص نبود. لطفاً کلید GEMINI_API_KEY را پیکربندی کنید یا متن گفتار خود را همراه با پیام ارسال نمایید.',
          );
        }
        spokenText = transcribed;
      }

      if (!spokenText) {
        throw new V1AuthError(400, 'EMPTY_VOICE_INPUT', 'متن یا صوت ورودی نوبت مکالمه خالی است.');
      }

      const redactByConsent = input.redactTranscriptByConsent === true;
      const liveResponseText = (input.liveResponseText ?? '').trim();
      const explicitLiveKnowledgeQuery = (input.liveKnowledgeQuery ?? '').trim().slice(0, 500);
      const isSimpleGreeting = isSimplePersianConversationalTurn(spokenText);

      // Append customer spoken message into the linked conversation so chat & voice share one history
      if (existing.conversationId && !redactByConsent) {
        const conv = this.conversations.get(existing.conversationId);
        if (conv && conv.tenantId === caller.tenantId) {
          const nowIso = new Date().toISOString();
          const custMsg: V1MessageRecord = {
            id: `msg-v-${Date.now().toString(36)}-c`,
            tenantId: caller.tenantId,
            conversationId: conv.id,
            senderType: 'customer',
            senderName: existing.customerName,
            body: spokenText,
            isInternalNote: false,
            confidence: null,
            citations: [],
            createdAt: nowIso,
          };
          this.conversations.set(conv.id, {
            ...conv,
            messages: [...conv.messages, custMsg],
            lastMessagePreview: spokenText.slice(0, 120),
            lastMessageAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }

      let aiTurn: OrchestrateAiTurnOutput;
      if (liveResponseText) {
        if (existing.connectionMode !== 'live_webrtc') {
          throw new V1AuthError(
            409,
            'LIVE_VOICE_SESSION_REQUIRED',
            'ثبت پاسخ مدل Live فقط برای نشست WebRTC صوتی مجاز است.',
          );
        }
        if (liveResponseText.length > 8_000) {
          throw new V1AuthError(
            400,
            'LIVE_VOICE_TURN_INVALID',
            'پاسخ مدل Gemini Live برای ثبت معتبر نیست.',
          );
        }
        const createdAt = new Date().toISOString();
        const aiRunId = `airun-live-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        if (isSimpleGreeting && !explicitLiveKnowledgeQuery) {
          const aiRun: V1AiRunRecord = {
            id: aiRunId,
            tenantId: caller.tenantId,
            conversationId: existing.conversationId,
            queryText: spokenText,
            normalizedQuery: normalizePersianKnowledgeText(spokenText),
            modelUsed: existing.modelUsed || 'gemini-3.1-flash-live-preview',
            providerMode: 'gemini_live_api',
            confidence: null,
            retrievalSimilarityScore: 0,
            groundingStatus: 'grounded',
            executedTools: [],
            abstained: false,
            handoffTriggered: false,
            handoffReason: null,
            promptInjectionDetected: false,
            responseText: liveResponseText,
            citations: [],
            createdTicketId: null,
            latencyMs: 0,
            inputTokens: 0,
            outputTokens: 0,
            providerError: null,
            createdAt,
          };
          this.aiRuns.set(aiRunId, aiRun);
          aiTurn = {
            aiRun,
            responseText: liveResponseText,
            confidence: null,
            retrievalSimilarityScore: 0,
            groundingStatus: 'grounded',
            executedTools: [],
            abstained: false,
            handoffTriggered: false,
            handoffReason: null,
            promptInjectionDetected: false,
            citations: [],
            providerMode: 'gemini_live_api',
            providerError: null,
            trace: [
              { step: 1, name: 'gemini_live_audio', outcome: 'conversational Persian greeting persisted without fabricated RAG query' },
            ],
          };
        } else {
          const effectiveQuery = explicitLiveKnowledgeQuery || spokenText.slice(0, 500);
          const verifiedMatches = await this.searchVoiceKnowledge(caller, sessionId, effectiveQuery, 5);
          const citations = verifiedMatches.map((m) => m.citation);
          const priceGuardrailReason = detectPriceAmbiguityGuardrail(effectiveQuery, {
            tenantId: caller.tenantId,
          });
          const liveDataGuardrailReason = detectUnsupportedLiveBusinessDataIntent(effectiveQuery, {
            tenantId: caller.tenantId,
          });
          const canAnswerCurrentPriceFromDatedSnapshot =
            Boolean(liveDataGuardrailReason?.startsWith('قیمت ثبت‌شده در بستهٔ اسناد')) &&
            verifiedMatches.some((match) => match.ownerAuthorizedDatedCommercialEvidence);
          const hasVerifiedKnowledge =
            citations.length > 0 &&
            !priceGuardrailReason &&
            (!liveDataGuardrailReason || canAnswerCurrentPriceFromDatedSnapshot);
          const groundedResponseText = priceGuardrailReason
            ? priceGuardrailReason + ' هیچ‌یک از مقادیر ثبت‌شده قیمت قطعی محسوب نمی‌شود؛ تعیین مبلغ نهایی باید به کارشناس فروش ارجاع شود.'
            : liveDataGuardrailReason && !canAnswerCurrentPriceFromDatedSnapshot
              ? 'برای پاسخ قطعی باید اطلاعات جاری سامانه عملیاتی بررسی شود. من به منبع زندهٔ قیمت، موجودی یا وضعیت سفارش متصل نیستم و از روی سند ثابت عدد یا وضعیت اعلام نمی‌کنم؛ پاسخ نهایی باید توسط کارشناس تأیید شود.'
              : hasVerifiedKnowledge
                ? liveResponseText
                : HONEST_PERSIAN_ABSTENTION_MESSAGE;
          const aiRun: V1AiRunRecord = {
            id: aiRunId,
            tenantId: caller.tenantId,
            conversationId: existing.conversationId,
            queryText: spokenText,
            normalizedQuery: normalizePersianKnowledgeText(effectiveQuery),
            modelUsed: existing.modelUsed || 'gemini-3.1-flash-live-preview',
            providerMode: 'gemini_live_api',
            confidence: null,
            retrievalSimilarityScore: citations[0]?.similarityScore ?? 0,
            groundingStatus: hasVerifiedKnowledge ? 'grounded' : 'abstained',
            executedTools: ['search_tenant_knowledge'],
            abstained: !hasVerifiedKnowledge,
            handoffTriggered: !hasVerifiedKnowledge,
            handoffReason: hasVerifiedKnowledge
              ? null
              : priceGuardrailReason ??
                liveDataGuardrailReason ??
                'در پایگاه دانش منتشرشده‌ی این کسب‌وکار مدرک معتبر برای پاسخ یافت نشد.',
            promptInjectionDetected: false,
            responseText: groundedResponseText,
            citations,
            createdTicketId: null,
            latencyMs: 0,
            inputTokens: 0,
            outputTokens: 0,
            providerError: hasVerifiedKnowledge
              ? null
              : priceGuardrailReason
                ? 'PRICE_DISCLOSURE_GUARDRAIL'
                : liveDataGuardrailReason
                  ? 'LIVE_OPERATIONAL_DATA_SOURCE_REQUIRED'
                  : 'LIVE_KNOWLEDGE_NO_MATCH',
            createdAt,
          };
          this.aiRuns.set(aiRunId, aiRun);
          aiTurn = {
            aiRun,
            responseText: groundedResponseText,
            confidence: null,
            retrievalSimilarityScore: aiRun.retrievalSimilarityScore ?? 0,
            groundingStatus: aiRun.groundingStatus ?? 'abstained',
            executedTools: aiRun.executedTools ?? [],
            abstained: aiRun.abstained,
            handoffTriggered: aiRun.handoffTriggered,
            handoffReason: aiRun.handoffReason,
            promptInjectionDetected: false,
            citations,
            providerMode: 'gemini_live_api',
            providerError: aiRun.providerError ?? null,
            trace: [
              { step: 1, name: 'gemini_live_audio', outcome: 'native duplex Live API response received' },
              {
                step: 2,
                name: 'server_knowledge_revalidation',
                outcome: hasVerifiedKnowledge
                  ? `verified ${citations.length} published tenant citation(s)`
                  : 'no published tenant evidence; replaced answer with safe abstention',
              },
            ],
          };
        }

        if (existing.conversationId && !redactByConsent) {
          const conv = this.conversations.get(existing.conversationId);
          if (conv && conv.tenantId === caller.tenantId) {
            const nowIso = new Date().toISOString();
            const aiMsg: V1MessageRecord = {
              id: `msg-v-${Date.now().toString(36)}-a`,
              tenantId: caller.tenantId,
              conversationId: conv.id,
              senderType: 'ai_assistant',
              senderName: 'دستیار صوتی رادموکس',
              body: aiTurn.responseText,
              isInternalNote: false,
              confidence: aiTurn.confidence,
              citations: aiTurn.citations,
              createdAt: nowIso,
            };
            this.conversations.set(conv.id, {
              ...conv,
              status: aiTurn.handoffTriggered ? 'handoff_pending' : conv.status,
              handoffReason: aiTurn.handoffReason ?? conv.handoffReason,
              messages: [...conv.messages, aiMsg],
              lastMessagePreview: aiTurn.responseText.slice(0, 120),
              lastMessageAt: nowIso,
              updatedAt: nowIso,
            });
          }
        }
      } else if (isSimpleGreeting) {
        const createdAt = new Date().toISOString();
        const aiRunId = `airun-greet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const greetingReply =
          /خداحافظ|خدانگهدار|فعلا|بای|bye/i.test(spokenText)
            ? 'خدانگهدار! هر زمان پرسشی درباره محصولات یا خدمات داشتید، در خدمت شما هستم.'
            : /ممنون|مرسی|متشکر|سپاس|thanks/i.test(spokenText)
              ? 'خواهش می‌کنم! اگر سوال دیگری دارید با کمال میل راهنمایی می‌کنم.'
              : 'سلام، وقت شما بخیر! چطور می‌توانم در مورد محصولات یا خدمات کمکتان کنم؟';
        const aiRun: V1AiRunRecord = {
          id: aiRunId,
          tenantId: caller.tenantId,
          conversationId: existing.conversationId,
          queryText: spokenText,
          normalizedQuery: normalizePersianKnowledgeText(spokenText),
          modelUsed: existing.modelUsed || 'gemini-3.1-flash-live-preview',
          providerMode: 'deterministic_fallback',
          confidence: null,
          retrievalSimilarityScore: 0,
          groundingStatus: 'grounded',
          executedTools: [],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          responseText: greetingReply,
          citations: [],
          createdTicketId: null,
          latencyMs: 1,
          inputTokens: 0,
          outputTokens: 0,
          providerError: null,
          createdAt,
        };
        this.aiRuns.set(aiRunId, aiRun);
        aiTurn = {
          aiRun,
          responseText: greetingReply,
          confidence: null,
          retrievalSimilarityScore: 0,
          groundingStatus: 'grounded',
          executedTools: [],
          abstained: false,
          handoffTriggered: false,
          handoffReason: null,
          promptInjectionDetected: false,
          citations: [],
          providerMode: 'deterministic_fallback',
          providerError: null,
          trace: [
            { step: 1, name: 'conversational_greeting', outcome: 'responded naturally to Persian greeting without fabricated RAG query' },
          ],
        };
        if (existing.conversationId && !redactByConsent) {
          const conv = this.conversations.get(existing.conversationId);
          if (conv && conv.tenantId === caller.tenantId) {
            const nowIso = new Date().toISOString();
            const aiMsg: V1MessageRecord = {
              id: `msg-v-${Date.now().toString(36)}-a`,
              tenantId: caller.tenantId,
              conversationId: conv.id,
              senderType: 'ai_assistant',
              senderName: 'دستیار صوتی رادموکس',
              body: greetingReply,
              isInternalNote: false,
              confidence: null,
              citations: [],
              createdAt: nowIso,
            };
            this.conversations.set(conv.id, {
              ...conv,
              messages: [...conv.messages, aiMsg],
              lastMessagePreview: greetingReply.slice(0, 120),
              lastMessageAt: nowIso,
              updatedAt: nowIso,
            });
          }
        }
      } else {
        aiTurn = await this.runAiAssistantQuery(caller, {
          queryText: spokenText,
          conversationId: redactByConsent ? null : existing.conversationId,
          customerName: existing.customerName,
        });
      }

      const speechOut = liveResponseText
        ? null
        : await synthesizePersianSpeechWavBase64(aiTurn.responseText);

      const timeStr = new Date().toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      // Re-read the latest voice session snapshot right before committing so two concurrent
      // distinct turn keys on the same session NEVER silently overwrite each other's transcript.
      const latestSession = this.voiceSessions.get(sessionId);
      if (!latestSession) {
        throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
      }
      if (latestSession.status === 'completed') {
        throw new V1AuthError(
          409,
          'VOICE_SESSION_ALREADY_COMPLETED',
          'این نشست صوتی قبلاً پایان یافته است و امکان ثبت نوبت جدید وجود ندارد.',
        );
      }

      const prevTranscript = input.interrupted
        ? latestSession.transcript.map((entry, idx) =>
            idx === latestSession.transcript.length - 1 && entry.speaker === 'ai_voice'
              ? { ...entry, interrupted: true }
              : entry,
          )
        : latestSession.transcript;

      const customerTurn: V1VoiceTurnEntry = {
        id: `vt-c-${Date.now().toString(36)}`,
        speaker: 'customer',
        speakerLabel: latestSession.customerName,
        text: spokenText,
        timestamp: timeStr,
      };

      const aiVoiceTurn: V1VoiceTurnEntry = {
        id: `vt-a-${Date.now().toString(36)}`,
        speaker: 'ai_voice',
        speakerLabel:
          latestSession.connectionMode === 'live_webrtc'
            ? 'دستیار صوتی رادموکس'
            : 'دستیار رادموکس (Text-Relay)',
        text: aiTurn.responseText,
        timestamp: timeStr,
        confidence: aiTurn.confidence,
        citations: aiTurn.citations,
        audioBase64Wav: speechOut?.audioBase64Wav ?? null,
      };

      const updated: V1VoiceSessionRecord = {
        ...latestSession,
        status: input.endSession
          ? 'completed'
          : aiTurn.handoffTriggered
            ? 'handoff_queued'
            : 'active',
        turnCount: latestSession.turnCount + 1,
        durationSeconds: Math.max(
          latestSession.durationSeconds,
          Math.max(1, Math.round((Date.now() - Date.parse(latestSession.startedAt)) / 1000)),
        ),
        transcript: redactByConsent
          ? latestSession.transcript
          : [...prevTranscript, customerTurn, aiVoiceTurn],
        transcriptRedactedByConsent: Boolean(redactByConsent || latestSession.transcriptRedactedByConsent),
        groundedCitations: [
          ...latestSession.groundedCitations,
          ...aiTurn.citations.filter(
            (c) => !latestSession.groundedCitations.some((ec) => ec.sourceCode === c.sourceCode),
          ),
        ],
        audioOutputBase64Wav: speechOut?.audioBase64Wav ?? null,
        audioMimeType: speechOut?.audioMimeType ?? null,
        endedAt: input.endSession ? new Date().toISOString() : latestSession.endedAt,
      };

      this.voiceSessions.set(sessionId, updated);
      if (input.endSession) {
        settleInMemoryBinding(updated.durationSeconds);
      }
      return { session: updated, aiTurn };
    };

    if (!turnBindingKey || !turnRequestHash || !validatedTurnKey) {
      return executeTurn();
    }

    const turnPromise = (async () => {
      const result = await executeTurn();
      this.voiceTurnIdempotencyBindings.set(turnBindingKey, {
        tenantId: caller.tenantId,
        sessionId,
        idempotencyKey: validatedTurnKey,
        requestHash: turnRequestHash,
        result,
      });
      return result;
    })();

    this.voiceTurnInFlight.set(turnBindingKey, {
      requestHash: turnRequestHash,
      promise: turnPromise,
    });
    try {
      return await turnPromise;
    } finally {
      this.voiceTurnInFlight.delete(turnBindingKey);
    }
  }

  public async listTeamMembers(caller: V1CallerContext): Promise<V1TeamMemberRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.teamMembers.values()).filter((m) => m.tenantId === caller.tenantId);
  }

  public async inviteTeamMember(
    caller: V1CallerContext,
    input: {
      readonly fullName: string;
      readonly email: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
    },
  ): Promise<V1TeamMemberRecord> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    assertCanInviteRole(caller, input.roleName);
    this.ensureTenantSeeded(caller.tenantId);

    const fullName = (input.fullName ?? '').trim();
    const email = (input.email ?? '').trim().toLowerCase();
    if (!fullName || !email || !email.includes('@')) {
      throw new V1AuthError(
        400,
        'INVALID_MEMBER_INPUT',
        'نام کامل و ایمیل معتبر همکار الزامی است.',
      );
    }

    const roleTitles: Record<SystemRoleName, string> = {
      tenant_owner: 'مالک مستأجر (Tenant Owner)',
      tenant_admin: 'مدیر سیستم (Tenant Admin)',
      sales_manager: 'مدیر فروش (Sales Manager)',
      operations_manager: 'مدیر عملیات (Operations Manager)',
      support_agent: 'کارشناس پشتیبانی (Support Agent)',
      sales_agent: 'کارشناس فروش (Sales Agent)',
      ai_supervisor: 'ناظر هوش مصنوعی (AI Supervisor)',
      marketer: 'کارشناس بازاریابی (Marketer)',
      viewer: 'مشاهده‌گر (Viewer)',
    };

    const id = `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const record: V1TeamMemberRecord = {
      id,
      tenantId: caller.tenantId,
      fullName,
      email,
      roleName: input.roleName,
      roleTitleFa: roleTitles[input.roleName] ?? input.roleName,
      departmentFa: (input.departmentFa ?? '').trim() || 'پشتیبانی و فروش',
      status: 'invited',
      permissions: ROLE_PERMISSION_MATRIX[input.roleName] ?? ROLE_PERMISSION_MATRIX.viewer,
      activeConversations: 0,
      lastActiveAt: new Date().toISOString(),
    };

    this.teamMembers.set(id, record);
    return record;
  }

  public async updateTeamMember(
    caller: V1CallerContext,
    memberId: string,
    patch: {
      readonly roleName?: SystemRoleName;
      readonly status?: 'active' | 'invited' | 'suspended';
      readonly departmentFa?: string;
    },
  ): Promise<V1TeamMemberRecord> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const existing = this.teamMembers.get(memberId);
    if (!existing || existing.tenantId !== caller.tenantId) {
      throw new V1AuthError(404, 'MEMBER_NOT_FOUND', 'عضو تیم مورد نظر یافت نشد.');
    }

    const roleTitles: Record<SystemRoleName, string> = {
      tenant_owner: 'مالک مستأجر (Tenant Owner)',
      tenant_admin: 'مدیر سیستم (Tenant Admin)',
      sales_manager: 'مدیر فروش (Sales Manager)',
      operations_manager: 'مدیر عملیات (Operations Manager)',
      support_agent: 'کارشناس پشتیبانی (Support Agent)',
      sales_agent: 'کارشناس فروش (Sales Agent)',
      ai_supervisor: 'ناظر هوش مصنوعی (AI Supervisor)',
      marketer: 'کارشناس بازاریابی (Marketer)',
      viewer: 'مشاهده‌گر (Viewer)',
    };

    if (patch.roleName && patch.roleName !== existing.roleName) {
      if (existing.roleName === 'tenant_owner') {
        throw new V1AuthError(403, 'OWNER_ROLE_IMMUTABLE', 'نقش مالک اصلی مستأجر قابل تغییر نیست.');
      }
      assertCanInviteRole(caller, patch.roleName);
    }
    if (existing.roleName === 'tenant_owner' && patch.status && patch.status !== 'active') {
      throw new V1AuthError(403, 'OWNER_ROLE_IMMUTABLE', 'عضویت مالک اصلی مستأجر قابل تعلیق یا لغو نیست.');
    }

    const nextRole = patch.roleName ?? existing.roleName;
    const updated: V1TeamMemberRecord = {
      ...existing,
      roleName: nextRole,
      roleTitleFa: roleTitles[nextRole] ?? existing.roleTitleFa,
      permissions: ROLE_PERMISSION_MATRIX[nextRole] ?? existing.permissions,
      status: patch.status ?? existing.status,
      departmentFa: patch.departmentFa?.trim() || existing.departmentFa,
      lastActiveAt: new Date().toISOString(),
    };
    this.teamMembers.set(memberId, updated);
    return updated;
  }

  public async getWorkspaceSettings(caller: V1CallerContext): Promise<V1WorkspaceSettingsRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return this.workspaceSettings.get(caller.tenantId)!;
  }

  public async updateWorkspaceSettings(
    caller: V1CallerContext,
    patch: Partial<Omit<V1WorkspaceSettingsRecord, 'tenantId' | 'updatedAt'>>,
  ): Promise<V1WorkspaceSettingsRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const current = this.workspaceSettings.get(caller.tenantId)!;
    const updated: V1WorkspaceSettingsRecord = {
      ...current,
      ...patch,
      tenantId: caller.tenantId,
      updatedAt: new Date().toISOString(),
    };
    this.workspaceSettings.set(caller.tenantId, updated);
    return updated;
  }

  public async listOperatorNotifications(
    caller: V1CallerContext,
  ): Promise<V1NotificationRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.notifications.values())
      .filter((n) => n.tenantId === caller.tenantId && n.recipientScope === 'operator')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async markOperatorNotificationRead(
    caller: V1CallerContext,
    notificationId: string,
  ): Promise<V1NotificationRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const nowIso = new Date().toISOString();
    if (notificationId === 'all') {
      let lastUpdated: V1NotificationRecord | null = null;
      for (const [id, n] of this.notifications.entries()) {
        if (n.tenantId === caller.tenantId && n.recipientScope === 'operator') {
          const updated: V1NotificationRecord = { ...n, isRead: true, readAt: nowIso };
          this.notifications.set(id, updated);
          lastUpdated = updated;
        }
      }
      if (lastUpdated) return lastUpdated;
      return {
        id: 'notif-all',
        tenantId: caller.tenantId,
        recipientScope: 'operator',
        recipientAppUserId: null,
        recipientCustomerId: null,
        category: 'system',
        severity: 'info',
        title: 'همه اعلان‌ها خوانده شدند',
        body: '',
        referenceType: null,
        referenceId: null,
        isRead: true,
        readAt: nowIso,
        createdAt: nowIso,
      };
    }
    const existing = this.notifications.get(notificationId);
    if (
      !existing ||
      existing.tenantId !== caller.tenantId ||
      existing.recipientScope !== 'operator'
    ) {
      throw new V1AuthError(404, 'NOTIFICATION_NOT_FOUND', 'اعلان مورد نظر یافت نشد.');
    }
    const updated: V1NotificationRecord = {
      ...existing,
      isRead: true,
      readAt: nowIso,
    };
    this.notifications.set(notificationId, updated);
    return updated;
  }

  public async getProductHealthReadinessMatrix(
    caller: V1CallerContext,
  ): Promise<V1ProductHealthReadinessMatrix> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const publishedDocs = Array.from(this.documents.values()).filter(
      (d) =>
        d.tenantId === caller.tenantId &&
        d.status === 'published' &&
        d.approvalState === 'published',
    );
    const totalChunksCount = Array.from(this.chunks.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    ).length;
    const widgetInstallation = this.widgetInstallations.get(caller.tenantId) ?? null;
    const totalConversationsCount = Array.from(this.conversations.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    ).length;
    const totalTicketsCount = Array.from(this.tickets.values()).filter(
      (t) => t.tenantId === caller.tenantId,
    ).length;

    return buildProductHealthReadinessMatrix({
      tenantId: caller.tenantId,
      runtimeMode: 'sandbox_memory',
      env: process.env as ServerEnvironmentMap,
      publishedDocs,
      totalChunksCount,
      widgetInstallation,
      totalConversationsCount,
      totalTicketsCount,
    });
  }

  // --------------------------------------------------------------------------
  // Customer Portal (Application B) Operations in Sandbox Memory
  // --------------------------------------------------------------------------

  private buildPortalSystemCaller(
    tenantId: string,
    customerName: string,
    email?: string,
  ): V1CallerContext {
    return {
      tenantId,
      appUserId: 'customer-portal-gateway',
      firebaseUid: 'portal-gateway',
      email: email ?? null,
      displayName: customerName,
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: true,
    };
  }

  public async createCustomerClaimInvitation(
    caller: V1CallerContext,
    input: {
      readonly customerId: string;
      readonly invitedEmail?: string;
      readonly expiresInHours?: number;
    },
  ): Promise<{
    readonly invitation: V1CustomerClaimInvitationRecord;
    readonly rawClaimToken: string;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const customer = this.customers.get((input.customerId ?? '').trim());
    if (!customer || customer.tenantId !== caller.tenantId) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر در این مستأجر یافت نشد.');
    }

    const rawClaimToken = `claim_${randomBytes(18).toString('hex')}`;
    const tokenHash = computeSha256Hex(rawClaimToken);
    const nowIso = new Date().toISOString();
    const hours = Math.max(1, Math.min(168, input.expiresInHours ?? 48));
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();

    const invitation: V1CustomerClaimInvitationRecord = {
      id: `clm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: caller.tenantId,
      customerId: customer.id,
      claimTokenHash: tokenHash,
      invitedEmail: input.invitedEmail?.trim().toLowerCase() || customer.email || null,
      status: 'pending',
      expiresAt,
      redeemedByFirebaseUid: null,
      redeemedAt: null,
      createdAt: nowIso,
    };

    this.customerClaimInvitations.set(tokenHash, invitation);
    return { invitation, rawClaimToken };
  }

  private isCustomerAlreadyClaimedByAnotherUid(
    tenantId: string,
    customerId: string,
    candidateFirebaseUid: string,
  ): boolean {
    const seedAliasGroup = new Set(['portal-customer-arasb-101', 'portal-acc-arasb-101']);
    for (const acc of this.portalAccounts.values()) {
      if (acc.tenantId !== tenantId || acc.customerId !== customerId) continue;
      if (acc.firebaseUid === candidateFirebaseUid) continue;
      if (
        seedAliasGroup.has(acc.firebaseUid) &&
        seedAliasGroup.has(candidateFirebaseUid)
      ) {
        continue;
      }
      return true;
    }
    return false;
  }

  public async associateOrGetCustomerPortalOverview(input: {
    readonly tenantId: string;
    readonly firebaseUid: string;
    readonly customerId?: string;
    readonly trustedTestCustomerId?: string;
    readonly emailVerified?: boolean;
    readonly claimToken?: string;
    readonly firebaseIdToken?: string;
    readonly email?: string;
    readonly phone?: string;
    readonly fullName?: string;
    readonly companyName?: string;
    readonly city?: string;
  }): Promise<V1CustomerPortalOverviewDto> {
    const tenantId = (input.tenantId ?? '').trim() || DEFAULT_SANDBOX_TENANT_ID;
    const firebaseUid = (input.firebaseUid ?? '').trim();
    if (!firebaseUid) {
      throw new V1AuthError(401, 'PORTAL_UNAUTHENTICATED', 'شناسه کاربری مشتری معتبر نیست.');
    }
    if (input.emailVerified !== true) {
      throw new V1AuthError(
        403,
        'EMAIL_VERIFICATION_REQUIRED',
        'برای ثبت‌نام، ورود به پرتال و اتصال امن به پرونده فروش، ابتدا ایمیل خود را در Firebase تأیید کنید.',
      );
    }
    this.ensureTenantSeeded(tenantId);

    const accountKey = `${tenantId}:${firebaseUid}`;
    let account = this.portalAccounts.get(accountKey);

    if (account) {
      const rawClaimToken = (input.claimToken ?? '').trim();
      if (rawClaimToken) {
        const tokenHash = computeSha256Hex(rawClaimToken);
        const invitation = this.customerClaimInvitations.get(tokenHash);
        if (
          !invitation ||
          invitation.tenantId !== tenantId ||
          invitation.status !== 'pending' ||
          new Date(invitation.expiresAt).getTime() <= Date.now()
        ) {
          throw new V1AuthError(
            403,
            'INVALID_CUSTOMER_CLAIM_TOKEN',
            'کد اتصال پرونده نامعتبر، منقضی یا قبلاً استفاده شده است.',
          );
        }
        if (
          invitation.invitedEmail &&
          invitation.invitedEmail.toLowerCase() !== (input.email ?? '').trim().toLowerCase()
        ) {
          throw new V1AuthError(
            403,
            'CLAIM_TOKEN_EMAIL_MISMATCH',
            'ایمیل حساب شما با ایمیل ثبت‌شده در دعوت‌نامه پرونده مطابقت ندارد.',
          );
        }
        if (invitation.customerId !== account.customerId) {
          throw new V1AuthError(
            409,
            'CUSTOMER_PORTAL_ACCOUNT_ALREADY_LINKED',
            'این حساب پرتال قبلاً به یک پرونده CRM متصل شده است. برای جلوگیری از جداشدن مکالمات و سوابق قبلی، کد جدید نمی‌تواند پرونده متصل را خودکار جابه‌جا کند؛ مدیر سازمان باید اتصال یا ادغام سوابق را بررسی کند. کد دعوت مصرف نشده است.',
          );
        }
        this.customerClaimInvitations.set(tokenHash, {
          ...invitation,
          status: 'redeemed',
          redeemedByFirebaseUid: firebaseUid,
          redeemedAt: new Date().toISOString(),
        });
      }
      const seenIso = new Date().toISOString();
      account = {
        ...account,
        emailVerified: input.emailVerified !== undefined ? Boolean(input.emailVerified) : account.emailVerified,
        lastLoginAt: seenIso,
        lastSeenAt: seenIso,
        updatedAt: seenIso,
      };
      this.portalAccounts.set(accountKey, account);
    }

    if (!account) {
      const cleanEmail = (input.email ?? '').trim().toLowerCase();
      const cleanPhone = (input.phone ?? '').trim();
      const rawClaimToken = (input.claimToken ?? '').trim();
      const trustedTestCustId = (input.trustedTestCustomerId ?? '').trim();

      let matchedCustomer: V1CustomerRecord | undefined;

      // Path 1: Verified single-use CRM claim token
      if (rawClaimToken) {
        const tokenHash = computeSha256Hex(rawClaimToken);
        const invitation = this.customerClaimInvitations.get(tokenHash);
        if (
          !invitation ||
          invitation.tenantId !== tenantId ||
          invitation.status !== 'pending' ||
          new Date(invitation.expiresAt).getTime() <= Date.now()
        ) {
          throw new V1AuthError(
            403,
            'INVALID_CUSTOMER_CLAIM_TOKEN',
            'کد دعوت اختصاصی پرونده مشتری نامعتبر، منقضی یا قبلاً استفاده شده است.',
          );
        }
        if (
          invitation.invitedEmail &&
          cleanEmail &&
          invitation.invitedEmail.toLowerCase() !== cleanEmail
        ) {
          throw new V1AuthError(
            403,
            'CLAIM_TOKEN_EMAIL_MISMATCH',
            'ایمیل حساب شما با ایمیل ثبت‌شده در دعوت‌نامه پرونده مطابقت ندارد.',
          );
        }
        if (this.isCustomerAlreadyClaimedByAnotherUid(tenantId, invitation.customerId, firebaseUid)) {
          throw new V1AuthError(
            403,
            'CUSTOMER_OWNERSHIP_VIOLATION',
            'این پرونده مشتری قبلاً به حساب کاربری دیگری متصل شده است.',
          );
        }
        const targetCust = this.customers.get(invitation.customerId);
        if (!targetCust || targetCust.tenantId !== tenantId) {
          throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'پرونده مشتری هدف یافت نشد.');
        }
        matchedCustomer = targetCust;
        this.customerClaimInvitations.set(tokenHash, {
          ...invitation,
          status: 'redeemed',
          redeemedByFirebaseUid: firebaseUid,
          redeemedAt: new Date().toISOString(),
        });
      }
      // Path 2: Server-verified test token customer binding (sandbox automated tests only)
      else if (trustedTestCustId) {
        const targetCust = this.customers.get(trustedTestCustId);
        if (targetCust && targetCust.tenantId === tenantId) {
          if (this.isCustomerAlreadyClaimedByAnotherUid(tenantId, targetCust.id, firebaseUid)) {
            throw new V1AuthError(
              403,
              'CUSTOMER_OWNERSHIP_VIOLATION',
              'پرونده مشتری مورد نظر متعلق به حساب کاربری دیگری است.',
            );
          }
          matchedCustomer = targetCust;
        }
      }
      // Path 3: Self-registration requires explicit tenant-level customerPortalRegistrationEnabled === true.
      // NEVER auto-merge or hijack an existing CRM profile by email, phone, name, company, or customerId!
      else {
        const tenantSettings = this.workspaceSettings.get(tenantId);
        if (!tenantSettings?.customerPortalRegistrationEnabled) {
          throw new V1AuthError(
            403,
            'CUSTOMER_SELF_REGISTRATION_DISABLED',
            'ثبت‌نام آزاد مشتریان در این شرکت غیرفعال است. برای اتصال به پرونده خود به کد دعوت اختصاصی (Claim Token) از طرف شرکت نیاز دارید.',
          );
        }
      }

      // Path 4: Self-registration — create a brand-new isolated CRM customer row
      if (!matchedCustomer || matchedCustomer.tenantId !== tenantId) {
        const sysCaller = this.buildPortalSystemCaller(
          tenantId,
          input.fullName?.trim() || 'مشتری درگاه آنلاین',
          cleanEmail,
        );
        matchedCustomer = await this.createCustomer(sysCaller, {
          fullName: input.fullName?.trim() || 'مشتری درگاه آنلاین',
          companyName: input.companyName?.trim() || '',
          phone: cleanPhone || '',
          email: cleanEmail || `${firebaseUid}@portal.radmux.ir`,
          city: input.city?.trim() || '',
          segment: 'owner_operator',
          leadStage: 'new_lead',
          interestedProduct: 'استعلام از درگاه مشتری',
          tags: ['درگاه مشتری'],
        });
      }

      const nowIso = new Date().toISOString();
      account = {
        id: `cpa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        tenantId,
        customerId: matchedCustomer.id,
        appUserId: null,
        firebaseUid,
        email: cleanEmail || matchedCustomer.email,
        phone: cleanPhone || matchedCustomer.phone,
        fullName: input.fullName?.trim() || matchedCustomer.fullName,
        companyName: input.companyName?.trim() || matchedCustomer.companyName,
        status: 'active',
        locale: 'fa-IR',
        preferredLanguage: 'fa-IR',
        timezone: 'Asia/Tehran',
        notificationPreferences: {
          emailReplies: true,
          inAppReplies: true,
          ticketStatusUpdates: true,
          emailAlerts: true,
          smsAlerts: true,
          inAppAlerts: true,
        },
        consentPreferences: {
          aiConversationStorage: false,
          voiceTranscriptStorage: false,
          marketingFollowup: false,
        },
        recordingConsent: false,
        privacyConsent: false,
        emailVerified: Boolean(input.emailVerified),
        consentVersion: 'v1.0',
        consentUpdatedAt: null,
        consentRevokedAt: null,
        consentSource: 'portal_registration',
        deletionRequestedAt: null,
        lastSeenAt: nowIso,
        lastLoginAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.portalAccounts.set(accountKey, account);
    }

    if (account.status === 'suspended') {
      throw new V1AuthError(
        403,
        'CUSTOMER_PORTAL_SUSPENDED',
        'حساب کاربری شما در درگاه مشتریان به حالت تعلیق درآمده است.',
      );
    }

    const customer = this.customers.get(account.customerId);
    if (!customer || customer.tenantId !== tenantId) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'پرونده مشتری مرتبط یافت نشد.');
    }

    const ws = this.workspaceSettings.get(tenantId)!;
    const myConvs = Array.from(this.conversations.values())
      .filter((c) => c.tenantId === tenantId && c.customerId === customer.id)
      .map((c) => sanitizeConversationForCustomerPortal(c))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
    const myTickets = Array.from(this.tickets.values())
      .filter((t) => t.tenantId === tenantId && t.customerId === customer.id)
      .map((t) => sanitizeTicketForCustomerPortal(t))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const myNotifs = Array.from(this.notifications.values())
      .filter(
        (n) =>
          n.tenantId === tenantId &&
          n.recipientScope === 'customer' &&
          n.recipientCustomerId === customer.id,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const myVoices = Array.from(this.voiceSessions.values()).filter(
      (v) =>
        v.tenantId === tenantId &&
        v.customerId === customer.id &&
        (!v.portalAccountId || v.portalAccountId === account.id),
    );

    const openConversationsCount = myConvs.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed',
    ).length;
    const openTicketsCount = myTickets.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;
    const resolvedTicketsCount = myTickets.filter(
      (t) => t.status === 'resolved' || t.status === 'closed',
    ).length;
    const unreadNotificationsCount = myNotifs.filter((n) => !n.isRead).length;

    return {
      account,
      customer,
      tenantDisplayNameFa: ws.displayNameFa,
      supportPhone: ws.supportPhone,
      supportEmail: ws.supportEmail,
      workingHoursFa: ws.workingHoursFa,
      tenantBranding: {
        tenantId: ws.tenantId,
        tenantSlug: ws.tenantSlug,
        displayNameFa: ws.displayNameFa,
        supportPhone: ws.supportPhone,
        supportEmail: ws.supportEmail,
        workingHoursFa: ws.workingHoursFa,
      },
      stats: {
        activeConversationsCount: openConversationsCount,
        openConversationsCount,
        totalConversationsCount: myConvs.length,
        openTicketsCount,
        resolvedTicketsCount,
        totalTicketsCount: myTickets.length,
        unreadNotificationsCount,
        voiceSessionsCount: myVoices.length,
      },
      recentConversations: myConvs.slice(0, 5),
      recentTickets: myTickets.slice(0, 5),
      unreadNotifications: myNotifs.filter((n) => !n.isRead).slice(0, 5),
    };
  }

  public async updateCustomerPortalProfile(
    portalCaller: V1CustomerPortalCallerContext,
    patch: Parameters<V1DomainRepository['updateCustomerPortalProfile']>[1],
  ): Promise<V1CustomerPortalOverviewDto> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const accountKey = `${portalCaller.tenantId}:${portalCaller.firebaseUid}`;
    const account = this.portalAccounts.get(accountKey);
    if (!account || account.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به پروفایل مشتری دیگر مجاز نیست.',
      );
    }

    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );
    await this.updateCustomer(sysCaller, portalCaller.customerId, {
      fullName: patch.fullName,
      companyName: patch.companyName,
      phone: patch.phone,
      email: patch.email,
      city: patch.city,
      interestedProduct: patch.interestedProduct,
    });

    const nowIso = new Date().toISOString();
    const nextRecordingConsent =
      patch.recordingConsent !== undefined ? patch.recordingConsent : account.recordingConsent;
    const nextPrivacyConsent =
      patch.privacyConsent !== undefined ? patch.privacyConsent : account.privacyConsent;
    const nextConsentPrefs = patch.consentPreferences
      ? { ...account.consentPreferences, ...patch.consentPreferences }
      : account.consentPreferences;
    const consentChanged =
      patch.recordingConsent !== undefined ||
      patch.privacyConsent !== undefined ||
      patch.consentPreferences !== undefined;
    const consentRevoked =
      (patch.recordingConsent === false || patch.privacyConsent === false) &&
      (!nextRecordingConsent || !nextPrivacyConsent);

    const updatedAccount: V1CustomerPortalAccountRecord = {
      ...account,
      fullName: patch.fullName?.trim() || account.fullName,
      companyName:
        patch.companyName !== undefined ? patch.companyName.trim() : account.companyName,
      email: patch.email?.trim() || account.email,
      phone: patch.phone?.trim() || account.phone,
      locale: patch.locale ?? account.locale,
      timezone: patch.timezone ?? account.timezone,
      recordingConsent: nextRecordingConsent,
      privacyConsent: nextPrivacyConsent,
      consentVersion: consentChanged ? 'v1.1' : (account.consentVersion ?? 'v1.0'),
      consentUpdatedAt: consentChanged ? nowIso : (account.consentUpdatedAt ?? null),
      consentRevokedAt: consentRevoked ? nowIso : (account.consentRevokedAt ?? null),
      consentSource: consentChanged ? 'customer_portal_ui' : (account.consentSource ?? null),
      notificationPreferences: patch.notificationPreferences
        ? { ...account.notificationPreferences, ...patch.notificationPreferences }
        : account.notificationPreferences,
      consentPreferences: nextConsentPrefs,
      status: patch.requestAccountDeletion ? 'deletion_requested' : account.status,
      deletionRequestedAt: patch.requestAccountDeletion ? nowIso : account.deletionRequestedAt,
      updatedAt: nowIso,
    };
    this.portalAccounts.set(accountKey, updatedAccount);

    if (patch.requestAccountDeletion) {
      await this.requestCustomerPortalDeletion(portalCaller, 'درخواست حذف حساب از پروفایل مشتری');
    }

    return this.associateOrGetCustomerPortalOverview({
      tenantId: portalCaller.tenantId,
      firebaseUid: portalCaller.firebaseUid,
      customerId: portalCaller.customerId,
      emailVerified: portalCaller.emailVerified,
    });
  }

  public async listCustomerPortalConversations(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1ConversationRecord[]> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    return Array.from(this.conversations.values())
      .filter(
        (c) =>
          c.tenantId === portalCaller.tenantId && c.customerId === portalCaller.customerId,
      )
      .map((c) => sanitizeConversationForCustomerPortal(c))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  public async createCustomerPortalConversation(
    portalCaller: V1CustomerPortalCallerContext,
    input: {
      readonly subject: string;
      readonly initialMessage: string;
      readonly priority?: V1Priority;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const customer = this.customers.get(portalCaller.customerId);
    if (!customer || customer.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'پرونده مشتری یافت نشد.');
    }

    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      customer.fullName,
      customer.email,
    );
    const res = await this.createConversation(sysCaller, {
      customerId: customer.id,
      customerName: customer.fullName,
      customerCompany: customer.companyName,
      customerPhone: customer.phone,
      subject: input.subject,
      channel: 'customer_portal',
      priority: input.priority ?? 'medium',
      initialMessage: input.initialMessage,
      autoAiReply: true,
    });

    return {
      conversation: sanitizeConversationForCustomerPortal(res.conversation),
      aiTurn: res.aiTurn,
    };
  }

  public async appendCustomerPortalMessage(
    portalCaller: V1CustomerPortalCallerContext,
    conversationId: string,
    input: {
      readonly body: string;
      readonly requestHumanHandoff?: boolean;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const conv = this.conversations.get(conversationId);
    if (!conv) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    if (conv.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به گفتگوی مستأجر دیگر مجاز نیست.',
      );
    }
    if (conv.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به گفتگوی مشتری دیگر مجاز نیست (نقض ایزولاسیون مالکیت مشتری).',
      );
    }

    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );

    const bodyText = input.requestHumanHandoff
      ? `${(input.body ?? '').trim() || 'درخواست ارتباط مستقیم با کارشناس انسانی'}`
      : (input.body ?? '').trim();

    const res = await this.appendConversationMessage(sysCaller, conversationId, {
      senderType: 'customer',
      senderName: portalCaller.fullName,
      body: bodyText,
      triggerAiReply: !input.requestHumanHandoff,
    });

    if (input.requestHumanHandoff) {
      const escalated = await this.updateConversationStatus(sysCaller, conversationId, {
        status: 'handoff_pending',
        assignedAgentName: 'صف ارجاع به کارشناس انسانی',
        handoffReason: 'درخواست مستقیم مشتری در درگاه مشتریان',
      });
      await this.createTicket(sysCaller, {
        title: `درخواست کارشناس از درگاه مشتری: ${conv.subject.slice(0, 60)}`,
        description: bodyText,
        category: 'general_inquiry',
        priority: 'high',
        customerId: portalCaller.customerId,
        customerName: portalCaller.fullName,
        linkedConversationId: conversationId,
      });
      this.pushNotificationInternal({
        tenantId: portalCaller.tenantId,
        recipientScope: 'operator',
        recipientAppUserId: null,
        recipientCustomerId: portalCaller.customerId,
        category: 'handoff',
        severity: 'urgent',
        title: `درخواست اپراتور انسانی توسط ${portalCaller.fullName}`,
        body: bodyText.slice(0, 140),
        referenceType: 'conversation',
        referenceId: conversationId,
      });
      return {
        conversation: sanitizeConversationForCustomerPortal(escalated),
        addedMessage: res.addedMessage,
      };
    }

    return {
      conversation: sanitizeConversationForCustomerPortal(res.conversation),
      addedMessage: res.addedMessage,
      aiTurn: res.aiTurn,
    };
  }

  public async updateCustomerPortalConversationStatus(
    portalCaller: V1CustomerPortalCallerContext,
    conversationId: string,
    patch: {
      readonly status?: 'open' | 'resolved' | 'handoff_pending';
      readonly action?: 'request_human_handoff' | 'mark_resolved';
      readonly reason?: string;
    },
  ): Promise<V1ConversationRecord> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const conv = this.conversations.get(conversationId);
    if (!conv) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    if (conv.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به گفتگوی مستأجر دیگر مجاز نیست.',
      );
    }
    if (conv.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به گفتگوی مشتری دیگر مجاز نیست.',
      );
    }
    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );
    const nextStatus: V1ConversationStatus =
      patch.action === 'request_human_handoff'
        ? 'handoff_pending'
        : patch.action === 'mark_resolved'
          ? 'resolved'
          : (patch.status ?? 'resolved');
    const updated = await this.updateConversationStatus(sysCaller, conversationId, {
      status: nextStatus,
      handoffReason:
        nextStatus === 'handoff_pending'
          ? patch.reason?.trim() || 'درخواست مستقیم مشتری در درگاه مشتریان'
          : undefined,
    });
    return sanitizeConversationForCustomerPortal(updated);
  }

  public async listCustomerPortalTickets(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1TicketRecord[]> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    return Array.from(this.tickets.values())
      .filter(
        (t) =>
          t.tenantId === portalCaller.tenantId && t.customerId === portalCaller.customerId,
      )
      .map((t) => sanitizeTicketForCustomerPortal(t))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async createCustomerPortalTicket(
    portalCaller: V1CustomerPortalCallerContext,
    input: {
      readonly title: string;
      readonly description: string;
      readonly category?: V1TicketCategory;
      readonly priority?: V1Priority;
      readonly linkedConversationId?: string | null;
    },
  ): Promise<V1TicketRecord> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    if (input.linkedConversationId) {
      const linked = this.conversations.get(input.linkedConversationId);
      if (
        !linked ||
        linked.tenantId !== portalCaller.tenantId ||
        linked.customerId !== portalCaller.customerId
      ) {
        throw new V1AuthError(
          403,
          'CUSTOMER_OWNERSHIP_VIOLATION',
          'گفتگوی مرتبط متعلق به این مشتری نیست.',
        );
      }
    }

    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );
    const ticket = await this.createTicket(sysCaller, {
      title: input.title,
      description: input.description,
      category: input.category ?? 'general_inquiry',
      priority: input.priority ?? 'medium',
      customerId: portalCaller.customerId,
      customerName: portalCaller.fullName,
      linkedConversationId: input.linkedConversationId ?? null,
    });

    this.pushNotificationInternal({
      tenantId: portalCaller.tenantId,
      recipientScope: 'operator',
      recipientAppUserId: null,
      recipientCustomerId: portalCaller.customerId,
      category: 'ticket_update',
      severity: 'info',
      title: `تیکت جدید از درگاه مشتری (${ticket.ticketCode})`,
      body: `${portalCaller.fullName}: ${ticket.title}`,
      referenceType: 'ticket',
      referenceId: ticket.id,
    });

    return sanitizeTicketForCustomerPortal(ticket);
  }

  public async replyCustomerPortalTicket(
    portalCaller: V1CustomerPortalCallerContext,
    ticketId: string,
    input: {
      readonly commentBody?: string;
      readonly body?: string;
      readonly status?: V1TicketStatus;
      readonly reopenIfResolved?: boolean;
    },
  ): Promise<V1TicketRecord> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const existing = this.tickets.get(ticketId);
    if (!existing) {
      throw new V1AuthError(404, 'TICKET_NOT_FOUND', 'تیکت مورد نظر یافت نشد.');
    }
    if (existing.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به تیکت مستأجر دیگر مجاز نیست.',
      );
    }
    if (existing.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به تیکت مشتری دیگر مجاز نیست (نقض ایزولاسیون مالکیت مشتری).',
      );
    }

    const commentText = (input.commentBody ?? input.body ?? '').trim();
    const nowIso = new Date().toISOString();
    const newEvents: V1TicketEventRecord[] = [...existing.events];
    if (commentText) {
      newEvents.push({
        id: `tevt-${Date.now().toString(36)}-cr`,
        tenantId: portalCaller.tenantId,
        ticketId,
        actorName: portalCaller.fullName,
        eventType: 'customer_reply',
        commentBody: commentText,
        createdAt: nowIso,
      });
    }

    const nextStatus: V1TicketStatus =
      input.status ??
      ((existing.status === 'resolved' ||
        existing.status === 'closed' ||
        existing.status === 'waiting_on_customer' ||
        (existing.status as string) === 'waiting_customer') &&
      input.reopenIfResolved !== false
        ? 'in_progress'
        : existing.status);

    if (nextStatus !== existing.status) {
      newEvents.push({
        id: `tevt-${Date.now().toString(36)}-cs`,
        tenantId: portalCaller.tenantId,
        ticketId,
        actorName: portalCaller.fullName,
        eventType: nextStatus === 'resolved' ? 'resolved' : 'status_changed',
        fromStatus: existing.status,
        toStatus: nextStatus,
        commentBody: `تغییر وضعیت توسط مشتری به ${nextStatus}`,
        createdAt: nowIso,
      });
    }

    const updated: V1TicketRecord = {
      ...existing,
      status: nextStatus,
      updatedAt: nowIso,
      events: newEvents,
    };
    this.tickets.set(ticketId, updated);

    this.pushNotificationInternal({
      tenantId: portalCaller.tenantId,
      recipientScope: 'operator',
      recipientAppUserId: null,
      recipientCustomerId: portalCaller.customerId,
      category: 'ticket_update',
      severity: 'info',
      title: `پاسخ جدید مشتری روی تیکت ${existing.ticketCode}`,
      body: commentText || `وضعیت به ${updated.status} تغییر یافت.`,
      referenceType: 'ticket',
      referenceId: ticketId,
    });

    return sanitizeTicketForCustomerPortal(updated);
  }

  public async searchCustomerPortalVoiceKnowledge(
    portalCaller: V1CustomerPortalCallerContext,
    sessionId: string,
    query: string,
    topK = 5,
  ): Promise<readonly { readonly citation: V1CitationItem; readonly content: string; readonly ownerAuthorizedDatedCommercialEvidence: boolean }[]> {
    const cleanQuery = query.trim().slice(0, 500);
    if (!cleanQuery) {
      throw new V1AuthError(400, 'VOICE_KNOWLEDGE_QUERY_REQUIRED', 'عبارت جست‌وجوی پایگاه دانش خالی است.');
    }
    const session = this.voiceSessions.get(sessionId);
    if (!session || session.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی یافت نشد.');
    }
    if (
      session.customerId !== portalCaller.customerId ||
      (session.portalAccountId && session.portalAccountId !== portalCaller.portalAccountId)
    ) {
      throw new V1AuthError(403, 'CUSTOMER_OWNERSHIP_VIOLATION', 'دسترسی به نشست صوتی مشتری دیگر مجاز نیست.');
    }
    if (session.status !== 'active' || session.connectionMode !== 'live_webrtc') {
      throw new V1AuthError(409, 'VOICE_SESSION_NOT_LIVE', 'جست‌وجوی دانش فقط برای نشست زنده و فعال مجاز است.');
    }

    const gatewayCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );
    const matches = await this.retrieveKnowledgeForTenant(
      gatewayCaller,
      cleanQuery,
      Math.max(1, Math.min(5, Math.floor(topK))),
    );
    return matches.map((match) => ({
      citation: match.citation,
      content: match.chunk.content.slice(0, 1800),
      ownerAuthorizedDatedCommercialEvidence: isOwnerAuthorizedDatedCommercialEvidenceMatch(cleanQuery, match),
    }));
  }

  public async listCustomerPortalVoiceSessions(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1VoiceSessionRecord[]> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    return Array.from(this.voiceSessions.values())
      .filter(
        (v) =>
          v.tenantId === portalCaller.tenantId &&
          v.customerId === portalCaller.customerId &&
          (!v.portalAccountId || v.portalAccountId === portalCaller.portalAccountId),
      )
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async startCustomerPortalVoiceSession(
    portalCaller: V1CustomerPortalCallerContext,
    options?: {
      readonly conversationId?: string | null;
      readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
      readonly idempotencyKey?: string;
    },
  ): Promise<V1VoiceSessionRecord> {
    this.ensureTenantSeeded(portalCaller.tenantId);

    // Fail-closed billing governance BEFORE idempotency replay or conversation creation.
    this.assertInMemoryVoiceSubscriptionActive(portalCaller.tenantId);

    const validatedKey = normalizeIdempotencyKeyStrict(
      options?.idempotencyKey,
      'portal-voice-start',
    );
    const normalizedConnectionMode: 'live_webrtc' | 'partial_text_relay' =
      options?.connectionMode === 'partial_text_relay' ? 'partial_text_relay' : 'live_webrtc';
    const portalConsent = this.portalAccounts.get(`${portalCaller.tenantId}:${portalCaller.firebaseUid}`);
    if (
      !portalCaller.isSandboxMode &&
      normalizedConnectionMode === 'live_webrtc' &&
      portalConsent?.recordingConsent !== true
    ) {
      throw new V1AuthError(
        403,
        'VOICE_RECORDING_CONSENT_REQUIRED',
        'برای شروع تماس صوتی زنده، ابتدا اجازه ضبط و پردازش جریان صوتی را در تنظیمات حریم خصوصی فعال کنید.',
      );
    }
    const explicitConversationId = options?.conversationId?.trim() || null;

    if (explicitConversationId) {
      const existingConv = this.conversations.get(explicitConversationId);
      if (
        !existingConv ||
        existingConv.tenantId !== portalCaller.tenantId ||
        existingConv.customerId !== portalCaller.customerId
      ) {
        throw new V1AuthError(
          403,
          'CUSTOMER_OWNERSHIP_VIOLATION',
          'گفتگوی انتخاب‌شده متعلق به این مشتری نیست.',
        );
      }
    }

    const requestHash = computePortalVoiceSessionStartRequestHash({
      tenantId: portalCaller.tenantId,
      customerId: portalCaller.customerId,
      portalAccountId: portalCaller.portalAccountId,
      conversationId: explicitConversationId,
      customerName: portalCaller.fullName,
      customerPhone: portalCaller.phone,
      firebaseUid: portalCaller.firebaseUid,
      connectionMode: normalizedConnectionMode,
    });
    const bindingKey = `${portalCaller.tenantId}:voice_minutes:${validatedKey}`;

    const existingBinding = this.voiceIdempotencyBindings.get(bindingKey);
    if (existingBinding) {
      if (existingBinding.status === 'reserved' && existingBinding.expiresAtMs <= Date.now()) {
        existingBinding.status = 'expired';
      }
      if (existingBinding.requestHash !== requestHash) {
        throw new V1AuthError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'کلید یکتایی (Idempotency-Key) قبلاً با مقدار یا محتوای متفاوتی ثبت شده است.',
        );
      }
      if (existingBinding.status === 'expired') {
        throw new V1AuthError(
          409,
          'RESERVATION_EXPIRED',
          'رزرو سهمیه مرتبط با این کلید یکتایی منقضی شده است و قابل استفاده مجدد نیست.',
        );
      }
      if (existingBinding.status === 'released') {
        throw new V1AuthError(
          409,
          'RESERVATION_INACTIVE',
          'رزرو سهمیه مرتبط با این کلید یکتایی آزاد یا غیرفعال شده است.',
        );
      }
      const existingSession = this.voiceSessions.get(existingBinding.sessionId);
      if (!existingSession || existingSession.tenantId !== portalCaller.tenantId) {
        throw new V1AuthError(
          409,
          'RESERVATION_INACTIVE',
          'نشست صوتی مرتبط با این کلید یکتایی یافت نشد.',
        );
      }
      if (
        existingSession.customerId !== portalCaller.customerId ||
        (existingSession.portalAccountId &&
          existingSession.portalAccountId !== portalCaller.portalAccountId)
      ) {
        throw new V1AuthError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'کلید یکتایی (Idempotency-Key) متعلق به مشتری دیگری است.',
        );
      }
      return existingSession;
    }

    const inFlight = this.voiceStartInFlight.get(bindingKey);
    if (inFlight) {
      if (inFlight.requestHash !== requestHash) {
        throw new V1AuthError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'کلید یکتایی (Idempotency-Key) قبلاً با مقدار یا محتوای متفاوتی در حال پردازش است.',
        );
      }
      return inFlight.promise;
    }

    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );

    const createPromise = (async (): Promise<V1VoiceSessionRecord> => {
      let linkedConversationId = explicitConversationId;
      if (!linkedConversationId) {
        const createdConv = await this.createConversation(sysCaller, {
          customerId: portalCaller.customerId,
          customerName: portalCaller.fullName,
          customerCompany: portalCaller.companyName,
          customerPhone: portalCaller.phone,
          subject: 'مکالمه صوتی با دستیار هوشمند',
          channel: 'voice_live',
          priority: 'medium',
          initialMessage: 'شروع مکالمه صوتی زنده با دستیار هوشمند',
          autoAiReply: false,
        });
        linkedConversationId = createdConv.conversation.id;
      }

      const id = `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const nowIso = new Date().toISOString();
      const isLiveModeRequested = normalizedConnectionMode === 'live_webrtc';
      const welcomeText = isLiveModeRequested
        ? 'سلام، به بخش مکالمه زنده صوتی خوش آمدید. در خدمت شما هستم؛ بفرمایید.'
        : 'نشست ثبت نوبت صوتی (حالت PARTIAL Text-Relay) آماده است. اتصال جریان صوتی دوطرفه میکروفون هنوز فعال نشده است.';
      const welcomeSpeech = isLiveModeRequested
        ? await synthesizePersianSpeechWavBase64(welcomeText)
        : null;

      const record: V1VoiceSessionRecord = {
        id,
        tenantId: portalCaller.tenantId,
        conversationId: linkedConversationId,
        customerId: portalCaller.customerId,
        portalAccountId: portalCaller.portalAccountId,
        firebaseUid: portalCaller.firebaseUid,
        customerName: (portalCaller.fullName ?? '').trim() || 'مشتری تماس صوتی',
        customerPhone: (portalCaller.phone ?? '').trim(),
        direction: 'web_rtc',
        status: 'active',
        modelUsed: 'gemini-3.8-live',
        connectionMode: normalizedConnectionMode,
        implementationStatus: 'PARTIAL',
        ephemeralTokenSupported: false,
        diagnosticReasonFa: isLiveModeRequested
          ? 'ضبط میکروفون مرورگر و رله نوبتی RAG فعال است؛ استریم دوطرفه WebSocket Gemini Live نیازمند سرور رله پایدار خارجی است.'
          : 'ارتباط صوتی دوطرفه بلادرنگ (PCM/WebSocket Gemini Live) در این نسخه فعال نیست؛ تنها حالت ثبت رونوشت متنی (Text-Relay) و ارکستراسیون RAG در دسترس است.',
        turnCount: 0,
        durationSeconds: 0,
        transcript: [
          {
            id: 'vt-init',
            speaker: 'ai_voice',
            speakerLabel: isLiveModeRequested
              ? 'دستیار صوتی رادموکس'
              : 'دستیار صوتی رادموکس (حالت متنی آزمایشی)',
            text: welcomeText,
            timestamp: new Date().toLocaleTimeString('fa-IR', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            audioBase64Wav: welcomeSpeech?.audioBase64Wav ?? null,
          },
        ],
        detectedEntities: [],
        groundedCitations: [],
        audioOutputBase64Wav: welcomeSpeech?.audioBase64Wav ?? null,
        audioMimeType: welcomeSpeech?.audioMimeType ?? null,
        startedAt: nowIso,
        endedAt: null,
      };

      this.voiceSessions.set(id, record);
      this.voiceIdempotencyBindings.set(bindingKey, {
        tenantId: portalCaller.tenantId,
        idempotencyKey: validatedKey,
        requestHash,
        sessionId: id,
        status: 'reserved',
        reservedAmount: 1,
        settledAmount: null,
        expiresAtMs: Date.now() + 180_000,
      });
      return record;
    })();

    this.voiceStartInFlight.set(bindingKey, { requestHash, promise: createPromise });
    try {
      return await createPromise;
    } finally {
      this.voiceStartInFlight.delete(bindingKey);
    }
  }

  public async processCustomerPortalVoiceTurn(
    portalCaller: V1CustomerPortalCallerContext,
    sessionId: string,
    input: {
      readonly spokenText?: string;
      readonly audioBase64?: string;
      readonly audioMimeType?: string;
      readonly interrupted?: boolean;
      readonly endSession?: boolean;
      readonly idempotencyKey?: string;
      readonly liveResponseText?: string;
      readonly liveKnowledgeQuery?: string;
      readonly redactTranscriptByConsent?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const existing = this.voiceSessions.get(sessionId);
    if (!existing) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی یافت نشد.');
    }
    if (existing.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به نشست صوتی مستأجر دیگر مجاز نیست.',
      );
    }
    if (
      existing.customerId !== portalCaller.customerId ||
      (existing.portalAccountId && existing.portalAccountId !== portalCaller.portalAccountId)
    ) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به نشست صوتی مشتری دیگر مجاز نیست (نقض ایزولاسیون مالکیت صوتی مشتری).',
      );
    }
    const sysCaller = this.buildPortalSystemCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
    );
    const account = this.portalAccounts.get(`${portalCaller.tenantId}:${portalCaller.firebaseUid}`);
    const requiresRecordingConsent =
      !input.endSession &&
      (existing.connectionMode === 'live_webrtc' || Boolean(input.audioBase64?.trim()));
    if (
      !portalCaller.isSandboxMode &&
      requiresRecordingConsent &&
      account?.recordingConsent !== true
    ) {
      throw new V1AuthError(
        403,
        'VOICE_RECORDING_CONSENT_REQUIRED',
        'برای پردازش صدای این نشست، اجازه ضبط و پردازش جریان صوتی فعال نیست.',
      );
    }
    const explicitTranscriptConsent = account?.consentPreferences?.voiceTranscriptStorage;
    const hasTranscriptConsent =
      typeof explicitTranscriptConsent === 'boolean'
        ? explicitTranscriptConsent
        : account?.recordingConsent === true;
    const shouldRedactByConsent =
      input.redactTranscriptByConsent === true ||
      (!portalCaller.isSandboxMode && (!account || !hasTranscriptConsent));
    return this.processVoiceTurn(sysCaller, sessionId, {
      ...input,
      redactTranscriptByConsent: shouldRedactByConsent,
    });
  }

  public async listCustomerPortalNotifications(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1NotificationRecord[]> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    return Array.from(this.notifications.values())
      .filter(
        (n) =>
          n.tenantId === portalCaller.tenantId &&
          n.recipientScope === 'customer' &&
          n.recipientCustomerId === portalCaller.customerId,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async markCustomerPortalNotificationRead(
    portalCaller: V1CustomerPortalCallerContext,
    notificationId: string,
  ): Promise<V1NotificationRecord> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const nowIso = new Date().toISOString();
    if (notificationId === 'all') {
      let lastUpdated: V1NotificationRecord | null = null;
      for (const [id, n] of this.notifications.entries()) {
        if (
          n.tenantId === portalCaller.tenantId &&
          n.recipientScope === 'customer' &&
          n.recipientCustomerId === portalCaller.customerId
        ) {
          const updated: V1NotificationRecord = { ...n, isRead: true, readAt: nowIso };
          this.notifications.set(id, updated);
          lastUpdated = updated;
        }
      }
      if (lastUpdated) return lastUpdated;
      return {
        id: 'notif-portal-all',
        tenantId: portalCaller.tenantId,
        recipientScope: 'customer',
        recipientAppUserId: null,
        recipientCustomerId: portalCaller.customerId,
        category: 'system',
        severity: 'info',
        title: 'همه اعلان‌ها خوانده شدند',
        body: '',
        referenceType: null,
        referenceId: null,
        isRead: true,
        readAt: nowIso,
        createdAt: nowIso,
      };
    }
    const existing = this.notifications.get(notificationId);
    if (!existing) {
      throw new V1AuthError(404, 'NOTIFICATION_NOT_FOUND', 'اعلان مورد نظر یافت نشد.');
    }
    if (existing.tenantId !== portalCaller.tenantId) {
      throw new V1AuthError(
        403,
        'CROSS_TENANT_ACCESS_DENIED',
        'دسترسی به اعلان مستأجر دیگر مجاز نیست.',
      );
    }
    if (
      existing.recipientScope !== 'customer' ||
      existing.recipientCustomerId !== portalCaller.customerId
    ) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به اعلان مشتری دیگر مجاز نیست.',
      );
    }
    const updated: V1NotificationRecord = {
      ...existing,
      isRead: true,
      readAt: nowIso,
    };
    this.notifications.set(notificationId, updated);
    return updated;
  }

  public getStoredWidgetSessionForTest(sessionId: string): V1WidgetSessionRecord | undefined {
    const found = this.widgetSessionsById.get(sessionId);
    return found ? { ...found } : undefined;
  }

  public forceExpireWidgetSessionForTest(sessionId: string): void {
    const found = this.widgetSessionsById.get(sessionId);
    if (!found) return;
    const expired: V1WidgetSessionRecord = {
      ...found,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      status: 'expired',
    };
    this.widgetSessionsById.set(sessionId, expired);
    this.widgetSessionsByHash.set(found.sessionTokenHash, expired);
  }

  public setTenantSubscriptionForTest(
    tenantId: string,
    patch: Partial<V1TenantSubscriptionRecord>,
  ): void {
    this.ensureTenantSeeded(tenantId);
    const cur = this.tenantSubscriptions.get(tenantId)!;
    this.tenantSubscriptions.set(tenantId, { ...cur, ...patch });
  }

  // --------------------------------------------------------------------------
  // New SaaS Capabilities (InMemory Adapter)
  // --------------------------------------------------------------------------

  public async resolvePublicTenantBranding(input: {
    readonly tenantId?: string;
    readonly slug?: string;
    readonly domain?: string;
  }): Promise<V1PublicTenantBrandingDto> {
    this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);
    const targetId = input.tenantId?.trim();
    const targetSlug = input.slug?.trim().toLowerCase();
    const targetDomain = input.domain?.trim().toLowerCase();

    const identifierCount = [targetId, targetSlug, targetDomain].filter(Boolean).length;
    const candidates = Array.from(this.tenantsById.values());
    const found = identifierCount === 0
      ? this.tenantsById.get(DEFAULT_SANDBOX_TENANT_ID)
      : candidates.find((tenant) =>
          (!targetId || tenant.id === targetId) &&
          (!targetSlug || tenant.slug.toLowerCase() === targetSlug) &&
          (!targetDomain ||
            (tenant.primaryDomain.toLowerCase() === targetDomain &&
              tenant.domainVerifiedAt !== null)),
        );
    if (!found && identifierCount > 1) {
      throw new V1AuthError(
        403,
        'TENANT_CONTEXT_MISMATCH',
        'شناسه، شناسه متنی یا دامنه ارسالی به یک فضای کاری واحد اشاره نمی‌کنند.',
      );
    }
    if (!found) {
      throw new V1AuthError(404, 'TENANT_NOT_FOUND', 'مستأجر مورد نظر یافت نشد یا دامنه آن تأیید نشده است.');
    }

    const ws = this.workspaceSettings.get(found.id);
    return {
      tenantId: found.id,
      tenantSlug: found.slug,
      displayNameFa: ws?.displayNameFa ?? found.displayNameFa,
      legalNameFa: ws?.legalNameFa ?? '',
      primaryDomain: ws?.primaryDomain ?? found.primaryDomain,
      domainVerifiedAt: found.domainVerifiedAt,
      supportPhone: ws?.supportPhone ?? found.supportPhone,
      supportEmail: ws?.supportEmail ?? found.supportEmail,
      workingHoursFa: ws?.workingHoursFa ?? found.workingHoursFa,
      customerPortalRegistrationEnabled: Boolean(ws?.customerPortalRegistrationEnabled),
      isDefaultDemo: found.id === DEFAULT_SANDBOX_TENANT_ID,
    };
  }

  public async listTenantsForCaller(caller: V1CallerContext): Promise<V1TenantSummaryDto[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.tenantsById.values()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
  }

  public async createTenantProvisioning(
    caller: V1CallerContext,
    input: {
      readonly name: string;
      readonly slug: string;
      readonly primaryDomain?: string;
      readonly supportPhone?: string;
      readonly supportEmail?: string;
      readonly workingHoursFa?: string;
      readonly planCode?: 'starter' | 'growth' | 'enterprise';
      readonly customerPortalRegistrationEnabled?: boolean;
    },
  ): Promise<V1TenantSummaryDto> {
    assertTenantOwner(caller);
    const cleanName = (input.name ?? '').trim();
    const cleanSlug = (input.slug ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (!cleanName || cleanSlug.length < 3) {
      throw new V1AuthError(
        400,
        'INVALID_TENANT_INPUT',
        'نام مستأجر و شناسه یکتا (حداقل ۳ کاراکتر لاتین) الزامی است.',
      );
    }
    const duplicate = Array.from(this.tenantsById.values()).find(
      (t) => t.slug.toLowerCase() === cleanSlug,
    );
    if (duplicate) {
      throw new V1AuthError(409, 'TENANT_SLUG_CONFLICT', 'این شناسه مستأجر قبلاً ثبت شده است.');
    }

    const newTenantId = `tenant-${cleanSlug}-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const planCode = input.planCode ?? 'growth';
    const summary: V1TenantSummaryDto = {
      id: newTenantId,
      name: cleanName,
      slug: cleanSlug,
      status: 'active',
      planId: planCode,
      primaryDomain: input.primaryDomain?.trim().toLowerCase() || `${cleanSlug}.radmux.ir`,
      domainVerifiedAt: null,
      displayNameFa: cleanName,
      supportPhone: input.supportPhone?.trim() || '021-41482000',
      supportEmail: input.supportEmail?.trim() || `support@${cleanSlug}.ir`,
      workingHoursFa: input.workingHoursFa?.trim() || 'شنبه تا چهارشنبه ۰۹:۰۰ تا ۱۷:۰۰',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.ensureTenantSeeded(newTenantId);
    this.tenantsById.set(newTenantId, summary);
    this.workspaceSettings.set(newTenantId, {
      tenantId: newTenantId,
      tenantSlug: cleanSlug,
      displayNameFa: cleanName,
      legalNameFa: '',
      supportPhone: summary.supportPhone,
      supportEmail: summary.supportEmail,
      workingHoursFa: summary.workingHoursFa,
      primaryDomain: summary.primaryDomain,
      customerPortalRegistrationEnabled: Boolean(input.customerPortalRegistrationEnabled),
      updatedAt: nowIso,
    });
    const curConfig = this.assistantConfigs.get(newTenantId)!;
    this.assistantConfigs.set(newTenantId, {
      ...curConfig,
      assistantName: `دستیار هوشمند ${cleanName}`,
      updatedAt: nowIso,
    });
    return summary;
  }

  public async registerBusinessTenant(input: {
    readonly verifiedFirebaseUid: string;
    readonly verifiedEmail: string;
    readonly appUserId: string;
    readonly ownerFullName?: string;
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
  }): Promise<V1BusinessRegistrationResult> {
    const validated = validateBusinessRegistrationPayload({
      companyName: input.companyName,
      tenantSlug: input.tenantSlug,
      ownerFullName: input.ownerFullName,
      primaryDomain: input.primaryDomain,
      supportPhone: input.supportPhone,
      supportEmail: input.supportEmail,
      workingHoursFa: input.workingHoursFa,
      planCode: input.planCode,
      termsAccepted: input.termsAccepted,
      customerPortalRegistrationEnabled: input.customerPortalRegistrationEnabled,
      verifiedEmail: input.verifiedEmail,
    });
    if (!validated.ok) {
      throw new V1AuthError(400, validated.error.code, validated.error.message);
    }
    const clean = validated.value;
    const rawIdemKey = (input.idempotencyKey ?? '').trim();
    const idemBindingKey = rawIdemKey
      ? `${input.verifiedFirebaseUid}:${rawIdemKey}`
      : null;
    const requestHash = computeSha256Hex(
      JSON.stringify({
        uid: input.verifiedFirebaseUid,
        slug: clean.tenantSlug,
        companyName: clean.companyName,
        primaryDomain: clean.primaryDomain,
      }),
    );

    if (idemBindingKey) {
      const existingIdem = this.businessRegistrationIdempotency.get(idemBindingKey);
      if (existingIdem) {
        if (existingIdem.requestHash !== requestHash) {
          throw new V1AuthError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'کلید Idempotency-Key قبلاً با اطلاعات کسب‌وکار متفاوتی استفاده شده است.',
          );
        }
        return { ...existingIdem.result, idempotentReplay: true };
      }
    }

    const duplicate = Array.from(this.tenantsById.values()).find(
      (t) => t.slug.toLowerCase() === clean.tenantSlug,
    );
    if (duplicate) {
      throw new V1AuthError(
        409,
        'TENANT_SLUG_CONFLICT',
        'این شناسه یکتای شرکت قبلاً ثبت شده است. لطفاً شناسه دیگری انتخاب کنید.',
      );
    }

    const newTenantId = `tenant-${clean.tenantSlug}-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const summary: V1TenantSummaryDto = {
      id: newTenantId,
      name: clean.companyName,
      slug: clean.tenantSlug,
      status: 'active',
      planId: clean.planCode,
      primaryDomain: clean.primaryDomain,
      domainVerifiedAt: null,
      displayNameFa: clean.companyName,
      supportPhone: clean.supportPhone,
      supportEmail: clean.supportEmail,
      workingHoursFa: clean.workingHoursFa,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.ensureTenantSeeded(newTenantId);
    this.tenantsById.set(newTenantId, summary);
    this.workspaceSettings.set(newTenantId, {
      tenantId: newTenantId,
      tenantSlug: clean.tenantSlug,
      displayNameFa: clean.companyName,
      legalNameFa: '',
      supportPhone: clean.supportPhone,
      supportEmail: clean.supportEmail,
      workingHoursFa: clean.workingHoursFa,
      primaryDomain: clean.primaryDomain,
      customerPortalRegistrationEnabled: clean.customerPortalRegistrationEnabled,
      updatedAt: nowIso,
    });
    const curConfig = this.assistantConfigs.get(newTenantId)!;
    this.assistantConfigs.set(newTenantId, {
      ...curConfig,
      assistantName: `دستیار هوشمند ${clean.companyName}`,
      updatedAt: nowIso,
    });
    const ownerMemberId = `mem-owner-${newTenantId}`;
    this.teamMembers.set(ownerMemberId, {
      id: ownerMemberId,
      tenantId: newTenantId,
      fullName: clean.ownerDisplayName,
      email: input.verifiedEmail.trim().toLowerCase(),
      roleName: 'tenant_owner',
      roleTitleFa: 'مالک و مدیر ارشد کسب‌وکار',
      departmentFa: 'مدیریت اجرایی',
      status: 'active',
      permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
      activeConversations: 0,
      lastActiveAt: nowIso,
    });

    const result: V1BusinessRegistrationResult = {
      tenant: summary,
      ownerMembership: {
        appUserId: input.appUserId,
        email: input.verifiedEmail.trim().toLowerCase(),
        displayName: clean.ownerDisplayName,
        roleSlug: 'tenant_owner',
        status: 'active',
      },
      customerPortalRegistrationEnabled: clean.customerPortalRegistrationEnabled,
      idempotentReplay: false,
    };
    if (idemBindingKey) {
      this.businessRegistrationIdempotency.set(idemBindingKey, {
        requestHash,
        result,
      });
    }
    return result;
  }

  public async bulkUpdateConversations(
    caller: V1CallerContext,
    input: {
      readonly conversationIds: readonly string[];
      readonly status?: V1ConversationStatus;
      readonly assignedAgentName?: string;
      readonly priority?: V1Priority;
    },
  ): Promise<{ readonly updatedCount: number; readonly conversations: V1ConversationRecord[] }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const updated: V1ConversationRecord[] = [];
    for (const id of input.conversationIds) {
      const existing = this.conversations.get(id);
      if (!existing) continue;
      assertTenantBoundary(caller, existing.tenantId);
      const next = await this.updateConversationStatus(caller, id, {
        status: input.status,
        assignedAgentName: input.assignedAgentName,
        priority: input.priority,
      });
      updated.push(next);
    }
    return { updatedCount: updated.length, conversations: updated };
  }

  public async bulkUpdateTickets(
    caller: V1CallerContext,
    input: {
      readonly ticketIds: readonly string[];
      readonly status?: V1TicketStatus;
      readonly priority?: V1Priority;
      readonly assigneeName?: string;
    },
  ): Promise<{ readonly updatedCount: number; readonly tickets: V1TicketRecord[] }> {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    const updated: V1TicketRecord[] = [];
    for (const id of input.ticketIds) {
      const existing = this.tickets.get(id);
      if (!existing) continue;
      assertTenantBoundary(caller, existing.tenantId);
      const next = await this.updateTicket(caller, id, {
        status: input.status,
        priority: input.priority,
        assigneeName: input.assigneeName,
      });
      updated.push(next);
    }
    return { updatedCount: updated.length, tickets: updated };
  }

  public async scanCrmDuplicates(caller: V1CallerContext): Promise<{
    readonly duplicateGroups: readonly {
      readonly matchKey: string;
      readonly matchReason: 'phone' | 'email';
      readonly customers: readonly V1CustomerRecord[];
    }[];
  }> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const customers = await this.listCustomers(caller);
    const byPhone = new Map<string, V1CustomerRecord[]>();
    const byEmail = new Map<string, V1CustomerRecord[]>();

    for (const c of customers) {
      const normPhone = c.phone.replace(/\D/g, '');
      if (normPhone.length >= 8 && normPhone !== '09120000000') {
        const list = byPhone.get(normPhone) ?? [];
        list.push(c);
        byPhone.set(normPhone, list);
      }
      const normEmail = c.email.trim().toLowerCase();
      if (normEmail && !normEmail.endsWith('@portal.radmux.ir')) {
        const list = byEmail.get(normEmail) ?? [];
        list.push(c);
        byEmail.set(normEmail, list);
      }
    }

    const groups: {
      matchKey: string;
      matchReason: 'phone' | 'email';
      customers: V1CustomerRecord[];
    }[] = [];
    for (const [k, list] of byPhone.entries()) {
      if (list.length > 1) groups.push({ matchKey: k, matchReason: 'phone', customers: list });
    }
    for (const [k, list] of byEmail.entries()) {
      if (list.length > 1) groups.push({ matchKey: k, matchReason: 'email', customers: list });
    }
    return { duplicateGroups: groups };
  }

  public async archiveOrDeleteKnowledgeDocument(
    caller: V1CallerContext,
    documentId: string,
    mode: 'archive' | 'soft_delete' = 'archive',
  ): Promise<{ readonly id: string; readonly mode: 'archive' | 'soft_delete'; readonly status: string }> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const existing = this.documents.get(documentId);
    if (!existing) {
      throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    if (mode === 'soft_delete') {
      this.documents.delete(documentId);
      for (const [chunkId, ch] of this.chunks.entries()) {
        if (ch.documentId === documentId) {
          this.chunks.delete(chunkId);
        }
      }
      publishTenantRealtimeEvent({
        type: 'knowledge.updated',
        tenantId: caller.tenantId,
        resourceId: documentId,
        summaryFa: `حذف سند ${existing.code}`,
      });
      return { id: documentId, mode: 'soft_delete', status: 'deleted' };
    }

    await this.updateKnowledgeDocumentState(caller, documentId, {
      status: 'archived',
      approvalState: 'archived',
    });
    publishTenantRealtimeEvent({
      type: 'knowledge.updated',
      tenantId: caller.tenantId,
      resourceId: documentId,
      summaryFa: `بایگانی سند ${existing.code}`,
    });
    return { id: documentId, mode: 'archive', status: 'archived' };
  }

  public async listTeamInvitations(caller: V1CallerContext): Promise<V1TeamInvitationRecord[]> {
    assertCallerPermission(caller, 'memberships.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.teamInvitations.values())
      .map((item) => item.record)
      .filter((inv) => inv.tenantId === caller.tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async createTeamInvitation(
    caller: V1CallerContext,
    input: {
      readonly email: string;
      readonly fullName: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
      readonly expiresInHours?: number;
    },
  ): Promise<{
    readonly invitation: V1TeamInvitationRecord;
    readonly rawInviteToken: string;
  }> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    assertCanInviteRole(caller, input.roleName);
    this.ensureTenantSeeded(caller.tenantId);
    const cleanEmail = (input.email ?? '').trim().toLowerCase();
    const cleanName = (input.fullName ?? '').trim();
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanName) {
      throw new V1AuthError(400, 'INVALID_INVITE_INPUT', 'نام کامل و ایمیل معتبر برای دعوت همکار الزامی است.');
    }

    const rawInviteToken = `tinv_${randomBytes(18).toString('hex')}`;
    const tokenHash = computeSha256Hex(rawInviteToken);
    const nowIso = new Date().toISOString();
    const hours = Math.max(1, Math.min(336, input.expiresInHours ?? 72));
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();

    const record: V1TeamInvitationRecord = {
      id: `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: caller.tenantId,
      email: cleanEmail,
      fullName: cleanName,
      roleName: input.roleName,
      departmentFa: (input.departmentFa ?? '').trim() || 'پشتیبانی و فروش',
      status: 'pending',
      invitedByName: caller.displayName,
      acceptedByUserId: null,
      acceptedAt: null,
      expiresAt,
      createdAt: nowIso,
    };

    this.teamInvitations.set(record.id, { record, tokenHash });
    return { invitation: record, rawInviteToken };
  }

  public async revokeTeamInvitation(
    caller: V1CallerContext,
    invitationId: string,
  ): Promise<V1TeamInvitationRecord> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    const found = this.teamInvitations.get(invitationId);
    if (!found) {
      throw new V1AuthError(404, 'INVITATION_NOT_FOUND', 'دعوت‌نامه مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, found.record.tenantId);
    const updated: V1TeamInvitationRecord = { ...found.record, status: 'revoked' };
    this.teamInvitations.set(invitationId, { ...found, record: updated });
    return updated;
  }

  public async acceptTeamInvitation(input: {
    readonly token: string;
    readonly firebaseUid: string;
    readonly email: string;
    readonly fullName?: string;
  }): Promise<{
    readonly invitation: V1TeamInvitationRecord;
    readonly member: V1TeamMemberRecord;
    readonly tenantSlug: string;
  }> {
    const cleanToken = (input.token ?? '').trim();
    if (!cleanToken) {
      throw new V1AuthError(400, 'INVALID_TEAM_INVITE_TOKEN', 'کد دعوت همکار ارسال نشده است.');
    }
    const tokenHash = computeSha256Hex(cleanToken);
    const entry = Array.from(this.teamInvitations.values()).find((x) => x.tokenHash === tokenHash);
    if (!entry) {
      throw new V1AuthError(403, 'INVALID_TEAM_INVITE_TOKEN', 'کد دعوت همکار نامعتبر است.');
    }
    if (entry.record.status !== 'pending') {
      throw new V1AuthError(403, 'TEAM_INVITE_ALREADY_USED', 'این دعوت‌نامه قبلاً مصرف یا لغو شده است.');
    }
    if (new Date(entry.record.expiresAt).getTime() <= Date.now()) {
      const expired: V1TeamInvitationRecord = { ...entry.record, status: 'expired' };
      this.teamInvitations.set(entry.record.id, { ...entry, record: expired });
      throw new V1AuthError(403, 'TEAM_INVITE_EXPIRED', 'اعتبار زمانی این دعوت‌نامه به پایان رسیده است.');
    }

    const cleanEmail = (input.email ?? '').trim().toLowerCase();
    if (!cleanEmail || !entry.record.email || cleanEmail !== entry.record.email.toLowerCase()) {
      throw new V1AuthError(
        403,
        'INVITE_EMAIL_MISMATCH',
        'ایمیل حساب واردشده با ایمیل ثبت‌شده در دعوت‌نامه تطابق ندارد.',
      );
    }

    const nowIso = new Date().toISOString();
    const accepted: V1TeamInvitationRecord = {
      ...entry.record,
      status: 'accepted',
      acceptedByUserId: input.firebaseUid,
      acceptedAt: nowIso,
    };
    this.teamInvitations.set(accepted.id, { ...entry, record: accepted });

    const sysCaller: V1CallerContext = {
      tenantId: accepted.tenantId,
      appUserId: 'system-invite-acceptor',
      firebaseUid: input.firebaseUid,
      email: accepted.email,
      displayName: input.fullName?.trim() || accepted.fullName,
      roleName: 'tenant_owner',
      permissions: CANONICAL_PERMISSION_KEYS,
      isSandboxMode: true,
    };
    const member = await this.inviteTeamMember(sysCaller, {
      fullName: input.fullName?.trim() || accepted.fullName,
      email: accepted.email,
      roleName: accepted.roleName,
      departmentFa: accepted.departmentFa,
    });
    const activeMember = await this.updateTeamMember(sysCaller, member.id, { status: 'active' });
    const ws = this.workspaceSettings.get(accepted.tenantId);

    return {
      invitation: accepted,
      member: activeMember,
      tenantSlug: ws?.tenantSlug ?? accepted.tenantId,
    };
  }

  public async exportCustomerPortalData(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1CustomerDataExportDto> {
    const overview = await this.associateOrGetCustomerPortalOverview({
      tenantId: portalCaller.tenantId,
      firebaseUid: portalCaller.firebaseUid,
      customerId: portalCaller.customerId,
      emailVerified: portalCaller.emailVerified,
    });
    const [conversations, tickets, voiceSessions, notifications, tenant] = await Promise.all([
      this.listCustomerPortalConversations(portalCaller),
      this.listCustomerPortalTickets(portalCaller),
      this.listCustomerPortalVoiceSessions(portalCaller),
      this.listCustomerPortalNotifications(portalCaller),
      this.resolvePublicTenantBranding({ tenantId: portalCaller.tenantId }),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      tenant,
      account: overview.account,
      customer: overview.customer,
      conversations,
      tickets,
      voiceSessions,
      notifications,
    };
  }

  public async requestCustomerPortalDeletion(
    portalCaller: V1CustomerPortalCallerContext,
    reason?: string,
  ): Promise<V1DataPrivacyRequestRecord> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const nowIso = new Date().toISOString();
    const record: V1DataPrivacyRequestRecord = {
      id: `dpr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: portalCaller.tenantId,
      customerId: portalCaller.customerId,
      customerName: portalCaller.fullName,
      customerEmail: portalCaller.email,
      portalAccountId: portalCaller.portalAccountId,
      requestType: 'deletion',
      status: 'pending',
      reason: reason?.trim() || 'درخواست حذف حساب و داده‌های شخصی توسط مشتری',
      requestedAt: nowIso,
      reviewedAt: null,
      reviewedByName: null,
      notes: null,
    };
    this.dataPrivacyRequests.set(record.id, record);

    const accountKey = `${portalCaller.tenantId}:${portalCaller.firebaseUid}`;
    const existingAcc = this.portalAccounts.get(accountKey);
    if (existingAcc) {
      this.portalAccounts.set(accountKey, {
        ...existingAcc,
        status: 'deletion_requested',
        deletionRequestedAt: nowIso,
        updatedAt: nowIso,
      });
    }

    this.pushNotificationInternal({
      tenantId: portalCaller.tenantId,
      recipientScope: 'operator',
      recipientAppUserId: null,
      recipientCustomerId: portalCaller.customerId,
      category: 'security',
      severity: 'warning',
      title: `درخواست جدید حذف داده حریم خصوصی (${portalCaller.fullName})`,
      body: record.reason,
      referenceType: 'privacy_request',
      referenceId: record.id,
    });
    publishTenantRealtimeEvent({
      type: 'privacy.updated',
      tenantId: portalCaller.tenantId,
      customerId: portalCaller.customerId,
      resourceId: record.id,
      summaryFa: 'درخواست حذف حساب و داده‌های شخصی',
    });

    return record;
  }

  public async listDataPrivacyRequests(
    caller: V1CallerContext,
  ): Promise<V1DataPrivacyRequestRecord[]> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    return Array.from(this.dataPrivacyRequests.values())
      .filter((r) => r.tenantId === caller.tenantId)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  public async reviewDataPrivacyRequest(
    caller: V1CallerContext,
    requestId: string,
    decision: { readonly status: 'completed' | 'rejected'; readonly notes?: string },
  ): Promise<V1DataPrivacyRequestRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const existing = this.dataPrivacyRequests.get(requestId);
    if (!existing) {
      throw new V1AuthError(404, 'PRIVACY_REQUEST_NOT_FOUND', 'درخواست حریم خصوصی یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const nowIso = new Date().toISOString();
    // Sandbox cannot perform Firebase Auth deletion or Storage object removal.
    // Never claim a customer deletion is complete when those external systems
    // have not confirmed cleanup.
    const nextStatus =
      decision.status === 'completed' && existing.requestType === 'deletion'
        ? 'in_review'
        : decision.status;
    const updated: V1DataPrivacyRequestRecord = {
      ...existing,
      status: nextStatus,
      reviewedAt: nowIso,
      reviewedByName: caller.displayName,
      notes: decision.notes?.trim() || null,
    };
    this.dataPrivacyRequests.set(requestId, updated);

    if (nextStatus === 'in_review') {
      for (const [key, account] of this.portalAccounts.entries()) {
        if (account.tenantId === caller.tenantId && account.customerId === existing.customerId) {
          this.portalAccounts.set(key, {
            ...account,
            status: 'deletion_requested',
            deletionRequestedAt: account.deletionRequestedAt ?? nowIso,
            updatedAt: nowIso,
          });
        }
      }
    }
    return updated;
  }

  public async getAnalyticsOverview(
    caller: V1CallerContext,
    filters?: { readonly rangeDays?: number; readonly channel?: string },
  ): Promise<V1AnalyticsOverviewDto> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const rangeDays = Math.max(1, Math.min(90, Number(filters?.rangeDays ?? 14)));
    const channelFilter = (filters?.channel ?? 'all').trim() || 'all';
    const cutoffMs = Date.now() - rangeDays * 86400_000;

    const allConvs = Array.from(this.conversations.values()).filter(
      (c) =>
        c.tenantId === caller.tenantId &&
        (channelFilter === 'all' || c.channel === channelFilter),
    );
    const convsInRange = allConvs.filter(
      (c) => new Date(c.createdAt).getTime() >= cutoffMs || allConvs.length <= 10,
    );
    const tickets = Array.from(this.tickets.values()).filter((t) => t.tenantId === caller.tenantId);
    const runs = Array.from(this.aiRuns.values()).filter((r) => r.tenantId === caller.tenantId);
    const voices = Array.from(this.voiceSessions.values()).filter(
      (v) => v.tenantId === caller.tenantId,
    );

    const aiHandled = convsInRange.filter((c) => c.aiHandled).length;
    const handoffs = convsInRange.filter(
      (c) => c.status === 'handoff_pending' || Boolean(c.handoffReason),
    ).length;
    const resolvedConvs = convsInRange.filter(
      (c) => c.status === 'resolved' || c.status === 'closed',
    ).length;
    const openTickets = tickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length;
    const resolvedTickets = tickets.filter(
      (t) => t.status === 'resolved' || t.status === 'closed',
    ).length;
    const abstainedRuns = runs.filter((r) => r.abstained).length;
    const citedRuns = runs.filter((r) => r.citations.length > 0).length;
    const avgLatency =
      runs.length > 0
        ? Math.round(runs.reduce((s, r) => s + r.latencyMs, 0) / runs.length)
        : 0;

    const channelLabels: Record<string, string> = {
      web_chat: 'چت وب',
      customer_portal: 'پرتال مشتری',
      website_widget: 'ویجت وب‌سایت',
      voice_live: 'صوتی زنده',
      whatsapp: 'واتساپ',
      phone_inbound: 'تلفن ورودی',
    };
    const chMap = new Map<string, { count: number; aiResolvedCount: number }>();
    for (const c of allConvs) {
      const cur = chMap.get(c.channel) ?? { count: 0, aiResolvedCount: 0 };
      cur.count += 1;
      if (c.aiHandled && (c.status === 'resolved' || c.status === 'ai_handling')) {
        cur.aiResolvedCount += 1;
      }
      chMap.set(c.channel, cur);
    }

    const citationHits = new Map<string, { sourceTitle: string; hits: number }>();
    for (const r of runs) {
      for (const cit of r.citations) {
        const cur = citationHits.get(cit.sourceCode) ?? {
          sourceTitle: cit.sourceTitle,
          hits: 0,
        };
        cur.hits += 1;
        citationHits.set(cit.sourceCode, cur);
      }
    }

    const dayMap = new Map<
      string,
      { conversations: number; aiRuns: number; handoffs: number; tickets: number }
    >();
    const bumpDay = (iso: string, key: 'conversations' | 'aiRuns' | 'handoffs' | 'tickets') => {
      const day = (iso || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
      const cur = dayMap.get(day) ?? { conversations: 0, aiRuns: 0, handoffs: 0, tickets: 0 };
      cur[key] += 1;
      dayMap.set(day, cur);
    };
    for (const c of convsInRange) {
      bumpDay(c.createdAt, 'conversations');
      if (c.status === 'handoff_pending' || c.handoffReason) bumpDay(c.updatedAt, 'handoffs');
    }
    for (const r of runs) bumpDay(r.createdAt, 'aiRuns');
    for (const t of tickets) bumpDay(t.createdAt, 'tickets');

    return {
      tenantId: caller.tenantId,
      rangeDays,
      channelFilter,
      generatedAt: new Date().toISOString(),
      totals: {
        totalConversations: convsInRange.length,
        aiHandledConversations: aiHandled,
        humanHandoffConversations: handoffs,
        resolvedConversations: resolvedConvs,
        openTickets,
        resolvedTickets,
        totalAiRuns: runs.length,
        abstainedAiRuns: abstainedRuns,
        voiceSessionsCount: voices.length,
        averageAiLatencyMs: avgLatency,
        aiResolutionRatePercent:
          convsInRange.length > 0 ? Math.round((aiHandled / convsInRange.length) * 100) : 0,
        abstentionRatePercent:
          runs.length > 0 ? Math.round((abstainedRuns / runs.length) * 100) : 0,
        citationCoveragePercent:
          runs.length > 0 ? Math.round((citedRuns / runs.length) * 100) : 0,
      },
      dailySeries: Array.from(dayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, stats]) => ({ date, ...stats })),
      channelBreakdown: Array.from(chMap.entries()).map(([channel, stats]) => ({
        channel,
        labelFa: channelLabels[channel] ?? channel,
        ...stats,
      })),
      topCitations: Array.from(citationHits.entries())
        .sort(([, a], [, b]) => b.hits - a.hits)
        .slice(0, 8)
        .map(([sourceCode, info]) => ({ sourceCode, ...info })),
    };
  }

  public async listChannelIntegrations(
    caller: V1CallerContext,
  ): Promise<V1ChannelIntegrationRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.channelIntegrations.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );
  }

  public async upsertChannelIntegration(
    caller: V1CallerContext,
    input: {
      readonly channelType: V1ChannelIntegrationType;
      readonly displayNameFa?: string;
      readonly status?: V1ChannelIntegrationRecord['status'];
      readonly endpointUrl?: string;
      readonly configSummary?: string;
    },
  ): Promise<V1ChannelIntegrationRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const key = `${caller.tenantId}:${input.channelType}`;
    const existing = this.channelIntegrations.get(key);
    const nowIso = new Date().toISOString();
    const next: V1ChannelIntegrationRecord = {
      id: existing?.id ?? `chn-${caller.tenantId}-${input.channelType}`,
      tenantId: caller.tenantId,
      channelType: input.channelType,
      displayNameFa: input.displayNameFa?.trim() || existing?.displayNameFa || input.channelType,
      status: input.status ?? existing?.status ?? 'configured',
      endpointUrl:
        input.endpointUrl !== undefined ? input.endpointUrl.trim() : (existing?.endpointUrl ?? ''),
      configSummary:
        input.configSummary?.trim() || existing?.configSummary || 'پیکربندی کانال ثبت شد.',
      lastVerifiedAt: input.status === 'connected' ? nowIso : (existing?.lastVerifiedAt ?? null),
      updatedAt: nowIso,
    };
    this.channelIntegrations.set(key, next);
    return next;
  }

  public async listWebhookEndpoints(caller: V1CallerContext): Promise<V1WebhookEndpointRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    return Array.from(this.webhookEndpoints.values())
      .map((w) => w.record)
      .filter((w) => w.tenantId === caller.tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async createWebhookEndpoint(
    caller: V1CallerContext,
    input: {
      readonly name: string;
      readonly targetUrl: string;
      readonly subscribedEvents: readonly string[];
    },
  ): Promise<{ readonly endpoint: V1WebhookEndpointRecord; readonly signingSecret: string }> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const cleanName = (input.name ?? '').trim();
    const cleanUrl = (input.targetUrl ?? '').trim();
    if (!cleanName || !/^https?:\/\//i.test(cleanUrl)) {
      throw new V1AuthError(
        400,
        'INVALID_WEBHOOK_INPUT',
        'نام وب‌هوک و نشانی معتبر HTTP/HTTPS الزامی است.',
      );
    }
    const signingSecret = `whsec_${randomBytes(18).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const endpoint: V1WebhookEndpointRecord = {
      id: `whk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: caller.tenantId,
      name: cleanName,
      targetUrl: cleanUrl,
      subscribedEvents:
        input.subscribedEvents.length > 0
          ? input.subscribedEvents
          : ['conversation.handoff', 'ticket.created'],
      signingSecretPreview: `whsec_••••${signingSecret.slice(-4)}`,
      isActive: true,
      lastDeliveryAt: null,
      lastStatusCode: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.webhookEndpoints.set(endpoint.id, { record: endpoint, signingSecret });
    return { endpoint, signingSecret };
  }

  public async updateWebhookEndpoint(
    caller: V1CallerContext,
    endpointId: string,
    patch: {
      readonly name?: string;
      readonly targetUrl?: string;
      readonly subscribedEvents?: readonly string[];
      readonly isActive?: boolean;
    },
  ): Promise<V1WebhookEndpointRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const entry = this.webhookEndpoints.get(endpointId);
    if (!entry) {
      throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'نقطه پایانی وب‌هوک یافت نشد.');
    }
    assertTenantBoundary(caller, entry.record.tenantId);
    const updated: V1WebhookEndpointRecord = {
      ...entry.record,
      name: patch.name?.trim() || entry.record.name,
      targetUrl:
        patch.targetUrl && /^https?:\/\//i.test(patch.targetUrl.trim())
          ? patch.targetUrl.trim()
          : entry.record.targetUrl,
      subscribedEvents: patch.subscribedEvents ?? entry.record.subscribedEvents,
      isActive: patch.isActive !== undefined ? patch.isActive : entry.record.isActive,
      updatedAt: new Date().toISOString(),
    };
    this.webhookEndpoints.set(endpointId, { ...entry, record: updated });
    return updated;
  }

  public async deleteWebhookEndpoint(
    caller: V1CallerContext,
    endpointId: string,
  ): Promise<{ readonly deleted: boolean; readonly id: string }> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const entry = this.webhookEndpoints.get(endpointId);
    if (!entry) {
      throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'نقطه پایانی وب‌هوک یافت نشد.');
    }
    assertTenantBoundary(caller, entry.record.tenantId);
    this.webhookEndpoints.delete(endpointId);
    return { deleted: true, id: endpointId };
  }

  public async rotateWebhookEndpointSecret(
    caller: V1CallerContext,
    endpointId: string,
  ): Promise<{ readonly endpoint: V1WebhookEndpointRecord; readonly signingSecret: string }> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const entry = this.webhookEndpoints.get(endpointId);
    if (!entry) {
      throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'نقطه پایانی وب‌هوک یافت نشد.');
    }
    assertTenantBoundary(caller, entry.record.tenantId);
    const signingSecret = `whsec_${randomBytes(24).toString('hex')}`;
    const preview = `whsec_••••${signingSecret.slice(-4)}`;
    const updated: V1WebhookEndpointRecord = {
      ...entry.record,
      signingSecretPreview: preview,
      updatedAt: new Date().toISOString(),
    };
    this.webhookEndpoints.set(endpointId, { record: updated, signingSecret });
    return { endpoint: updated, signingSecret };
  }

  public async testDispatchWebhook(
    caller: V1CallerContext,
    endpointId: string,
    eventType = 'radmux.webhook.test',
  ): Promise<V1WebhookDeliveryLogRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const entry = this.webhookEndpoints.get(endpointId);
    if (!entry) {
      throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'نقطه پایانی وب‌هوک یافت نشد.');
    }
    assertTenantBoundary(caller, entry.record.tenantId);

    const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const deliveredAt = new Date().toISOString();
    const payload = JSON.stringify({
      id: requestId,
      eventType,
      tenantId: caller.tenantId,
      deliveredAt,
      sample: true,
    });
    const hmac = createHmac('sha256', entry.signingSecret).update(payload).digest('hex');
    const signatureHeader = `t=${Math.floor(Date.now() / 1000)},v1=${hmac}`;

    let statusCode = 200;
    let success = true;
    let responsePreview = 'SIGNED_DISPATCH_READY (sandbox test simulated local delivery)';
    const startedMs = Date.now();

    if (!caller.isSandboxMode && !entry.record.targetUrl.includes('example.invalid')) {
      try {
        const res = await globalThis.fetch(entry.record.targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Radmux-Event': eventType,
            'X-Radmux-Signature': signatureHeader,
            'X-Radmux-Delivery-Id': requestId,
          },
          body: payload,
        });
        statusCode = res.status;
        success = res.ok;
        responsePreview = (await res.text()).slice(0, 200) || `HTTP ${res.status}`;
      } catch (err) {
        statusCode = 502;
        success = false;
        responsePreview = err instanceof Error ? err.message : 'WEBHOOK_DELIVERY_FAILED';
      }
    }

    const log: V1WebhookDeliveryLogRecord = {
      id: `whlog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: caller.tenantId,
      endpointId: entry.record.id,
      endpointName: entry.record.name,
      eventType,
      requestId,
      statusCode,
      latencyMs: Math.max(1, Date.now() - startedMs),
      success,
      signatureHeader,
      responsePreview,
      deliveredAt,
    };
    this.webhookDeliveryLogs.set(log.id, log);
    this.webhookEndpoints.set(endpointId, {
      ...entry,
      record: {
        ...entry.record,
        lastDeliveryAt: deliveredAt,
        lastStatusCode: statusCode,
        updatedAt: deliveredAt,
      },
    });
    return log;
  }

  public async listWebhookDeliveryLogs(
    caller: V1CallerContext,
    endpointId?: string,
  ): Promise<V1WebhookDeliveryLogRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    return Array.from(this.webhookDeliveryLogs.values())
      .filter(
        (l) =>
          l.tenantId === caller.tenantId && (!endpointId || l.endpointId === endpointId),
      )
      .sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt));
  }

  public async getTenantSubscription(
    caller: V1CallerContext,
  ): Promise<V1TenantSubscriptionRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const sub = this.tenantSubscriptions.get(caller.tenantId)!;
    const docsCount = Array.from(this.documents.values()).filter(
      (d) => d.tenantId === caller.tenantId,
    ).length;
    const seatsCount = Array.from(this.teamMembers.values()).filter(
      (m) => m.tenantId === caller.tenantId,
    ).length;
    return {
      ...sub,
      knowledgeDocsUsed: docsCount,
      seatsUsed: seatsCount,
    };
  }

  public async updateTenantSubscription(
    caller: V1CallerContext,
    patch: {
      readonly planCode: 'starter' | 'growth' | 'enterprise';
      readonly status?: V1TenantSubscriptionRecord['status'];
    },
  ): Promise<V1TenantSubscriptionRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const cur = await this.getTenantSubscription(caller);
    const catalog = PLAN_CATALOG[patch.planCode] ?? PLAN_CATALOG.growth;
    const updated: V1TenantSubscriptionRecord = {
      ...cur,
      planCode: patch.planCode,
      planNameFa: catalog.planNameFa,
      status: patch.status ?? cur.status,
      monthlyMessagesQuota: catalog.monthlyMessagesQuota,
      voiceMinutesQuota: catalog.voiceMinutesQuota,
      knowledgeDocsQuota: catalog.knowledgeDocsQuota,
      seatsQuota: catalog.seatsQuota,
      updatedAt: new Date().toISOString(),
    };
    this.tenantSubscriptions.set(caller.tenantId, updated);
    return updated;
  }

  public async createCustomerPortalVoiceLiveToken(
    portalCaller: V1CustomerPortalCallerContext,
    options?: { readonly sessionId?: string | null },
  ): Promise<V1VoiceLiveTokenDto> {
    this.ensureTenantSeeded(portalCaller.tenantId);
    const portalConsent = this.portalAccounts.get(`${portalCaller.tenantId}:${portalCaller.firebaseUid}`);
    if (!portalCaller.isSandboxMode && portalConsent?.recordingConsent !== true) {
      throw new V1AuthError(
        403,
        'VOICE_RECORDING_CONSENT_REQUIRED',
        'برای برقراری تماس زنده، اجازه ضبط و پردازش جریان صوتی معتبر نیست.',
      );
    }
    const session = options?.sessionId
      ? this.voiceSessions.get(options.sessionId)
      : await this.startCustomerPortalVoiceSession(portalCaller, {
          connectionMode: 'live_webrtc',
        });
    if (!session || session.tenantId !== portalCaller.tenantId || session.customerId !== portalCaller.customerId) {
      throw new V1AuthError(403, 'CUSTOMER_OWNERSHIP_VIOLATION', 'نشست صوتی معتبر برای این مشتری یافت نشد.');
    }
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    return {
      mode: 'server_relay_webrtc',
      model: session.modelUsed || 'gemini-3.8-live',
      sessionId: session.id,
      wsEndpointHint: '/api/v1/portal/voice/turns',
      ephemeralToken: null,
      audioWorkletSampleRateHz: 16000,
      outputSampleRateHz: 24000,
      supportsBargeIn: true,
      diagnosticReasonFa:
        'کپچر AudioWorklet 16kHz و پردازش نوبتی RAG روی سرور فعال است؛ توکن Ephemeral زنده برای WebSocket دوطرفه Gemini Live در محیط Serverless بدون رله پایدار صادر نمی‌شود.',
      expiresAt,
    };
  }
}

// ============================================================================
// 2. Supabase Persistent PostgreSQL / PostgREST + Storage Repository
// ============================================================================

export interface SupabaseV1RepositoryOptions {
  readonly overrideEnv?: ServerEnvironmentMap;
  readonly fetchImpl?: typeof fetch;
  readonly embedAdapter?: EmbeddingProviderAdapter;
  readonly modelAdapter?: AiModelProviderAdapter;
  readonly ttsAdapter?: (
    text: string,
  ) => Promise<{
    readonly audioBase64Wav: string;
    readonly audioMimeType: 'audio/wav';
    readonly synthesizedBy: 'gemini_tts';
  } | null>;
  readonly transcribeAdapter?: (audioBase64: string, mimeType: string) => Promise<string | null>;
  readonly voiceAiOrchestrator?: (
    input: Parameters<typeof executeAiOrchestrationTurn>[0],
  ) => Promise<OrchestrateAiTurnOutput>;
  readonly voiceTurnLeaseSeconds?: number;
  readonly voiceTurnInProgressPollAttempts?: number;
  readonly voiceTurnInProgressPollDelayMs?: number;
}

function parsePgVectorString(raw: unknown): readonly number[] {
  if (Array.isArray(raw)) {
    return raw.map(Number).filter(Number.isFinite);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(/^\[|\]$/g, '');
    if (!trimmed) return [];
    return trimmed
      .split(',')
      .map((s) => Number(s.trim()))
      .filter(Number.isFinite);
  }
  return [];
}

function formatPgVector(vec: readonly number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : 0)).join(',')}]`;
}

export class SupabaseV1DomainRepository implements V1DomainRepository {
  private readonly adminConfig: { readonly supabaseUrl: string; readonly serviceRoleKey: string };
  private readonly env: ServerEnvironmentMap;
  private readonly fetchFn: typeof fetch;
  private readonly embedAdapter?: EmbeddingProviderAdapter;
  private readonly modelAdapter?: AiModelProviderAdapter;
  private readonly ttsAdapter?: SupabaseV1RepositoryOptions['ttsAdapter'];
  private readonly transcribeAdapter?: SupabaseV1RepositoryOptions['transcribeAdapter'];
  private readonly voiceAiOrchestrator?: SupabaseV1RepositoryOptions['voiceAiOrchestrator'];
  private readonly voiceTurnLeaseSeconds: number;
  private readonly voiceTurnInProgressPollAttempts: number;
  private readonly voiceTurnInProgressPollDelayMs: number;
  private readonly voiceTurnInFlight = new Map<
    string,
    {
      readonly requestHash: string;
      readonly promise: Promise<{
        readonly session: V1VoiceSessionRecord;
        readonly aiTurn?: OrchestrateAiTurnOutput;
      }>;
    }
  >();

  constructor(options: SupabaseV1RepositoryOptions = {}) {
    this.env = (options.overrideEnv ?? process.env) as ServerEnvironmentMap;
    this.adminConfig = resolveSupabaseAdminConfig(this.env);
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
    this.embedAdapter = options.embedAdapter;
    this.modelAdapter = options.modelAdapter;
    this.ttsAdapter = options.ttsAdapter;
    this.transcribeAdapter = options.transcribeAdapter;
    this.voiceAiOrchestrator = options.voiceAiOrchestrator;
    this.voiceTurnLeaseSeconds = options.voiceTurnLeaseSeconds ?? 120;
    this.voiceTurnInProgressPollAttempts = options.voiceTurnInProgressPollAttempts ?? 5;
    this.voiceTurnInProgressPollDelayMs = options.voiceTurnInProgressPollDelayMs ?? 60;
  }

  public async consumeBusinessRegistrationRateLimit(key: string): Promise<boolean> {
    const rateKey = key.trim();
    if (!rateKey) throw new V1AuthError(400, 'INVALID_RATE_LIMIT_KEY', 'کلید محدودیت درخواست معتبر نیست.');
    const rows = await this.restRequest<Array<{ allowed: boolean }>>(
      'rpc/radmux_consume_business_registration_rate_limit',
      {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_rate_limit_key_hash: computeSha256Hex(rateKey),
          p_window_seconds: 600,
          p_max_attempts: 8,
        }),
      },
    );
    return rows[0]?.allowed === true;
  }

  /**
   * Uses caller's Firebase ID Token + Supabase Publishable Key (RLS-enforced) whenever available;
   * NEVER silently falls back to service-role when a user-scoped caller token is provided.
   * Only uses server-only service-role when `preferServiceRole === true` (e.g. verified public
   * widget/portal gateways) or when `caller?.firebaseIdToken` is absent.
   */
  private getHeaders(
    caller?: V1CallerContext,
    preferServiceRole = false,
    extra?: Record<string, string>,
  ): { readonly supabaseUrl: string; readonly headers: Record<string, string> } {
    if (!preferServiceRole && caller?.firebaseIdToken) {
      try {
        const scoped = createUserScopedRestHeaders(caller.firebaseIdToken, this.env);
        return {
          supabaseUrl: scoped.supabaseUrl,
          headers: { ...scoped.headers, ...extra },
        };
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'USER_SCOPE_CONFIG_ERROR';
        throw new V1AuthError(
          503,
          'SUPABASE_USER_SCOPE_UNAVAILABLE',
          `امکان ایجاد نشست RLS کاربر وجود ندارد و بازگشت خاموش به service_role مجاز نیست (SUPABASE_USER_SCOPE_UNAVAILABLE: ${detail}).`,
        );
      }
    }

    return {
      supabaseUrl: this.adminConfig.supabaseUrl,
      headers: {
        apikey: this.adminConfig.serviceRoleKey,
        Authorization: `Bearer ${this.adminConfig.serviceRoleKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...extra,
      },
    };
  }

  private async restRequest<T>(
    pathAndQuery: string,
    init: RequestInit & { caller?: V1CallerContext; preferServiceRole?: boolean; extraHeaders?: Record<string, string> } = {},
  ): Promise<T> {
    const { supabaseUrl, headers } = this.getHeaders(
      init.caller,
      Boolean(init.preferServiceRole),
      init.extraHeaders,
    );
    const url = `${supabaseUrl}/rest/v1/${pathAndQuery.replace(/^\/+/, '')}`;
    const response = await this.fetchFn(url, {
      method: init.method ?? 'GET',
      headers,
      body: init.body,
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      if (response.status === 401 || response.status === 403) {
        if (response.status === 403 && errText.includes('VOICE_TURN_LEASE_LOST')) {
          throw new V1AuthError(
            409,
            'VOICE_TURN_LEASE_LOST',
            'مهلت یا مالکیت پردازش این نوبت صوتی منقضی شده یا به پردازشگر دیگری منتقل شده است.',
          );
        }
        if (
          response.status === 403 &&
          (errText.includes('CUSTOMER_OWNERSHIP_VIOLATION') ||
            errText.includes('CUSTOMER_PORTAL_IDENTITY_MISMATCH'))
        ) {
          throw new V1AuthError(
            403,
            'CUSTOMER_OWNERSHIP_VIOLATION',
            'هویت یا مالکیت حساب مشتری برای این عملیات معتبر نیست.',
          );
        }
        throw new V1AuthError(
          response.status,
          'SUPABASE_RLS_DENIED',
          'دسترسی به منبع درخواستی توسط سیاست‌های امنیتی پایگاه داده رد شد.',
        );
      }
      if ((response.status === 400 || response.status === 404 || response.status === 409) && errText) {
        try {
          const parsed = JSON.parse(errText) as { code?: string; message?: string };
          if (typeof parsed?.message === 'string') {
            if (parsed.message.includes('VOICE_TURN_LEASE_LOST')) {
              throw new V1AuthError(
                409,
                'VOICE_TURN_LEASE_LOST',
                'مهلت یا مالکیت پردازش این نوبت صوتی منقضی شده یا به پردازشگر دیگری منتقل شده است.',
              );
            }
            if (parsed.message.includes('VOICE_SESSION_NOT_FOUND')) {
              throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
            }
          }
          if (parsed?.code === 'P0001' && typeof parsed.message === 'string') {
            if (parsed.message.includes('QUOTA_EXCEEDED')) {
              throw new V1AuthError(402, 'QUOTA_EXCEEDED', 'سقف مصرف اشتراک در دوره صورتحساب جاری به پایان رسیده است.');
            }
            if (parsed.message.includes('SUBSCRIPTION_REQUIRED')) {
              throw new V1AuthError(402, 'SUBSCRIPTION_REQUIRED', 'برای مصرف قابلیت‌های عملیاتی، اشتراک معتبر برای این مستأجر لازم است.');
            }
            if (parsed.message.includes('SUBSCRIPTION_INACTIVE')) {
              throw new V1AuthError(402, 'SUBSCRIPTION_INACTIVE', 'وضعیت اشتراک این مستأجر اجازه مصرف سرویس را نمی‌دهد.');
            }
            if (parsed.message.includes('SUBSCRIPTION_PERIOD_EXPIRED')) {
              throw new V1AuthError(402, 'SUBSCRIPTION_PERIOD_EXPIRED', 'دوره اشتراک به پایان رسیده است و باید تمدید شود.');
            }
            if (parsed.message.includes('SUBSCRIPTION_PERIOD_INVALID')) {
              throw new V1AuthError(503, 'SUBSCRIPTION_PERIOD_INVALID', 'بازه صورتحساب مستأجر در پایگاه داده معتبر نیست.');
            }
            if (parsed.message.includes('CUSTOMER_DELETION_PENDING')) {
              throw new V1AuthError(409, 'CUSTOMER_DELETION_PENDING', 'برای این حساب درخواست حذف اطلاعات در جریان است و شروع تماس صوتی جدید مجاز نیست.');
            }
            if (parsed.message.includes('CUSTOMER_NOT_AVAILABLE_FOR_VOICE')) {
              throw new V1AuthError(404, 'CUSTOMER_NOT_AVAILABLE_FOR_VOICE', 'حساب مشتری برای شروع نشست صوتی در دسترس نیست.');
            }
            if (parsed.message.includes('EMAIL_VERIFICATION_REQUIRED')) {
              throw new V1AuthError(403, 'EMAIL_VERIFICATION_REQUIRED', 'ابتدا ایمیل حساب Firebase را تأیید کنید و سپس اتصال به پرونده مشتری را دوباره انجام دهید.');
            }
            if (parsed.message.includes('CUSTOMER_PORTAL_ACCOUNT_NOT_ACTIVE')) {
              throw new V1AuthError(403, 'CUSTOMER_PORTAL_ACCOUNT_NOT_ACTIVE', 'حساب پورتال مشتری فعال نیست.');
            }
            if (parsed.message.includes('CUSTOMER_PORTAL_IDENTITY_MISMATCH') ||
                parsed.message.includes('CUSTOMER_OWNERSHIP_VIOLATION')) {
              throw new V1AuthError(403, 'CUSTOMER_OWNERSHIP_VIOLATION', 'هویت یا مالکیت حساب مشتری برای این عملیات معتبر نیست.');
            }
            if (parsed.message.includes('IDEMPOTENCY_CONFLICT')) {
              throw new V1AuthError(409, 'IDEMPOTENCY_CONFLICT', 'کلید یکتایی (Idempotency-Key) قبلاً با مقدار یا محتوای متفاوتی ثبت شده است.');
            }
            if (parsed.message.includes('TENANT_SLUG_CONFLICT')) {
              throw new V1AuthError(409, 'TENANT_SLUG_CONFLICT', 'این شناسه یکتای شرکت قبلاً ثبت شده است. لطفاً شناسه دیگری انتخاب کنید.');
            }
            if (parsed.message.includes('INVALID_CUSTOMER_CLAIM_TOKEN')) {
              throw new V1AuthError(403, 'INVALID_CUSTOMER_CLAIM_TOKEN', 'کد دعوت پرونده مشتری نامعتبر، منقضی یا قبلاً مصرف شده است.');
            }
            if (parsed.message.includes('CLAIM_TOKEN_EMAIL_MISMATCH')) {
              throw new V1AuthError(403, 'CLAIM_TOKEN_EMAIL_MISMATCH', 'ایمیل حساب شما با ایمیل ثبت‌شده در دعوت‌نامه پرونده مطابقت ندارد.');
            }
            if (parsed.message.includes('CUSTOMER_CLAIM_ALREADY_USED') || parsed.message.includes('CUSTOMER_OWNERSHIP_VIOLATION')) {
              throw new V1AuthError(403, 'CUSTOMER_OWNERSHIP_VIOLATION', 'این پرونده مشتری قبلاً به حساب دیگری متصل شده است.');
            }
            if (parsed.message.includes('CUSTOMER_NOT_FOUND')) {
              throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'پرونده مشتری دعوت‌شده دیگر در دسترس نیست.');
            }
            if (parsed.message.includes('RESERVATION_EXPIRED')) {
              throw new V1AuthError(409, 'RESERVATION_EXPIRED', 'رزرو سهمیه مرتبط با این کلید یکتایی منقضی شده است و قابل استفاده مجدد نیست.');
            }
            if (parsed.message.includes('RESERVATION_INACTIVE')) {
              throw new V1AuthError(409, 'RESERVATION_INACTIVE', 'رزرو سهمیه مرتبط با این کلید یکتایی آزاد یا غیرفعال شده است.');
            }
            if (parsed.message.includes('VOICE_SESSION_ALREADY_COMPLETED')) {
              throw new V1AuthError(
                409,
                'VOICE_SESSION_ALREADY_COMPLETED',
                'این نشست صوتی پیش‌تر پایان یافته است و امکان ثبت نوبت جدید روی آن وجود ندارد.',
              );
            }
            if (parsed.message.includes('VOICE_TURN_NEEDS_RECONCILIATION')) {
              throw new V1AuthError(
                409,
                'VOICE_TURN_NEEDS_RECONCILIATION',
                'وضعیت پاسخ هوش مصنوعی این نوبت صوتی نامشخص است و نیازمند بررسی پیش از اجرای مجدد است.',
              );
            }
            if (parsed.message.includes('VOICE_TURN_MAX_EXECUTION_EXCEEDED')) {
              throw new V1AuthError(
                409,
                'VOICE_TURN_MAX_EXECUTION_EXCEEDED',
                'حداکثر زمان مجاز پردازش این نوبت صوتی به پایان رسیده است.',
              );
            }
            if (parsed.message.includes('VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS')) {
              throw new V1AuthError(
                409,
                'VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS',
                'لغو کلید یکتایی پس از آغاز عملیات غیرقابل بازگشت مجاز نیست.',
              );
            }
            if (parsed.message.includes('VOICE_TURN_INVALID_STAGE_TRANSITION')) {
              throw new V1AuthError(
                409,
                'VOICE_TURN_INVALID_STAGE_TRANSITION',
                'گذار مرحله پردازش نوبت صوتی معتبر نیست.',
              );
            }
          }
        } catch (parseOrMappedErr) {
          if (parseOrMappedErr instanceof V1AuthError) throw parseOrMappedErr;
        }
      }
      throw new V1AuthError(
        502,
        'SUPABASE_REST_ERROR',
        `خطا در ارتباط با پایگاه داده Supabase (HTTP ${response.status}).`,
      );
    }
    const text = await response.text();
    if (!text) return [] as unknown as T;
    return JSON.parse(text) as T;
  }

  private async uploadBinaryToStorage(params: {
    readonly tenantId: string;
    readonly storagePath: string;
    readonly bytes: Buffer;
    readonly contentType: string;
  }): Promise<string | null> {
    try {
      const url = `${this.adminConfig.supabaseUrl}/storage/v1/object/knowledge-documents/${params.storagePath}`;
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          apikey: this.adminConfig.serviceRoleKey,
          Authorization: `Bearer ${this.adminConfig.serviceRoleKey}`,
          'Content-Type': params.contentType,
          'x-upsert': 'true',
        },
        body: new Uint8Array(params.bytes),
      });
      return res.ok ? params.storagePath : null;
    } catch {
      return null;
    }
  }

  private async recordAuditLog(params: {
    readonly tenantId: string;
    readonly actorType: 'user' | 'system' | 'service' | 'ai_agent';
    readonly actorAppUserId?: string | null;
    readonly action: string;
    readonly resourceType: string;
    readonly resourceId?: string | null;
    readonly metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.restRequest<any[]>('audit_logs', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: randomUUID(),
        tenant_id: params.tenantId,
        actor_type: params.actorType,
        actor_id: params.actorAppUserId && isUuidString(params.actorAppUserId) ? params.actorAppUserId : null,
        action: params.action,
        resource_type: params.resourceType,
        resource_id: params.resourceId ?? null,
        metadata_redacted: params.metadata ?? {},
      }),
    });
  }

  private async recordNotification(params: {
    readonly tenantId: string;
    readonly recipientScope: 'operator' | 'customer';
    readonly recipientAppUserId?: string | null;
    readonly recipientCustomerId?: string | null;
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
    readonly referenceType?: string | null;
    readonly referenceId?: string | null;
  }): Promise<void> {
    await this.restRequest<any[]>('notifications', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: randomUUID(),
        tenant_id: params.tenantId,
        recipient_scope: params.recipientScope,
        recipient_app_user_id:
          params.recipientAppUserId && isUuidString(params.recipientAppUserId)
            ? params.recipientAppUserId
            : null,
        recipient_customer_id:
          params.recipientCustomerId && isUuidString(params.recipientCustomerId)
            ? params.recipientCustomerId
            : null,
        category: params.category,
        severity: params.severity,
        title: params.title,
        body: params.body,
        reference_type: params.referenceType ?? null,
        reference_id: params.referenceId ?? null,
        is_read: false,
      }),
    });
  }

  private async enforceQuotaIfConfigured(
    caller: V1CallerContext,
    metric: 'messages' | 'knowledge_docs' | 'seats' | 'voice_minutes',
  ): Promise<void> {
    const subRows = await this.restRequest<any[]>(
      `tenant_subscriptions?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&select=*&limit=1`,
      { preferServiceRole: true },
    );
    const sub = subRows[0];
    if (!sub) {
      throw new V1AuthError(402, 'SUBSCRIPTION_REQUIRED', 'برای مصرف قابلیت‌های عملیاتی، اشتراک معتبر برای این مستأجر لازم است.');
    }
    if (!['active', 'trialing', 'past_due'].includes(String(sub.status))) {
      throw new V1AuthError(402, 'SUBSCRIPTION_INACTIVE', 'وضعیت اشتراک این مستأجر اجازه مصرف سرویس را نمی‌دهد.');
    }

    const periodStart = new Date(sub.current_period_start);
    const periodEnd = new Date(sub.current_period_end);
    const now = Date.now();
    if (!Number.isFinite(periodStart.getTime()) || !Number.isFinite(periodEnd.getTime()) || periodEnd <= periodStart) {
      throw new V1AuthError(503, 'SUBSCRIPTION_PERIOD_INVALID', 'بازه صورتحساب مستأجر در پایگاه داده معتبر نیست.');
    }
    if (now >= periodEnd.getTime()) {
      throw new V1AuthError(402, 'SUBSCRIPTION_PERIOD_EXPIRED', 'دوره اشتراک به پایان رسیده است و باید تمدید شود.');
    }

    const usageRows = await this.restRequest<any[]>(
      'rpc/radmux_get_tenant_usage',
      {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_period_start: periodStart.toISOString(),
          p_period_end: periodEnd.toISOString(),
        }),
      },
    );
    const usage = usageRows[0];
    if (!usage) {
      throw new V1AuthError(503, 'SUBSCRIPTION_USAGE_UNAVAILABLE', 'امکان محاسبه دقیق مصرف مستأجر وجود ندارد.');
    }

    let used = 0;
    let limit = 0;
    let label = '';
    if (metric === 'messages') {
      used = Number(usage.ai_runs_used ?? 0);
      limit = Number(sub.ai_runs_limit);
      label = 'اجرای هوش مصنوعی';
    } else if (metric === 'knowledge_docs') {
      used = Number(usage.knowledge_docs_used ?? 0);
      limit = Number(sub.knowledge_docs_limit);
      label = 'اسناد پایگاه دانش';
    } else if (metric === 'seats') {
      used = Number(usage.seats_used ?? 0);
      limit = Number(sub.seats_limit);
      label = 'اعضای فعال و دعوت‌های در انتظار';
    } else {
      used = Number(usage.voice_minutes_used ?? 0);
      limit = Number(sub.voice_minutes_limit);
      label = 'دقایق مکالمه صوتی';
    }
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
      throw new V1AuthError(503, 'SUBSCRIPTION_QUOTA_INVALID', 'محدودیت مصرف اشتراک در پایگاه داده معتبر نیست.');
    }
    if (used >= limit) {
      throw new V1AuthError(402, 'QUOTA_EXCEEDED', `سقف ${label} در دوره صورتحساب جاری به پایان رسیده است.`);
    }
  }

  private mapQuotaRpcError(err: unknown, metric: 'ai_runs' | 'knowledge_docs' | 'seats' | 'voice_minutes'): never {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (msg.includes('QUOTA_EXCEEDED')) {
      throw new V1AuthError(402, 'QUOTA_EXCEEDED', `سقف مصرف اشتراک (${metric}) در دوره صورتحساب جاری به پایان رسیده است.`);
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new V1AuthError(402, 'SUBSCRIPTION_REQUIRED', 'برای مصرف قابلیت‌های عملیاتی، اشتراک معتبر برای این مستأجر لازم است.');
    }
    if (msg.includes('SUBSCRIPTION_INACTIVE')) {
      throw new V1AuthError(402, 'SUBSCRIPTION_INACTIVE', 'وضعیت اشتراک این مستأجر اجازه مصرف سرویس را نمی‌دهد.');
    }
    if (msg.includes('SUBSCRIPTION_PERIOD_EXPIRED')) {
      throw new V1AuthError(402, 'SUBSCRIPTION_PERIOD_EXPIRED', 'دوره اشتراک به پایان رسیده است و باید تمدید شود.');
    }
    if (msg.includes('SUBSCRIPTION_PERIOD_INVALID')) {
      throw new V1AuthError(503, 'SUBSCRIPTION_PERIOD_INVALID', 'بازه صورتحساب مستأجر در پایگاه داده معتبر نیست.');
    }
    if (msg.includes('CUSTOMER_DELETION_PENDING')) {
      throw new V1AuthError(409, 'CUSTOMER_DELETION_PENDING', 'برای این حساب درخواست حذف اطلاعات در جریان است و شروع تماس صوتی جدید مجاز نیست.');
    }
    if (msg.includes('CUSTOMER_NOT_AVAILABLE_FOR_VOICE')) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_AVAILABLE_FOR_VOICE', 'حساب مشتری برای شروع نشست صوتی در دسترس نیست.');
    }
    if (msg.includes('EMAIL_VERIFICATION_REQUIRED')) {
      throw new V1AuthError(403, 'EMAIL_VERIFICATION_REQUIRED', 'ابتدا ایمیل حساب Firebase را تأیید کنید و سپس اتصال به پرونده مشتری را دوباره انجام دهید.');
    }
    if (msg.includes('CUSTOMER_PORTAL_ACCOUNT_NOT_ACTIVE')) {
      throw new V1AuthError(403, 'CUSTOMER_PORTAL_ACCOUNT_NOT_ACTIVE', 'حساب پورتال مشتری فعال نیست.');
    }
    if (msg.includes('CUSTOMER_PORTAL_IDENTITY_MISMATCH') || msg.includes('CUSTOMER_OWNERSHIP_VIOLATION')) {
      throw new V1AuthError(403, 'CUSTOMER_OWNERSHIP_VIOLATION', 'هویت یا مالکیت حساب مشتری برای این عملیات معتبر نیست.');
    }
    if (msg.includes('IDEMPOTENCY_CONFLICT')) {
      throw new V1AuthError(409, 'IDEMPOTENCY_CONFLICT', 'کلید یکتایی (Idempotency-Key) قبلاً با مقدار یا محتوای متفاوتی ثبت شده است.');
    }
    if (msg.includes('RESERVATION_EXPIRED')) {
      throw new V1AuthError(409, 'RESERVATION_EXPIRED', 'رزرو سهمیه مرتبط با این کلید یکتایی منقضی شده است و قابل استفاده مجدد نیست.');
    }
    if (msg.includes('RESERVATION_INACTIVE')) {
      throw new V1AuthError(409, 'RESERVATION_INACTIVE', 'رزرو سهمیه مرتبط با این کلید یکتایی آزاد یا غیرفعال شده است.');
    }
    throw err;
  }

  private normalizeQuotaIdempotencyKey(
    providedKey: string | undefined | null,
    fallbackPrefix: string,
  ): string {
    return normalizeIdempotencyKeyStrict(providedKey, fallbackPrefix);
  }

  private computeQuotaRequestHash(
    metric: 'ai_runs' | 'knowledge_docs' | 'seats' | 'voice_minutes',
    amount: number,
    fingerprint: Record<string, unknown>,
  ): string {
    const sortedKeys = Object.keys(fingerprint).sort();
    const normalized: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      normalized[k] = fingerprint[k];
    }
    return computeSha256Hex(JSON.stringify({ metric, amount, fingerprint: normalized }));
  }

  public async reserveTenantQuota(
    caller: V1CallerContext,
    metric: 'ai_runs' | 'knowledge_docs' | 'seats' | 'voice_minutes',
    amount = 1,
    idempotencyKey?: string,
    ttlSeconds = 300,
    options?: {
      readonly requestHash?: string | null;
      readonly resourceId?: string | null;
    },
  ): Promise<{
    readonly reservationId: string | null;
    readonly idempotentReplay: boolean;
    readonly reservedAmount: number;
    readonly status: string;
  }> {
    const validatedKey = this.normalizeQuotaIdempotencyKey(idempotencyKey, `qres:${metric}`);
    const payload: Record<string, unknown> = {
      p_tenant_id: caller.tenantId,
      p_metric: metric,
      p_amount: amount,
      p_idempotency_key: validatedKey,
      p_ttl_seconds: ttlSeconds,
    };
    if (options?.requestHash !== undefined) {
      payload.p_request_hash = options.requestHash;
    }
    if (options?.resourceId !== undefined) {
      payload.p_resource_id = options.resourceId;
    }
    try {
      const rows = await this.restRequest<any[]>('rpc/radmux_reserve_tenant_quota', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify(payload),
      });
      const resJson = rows[0]?.reservation_json;
      if (resJson?.reservation_id) {
        const status = String(resJson.status ?? 'reserved');
        if (status === 'expired') {
          throw new V1AuthError(
            409,
            'RESERVATION_EXPIRED',
            'رزرو سهمیه مرتبط با این کلید یکتایی منقضی شده است و قابل استفاده مجدد نیست.',
          );
        }
        if (status === 'released') {
          throw new V1AuthError(
            409,
            'RESERVATION_INACTIVE',
            'رزرو سهمیه مرتبط با این کلید یکتایی آزاد شده است.',
          );
        }
        return {
          reservationId: String(resJson.reservation_id),
          idempotentReplay: Boolean(resJson.idempotent_replay),
          reservedAmount: Number(resJson.reserved_amount ?? amount),
          status,
        };
      }
      // Fallback when running against a pre-Phase-2.2 mock harness returning empty []
      await this.enforceQuotaIfConfigured(
        caller,
        metric === 'ai_runs' ? 'messages' : metric,
      );
      return { reservationId: null, idempotentReplay: false, reservedAmount: amount, status: 'reserved' };
    } catch (err) {
      if (err instanceof V1AuthError) throw err;
      this.mapQuotaRpcError(err, metric);
    }
  }

  public async findActiveQuotaReservation(
    caller: V1CallerContext,
    metric: 'ai_runs' | 'knowledge_docs' | 'seats' | 'voice_minutes',
    resourceId: string,
  ): Promise<{
    readonly reservationId: string;
    readonly reservedAmount: number;
    readonly expiresAt: string;
  } | null> {
    const rows = await this.restRequest<any[]>('rpc/radmux_find_active_quota_reservation', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        p_tenant_id: caller.tenantId,
        p_metric: metric,
        p_resource_id: resourceId,
      }),
    });
    const resJson = rows[0]?.reservation_json;
    if (!resJson?.reservation_id) return null;
    return {
      reservationId: String(resJson.reservation_id),
      reservedAmount: Number(resJson.reserved_amount ?? 0),
      expiresAt: String(resJson.expires_at ?? ''),
    };
  }

  public async extendTenantQuota(
    caller: V1CallerContext,
    metric: 'ai_runs' | 'knowledge_docs' | 'seats' | 'voice_minutes',
    reservationId: string,
    additionalAmount: number,
    ttlSeconds = 180,
    extendIdempotencyKey?: string,
  ): Promise<{
    readonly reservationId: string;
    readonly reservedAmount: number;
    readonly idempotentReplay: boolean;
  }> {
    try {
      const rows = await this.restRequest<any[]>('rpc/radmux_extend_tenant_quota', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_reservation_id: reservationId,
          p_additional_amount: Math.max(0, additionalAmount),
          p_ttl_seconds: ttlSeconds,
          p_extend_idempotency_key: extendIdempotencyKey ?? null,
        }),
      });
      const resJson = rows[0]?.reservation_json;
      return {
        reservationId: String(resJson?.reservation_id ?? reservationId),
        reservedAmount: Number(resJson?.reserved_amount ?? additionalAmount),
        idempotentReplay: Boolean(resJson?.idempotent_replay),
      };
    } catch (err) {
      if (err instanceof V1AuthError) throw err;
      this.mapQuotaRpcError(err, metric);
    }
  }

  public async settleTenantQuota(
    caller: V1CallerContext,
    reservationId: string | null,
    actualAmount = 1,
  ): Promise<void> {
    if (!reservationId) return;
    try {
      await this.restRequest<any[]>('rpc/radmux_settle_tenant_quota', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_reservation_id: reservationId,
          p_actual_amount: Math.max(0, actualAmount),
        }),
      });
    } catch (err) {
      if (err instanceof V1AuthError) throw err;
      this.mapQuotaRpcError(err, 'voice_minutes');
    }
  }

  public async releaseTenantQuota(
    caller: V1CallerContext,
    reservationId: string | null,
    reason = 'operation_failed',
  ): Promise<void> {
    if (!reservationId) return;
    try {
      await this.restRequest<any[]>('rpc/radmux_release_tenant_quota', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_reservation_id: reservationId,
          p_reason: reason,
        }),
      });
    } catch {
      // Best-effort release on rollback path; TTL expiration reclaims leaked reservations automatically.
    }
  }

  private async enqueueWebhookOutboxEvent(params: {
    readonly tenantId: string;
    readonly eventId: string;
    readonly eventType: string;
    readonly payload: Record<string, unknown>;
  }): Promise<{ readonly status: 'enqueued'; readonly enqueuedCount: number }> {
    try {
      const rows = await this.restRequest<any[]>('rpc/radmux_enqueue_webhook_event', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: params.tenantId,
          p_event_id: params.eventId,
          p_event_type: params.eventType,
          p_payload_json: params.payload,
        }),
      });
      const count = Number(rows[0]?.result_json?.enqueued_count ?? 0);
      return { status: 'enqueued', enqueuedCount: count };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'WEBHOOK_OUTBOX_RPC_FAILED';
      throw new V1AuthError(
        503,
        'WEBHOOK_OUTBOX_UNAVAILABLE',
        `ثبت پایدار رویداد وب‌هوک (${params.eventType}) در صف outbox ناموفق بود: ${detail}`,
      );
    }
  }


  private mapCustomerMemoryRow(row: any): V1CustomerMemoryRecord {
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      customerId: String(row.customer_id),
      memoryType: row.memory_type,
      content: String(row.content ?? ''),
      confidence: Math.max(0, Math.min(1, Number(row.confidence ?? 0))),
      sourceConversationId: row.source_conversation_id ?? null,
      sourceMessageId: row.source_message_id ?? null,
      sourceType: row.source_type,
      verificationStatus: row.verification_status,
      approvalState: row.approval_state,
      sensitivity: row.sensitivity,
      approvedByUserId: row.approved_by_user_id ?? null,
      reviewedByPortalAccountId: row.reviewer_portal_account_id ?? null,
      decisionReason: row.decision_reason ?? null,
      approvedAt: row.approved_at ?? null,
      expiresAt: row.expires_at ?? null,
      isActive: Boolean(row.is_active),
      createdByUserId: row.created_by_user_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? row.created_at,
    };
  }

  private mapCustomerRow(row: any): V1CustomerRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      externalRef: row.external_ref ?? null,
      fullName: row.full_name,
      companyName: row.company_name ?? '',
      phone: row.phone ?? '',
      email: row.email ?? '',
      city: row.city ?? '',
      segment: row.segment ?? 'general',
      leadStage: row.lead_stage ?? 'new_lead',
      interestedProduct: row.interested_product ?? '',
      tags: Array.isArray(row.tags) ? row.tags : [],
      notesSummary: row.notes_summary ?? '',
      lastInteractionAt: row.last_interaction_at ?? row.created_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapMessageRow(row: any): V1MessageRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      conversationId: row.conversation_id,
      senderType: row.sender_type,
      senderName: row.sender_name,
      body: row.body,
      isInternalNote: Boolean(row.is_internal_note),
      confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
      citations: Array.isArray(row.citations) ? row.citations : [],
      createdAt: row.created_at,
    };
  }

  private mapConversationRow(row: any, messages: readonly V1MessageRecord[] = []): V1ConversationRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      customerId: row.customer_id ?? null,
      customerName: row.customer_name,
      customerCompany: row.customer_company ?? 'مشتری',
      customerPhone: row.customer_phone ?? '—',
      customerEmail: row.customer_email ?? undefined,
      subject: row.subject,
      channel: row.channel,
      status: row.status,
      priority: row.priority,
      assignedAgentName: row.assigned_agent_name ?? 'دستیار هوشمند رادموکس',
      aiHandled: Boolean(row.ai_handled),
      aiConfidence:
        row.ai_confidence === null || row.ai_confidence === undefined ? null : Number(row.ai_confidence),
      handoffReason: row.handoff_reason ?? null,
      unreadCount: Number(row.unread_count ?? 0),
      tags: Array.isArray(row.tags) ? row.tags : [],
      lastMessagePreview: row.last_message_preview ?? '',
      lastMessageAt: row.last_message_at ?? row.created_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      messages,
    };
  }

  private mapTicketRow(row: any, events: readonly V1TicketEventRecord[] = []): V1TicketRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      ticketCode: row.ticket_code,
      title: row.title,
      description: row.description ?? '',
      category: row.category,
      priority: row.priority,
      status: row.status,
      customerId: row.customer_id ?? null,
      customerName: row.customer_name,
      linkedConversationId: row.linked_conversation_id ?? null,
      assigneeName: row.assignee_name ?? 'صف پشتیبانی',
      slaDueAt: row.sla_due_at ?? row.created_at,
      resolutionSummary: row.resolution_summary ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      events,
    };
  }

  private mapDocumentRow(row: any): V1KnowledgeDocumentRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      code: row.code,
      title: row.title,
      category: row.category,
      fileType: row.file_type,
      fileSizeBytes: Number(row.file_size_bytes ?? 0),
      storagePath: row.storage_path ?? null,
      version: row.version ?? '1.0',
      status: row.status,
      approvalState: row.approval_state,
      checksumSha256: row.checksum_sha256,
      normalizedContent: row.normalized_content ?? '',
      summary: row.summary ?? '',
      chunkCount: Number(row.chunk_count ?? 0),
      embeddingProvider: (row.embedding_provider as V1EmbeddingProviderId) ?? 'deterministic_hybrid_64d',
      embeddingModel: row.embedding_model ?? 'deterministic-hybrid-64d',
      embeddingDimension: Number(row.embedding_dimension ?? 64),
      semanticEmbeddingModel: row.semantic_embedding_model ?? null,
      semanticEmbeddingDimension: row.semantic_embedding_dimension == null ? null : Number(row.semantic_embedding_dimension),
      semanticEmbeddingCount: Number(row.semantic_embedding_count ?? 0),
      authoritativeFor: Array.isArray(row.authoritative_for) ? row.authoritative_for : [],
      errorMessage: row.error_message ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapChunkRow(row: any): V1KnowledgeChunkRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      documentId: row.document_id,
      documentCode: row.document_code,
      documentTitle: row.document_title,
      documentVersion: row.document_version ?? '1.0',
      chunkIndex: Number(row.chunk_index ?? 0),
      headingContext: row.heading_context ?? '',
      content: row.content,
      normalizedContent: row.normalized_content,
      tokenEstimate: Number(row.token_estimate ?? 0),
      checksumSha256: row.checksum_sha256,
      embedding: parsePgVectorString(row.embedding),
      semanticEmbedding: row.semantic_embedding ? parsePgVectorString(row.semantic_embedding) : null,
      semanticEmbeddingModel: row.semantic_embedding_model ?? null,
      embeddingProvider: (row.embedding_provider as V1EmbeddingProviderId) ?? 'deterministic_hybrid_64d',
      embeddingModel: row.embedding_model ?? 'deterministic-hybrid-64d',
      embeddingDimension: Number(row.embedding_dimension ?? 64),
      metadata: row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? row.metadata
        : {},
      createdAt: row.created_at,
    };
  }

  private mapAssistantConfigRow(row: any, tenantId: string): V1AssistantConfigRecord {
    if (!row) {
      return {
        tenantId,
        assistantName: 'دستیار هوشمند رادموکس',
        personaInstructions: 'پاسخگوی رسمی و مستند به اسناد منتشرشده کسب‌وکار.',
        tone: 'formal_technical',
        primaryLanguage: 'fa-IR',
        textModel: 'gemini-4-hydrogen',
        embeddingModel: 'gemini-embedding-2',
        voiceModel: 'gemini-3.8-live',
        confidenceThreshold: 0.78,
        strictGroundingOnly: true,
        priceDisclosureGuardrail: true,
        promptInjectionShield: true,
        autoCreateTicketOnHandoff: true,
        fallbackMessage: 'برای بررسی دقیق‌تر، گفتگو به کارشناس انسانی ارجاع شد.',
        escalationTriggers: ['درخواست اپراتور انسانی', 'شکایت رسمی'],
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      tenantId: row.tenant_id,
      assistantName: row.assistant_name,
      personaInstructions: row.persona_instructions,
      tone: row.tone,
      primaryLanguage: 'fa-IR',
      textModel: row.text_model,
      embeddingModel: row.embedding_model,
      voiceModel: row.voice_model,
      confidenceThreshold: Number(row.confidence_threshold),
      strictGroundingOnly: Boolean(row.strict_grounding_only),
      priceDisclosureGuardrail: Boolean(row.price_disclosure_guardrail),
      promptInjectionShield: Boolean(row.prompt_injection_shield),
      autoCreateTicketOnHandoff: Boolean(row.auto_create_ticket_on_handoff),
      fallbackMessage: row.fallback_message,
      escalationTriggers: Array.isArray(row.escalation_triggers) ? row.escalation_triggers : [],
      updatedAt: row.updated_at,
    };
  }

  private mapWidgetInstallationRow(row: any): V1WidgetInstallationRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      publicWidgetKey: row.public_widget_key,
      widgetTitle: row.widget_title,
      welcomeMessage: row.welcome_message,
      primaryColor: row.primary_color,
      accentColor: row.accent_color,
      position: row.position,
      allowedDomains: Array.isArray(row.allowed_domains) ? row.allowed_domains : [],
      enableVoiceBeta: Boolean(row.enable_voice_beta),
      enableProactiveGreeting: Boolean(row.enable_proactive_greeting),
      rateLimitPerMinute: Number(row.rate_limit_per_minute ?? 20),
      isActive: Boolean(row.is_active),
      updatedAt: row.updated_at,
    };
  }

  private mapVoiceSessionRow(row: any): V1VoiceSessionRecord {
    const mode = row.connection_mode ?? 'partial_text_relay';
    const implStatus = row.implementation_status ?? 'PARTIAL';
    return {
      id: row.id,
      tenantId: row.tenant_id,
      conversationId: row.conversation_id ?? null,
      customerId: row.customer_id ?? null,
      portalAccountId: row.portal_account_id ?? null,
      firebaseUid: row.firebase_uid ?? null,
      customerName: row.customer_name,
      customerPhone: row.customer_phone ?? '',
      direction: row.direction ?? 'web_rtc',
      status: row.status,
      modelUsed: row.model_used ?? 'gemini-3.8-live',
      connectionMode: mode,
      implementationStatus: implStatus,
      ephemeralTokenSupported: implStatus === 'LIVE',
      diagnosticReasonFa:
        implStatus === 'LIVE'
          ? 'نشست صوتی بلادرنگ فعال است.'
          : 'نشست ثبت رونوشت متنی (Text-Relay Fallback). جریان صوتی دوطرفه WebSocket Gemini Live هنوز فعال نشده است.',
      turnCount: Number(row.turn_count ?? 0),
      durationSeconds: Number(row.duration_seconds ?? 0),
      transcript: Array.isArray(row.transcript) ? row.transcript : [],
      detectedEntities: Array.isArray(row.detected_entities) ? row.detected_entities : [],
      groundedCitations: Array.isArray(row.grounded_citations) ? row.grounded_citations : [],
      startedAt: row.started_at,
      endedAt: row.ended_at ?? null,
    };
  }

  public async getDashboardMetrics(caller: V1CallerContext): Promise<V1DashboardMetricsSnapshot> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);

    const [convRows, ticketRows, custRows, docRows, chunkRows, voiceRows, aiRunRows] =
      await Promise.all([
        this.restRequest<any[]>(
          `conversations?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,customer_name,subject,status,ai_handled,last_message_preview,last_message_at&order=last_message_at.desc`,
          { caller },
        ),
        this.restRequest<any[]>(
          `tickets?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,ticket_code,title,status,priority,assignee_name,updated_at&order=updated_at.desc`,
          { caller },
        ),
        this.restRequest<any[]>(
          `customers?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id`,
          { caller },
        ),
        this.restRequest<any[]>(
          `knowledge_documents?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,status,approval_state`,
          { caller },
        ),
        this.restRequest<any[]>(
          `knowledge_chunks?tenant_id=eq.${caller.tenantId}&select=id`,
          { caller },
        ),
        this.restRequest<any[]>(
          `voice_sessions?tenant_id=eq.${caller.tenantId}&select=id,status`,
          { caller },
        ),
        this.restRequest<any[]>(
          `ai_runs?tenant_id=eq.${caller.tenantId}&select=id`,
          { caller },
        ),
      ]);

    const activeConversations = convRows.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed',
    ).length;
    const aiHandledConversations = convRows.filter((c) => Boolean(c.ai_handled)).length;
    const handoffPendingConversations = convRows.filter(
      (c) => c.status === 'handoff_pending',
    ).length;
    const aiResolutionRatePercent = computeHonestAiResolutionRatePercent(
      convRows.length,
      aiHandledConversations,
    );

    const openTicketsCount = ticketRows.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;
    const urgentTicketsCount = ticketRows.filter(
      (t) =>
        (t.priority === 'urgent' || t.priority === 'high') &&
        t.status !== 'resolved' &&
        t.status !== 'closed',
    ).length;
    const resolvedTicketsCount = ticketRows.filter(
      (t) => t.status === 'resolved' || t.status === 'closed',
    ).length;
    const publishedDocumentsCount = docRows.filter(
      (d) => d.status === 'published' && d.approval_state === 'published',
    ).length;

    const recentActivity = [
      ...convRows.slice(0, 3).map((c) => ({
        id: `act-conv-${c.id}`,
        type: (c.status === 'handoff_pending' ? 'handoff' : 'conversation') as
          | 'conversation'
          | 'handoff',
        title: `${c.customer_name} — ${c.subject}`,
        subtitle: c.last_message_preview ?? '',
        timestamp: c.last_message_at,
      })),
      ...ticketRows.slice(0, 2).map((t) => ({
        id: `act-tkt-${t.id}`,
        type: 'ticket' as const,
        title: `${t.ticket_code}: ${t.title}`,
        subtitle: `وضعیت: ${t.status} · مسئول: ${t.assignee_name}`,
        timestamp: t.updated_at,
      })),
      ...voiceRows.slice(0, 2).map((v) => ({
        id: `act-voice-${v.id}`,
        type: 'voice' as const,
        title: `نشست صوتی ${v.customer_name ?? 'مشتری'}`,
        subtitle: `وضعیت: ${v.status}`,
        timestamp: v.ended_at ?? v.started_at ?? new Date().toISOString(),
      })),
    ].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));

    return {
      tenantId: caller.tenantId,
      dataMode: 'live_supabase',
      totalConversations: convRows.length,
      activeConversations,
      aiHandledConversations,
      handoffPendingConversations,
      aiResolutionRatePercent,
      openTicketsCount,
      urgentTicketsCount,
      resolvedTicketsCount,
      totalCustomersCount: custRows.length,
      publishedDocumentsCount,
      totalKnowledgeChunksCount: chunkRows.length,
      activeVoiceSessionsCount: voiceRows.filter((v) => v.status === 'active').length,
      recentAiRunsCount: aiRunRows.length,
      recentActivity,
    };
  }

  public async listCustomers(caller: V1CallerContext): Promise<V1CustomerRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const [rows, portalRows, convRows, ticketRows, voiceRows] = await Promise.all([
      this.restRequest<any[]>(
        `customers?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=*&order=updated_at.desc`,
        { caller },
      ),
      this.restRequest<any[]>(
        `customer_portal_accounts?tenant_id=eq.${caller.tenantId}&select=id,customer_id,status,email_verified,created_at,last_login_at,last_seen_at,privacy_consent,recording_consent,consent_preferences_json`,
        { caller, preferServiceRole: true },
      ).catch(() => []),
      this.restRequest<any[]>(
        `conversations?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,customer_id`,
        { caller },
      ).catch(() => []),
      this.restRequest<any[]>(
        `tickets?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,customer_id,status`,
        { caller },
      ).catch(() => []),
      this.restRequest<any[]>(
        `voice_sessions?tenant_id=eq.${caller.tenantId}&select=id,customer_id`,
        { caller },
      ).catch(() => []),
    ]);

    const portalByCustomerId = new Map<string, V1CustomerPortalAccountSummary>();
    for (const p of portalRows) {
      if (!p?.customer_id) continue;
      const cp = p.consent_preferences_json ?? {};
      portalByCustomerId.set(String(p.customer_id), {
        portalAccountId: String(p.id),
        status: p.status ?? 'active',
        emailVerified: Boolean(p.email_verified),
        registeredAt: String(p.created_at ?? ''),
        lastLoginAt: p.last_login_at ? String(p.last_login_at) : null,
        lastSeenAt: p.last_seen_at ? String(p.last_seen_at) : null,
        privacyConsent: Boolean(p.privacy_consent),
        recordingConsent: Boolean(p.recording_consent),
        aiConversationStorage: Boolean(cp.aiConversationStorage),
        voiceTranscriptStorage: Boolean(cp.voiceTranscriptStorage),
      });
    }

    const convCounts = new Map<string, number>();
    for (const c of convRows) {
      if (!c?.customer_id) continue;
      const cid = String(c.customer_id);
      convCounts.set(cid, (convCounts.get(cid) ?? 0) + 1);
    }
    const openTicketCounts = new Map<string, number>();
    for (const t of ticketRows) {
      if (!t?.customer_id || t.status === 'resolved' || t.status === 'closed') continue;
      const cid = String(t.customer_id);
      openTicketCounts.set(cid, (openTicketCounts.get(cid) ?? 0) + 1);
    }
    const voiceCounts = new Map<string, number>();
    for (const v of voiceRows) {
      if (!v?.customer_id) continue;
      const cid = String(v.customer_id);
      voiceCounts.set(cid, (voiceCounts.get(cid) ?? 0) + 1);
    }

    return rows.map((r) => {
      const mapped = this.mapCustomerRow(r);
      return {
        ...mapped,
        openTicketsCount: openTicketCounts.get(mapped.id) ?? 0,
        totalConversationsCount: convCounts.get(mapped.id) ?? 0,
        voiceSessionsCount: voiceCounts.get(mapped.id) ?? 0,
        portalAccount: portalByCustomerId.get(mapped.id) ?? null,
      };
    });
  }

  public async getCustomerById(
    caller: V1CallerContext,
    customerId: string,
  ): Promise<V1CustomerRecord> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `customers?id=eq.${encodeURIComponent(customerId)}&deleted_at=is.null&select=*&limit=1`,
      { caller },
    );
    const row = rows[0];
    if (!row) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, row.tenant_id);
    return this.mapCustomerRow(row);
  }

  public async listCustomerMemories(
    caller: V1CallerContext,
    customerId: string,
  ): Promise<V1CustomerMemoryRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const customerRows = await this.restRequest<any[]>(
      `customers?id=eq.${encodeURIComponent(customerId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&deleted_at=is.null&select=id,tenant_id&limit=1`,
      { caller },
    );
    if (!customerRows[0]) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر در این فضای کاری یافت نشد.');
    }
    const rows = await this.restRequest<any[]>(
      `customer_memory_review_queue?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&customer_id=eq.${encodeURIComponent(customerId)}&select=*&order=updated_at.desc,created_at.desc`,
      { caller },
    );
    return rows.map((row) => this.mapCustomerMemoryRow(row));
  }

  public async createCustomerMemory(
    caller: V1CallerContext,
    customerId: string,
    input: Parameters<V1DomainRepository['createCustomerMemory']>[2],
  ): Promise<V1CustomerMemoryRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    // The create path performs a tenant/customer-scoped readback after insert;
    // require the corresponding read permission before any write to avoid a persisted
    // memory being reported as failed when the caller cannot read the review queue.
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const customerRows = await this.restRequest<any[]>(
      `customers?id=eq.${encodeURIComponent(customerId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&deleted_at=is.null&select=id,tenant_id&limit=1`,
      { caller },
    );
    if (!customerRows[0]) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر در این فضای کاری یافت نشد.');
    }
    if (!['fact', 'preference', 'intent', 'summary'].includes(input.memoryType)) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_TYPE', 'نوع حافظه مشتری معتبر نیست.');
    }
    const confidence = Number(input.confidence ?? 0.7);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY_CONFIDENCE', 'اطمینان حافظه باید بین صفر و یک باشد.');
    }
    const content = (input.content ?? '')
      .replace(/[<>\u0000-\u001F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!content || content.length > 2_000) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_MEMORY', 'متن حافظه باید بین ۱ تا ۲۰۰۰ نویسه باشد.');
    }
    const sourceConversationId = typeof input.sourceConversationId === 'string' ? input.sourceConversationId.trim() : '';
    const sourceMessageId = typeof input.sourceMessageId === 'string' ? input.sourceMessageId.trim() : '';
    if (!sourceConversationId || !sourceMessageId) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_REQUIRED', 'برای ثبت حافظه، گفتگوی منبع و پیام معتبر همان مشتری الزامی است.');
    }
    const conversationRows = await this.restRequest<any[]>(
      `conversations?id=eq.${encodeURIComponent(sourceConversationId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&customer_id=eq.${encodeURIComponent(customerId)}&deleted_at=is.null&select=id,tenant_id,customer_id&limit=1`,
      { caller },
    );
    if (!conversationRows[0]) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_OWNERSHIP_MISMATCH', 'گفتگوی منبع متعلق به همین مشتری و فضای کاری نیست.');
    }
    const messageRows = await this.restRequest<any[]>(
      `messages?id=eq.${encodeURIComponent(sourceMessageId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&conversation_id=eq.${encodeURIComponent(sourceConversationId)}&is_internal_note=eq.false&sender_type=in.(customer,human_agent)&select=id,conversation_id,sender_type,body&limit=1`,
      { caller },
    );
    const sourceMessage = messageRows[0];
    if (!sourceMessage || typeof sourceMessage.body !== 'string' || !sourceMessage.body.trim()) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_SOURCE_MESSAGE_INVALID', 'پیام منبع باید پیام واقعی مشتری یا پاسخ غیر داخلی کارشناس باشد.');
    }
    const sourceType = sourceMessage.sender_type === 'customer' ? 'customer_stated' : 'staff_entered';
    const rows = await this.restRequest<any[]>('customer_memories', {
      method: 'POST',
      caller,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({
        tenant_id: caller.tenantId,
        customer_id: customerId,
        memory_type: input.memoryType,
        content,
        confidence: Math.max(0, Math.min(1, Number(input.confidence ?? 0.7))),
        source_conversation_id: sourceConversationId,
        source_message_id: sourceMessageId,
        source_type: sourceType,
        sensitivity: 'normal',
        created_by_user_id: caller.appUserId,
      }),
    });
    const created = rows[0];
    if (!created?.id) {
      throw new V1AuthError(502, 'CUSTOMER_MEMORY_CREATE_FAILED', 'ذخیره حافظه مشتری تأیید نشد.');
    }
    const reviewRows = await this.restRequest<any[]>(
      `customer_memory_review_queue?id=eq.${encodeURIComponent(String(created.id))}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&customer_id=eq.${encodeURIComponent(customerId)}&select=*&limit=1`,
      { caller },
    );
    if (!reviewRows[0]) {
      throw new V1AuthError(502, 'CUSTOMER_MEMORY_READBACK_FAILED', 'حافظه ذخیره شد اما بازخوانی امن آن تأیید نشد.');
    }
    return this.mapCustomerMemoryRow(reviewRows[0]);
  }

  public async reviewCustomerMemory(
    caller: V1CallerContext,
    customerId: string,
    memoryId: string,
    input: Parameters<V1DomainRepository['reviewCustomerMemory']>[3],
  ): Promise<V1CustomerMemoryRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const decisionReason = typeof input.decisionReason === 'string' ? input.decisionReason.trim() : '';
    if (decisionReason.length < 8 || decisionReason.length > 500) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_REVIEW_REASON_REQUIRED', 'دلیل تصمیم باید بین ۸ تا ۵۰۰ نویسه باشد.');
    }
    if (input.reviewState === 'approved' && input.verificationStatus !== 'staff_verified') {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_REQUIRES_VERIFICATION', 'برای تأیید حافظه، تأیید مستقل مشتری یا کارشناس لازم است.');
    }
    if (input.expiresAt && (!Number.isFinite(Date.parse(input.expiresAt)) || Date.parse(input.expiresAt) <= Date.now())) {
      throw new V1AuthError(400, 'CUSTOMER_MEMORY_EXPIRY_INVALID', 'زمان انقضای حافظه باید در آینده باشد.');
    }
    await this.restRequest<any>('rpc/radmux_review_customer_memory', {
      method: 'POST',
      caller,
      body: JSON.stringify({
        p_tenant_id: caller.tenantId,
        p_customer_id: customerId,
        p_memory_id: memoryId,
        p_review_state: input.reviewState,
        p_verification_status: input.verificationStatus ?? 'unverified',
        p_expires_at: input.reviewState === 'approved' ? input.expiresAt ?? null : null,
        p_decision_reason: decisionReason,
      }),
    });
    const rows = await this.restRequest<any[]>(
      `customer_memory_review_queue?id=eq.${encodeURIComponent(memoryId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&customer_id=eq.${encodeURIComponent(customerId)}&select=*&limit=1`,
      { caller },
    );
    if (!rows[0]) {
      throw new V1AuthError(404, 'CUSTOMER_MEMORY_NOT_FOUND', 'حافظه مورد نظر در پرونده این مشتری یافت نشد.');
    }
    return this.mapCustomerMemoryRow(rows[0]);
  }

  public async listCustomerPortalMemories(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1CustomerMemoryRecord[]> {
    if (!portalCaller.emailVerified || !portalCaller.firebaseUid || !portalCaller.portalAccountId) {
      throw new V1AuthError(403, 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED', 'حساب مشتری برای مشاهده حافظه تأیید نشده است.');
    }
    const rows = await this.restRequest<any[]>('rpc/radmux_list_customer_portal_memories', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        p_tenant_id: portalCaller.tenantId,
        p_customer_id: portalCaller.customerId,
        p_portal_account_id: portalCaller.portalAccountId,
        p_firebase_uid: portalCaller.firebaseUid,
      }),
    });
    return rows.map((row) => this.mapCustomerMemoryRow(row));
  }

  public async reviewCustomerPortalMemory(
    portalCaller: V1CustomerPortalCallerContext,
    memoryId: string,
    input: { readonly action: 'confirm' | 'revoke'; readonly expiresAt?: string | null },
  ): Promise<V1CustomerMemoryRecord> {
    if (!portalCaller.emailVerified || !portalCaller.firebaseUid || !portalCaller.portalAccountId) {
      throw new V1AuthError(403, 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED', 'برای تغییر تأیید حافظه، ورود تأییدشده به حساب مشتری الزامی است.');
    }
    if (input.expiresAt !== undefined && input.expiresAt !== null) {
      const expiresAtMs = Date.parse(input.expiresAt);
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        throw new V1AuthError(400, 'CUSTOMER_MEMORY_EXPIRY_INVALID', 'زمان انقضای حافظه باید در آینده باشد.');
      }
    }
    await this.restRequest<any>('rpc/radmux_customer_confirm_memory', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        p_tenant_id: portalCaller.tenantId,
        p_customer_id: portalCaller.customerId,
        p_memory_id: memoryId,
        p_portal_account_id: portalCaller.portalAccountId,
        p_firebase_uid: portalCaller.firebaseUid,
        p_action: input.action,
        p_expires_at: input.action === 'confirm' ? input.expiresAt ?? null : null,
      }),
    });
    const rows = await this.restRequest<any[]>(
      `customer_memory_review_queue?id=eq.${encodeURIComponent(memoryId)}&tenant_id=eq.${encodeURIComponent(portalCaller.tenantId)}&customer_id=eq.${encodeURIComponent(portalCaller.customerId)}&select=*&limit=1`,
      { preferServiceRole: true },
    );
    if (!rows[0]) {
      throw new V1AuthError(502, 'CUSTOMER_MEMORY_READBACK_FAILED', 'ثبت تأیید حافظه انجام شد اما بازخوانی امن آن تأیید نشد.');
    }
    return this.mapCustomerMemoryRow(rows[0]);
  }

  public async createCustomer(
    caller: V1CallerContext,
    input: Parameters<V1DomainRepository['createCustomer']>[1],
  ): Promise<V1CustomerRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const fullName = (input.fullName ?? '').trim();
    const phone = (input.phone ?? '').trim();
    if (!fullName) {
      throw new V1AuthError(
        400,
        'INVALID_CUSTOMER_INPUT',
        'نام کامل مشتری الزامی است؛ شماره تماس اختیاری است.',
      );
    }

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const rows = await this.restRequest<any[]>('customers', {
      method: 'POST',
      caller,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id,
        tenant_id: caller.tenantId,
        external_ref: `CRM-${id.slice(0, 6).toUpperCase()}`,
        full_name: fullName,
        company_name: (input.companyName ?? '').trim() || null,
        phone: phone || null,
        email: (input.email ?? '').trim() || null,
        city: (input.city ?? '').trim(),
        segment: input.segment ?? 'general',
        lead_stage: input.leadStage ?? 'new_lead',
        interested_product: (input.interestedProduct ?? '').trim() || 'استعلام عمومی محصولات',
        tags: input.tags && input.tags.length > 0 ? [...input.tags] : ['ثبت جدید'],
        notes_summary: (input.notesSummary ?? '').trim(),
        last_interaction_at: nowIso,
      }),
    });
    const mapped = this.mapCustomerRow(rows[0]);
    await this.enqueueWebhookOutboxEvent({
      tenantId: caller.tenantId,
      eventId: `customer.created:${mapped.id}`,
      eventType: 'customer.created',
      payload: { customerId: mapped.id, segment: mapped.segment, leadStage: mapped.leadStage },
    });
    return mapped;
  }

  public async updateCustomer(
    caller: V1CallerContext,
    customerId: string,
    patch: Parameters<V1DomainRepository['updateCustomer']>[2],
  ): Promise<V1CustomerRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    await this.getCustomerById(caller, customerId);

    const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.fullName !== undefined) dbPatch.full_name = patch.fullName.trim();
    if (patch.companyName !== undefined) dbPatch.company_name = patch.companyName.trim();
    if (patch.phone !== undefined) dbPatch.phone = patch.phone.trim();
    if (patch.email !== undefined) dbPatch.email = patch.email.trim();
    if (patch.city !== undefined) dbPatch.city = patch.city.trim();
    if (patch.segment !== undefined) dbPatch.segment = patch.segment;
    if (patch.leadStage !== undefined) dbPatch.lead_stage = patch.leadStage;
    if (patch.interestedProduct !== undefined)
      dbPatch.interested_product = patch.interestedProduct.trim();
    if (patch.tags !== undefined) dbPatch.tags = [...patch.tags];
    if (patch.notesSummary !== undefined) dbPatch.notes_summary = patch.notesSummary.trim();

    const rows = await this.restRequest<any[]>(
      `customers?id=eq.${encodeURIComponent(customerId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify(dbPatch),
      },
    );
    if (!rows[0]) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    }
    return this.mapCustomerRow(rows[0]);
  }

  public async listConversations(caller: V1CallerContext): Promise<V1ConversationRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const convRows = await this.restRequest<any[]>(
      `conversations?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=*&order=last_message_at.desc`,
      { caller },
    );
    const msgRows = await this.restRequest<any[]>(
      `messages?tenant_id=eq.${caller.tenantId}&select=*&order=created_at.asc`,
      { caller },
    );
    const msgsByConv = new Map<string, V1MessageRecord[]>();
    for (const m of msgRows) {
      const mapped = this.mapMessageRow(m);
      const list = msgsByConv.get(mapped.conversationId) ?? [];
      list.push(mapped);
      msgsByConv.set(mapped.conversationId, list);
    }
    return convRows.map((c) => this.mapConversationRow(c, msgsByConv.get(c.id) ?? []));
  }

  private async getConversationByIdInternal(
    tenantId: string,
    conversationId: string,
    caller?: V1CallerContext,
    preferServiceRole = false,
  ): Promise<V1ConversationRecord | null> {
    const convRows = await this.restRequest<any[]>(
      `conversations?id=eq.${encodeURIComponent(conversationId)}&deleted_at=is.null&select=*&limit=1`,
      { caller, preferServiceRole },
    );
    const row = convRows[0];
    if (!row) return null;
    if (row.tenant_id !== tenantId) {
      throw new V1AuthError(403, 'CROSS_TENANT_ACCESS_DENIED', 'دسترسی به گفتگوی مستأجر دیگر مجاز نیست.');
    }
    const msgRows = await this.restRequest<any[]>(
      `messages?conversation_id=eq.${encodeURIComponent(conversationId)}&tenant_id=eq.${tenantId}&select=*&order=created_at.asc`,
      { caller, preferServiceRole },
    );
    return this.mapConversationRow(
      row,
      msgRows.map((m) => this.mapMessageRow(m)),
    );
  }

  public async createConversation(
    caller: V1CallerContext,
    input: Parameters<V1DomainRepository['createConversation']>[1],
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);

    const linkedCustomer = input.customerId
      ? await this.getCustomerById(caller, input.customerId)
      : null;
    const customerName = (linkedCustomer?.fullName ?? input.customerName ?? '').trim();
    const subject = (input.subject ?? '').trim();
    if (!customerName || !subject) {
      throw new V1AuthError(400, 'INVALID_CONVERSATION_INPUT', 'نام مشتری و موضوع گفتگو الزامی است.');
    }

    const convRequestHash = this.computeQuotaRequestHash('ai_runs', 1, {
      op: 'createConversation',
      customerId: linkedCustomer?.id ?? null,
      customerName,
      subject,
      channel: input.channel ?? 'web_chat',
      initialMessage: (input.initialMessage ?? subject).trim(),
    });
    const quotaRes = await this.reserveTenantQuota(
      caller,
      'ai_runs',
      1,
      input.idempotencyKey,
      300,
      { requestHash: convRequestHash },
    );

    const nowIso = new Date().toISOString();
    const convId = randomUUID();
    const initialBody = (input.initialMessage ?? subject).trim();

    try {
      await this.restRequest<any[]>('conversations', {
        method: 'POST',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          id: convId,
          tenant_id: caller.tenantId,
          customer_id: linkedCustomer?.id ?? null,
          customer_name: customerName,
          customer_company: (linkedCustomer?.companyName ?? input.customerCompany ?? '').trim() || 'مشتری',
          customer_phone: (linkedCustomer?.phone ?? input.customerPhone ?? '').trim() || '—',
          subject,
          channel: input.channel ?? 'web_chat',
          status: 'ai_handling',
          priority: input.priority ?? 'medium',
          assigned_agent_name: 'دستیار هوشمند رادموکس',
          ai_handled: true,
          ai_confidence: 0,
          handoff_reason: null,
          unread_count: 0,
          tags: ['گفتگوی جدید'],
          last_message_preview: initialBody.slice(0, 120),
          last_message_at: nowIso,
        }),
      });

      await this.restRequest<any[]>('messages', {
        method: 'POST',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          conversation_id: convId,
          sender_type: 'customer',
          sender_name: customerName,
          body: initialBody,
          is_internal_note: false,
          confidence: null,
          citations: [],
        }),
      });

      await this.enqueueWebhookOutboxEvent({
        tenantId: caller.tenantId,
        eventId: `conversation.created:${convId}`,
        eventType: 'conversation.created',
        payload: { conversationId: convId, channel: input.channel ?? 'web_chat', priority: input.priority ?? 'medium' },
      });

      if (input.autoAiReply !== false) {
        const aiTurn = await this.runAiAssistantQueryInternal(
          caller,
          {
            queryText: initialBody,
            conversationId: convId,
            customerName,
          },
          true,
        );
        await this.settleTenantQuota(caller, quotaRes.reservationId, 1);
        const conv = (await this.getConversationByIdInternal(caller.tenantId, convId, caller))!;
        return { conversation: conv, aiTurn };
      }

      await this.releaseTenantQuota(caller, quotaRes.reservationId, 'auto_ai_reply_disabled');
      const conv = (await this.getConversationByIdInternal(caller.tenantId, convId, caller))!;
      return { conversation: conv };
    } catch (err) {
      await this.releaseTenantQuota(caller, quotaRes.reservationId, 'conversation_creation_failed');
      throw err;
    }
  }

  public async appendConversationMessage(
    caller: V1CallerContext,
    conversationId: string,
    input: Parameters<V1DomainRepository['appendConversationMessage']>[2],
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const preferServiceRole = caller.appUserId === 'widget-public-gateway' || caller.appUserId === 'portal-public-gateway';
    const existing = await this.getConversationByIdInternal(
      caller.tenantId,
      conversationId,
      caller,
      preferServiceRole,
    );
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }

    const cleanBody = (input.body ?? '').trim();
    if (!cleanBody) {
      throw new V1AuthError(400, 'EMPTY_MESSAGE_BODY', 'متن پیام نمی‌تواند خالی باشد.');
    }

    if (input.senderType === 'customer' && !input.isInternalNote) {
      await this.enforceQuotaIfConfigured(caller, 'messages');
    }

    const nowIso = new Date().toISOString();
    const isInternalNote = Boolean(input.isInternalNote || input.senderType === 'system_note');
    const insertedMsgs = await this.restRequest<any[]>('messages', {
      method: 'POST',
      caller,
      preferServiceRole,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id: randomUUID(),
        tenant_id: caller.tenantId,
        conversation_id: conversationId,
        sender_type: isInternalNote ? 'system_note' : input.senderType,
        sender_name:
          input.senderName?.trim() ||
          (input.senderType === 'customer' ? existing.customerName : caller.displayName),
        body: cleanBody,
        is_internal_note: isInternalNote,
        confidence: null,
        citations: [],
      }),
    });

    if (isInternalNote) {
      await this.restRequest<any[]>('conversation_notes', {
        method: 'POST',
        caller,
        preferServiceRole,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          conversation_id: conversationId,
          author_name: input.senderName?.trim() || caller.displayName,
          body: cleanBody,
        }),
      });
    }

    const nextStatus: V1ConversationStatus =
      input.senderType === 'human_agent' && !isInternalNote ? 'human_assigned' : existing.status;

    await this.restRequest<any[]>(
      `conversations?id=eq.${encodeURIComponent(conversationId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        preferServiceRole,
        body: JSON.stringify({
          status: nextStatus,
          ai_handled:
            input.senderType === 'human_agent' && !isInternalNote ? false : existing.aiHandled,
          assigned_agent_name:
            input.senderType === 'human_agent' && !isInternalNote
              ? caller.displayName
              : existing.assignedAgentName,
          last_message_preview: isInternalNote
            ? existing.lastMessagePreview
            : cleanBody.slice(0, 120),
          last_message_at: nowIso,
          updated_at: nowIso,
        }),
      },
    );

    const addedMessage = this.mapMessageRow(insertedMsgs[0]);

    if (input.senderType === 'human_agent' && !isInternalNote && existing.customerId) {
      await this.recordNotification({
        tenantId: caller.tenantId,
        recipientScope: 'customer',
        recipientCustomerId: existing.customerId,
        category: 'human_reply',
        severity: 'info',
        title: `پاسخ کارشناس: ${existing.subject}`,
        body: cleanBody.slice(0, 140),
        referenceType: 'conversation',
        referenceId: conversationId,
      });
    }

    if (input.senderType === 'customer' && input.triggerAiReply !== false && !isInternalNote) {
      const aiTurn = await this.runAiAssistantQuery(caller, {
        queryText: cleanBody,
        conversationId,
        customerName: existing.customerName,
      });
      const latest = (await this.getConversationByIdInternal(
        caller.tenantId,
        conversationId,
        caller,
        preferServiceRole,
      ))!;
      return { conversation: latest, addedMessage, aiTurn };
    }

    const latest = (await this.getConversationByIdInternal(
      caller.tenantId,
      conversationId,
      caller,
      preferServiceRole,
    ))!;
    return { conversation: latest, addedMessage };
  }

  public async updateConversationStatus(
    caller: V1CallerContext,
    conversationId: string,
    patch: Parameters<V1DomainRepository['updateConversationStatus']>[2],
  ): Promise<V1ConversationRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = await this.getConversationByIdInternal(caller.tenantId, conversationId, caller);
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }

    await this.restRequest<any[]>(
      `conversations?id=eq.${encodeURIComponent(conversationId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        body: JSON.stringify({
          status: patch.status ?? existing.status,
          assigned_agent_name: patch.assignedAgentName?.trim() || existing.assignedAgentName,
          handoff_reason:
            patch.handoffReason !== undefined ? patch.handoffReason : existing.handoffReason,
          priority: patch.priority ?? existing.priority,
          ai_handled:
            patch.status === 'human_assigned' || patch.status === 'handoff_pending'
              ? false
              : patch.status === 'ai_handling'
                ? true
                : existing.aiHandled,
          updated_at: new Date().toISOString(),
        }),
      },
    );

    if (patch.assignedAgentName) {
      await this.restRequest<any[]>('conversation_assignments', {
        method: 'POST',
        caller,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          conversation_id: conversationId,
          assigned_to_name: patch.assignedAgentName.trim(),
          reason: patch.handoffReason ?? 'تخصیص اپراتور',
        }),
      });
    }

    return (await this.getConversationByIdInternal(caller.tenantId, conversationId, caller))!;
  }

  public async listTickets(caller: V1CallerContext): Promise<V1TicketRecord[]> {
    assertCallerPermission(caller, 'tickets.read', caller.tenantId);
    const ticketRows = await this.restRequest<any[]>(
      `tickets?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=*&order=updated_at.desc`,
      { caller },
    );
    const eventRows = await this.restRequest<any[]>(
      `ticket_events?tenant_id=eq.${caller.tenantId}&select=*&order=created_at.asc`,
      { caller },
    );
    const eventsByTicket = new Map<string, V1TicketEventRecord[]>();
    for (const ev of eventRows) {
      const mapped: V1TicketEventRecord = {
        id: ev.id,
        tenantId: ev.tenant_id,
        ticketId: ev.ticket_id,
        actorName: ev.actor_name,
        eventType: ev.event_type,
        fromStatus: ev.from_status ?? undefined,
        toStatus: ev.to_status ?? undefined,
        commentBody: ev.comment_body ?? undefined,
        createdAt: ev.created_at,
      };
      const arr = eventsByTicket.get(ev.ticket_id) ?? [];
      arr.push(mapped);
      eventsByTicket.set(ev.ticket_id, arr);
    }
    return ticketRows.map((t) => this.mapTicketRow(t, eventsByTicket.get(t.id) ?? []));
  }

  public async createTicket(
    caller: V1CallerContext,
    input: Parameters<V1DomainRepository['createTicket']>[1],
  ): Promise<V1TicketRecord> {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    const title = (input.title ?? '').trim();
    const customerName = (input.customerName ?? '').trim();
    if (!title || !customerName) {
      throw new V1AuthError(400, 'INVALID_TICKET_INPUT', 'عنوان تیکت و نام مشتری الزامی است.');
    }

    const preferServiceRole =
      caller.appUserId === 'widget-public-gateway' ||
      caller.appUserId === 'portal-public-gateway';
    const ticketId = randomUUID();
    const ticketCode = createTicketCode({ suffixMinimum: 1000, suffixRange: 8999 });
    const nowIso = new Date().toISOString();

    const rows = await this.restRequest<any[]>('tickets', {
      method: 'POST',
      caller,
      preferServiceRole,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id: ticketId,
        tenant_id: caller.tenantId,
        ticket_code: ticketCode,
        title,
        description: (input.description ?? '').trim(),
        category: input.category ?? 'general_inquiry',
        priority: input.priority ?? 'medium',
        status: 'open',
        customer_id: input.customerId ?? null,
        customer_name: customerName,
        linked_conversation_id: input.linkedConversationId ?? null,
        assignee_name: (input.assigneeName ?? '').trim() || 'صف پشتیبانی فنی و فروش',
        sla_due_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      }),
    });

    const eventRows = await this.restRequest<any[]>('ticket_events', {
      method: 'POST',
      caller,
      preferServiceRole,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id: randomUUID(),
        tenant_id: caller.tenantId,
        ticket_id: ticketId,
        actor_name: caller.displayName,
        event_type: 'created',
        to_status: 'open',
        comment_body: (input.description ?? '').trim() || 'ثبت تیکت جدید در سامانه',
        created_at: nowIso,
      }),
    });

    const ev = eventRows[0];
    const mappedTicket = this.mapTicketRow(
      rows[0],
      ev
        ? [
            {
              id: ev.id,
              tenantId: ev.tenant_id,
              ticketId: ev.ticket_id,
              actorName: ev.actor_name,
              eventType: ev.event_type,
              toStatus: ev.to_status,
              commentBody: ev.comment_body,
              createdAt: ev.created_at,
            },
          ]
        : [],
    );
    await this.enqueueWebhookOutboxEvent({
      tenantId: caller.tenantId,
      eventId: `ticket.created:${mappedTicket.id}`,
      eventType: 'ticket.created',
      payload: {
        ticketId: mappedTicket.id,
        ticketCode: mappedTicket.ticketCode,
        category: mappedTicket.category,
        priority: mappedTicket.priority,
        status: mappedTicket.status,
      },
    });
    return mappedTicket;
  }

  public async updateTicket(
    caller: V1CallerContext,
    ticketId: string,
    patch: Parameters<V1DomainRepository['updateTicket']>[2],
  ): Promise<V1TicketRecord> {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `tickets?id=eq.${encodeURIComponent(ticketId)}&deleted_at=is.null&select=*&limit=1`,
      { caller },
    );
    const existing = rows[0];
    if (!existing) {
      throw new V1AuthError(404, 'TICKET_NOT_FOUND', 'تیکت مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenant_id);

    const nowIso = new Date().toISOString();
    await this.restRequest<any[]>(
      `tickets?id=eq.${encodeURIComponent(ticketId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        body: JSON.stringify({
          status: patch.status ?? existing.status,
          priority: patch.priority ?? existing.priority,
          assignee_name: patch.assigneeName?.trim() || existing.assignee_name,
          resolution_summary:
            patch.resolutionSummary !== undefined
              ? patch.resolutionSummary.trim()
              : existing.resolution_summary,
          updated_at: nowIso,
        }),
      },
    );

    if (patch.status && patch.status !== existing.status) {
      await this.restRequest<any[]>('ticket_events', {
        method: 'POST',
        caller,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          ticket_id: ticketId,
          actor_name: caller.displayName,
          event_type: patch.status === 'resolved' ? 'resolved' : 'status_changed',
          from_status: existing.status,
          to_status: patch.status,
          comment_body: patch.commentBody?.trim() || `تغییر وضعیت به ${patch.status}`,
        }),
      });
    } else if (patch.commentBody?.trim()) {
      await this.restRequest<any[]>('ticket_events', {
        method: 'POST',
        caller,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          ticket_id: ticketId,
          actor_name: caller.displayName,
          event_type:
            patch.commentVisibility === 'public' ? 'customer_reply' : 'internal_comment',
          comment_body: patch.commentBody.trim(),
        }),
      });
    }

    if (
      existing.customer_id &&
      (patch.commentVisibility === 'public' || (patch.status && patch.status !== existing.status))
    ) {
      await this.recordNotification({
        tenantId: caller.tenantId,
        recipientScope: 'customer',
        recipientCustomerId: existing.customer_id,
        category: 'ticket_update',
        severity: 'info',
        title: `به‌روزرسانی تیکت ${existing.ticket_code}`,
        body: patch.commentBody?.trim() || `وضعیت تیکت به ${patch.status ?? existing.status} تغییر یافت.`,
        referenceType: 'ticket',
        referenceId: ticketId,
      });
    }

    const updatedRows = await this.restRequest<any[]>(
      `tickets?id=eq.${encodeURIComponent(ticketId)}&tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller },
    );
    const eventRows = await this.restRequest<any[]>(
      `ticket_events?ticket_id=eq.${encodeURIComponent(ticketId)}&tenant_id=eq.${caller.tenantId}&select=*&order=created_at.asc`,
      { caller },
    );
    const updatedTicket = this.mapTicketRow(
      updatedRows[0],
      eventRows.map((ev) => ({
        id: ev.id,
        tenantId: ev.tenant_id,
        ticketId: ev.ticket_id,
        actorName: ev.actor_name,
        eventType: ev.event_type,
        fromStatus: ev.from_status ?? undefined,
        toStatus: ev.to_status ?? undefined,
        commentBody: ev.comment_body ?? undefined,
        createdAt: ev.created_at,
      })),
    );
    await this.enqueueWebhookOutboxEvent({
      tenantId: caller.tenantId,
      eventId: `ticket.updated:${updatedTicket.id}:${updatedTicket.updatedAt}`,
      eventType: 'ticket.updated',
      payload: {
        ticketId: updatedTicket.id,
        ticketCode: updatedTicket.ticketCode,
        status: updatedTicket.status,
        priority: updatedTicket.priority,
      },
    });
    return updatedTicket;
  }

  public async listKnowledgeDocuments(
    caller: V1CallerContext,
  ): Promise<V1KnowledgeDocumentRecord[]> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `knowledge_documents?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=*&order=updated_at.desc`,
      { caller },
    );
    return rows.map((r) => this.mapDocumentRow(r));
  }

  public async ingestKnowledgeDocument(
    caller: V1CallerContext,
    input: Omit<DocumentIngestionInput, 'tenantId'>,
  ): Promise<DocumentIngestionResult> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);

    const quotaRes = await this.reserveTenantQuota(caller, 'knowledge_docs', 1);

    try {
      const existingDocs = await this.listKnowledgeDocuments(caller);
      const existingChunkRows = await this.restRequest<any[]>(
        `knowledge_chunks?tenant_id=eq.${caller.tenantId}&select=*`,
        { caller },
      );
      const existingChunks = existingChunkRows.map((c) => this.mapChunkRow(c));

      let pipelineResult: DocumentIngestionResult;
      try {
        pipelineResult = await runDocumentIngestionPipeline(
          {
            ...input,
            tenantId: caller.tenantId,
            embedAdapter: input.embedAdapter ?? this.embedAdapter,
            storageUploader:
              input.storageUploader ?? ((p) => this.uploadBinaryToStorage(p)),
          },
          existingDocs,
          existingChunks,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'خطا در پردازش سند';
        if (msg.includes('ERR_STORAGE_UPLOAD_FAILED')) {
          throw new V1AuthError(502, 'STORAGE_UPLOAD_FAILED', msg);
        }
        throw new V1AuthError(400, 'INGESTION_VALIDATION_FAILED', msg);
      }

      if (pipelineResult.deduplicated) {
        await this.releaseTenantQuota(caller, quotaRes.reservationId, 'deduplicated');
        return pipelineResult;
      }

      const docUuid = randomUUID();
    const doc = pipelineResult.document;
    await this.restRequest<any[]>('knowledge_documents', {
      method: 'POST',
      caller,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id: docUuid,
        tenant_id: caller.tenantId,
        code: doc.code,
        title: doc.title,
        category: doc.category,
        file_type: doc.fileType,
        file_size_bytes: doc.fileSizeBytes,
        storage_path: doc.storagePath,
        version: doc.version,
        status: doc.status,
        approval_state: doc.approvalState,
        checksum_sha256: doc.checksumSha256,
        normalized_content: doc.normalizedContent,
        summary: doc.summary,
        chunk_count: doc.chunkCount,
        embedding_provider: doc.embeddingProvider,
        embedding_model: doc.embeddingModel,
        embedding_dimension: doc.embeddingDimension,
        semantic_embedding_model: doc.semanticEmbeddingModel ?? null,
        semantic_embedding_dimension: doc.semanticEmbeddingDimension ?? null,
        semantic_embedding_count: doc.semanticEmbeddingCount ?? 0,
        authoritative_for: [...doc.authoritativeFor],
      }),
    });

    await this.restRequest<any[]>('knowledge_document_versions', {
      method: 'POST',
      caller,
      body: JSON.stringify({
        id: randomUUID(),
        tenant_id: caller.tenantId,
        document_id: docUuid,
        version: doc.version,
        checksum_sha256: doc.checksumSha256,
        chunk_count: doc.chunkCount,
      }),
    });

    const jobUuid = randomUUID();
    await this.restRequest<any[]>('knowledge_processing_jobs', {
      method: 'POST',
      caller,
      body: JSON.stringify({
        id: jobUuid,
        tenant_id: caller.tenantId,
        document_id: docUuid,
        stage: 'completed',
        status: 'completed',
        chunks_processed: pipelineResult.chunks.length,
        embedding_model: doc.embeddingModel,
        completed_at: new Date().toISOString(),
      }),
    });

    const chunkPayloads = pipelineResult.chunks.map((c) => ({
      id: randomUUID(),
      tenant_id: caller.tenantId,
      document_id: docUuid,
      document_code: c.documentCode,
      document_title: c.documentTitle,
      document_version: c.documentVersion,
      chunk_index: c.chunkIndex,
      heading_context: c.headingContext,
      content: c.content,
      normalized_content: c.normalizedContent,
      token_estimate: c.tokenEstimate,
      checksum_sha256: c.checksumSha256,
      embedding: formatPgVector(c.embedding),
      semantic_embedding: c.semanticEmbedding ? formatPgVector(c.semanticEmbedding) : null,
      semantic_embedding_model: c.semanticEmbedding ? 'gemini-embedding-2' : null,
      semantic_embedding_dimension: c.semanticEmbedding ? 1536 : null,
      embedding_provider: c.embeddingProvider,
      embedding_model: c.embeddingModel,
      embedding_dimension: c.embeddingDimension,
      metadata: c.metadata ?? {},
    }));

    const insertedChunkRows =
      chunkPayloads.length > 0
        ? await this.restRequest<any[]>('knowledge_chunks', {
            method: 'POST',
            caller,
            extraHeaders: { Prefer: 'return=representation' },
            body: JSON.stringify(chunkPayloads),
          })
        : [];

    const semanticEmbeddingCount = pipelineResult.chunks.filter(
      (chunk) => chunk.semanticEmbedding?.length === GEMINI_EMBEDDING_DIMENSION,
    ).length;
    if (semanticEmbeddingCount > 0) {
      await this.restRequest<any[]>('usage_records', {
        method: 'POST',
        caller,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          usage_type: 'knowledge_embedding',
          model_name: 'gemini-embedding-2',
          units_consumed: semanticEmbeddingCount,
          reference_id: docUuid,
        }),
      });
    }

      await this.settleTenantQuota(caller, quotaRes.reservationId, 1);

      return {
        ...pipelineResult,
        document: { ...doc, id: docUuid },
        chunks: insertedChunkRows.map((r) => this.mapChunkRow(r)),
      };
    } catch (err) {
      await this.releaseTenantQuota(caller, quotaRes.reservationId, 'knowledge_ingestion_failed');
      throw err;
    }
  }

  public async updateKnowledgeDocumentState(
    caller: V1CallerContext,
    documentId: string,
    patch: Parameters<V1DomainRepository['updateKnowledgeDocumentState']>[2],
  ): Promise<V1KnowledgeDocumentRecord> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const existingRows = await this.restRequest<any[]>(
      `knowledge_documents?id=eq.${encodeURIComponent(documentId)}&deleted_at=is.null&select=*&limit=1`,
      { caller },
    );
    const existing = existingRows[0];
    if (!existing) {
      throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenant_id);

    const targetStatus = patch.status ?? existing.status;
    const targetApprovalState = patch.approvalState ?? existing.approval_state;
    const isPublishing = targetStatus === 'published' && targetApprovalState === 'published';

    // Reconcile chunk metadata on every explicit publish operation, including
    // already-Published legacy documents whose chunks may still lack eligibility.
    // Fail closed: if any RLS-filtered PATCH returns zero rows, retrieval remains gated.
    if (isPublishing) {
      const expectedChunkCount = Number(existing.chunk_count ?? 0);
      if (!Number.isSafeInteger(expectedChunkCount) || expectedChunkCount < 1) {
        throw new V1AuthError(
          503,
          'KNOWLEDGE_PUBLICATION_PERSISTENCE_FAILED',
          'سند فاقد قطعات دانش معتبر است و منتشر نشد.',
        );
      }

      const chunkRows: any[] = [];
      const pageSize = 250;
      for (let offset = 0; offset < expectedChunkCount; offset += pageSize) {
        const limit = Math.min(pageSize, expectedChunkCount - offset);
        const page = await this.restRequest<any[]>(
          `knowledge_chunks?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&document_id=eq.${encodeURIComponent(documentId)}&select=id,content,metadata&order=chunk_index.asc&offset=${offset}&limit=${limit}`,
          { caller },
        );
        if (!Array.isArray(page)) {
          throw new V1AuthError(
            503,
            'KNOWLEDGE_PUBLICATION_PERSISTENCE_FAILED',
            'خواندن کامل قطعات دانش برای انتشار تأیید نشد.',
          );
        }
        chunkRows.push(...page);
      }

      const chunkIds = chunkRows.map((chunk) => String(chunk.id ?? ''));
      if (
        chunkRows.length !== expectedChunkCount ||
        chunkIds.some((id) => !id) ||
        new Set(chunkIds).size !== expectedChunkCount
      ) {
        throw new V1AuthError(
          503,
          'KNOWLEDGE_PUBLICATION_PERSISTENCE_FAILED',
          'تعداد یا شناسه قطعات دانش با سند تطبیق ندارد؛ انتشار انجام نشد.',
        );
      }

      const authorizedAt = new Date().toISOString();
      const publishableRows = chunkRows
        .map((chunk) => ({
          id: String(chunk.id),
          metadata: approveKnowledgeChunkMetadata(
            chunk.metadata && typeof chunk.metadata === 'object' && !Array.isArray(chunk.metadata)
              ? chunk.metadata
              : {},
            String(chunk.content ?? ''),
            authorizedAt,
          ),
        }))
        .filter((chunk): chunk is { id: string; metadata: Readonly<Record<string, unknown>> } => chunk.metadata !== null);

      // Bound concurrency and require one returned row per chunk. A successful HTTP
      // status with an empty PostgREST representation can mean RLS filtered the write.
      for (let offset = 0; offset < publishableRows.length; offset += 12) {
        const batch = publishableRows.slice(offset, offset + 12);
        await Promise.all(batch.map(async (chunk) => {
          const updatedRows = await this.restRequest<any[]>(
            `knowledge_chunks?id=eq.${encodeURIComponent(chunk.id)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&document_id=eq.${encodeURIComponent(documentId)}`,
            {
              method: 'PATCH',
              caller,
              extraHeaders: { Prefer: 'return=representation' },
              body: JSON.stringify({ metadata: chunk.metadata }),
            },
          );
          if (updatedRows.length !== 1 || String(updatedRows[0]?.id ?? '') !== chunk.id) {
            throw new V1AuthError(
              503,
              'KNOWLEDGE_PUBLICATION_PERSISTENCE_FAILED',
              'ذخیره مجوز انتشار همه قطعات دانش تأیید نشد؛ سند منتشر نشد.',
            );
          }
        }));
      }
    }

    const rows = await this.restRequest<any[]>(
      `knowledge_documents?id=eq.${encodeURIComponent(documentId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          status: targetStatus,
          approval_state: targetApprovalState,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    if (rows.length !== 1 || String(rows[0]?.id ?? '') !== documentId) {
      throw new V1AuthError(
        503,
        'KNOWLEDGE_PUBLICATION_PERSISTENCE_FAILED',
        'تغییر وضعیت سند در پایگاه داده تأیید نشد.',
      );
    }
    return this.mapDocumentRow(rows[0]);
  }
  public async reindexKnowledgeDocumentEmbeddings(
    caller: V1CallerContext,
    documentId: string,
    offset = 0,
    batchSize = 8,
  ): Promise<V1KnowledgeReindexProgress> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const cursor = Math.max(0, Math.floor(offset));
    const limit = Math.max(1, Math.min(16, Math.floor(batchSize)));
    const documentRows = await this.restRequest<any[]>(
      `knowledge_documents?id=eq.${encodeURIComponent(documentId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&deleted_at=is.null&select=id,title&limit=1`,
      { caller },
    );
    if (!documentRows[0]) {
      throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند مورد نظر در این فضای کاری یافت نشد.');
    }

    const chunkRows = await this.restRequest<any[]>(
      `knowledge_chunks?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&document_id=eq.${encodeURIComponent(documentId)}&chunk_index=gte.${cursor}&semantic_embedding=is.null&select=id,normalized_content,chunk_index,heading_context&order=chunk_index.asc&limit=${limit}`,
      { caller },
    );

    for (let batchIndex = 0; batchIndex < chunkRows.length; batchIndex += 4) {
      const group = chunkRows.slice(batchIndex, batchIndex + 4);
      const embeddedGroup = await Promise.all(
        group.map(async (chunk) => {
          const semantic = await generateConsistentEmbedding({
            normalizedText: String(chunk.normalized_content ?? ''),
            embeddingPurpose: 'document',
            documentTitle: String(documentRows[0]?.title ?? 'none'),
            headingContext: String(chunk.heading_context ?? ''),
            preferredProvider: 'gemini_embedding_2',
            strictProvider: true,
            embedAdapter: this.embedAdapter,
            dimension: GEMINI_EMBEDDING_DIMENSION,
          });
          if (semantic.vector?.length !== GEMINI_EMBEDDING_DIMENSION) {
            throw new V1AuthError(503, 'GEMINI_SEMANTIC_EMBEDDING_UNAVAILABLE', semantic.fallbackReason ?? 'Gemini Embedding 2 is unavailable.');
          }
          return { chunk, vector: semantic.vector };
        }),
      );

      await Promise.all(
        embeddedGroup.map(({ chunk, vector }) =>
          this.restRequest<any[]>(
            `knowledge_chunks?id=eq.${encodeURIComponent(String(chunk.id))}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&document_id=eq.${encodeURIComponent(documentId)}`,
            {
              method: 'PATCH',
              caller,
              preferServiceRole: true,
              extraHeaders: { Prefer: 'return=minimal' },
              body: JSON.stringify({
                semantic_embedding: formatPgVector(vector),
                semantic_embedding_model: 'gemini-embedding-2',
                semantic_embedding_dimension: GEMINI_EMBEDDING_DIMENSION,
              }),
            },
          ),
        ),
      );
    }

    const nextOffset = chunkRows.length > 0
      ? Math.max(...chunkRows.map((row) => Number(row.chunk_index))) + 1
      : cursor;
    const remainingRows = await this.restRequest<any[]>(
      `knowledge_chunks?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&document_id=eq.${encodeURIComponent(documentId)}&semantic_embedding=is.null&select=id&limit=1000`,
      { caller },
    );
    const semanticRows = await this.restRequest<any[]>(
      `knowledge_chunks?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&document_id=eq.${encodeURIComponent(documentId)}&semantic_embedding=not.is.null&select=id&limit=1000`,
      { caller },
    );
    if (chunkRows.length > 0) {
      await this.restRequest<any[]>('usage_records', {
        method: 'POST',
        caller,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          usage_type: 'knowledge_embedding',
          model_name: 'gemini-embedding-2',
          units_consumed: chunkRows.length,
          reference_id: documentId,
        }),
      });
    }
    await this.restRequest<any[]>(
      `knowledge_documents?id=eq.${encodeURIComponent(documentId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}`,
      {
        method: 'PATCH',
        caller,
        preferServiceRole: true,
        extraHeaders: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          semantic_embedding_model: semanticRows.length > 0 ? 'gemini-embedding-2' : null,
          semantic_embedding_dimension: semanticRows.length > 0 ? GEMINI_EMBEDDING_DIMENSION : null,
          semantic_embedding_count: semanticRows.length,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    return {
      documentId,
      processed: chunkRows.length,
      nextOffset,
      remaining: remainingRows.length,
      complete: remainingRows.length === 0,
    };
  }

  public async retrieveKnowledgeForTenant(
    caller: V1CallerContext,
    query: string,
    topK = 4,
  ): Promise<readonly RetrievedChunkMatch[]> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    const preferServiceRole = caller.appUserId === 'widget-public-gateway' || caller.appUserId === 'portal-public-gateway';
    const docRows = await this.restRequest<any[]>(
      `knowledge_documents?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&status=eq.published&approval_state=eq.published&select=*`,
      { caller, preferServiceRole },
    );
    const chunkRows = await this.restRequest<any[]>(
      `knowledge_chunks?tenant_id=eq.${caller.tenantId}&select=*`,
      { caller, preferServiceRole },
    );

    const docs = docRows.map((r) => this.mapDocumentRow(r));
    const chunks = chunkRows.map((c) => this.mapChunkRow(c));

    return retrieveTenantGroundedChunks(
      {
        tenantId: caller.tenantId,
        query,
        topK,
        embedAdapter: this.embedAdapter,
      },
      docs,
      chunks,
    );
  }

  /**
   * Reads the tenant's public-facing assistant persona for a Firebase-verified
   * Customer Portal caller. The portal caller is not an operator and must not
   * be upgraded with workspace permissions just to read server-owned config.
   * This narrow read is safe only after the portal account/session boundary
   * has been verified by the calling API route; the tenant ID is taken from
   * that verified server-side context, never from request JSON.
   */
  private async getAssistantConfigForVerifiedPortalTenant(
    tenantId: string,
  ): Promise<V1AssistantConfigRecord> {
    const rows = await this.restRequest<any[]>(
      `assistant_configurations?tenant_id=eq.${encodeURIComponent(tenantId)}&select=*&limit=1`,
      { preferServiceRole: true },
    );
    if (!rows[0]) {
      throw new V1AuthError(
        404,
        'ASSISTANT_CONFIG_NOT_FOUND',
        'پیکربندی دستیار این کسب‌وکار یافت نشد.',
      );
    }
    return this.mapAssistantConfigRow(rows[0], tenantId);
  }

  public async getAssistantConfig(caller: V1CallerContext): Promise<V1AssistantConfigRecord> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    const preferServiceRole = caller.appUserId === 'widget-public-gateway' || caller.appUserId === 'portal-public-gateway';
    const rows = await this.restRequest<any[]>(
      `assistant_configurations?tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller, preferServiceRole },
    );
    return this.mapAssistantConfigRow(rows[0], caller.tenantId);
  }

  public async updateAssistantConfig(
    caller: V1CallerContext,
    patch: Partial<Omit<V1AssistantConfigRecord, 'tenantId' | 'updatedAt'>> & {
      readonly changeNote?: string;
    },
  ): Promise<V1AssistantConfigRecord> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const existingRows = await this.restRequest<any[]>(
      `assistant_configurations?tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller },
    );
    const { changeNote, ...configPatch } = patch;
    const current = this.mapAssistantConfigRow(existingRows[0], caller.tenantId);
    const merged: V1AssistantConfigRecord = {
      ...current,
      ...configPatch,
      tenantId: caller.tenantId,
      updatedAt: new Date().toISOString(),
    };

    const payload = {
      tenant_id: caller.tenantId,
      assistant_name: merged.assistantName,
      persona_instructions: merged.personaInstructions,
      tone: merged.tone,
      primary_language: merged.primaryLanguage,
      text_model: merged.textModel,
      embedding_model: merged.embeddingModel,
      voice_model: merged.voiceModel,
      confidence_threshold: merged.confidenceThreshold,
      strict_grounding_only: merged.strictGroundingOnly,
      price_disclosure_guardrail: merged.priceDisclosureGuardrail,
      prompt_injection_shield: merged.promptInjectionShield,
      auto_create_ticket_on_handoff: merged.autoCreateTicketOnHandoff,
      fallback_message: merged.fallbackMessage,
      escalation_triggers: [...merged.escalationTriggers],
      updated_at: merged.updatedAt,
    };

    let savedConfig: V1AssistantConfigRecord;
    if (existingRows[0]) {
      const rows = await this.restRequest<any[]>(
        `assistant_configurations?tenant_id=eq.${caller.tenantId}`,
        {
          method: 'PATCH',
          caller,
          extraHeaders: { Prefer: 'return=representation' },
          body: JSON.stringify(payload),
        },
      );
      savedConfig = this.mapAssistantConfigRow(rows[0], caller.tenantId);
    } else {
      const rows = await this.restRequest<any[]>('assistant_configurations', {
        method: 'POST',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({ id: randomUUID(), ...payload }),
      });
      savedConfig = this.mapAssistantConfigRow(rows[0], caller.tenantId);
    }

    const verRows = await this.restRequest<any[]>(
      `assistant_prompt_versions?tenant_id=eq.${caller.tenantId}&select=version_number&order=version_number.desc&limit=1`,
      { caller },
    );
    const nextNum = Number(verRows[0]?.version_number ?? 0) + 1;
    await this.restRequest<any[]>('assistant_prompt_versions', {
      method: 'POST',
      caller,
      body: JSON.stringify({
        id: randomUUID(),
        tenant_id: caller.tenantId,
        version_number: nextNum,
        version_label: `v1.${nextNum - 1}`,
        assistant_name: savedConfig.assistantName,
        persona_instructions: savedConfig.personaInstructions,
        tone: savedConfig.tone,
        confidence_threshold: savedConfig.confidenceThreshold,
        strict_grounding_only: savedConfig.strictGroundingOnly,
        price_disclosure_guardrail: savedConfig.priceDisclosureGuardrail,
        prompt_injection_shield: savedConfig.promptInjectionShield,
        auto_create_ticket_on_handoff: savedConfig.autoCreateTicketOnHandoff,
        fallback_message: savedConfig.fallbackMessage,
        escalation_triggers: [...savedConfig.escalationTriggers],
        change_note:
          (changeNote ?? '').trim() || `به‌روزرسانی پیکربندی دستیار به نسخه v1.${nextNum - 1}`,
        created_by_name: caller.displayName,
      }),
    });

    return savedConfig;
  }

  public async listAssistantPromptVersions(
    caller: V1CallerContext,
  ): Promise<V1AssistantPromptVersionRecord[]> {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `assistant_prompt_versions?tenant_id=eq.${caller.tenantId}&select=*&order=version_number.desc`,
      { caller },
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      versionNumber: Number(r.version_number),
      versionLabel: r.version_label,
      assistantName: r.assistant_name,
      personaInstructions: r.persona_instructions,
      tone: r.tone,
      confidenceThreshold: Number(r.confidence_threshold),
      strictGroundingOnly: Boolean(r.strict_grounding_only),
      priceDisclosureGuardrail: Boolean(r.price_disclosure_guardrail),
      promptInjectionShield: Boolean(r.prompt_injection_shield),
      autoCreateTicketOnHandoff: Boolean(r.auto_create_ticket_on_handoff),
      fallbackMessage: r.fallback_message,
      escalationTriggers: Array.isArray(r.escalation_triggers) ? r.escalation_triggers : [],
      changeNote: r.change_note ?? '',
      createdByName: r.created_by_name ?? 'سیستم',
      createdAt: r.created_at,
    }));
  }

  public async rollbackAssistantPromptVersion(
    caller: V1CallerContext,
    versionIdOrNumber: number | string,
  ): Promise<V1AssistantConfigRecord> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const versions = await this.listAssistantPromptVersions(caller);
    const target = versions.find(
      (v) =>
        v.versionNumber === Number(versionIdOrNumber) ||
        v.id === String(versionIdOrNumber),
    );
    if (!target) {
      throw new V1AuthError(
        404,
        'PROMPT_VERSION_NOT_FOUND',
        `نسخهٔ پرامپت (${versionIdOrNumber}) یافت نشد.`,
      );
    }
    return this.updateAssistantConfig(caller, {
      assistantName: target.assistantName,
      personaInstructions: target.personaInstructions,
      tone: target.tone,
      confidenceThreshold: target.confidenceThreshold,
      strictGroundingOnly: target.strictGroundingOnly,
      priceDisclosureGuardrail: target.priceDisclosureGuardrail,
      promptInjectionShield: target.promptInjectionShield,
      autoCreateTicketOnHandoff: target.autoCreateTicketOnHandoff,
      fallbackMessage: target.fallbackMessage,
      escalationTriggers: target.escalationTriggers,
      changeNote: `بازگشت (Rollback) به نسخه ${target.versionLabel} (#${target.versionNumber})`,
    });
  }

  public async listAiRuns(caller: V1CallerContext): Promise<V1AiRunRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const [rows, evidenceRows] = await Promise.all([
      this.restRequest<any[]>(
        `ai_runs?tenant_id=eq.${caller.tenantId}&select=*&order=created_at.desc&limit=50`,
        { caller },
      ),
      this.restRequest<any[]>(
        `ai_response_evidence?tenant_id=eq.${caller.tenantId}&select=ai_run_id,document_id,chunk_id,source_code,source_title,excerpt,similarity_score`,
        { caller },
      ),
    ]);
    const evidenceByRun = new Map<string, V1CitationItem[]>();
    for (const ev of evidenceRows) {
      const list = evidenceByRun.get(ev.ai_run_id) ?? [];
      list.push({
        sourceCode: ev.source_code,
        sourceTitle: ev.source_title,
        excerpt: ev.excerpt,
        documentId: ev.document_id ?? undefined,
        chunkId: ev.chunk_id ?? undefined,
        similarityScore:
          ev.similarity_score === null || ev.similarity_score === undefined
            ? undefined
            : Number(ev.similarity_score),
      });
      evidenceByRun.set(ev.ai_run_id, list);
    }
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      conversationId: r.conversation_id ?? null,
      queryText: r.query_text,
      normalizedQuery: r.normalized_query,
      modelUsed: r.model_used,
      providerMode: r.provider_mode as V1AiProviderMode,
      providerError: r.provider_error ?? null,
      confidence: r.confidence === null || r.confidence === undefined ? null : Number(r.confidence),
      abstained: Boolean(r.abstained),
      handoffTriggered: Boolean(r.handoff_triggered),
      handoffReason: r.handoff_reason ?? null,
      promptInjectionDetected: Boolean(r.prompt_injection_detected),
      responseText: r.response_text,
      citations: evidenceByRun.get(r.id) ?? [],
      createdTicketId: null,
      latencyMs: Number(r.latency_ms ?? 0),
      inputTokens: Number(r.input_tokens ?? 0),
      outputTokens: Number(r.output_tokens ?? 0),
      createdAt: r.created_at,
    }));
  }

  public async runAiAssistantQuery(
    caller: V1CallerContext,
    input: {
      readonly queryText: string;
      readonly conversationId?: string | null;
      readonly customerName?: string;
      readonly idempotencyKey?: string;
    },
  ): Promise<OrchestrateAiTurnOutput> {
    return this.runAiAssistantQueryInternal(caller, input, false);
  }

  private async loadTrustedCustomerOperationalContext(
    caller: V1CallerContext,
    customerId: string,
    preferServiceRole = false,
  ): Promise<{
    readonly tickets: readonly {
      readonly ticketCode: string;
      readonly title: string;
      readonly category?: string;
      readonly status: string;
      readonly createdAt: string;
      readonly updatedAt: string;
    }[];
    readonly memories: readonly {
      readonly memoryType: 'fact' | 'preference' | 'intent';
      readonly content: string;
      readonly sourceType: string;
      readonly verificationStatus: 'customer_confirmed' | 'staff_verified';
      readonly approvalState: 'approved';
      readonly sensitivity: 'normal';
      readonly isActive: true;
      readonly confidence: number;
      readonly approvedAt: string;
      readonly expiresAt?: string;
    }[];
  }> {
    const scopedCustomerId = encodeURIComponent(customerId);
    const scopedTenantId = encodeURIComponent(caller.tenantId);
    const nowIso = new Date().toISOString();
    const [ticketRows, memoryRows] = await Promise.all([
      this.restRequest<any[]>(
        `tickets?tenant_id=eq.${scopedTenantId}&customer_id=eq.${scopedCustomerId}&deleted_at=is.null&select=id,tenant_id,customer_id,deleted_at,ticket_code,title,category,status,created_at,updated_at&order=updated_at.desc&limit=8`,
        { caller, preferServiceRole },
      ).catch(() => []),
      this.restRequest<any[]>(
        `customer_memory_ai_context?tenant_id=eq.${scopedTenantId}&customer_id=eq.${scopedCustomerId}&is_active=eq.true&or=(expires_at.is.null,expires_at.gt.${encodeURIComponent(nowIso)})&select=tenant_id,customer_id,memory_type,content,confidence,source_conversation_id,source_message_id,source_type,verification_status,approval_state,sensitivity,approved_at,expires_at,is_active&order=updated_at.desc&limit=12`,
        { caller, preferServiceRole },
      ).catch((error) => {
        console.warn('[RADMUX] Approved customer memory context unavailable; failing closed.', {
          reason: error instanceof Error ? error.name : 'unknown',
        });
        return [];
      }),
    ]);

    const tickets = ticketRows
      .filter((row) =>
        row &&
        row.tenant_id === caller.tenantId &&
        row.customer_id === customerId &&
        row.deleted_at == null &&
        typeof row.ticket_code === 'string' &&
        typeof row.status === 'string',
      )
      .map((row) => ({
        ticketCode: String(row.ticket_code).replace(/[<>\u0000-\u001F]/g, ' ').trim().slice(0, 40),
        title: String(row.title ?? '').replace(/[<>\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120),
        category: row.category ? String(row.category).slice(0, 60) : undefined,
        status: String(row.status).slice(0, 40),
        createdAt: String(row.created_at ?? ''),
        updatedAt: String(row.updated_at ?? ''),
      }))
      .slice(0, 8);

    const memories = memoryRows
      .filter((row) =>
        row &&
        row.tenant_id === caller.tenantId &&
        row.customer_id === customerId &&
        row.approval_state === 'approved' &&
        ['customer_confirmed', 'staff_verified'].includes(String(row.verification_status)) &&
        row.sensitivity === 'normal' &&
        row.is_active === true &&
        ['customer_stated', 'staff_entered'].includes(String(row.source_type)) &&
        ['fact', 'preference', 'intent'].includes(String(row.memory_type)) &&
        typeof row.approved_at === 'string' &&
        (!row.expires_at || Date.parse(String(row.expires_at)) > Date.now()),
      )
      .map((row) => ({
        memoryType: row.memory_type as 'fact' | 'preference' | 'intent',
        content: String(row.content ?? '').replace(/[<>\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280),
        sourceConversationId: typeof row.source_conversation_id === 'string' ? row.source_conversation_id : null,
        sourceMessageId: typeof row.source_message_id === 'string' ? row.source_message_id : null,
        sourceType: String(row.source_type),
        verificationStatus: row.verification_status as 'customer_confirmed' | 'staff_verified',
        approvalState: row.approval_state as 'approved',
        sensitivity: row.sensitivity as 'normal',
        isActive: true as const,
        confidence: Math.max(0, Math.min(1, Number(row.confidence ?? 0))),
        approvedAt: String(row.approved_at),
        expiresAt: row.expires_at ? String(row.expires_at) : undefined,
      }))
      .filter((row) => row.content.length > 0)
      .slice(0, 8);

    return { tickets, memories };
  }

  private async runAiAssistantQueryInternal(
    caller: V1CallerContext,
    input: {
      readonly queryText: string;
      readonly conversationId?: string | null;
      readonly customerName?: string;
      readonly idempotencyKey?: string;
    },
    skipQuotaReservation: boolean,
  ): Promise<OrchestrateAiTurnOutput> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const aiRequestHash = this.computeQuotaRequestHash('ai_runs', 1, {
      op: 'runAiAssistantQuery',
      conversationId: input.conversationId ?? null,
      queryText: (input.queryText ?? '').trim(),
    });
    const quotaRes = skipQuotaReservation
      ? { reservationId: null, idempotentReplay: false, reservedAmount: 0, status: 'reserved' }
      : await this.reserveTenantQuota(
          caller,
          'ai_runs',
          1,
          input.idempotencyKey,
          300,
          { requestHash: aiRequestHash },
        );
    const preferServiceRole = caller.appUserId === 'widget-public-gateway' || caller.appUserId === 'portal-public-gateway';

    try {

    const [config, docRows, chunkRows, conversationContext, tenantRows, tenantSettingsRows] = await Promise.all([
      this.getAssistantConfig(caller),
      this.restRequest<any[]>(
        `knowledge_documents?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=*`,
        { caller, preferServiceRole },
      ),
      this.restRequest<any[]>(
        `knowledge_chunks?tenant_id=eq.${caller.tenantId}&select=*`,
        { caller, preferServiceRole },
      ),
      input.conversationId
        ? this.getConversationByIdInternal(
            caller.tenantId,
            input.conversationId,
            caller,
            preferServiceRole,
          )
        : Promise.resolve(null),
      this.restRequest<any[]>(
        `tenants?id=eq.${encodeURIComponent(caller.tenantId)}&select=id,name,slug&limit=1`,
        { caller, preferServiceRole },
      ),
      this.restRequest<any[]>(
        `tenant_settings?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&select=settings_json,updated_at&limit=1`,
        { caller, preferServiceRole },
      ),
    ]);

    if (input.conversationId && !conversationContext) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }

    // CRM identity and customer context are resolved from server-owned, tenant-scoped rows.
    // Never trust customerName from request JSON as an identity source.
    const crmCustomerRows = conversationContext?.customerId
      ? await this.restRequest<any[]>(
          `customers?id=eq.${encodeURIComponent(conversationContext.customerId)}&tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,tenant_id,full_name,company_name,interested_product&limit=1`,
          { caller, preferServiceRole },
        )
      : [];
    const crmCustomer = crmCustomerRows[0]?.tenant_id === caller.tenantId
      ? crmCustomerRows[0]
      : null;
    const customerContext = crmCustomer
      ? {
          name: String(crmCustomer.full_name ?? ''),
          companyName: String(crmCustomer.company_name ?? ''),
          interestedProduct: crmCustomer.interested_product
            ? String(crmCustomer.interested_product)
            : undefined,
          ...(await this.loadTrustedCustomerOperationalContext(
            caller,
            String(crmCustomer.id),
            preferServiceRole,
          )),
        }
      : undefined;
    const tenantRow = tenantRows[0];
    const tenantSettings = tenantSettingsRows[0]?.settings_json ?? {};
    const businessContext = tenantRow
      ? {
          displayNameFa: String(tenantSettings.displayNameFa ?? tenantRow.name ?? ''),
          legalNameFa: String(tenantSettings.legalNameFa ?? ''),
          supportPhone: String(tenantSettings.supportPhone ?? ''),
          supportEmail: String(tenantSettings.supportEmail ?? ''),
          workingHoursFa: String(tenantSettings.workingHoursFa ?? ''),
          primaryDomain: String(tenantSettings.primaryDomain ?? 'localhost'),
        }
      : undefined;

    const result = await executeAiOrchestrationTurn({
      tenantId: caller.tenantId,
      conversationId: input.conversationId ?? null,
      queryText: input.queryText,
      customerName: customerContext?.name,
      customerContext,
      businessContext,
      assistantConfig: config,
      documents: docRows.map((d) => this.mapDocumentRow(d)),
      chunks: chunkRows.map((c) => this.mapChunkRow(c)),
      conversationHistory: (conversationContext?.messages ?? [])
        .filter((message) => !message.isInternalNote && message.senderType !== 'system_note')
        .slice(-12)
        .map((message) => ({
          senderType: message.senderType,
          body: message.body,
        })),
      modelAdapter: this.modelAdapter,
      embedAdapter: this.embedAdapter,
    });

    const aiRunUuid = randomUUID();
    let createdTicketId: string | null = null;

    if (input.conversationId) {
      const conv = await this.getConversationByIdInternal(
        caller.tenantId,
        input.conversationId,
        caller,
        preferServiceRole,
      );
      if (conv) {
        const nowIso = new Date().toISOString();
        await this.restRequest<any[]>('messages', {
          method: 'POST',
          caller,
          preferServiceRole,
          body: JSON.stringify({
            id: randomUUID(),
            tenant_id: caller.tenantId,
            conversation_id: conv.id,
            sender_type: 'ai_assistant',
            sender_name: config.assistantName,
            body: result.responseText,
            is_internal_note: false,
            confidence: result.confidence,
            citations: result.citations,
            created_at: nowIso,
          }),
        });

        await this.restRequest<any[]>(
          `conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${caller.tenantId}`,
          {
            method: 'PATCH',
            caller,
            preferServiceRole,
            body: JSON.stringify({
              status: result.handoffTriggered ? 'handoff_pending' : 'ai_handling',
              ai_handled: !result.handoffTriggered,
              ai_confidence: result.confidence ?? 0,
              handoff_reason: result.handoffReason ?? conv.handoffReason,
              assigned_agent_name: result.handoffTriggered
                ? 'صف ارجاع به کارشناس انسانی'
                : config.assistantName,
              last_message_preview: result.responseText.slice(0, 120),
              last_message_at: nowIso,
              updated_at: nowIso,
            }),
          },
        );

        if (result.handoffTriggered && config.autoCreateTicketOnHandoff) {
          const autoTicket = await this.createTicket(
            {
              ...caller,
              permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
            },
            {
              title: `ارجاع خودکار هوش مصنوعی: ${conv.subject.slice(0, 60)}`,
              description: `علت توقف و ارجاع: ${result.handoffReason}\n\nآخرین پرسش مشتری: ${input.queryText}`,
              category: 'technical_escalation',
              priority: 'urgent',
              customerId: conv.customerId,
              customerName: conv.customerName,
              linkedConversationId: conv.id,
            },
          );
          createdTicketId = autoTicket.id;
        }
      }
    }

    await this.restRequest<any[]>('ai_runs', {
      method: 'POST',
      caller,
      preferServiceRole,
      body: JSON.stringify({
        id: aiRunUuid,
        tenant_id: caller.tenantId,
        conversation_id: input.conversationId ?? null,
        query_text: result.aiRun.queryText,
        normalized_query: result.aiRun.normalizedQuery,
        model_used: result.aiRun.modelUsed,
        provider_mode: result.providerMode,
        confidence: result.confidence,
        abstained: result.abstained,
        handoff_triggered: result.handoffTriggered,
        handoff_reason: result.handoffReason,
        prompt_injection_detected: result.promptInjectionDetected,
        response_text: result.responseText,
        latency_ms: result.aiRun.latencyMs,
        input_tokens: result.aiRun.inputTokens ?? 0,
        output_tokens: result.aiRun.outputTokens ?? 0,
        provider_error: result.providerError,
      }),
    });

    if (result.citations.length > 0) {
      await this.restRequest<any[]>('ai_response_evidence', {
        method: 'POST',
        caller,
        preferServiceRole,
        body: JSON.stringify(
          result.citations.map((cit) => ({
            id: randomUUID(),
            tenant_id: caller.tenantId,
            ai_run_id: aiRunUuid,
            document_id: cit.documentId ?? null,
            chunk_id: cit.chunkId ?? null,
            source_code: cit.sourceCode,
            source_title: cit.sourceTitle,
            excerpt: cit.excerpt,
            similarity_score: cit.similarityScore ?? 0,
          })),
        ),
      });
    }

    if (result.handoffTriggered && input.conversationId) {
      await this.restRequest<any[]>('human_handoffs', {
        method: 'POST',
        caller,
        preferServiceRole,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          conversation_id: input.conversationId,
          ai_run_id: aiRunUuid,
          ticket_id: createdTicketId,
          reason: result.handoffReason ?? 'ارجاع خودکار به کارشناس',
          urgency: 'high',
          status: 'pending',
        }),
      });
      await this.recordNotification({
        tenantId: caller.tenantId,
        recipientScope: 'operator',
        category: 'handoff',
        severity: 'urgent',
        title: `ارجاع فوری گفتگو به کارشناس (${customerContext?.name ?? conversationContext?.customerName ?? 'مشتری'})`,
        body: result.handoffReason ?? 'هوش مصنوعی گفتگو را به کارشناس انسانی ارجاع داد.',
        referenceType: 'conversation',
        referenceId: input.conversationId,
      });
      await this.enqueueWebhookOutboxEvent({
        tenantId: caller.tenantId,
        eventId: `conversation.handoff:${aiRunUuid}`,
        eventType: 'conversation.handoff',
        payload: {
          conversationId: input.conversationId,
          aiRunId: aiRunUuid,
          ticketId: createdTicketId,
          reason: result.handoffReason ?? 'ارجاع خودکار به کارشناس',
        },
      });
      await this.enqueueWebhookOutboxEvent({
        tenantId: caller.tenantId,
        eventId: `handoff.requested:${aiRunUuid}`,
        eventType: 'handoff.requested',
        payload: {
          conversationId: input.conversationId,
          aiRunId: aiRunUuid,
          ticketId: createdTicketId,
          reason: result.handoffReason ?? 'ارجاع خودکار به کارشناس',
        },
      });
    }

    if (result.providerMode === 'gemini_live_api') {
      await this.restRequest<any[]>('usage_records', {
        method: 'POST',
        caller,
        preferServiceRole,
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          usage_type: 'ai_text_generation',
          model_name: result.aiRun.modelUsed,
          units_consumed: Math.max(
            1,
            (result.aiRun.inputTokens ?? 0) + (result.aiRun.outputTokens ?? 0),
          ),
          reference_id: aiRunUuid,
        }),
      });
    }

    await this.settleTenantQuota(caller, quotaRes.reservationId, 1);

    const finalAiRun: V1AiRunRecord = {
      ...result.aiRun,
      id: aiRunUuid,
      createdTicketId,
    };

    return {
      ...result,
      aiRun: finalAiRun,
    };
    } catch (err) {
      await this.releaseTenantQuota(caller, quotaRes.reservationId, 'ai_run_failed');
      throw err;
    }
  }

  public async getWidgetInstallation(caller: V1CallerContext): Promise<V1WidgetInstallationRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `widget_installations?tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller },
    );
    if (rows[0]) {
      return this.mapWidgetInstallationRow(rows[0]);
    }
    throw new V1AuthError(404, 'WIDGET_INSTALLATION_NOT_FOUND', 'پیکربندی ویجت برای این مستأجر یافت نشد.');
  }

  public async updateWidgetInstallation(
    caller: V1CallerContext,
    patch: Parameters<V1DomainRepository['updateWidgetInstallation']>[1],
  ): Promise<V1WidgetInstallationRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const existingRows = await this.restRequest<any[]>(
      `widget_installations?tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller },
    );

    const nowIso = new Date().toISOString();
    if (!existingRows[0]) {
      const rows = await this.restRequest<any[]>('widget_installations', {
        method: 'POST',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          id: randomUUID(),
          tenant_id: caller.tenantId,
          public_widget_key: `wdg_${caller.tenantId.slice(0, 8)}_${randomBytes(4).toString('hex')}`,
          widget_title: patch.widgetTitle?.trim() || 'پشتیبانی آنلاین',
          welcome_message: patch.welcomeMessage?.trim() || 'سلام! چطور می‌توانم کمک کنم؟',
          primary_color: patch.primaryColor ?? '#0F172A',
          accent_color: patch.accentColor ?? '#0284C7',
          position: patch.position ?? 'bottom-left',
          allowed_domains: patch.allowedDomains ? [...patch.allowedDomains] : ['localhost'],
          enable_voice_beta: patch.enableVoiceBeta ?? false,
          enable_proactive_greeting: patch.enableProactiveGreeting ?? true,
          is_active: patch.isActive ?? true,
          updated_at: nowIso,
        }),
      });
      return this.mapWidgetInstallationRow(rows[0]);
    }

    const dbPatch: Record<string, unknown> = { updated_at: nowIso };
    if (patch.widgetTitle !== undefined) dbPatch.widget_title = patch.widgetTitle.trim();
    if (patch.welcomeMessage !== undefined) dbPatch.welcome_message = patch.welcomeMessage.trim();
    if (patch.primaryColor !== undefined) dbPatch.primary_color = patch.primaryColor;
    if (patch.accentColor !== undefined) dbPatch.accent_color = patch.accentColor;
    if (patch.position !== undefined) dbPatch.position = patch.position;
    if (patch.allowedDomains !== undefined) dbPatch.allowed_domains = [...patch.allowedDomains];
    if (patch.enableVoiceBeta !== undefined) dbPatch.enable_voice_beta = patch.enableVoiceBeta;
    if (patch.enableProactiveGreeting !== undefined)
      dbPatch.enable_proactive_greeting = patch.enableProactiveGreeting;
    if (patch.isActive !== undefined) dbPatch.is_active = patch.isActive;

    const rows = await this.restRequest<any[]>(
      `widget_installations?tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify(dbPatch),
      },
    );
    return this.mapWidgetInstallationRow(rows[0]);
  }

  public async getPublicWidgetConfigByKey(input: {
    readonly publicWidgetKey: string;
    readonly originDomain?: string;
  }): Promise<{
    readonly installation: V1PublicWidgetInstallationDto;
    readonly allowedDomains: readonly string[];
    readonly verifiedOrigin: string | null;
  }> {
    const key = (input.publicWidgetKey ?? '').trim();
    if (!key) {
      throw new V1AuthError(400, 'WIDGET_KEY_REQUIRED', 'کلید عمومی ویجت الزامی است.');
    }
    const instRows = await this.restRequest<any[]>(
      `widget_installations?public_widget_key=eq.${encodeURIComponent(key)}&is_active=eq.true&select=*&limit=1`,
      { preferServiceRole: true },
    );
    if (!instRows[0]) {
      throw new V1AuthError(404, 'WIDGET_NOT_FOUND', 'کلید عمومی ویجت معتبر نیست یا غیرفعال است.');
    }
    const installation = this.mapWidgetInstallationRow(instRows[0]);
    const cleanOrigin = input.originDomain ? normalizeOriginHostname(input.originDomain) : '';
    if (cleanOrigin && !isWidgetOriginAllowed(installation.allowedDomains, cleanOrigin)) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin}» در فهرست دامنه‌های مجاز این ویجت قرار ندارد.`,
      );
    }
    return {
      installation: sanitizePublicWidgetInstallation(installation),
      allowedDomains: installation.allowedDomains,
      verifiedOrigin: cleanOrigin || null,
    };
  }

  public async createPublicWidgetSession(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly visitorName: string;
    readonly visitorPhone: string;
    readonly visitorEmail?: string;
    readonly clientIp?: string;
  }): Promise<{
    readonly session: V1CreatedWidgetSessionDto;
    readonly installation: V1PublicWidgetInstallationDto;
    readonly conversation: V1PublicWidgetConversationDto;
  }> {
    const key = (input.publicWidgetKey ?? '').trim();
    if (!key) {
      throw new V1AuthError(400, 'WIDGET_KEY_REQUIRED', 'کلید عمومی ویجت الزامی است.');
    }

    const instRows = await this.restRequest<any[]>(
      `widget_installations?public_widget_key=eq.${encodeURIComponent(key)}&is_active=eq.true&select=*&limit=1`,
      { preferServiceRole: true },
    );
    if (!instRows[0]) {
      throw new V1AuthError(
        404,
        'WIDGET_NOT_FOUND',
        'کلید عمومی ویجت معتبر نیست یا غیرفعال شده است.',
      );
    }

    const installation = this.mapWidgetInstallationRow(instRows[0]);
    const cleanOrigin = normalizeOriginHostname(input.originDomain);
    if (!isWidgetOriginAllowed(installation.allowedDomains, cleanOrigin)) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin || 'نامشخص'}» در فهرست دامنه‌های مجاز این ویجت قرار ندارد.`,
      );
    }

    const visitorName = (input.visitorName ?? '').trim() || 'مهمان وب‌سایت';
    const visitorPhone = (input.visitorPhone ?? '').trim() || 'نامشخص';
    const nowIso = new Date().toISOString();
    const customerId = randomUUID();
    const convId = randomUUID();
    const welcomeId = randomUUID();
    const sessionId = randomUUID();

    await this.restRequest<any[]>('customers', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: customerId,
        tenant_id: installation.tenantId,
        external_ref: `WDG-${customerId.slice(0, 6).toUpperCase()}`,
        full_name: visitorName,
        company_name: 'مراجعه از ویجت وب‌سایت',
        phone: visitorPhone,
        email: input.visitorEmail ?? null,
        segment: 'prospect',
        lead_stage: 'new_lead',
        interested_product: 'گفتگو از طریق ویجت وب‌سایت',
        tags: ['ویجت وب‌سایت', cleanOrigin],
        last_interaction_at: nowIso,
      }),
    });

    await this.restRequest<any[]>('conversations', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: convId,
        tenant_id: installation.tenantId,
        customer_id: customerId,
        customer_name: visitorName,
        customer_company: 'بازدیدکننده وب‌سایت',
        customer_phone: visitorPhone,
        customer_email: input.visitorEmail ?? null,
        subject: `گفتگوی ویجت وب‌سایت (${visitorName})`,
        channel: 'website_widget',
        status: 'ai_handling',
        priority: 'medium',
        assigned_agent_name: 'دستیار هوشمند رادموکس',
        ai_handled: true,
        ai_confidence: 0,
        last_message_preview: installation.welcomeMessage.slice(0, 120),
        last_message_at: nowIso,
      }),
    });

    await this.restRequest<any[]>('messages', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: welcomeId,
        tenant_id: installation.tenantId,
        conversation_id: convId,
        sender_type: 'ai_assistant',
        sender_name: installation.widgetTitle,
        body: installation.welcomeMessage,
        is_internal_note: false,
        confidence: null,
        citations: [],
      }),
    });

    const rawSessionToken = `wsession_${randomBytes(24).toString('hex')}`;
    const tokenHash = computeSha256Hex(rawSessionToken);
    const expiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

    await this.restRequest<any[]>('widget_sessions', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: sessionId,
        tenant_id: installation.tenantId,
        widget_installation_id: installation.id,
        session_token_hash: tokenHash,
        status: 'active',
        visitor_name: visitorName,
        visitor_phone: visitorPhone,
        visitor_email: input.visitorEmail ?? '',
        origin_domain: cleanOrigin,
        conversation_id: convId,
        message_count: 0,
        window_message_count: 0,
        last_message_window_start: nowIso,
        client_ip_hash: input.clientIp ? computeSha256Hex(input.clientIp) : null,
        expires_at: expiresAt,
        last_active_at: nowIso,
      }),
    });

    const convObj = (await this.getConversationByIdInternal(
      installation.tenantId,
      convId,
      undefined,
      true,
    ))!;

    return {
      session: {
        id: sessionId,
        widgetInstallationId: installation.id,
        sessionToken: rawSessionToken,
        visitorName,
        originDomain: cleanOrigin,
        conversationId: convId,
        expiresAt,
        createdAt: nowIso,
      },
      installation: sanitizePublicWidgetInstallation(installation),
      conversation: sanitizePublicWidgetConversation(convObj, false),
    };
  }

  public async sendPublicWidgetMessage(input: {
    readonly sessionToken: string;
    readonly body: string;
    readonly originDomain?: string;
  }): Promise<{
    readonly conversation: V1PublicWidgetConversationDto;
    readonly customerMessage: V1PublicWidgetMessageDto;
    readonly aiTurn: OrchestrateAiTurnOutput;
  }> {
    const rawToken = (input.sessionToken ?? '').trim();
    if (!rawToken || !rawToken.startsWith('wsession_')) {
      throw new V1AuthError(
        401,
        'INVALID_WIDGET_SESSION',
        'توکن نشست ویجت نامعتبر یا منقضی شده است.',
      );
    }

    const tokenHash = computeSha256Hex(rawToken);
    const rows = await this.restRequest<any[]>(
      `widget_sessions?session_token_hash=eq.${encodeURIComponent(tokenHash)}&select=*&limit=1`,
      { preferServiceRole: true },
    );
    const session = rows[0];
    if (!session) {
      throw new V1AuthError(
        401,
        'INVALID_WIDGET_SESSION',
        'توکن نشست ویجت نامعتبر یا منقضی شده است.',
      );
    }
    if (session.status === 'revoked') {
      throw new V1AuthError(401, 'WIDGET_SESSION_REVOKED', 'نشست ویجت ابطال (Revoked) شده است.');
    }
    if (session.status === 'expired' || Date.parse(session.expires_at) <= Date.now()) {
      await this.restRequest<any[]>(`widget_sessions?id=eq.${session.id}`, {
        method: 'PATCH',
        preferServiceRole: true,
        body: JSON.stringify({ status: 'expired' }),
      });
      throw new V1AuthError(401, 'WIDGET_SESSION_EXPIRED', 'مهلت زمانی نشست ویجت به پایان رسیده است.');
    }

    if (input.originDomain) {
      const cleanReqOrigin = normalizeOriginHostname(input.originDomain);
      if (cleanReqOrigin && cleanReqOrigin !== session.origin_domain) {
        throw new V1AuthError(
          403,
          'WIDGET_ORIGIN_FORBIDDEN',
          'دامنهٔ مبدا درخواست با دامنه ثبت‌شده در نشست ویجت همخوانی ندارد.',
        );
      }
    }

    const instRows = await this.restRequest<any[]>(
      `widget_installations?id=eq.${session.widget_installation_id}&select=rate_limit_per_minute&limit=1`,
      { preferServiceRole: true },
    );
    const rateLimitPerMinute = Number(instRows[0]?.rate_limit_per_minute ?? 20);
    const nowMs = Date.now();
    const windowAgeMs = nowMs - Date.parse(session.last_message_window_start ?? session.created_at);
    const inSameWindow = Number.isFinite(windowAgeMs) && windowAgeMs < 60_000;
    const currentWindowCount = inSameWindow ? Number(session.window_message_count ?? 0) : 0;

    if (currentWindowCount >= rateLimitPerMinute) {
      throw new V1AuthError(
        429,
        'WIDGET_RATE_LIMIT_EXCEEDED',
        'تعداد پیام‌های ارسالی از این نشست بیش از سقف مجاز در دقیقه است.',
      );
    }

    const body = (input.body ?? '').trim();
    if (!body) {
      throw new V1AuthError(400, 'EMPTY_WIDGET_MESSAGE', 'متن پیام نمی‌تواند خالی باشد.');
    }
    if (body.length > 2000) {
      throw new V1AuthError(
        400,
        'WIDGET_MESSAGE_TOO_LONG',
        'طول پیام بیش از حد مجاز (۲۰۰۰ کاراکتر) است.',
      );
    }

    const nowIso = new Date(nowMs).toISOString();
    await this.restRequest<any[]>(`widget_sessions?id=eq.${session.id}`, {
      method: 'PATCH',
      preferServiceRole: true,
      body: JSON.stringify({
        message_count: Number(session.message_count ?? 0) + 1,
        window_message_count: currentWindowCount + 1,
        last_message_window_start: inSameWindow ? session.last_message_window_start : nowIso,
        last_active_at: nowIso,
      }),
    });

    const gatewayCaller: V1CallerContext = {
      tenantId: session.tenant_id,
      appUserId: 'widget-public-gateway',
      firebaseUid: 'widget-gateway',
      email: null,
      displayName: session.visitor_name ?? 'مهمان وب‌سایت',
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: false,
    };

    const result = await this.appendConversationMessage(gatewayCaller, session.conversation_id, {
      senderType: 'customer',
      senderName: session.visitor_name ?? 'مهمان وب‌سایت',
      body,
      triggerAiReply: true,
    });

    const aiTurn = result.aiTurn!;
    return {
      conversation: sanitizePublicWidgetConversation(result.conversation, aiTurn.handoffTriggered),
      customerMessage: {
        id: result.addedMessage.id,
        senderType: 'customer',
        senderName: result.addedMessage.senderName,
        body: result.addedMessage.body,
        confidence: null,
        citations: [],
        createdAt: result.addedMessage.createdAt,
      },
      aiTurn,
    };
  }

  public async revokePublicWidgetSession(input: {
    readonly sessionToken?: string;
    readonly sessionId?: string;
    readonly caller?: V1CallerContext;
  }): Promise<{ readonly revoked: boolean; readonly sessionId: string; readonly status: 'revoked' }> {
    let sessionId = '';
    if (input.sessionToken) {
      const tokenHash = computeSha256Hex(input.sessionToken.trim());
      const rows = await this.restRequest<any[]>(
        `widget_sessions?session_token_hash=eq.${encodeURIComponent(tokenHash)}&select=id&limit=1`,
        { preferServiceRole: true },
      );
      if (!rows[0]) {
        throw new V1AuthError(404, 'WIDGET_SESSION_NOT_FOUND', 'نشست ویجت مورد نظر یافت نشد.');
      }
      sessionId = rows[0].id;
      await this.restRequest<any[]>(`widget_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        preferServiceRole: true,
        body: JSON.stringify({ status: 'revoked', revoked_at: new Date().toISOString() }),
      });
    } else if (input.sessionId && input.caller) {
      assertCallerPermission(input.caller, 'tenant.settings.manage', input.caller.tenantId);
      const rows = await this.restRequest<any[]>(
        `widget_sessions?id=eq.${encodeURIComponent(input.sessionId)}&tenant_id=eq.${input.caller.tenantId}&select=id&limit=1`,
        { caller: input.caller },
      );
      if (!rows[0]) {
        throw new V1AuthError(404, 'WIDGET_SESSION_NOT_FOUND', 'نشست ویجت مورد نظر یافت نشد.');
      }
      sessionId = rows[0].id;
      await this.restRequest<any[]>(
        `widget_sessions?id=eq.${encodeURIComponent(sessionId)}&tenant_id=eq.${input.caller.tenantId}`,
        {
          method: 'PATCH',
          caller: input.caller,
          body: JSON.stringify({ status: 'revoked', revoked_at: new Date().toISOString() }),
        },
      );
    } else {
      throw new V1AuthError(400, 'WIDGET_SESSION_IDENTIFIER_REQUIRED', 'شناسه یا توکن نشست ویجت الزامی است.');
    }

    return { revoked: true, sessionId, status: 'revoked' };
  }

  public async createPublicPortalTicket(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly title: string;
    readonly description?: string;
    readonly category?: V1TicketCategory;
    readonly priority?: V1Priority;
    readonly customerName: string;
    readonly customerEmail?: string;
  }): Promise<V1TicketRecord> {
    const key = (input.publicWidgetKey ?? '').trim();
    if (!key) {
      throw new V1AuthError(
        401,
        'PORTAL_WIDGET_KEY_REQUIRED',
        'برای ثبت تیکت پرتال عمومی، کلید ویجت معتبر الزامی است.',
      );
    }

    const instRows = await this.restRequest<any[]>(
      `widget_installations?public_widget_key=eq.${encodeURIComponent(key)}&is_active=eq.true&select=*&limit=1`,
      { preferServiceRole: true },
    );
    if (!instRows[0]) {
      throw new V1AuthError(404, 'WIDGET_NOT_FOUND', 'کلید ویجت پرتال معتبر نیست یا غیرفعال است.');
    }
    const installation = this.mapWidgetInstallationRow(instRows[0]);
    const cleanOrigin = normalizeOriginHostname(input.originDomain);
    if (!isWidgetOriginAllowed(installation.allowedDomains, cleanOrigin)) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin || 'نامشخص'}» مجاز به ثبت تیکت در این پرتال نیست.`,
      );
    }

    const portalCaller: V1CallerContext = {
      tenantId: installation.tenantId,
      appUserId: 'portal-public-gateway',
      firebaseUid: 'portal-gateway',
      email: input.customerEmail ?? null,
      displayName: input.customerName?.trim() || 'مشتری پرتال',
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: false,
    };

    return this.createTicket(portalCaller, {
      title: input.title,
      description: input.description,
      category: input.category,
      priority: input.priority,
      customerName: input.customerName,
    });
  }

  public async listVoiceSessions(caller: V1CallerContext): Promise<V1VoiceSessionRecord[]> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `voice_sessions?tenant_id=eq.${caller.tenantId}&select=*&order=started_at.desc`,
      { caller },
    );
    return rows.map((r) => this.mapVoiceSessionRow(r));
  }

  public async searchVoiceKnowledge(
    caller: V1CallerContext,
    sessionId: string,
    query: string,
    topK = 5,
  ): Promise<readonly { readonly citation: V1CitationItem; readonly content: string; readonly ownerAuthorizedDatedCommercialEvidence: boolean }[]> {
    const cleanQuery = query.trim().slice(0, 500);
    if (!cleanQuery) {
      throw new V1AuthError(400, 'VOICE_KNOWLEDGE_QUERY_INVALID', 'عبارت جست‌وجوی پایگاه دانش معتبر نیست.');
    }
    const session = (await this.listVoiceSessions(caller)).find((item) => item.id === sessionId);
    if (!session) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی در این فضای کاری یافت نشد.');
    }
    if (session.status !== 'active' || session.connectionMode !== 'live_webrtc') {
      throw new V1AuthError(409, 'VOICE_SESSION_NOT_LIVE', 'جست‌وجوی دانش فقط برای نشست زنده و فعال مجاز است.');
    }
    const matches = await this.retrieveKnowledgeForTenant(
      caller,
      cleanQuery,
      Math.max(1, Math.min(5, Math.floor(topK))),
    );
    return matches.map((match) => ({
      citation: match.citation,
      content: match.chunk.content.slice(0, 1800),
      ownerAuthorizedDatedCommercialEvidence: isOwnerAuthorizedDatedCommercialEvidenceMatch(cleanQuery, match),
    }));
  }

  public async createVoiceLiveToken(
    caller: V1CallerContext,
    options: { readonly sessionId: string },
  ): Promise<V1VoiceLiveTokenDto> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const sessionId = options.sessionId.trim();
    if (!sessionId) {
      throw new V1AuthError(400, 'VOICE_SESSION_ID_REQUIRED', 'شناسه نشست صوتی ارسال نشده است.');
    }
    const session = (await this.listVoiceSessions(caller)).find((item) => item.id === sessionId);
    if (!session) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی در این فضای کاری یافت نشد.');
    }
    if (session.status !== 'active' || session.connectionMode !== 'live_webrtc') {
      throw new V1AuthError(409, 'VOICE_SESSION_NOT_LIVE', 'برای نشست غیرزنده یا پایان‌یافته نمی‌توان توکن Gemini Live صادر کرد.');
    }

    const [assistantConfig, crmCustomerRows, tenantRows, tenantSettingsRows] = await Promise.all([
      this.getAssistantConfig(caller),
      session.customerId
        ? this.restRequest<any[]>(
            `customers?id=eq.${encodeURIComponent(session.customerId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&deleted_at=is.null&select=id,tenant_id,full_name,company_name,interested_product&limit=1`,
            { caller, preferServiceRole: true },
          )
        : Promise.resolve([]),
      this.restRequest<any[]>(
        `tenants?id=eq.${encodeURIComponent(caller.tenantId)}&select=id,name,slug&limit=1`,
        { caller, preferServiceRole: true },
      ),
      this.restRequest<any[]>(
        `tenant_settings?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&select=settings_json&limit=1`,
        { caller, preferServiceRole: true },
      ),
    ]);
    const crmCustomer = crmCustomerRows[0]?.tenant_id === caller.tenantId
      ? crmCustomerRows[0]
      : null;
    const tenantRow = tenantRows[0];
    const tenantSettings = tenantSettingsRows[0]?.settings_json ?? {};
    const customerContext = crmCustomer
      ? {
          name: String(crmCustomer.full_name ?? ''),
          companyName: String(crmCustomer.company_name ?? ''),
          interestedProduct: crmCustomer.interested_product
            ? String(crmCustomer.interested_product)
            : undefined,
          ...(await this.loadTrustedCustomerOperationalContext(caller, String(crmCustomer.id), true)),
        }
      : undefined;
    const businessContext = tenantRow
      ? {
          displayNameFa: String(tenantSettings.displayNameFa ?? tenantRow.name ?? ''),
          legalNameFa: String(tenantSettings.legalNameFa ?? ''),
          supportPhone: String(tenantSettings.supportPhone ?? ''),
          supportEmail: String(tenantSettings.supportEmail ?? ''),
          workingHoursFa: String(tenantSettings.workingHoursFa ?? ''),
          primaryDomain: String(tenantSettings.primaryDomain ?? 'localhost'),
        }
      : undefined;
    const systemInstruction = buildProfessionalPersianLiveVoicePrompt(assistantConfig, {
      customerContext,
      businessContext,
    });

    let token;
    try {
      token = await createGeminiLiveEphemeralToken({
        apiKey: this.env.GEMINI_API_KEY,
        model: resolveGeminiLiveModel(this.env.GEMINI_LIVE_MODEL),
        systemInstruction,
      });
    } catch (error) {
      if (error instanceof GeminiLiveProvisioningError) {
        throw new V1AuthError(error.statusCode, error.code, error.message);
      }
      throw error;
    }

    await this.restRequest(
      `voice_sessions?id=eq.${encodeURIComponent(sessionId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}`,
      {
        method: 'PATCH',
        preferServiceRole: true,
        body: JSON.stringify({
          model_used: token.model,
          implementation_status: 'LIVE',
          ephemeral_token_supported: true,
          diagnostic_reason_fa: 'توکن موقت Gemini Live صادر شد؛ میکروفون و WebSocket باید در مرورگر کاربر متصل شوند.',
          updated_at: new Date().toISOString(),
        }),
      },
    );

    return {
      mode: 'gemini_live_ephemeral',
      model: token.model,
      sessionId,
      wsEndpointHint: GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL,
      ephemeralToken: token.name,
      audioWorkletSampleRateHz: 16000,
      outputSampleRateHz: 24000,
      supportsBargeIn: true,
      diagnosticReasonFa: 'توکن یک‌بارمصرف Gemini Live صادر شد؛ اعتبار شروع نشست ۶۰ ثانیه و اعتبار کل توکن ۳۰ دقیقه است.',
      expiresAt: token.expiresAt,
    };
  }

  public async startVoiceSession(
    caller: V1CallerContext,
    input: {
      readonly customerName: string;
      readonly customerPhone?: string;
      readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
      readonly conversationId?: string | null;
      readonly customerId?: string | null;
      readonly portalAccountId?: string | null;
      readonly firebaseUid?: string | null;
      readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
      readonly idempotencyKey?: string;
    },
  ): Promise<V1VoiceSessionRecord> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);

    const validatedKey = this.normalizeQuotaIdempotencyKey(input.idempotencyKey, 'voice-start');
    const normalizedCustomerName = (input.customerName ?? '').trim() || 'مشتری تماس صوتی';
    const normalizedCustomerPhone = (input.customerPhone ?? '').trim();
    const normalizedDirection: 'inbound' | 'outbound' | 'web_rtc' =
      input.direction === 'inbound' || input.direction === 'outbound' || input.direction === 'web_rtc'
        ? input.direction
        : 'web_rtc';
    const isLiveMode = input.connectionMode === 'live_webrtc';
    const normalizedConnectionMode: 'live_webrtc' | 'partial_text_relay' = isLiveMode
      ? 'live_webrtc'
      : 'partial_text_relay';

    const voiceRequestHash = computeVoiceSessionStartRequestHash({
      tenantId: caller.tenantId,
      customerId: input.customerId ?? null,
      portalAccountId: input.portalAccountId ?? null,
      conversationId: input.conversationId ?? null,
      customerName: normalizedCustomerName,
      customerPhone: normalizedCustomerPhone,
      firebaseUid: input.firebaseUid ?? null,
      direction: normalizedDirection,
      connectionMode: normalizedConnectionMode,
    });

    const welcomeText = isLiveMode
      ? 'سلام، به بخش مکالمه زنده صوتی خوش آمدید. در خدمت شما هستم؛ بفرمایید.'
      : 'نشست ثبت نوبت صوتی (حالت PARTIAL Text-Relay) آماده است. جریان صوتی بلادرنگ WebSocket Gemini Live هنوز فعال نشده است.';

    const initialTranscript: V1VoiceTurnEntry[] = [
      {
        id: 'vt-init',
        speaker: 'ai_voice',
        speakerLabel: isLiveMode
          ? 'دستیار صوتی رادموکس'
          : 'دستیار صوتی رادموکس (Text-Relay Fallback)',
        text: welcomeText,
        timestamp: new Date().toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        audioBase64Wav: null,
      },
    ];

    const candidateSessionId = randomUUID();
    let rpcRows: any[];
    try {
      rpcRows = await this.restRequest<any[]>('rpc/radmux_start_voice_session_idempotent', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_idempotency_key: validatedKey,
          p_request_hash: voiceRequestHash,
          p_ttl_seconds: 180,
          p_customer_name: normalizedCustomerName,
          p_customer_phone: normalizedCustomerPhone,
          p_direction: normalizedDirection,
          p_conversation_id: input.conversationId?.trim() || null,
          p_customer_id: input.customerId?.trim() || null,
          p_portal_account_id: input.portalAccountId?.trim() || null,
          p_firebase_uid: input.firebaseUid?.trim() || null,
          p_connection_mode: normalizedConnectionMode,
          p_initial_transcript: initialTranscript,
          p_session_id: candidateSessionId,
        }),
      });
    } catch (err) {
      this.mapQuotaRpcError(err, 'voice_minutes');
    }

    const resultJson = rpcRows[0]?.result_json;
    const sessionRow = resultJson?.session;
    if (!sessionRow) {
      throw new V1AuthError(
        503,
        'VOICE_IDEMPOTENCY_RPC_UNAVAILABLE',
        'پاسخ RPC اتمی آغاز نشست صوتی از پایگاه داده معتبر نیست.',
      );
    }

    const idempotentReplay = Boolean(resultJson?.idempotent_replay);
    const mapped = this.mapVoiceSessionRow(sessionRow);

    if (idempotentReplay || !isLiveMode) {
      return mapped;
    }

    // Native Gemini Live owns the greeting audio after the browser WebSocket is ready.
    // Do not block microphone call setup on an unrelated server-side TTS request.
    return mapped;
  }

  private hydrateVoiceTurnResponse(raw: any): {
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  } {
    if (!raw || typeof raw !== 'object') {
      throw new V1AuthError(
        503,
        'VOICE_TURN_IDEMPOTENCY_RPC_UNAVAILABLE',
        'پاسخ ذخیره‌شده یکتایی نوبت صوتی معتبر نیست.',
      );
    }

    // Legacy cached format: { session: V1VoiceSessionRecord, aiTurn?: OrchestrateAiTurnOutput }
    if (raw.session && typeof raw.session === 'object' && typeof raw.session.id === 'string') {
      return {
        session: raw.session as V1VoiceSessionRecord,
        aiTurn: (raw.aiTurn ?? undefined) as OrchestrateAiTurnOutput | undefined,
      };
    }

    // Canonical atomic DB finalization envelope: { session_row, ai_turn, audio_output_base64_wav, audio_mime_type, created_ticket_id }
    const sessionRow = raw.session_row ?? raw.session;
    if (!sessionRow || typeof sessionRow !== 'object') {
      throw new V1AuthError(
        503,
        'VOICE_TURN_IDEMPOTENCY_RPC_UNAVAILABLE',
        'پاسخ نهایی‌سازی یکتایی نوبت صوتی فاقد رکورد نشست است.',
      );
    }

    const mappedSession = this.mapVoiceSessionRow(sessionRow);
    const session: V1VoiceSessionRecord = raw.audio_output_base64_wav
      ? {
          ...mappedSession,
          audioOutputBase64Wav: String(raw.audio_output_base64_wav),
          audioMimeType: (raw.audio_mime_type ?? 'audio/wav') as 'audio/wav',
        }
      : mappedSession;

    let aiTurn: OrchestrateAiTurnOutput | undefined;
    if (raw.ai_turn && typeof raw.ai_turn === 'object') {
      const snap = raw.ai_turn as OrchestrateAiTurnOutput;
      const createdTicketId =
        typeof raw.created_ticket_id === 'string'
          ? raw.created_ticket_id
          : (snap.aiRun?.createdTicketId ?? null);
      aiTurn = {
        ...snap,
        aiRun: {
          ...snap.aiRun,
          createdTicketId,
        },
      };
    }

    return aiTurn ? { session, aiTurn } : { session };
  }

  private mapVoiceTurnRpcError(err: unknown): never {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (msg.includes('IDEMPOTENCY_CONFLICT')) {
      throw new V1AuthError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'کلید یکتایی نوبت صوتی (Idempotency-Key) قبلاً با محتوای متفاوتی ثبت شده است.',
      );
    }
    if (msg.includes('VOICE_SESSION_NOT_FOUND')) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
    }
    if (msg.includes('VOICE_SESSION_ALREADY_COMPLETED')) {
      throw new V1AuthError(
        409,
        'VOICE_SESSION_ALREADY_COMPLETED',
        'این نشست صوتی قبلاً پایان یافته است و امکان ثبت نوبت جدید وجود ندارد.',
      );
    }
    if (msg.includes('VOICE_TURN_LEASE_LOST')) {
      throw new V1AuthError(
        409,
        'VOICE_TURN_LEASE_LOST',
        'اجاره پردازش این نوبت صوتی منقضی یا توسط درخواست دیگری جایگزین شده است؛ عملیات برای حفظ یکپارچگی متوقف شد.',
      );
    }
    if (msg.includes('VOICE_TURN_MAX_EXECUTION_EXCEEDED')) {
      throw new V1AuthError(
        409,
        'VOICE_TURN_MAX_EXECUTION_EXCEEDED',
        'حداکثر زمان مجاز پردازش نوبت صوتی به پایان رسیده است.',
      );
    }
    if (msg.includes('VOICE_TURN_NEEDS_RECONCILIATION')) {
      throw new V1AuthError(
        409,
        'VOICE_TURN_NEEDS_RECONCILIATION',
        'این نوبت صوتی به دلیل خطای میانی نیازمند بررسی و تطبیق وضعیت است و به‌صورت خودکار مجدداً اجرا نمی‌شود.',
      );
    }
    if (msg.includes('VOICE_TURN_INVALID_STAGE_TRANSITION')) {
      throw new V1AuthError(
        409,
        'VOICE_TURN_INVALID_STAGE_TRANSITION',
        'تغییر مرحله غیرمجاز در چرخه پردازش نوبت صوتی رخ داد.',
      );
    }
    if (msg.includes('VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS')) {
      throw new V1AuthError(
        409,
        'VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS',
        'پس از آغاز پردازش غیرقابل بازگشت، لغو رکورد یکتایی نوبت صوتی مجاز نیست.',
      );
    }
    if (msg.includes('RESERVATION_EXPIRED')) {
      throw new V1AuthError(
        409,
        'RESERVATION_EXPIRED',
        'رزرو سهمیه مرتبط با این نوبت صوتی منقضی شده است.',
      );
    }
    if (msg.includes('RESERVATION_INACTIVE')) {
      throw new V1AuthError(
        409,
        'RESERVATION_INACTIVE',
        'رزرو سهمیه مرتبط با این نوبت صوتی غیرفعال است.',
      );
    }
    throw err;
  }

  /**
   * Executes pure AI orchestration (read-only DB fetch + external Gemini / deterministic
   * generation) WITHOUT performing any database writes, so voice turns can checkpoint the
   * AI output durably and commit all DB side effects in ONE atomic PostgreSQL transaction.
   *
   * Note on external provider semantics: `@google/genai` `models.generateContent` does NOT
   * offer native provider-level idempotency keys. External model execution is therefore NOT
   * provider-guaranteed exactly-once; crash safety relies on persisting `ai_executing` before
   * invocation and `ai_completed` immediately after invocation so retries never re-call AI
   * once a result is durably checkpointed, and fail closed to `needs_reconciliation` if a
   * worker crashes mid-call with an uncertain provider outcome.
   */
  private async executePureVoiceAiOrchestration(
    caller: V1CallerContext,
    input: {
      readonly queryText: string;
      readonly conversationId: string | null;
    },
  ): Promise<{
    readonly aiTurn: OrchestrateAiTurnOutput;
    readonly assistantName: string;
    readonly autoCreateTicketOnHandoff: boolean;
  }> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const preferServiceRole =
      caller.appUserId === 'widget-public-gateway' ||
      caller.appUserId === 'portal-public-gateway';

    const [config, docRows, chunkRows, conversationContext] = await Promise.all([
      this.getAssistantConfig(caller),
      this.restRequest<any[]>(
        `knowledge_documents?tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=*`,
        { caller, preferServiceRole },
      ),
      this.restRequest<any[]>(
        `knowledge_chunks?tenant_id=eq.${caller.tenantId}&select=*`,
        { caller, preferServiceRole },
      ),
      input.conversationId
        ? this.getConversationByIdInternal(caller.tenantId, input.conversationId, caller, preferServiceRole)
        : Promise.resolve(null),
    ]);
    if (input.conversationId && !conversationContext) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مرتبط با نشست صوتی یافت نشد.');
    }
    const conversationHistory = (conversationContext?.messages ?? [])
      .filter((message) => !message.isInternalNote && message.senderType !== 'system_note')
      .slice(-12)
      .map((message) => ({ senderType: message.senderType, body: message.body }));
    const crmCustomerRows = conversationContext?.customerId
      ? await this.restRequest<any[]>(
          `customers?id=eq.${encodeURIComponent(conversationContext.customerId)}&tenant_id=eq.${caller.tenantId}&deleted_at=is.null&select=id,tenant_id,full_name,company_name,interested_product&limit=1`,
          { caller, preferServiceRole },
        )
      : [];
    const crmCustomer = crmCustomerRows[0]?.tenant_id === caller.tenantId
      ? crmCustomerRows[0]
      : null;
    // Operator voice personalization requires a same-tenant CRM record.
    // Session and conversation display names can originate from browser input and are not identity evidence.
    const customerContext = crmCustomer
      ? {
          name: String(crmCustomer.full_name ?? ''),
          companyName: String(crmCustomer.company_name ?? ''),
          interestedProduct: crmCustomer.interested_product
            ? String(crmCustomer.interested_product)
            : undefined,
          ...(await this.loadTrustedCustomerOperationalContext(
            caller,
            String(crmCustomer.id),
            preferServiceRole,
          )),
        }
      : undefined;
    const orchestrateFn = this.voiceAiOrchestrator ?? executeAiOrchestrationTurn;
    const rawResult = await orchestrateFn({
      tenantId: caller.tenantId,
      conversationId: input.conversationId,
      queryText: input.queryText,
      customerName: customerContext?.name,
      customerContext,
      assistantConfig: config,
      documents: docRows.map((d) => this.mapDocumentRow(d)),
      chunks: chunkRows.map((c) => this.mapChunkRow(c)),
      conversationHistory,
      modelAdapter: this.modelAdapter,
      embedAdapter: this.embedAdapter,
    });

    const aiRunUuid = randomUUID();
    const aiTurn: OrchestrateAiTurnOutput = {
      ...rawResult,
      aiRun: {
        ...rawResult.aiRun,
        id: aiRunUuid,
        createdTicketId: null,
      },
    };

    return {
      aiTurn,
      assistantName: config.assistantName,
      autoCreateTicketOnHandoff: config.autoCreateTicketOnHandoff,
    };
  }

  public async processVoiceTurn(
    caller: V1CallerContext,
    sessionId: string,
    input: {
      readonly spokenText?: string;
      readonly audioBase64?: string;
      readonly audioMimeType?: string;
      readonly interrupted?: boolean;
      readonly endSession?: boolean;
      readonly idempotencyKey?: string;
      readonly liveResponseText?: string;
      readonly liveKnowledgeQuery?: string;
      readonly redactTranscriptByConsent?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `voice_sessions?id=eq.${encodeURIComponent(sessionId)}&select=*&limit=1`,
      { caller },
    );
    const existingRow = rows[0];
    if (!existingRow) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existingRow.tenant_id);
    const existing = this.mapVoiceSessionRow(existingRow);

    const hasExplicitTurnKey = Boolean(input.idempotencyKey && input.idempotencyKey.trim().length > 0);
    const validatedTurnKey = hasExplicitTurnKey
      ? this.normalizeQuotaIdempotencyKey(input.idempotencyKey, 'voice-turn')
      : null;
    const turnRequestHash = validatedTurnKey
      ? computeVoiceTurnRequestHash({
          tenantId: caller.tenantId,
          sessionId,
          spokenText: input.spokenText,
          audioBase64: input.audioBase64,
          audioMimeType: input.audioMimeType,
          interrupted: input.interrupted,
          endSession: input.endSession,
          liveResponseText: input.liveResponseText,
          liveKnowledgeQuery: input.liveKnowledgeQuery,
        })
      : null;
    const turnBindingKey = validatedTurnKey
      ? `${caller.tenantId}:${sessionId}:${validatedTurnKey}`
      : null;

    // Same-process coalescing optimization ONLY. Cross-instance concurrency and crash
    // recovery are enforced strictly by PostgreSQL (private.voice_turn_idempotency +
    // public.voice_sessions FOR UPDATE). Across separate serverless instances, a concurrent
    // caller polls briefly and then receives 409 VOICE_TURN_IN_PROGRESS.
    if (turnBindingKey && turnRequestHash) {
      const inFlight = this.voiceTurnInFlight.get(turnBindingKey);
      if (inFlight) {
        if (inFlight.requestHash !== turnRequestHash) {
          throw new V1AuthError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'کلید یکتایی نوبت صوتی (Idempotency-Key) با محتوای متفاوتی هم‌اکنون در حال پردازش است.',
          );
        }
        return inFlight.promise;
      }
    }

    const executeVoiceTurnOnce = async (): Promise<{
      readonly session: V1VoiceSessionRecord;
      readonly aiTurn?: OrchestrateAiTurnOutput;
    }> => {
      let leaseToken: string | null = null;
      let turnCommitted = false;
      let currentStage: 'validating' | 'ai_executing' | 'ai_completed' | 'tts_completed' = 'validating';
      let irreversibleStarted = false;
      let checkpointSpokenText: string | null = null;
      let checkpointAiResult: {
        readonly aiTurn: OrchestrateAiTurnOutput;
        readonly assistantName: string;
        readonly autoCreateTicketOnHandoff: boolean;
        readonly aiReservationId: string | null;
      } | null = null;
      let checkpointTtsResult: {
        readonly audioBase64Wav: string;
        readonly audioMimeType: 'audio/wav';
        readonly synthesizedBy: 'gemini_tts';
      } | null = null;
      let aiReservationId: string | null = null;

      // 1. Durable DB-backed voice-turn idempotency claim & stale-lease checkpoint recovery
      //    MUST execute BEFORE existing.status === 'completed' so lost-response retries of a
      //    committed turn (including endSession: true) return the exact original payload.
      if (validatedTurnKey && turnRequestHash) {
        const callBeginRpc = async (): Promise<any> => {
          try {
            const beginRows = await this.restRequest<any[]>('rpc/radmux_begin_voice_turn_idempotency', {
              method: 'POST',
              preferServiceRole: true,
              body: JSON.stringify({
                p_tenant_id: caller.tenantId,
                p_voice_session_id: sessionId,
                p_idempotency_key: validatedTurnKey,
                p_request_hash: turnRequestHash,
                p_lease_seconds: this.voiceTurnLeaseSeconds,
              }),
            });
            return beginRows[0]?.result_json ?? null;
          } catch (err) {
            this.mapVoiceTurnRpcError(err);
          }
        };

        let beginResult = await callBeginRpc();
        if (!beginResult || typeof beginResult.outcome !== 'string') {
          throw new V1AuthError(
            503,
            'VOICE_TURN_IDEMPOTENCY_RPC_UNAVAILABLE',
            'پاسخ RPC یکتایی نوبت صوتی از پایگاه داده معتبر نیست.',
          );
        }

        if (beginResult.outcome === 'in_progress') {
          for (
            let attempt = 0;
            attempt < this.voiceTurnInProgressPollAttempts && beginResult.outcome === 'in_progress';
            attempt += 1
          ) {
            if (this.voiceTurnInProgressPollDelayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, this.voiceTurnInProgressPollDelayMs));
            }
            beginResult = await callBeginRpc();
            if (!beginResult || typeof beginResult.outcome !== 'string') {
              throw new V1AuthError(
                503,
                'VOICE_TURN_IDEMPOTENCY_RPC_UNAVAILABLE',
                'پاسخ RPC یکتایی نوبت صوتی از پایگاه داده معتبر نیست.',
              );
            }
          }
        }

        if (beginResult.outcome === 'replay') {
          return this.hydrateVoiceTurnResponse(beginResult.response_json);
        }

        if (beginResult.outcome === 'needs_reconciliation') {
          throw new V1AuthError(
            409,
            'VOICE_TURN_NEEDS_RECONCILIATION',
            'این نوبت صوتی به دلیل توقف یا خطای میانی نیازمند تطبیق وضعیت است و برای جلوگیری از اجرای تکراری مدل متوقف شد.',
          );
        }

        if (beginResult.outcome === 'in_progress') {
          throw new V1AuthError(
            409,
            'VOICE_TURN_IN_PROGRESS',
            'این نوبت صوتی هم‌اکنون در حال پردازش است؛ لطفاً چند لحظه بعد دوباره تلاش کنید.',
          );
        }

        if (beginResult.outcome !== 'acquired' || !beginResult.lease_token) {
          throw new V1AuthError(
            503,
            'VOICE_TURN_IDEMPOTENCY_RPC_UNAVAILABLE',
            'قفل یکتایی نوبت صوتی از پایگاه داده دریافت نشد.',
          );
        }

        leaseToken = String(beginResult.lease_token);
        const recoveredStage = String(beginResult.stage ?? 'validating');
        if (
          recoveredStage === 'validating' ||
          recoveredStage === 'ai_executing' ||
          recoveredStage === 'ai_completed' ||
          recoveredStage === 'tts_completed'
        ) {
          currentStage = recoveredStage;
        }
        irreversibleStarted =
          Boolean(beginResult.irreversible_started) || currentStage !== 'validating';
        checkpointSpokenText =
          typeof beginResult.spoken_text === 'string' && beginResult.spoken_text.trim().length > 0
            ? beginResult.spoken_text
            : null;
        if (beginResult.ai_result_json && typeof beginResult.ai_result_json === 'object') {
          checkpointAiResult = beginResult.ai_result_json;
          aiReservationId = checkpointAiResult?.aiReservationId ?? null;
        }
        if (beginResult.tts_result_json && typeof beginResult.tts_result_json === 'object') {
          checkpointTtsResult = beginResult.tts_result_json;
        }
      }

      const renewTurnLease = async (): Promise<void> => {
        if (!validatedTurnKey || !leaseToken) return;
        try {
          await this.restRequest<any[]>('rpc/radmux_renew_voice_turn_lease', {
            method: 'POST',
            preferServiceRole: true,
            body: JSON.stringify({
              p_tenant_id: caller.tenantId,
              p_voice_session_id: sessionId,
              p_idempotency_key: validatedTurnKey,
              p_lease_token: leaseToken,
              p_extend_seconds: Math.max(30, Math.min(this.voiceTurnLeaseSeconds, 300)),
            }),
          });
        } catch (err) {
          this.mapVoiceTurnRpcError(err);
        }
      };

      const checkpointTurn = async (
        nextStage: 'ai_executing' | 'ai_completed' | 'tts_completed' | 'needs_reconciliation',
        opts: {
          readonly spokenText?: string | null;
          readonly aiResultJson?: unknown;
          readonly ttsResultJson?: unknown;
          readonly errorCode?: string | null;
          readonly errorMessage?: string | null;
          readonly releaseLease?: boolean;
        } = {},
      ): Promise<void> => {
        if (!validatedTurnKey || !leaseToken) return;
        // Mark irreversible BEFORE awaiting ai_executing so even an ambiguous network
        // failure on the checkpoint call never triggers a blind unsafe abort in catch.
        if (nextStage === 'ai_executing' || nextStage === 'needs_reconciliation') {
          irreversibleStarted = true;
        }
        try {
          await this.restRequest<any[]>('rpc/radmux_checkpoint_voice_turn', {
            method: 'POST',
            preferServiceRole: true,
            body: JSON.stringify({
              p_tenant_id: caller.tenantId,
              p_voice_session_id: sessionId,
              p_idempotency_key: validatedTurnKey,
              p_lease_token: leaseToken,
              p_stage: nextStage,
              p_spoken_text: opts.spokenText ?? null,
              p_ai_result_json: opts.aiResultJson ?? null,
              p_tts_result_json: opts.ttsResultJson ?? null,
              p_error_code: opts.errorCode ?? null,
              p_error_message: opts.errorMessage ?? null,
              p_extend_seconds: Math.max(30, Math.min(this.voiceTurnLeaseSeconds, 300)),
              p_release_lease: opts.releaseLease === true,
            }),
          });
          if (nextStage !== 'needs_reconciliation') {
            currentStage = nextStage;
          }
          irreversibleStarted = true;
        } catch (err) {
          this.mapVoiceTurnRpcError(err);
        }
      };

      const finalizeTurnAtomic = async (payload: Record<string, unknown>): Promise<{
        readonly session: V1VoiceSessionRecord;
        readonly aiTurn?: OrchestrateAiTurnOutput;
      }> => {
        try {
          const finRows = await this.restRequest<any[]>('rpc/radmux_finalize_voice_turn_atomic', {
            method: 'POST',
            preferServiceRole: true,
            body: JSON.stringify({
              p_tenant_id: caller.tenantId,
              p_voice_session_id: sessionId,
              p_idempotency_key: validatedTurnKey,
              p_request_hash: turnRequestHash,
              p_lease_token: leaseToken,
              p_payload: payload,
            }),
          });
          const finResult = finRows[0]?.result_json;
          if (!finResult || typeof finResult !== 'object') {
            throw new V1AuthError(
              503,
              'VOICE_TURN_FINALIZATION_RPC_UNAVAILABLE',
              'پاسخ نهایی‌سازی تراکنشی نوبت صوتی از پایگاه داده معتبر نیست.',
            );
          }
          turnCommitted = true;
          return this.hydrateVoiceTurnResponse(finResult.response_json ?? { session_row: finResult.session });
        } catch (err) {
          this.mapVoiceTurnRpcError(err);
        }
      };

      try {
        const isEndSessionOnly = Boolean(
          input.endSession && !input.spokenText?.trim() && !input.audioBase64?.trim(),
        );

        const computeElapsedSeconds = (): number =>
          Math.max(
            existing.durationSeconds,
            Math.max(1, Math.round((Date.now() - Date.parse(existing.startedAt)) / 1000)),
          );

        // Pre-commit fast check for completed sessions (re-checked atomically under FOR UPDATE in DB).
        if (existing.status === 'completed' && !isEndSessionOnly) {
          throw new V1AuthError(
            409,
            'VOICE_SESSION_ALREADY_COMPLETED',
            'این نشست صوتی قبلاً پایان یافته است و امکان ثبت نوبت جدید وجود ندارد.',
          );
        }

        // Look up the active voice_minutes reservation bound to this voice session.
        let activeRes = await this.findActiveQuotaReservation(caller, 'voice_minutes', sessionId);
        const elapsedSecondsBeforeTurn =
          existing.status === 'completed' ? existing.durationSeconds : computeElapsedSeconds();

        if (isEndSessionOnly) {
          return await finalizeTurnAtomic({
            end_session_only: true,
            end_session: true,
            duration_seconds: elapsedSecondsBeforeTurn,
            voice_reservation_id: activeRes?.reservationId ?? null,
          });
        }

        // 2. Pre-commit input validation & transcription (before ANY quota or irreversible state).
        let spokenText = checkpointSpokenText ?? (input.spokenText ?? '').trim();
        if (!spokenText && input.audioBase64?.trim()) {
          const transcribeFn = this.transcribeAdapter
            ? (audio: string, mime: string) => this.transcribeAdapter!(audio, mime)
            : (audio: string, mime: string) =>
                transcribeCustomerAudioBase64(
                  audio,
                  mime,
                  this.env as Record<string, string | undefined>,
                );
          const transcribed = await transcribeFn(
            input.audioBase64,
            input.audioMimeType ?? 'audio/wav',
          );
          if (!transcribed) {
            throw new V1AuthError(
              503,
              'VOICE_TRANSCRIPTION_UNAVAILABLE',
              'سرویس تبدیل گفتار به متن (Gemini Transcribe) در این محیط فعال نیست یا صوت ارسالی قابل تشخیص نبود. لطفاً کلید GEMINI_API_KEY را پیکربندی کنید یا متن گفتار خود را همراه با پیام ارسال نمایید.',
            );
          }
          spokenText = transcribed;
        }

        if (!spokenText) {
          throw new V1AuthError(400, 'EMPTY_VOICE_INPUT', 'متن یا صوت ورودی نوبت مکالمه خالی است.');
        }

        const redactByConsent = input.redactTranscriptByConsent === true;
        const liveResponseText = (input.liveResponseText ?? '').trim();
        const explicitLiveKnowledgeQuery = (input.liveKnowledgeQuery ?? '').trim().slice(0, 500);
        const isSimpleGreeting = isSimplePersianConversationalTurn(spokenText);
        if (liveResponseText) {
          if (existing.connectionMode !== 'live_webrtc') {
            throw new V1AuthError(
              409,
              'LIVE_VOICE_SESSION_REQUIRED',
              'ثبت پاسخ مدل Live فقط برای نشست WebRTC صوتی مجاز است.',
            );
          }
          if (!validatedTurnKey) {
            throw new V1AuthError(
              400,
              'LIVE_VOICE_IDEMPOTENCY_REQUIRED',
              'برای ثبت نوبت Gemini Live ارسال Idempotency-Key الزامی است.',
            );
          }
          if (liveResponseText.length > 8_000) {
            throw new V1AuthError(
              400,
              'LIVE_VOICE_TURN_INVALID',
              'پاسخ مدل Gemini Live برای ثبت معتبر نیست.',
            );
          }
        }

        // 3. Quota budget checks/reservations (idempotent keys, strictly before AI execution).
        const requiredMinutesBeforeTurn = Math.max(1, Math.ceil(elapsedSecondsBeforeTurn / 60));
        if (activeRes) {
          const additionalMinutes = Math.max(0, requiredMinutesBeforeTurn - activeRes.reservedAmount);
          const extKey =
            validatedTurnKey ??
            `voice-ext:${sessionId}:m${requiredMinutesBeforeTurn}:t${existing.turnCount + 1}`;
          const extended = await this.extendTenantQuota(
            caller,
            'voice_minutes',
            activeRes.reservationId,
            additionalMinutes,
            180,
            extKey,
          );
          activeRes = {
            reservationId: extended.reservationId,
            reservedAmount: extended.reservedAmount,
            expiresAt: new Date(Date.now() + 180_000).toISOString(),
          };
        } else {
          const fallbackReserve = await this.reserveTenantQuota(
            caller,
            'voice_minutes',
            Math.max(1, requiredMinutesBeforeTurn),
            validatedTurnKey
              ? `${validatedTurnKey}:resume`
              : `voice-resume:${sessionId}:t${existing.turnCount + 1}`,
            180,
            {
              requestHash: this.computeQuotaRequestHash(
                'voice_minutes',
                Math.max(1, requiredMinutesBeforeTurn),
                {
                  op: 'processVoiceTurnResume',
                  sessionId,
                  turn: existing.turnCount + 1,
                },
              ),
              resourceId: sessionId,
            },
          );
          if (fallbackReserve.reservationId) {
            activeRes = {
              reservationId: fallbackReserve.reservationId,
              reservedAmount: fallbackReserve.reservedAmount,
              expiresAt: new Date(Date.now() + 180_000).toISOString(),
            };
          }
        }

        // Reserve ai_runs quota once (skipped if already recovered from durable ai_completed checkpoint).
        if (!checkpointAiResult) {
          const aiQuotaHash = this.computeQuotaRequestHash('ai_runs', 1, {
            op: 'processVoiceTurnAi',
            sessionId,
            conversationId: existing.conversationId ?? null,
            queryText: spokenText,
          });
          const aiQuotaRes = await this.reserveTenantQuota(
            caller,
            'ai_runs',
            1,
            validatedTurnKey ? `${validatedTurnKey}:ai` : undefined,
            300,
            { requestHash: aiQuotaHash },
          );
          aiReservationId = aiQuotaRes.reservationId;
        }

        // 4. External AI Orchestration Stage (strictly outside PostgreSQL transaction).
        //    Skip completely if ai_result_json was already durably checkpointed!
        let aiOutcome: {
          readonly aiTurn: OrchestrateAiTurnOutput;
          readonly assistantName: string;
          readonly autoCreateTicketOnHandoff: boolean;
          readonly aiReservationId: string | null;
        };

        if (
          checkpointAiResult &&
          (currentStage === 'ai_completed' || currentStage === 'tts_completed')
        ) {
          aiOutcome = checkpointAiResult;
          aiReservationId = checkpointAiResult.aiReservationId ?? aiReservationId;
        } else {
          await checkpointTurn('ai_executing', { spokenText });

          if (liveResponseText) {
            // Live audio was generated by Gemini's native duplex session in the browser.
            // Legitimate Persian greetings without a knowledge search persist honestly with zero
            // fabricated RAG queries or fake citations; factual queries are strictly revalidated
            // against published tenant knowledge on the server.
            const assistantConfig = await this.getAssistantConfig(caller);
            const createdAt = new Date().toISOString();
            const aiRunId = randomUUID();
            if (isSimpleGreeting && !explicitLiveKnowledgeQuery) {
              const aiRun: V1AiRunRecord = {
                id: aiRunId,
                tenantId: caller.tenantId,
                conversationId: existing.conversationId,
                queryText: spokenText,
                normalizedQuery: normalizePersianKnowledgeText(spokenText),
                modelUsed: existing.modelUsed || 'gemini-3.1-flash-live-preview',
                providerMode: 'gemini_live_api',
                confidence: null,
                retrievalSimilarityScore: 0,
                groundingStatus: 'grounded',
                executedTools: [],
                abstained: false,
                handoffTriggered: false,
                handoffReason: null,
                promptInjectionDetected: false,
                responseText: liveResponseText,
                citations: [],
                createdTicketId: null,
                latencyMs: 0,
                inputTokens: 0,
                outputTokens: 0,
                providerError: null,
                createdAt,
              };
              const liveAiTurn: OrchestrateAiTurnOutput = {
                aiRun,
                responseText: liveResponseText,
                confidence: null,
                retrievalSimilarityScore: 0,
                groundingStatus: 'grounded',
                executedTools: [],
                abstained: false,
                handoffTriggered: false,
                handoffReason: null,
                promptInjectionDetected: false,
                citations: [],
                providerMode: 'gemini_live_api',
                providerError: null,
                trace: [
                  {
                    step: 1,
                    name: 'gemini_live_audio',
                    outcome: 'conversational Persian greeting persisted without fabricated RAG query',
                  },
                ],
              };
              aiOutcome = {
                aiTurn: liveAiTurn,
                assistantName: assistantConfig.assistantName,
                autoCreateTicketOnHandoff: assistantConfig.autoCreateTicketOnHandoff,
                aiReservationId,
              };
            } else {
              const liveKnowledgeQuery = explicitLiveKnowledgeQuery || spokenText.slice(0, 500);
              const verifiedMatches = await this.retrieveKnowledgeForTenant(
                caller,
                liveKnowledgeQuery,
                5,
              );
              const liveCrmRows = existing.customerId
                ? await this.restRequest<any[]>(
                    `customers?id=eq.${encodeURIComponent(existing.customerId)}&tenant_id=eq.${encodeURIComponent(caller.tenantId)}&deleted_at=is.null&select=id,tenant_id,full_name,company_name,interested_product&limit=1`,
                    { caller, preferServiceRole: caller.appUserId === 'portal-public-gateway' },
                  )
                : [];
              const liveCrmCustomer = liveCrmRows[0]?.tenant_id === caller.tenantId
                ? liveCrmRows[0]
                : null;
              const liveCustomerContext = liveCrmCustomer
                ? {
                    name: String(liveCrmCustomer.full_name ?? ''),
                    companyName: String(liveCrmCustomer.company_name ?? ''),
                    interestedProduct: liveCrmCustomer.interested_product
                      ? String(liveCrmCustomer.interested_product)
                      : undefined,
                    ...(await this.loadTrustedCustomerOperationalContext(
                      caller,
                      String(liveCrmCustomer.id),
                      caller.appUserId === 'portal-public-gateway',
                    )),
                  }
                : undefined;
              const customerOperationalEvidence = resolveCustomerOperationalEvidence(
                liveKnowledgeQuery,
                liveCustomerContext,
              );
              const citations = [
                ...verifiedMatches.map((match) => match.citation),
                ...customerOperationalEvidence.map((item) => item.citation),
              ];
              const priceGuardrailReason = detectPriceAmbiguityGuardrail(liveKnowledgeQuery, {
                tenantId: caller.tenantId,
              });
              const liveDataGuardrailReason = detectUnsupportedLiveBusinessDataIntent(liveKnowledgeQuery, {
                tenantId: caller.tenantId,
              });
              const canAnswerCurrentPriceFromDatedSnapshot =
                Boolean(liveDataGuardrailReason?.startsWith('قیمت ثبت‌شده در بستهٔ اسناد')) &&
                verifiedMatches.some((match) => isOwnerAuthorizedDatedCommercialEvidenceMatch(liveKnowledgeQuery, match));
              const hasVerifiedKnowledge =
                !priceGuardrailReason &&
                (verifiedMatches.length > 0 || customerOperationalEvidence.length > 0) &&
                (!liveDataGuardrailReason || canAnswerCurrentPriceFromDatedSnapshot);
              const groundedResponseText = priceGuardrailReason
                ? priceGuardrailReason + ' هیچ‌یک از مقادیر ثبت‌شده قیمت قطعی محسوب نمی‌شود؛ تعیین مبلغ نهایی باید به کارشناس فروش ارجاع شود.'
                : liveDataGuardrailReason && !canAnswerCurrentPriceFromDatedSnapshot
                  ? 'برای پاسخ قطعی باید اطلاعات جاری سامانه عملیاتی بررسی شود. من به منبع زندهٔ قیمت، موجودی یا وضعیت سفارش متصل نیستم و از روی سند ثابت عدد یا وضعیت اعلام نمی‌کنم؛ پاسخ نهایی باید توسط کارشناس تأیید شود.'
                  : customerOperationalEvidence.length > 0
                    ? formatCustomerOperationalEvidenceResponse(customerOperationalEvidence)
                    : verifiedMatches.length > 0
                      ? liveResponseText
                      : HONEST_PERSIAN_ABSTENTION_MESSAGE;
              const bestSimilarity =
                verifiedMatches[0]?.similarityScore ??
                customerOperationalEvidence[0]?.citation.similarityScore ??
                0;
              const aiRun: V1AiRunRecord = {
                id: aiRunId,
                tenantId: caller.tenantId,
                conversationId: existing.conversationId,
                queryText: spokenText,
                normalizedQuery: normalizePersianKnowledgeText(liveKnowledgeQuery),
                modelUsed: existing.modelUsed || 'gemini-3.1-flash-live-preview',
                providerMode: 'gemini_live_api',
                confidence: null,
                retrievalSimilarityScore: bestSimilarity,
                groundingStatus: hasVerifiedKnowledge ? 'grounded' : 'abstained',
                executedTools: [
                  ...(verifiedMatches.length > 0 ? ['search_tenant_knowledge'] : []),
                  ...(customerOperationalEvidence.length > 0 ? ['search_customer_operational_context'] : []),
                ],
                abstained: !hasVerifiedKnowledge,
                handoffTriggered: !hasVerifiedKnowledge,
                handoffReason: hasVerifiedKnowledge
                  ? null
                  : priceGuardrailReason ??
                    liveDataGuardrailReason ??
                    'در پایگاه دانش منتشرشده‌ی این کسب‌وکار مدرک معتبر برای پاسخ یافت نشد.',
                promptInjectionDetected: false,
                responseText: groundedResponseText,
                citations,
                createdTicketId: null,
                latencyMs: 0,
                inputTokens: 0,
                outputTokens: 0,
                providerError: hasVerifiedKnowledge
                  ? null
                  : priceGuardrailReason
                    ? 'PRICE_DISCLOSURE_GUARDRAIL'
                    : liveDataGuardrailReason
                      ? 'LIVE_OPERATIONAL_DATA_SOURCE_REQUIRED'
                      : 'LIVE_KNOWLEDGE_NO_MATCH',
                createdAt,
              };
              const liveAiTurn: OrchestrateAiTurnOutput = {
                aiRun,
                responseText: groundedResponseText,
                confidence: null,
                retrievalSimilarityScore: bestSimilarity,
                groundingStatus: hasVerifiedKnowledge ? 'grounded' : 'abstained',
                executedTools: [
                  ...(verifiedMatches.length > 0 ? ['search_tenant_knowledge'] : []),
                  ...(customerOperationalEvidence.length > 0 ? ['search_customer_operational_context'] : []),
                ],
                abstained: !hasVerifiedKnowledge,
                handoffTriggered: !hasVerifiedKnowledge,
                handoffReason: aiRun.handoffReason,
                promptInjectionDetected: false,
                citations,
                providerMode: 'gemini_live_api',
                providerError: aiRun.providerError ?? null,
                trace: [
                  { step: 1, name: 'gemini_live_audio', outcome: 'native duplex Live API response received' },
                  {
                    step: 2,
                    name: 'server_knowledge_revalidation',
                    outcome: hasVerifiedKnowledge
                      ? `server-revalidated ${verifiedMatches.length} published tenant and ${customerOperationalEvidence.length} same-customer CRM citation(s)`
                      : 'no authorized tenant or same-customer CRM evidence; replaced answer with safe abstention',
                  },
                ],
              };
              aiOutcome = {
                aiTurn: liveAiTurn,
                assistantName: assistantConfig.assistantName,
                autoCreateTicketOnHandoff: assistantConfig.autoCreateTicketOnHandoff,
                aiReservationId,
              };
            }
          } else {
            const orchestrated = await this.executePureVoiceAiOrchestration(caller, {
              queryText: spokenText,
              conversationId: existing.conversationId,
            });

            aiOutcome = {
              aiTurn: orchestrated.aiTurn,
              assistantName: orchestrated.assistantName,
              autoCreateTicketOnHandoff: orchestrated.autoCreateTicketOnHandoff,
              aiReservationId,
            };
          }

          // Persist AI output durably BEFORE TTS or atomic DB finalization.
          await checkpointTurn('ai_completed', {
            spokenText,
            aiResultJson: aiOutcome,
          });
        }

        // 5. External TTS Synthesis Stage (explicit awaited lease heartbeat before TTS;
        //    reuses durable tts_result_json checkpoint on recovery).
        let speechOut: {
          readonly audioBase64Wav: string;
          readonly audioMimeType: 'audio/wav';
          readonly synthesizedBy: 'gemini_tts';
        } | null;
        if (liveResponseText) {
          // Gemini Live already streams audio in the browser; no placeholder is persisted.
          speechOut = null;
          await renewTurnLease();
          await checkpointTurn('tts_completed', { ttsResultJson: null });
        } else if (currentStage === 'tts_completed') {
          speechOut = checkpointTtsResult;
        } else {
          await renewTurnLease();
          speechOut = this.ttsAdapter
            ? await this.ttsAdapter(aiOutcome.aiTurn.responseText)
            : await synthesizePersianSpeechWavBase64(
                aiOutcome.aiTurn.responseText,
                this.env as Record<string, string | undefined>,
              );
          await checkpointTurn('tts_completed', { ttsResultJson: speechOut });
        }

        // 6. Single Atomic PostgreSQL Finalization Transaction.
        //    Passes ONLY turn deltas so the DB locks voice_sessions FOR UPDATE and appends
        //    onto the latest committed transcript & turn_count without stale overwrites.
        const timeStr = new Date().toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        const turnSuffix = aiOutcome.aiTurn.aiRun.id.replace(/-/g, '').slice(0, 10);
        const redactedPlaceholder = '[ذخیره متن رونوشت صوتی به درخواست تنظیمات حریم خصوصی مشتری غیرفعال است]';
        const customerTurnEntry: V1VoiceTurnEntry = {
          id: `vt-c-${turnSuffix}`,
          speaker: 'customer',
          speakerLabel: existing.customerName,
          text: redactByConsent ? redactedPlaceholder : spokenText,
          timestamp: timeStr,
        };
        const aiTurnEntry: V1VoiceTurnEntry = {
          id: `vt-a-${turnSuffix}`,
          speaker: 'ai_voice',
          speakerLabel:
            existing.connectionMode === 'live_webrtc'
              ? 'دستیار صوتی رادموکس'
              : 'دستیار رادموکس (Text-Relay)',
          text: redactByConsent ? redactedPlaceholder : aiOutcome.aiTurn.responseText,
          timestamp: timeStr,
          confidence: aiOutcome.aiTurn.confidence,
          citations: aiOutcome.aiTurn.citations,
          audioBase64Wav: liveResponseText || redactByConsent ? null : speechOut?.audioBase64Wav ?? null,
        };

        const finalElapsedSeconds = computeElapsedSeconds();

        const finalized = await finalizeTurnAtomic({
          end_session_only: false,
          end_session: Boolean(input.endSession),
          interrupted: Boolean(input.interrupted),
          duration_seconds: finalElapsedSeconds,
          spoken_text: redactByConsent ? redactedPlaceholder : spokenText,
          response_text: redactByConsent ? redactedPlaceholder : aiOutcome.aiTurn.responseText,
          normalized_query: redactByConsent ? '' : aiOutcome.aiTurn.aiRun.normalizedQuery,
          assistant_name: aiOutcome.assistantName,
          ai_run_id: aiOutcome.aiTurn.aiRun.id,
          model_used: aiOutcome.aiTurn.aiRun.modelUsed,
          provider_mode: aiOutcome.aiTurn.providerMode,
          confidence: aiOutcome.aiTurn.confidence,
          abstained: aiOutcome.aiTurn.abstained,
          handoff_triggered: aiOutcome.aiTurn.handoffTriggered,
          handoff_reason: aiOutcome.aiTurn.handoffReason,
          create_handoff_ticket: aiOutcome.autoCreateTicketOnHandoff,
          prompt_injection_detected: aiOutcome.aiTurn.promptInjectionDetected,
          latency_ms: aiOutcome.aiTurn.aiRun.latencyMs,
          input_tokens: aiOutcome.aiTurn.aiRun.inputTokens ?? 0,
          output_tokens: aiOutcome.aiTurn.aiRun.outputTokens ?? 0,
          provider_error: aiOutcome.aiTurn.providerError,
          citations: aiOutcome.aiTurn.citations,
          customer_turn_entry: customerTurnEntry,
          ai_turn_entry: aiTurnEntry,
          voice_reservation_id: activeRes?.reservationId ?? null,
          ai_reservation_id: aiOutcome.aiReservationId ?? null,
          ai_turn_snapshot: aiOutcome.aiTurn,
          audio_output_base64_wav: liveResponseText ? null : speechOut?.audioBase64Wav ?? null,
          audio_mime_type: liveResponseText ? null : speechOut?.audioMimeType ?? null,
        });
        return redactByConsent
          ? {
              ...finalized,
              session: {
                ...finalized.session,
                transcriptRedactedByConsent: true,
              },
            }
          : finalized;
      } catch (err) {
        const errCode =
          err instanceof V1AuthError ? err.errorCode : 'VOICE_TURN_EXECUTION_ERROR';
        const errMsg = err instanceof Error ? err.message : String(err ?? '');

        const isLeaseOrTerminalConflict =
          err instanceof V1AuthError &&
          (err.errorCode === 'VOICE_TURN_LEASE_LOST' ||
            err.errorCode === 'IDEMPOTENCY_CONFLICT' ||
            err.errorCode === 'VOICE_TURN_NEEDS_RECONCILIATION' ||
            err.errorCode === 'VOICE_SESSION_ALREADY_COMPLETED');

        if (validatedTurnKey && leaseToken && !turnCommitted) {
          if (!irreversibleStarted && currentStage === 'validating') {
            // Safe pre-commit abort: ZERO irreversible side effects have occurred.
            try {
              await this.restRequest<any[]>('rpc/radmux_abort_voice_turn_idempotency', {
                method: 'POST',
                preferServiceRole: true,
                body: JSON.stringify({
                  p_tenant_id: caller.tenantId,
                  p_voice_session_id: sessionId,
                  p_idempotency_key: validatedTurnKey,
                  p_lease_token: leaseToken,
                }),
              });
            } catch {
              // Lease expires automatically if abort RPC is unreachable.
            }
            if (aiReservationId) {
              try {
                await this.releaseTenantQuota(caller, aiReservationId, 'voice_turn_pre_commit_abort');
              } catch {
                // Reservation expires by TTL if release RPC fails.
              }
            }
          } else if (!isLeaseOrTerminalConflict) {
            // Post-side-effect failure: NEVER delete/abort the idempotency record!
            // - If in ai_executing (uncertain external AI outcome): transition to
            //   needs_reconciliation so retries never silently duplicate model calls.
            // - If in ai_completed or tts_completed (durable checkpoint persisted):
            //   yield the lease cleanly while keeping stage & checkpoint intact so the
            //   next retry resumes immediately without re-running completed AI/TTS stages.
            try {
              if (currentStage === 'ai_completed' || currentStage === 'tts_completed') {
                await this.restRequest<any[]>('rpc/radmux_checkpoint_voice_turn', {
                  method: 'POST',
                  preferServiceRole: true,
                  body: JSON.stringify({
                    p_tenant_id: caller.tenantId,
                    p_voice_session_id: sessionId,
                    p_idempotency_key: validatedTurnKey,
                    p_lease_token: leaseToken,
                    p_stage: currentStage,
                    p_error_code: errCode,
                    p_error_message: errMsg.slice(0, 400),
                    p_release_lease: true,
                  }),
                });
              } else {
                await this.restRequest<any[]>('rpc/radmux_checkpoint_voice_turn', {
                  method: 'POST',
                  preferServiceRole: true,
                  body: JSON.stringify({
                    p_tenant_id: caller.tenantId,
                    p_voice_session_id: sessionId,
                    p_idempotency_key: validatedTurnKey,
                    p_lease_token: leaseToken,
                    p_stage: 'needs_reconciliation',
                    p_error_code: errCode,
                    p_error_message: errMsg.slice(0, 400),
                    p_release_lease: false,
                  }),
                });
              }
            } catch {
              // If DB already committed (e.g., lost HTTP response after commit) or lease
              // expired, this checkpoint call is safely rejected by PostgreSQL fencing.
            }
          }
        } else if (!validatedTurnKey && !turnCommitted && aiReservationId && !irreversibleStarted) {
          try {
            await this.releaseTenantQuota(caller, aiReservationId, 'voice_turn_failed');
          } catch {
            // Reservation expires by TTL.
          }
        }
        throw err;
      }
    };

    if (!turnBindingKey || !turnRequestHash) {
      return executeVoiceTurnOnce();
    }

    const promise = executeVoiceTurnOnce();
    this.voiceTurnInFlight.set(turnBindingKey, { requestHash: turnRequestHash, promise });
    try {
      return await promise;
    } finally {
      this.voiceTurnInFlight.delete(turnBindingKey);
    }
  }

  public async listTeamMembers(caller: V1CallerContext): Promise<V1TeamMemberRecord[]> {
    assertCallerPermission(caller, 'memberships.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `memberships?tenant_id=eq.${caller.tenantId}&select=id,tenant_id,status,created_at,app_users!inner(id,display_name,email,last_seen_at),roles!fk_memberships_tenant_role!inner(id,name,description)`,
      { caller },
    );

    return rows.map((r) => {
      const roleName = (r.roles?.name ?? 'viewer') as SystemRoleName;
      return {
        id: r.id,
        tenantId: r.tenant_id,
        fullName: r.app_users?.display_name ?? 'عضو تیم',
        email: r.app_users?.email ?? '',
        roleName,
        roleTitleFa: r.roles?.description ?? roleName,
        departmentFa: 'تیم عملیاتی مستأجر',
        status: r.status,
        permissions: ROLE_PERMISSION_MATRIX[roleName] ?? ROLE_PERMISSION_MATRIX.viewer,
        activeConversations: 0,
        lastActiveAt: r.app_users?.last_seen_at ?? r.created_at,
      };
    });
  }

  public async inviteTeamMember(
    caller: V1CallerContext,
    input: {
      readonly fullName: string;
      readonly email: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
    },
  ): Promise<V1TeamMemberRecord> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    assertCanInviteRole(caller, input.roleName);

    const fullName = (input.fullName ?? '').trim();
    const email = (input.email ?? '').trim().toLowerCase();
    if (!fullName || !email || !email.includes('@')) {
      throw new V1AuthError(
        400,
        'INVALID_MEMBER_INPUT',
        'نام کامل و ایمیل معتبر همکار الزامی است.',
      );
    }

    const roleRows = await this.restRequest<any[]>(
      `roles?tenant_id=eq.${caller.tenantId}&name=eq.${encodeURIComponent(input.roleName)}&select=id,name,description&limit=1`,
      { caller },
    );
    const targetRole = roleRows[0];
    if (!targetRole) {
      throw new V1AuthError(400, 'ROLE_NOT_FOUND_IN_TENANT', `نقش «${input.roleName}» در مستأجر یافت نشد.`);
    }

    const existingUsers = await this.restRequest<any[]>(
      `app_users?email=eq.${encodeURIComponent(email)}&select=id,display_name,email&limit=1`,
      { caller, preferServiceRole: true },
    );
    let userId = existingUsers[0]?.id as string | undefined;
    if (!userId) {
      userId = randomUUID();
      await this.restRequest<any[]>('app_users', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          id: userId,
          firebase_uid: `invited:${randomBytes(12).toString('hex')}`,
          email,
          display_name: fullName,
          status: 'invited',
        }),
      });
    }

    const membershipId = randomUUID();
    await this.restRequest<any[]>('memberships', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id: membershipId,
        tenant_id: caller.tenantId,
        app_user_id: userId,
        role_id: targetRole.id,
        status: 'invited',
      }),
    });

    return {
      id: membershipId,
      tenantId: caller.tenantId,
      fullName,
      email,
      roleName: input.roleName,
      roleTitleFa: targetRole.description ?? input.roleName,
      departmentFa: (input.departmentFa ?? '').trim() || 'پشتیبانی و فروش',
      status: 'invited',
      permissions: ROLE_PERMISSION_MATRIX[input.roleName] ?? ROLE_PERMISSION_MATRIX.viewer,
      activeConversations: 0,
      lastActiveAt: new Date().toISOString(),
    };
  }

  public async getWorkspaceSettings(caller: V1CallerContext): Promise<V1WorkspaceSettingsRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const [tenantRows, settingsRows] = await Promise.all([
      this.restRequest<any[]>(`tenants?id=eq.${caller.tenantId}&select=*&limit=1`, { caller }),
      this.restRequest<any[]>(
        `tenant_settings?tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
        { caller },
      ),
    ]);
    const t = tenantRows[0];
    const s = settingsRows[0]?.settings_json ?? {};
    if (!t) {
      throw new V1AuthError(404, 'TENANT_NOT_FOUND', 'مستأجر مورد نظر یافت نشد.');
    }
    return {
      tenantId: t.id,
      tenantSlug: t.slug,
      displayNameFa: s.displayNameFa ?? t.name,
      legalNameFa: s.legalNameFa ?? '',
      supportPhone: s.supportPhone ?? '',
      supportEmail: s.supportEmail ?? '',
      workingHoursFa: s.workingHoursFa ?? '',
      primaryDomain: s.primaryDomain ?? 'localhost',
      customerPortalRegistrationEnabled: Boolean(s.customerPortalRegistrationEnabled),
      updatedAt: settingsRows[0]?.updated_at ?? t.updated_at,
    };
  }

  public async updateWorkspaceSettings(
    caller: V1CallerContext,
    patch: Partial<Omit<V1WorkspaceSettingsRecord, 'tenantId' | 'updatedAt'>>,
  ): Promise<V1WorkspaceSettingsRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const current = await this.getWorkspaceSettings(caller);
    const merged: V1WorkspaceSettingsRecord = {
      ...current,
      ...patch,
      tenantId: caller.tenantId,
      customerPortalRegistrationEnabled:
        patch.customerPortalRegistrationEnabled !== undefined
          ? Boolean(patch.customerPortalRegistrationEnabled)
          : current.customerPortalRegistrationEnabled,
      updatedAt: new Date().toISOString(),
    };

    const existingSettings = await this.restRequest<any[]>(
      `tenant_settings?tenant_id=eq.${caller.tenantId}&select=tenant_id,settings_json&limit=1`,
      { caller },
    );
    const prevJson = existingSettings[0]?.settings_json ?? {};
    const nextJson = {
      ...prevJson,
      displayNameFa: merged.displayNameFa,
      legalNameFa: merged.legalNameFa,
      supportPhone: merged.supportPhone,
      supportEmail: merged.supportEmail,
      workingHoursFa: merged.workingHoursFa,
      primaryDomain: merged.primaryDomain,
      customerPortalRegistrationEnabled: merged.customerPortalRegistrationEnabled,
    };

    if (existingSettings[0]) {
      await this.restRequest<any[]>(`tenant_settings?tenant_id=eq.${caller.tenantId}`, {
        method: 'PATCH',
        caller,
        body: JSON.stringify({ settings_json: nextJson, updated_at: merged.updatedAt }),
      });
    } else {
      await this.restRequest<any[]>('tenant_settings', {
        method: 'POST',
        caller,
        body: JSON.stringify({
          tenant_id: caller.tenantId,
          locale: 'fa-IR',
          timezone: 'Asia/Tehran',
          settings_json: nextJson,
        }),
      });
    }

    return merged;
  }

  public async updateTeamMember(
    caller: V1CallerContext,
    membershipId: string,
    patch: Parameters<V1DomainRepository['updateTeamMember']>[2],
  ): Promise<V1TeamMemberRecord> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);

    const rows = await this.restRequest<any[]>(
      `memberships?id=eq.${encodeURIComponent(membershipId)}&select=id,tenant_id,status,role_id&limit=1`,
      { caller },
    );
    const existing = rows[0];
    if (!existing) {
      throw new V1AuthError(404, 'MEMBERSHIP_NOT_FOUND', 'عضویت همکار مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenant_id);

    const currentRoleRows = await this.restRequest<any[]>(
      `roles?id=eq.${encodeURIComponent(existing.role_id)}&tenant_id=eq.${caller.tenantId}&select=name&limit=1`,
      { caller },
    );
    const currentRoleName = currentRoleRows[0]?.name as SystemRoleName | undefined;
    if (!currentRoleName || !ROLE_PERMISSION_MATRIX[currentRoleName]) {
      throw new V1AuthError(409, 'CURRENT_MEMBER_ROLE_INVALID', 'نقش فعلی عضو تیم در پایگاه داده معتبر نیست.');
    }
    if (currentRoleName === 'tenant_owner' && patch.status && patch.status !== 'active') {
      throw new V1AuthError(403, 'OWNER_ROLE_IMMUTABLE', 'عضویت مالک اصلی مستأجر قابل تعلیق یا لغو نیست.');
    }
    if (patch.roleName && patch.roleName !== currentRoleName) {
      if (currentRoleName === 'tenant_owner') {
        throw new V1AuthError(403, 'OWNER_ROLE_IMMUTABLE', 'نقش مالک اصلی مستأجر قابل تغییر نیست.');
      }
      assertCanInviteRole(caller, patch.roleName);
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.status) {
      updatePayload.status = patch.status;
    }
    if (patch.roleName) {
      const roleRows = await this.restRequest<any[]>(
        `roles?tenant_id=eq.${caller.tenantId}&name=eq.${encodeURIComponent(patch.roleName)}&select=id&limit=1`,
        { caller },
      );
      if (!roleRows[0]) {
        throw new V1AuthError(400, 'ROLE_NOT_FOUND_IN_TENANT', 'نقش مورد نظر در مستأجر یافت نشد.');
      }
      updatePayload.role_id = roleRows[0].id;
    }

    await this.restRequest<any[]>(
      `memberships?id=eq.${encodeURIComponent(membershipId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        body: JSON.stringify(updatePayload),
      },
    );

    const allMembers = await this.listTeamMembers(caller);
    const updated = allMembers.find((m) => m.id === membershipId);
    if (!updated) {
      throw new V1AuthError(404, 'MEMBERSHIP_NOT_FOUND', 'عضویت همکار پس از بروزرسانی یافت نشد.');
    }
    return updated;
  }

  public async listOperatorNotifications(caller: V1CallerContext): Promise<V1NotificationRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `notifications?tenant_id=eq.${caller.tenantId}&recipient_scope=eq.operator&select=*&order=created_at.desc&limit=50`,
      { caller },
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      recipientScope: 'operator',
      recipientType: 'operator',
      recipientAppUserId: r.recipient_app_user_id ?? null,
      recipientUserId: r.recipient_app_user_id ?? null,
      recipientCustomerId: r.recipient_customer_id ?? null,
      category: r.category,
      severity: r.severity,
      title: r.title,
      body: r.body,
      actionUrl: r.action_url ?? null,
      referenceType: r.reference_type ?? null,
      referenceId: r.reference_id ?? null,
      isRead: Boolean(r.is_read),
      readAt: r.read_at ?? null,
      createdAt: r.created_at,
    }));
  }

  public async markOperatorNotificationRead(
    caller: V1CallerContext,
    notificationId: string,
  ): Promise<V1NotificationRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const nowIso = new Date().toISOString();
    const filter =
      notificationId === 'all'
        ? `notifications?tenant_id=eq.${caller.tenantId}&recipient_scope=eq.operator&is_read=eq.false`
        : `notifications?id=eq.${encodeURIComponent(notificationId)}&tenant_id=eq.${caller.tenantId}&recipient_scope=eq.operator`;
    const rows = await this.restRequest<any[]>(filter, {
      method: 'PATCH',
      caller,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({ is_read: true, read_at: nowIso }),
    });
    const r = rows[0];
    return {
      id: r?.id ?? notificationId,
      tenantId: caller.tenantId,
      recipientScope: 'operator',
      recipientType: 'operator',
      recipientAppUserId: r?.recipient_app_user_id ?? null,
      recipientCustomerId: r?.recipient_customer_id ?? null,
      category: r?.category ?? 'system',
      severity: r?.severity ?? 'info',
      title: r?.title ?? 'اعلان خوانده شد',
      body: r?.body ?? '',
      referenceType: r?.reference_type ?? null,
      referenceId: r?.reference_id ?? null,
      isRead: true,
      readAt: nowIso,
      createdAt: r?.created_at ?? nowIso,
    };
  }

  public async getProductHealthReadinessMatrix(
    caller: V1CallerContext,
  ): Promise<V1ProductHealthReadinessMatrix> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const [docs, widgetInstallation, convs, tickets] = await Promise.all([
      this.listKnowledgeDocuments(caller),
      this.getWidgetInstallation(caller).catch(() => null),
      this.listConversations(caller).catch(() => []),
      this.listTickets(caller).catch(() => []),
    ]);
    const publishedDocs = docs.filter(
      (d) => d.status === 'published' && d.approvalState === 'published',
    );
    const totalChunksCount = publishedDocs.reduce((acc, d) => acc + d.chunkCount, 0);
    return buildProductHealthReadinessMatrix({
      tenantId: caller.tenantId,
      runtimeMode: 'live_supabase',
      env: this.env,
      publishedDocs,
      totalChunksCount,
      widgetInstallation,
      totalConversationsCount: convs.length,
      totalTicketsCount: tickets.length,
    });
  }

  private createInternalPortalGatewayCaller(
    tenantId: string,
    fullName: string,
    email?: string,
    firebaseUid = 'portal-public-gateway',
  ): V1CallerContext {
    return {
      tenantId,
      appUserId: 'portal-public-gateway',
      firebaseUid,
      email: email ?? null,
      displayName: fullName,
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: false,
    };
  }

  private mapPortalAccountRow(r: any): V1CustomerPortalAccountRecord {
    const notifPrefs = r.notification_preferences_json ?? r.notification_preferences ?? {};
    const consentPrefs = r.consent_preferences_json ?? {};
    return {
      id: r.id,
      tenantId: r.tenant_id,
      customerId: r.customer_id,
      appUserId: r.app_user_id ?? null,
      firebaseUid: r.firebase_uid,
      email: r.email ?? '',
      phone: r.phone ?? '',
      fullName: r.full_name ?? 'مشتری پرتال',
      companyName: r.company_name ?? '',
      status: r.status ?? 'active',
      locale: r.locale ?? 'fa-IR',
      preferredLanguage: 'fa-IR',
      timezone: r.timezone ?? 'Asia/Tehran',
      notificationPreferences: {
        emailReplies: notifPrefs.emailReplies ?? true,
        inAppReplies: notifPrefs.inAppReplies ?? true,
        ticketStatusUpdates: notifPrefs.ticketStatusUpdates ?? true,
        emailAlerts: notifPrefs.emailAlerts ?? true,
        smsAlerts: notifPrefs.smsAlerts ?? true,
        inAppAlerts: notifPrefs.inAppAlerts ?? true,
      },
      consentPreferences: {
        aiConversationStorage: Boolean(consentPrefs.aiConversationStorage ?? false),
        voiceTranscriptStorage: Boolean(consentPrefs.voiceTranscriptStorage ?? false),
        marketingFollowup: Boolean(consentPrefs.marketingFollowup ?? false),
      },
      recordingConsent: Boolean(r.recording_consent ?? false),
      privacyConsent: Boolean(r.privacy_consent ?? false),
      emailVerified: Boolean(r.email_verified ?? false),
      consentVersion: r.consent_version ?? 'v1.0',
      consentUpdatedAt: r.consent_updated_at ?? null,
      consentRevokedAt: r.consent_revoked_at ?? null,
      consentSource: r.consent_source ?? null,
      deletionRequestedAt: r.deletion_requested_at ?? null,
      lastSeenAt: r.last_seen_at ?? r.updated_at,
      lastLoginAt: r.last_login_at ?? r.last_seen_at ?? r.updated_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public async createCustomerClaimInvitation(
    caller: V1CallerContext,
    input: {
      readonly customerId: string;
      readonly invitedEmail?: string;
      readonly expiresInHours?: number;
    },
  ): Promise<{
    readonly invitation: V1CustomerClaimInvitationRecord;
    readonly rawClaimToken: string;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const customer = await this.getCustomerById(caller, input.customerId);

    const rawClaimToken = `claim_${randomBytes(18).toString('hex')}`;
    const tokenHash = computeSha256Hex(rawClaimToken);
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const hours = Math.max(1, Math.min(168, input.expiresInHours ?? 48));
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const invitedEmail = input.invitedEmail?.trim().toLowerCase() || customer.email || null;

    await this.restRequest<any[]>('customer_claim_invitations', {
      method: 'POST',
      caller,
      preferServiceRole: true,
      body: JSON.stringify({
        id,
        tenant_id: caller.tenantId,
        customer_id: customer.id,
        claim_token_hash: tokenHash,
        invited_email: invitedEmail,
        status: 'pending',
        expires_at: expiresAt,
        created_by_user_id: isUuidString(caller.appUserId) ? caller.appUserId : null,
        created_at: nowIso,
      }),
    });

    return {
      invitation: {
        id,
        tenantId: caller.tenantId,
        customerId: customer.id,
        claimTokenHash: tokenHash,
        invitedEmail,
        status: 'pending',
        expiresAt,
        redeemedByFirebaseUid: null,
        redeemedAt: null,
        createdAt: nowIso,
      },
      rawClaimToken,
    };
  }

  public async associateOrGetCustomerPortalOverview(input: {
    readonly tenantId: string;
    readonly firebaseUid: string;
    readonly customerId?: string;
    readonly trustedTestCustomerId?: string;
    readonly emailVerified?: boolean;
    readonly claimToken?: string;
    readonly firebaseIdToken?: string;
    readonly email?: string;
    readonly phone?: string;
    readonly fullName?: string;
    readonly companyName?: string;
    readonly city?: string;
  }): Promise<V1CustomerPortalOverviewDto> {
    const tenantId = (input.tenantId ?? '').trim() || DEFAULT_SANDBOX_TENANT_ID;
    const firebaseUid = (input.firebaseUid ?? '').trim();
    if (!firebaseUid) {
      throw new V1AuthError(401, 'PORTAL_UNAUTHENTICATED', 'شناسه کاربری مشتری معتبر نیست.');
    }

    const gatewayCaller = this.createInternalPortalGatewayCaller(
      tenantId,
      input.fullName ?? 'مشتری پرتال',
      input.email,
      firebaseUid,
    );
    const accountRows = await this.restRequest<any[]>(
      `customer_portal_accounts?tenant_id=eq.${tenantId}&firebase_uid=eq.${encodeURIComponent(firebaseUid)}&select=*&limit=1`,
      { preferServiceRole: true },
    );

    let accountRow = accountRows[0];
    let customerId = String(accountRow?.customer_id ?? '');
    let customerRow: any = undefined;

    if (customerId) {
      const custRows = await this.restRequest<any[]>(
        `customers?id=eq.${encodeURIComponent(customerId)}&tenant_id=eq.${tenantId}&deleted_at=is.null&select=*&limit=1`,
        { preferServiceRole: true },
      );
      customerRow = custRows[0];
    }

    if (accountRow) {
      const rawClaimToken = (input.claimToken ?? '').trim();
      if (rawClaimToken) {
        const tokenHash = computeSha256Hex(rawClaimToken);
        const claimRows = await this.restRequest<any[]>(
          `customer_claim_invitations?tenant_id=eq.${tenantId}&claim_token_hash=eq.${encodeURIComponent(tokenHash)}&status=eq.pending&select=id,customer_id,invited_email,expires_at&limit=1`,
          { preferServiceRole: true },
        );
        const invitation = claimRows[0];
        if (!invitation || new Date(String(invitation.expires_at)).getTime() <= Date.now()) {
          throw new V1AuthError(
            403,
            'INVALID_CUSTOMER_CLAIM_TOKEN',
            'کد اتصال پرونده نامعتبر، منقضی یا قبلاً استفاده شده است.',
          );
        }
        const cleanEmail = (input.email ?? '').trim().toLowerCase();
        if (
          invitation.invited_email &&
          String(invitation.invited_email).trim().toLowerCase() !== cleanEmail
        ) {
          throw new V1AuthError(
            403,
            'CLAIM_TOKEN_EMAIL_MISMATCH',
            'ایمیل حساب شما با ایمیل ثبت‌شده در دعوت‌نامه پرونده مطابقت ندارد.',
          );
        }
        if (String(invitation.customer_id) !== String(accountRow.customer_id)) {
          throw new V1AuthError(
            409,
            'CUSTOMER_PORTAL_ACCOUNT_ALREADY_LINKED',
            'این حساب پرتال قبلاً به یک پرونده CRM متصل شده است. برای جلوگیری از جداشدن مکالمات و سوابق قبلی، کد جدید نمی‌تواند پرونده متصل را خودکار جابه‌جا کند؛ مدیر سازمان باید اتصال یا ادغام سوابق را بررسی کند. کد دعوت مصرف نشده است.',
          );
        }
        const redeemedRows = await this.restRequest<any[]>(
          `customer_claim_invitations?id=eq.${encodeURIComponent(String(invitation.id))}&tenant_id=eq.${tenantId}&status=eq.pending`,
          {
            method: 'PATCH',
            preferServiceRole: true,
            extraHeaders: { Prefer: 'return=representation' },
            body: JSON.stringify({
              status: 'redeemed',
              redeemed_by_firebase_uid: firebaseUid,
              redeemed_at: new Date().toISOString(),
            }),
          },
        );
        if (!redeemedRows[0]) {
          throw new V1AuthError(
            403,
            'INVALID_CUSTOMER_CLAIM_TOKEN',
            'کد اتصال پرونده هم‌زمان استفاده شده یا دیگر معتبر نیست.',
          );
        }
      }
      const seenIso = new Date().toISOString();
      await this.restRequest<any[]>(
        `customer_portal_accounts?id=eq.${encodeURIComponent(String(accountRow.id))}&tenant_id=eq.${tenantId}`,
        {
          method: 'PATCH',
          preferServiceRole: true,
          body: JSON.stringify({
            last_login_at: seenIso,
            last_seen_at: seenIso,
            ...(input.emailVerified !== undefined ? { email_verified: Boolean(input.emailVerified) } : {}),
            updated_at: seenIso,
          }),
        },
      );
      accountRow = {
        ...accountRow,
        last_login_at: seenIso,
        last_seen_at: seenIso,
        ...(input.emailVerified !== undefined ? { email_verified: Boolean(input.emailVerified) } : {}),
        updated_at: seenIso,
      };
    }

    if (!accountRow) {
      const cleanEmail = (input.email ?? '').trim().toLowerCase();
      const rawClaimToken = (input.claimToken ?? '').trim();
      const trustedTestCustId = (input.trustedTestCustomerId ?? '').trim();

      if (rawClaimToken) {
        const claimRows = await this.restRequest<Array<{
          portal_account_json: Record<string, any>;
          customer_json: Record<string, any>;
        }>>('rpc/radmux_claim_customer_portal_account', {
          method: 'POST',
          preferServiceRole: true,
          body: JSON.stringify({
            p_tenant_id: tenantId,
            p_claim_token_hash: computeSha256Hex(rawClaimToken),
            p_firebase_uid: firebaseUid,
            p_email: cleanEmail,
            p_email_verified: Boolean(input.emailVerified),
            p_full_name: input.fullName?.trim() || '',
            p_company_name: input.companyName?.trim() || '',
            p_phone: input.phone?.trim() || '',
          }),
        });
        const claim = claimRows[0];
        if (!claim?.portal_account_json?.id || !claim?.customer_json?.id) {
          throw new V1AuthError(
            502,
            'CUSTOMER_CLAIM_PROVISIONING_FAILED',
            'اتصال یک‌باره پرونده مشتری به حساب پرتال به‌صورت اتمیک کامل نشد.',
          );
        }
        accountRow = claim.portal_account_json;
        customerRow = claim.customer_json;
        customerId = String(customerRow.id);
      } else if (trustedTestCustId) {
        const custRows = await this.restRequest<any[]>(
          `customers?id=eq.${encodeURIComponent(trustedTestCustId)}&tenant_id=eq.${tenantId}&deleted_at=is.null&select=*&limit=1`,
          { preferServiceRole: true },
        );
        if (custRows[0]) {
          customerRow = custRows[0];
          customerId = customerRow.id;
        }
      } else {
        // Self-registration requires explicit tenant-level customerPortalRegistrationEnabled === true.
        // NEVER auto-merge an existing CRM profile by email, phone, name, company, or customerId!
        const settingsRows = await this.restRequest<any[]>(
          `tenant_settings?tenant_id=eq.${encodeURIComponent(tenantId)}&select=settings_json&limit=1`,
          { preferServiceRole: true },
        );
        const registrationAllowed = Boolean(
          settingsRows[0]?.settings_json?.customerPortalRegistrationEnabled,
        );
        if (!registrationAllowed) {
          throw new V1AuthError(
            403,
            'CUSTOMER_SELF_REGISTRATION_DISABLED',
            'ثبت‌نام آزاد مشتریان در این شرکت غیرفعال است. برای اتصال به پرونده خود به کد دعوت اختصاصی (Claim Token) از طرف شرکت نیاز دارید.',
          );
        }
      }

      // Self-registration: NEVER link existing CRM customer by phone, name, company, or client customerId!
      if (!customerRow) {
        const createdCustomer = await this.createCustomer(gatewayCaller, {
          fullName: input.fullName?.trim() || 'مشتری درگاه آنلاین',
          companyName: input.companyName?.trim() || 'مشتری حقیقی / مستقل',
          phone: input.phone?.trim() || '',
          email: cleanEmail || `${firebaseUid}@portal.radmux.ir`,
          city: input.city?.trim() || '',
          segment: 'owner_operator',
          leadStage: 'new_lead',
          interestedProduct: 'استعلام از درگاه مشتری',
          tags: ['درگاه مشتری'],
          notesSummary: 'حساب کاربری ایجادشده از طریق درگاه مشتریان (Application B)',
        });
        customerId = createdCustomer.id;
        const reloaded = await this.restRequest<any[]>(
          `customers?id=eq.${encodeURIComponent(customerId)}&select=*&limit=1`,
          { preferServiceRole: true },
        );
        customerRow = reloaded[0];
      }

      if (!accountRow) {
        const createdAccRows = await this.restRequest<any[]>('customer_portal_accounts', {
          method: 'POST',
          preferServiceRole: true,
          extraHeaders: { Prefer: 'return=representation' },
          body: JSON.stringify({
            id: randomUUID(),
          tenant_id: tenantId,
          customer_id: customerId,
          firebase_uid: firebaseUid,
          email: (cleanEmail || customerRow.email || '').toLowerCase(),
          email_verified: Boolean(input.emailVerified),
          full_name: input.fullName?.trim() || customerRow.full_name || 'مشتری درگاه آنلاین',
          company_name: input.companyName?.trim() || customerRow.company_name || '',
          phone: input.phone?.trim() || customerRow.phone || '',
          recording_consent: false,
          privacy_consent: false,
          consent_preferences_json: {
            aiConversationStorage: false,
            voiceTranscriptStorage: false,
            marketingFollowup: false,
          },
          consent_version: 'v1.0',
          consent_source: 'portal_registration',
            status: 'active',
          }),
        });
        accountRow = createdAccRows[0];
      }
    }

    const account = this.mapPortalAccountRow({
      ...accountRow,
      full_name: accountRow.full_name ?? customerRow.full_name,
      company_name: accountRow.company_name ?? customerRow.company_name,
    });
    const customer = this.mapCustomerRow(customerRow);
    const resolvedPortalCaller: V1CustomerPortalCallerContext = {
      tenantId,
      portalAccountId: account.id,
      customerId: customer.id,
      firebaseUid: account.firebaseUid,
      email: account.email,
      phone: account.phone,
      fullName: account.fullName,
      companyName: account.companyName,
      emailVerified: Boolean(account.emailVerified),
      isSandboxMode: false,
    };

    const [conversations, tickets, notifications, voiceSessions, settings] = await Promise.all([
      this.listCustomerPortalConversations(resolvedPortalCaller),
      this.listCustomerPortalTickets(resolvedPortalCaller),
      this.listCustomerPortalNotifications(resolvedPortalCaller),
      this.listCustomerPortalVoiceSessions(resolvedPortalCaller),
      this.getWorkspaceSettings(gatewayCaller),
    ]);

    const openConversationsCount = conversations.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed',
    ).length;
    const openTicketsCount = tickets.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;
    const resolvedTicketsCount = tickets.filter(
      (t) => t.status === 'resolved' || t.status === 'closed',
    ).length;
    const unreadNotificationsCount = notifications.filter((n) => !n.isRead).length;

    return {
      account,
      customer,
      tenantDisplayNameFa: settings.displayNameFa,
      supportPhone: settings.supportPhone,
      supportEmail: settings.supportEmail,
      workingHoursFa: settings.workingHoursFa,
      tenantBranding: {
        tenantId: settings.tenantId,
        tenantSlug: settings.tenantSlug,
        displayNameFa: settings.displayNameFa,
        supportPhone: settings.supportPhone,
        supportEmail: settings.supportEmail,
        workingHoursFa: settings.workingHoursFa,
      },
      stats: {
        activeConversationsCount: openConversationsCount,
        openConversationsCount,
        totalConversationsCount: conversations.length,
        openTicketsCount,
        resolvedTicketsCount,
        totalTicketsCount: tickets.length,
        unreadNotificationsCount,
        voiceSessionsCount: voiceSessions.length,
      },
      recentConversations: conversations.slice(0, 5),
      recentTickets: tickets.slice(0, 5),
      unreadNotifications: notifications.filter((n) => !n.isRead).slice(0, 5),
    };
  }

  public async updateCustomerPortalProfile(
    portalCaller: V1CustomerPortalCallerContext,
    patch: Parameters<V1DomainRepository['updateCustomerPortalProfile']>[1],
  ): Promise<V1CustomerPortalOverviewDto> {
    const overview = await this.associateOrGetCustomerPortalOverview({
      tenantId: portalCaller.tenantId,
      firebaseUid: portalCaller.firebaseUid,
      emailVerified: portalCaller.emailVerified,
    });
    const current = overview.account;
    const nowIso = new Date().toISOString();

    const nextFullName = patch.fullName?.trim() || current.fullName;
    const nextCompanyName =
      patch.companyName !== undefined ? patch.companyName.trim() : current.companyName;
    const nextPhone = patch.phone?.trim() || current.phone;
    const nextNotif = patch.notificationPreferences
      ? { ...current.notificationPreferences, ...patch.notificationPreferences }
      : current.notificationPreferences;
    const nextConsentPrefs = patch.consentPreferences
      ? { ...current.consentPreferences, ...patch.consentPreferences }
      : current.consentPreferences;
    const nextRecordingConsent =
      patch.recordingConsent !== undefined ? patch.recordingConsent : current.recordingConsent;
    const nextPrivacyConsent =
      patch.privacyConsent !== undefined ? patch.privacyConsent : current.privacyConsent;
    const consentChanged =
      patch.recordingConsent !== undefined ||
      patch.privacyConsent !== undefined ||
      patch.consentPreferences !== undefined;
    const consentRevoked =
      (patch.recordingConsent === false || patch.privacyConsent === false) &&
      (!nextRecordingConsent || !nextPrivacyConsent);

    const accountUpdatePayload: Record<string, unknown> = {
      phone: nextPhone,
      full_name: nextFullName,
      company_name: nextCompanyName,
      notification_preferences: nextNotif,
      consent_preferences_json: nextConsentPrefs,
      recording_consent: nextRecordingConsent,
      privacy_consent: nextPrivacyConsent,
      updated_at: nowIso,
    };
    if (consentChanged) {
      accountUpdatePayload.consent_version = 'v1.1';
      accountUpdatePayload.consent_updated_at = nowIso;
      accountUpdatePayload.consent_source = 'customer_portal_ui';
      if (consentRevoked) {
        accountUpdatePayload.consent_revoked_at = nowIso;
      }
    }
    if (patch.requestAccountDeletion) {
      accountUpdatePayload.status = 'deletion_requested';
      accountUpdatePayload.deletion_requested_at = nowIso;
    }

    await this.restRequest<any[]>(
      `customer_portal_accounts?id=eq.${encodeURIComponent(current.id)}&tenant_id=eq.${portalCaller.tenantId}`,
      {
        method: 'PATCH',
        preferServiceRole: true,
        body: JSON.stringify(accountUpdatePayload),
      },
    );

    await this.restRequest<any[]>(
      `customers?id=eq.${encodeURIComponent(current.customerId)}&tenant_id=eq.${portalCaller.tenantId}`,
      {
        method: 'PATCH',
        preferServiceRole: true,
        body: JSON.stringify({
          full_name: nextFullName,
          company_name: nextCompanyName,
          phone: nextPhone,
          updated_at: nowIso,
        }),
      },
    );

    if (patch.requestAccountDeletion) {
      await this.requestCustomerPortalDeletion(portalCaller, 'درخواست حذف حساب از پروفایل مشتری');
    }

    return this.associateOrGetCustomerPortalOverview({
      tenantId: portalCaller.tenantId,
      firebaseUid: portalCaller.firebaseUid,
      emailVerified: portalCaller.emailVerified,
    });
  }

  public async listCustomerPortalConversations(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1ConversationRecord[]> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const all = await this.listConversations(gatewayCaller);
    return all
      .filter((c) => c.customerId === portalCaller.customerId)
      .map((c) => sanitizeConversationForCustomerPortal(c));
  }

  public async createCustomerPortalConversation(
    portalCaller: V1CustomerPortalCallerContext,
    input: Parameters<V1DomainRepository['createCustomerPortalConversation']>[1],
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const created = await this.createConversation(gatewayCaller, {
      customerId: portalCaller.customerId,
      customerName: portalCaller.fullName,
      customerCompany: portalCaller.companyName,
      customerPhone: portalCaller.phone,
      subject: input.subject,
      channel: 'customer_portal',
      priority: input.priority ?? 'medium',
      initialMessage: input.initialMessage,
      autoAiReply: true,
    });
    return {
      conversation: sanitizeConversationForCustomerPortal(created.conversation),
      aiTurn: created.aiTurn,
    };
  }

  public async appendCustomerPortalMessage(
    portalCaller: V1CustomerPortalCallerContext,
    conversationId: string,
    input: { readonly body: string; readonly requestHumanHandoff?: boolean },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const existing = await this.getConversationByIdInternal(
      portalCaller.tenantId,
      conversationId,
      gatewayCaller,
    );
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    if (existing.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'شما تنها مجاز به مشاهده و ارسال پیام در گفتگوهای متعلق به حساب خود هستید.',
      );
    }

    const res = await this.appendConversationMessage(gatewayCaller, conversationId, {
      senderType: 'customer',
      senderName: portalCaller.fullName,
      body: input.body,
      isInternalNote: false,
      triggerAiReply: !input.requestHumanHandoff && existing.status !== 'human_assigned',
    });

    if (input.requestHumanHandoff) {
      const escalated = await this.updateConversationStatus(gatewayCaller, conversationId, {
        status: 'handoff_pending',
        handoffReason: 'درخواست مستقیم مشتری در درگاه مشتریان',
      });
      return {
        conversation: sanitizeConversationForCustomerPortal(escalated),
        addedMessage: res.addedMessage,
      };
    }

    return {
      conversation: sanitizeConversationForCustomerPortal(res.conversation),
      addedMessage: res.addedMessage,
      aiTurn: res.aiTurn,
    };
  }

  public async updateCustomerPortalConversationStatus(
    portalCaller: V1CustomerPortalCallerContext,
    conversationId: string,
    patch: {
      readonly status?: 'open' | 'resolved' | 'handoff_pending';
      readonly action?: 'request_human_handoff' | 'mark_resolved';
      readonly reason?: string;
    },
  ): Promise<V1ConversationRecord> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const existing = await this.getConversationByIdInternal(
      portalCaller.tenantId,
      conversationId,
      gatewayCaller,
    );
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    if (existing.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به گفتگوی سایر مشتریان مجاز نیست.',
      );
    }

    const nextStatus: V1ConversationStatus =
      patch.action === 'request_human_handoff'
        ? 'handoff_pending'
        : patch.action === 'mark_resolved'
          ? 'resolved'
          : (patch.status ?? 'resolved');
    const updated = await this.updateConversationStatus(gatewayCaller, conversationId, {
      status: nextStatus,
      handoffReason:
        nextStatus === 'handoff_pending'
          ? patch.reason?.trim() || 'درخواست مستقیم مشتری برای گفتگو با کارشناس انسانی'
          : null,
    });
    return sanitizeConversationForCustomerPortal(updated);
  }

  public async listCustomerPortalTickets(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1TicketRecord[]> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const all = await this.listTickets(gatewayCaller);
    return all
      .filter((t) => t.customerId === portalCaller.customerId)
      .map((t) => sanitizeTicketForCustomerPortal(t));
  }

  public async createCustomerPortalTicket(
    portalCaller: V1CustomerPortalCallerContext,
    input: Parameters<V1DomainRepository['createCustomerPortalTicket']>[1],
  ): Promise<V1TicketRecord> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    if (input.linkedConversationId) {
      const conv = await this.getConversationByIdInternal(
        portalCaller.tenantId,
        input.linkedConversationId,
        gatewayCaller,
      );
      if (conv && conv.customerId !== portalCaller.customerId) {
        throw new V1AuthError(
          403,
          'CUSTOMER_OWNERSHIP_VIOLATION',
          'امکان اتصال تیکت به گفتگوی متعلق به مشتری دیگر وجود ندارد.',
        );
      }
    }

    const ticket = await this.createTicket(gatewayCaller, {
      title: input.title,
      description: input.description,
      category: input.category,
      priority: input.priority ?? 'medium',
      customerId: portalCaller.customerId,
      customerName: portalCaller.fullName,
      linkedConversationId: input.linkedConversationId ?? null,
    });
    return sanitizeTicketForCustomerPortal(ticket);
  }

  public async replyCustomerPortalTicket(
    portalCaller: V1CustomerPortalCallerContext,
    ticketId: string,
    input: {
      readonly commentBody?: string;
      readonly body?: string;
      readonly status?: V1TicketStatus;
      readonly reopenIfResolved?: boolean;
    },
  ): Promise<V1TicketRecord> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const allTickets = await this.listTickets(gatewayCaller);
    const existing = allTickets.find((t) => t.id === ticketId);
    if (!existing) {
      throw new V1AuthError(404, 'TICKET_NOT_FOUND', 'تیکت مورد نظر یافت نشد.');
    }
    if (existing.customerId !== portalCaller.customerId) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'شما تنها مجاز به ثبت پاسخ روی تیکت‌های متعلق به خود هستید.',
      );
    }

    const comment = (input.commentBody ?? input.body ?? '').trim();
    if (!comment && !input.status) {
      throw new V1AuthError(400, 'EMPTY_TICKET_REPLY', 'متن پاسخ تیکت نمی‌تواند خالی باشد.');
    }

    const nextStatus: V1TicketStatus =
      input.status ??
      ((existing.status === 'resolved' ||
        existing.status === 'closed' ||
        existing.status === 'waiting_on_customer' ||
        (existing.status as string) === 'waiting_customer') &&
      input.reopenIfResolved !== false
        ? 'in_progress'
        : existing.status);

    const updated = await this.updateTicket(gatewayCaller, ticketId, {
      status: nextStatus,
      commentBody: comment || undefined,
      commentVisibility: 'public',
    });
    return sanitizeTicketForCustomerPortal(updated);
  }

  public async searchCustomerPortalVoiceKnowledge(
    portalCaller: V1CustomerPortalCallerContext,
    sessionId: string,
    query: string,
    topK = 5,
  ): Promise<readonly { readonly citation: V1CitationItem; readonly content: string; readonly ownerAuthorizedDatedCommercialEvidence: boolean }[]> {
    const cleanQuery = query.trim().slice(0, 500);
    if (!cleanQuery) {
      throw new V1AuthError(400, 'VOICE_KNOWLEDGE_QUERY_REQUIRED', 'عبارت جست‌وجوی پایگاه دانش خالی است.');
    }
    const sessions = await this.listCustomerPortalVoiceSessions(portalCaller);
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی متعلق به این حساب یافت نشد.');
    }
    if (session.status !== 'active' || session.connectionMode !== 'live_webrtc') {
      throw new V1AuthError(409, 'VOICE_SESSION_NOT_LIVE', 'جست‌وجوی دانش فقط برای نشست زنده و فعال مجاز است.');
    }

    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const matches = await this.retrieveKnowledgeForTenant(
      gatewayCaller,
      cleanQuery,
      Math.max(1, Math.min(5, Math.floor(topK))),
    );
    return matches.map((match) => ({
      citation: match.citation,
      content: match.chunk.content.slice(0, 1800),
      ownerAuthorizedDatedCommercialEvidence: isOwnerAuthorizedDatedCommercialEvidenceMatch(cleanQuery, match),
    }));
  }

  private async readCustomerPortalVoiceConsent(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<any | null> {
    try {
      const rows = await this.restRequest<any[]>(
        `customer_portal_accounts?id=eq.${encodeURIComponent(portalCaller.portalAccountId)}&tenant_id=eq.${encodeURIComponent(portalCaller.tenantId)}&select=recording_consent,consent_preferences_json&limit=1`,
        { preferServiceRole: true },
      );
      return Array.isArray(rows) ? (rows[0] ?? null) : null;
    } catch (error) {
      console.warn('[RADMUX] Voice consent lookup failed; defaulting to no consent.', {
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return null;
    }
  }

  private assertCustomerPortalRecordingConsent(consentRow: any | null): void {
    if (!consentRow || consentRow.recording_consent !== true) {
      throw new V1AuthError(
        403,
        'VOICE_RECORDING_CONSENT_REQUIRED',
        'برای شروع یا ادامه تماس صوتی زنده، ابتدا اجازه ضبط و پردازش جریان صوتی را در تنظیمات حریم خصوصی فعال کنید.',
      );
    }
  }

  private hasCustomerPortalTranscriptConsent(consentRow: any | null): boolean {
    const explicitPreference = consentRow?.consent_preferences_json?.voiceTranscriptStorage;
    return typeof explicitPreference === 'boolean'
      ? explicitPreference
      : consentRow?.recording_consent === true;
  }

  public async listCustomerPortalVoiceSessions(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1VoiceSessionRecord[]> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const all = await this.listVoiceSessions(gatewayCaller);
    return all.filter(
      (vs) =>
        vs.tenantId === portalCaller.tenantId &&
        vs.customerId === portalCaller.customerId &&
        (!vs.portalAccountId || vs.portalAccountId === portalCaller.portalAccountId),
    );
  }

  public async startCustomerPortalVoiceSession(
    portalCaller: V1CustomerPortalCallerContext,
    options?: {
      readonly conversationId?: string | null;
      readonly connectionMode?: 'live_webrtc' | 'partial_text_relay';
      readonly idempotencyKey?: string;
    },
  ): Promise<V1VoiceSessionRecord> {
    const validatedKey = this.normalizeQuotaIdempotencyKey(
      options?.idempotencyKey,
      'portal-voice-start',
    );
    const normalizedCustomerName = (portalCaller.fullName ?? '').trim() || 'مشتری تماس صوتی';
    const normalizedCustomerPhone = (portalCaller.phone ?? '').trim();
    const isLiveMode = options?.connectionMode !== 'partial_text_relay';
    const normalizedConnectionMode: 'live_webrtc' | 'partial_text_relay' = isLiveMode
      ? 'live_webrtc'
      : 'partial_text_relay';
    if (!portalCaller.isSandboxMode && normalizedConnectionMode === 'live_webrtc') {
      const consentRow = await this.readCustomerPortalVoiceConsent(portalCaller);
      this.assertCustomerPortalRecordingConsent(consentRow);
    }
    const explicitConversationId = options?.conversationId?.trim() || null;

    const portalRequestHash = computePortalVoiceSessionStartRequestHash({
      tenantId: portalCaller.tenantId,
      customerId: portalCaller.customerId,
      portalAccountId: portalCaller.portalAccountId,
      conversationId: explicitConversationId,
      customerName: normalizedCustomerName,
      customerPhone: normalizedCustomerPhone,
      firebaseUid: portalCaller.firebaseUid,
      connectionMode: normalizedConnectionMode,
    });

    const welcomeText = isLiveMode
      ? 'سلام، به بخش مکالمه زنده صوتی خوش آمدید. در خدمت شما هستم؛ بفرمایید.'
      : 'نشست ثبت نوبت صوتی (حالت PARTIAL Text-Relay) آماده است. جریان صوتی بلادرنگ WebSocket Gemini Live هنوز فعال نشده است.';

    const initialTranscript: V1VoiceTurnEntry[] = [
      {
        id: 'vt-init',
        speaker: 'ai_voice',
        speakerLabel: isLiveMode
          ? 'دستیار صوتی رادموکس'
          : 'دستیار صوتی رادموکس (Text-Relay Fallback)',
        text: welcomeText,
        timestamp: new Date().toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        audioBase64Wav: null,
      },
    ];

    const candidateSessionId = randomUUID();
    let rpcRows: any[];
    try {
      rpcRows = await this.restRequest<any[]>('rpc/radmux_start_portal_voice_session_idempotent', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: portalCaller.tenantId,
          p_customer_id: portalCaller.customerId,
          p_portal_account_id: portalCaller.portalAccountId,
          p_firebase_uid: portalCaller.firebaseUid || null,
          p_idempotency_key: validatedKey,
          p_request_hash: portalRequestHash,
          p_ttl_seconds: 180,
          p_customer_name: normalizedCustomerName,
          p_customer_company: portalCaller.companyName || null,
          p_customer_phone: normalizedCustomerPhone,
          p_customer_email: portalCaller.email || null,
          p_conversation_id: explicitConversationId,
          p_connection_mode: normalizedConnectionMode,
          p_initial_transcript: initialTranscript,
          p_session_id: candidateSessionId,
        }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (msg.includes('CUSTOMER_OWNERSHIP_VIOLATION')) {
        throw new V1AuthError(
          403,
          'CUSTOMER_OWNERSHIP_VIOLATION',
          'گفتگو یا حساب پورتال انتخاب‌شده متعلق به این مشتری نیست.',
        );
      }
      this.mapQuotaRpcError(err, 'voice_minutes');
    }

    const resultJson = rpcRows[0]?.result_json;
    const sessionRow = resultJson?.session;
    if (!sessionRow) {
      throw new V1AuthError(
        503,
        'VOICE_IDEMPOTENCY_RPC_UNAVAILABLE',
        'پاسخ RPC اتمی آغاز نشست صوتی پورتال از پایگاه داده معتبر نیست.',
      );
    }

    const idempotentReplay = Boolean(resultJson?.idempotent_replay);
    const mapped = this.mapVoiceSessionRow(sessionRow);

    if (idempotentReplay || !isLiveMode) {
      return mapped;
    }

    const welcomeSpeech = await synthesizePersianSpeechWavBase64(
      welcomeText,
      this.env as Record<string, string | undefined>,
    );
    return {
      ...mapped,
      audioOutputBase64Wav: welcomeSpeech?.audioBase64Wav ?? null,
      audioMimeType: welcomeSpeech?.audioMimeType ?? null,
    };
  }

  public async processCustomerPortalVoiceTurn(
    portalCaller: V1CustomerPortalCallerContext,
    sessionId: string,
    input: {
      readonly spokenText?: string;
      readonly audioBase64?: string;
      readonly audioMimeType?: string;
      readonly interrupted?: boolean;
      readonly endSession?: boolean;
      readonly idempotencyKey?: string;
      readonly liveResponseText?: string;
      readonly liveKnowledgeQuery?: string;
      readonly redactTranscriptByConsent?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    const gatewayCaller = this.createInternalPortalGatewayCaller(
      portalCaller.tenantId,
      portalCaller.fullName,
      portalCaller.email,
      portalCaller.firebaseUid,
    );
    const sessions = await this.listVoiceSessions(gatewayCaller);
    const existing = sessions.find((s) => s.id === sessionId);
    if (!existing) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
    }
    if (
      existing.customerId !== portalCaller.customerId ||
      (existing.portalAccountId && existing.portalAccountId !== portalCaller.portalAccountId)
    ) {
      throw new V1AuthError(
        403,
        'CUSTOMER_OWNERSHIP_VIOLATION',
        'دسترسی به نشست صوتی سایر مشتریان مجاز نیست.',
      );
    }
    const consentRow = portalCaller.isSandboxMode
      ? null
      : await this.readCustomerPortalVoiceConsent(portalCaller);
    const requiresRecordingConsent =
      !input.endSession &&
      (existing.connectionMode === 'live_webrtc' || Boolean(input.audioBase64?.trim()));
    if (!portalCaller.isSandboxMode && requiresRecordingConsent) {
      this.assertCustomerPortalRecordingConsent(consentRow);
    }
    const hasTranscriptConsent = portalCaller.isSandboxMode
      ? true
      : this.hasCustomerPortalTranscriptConsent(consentRow);
    const shouldRedactByConsent =
      input.redactTranscriptByConsent === true ||
      (!portalCaller.isSandboxMode && !hasTranscriptConsent);
    return this.processVoiceTurn(gatewayCaller, sessionId, {
      ...input,
      redactTranscriptByConsent: shouldRedactByConsent,
    });
  }

  public async listCustomerPortalNotifications(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1NotificationRecord[]> {
    const rows = await this.restRequest<any[]>(
      `notifications?tenant_id=eq.${portalCaller.tenantId}&recipient_scope=eq.customer&recipient_customer_id=eq.${encodeURIComponent(portalCaller.customerId)}&select=*&order=created_at.desc&limit=50`,
      { preferServiceRole: true },
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      recipientScope: 'customer',
      recipientType: 'customer_portal',
      recipientAppUserId: r.recipient_app_user_id ?? null,
      recipientUserId: r.recipient_app_user_id ?? null,
      recipientCustomerId: r.recipient_customer_id ?? null,
      category: r.category,
      severity: r.severity,
      title: r.title,
      body: r.body,
      actionUrl: r.action_url ?? null,
      referenceType: r.reference_type ?? null,
      referenceId: r.reference_id ?? null,
      isRead: Boolean(r.is_read),
      readAt: r.read_at ?? null,
      createdAt: r.created_at,
    }));
  }

  public async markCustomerPortalNotificationRead(
    portalCaller: V1CustomerPortalCallerContext,
    notificationId: string,
  ): Promise<V1NotificationRecord> {
    const nowIso = new Date().toISOString();
    const filter =
      notificationId === 'all'
        ? `notifications?tenant_id=eq.${portalCaller.tenantId}&recipient_scope=eq.customer&recipient_customer_id=eq.${encodeURIComponent(portalCaller.customerId)}&is_read=eq.false`
        : `notifications?id=eq.${encodeURIComponent(notificationId)}&tenant_id=eq.${portalCaller.tenantId}&recipient_scope=eq.customer&recipient_customer_id=eq.${encodeURIComponent(portalCaller.customerId)}`;
    const rows = await this.restRequest<any[]>(filter, {
      method: 'PATCH',
      preferServiceRole: true,
      extraHeaders: { Prefer: 'return=representation' },
      body: JSON.stringify({ is_read: true, read_at: nowIso }),
    });
    const r = rows[0];
    return {
      id: r?.id ?? notificationId,
      tenantId: portalCaller.tenantId,
      recipientScope: 'customer',
      recipientType: 'customer_portal',
      recipientAppUserId: null,
      recipientCustomerId: portalCaller.customerId,
      category: r?.category ?? 'system',
      severity: r?.severity ?? 'info',
      title: r?.title ?? 'اعلان خوانده شد',
      body: r?.body ?? '',
      referenceType: r?.reference_type ?? null,
      referenceId: r?.reference_id ?? null,
      isRead: true,
      readAt: nowIso,
      createdAt: r?.created_at ?? nowIso,
    };
  }

  // --------------------------------------------------------------------------
  // New SaaS Capabilities (Supabase Persistent Adapter)
  // --------------------------------------------------------------------------

  public async resolvePublicTenantBranding(input: {
    readonly tenantId?: string;
    readonly slug?: string;
    readonly domain?: string;
  }): Promise<V1PublicTenantBrandingDto> {
    const targetId = input.tenantId?.trim();
    const targetSlug = input.slug?.trim().toLowerCase();
    const targetDomain = input.domain?.trim().toLowerCase();
    if (!targetId && !targetSlug && !targetDomain) {
      throw new V1AuthError(400, 'TENANT_IDENTIFIER_REQUIRED', 'برای Resolve کردن مستأجر، شناسه، Slug یا Domain صریح الزامی است.');
    }

    const identifierCount = [targetId, targetSlug, targetDomain].filter(Boolean).length;
    const filters = ['status=eq.active'];
    if (targetId) filters.push('id=eq.' + encodeURIComponent(targetId));
    if (targetSlug) filters.push('slug=eq.' + encodeURIComponent(targetSlug));
    if (targetDomain) {
      filters.push('primary_domain=eq.' + encodeURIComponent(targetDomain));
      filters.push('domain_verified_at=not.is.null');
    }

    const query = 'tenants?' + filters.join('&') +
      '&select=id,name,slug,primary_domain,domain_verified_at,created_at,updated_at&limit=1';
    const rows = await this.restRequest<any[]>(query, { preferServiceRole: true });
    const t = rows[0];
    if (!t && identifierCount > 1) {
      throw new V1AuthError(
        403,
        'TENANT_CONTEXT_MISMATCH',
        'شناسه، شناسه متنی یا دامنه ارسالی به یک فضای کاری واحد اشاره نمی‌کنند.',
      );
    }
    if (!t) {
      throw new V1AuthError(404, 'TENANT_NOT_FOUND', 'مستأجر فعال با شناسه یا دامنه تأییدشده موردنظر یافت نشد.');
    }
    const settingsRows = await this.restRequest<any[]>(
      `tenant_settings?tenant_id=eq.${encodeURIComponent(t.id)}&select=settings_json&limit=1`,
      { preferServiceRole: true },
    );
    const s = settingsRows[0]?.settings_json ?? {};
    return {
      tenantId: t.id,
      tenantSlug: t.slug,
      displayNameFa: s.displayNameFa ?? t.name,
      legalNameFa: s.legalNameFa ?? '',
      // Never fabricate a tenant domain. An empty value means no primary domain
      // is configured; domainVerifiedAt remains the separate verification signal.
      primaryDomain: t.primary_domain ?? s.primaryDomain ?? '',
      domainVerifiedAt: t.domain_verified_at ?? null,
      supportPhone: s.supportPhone ?? '',
      supportEmail: s.supportEmail ?? '',
      workingHoursFa: s.workingHoursFa ?? '',
      customerPortalRegistrationEnabled: Boolean(s.customerPortalRegistrationEnabled),
      isDefaultDemo: false,
    };
  }


  public async listTenantsForCaller(caller: V1CallerContext): Promise<V1TenantSummaryDto[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const tenantIds = new Set<string>([caller.tenantId]);
    if (isUuidString(caller.appUserId)) {
      const memRows = await this.restRequest<any[]>(
        `memberships?app_user_id=eq.${encodeURIComponent(caller.appUserId)}&status=eq.active&select=tenant_id`,
        { caller, preferServiceRole: true },
      );
      for (const m of memRows) {
        if (m.tenant_id) tenantIds.add(String(m.tenant_id));
      }
    }
    const idList = Array.from(tenantIds);
    const inClause = `in.(${idList.map((id) => encodeURIComponent(id)).join(',')})`;
    const [rows, settingsRows] = await Promise.all([
      this.restRequest<any[]>(
        `tenants?id=${inClause}&select=*&order=created_at.asc&limit=20`,
        { caller, preferServiceRole: true },
      ),
      this.restRequest<any[]>(
        `tenant_settings?tenant_id=${inClause}&select=tenant_id,settings_json`,
        { caller, preferServiceRole: true },
      ),
    ]);
    const settingsMap = new Map<string, any>();
    for (const sr of settingsRows) {
      settingsMap.set(String(sr.tenant_id), sr.settings_json ?? {});
    }
    return rows.map((t) => {
      const s = settingsMap.get(String(t.id)) ?? {};
      return {
        id: t.id,
        name: t.name,
        slug: t.slug,
        status: t.status,
        planId: t.plan_id ?? null,
        primaryDomain: t.primary_domain ?? s.primaryDomain ?? 'localhost',
        domainVerifiedAt: t.domain_verified_at ?? null,
        displayNameFa: s.displayNameFa ?? t.name,
        supportPhone: s.supportPhone ?? '',
        supportEmail: s.supportEmail ?? '',
        workingHoursFa: s.workingHoursFa ?? '',
        createdAt: t.created_at,
        updatedAt: t.updated_at,
      };
    });
  }

  public async createTenantProvisioning(
    caller: V1CallerContext,
    input: {
      readonly name: string;
      readonly slug: string;
      readonly primaryDomain?: string;
      readonly supportPhone?: string;
      readonly supportEmail?: string;
      readonly workingHoursFa?: string;
      readonly planCode?: 'starter' | 'growth' | 'enterprise';
      readonly customerPortalRegistrationEnabled?: boolean;
    },
  ): Promise<V1TenantSummaryDto> {
    assertTenantOwner(caller);
    if (!isUuidString(caller.appUserId)) {
      throw new V1AuthError(403, 'OWNER_IDENTITY_NOT_PROVISIONED', 'حساب مالک باید ابتدا در پایگاه داده ثبت و به Firebase متصل شده باشد.');
    }
    const cleanName = (input.name ?? '').trim();
    const cleanSlug = (input.slug ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!cleanName || cleanSlug.length < 3) {
      throw new V1AuthError(400, 'INVALID_TENANT_INPUT', 'نام مستأجر و شناسه یکتا الزامی است.');
    }
    const newTenantId = randomUUID();
    const primaryDomain = input.primaryDomain?.trim().toLowerCase() || `${cleanSlug}.radmux.ir`;
    const planCode = input.planCode ?? 'growth';
    const plan = PLAN_CATALOG[planCode] ?? PLAN_CATALOG.growth;
    const settingsJson = {
      displayNameFa: cleanName,
      legalNameFa: '',
      supportPhone: input.supportPhone?.trim() || '',
      supportEmail: input.supportEmail?.trim() || '',
      workingHoursFa: input.workingHoursFa?.trim() || '',
      primaryDomain,
      customerPortalRegistrationEnabled: Boolean(input.customerPortalRegistrationEnabled),
    };

    const rows = await this.restRequest<any[]>(
      'rpc/radmux_create_tenant_with_owner',
      {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: newTenantId,
          p_name: cleanName,
          p_slug: cleanSlug,
          p_primary_domain: primaryDomain,
          p_app_user_id: caller.appUserId,
          p_plan_code: planCode,
          p_ai_runs_limit: plan.monthlyMessagesQuota,
          p_voice_minutes_limit: plan.voiceMinutesQuota,
          p_knowledge_docs_limit: plan.knowledgeDocsQuota,
          p_seats_limit: plan.seatsQuota,
          p_settings_json: settingsJson,
        }),
      },
    );
    const tenant = rows[0]?.tenant_json;
    if (!tenant?.id) {
      throw new V1AuthError(502, 'TENANT_PROVISIONING_FAILED', 'عملیات اتمیک ایجاد مستأجر نتیجه معتبری برنگرداند.');
    }
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      status: tenant.status,
      planId: planCode,
      primaryDomain: tenant.primary_domain ?? primaryDomain,
      domainVerifiedAt: null,
      displayNameFa: cleanName,
      supportPhone: settingsJson.supportPhone,
      supportEmail: settingsJson.supportEmail,
      workingHoursFa: settingsJson.workingHoursFa,
      createdAt: tenant.created_at ?? new Date().toISOString(),
      updatedAt: tenant.updated_at ?? new Date().toISOString(),
    };
  }

  public async registerBusinessTenant(input: {
    readonly verifiedFirebaseUid: string;
    readonly verifiedEmail: string;
    readonly appUserId: string;
    readonly ownerFullName?: string;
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
  }): Promise<V1BusinessRegistrationResult> {
    if (!isUuidString(input.appUserId)) {
      throw new V1AuthError(
        403,
        'OWNER_IDENTITY_NOT_PROVISIONED',
        'حساب مالک باید ابتدا در پایگاه داده ثبت و به Firebase متصل شده باشد.',
      );
    }
    const validated = validateBusinessRegistrationPayload({
      companyName: input.companyName,
      tenantSlug: input.tenantSlug,
      ownerFullName: input.ownerFullName,
      primaryDomain: input.primaryDomain,
      supportPhone: input.supportPhone,
      supportEmail: input.supportEmail,
      workingHoursFa: input.workingHoursFa,
      planCode: input.planCode,
      termsAccepted: input.termsAccepted,
      customerPortalRegistrationEnabled: input.customerPortalRegistrationEnabled,
      verifiedEmail: input.verifiedEmail,
    });
    if (!validated.ok) {
      throw new V1AuthError(400, validated.error.code, validated.error.message);
    }

    const clean = validated.value;
    const rawIdempotencyKey = (input.idempotencyKey ?? '').trim();
    if (rawIdempotencyKey.length < 8 || rawIdempotencyKey.length > 200) {
      throw new V1AuthError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'برای ثبت مطمئن شرکت، کلید یکتای درخواست معتبر الزامی است. صفحه را تازه‌سازی و دوباره تلاش کنید.',
      );
    }

    const requestHash = computeSha256Hex(JSON.stringify({
      firebaseUid: input.verifiedFirebaseUid,
      verifiedEmail: input.verifiedEmail.trim().toLowerCase(),
      appUserId: input.appUserId,
      ownerFullName: clean.ownerDisplayName,
      companyName: clean.companyName,
      tenantSlug: clean.tenantSlug,
      primaryDomain: clean.primaryDomain,
      supportPhone: clean.supportPhone,
      supportEmail: clean.supportEmail,
      workingHoursFa: clean.workingHoursFa,
      planCode: clean.planCode,
      termsAccepted: true,
      customerPortalRegistrationEnabled: clean.customerPortalRegistrationEnabled,
    }));
    const idempotencyKeyHash = computeSha256Hex(
      `${input.verifiedFirebaseUid}:${rawIdempotencyKey}`,
    );
    const plan = PLAN_CATALOG[clean.planCode] ?? PLAN_CATALOG.growth;
    const acceptedAt = new Date().toISOString();
    const settingsJson = {
      displayNameFa: clean.companyName,
      legalNameFa: '',
      supportPhone: clean.supportPhone,
      supportEmail: clean.supportEmail,
      workingHoursFa: clean.workingHoursFa,
      primaryDomain: clean.primaryDomain,
      customerPortalRegistrationEnabled: clean.customerPortalRegistrationEnabled,
      registrationTerms: {
        accepted: true,
        version: '2026-11-25',
        acceptedAt,
        acceptedByFirebaseUidHash: computeSha256Hex(input.verifiedFirebaseUid),
      },
    };

    const rows = await this.restRequest<Array<{
      tenant_json: Record<string, any>;
      owner_membership_json: Record<string, any>;
      idempotent_replay: boolean;
    }>>(
      'rpc/radmux_create_tenant_with_owner_idempotent',
      {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_firebase_uid: input.verifiedFirebaseUid,
          p_idempotency_key_hash: idempotencyKeyHash,
          p_request_hash: requestHash,
          p_tenant_id: randomUUID(),
          p_name: clean.companyName,
          p_slug: clean.tenantSlug,
          p_primary_domain: clean.primaryDomain,
          p_app_user_id: input.appUserId,
          p_plan_code: clean.planCode,
          p_ai_runs_limit: plan.monthlyMessagesQuota,
          p_voice_minutes_limit: plan.voiceMinutesQuota,
          p_knowledge_docs_limit: plan.knowledgeDocsQuota,
          p_seats_limit: plan.seatsQuota,
          p_settings_json: settingsJson,
          p_verified_email: input.verifiedEmail.trim().toLowerCase(),
          p_owner_full_name: clean.ownerDisplayName,
        }),
      },
    );

    const row = rows[0];
    const tenant = row?.tenant_json;
    if (!tenant?.id) {
      throw new V1AuthError(
        502,
        'TENANT_PROVISIONING_FAILED',
        'عملیات اتمیک ایجاد شرکت، مالک و ثبت کلید یکتای درخواست نتیجه معتبری برنگرداند.',
      );
    }

    return {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        status: tenant.status,
        planId: tenant.plan_id ?? clean.planCode,
        primaryDomain: tenant.primary_domain ?? clean.primaryDomain,
        domainVerifiedAt: tenant.domain_verified_at ?? null,
        displayNameFa: tenant.display_name_fa ?? clean.companyName,
        supportPhone: tenant.support_phone ?? clean.supportPhone,
        supportEmail: tenant.support_email ?? clean.supportEmail,
        workingHoursFa: tenant.working_hours_fa ?? clean.workingHoursFa,
        createdAt: tenant.created_at ?? acceptedAt,
        updatedAt: tenant.updated_at ?? acceptedAt,
      },
      ownerMembership: {
        appUserId: input.appUserId,
        email: input.verifiedEmail.trim().toLowerCase(),
        displayName: clean.ownerDisplayName,
        roleSlug: 'tenant_owner',
        status: 'active',
      },
      customerPortalRegistrationEnabled: clean.customerPortalRegistrationEnabled,
      idempotentReplay: row.idempotent_replay === true,
    };
  }


  public async bulkUpdateConversations(
    caller: V1CallerContext,
    input: {
      readonly conversationIds: readonly string[];
      readonly status?: V1ConversationStatus;
      readonly assignedAgentName?: string;
      readonly priority?: V1Priority;
    },
  ): Promise<{ readonly updatedCount: number; readonly conversations: V1ConversationRecord[] }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const updated: V1ConversationRecord[] = [];
    for (const id of input.conversationIds) {
      const next = await this.updateConversationStatus(caller, id, {
        status: input.status,
        assignedAgentName: input.assignedAgentName,
        priority: input.priority,
      });
      updated.push(next);
    }
    return { updatedCount: updated.length, conversations: updated };
  }

  public async bulkUpdateTickets(
    caller: V1CallerContext,
    input: {
      readonly ticketIds: readonly string[];
      readonly status?: V1TicketStatus;
      readonly priority?: V1Priority;
      readonly assigneeName?: string;
    },
  ): Promise<{ readonly updatedCount: number; readonly tickets: V1TicketRecord[] }> {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    const updated: V1TicketRecord[] = [];
    for (const id of input.ticketIds) {
      const next = await this.updateTicket(caller, id, {
        status: input.status,
        priority: input.priority,
        assigneeName: input.assigneeName,
      });
      updated.push(next);
    }
    return { updatedCount: updated.length, tickets: updated };
  }

  public async scanCrmDuplicates(caller: V1CallerContext): Promise<{
    readonly duplicateGroups: readonly {
      readonly matchKey: string;
      readonly matchReason: 'phone' | 'email';
      readonly customers: readonly V1CustomerRecord[];
    }[];
  }> {
    const customers = await this.listCustomers(caller);
    const byPhone = new Map<string, V1CustomerRecord[]>();
    const byEmail = new Map<string, V1CustomerRecord[]>();
    for (const c of customers) {
      const normPhone = c.phone.replace(/\D/g, '');
      if (normPhone.length >= 8 && normPhone !== '09120000000') {
        const list = byPhone.get(normPhone) ?? [];
        list.push(c);
        byPhone.set(normPhone, list);
      }
      const normEmail = c.email.trim().toLowerCase();
      if (normEmail && !normEmail.endsWith('@portal.radmux.ir')) {
        const list = byEmail.get(normEmail) ?? [];
        list.push(c);
        byEmail.set(normEmail, list);
      }
    }
    const groups: { matchKey: string; matchReason: 'phone' | 'email'; customers: V1CustomerRecord[] }[] = [];
    for (const [k, list] of byPhone.entries()) {
      if (list.length > 1) groups.push({ matchKey: k, matchReason: 'phone', customers: list });
    }
    for (const [k, list] of byEmail.entries()) {
      if (list.length > 1) groups.push({ matchKey: k, matchReason: 'email', customers: list });
    }
    return { duplicateGroups: groups };
  }

  public async archiveOrDeleteKnowledgeDocument(
    caller: V1CallerContext,
    documentId: string,
    mode: 'archive' | 'soft_delete' = 'archive',
  ): Promise<{ readonly id: string; readonly mode: 'archive' | 'soft_delete'; readonly status: string }> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const nowIso = new Date().toISOString();
    if (mode === 'soft_delete') {
      await this.restRequest<any[]>(
        `knowledge_documents?id=eq.${encodeURIComponent(documentId)}&tenant_id=eq.${caller.tenantId}`,
        {
          method: 'PATCH',
          preferServiceRole: true,
          body: JSON.stringify({ deleted_at: nowIso, status: 'archived', approval_state: 'archived', updated_at: nowIso }),
        },
      );
      return { id: documentId, mode: 'soft_delete', status: 'deleted' };
    }
    await this.updateKnowledgeDocumentState(caller, documentId, {
      status: 'archived',
      approvalState: 'archived',
    });
    return { id: documentId, mode: 'archive', status: 'archived' };
  }

  public async listTeamInvitations(caller: V1CallerContext): Promise<V1TeamInvitationRecord[]> {
    assertCallerPermission(caller, 'memberships.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `team_invitations?tenant_id=eq.${caller.tenantId}&select=id,tenant_id,email,full_name,role_name,department_fa,status,invited_by_name,accepted_by_user_id,accepted_at,expires_at,created_at&order=created_at.desc`,
      { caller },
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      email: r.email,
      fullName: r.full_name ?? '',
      roleName: r.role_name,
      departmentFa: r.department_fa ?? '',
      status: r.status,
      invitedByName: r.invited_by_name ?? '',
      acceptedByUserId: r.accepted_by_user_id ?? null,
      acceptedAt: r.accepted_at ?? null,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  }

  public async createTeamInvitation(
    caller: V1CallerContext,
    input: {
      readonly email: string;
      readonly fullName: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
      readonly expiresInHours?: number;
    },
  ): Promise<{ readonly invitation: V1TeamInvitationRecord; readonly rawInviteToken: string }> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    assertCanInviteRole(caller, input.roleName);
    const cleanEmail = (input.email ?? '').trim().toLowerCase();
    const cleanName = (input.fullName ?? '').trim();
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanName) {
      throw new V1AuthError(400, 'INVALID_INVITE_INPUT', 'نام و ایمیل معتبر برای دعوت الزامی است.');
    }
    const quotaRes = await this.reserveTenantQuota(caller, 'seats', 1);
    const rawInviteToken = `tinv_${randomBytes(18).toString('hex')}`;
    const tokenHash = computeSha256Hex(rawInviteToken);
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + (input.expiresInHours ?? 72) * 3600_000).toISOString();

    try {
      await this.restRequest<any[]>('team_invitations', {
        method: 'POST',
        caller,
        preferServiceRole: true,
        body: JSON.stringify({
          id,
          tenant_id: caller.tenantId,
          email: cleanEmail,
          full_name: cleanName,
          role_name: input.roleName,
          department_fa: (input.departmentFa ?? '').trim() || 'پشتیبانی و فروش',
          token_hash: tokenHash,
          status: 'pending',
          invited_by_user_id: isUuidString(caller.appUserId) ? caller.appUserId : null,
          invited_by_name: caller.displayName,
          expires_at: expiresAt,
          created_at: nowIso,
        }),
      });
      await this.settleTenantQuota(caller, quotaRes.reservationId, 1);
    } catch (err) {
      await this.releaseTenantQuota(caller, quotaRes.reservationId, 'team_invite_failed');
      throw err;
    }

    return {
      invitation: {
        id,
        tenantId: caller.tenantId,
        email: cleanEmail,
        fullName: cleanName,
        roleName: input.roleName,
        departmentFa: (input.departmentFa ?? '').trim() || 'پشتیبانی و فروش',
        status: 'pending',
        invitedByName: caller.displayName,
        acceptedByUserId: null,
        acceptedAt: null,
        expiresAt,
        createdAt: nowIso,
      },
      rawInviteToken,
    };
  }

  public async revokeTeamInvitation(
    caller: V1CallerContext,
    invitationId: string,
  ): Promise<V1TeamInvitationRecord> {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `team_invitations?id=eq.${encodeURIComponent(invitationId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'revoked', updated_at: new Date().toISOString() }),
      },
    );
    const r = rows[0];
    if (!r) {
      throw new V1AuthError(404, 'INVITATION_NOT_FOUND', 'دعوت‌نامه یافت نشد.');
    }
    return {
      id: r.id,
      tenantId: r.tenant_id,
      email: r.email,
      fullName: r.full_name ?? '',
      roleName: r.role_name,
      departmentFa: r.department_fa ?? '',
      status: r.status,
      invitedByName: r.invited_by_name ?? '',
      acceptedByUserId: r.accepted_by_user_id ?? null,
      acceptedAt: r.accepted_at ?? null,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    };
  }

  public async acceptTeamInvitation(input: {
    readonly token: string;
    readonly firebaseUid: string;
    readonly email: string;
    readonly fullName?: string;
  }): Promise<{
    readonly invitation: V1TeamInvitationRecord;
    readonly member: V1TeamMemberRecord;
    readonly tenantSlug: string;
  }> {
    const token = (input.token ?? '').trim();
    const firebaseUid = (input.firebaseUid ?? '').trim();
    const email = (input.email ?? '').trim().toLowerCase();
    if (!token || !firebaseUid || !email) {
      throw new V1AuthError(400, 'INVALID_TEAM_INVITE_INPUT', 'کد دعوت، شناسه Firebase و ایمیل تأییدشده الزامی است.');
    }

    // The RPC locks the invitation and commits identity, membership, invitation
    // state, and audit record in one PostgreSQL transaction. A failure rolls
    // back all writes, leaving the invitation pending and reusable.
    const rows = await this.restRequest<any[]>('rpc/radmux_accept_team_invitation', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        p_token_hash: computeSha256Hex(token),
        p_firebase_uid: firebaseUid,
        p_email: email,
        p_display_name: input.fullName?.trim() || '',
      }),
    });
    const result = rows[0]?.result_json;
    const inv = result?.invitation;
    const persistedMember = result?.member;
    if (!inv?.id || !persistedMember?.id || !result?.tenant_slug) {
      throw new V1AuthError(502, 'TEAM_INVITE_ACCEPTANCE_FAILED', 'پایگاه داده نتیجه معتبر برای پذیرش دعوت‌نامه برنگرداند.');
    }

    const roleName = inv.role_name as SystemRoleName;
    const acceptedAt = inv.accepted_at ?? new Date().toISOString();
    return {
      invitation: {
        id: inv.id,
        tenantId: inv.tenant_id,
        email: inv.email,
        fullName: inv.full_name ?? '',
        roleName,
        departmentFa: inv.department_fa ?? '',
        status: 'accepted',
        invitedByName: inv.invited_by_name ?? '',
        acceptedByUserId: inv.accepted_by_user_id,
        acceptedAt,
        expiresAt: inv.expires_at,
        createdAt: inv.created_at,
      },
      member: {
        id: persistedMember.id,
        tenantId: persistedMember.tenant_id,
        fullName: persistedMember.full_name,
        email: persistedMember.email,
        roleName,
        roleTitleFa: persistedMember.role_title_fa ?? roleName,
        departmentFa: persistedMember.department_fa ?? 'پشتیبانی و فروش',
        status: 'active',
        permissions: ROLE_PERMISSION_MATRIX[roleName] ?? ROLE_PERMISSION_MATRIX.viewer,
        activeConversations: 0,
        lastActiveAt: acceptedAt,
      },
      tenantSlug: result.tenant_slug,
    };
  }

  public async exportCustomerPortalData(
    portalCaller: V1CustomerPortalCallerContext,
  ): Promise<V1CustomerDataExportDto> {
    const overview = await this.associateOrGetCustomerPortalOverview({
      tenantId: portalCaller.tenantId,
      firebaseUid: portalCaller.firebaseUid,
      customerId: portalCaller.customerId,
      emailVerified: portalCaller.emailVerified,
    });
    const [conversations, tickets, voiceSessions, notifications, tenant] = await Promise.all([
      this.listCustomerPortalConversations(portalCaller),
      this.listCustomerPortalTickets(portalCaller),
      this.listCustomerPortalVoiceSessions(portalCaller),
      this.listCustomerPortalNotifications(portalCaller),
      this.resolvePublicTenantBranding({ tenantId: portalCaller.tenantId }),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      tenant,
      account: overview.account,
      customer: overview.customer,
      conversations,
      tickets,
      voiceSessions,
      notifications,
    };
  }

  public async requestCustomerPortalDeletion(
    portalCaller: V1CustomerPortalCallerContext,
    reason?: string,
  ): Promise<V1DataPrivacyRequestRecord> {
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const cleanReason = reason?.trim() || 'درخواست حذف حساب و داده‌های شخصی';
    await this.restRequest<any[]>('data_privacy_requests', {
      method: 'POST',
      preferServiceRole: true,
      body: JSON.stringify({
        id,
        tenant_id: portalCaller.tenantId,
        customer_id: portalCaller.customerId,
        portal_account_id: portalCaller.portalAccountId,
        firebase_uid: portalCaller.firebaseUid,
        request_type: 'deletion',
        status: 'pending',
        reason: cleanReason,
        requested_at: nowIso,
      }),
    });
    return {
      id,
      tenantId: portalCaller.tenantId,
      customerId: portalCaller.customerId,
      customerName: portalCaller.fullName,
      customerEmail: portalCaller.email,
      portalAccountId: portalCaller.portalAccountId,
      requestType: 'deletion',
      status: 'pending',
      reason: cleanReason,
      requestedAt: nowIso,
      reviewedAt: null,
      reviewedByName: null,
      notes: null,
    };
  }

  public async listDataPrivacyRequests(
    caller: V1CallerContext,
  ): Promise<V1DataPrivacyRequestRecord[]> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const [rows, customers] = await Promise.all([
      this.restRequest<any[]>(
        `data_privacy_requests?tenant_id=eq.${caller.tenantId}&select=*&order=requested_at.desc`,
        { caller },
      ),
      this.restRequest<any[]>(
        `customers?tenant_id=eq.${caller.tenantId}&select=id,full_name,email`,
        { caller },
      ),
    ]);
    const customerMap = new Map<string, { fullName: string; email: string }>();
    for (const c of customers) {
      customerMap.set(String(c.id), { fullName: c.full_name ?? 'مشتری', email: c.email ?? '' });
    }
    return rows.map((r) => {
      const cust = customerMap.get(String(r.customer_id));
      return {
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        customerName: cust?.fullName ?? r.customer_name ?? 'مشتری',
        customerEmail: cust?.email ?? r.customer_email ?? '',
        portalAccountId: r.portal_account_id ?? null,
        requestType: r.request_type,
        status: r.status,
        reason: r.reason ?? '',
        requestedAt: r.requested_at,
        reviewedAt: r.resolved_at ?? r.reviewed_at ?? null,
        reviewedByName: r.reviewed_by_name ?? null,
        notes: r.reviewer_note ?? r.notes ?? null,
      };
    });
  }

  public async reviewDataPrivacyRequest(
    caller: V1CallerContext,
    requestId: string,
    decision: { readonly status: 'completed' | 'rejected'; readonly notes?: string },
  ): Promise<V1DataPrivacyRequestRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const nowIso = new Date().toISOString();
    const noteText = decision.notes?.trim() || '';
    const rows = await this.restRequest<any[]>(
      `data_privacy_requests?id=eq.${encodeURIComponent(requestId)}&tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller },
    );
    const existing = rows[0];
    if (!existing) {
      throw new V1AuthError(404, 'PRIVACY_REQUEST_NOT_FOUND', 'درخواست یافت نشد.');
    }

    if (decision.status === 'completed' && existing.request_type === 'deletion') {
      // Queue the cross-system deletion. The SQL RPC only marks the request
      // in_review; completion is reserved for a worker that confirms both
      // Firebase Auth and Storage cleanup before finalizing database redaction.
      const queuedRows = await this.restRequest<any[]>('rpc/radmux_queue_customer_deletion', {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_request_id: existing.id,
          p_reviewer_user_id: isUuidString(caller.appUserId) ? caller.appUserId : null,
          p_reviewer_note: noteText,
        }),
      });
      const queueResult = queuedRows[0]?.result_json;
      if (!queueResult?.job_id || queueResult?.request_status !== 'in_review') {
        throw new V1AuthError(502, 'PRIVACY_DELETION_QUEUE_FAILED', 'صف حذف داده نتیجه معتبر برنگرداند.');
      }
      return {
        id: existing.id,
        tenantId: existing.tenant_id,
        customerId: existing.customer_id,
        customerName: existing.customer_name ?? 'مشتری',
        customerEmail: existing.customer_email ?? '',
        portalAccountId: existing.portal_account_id ?? null,
        requestType: 'deletion',
        status: 'in_review',
        reason: existing.reason ?? '',
        requestedAt: existing.requested_at,
        reviewedAt: nowIso,
        reviewedByName: caller.displayName,
        notes: noteText || null,
      };
    }

    const updatedRows = await this.restRequest<any[]>(
      `data_privacy_requests?id=eq.${encodeURIComponent(requestId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          status: decision.status,
          resolved_at: nowIso,
          reviewer_user_id: isUuidString(caller.appUserId) ? caller.appUserId : null,
          reviewer_note: noteText,
          updated_at: nowIso,
        }),
      },
    );
    const r = updatedRows[0];
    if (!r) {
      throw new V1AuthError(409, 'PRIVACY_REQUEST_STATE_CONFLICT', 'وضعیت درخواست هم‌زمان تغییر کرده است؛ فهرست را تازه‌سازی کنید.');
    }

    await this.recordAuditLog({
      tenantId: caller.tenantId,
      actorType: 'user',
      actorAppUserId: caller.appUserId,
      action: `privacy.request.${decision.status}`,
      resourceType: 'data_privacy_requests',
      resourceId: r.id,
      metadata: { requestType: r.request_type, customerId: r.customer_id },
    });

    return {
      id: r.id,
      tenantId: r.tenant_id,
      customerId: r.customer_id,
      customerName: r.customer_name ?? 'مشتری',
      customerEmail: r.customer_email ?? '',
      portalAccountId: r.portal_account_id ?? null,
      requestType: r.request_type,
      status: r.status,
      reason: r.reason ?? '',
      requestedAt: r.requested_at,
      reviewedAt: r.resolved_at ?? nowIso,
      reviewedByName: caller.displayName,
      notes: r.reviewer_note || null,
    };
  }

  public async getAnalyticsOverview(
    caller: V1CallerContext,
    filters?: { readonly rangeDays?: number; readonly channel?: string },
  ): Promise<V1AnalyticsOverviewDto> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const rangeDays = Math.max(1, Math.min(90, Number(filters?.rangeDays ?? 14)));
    const channelFilter = (filters?.channel ?? 'all').trim() || 'all';
    const [convs, tickets, runs, voices] = await Promise.all([
      this.listConversations(caller),
      this.listTickets(caller),
      this.listAiRuns(caller),
      this.listVoiceSessions(caller),
    ]);
    const cutoffMs = Date.now() - rangeDays * 86400_000;
    const convsInRange = convs.filter(
      (c) =>
        (channelFilter === 'all' || c.channel === channelFilter) &&
        Date.parse(c.createdAt) >= cutoffMs,
    );
    const aiHandled = convsInRange.filter((c) => c.aiHandled).length;
    const handoffs = convsInRange.filter(
      (c) => c.status === 'handoff_pending' || Boolean(c.handoffReason),
    ).length;
    const resolvedConvs = convsInRange.filter(
      (c) => c.status === 'resolved' || c.status === 'closed',
    ).length;
    const openTickets = tickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length;
    const resolvedTickets = tickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length;
    const abstainedRuns = runs.filter((r) => r.abstained).length;
    const citedRuns = runs.filter((r) => r.citations.length > 0).length;
    const avgLatency = runs.length > 0 ? Math.round(runs.reduce((s, r) => s + r.latencyMs, 0) / runs.length) : 0;

    const channelLabels: Record<string, string> = {
      web_chat: 'چت وب',
      customer_portal: 'پرتال مشتری',
      website_widget: 'ویجت وب‌سایت',
      voice_live: 'صوتی زنده',
      whatsapp: 'واتساپ',
      phone_inbound: 'تلفن ورودی',
    };
    const chMap = new Map<string, { count: number; aiResolvedCount: number }>();
    for (const c of convs) {
      const cur = chMap.get(c.channel) ?? { count: 0, aiResolvedCount: 0 };
      cur.count += 1;
      if (c.aiHandled && (c.status === 'resolved' || c.status === 'ai_handling')) {
        cur.aiResolvedCount += 1;
      }
      chMap.set(c.channel, cur);
    }

    const citationHits = new Map<string, { sourceTitle: string; hits: number }>();
    for (const r of runs) {
      for (const cit of r.citations) {
        const cur = citationHits.get(cit.sourceCode) ?? {
          sourceTitle: cit.sourceTitle,
          hits: 0,
        };
        cur.hits += 1;
        citationHits.set(cit.sourceCode, cur);
      }
    }

    const dayMap = new Map<
      string,
      { conversations: number; aiRuns: number; handoffs: number; tickets: number }
    >();
    const bumpDay = (iso: string, key: 'conversations' | 'aiRuns' | 'handoffs' | 'tickets') => {
      const day = (iso || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
      const cur = dayMap.get(day) ?? { conversations: 0, aiRuns: 0, handoffs: 0, tickets: 0 };
      cur[key] += 1;
      dayMap.set(day, cur);
    };
    for (const c of convsInRange) {
      bumpDay(c.createdAt, 'conversations');
      if (c.status === 'handoff_pending' || c.handoffReason) bumpDay(c.updatedAt, 'handoffs');
    }
    for (const r of runs) bumpDay(r.createdAt, 'aiRuns');
    for (const t of tickets) bumpDay(t.createdAt, 'tickets');

    return {
      tenantId: caller.tenantId,
      rangeDays,
      channelFilter,
      generatedAt: new Date().toISOString(),
      totals: {
        totalConversations: convsInRange.length,
        aiHandledConversations: aiHandled,
        humanHandoffConversations: handoffs,
        resolvedConversations: resolvedConvs,
        openTickets,
        resolvedTickets,
        totalAiRuns: runs.length,
        abstainedAiRuns: abstainedRuns,
        voiceSessionsCount: voices.length,
        averageAiLatencyMs: avgLatency,
        aiResolutionRatePercent: convsInRange.length > 0 ? Math.round((aiHandled / convsInRange.length) * 100) : 0,
        abstentionRatePercent: runs.length > 0 ? Math.round((abstainedRuns / runs.length) * 100) : 0,
        citationCoveragePercent: runs.length > 0 ? Math.round((citedRuns / runs.length) * 100) : 0,
      },
      dailySeries: Array.from(dayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, stats]) => ({ date, ...stats })),
      channelBreakdown: Array.from(chMap.entries()).map(([channel, stats]) => ({
        channel,
        labelFa: channelLabels[channel] ?? channel,
        ...stats,
      })),
      topCitations: Array.from(citationHits.entries())
        .sort(([, a], [, b]) => b.hits - a.hits)
        .slice(0, 8)
        .map(([sourceCode, info]) => ({ sourceCode, ...info })),
    };
  }

  public async listChannelIntegrations(
    caller: V1CallerContext,
  ): Promise<V1ChannelIntegrationRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `channel_integrations?tenant_id=eq.${caller.tenantId}&select=*&order=updated_at.desc`,
      { caller },
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      channelType: r.channel_type,
      displayNameFa: r.display_name ?? r.display_name_fa ?? r.channel_type,
      status: r.status === 'pending' ? 'configured' : r.status,
      endpointUrl: r.endpoint_url ?? '',
      configSummary: r.config_json?.summary ?? r.config_summary ?? '',
      lastVerifiedAt: r.last_verified_at ?? null,
      updatedAt: r.updated_at,
    }));
  }

  public async upsertChannelIntegration(
    caller: V1CallerContext,
    input: {
      readonly channelType: V1ChannelIntegrationType;
      readonly displayNameFa?: string;
      readonly status?: V1ChannelIntegrationRecord['status'];
      readonly endpointUrl?: string;
      readonly configSummary?: string;
    },
  ): Promise<V1ChannelIntegrationRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const nowIso = new Date().toISOString();
    const displayName = input.displayNameFa?.trim() || input.channelType;
    const summaryText = input.configSummary?.trim() ?? '';
    const rows = await this.restRequest<any[]>(
      'channel_integrations?on_conflict=tenant_id,channel_type',
      {
        method: 'POST',
        caller,
        extraHeaders: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          tenant_id: caller.tenantId,
          channel_type: input.channelType,
          display_name: displayName,
          status: input.status ?? 'configured',
          endpoint_url: input.endpointUrl?.trim() ?? '',
          config_json: summaryText ? { summary: summaryText } : {},
          last_verified_at: input.status === 'connected' ? nowIso : null,
          updated_at: nowIso,
        }),
      },
    );
    const r = rows[0] ?? {};
    return {
      id: r.id ?? randomUUID(),
      tenantId: r.tenant_id ?? caller.tenantId,
      channelType: r.channel_type ?? input.channelType,
      displayNameFa: r.display_name ?? displayName,
      status: r.status === 'pending' ? 'configured' : (r.status ?? input.status ?? 'configured'),
      endpointUrl: r.endpoint_url ?? input.endpointUrl?.trim() ?? '',
      configSummary: r.config_json?.summary ?? summaryText,
      lastVerifiedAt: r.last_verified_at ?? null,
      updatedAt: r.updated_at ?? nowIso,
    };
  }

  public async listWebhookEndpoints(caller: V1CallerContext): Promise<V1WebhookEndpointRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `webhook_endpoints?tenant_id=eq.${caller.tenantId}&select=id,tenant_id,name,target_url,events,secret_preview,is_active,last_delivery_at,last_delivery_status,created_at,updated_at&order=created_at.desc`,
      { caller },
    );
    return rows.map((r) => {
      const parsedStatus = r.last_delivery_status ? Number(r.last_delivery_status) : NaN;
      return {
        id: r.id,
        tenantId: r.tenant_id,
        name: r.name,
        targetUrl: r.target_url,
        subscribedEvents: Array.isArray(r.events) ? r.events : [],
        signingSecretPreview: r.secret_preview ?? 'whsec_••••',
        isActive: Boolean(r.is_active),
        lastDeliveryAt: r.last_delivery_at ?? null,
        lastStatusCode: Number.isFinite(parsedStatus) ? parsedStatus : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
  }

  public async createWebhookEndpoint(
    caller: V1CallerContext,
    input: {
      readonly name: string;
      readonly targetUrl: string;
      readonly subscribedEvents: readonly string[];
    },
  ): Promise<{ readonly endpoint: V1WebhookEndpointRecord; readonly signingSecret: string }> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const targetUrl = await validateWebhookTargetUrl(input.targetUrl, this.env);
    const signingSecret = `whsec_${randomBytes(32).toString('hex')}`;
    const signingSecretCiphertext = encryptWebhookSecret(signingSecret, this.env);
    const preview = `whsec_••••${signingSecret.slice(-4)}`;
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    await this.restRequest<any[]>('webhook_endpoints', {
      method: 'POST',
      caller,
      body: JSON.stringify({
        id,
        tenant_id: caller.tenantId,
        name: input.name.trim(),
        target_url: targetUrl,
        events: [...input.subscribedEvents],
        signing_secret_hash: computeSha256Hex(signingSecret),
        signing_secret_ciphertext: signingSecretCiphertext,
        secret_key_version: 1,
        secret_rotation_required: false,
        secret_preview: preview,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
      }),
    });
    return {
      endpoint: {
        id,
        tenantId: caller.tenantId,
        name: input.name.trim(),
        targetUrl,
        subscribedEvents: input.subscribedEvents,
        signingSecretPreview: preview,
        isActive: true,
        lastDeliveryAt: null,
        lastStatusCode: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      signingSecret,
    };
  }

  public async updateWebhookEndpoint(
    caller: V1CallerContext,
    endpointId: string,
    patch: {
      readonly name?: string;
      readonly targetUrl?: string;
      readonly subscribedEvents?: readonly string[];
      readonly isActive?: boolean;
    },
  ): Promise<V1WebhookEndpointRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const validatedTargetUrl = patch.targetUrl ? await validateWebhookTargetUrl(patch.targetUrl, this.env) : undefined;
    const rows = await this.restRequest<any[]>(
      `webhook_endpoints?id=eq.${encodeURIComponent(endpointId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          ...(patch.name ? { name: patch.name.trim() } : {}),
          ...(validatedTargetUrl ? { target_url: validatedTargetUrl } : {}),
          ...(patch.subscribedEvents ? { events: [...patch.subscribedEvents] } : {}),
          ...(patch.isActive !== undefined ? { is_active: patch.isActive } : {}),
          updated_at: new Date().toISOString(),
        }),
      },
    );
    const r = rows[0];
    if (!r) throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'وب‌هوک یافت نشد.');
    const parsedStatus = r.last_delivery_status ? Number(r.last_delivery_status) : NaN;
    return {
      id: r.id,
      tenantId: r.tenant_id,
      name: r.name,
      targetUrl: r.target_url,
      subscribedEvents: Array.isArray(r.events) ? r.events : [],
      signingSecretPreview: r.secret_preview ?? 'whsec_••••',
      isActive: Boolean(r.is_active),
      lastDeliveryAt: r.last_delivery_at ?? null,
      lastStatusCode: Number.isFinite(parsedStatus) ? parsedStatus : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public async deleteWebhookEndpoint(
    caller: V1CallerContext,
    endpointId: string,
  ): Promise<{ readonly deleted: boolean; readonly id: string }> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    await this.restRequest<any[]>(
      `webhook_endpoints?id=eq.${encodeURIComponent(endpointId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        preferServiceRole: true,
        body: JSON.stringify({ is_active: false, updated_at: new Date().toISOString() }),
      },
    );
    return { deleted: true, id: endpointId };
  }

  public async rotateWebhookEndpointSecret(
    caller: V1CallerContext,
    endpointId: string,
  ): Promise<{ readonly endpoint: V1WebhookEndpointRecord; readonly signingSecret: string }> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const signingSecret = `whsec_${randomBytes(32).toString('hex')}`;
    const signingSecretCiphertext = encryptWebhookSecret(signingSecret, this.env);
    const preview = `whsec_••••${signingSecret.slice(-4)}`;
    const nowIso = new Date().toISOString();

    const rows = await this.restRequest<any[]>(
      `webhook_endpoints?id=eq.${encodeURIComponent(endpointId)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        extraHeaders: { Prefer: 'return=representation' },
        body: JSON.stringify({
          signing_secret_hash: computeSha256Hex(signingSecret),
          signing_secret_ciphertext: signingSecretCiphertext,
          secret_key_version: 1,
          secret_rotation_required: false,
          secret_preview: preview,
          updated_at: nowIso,
        }),
      },
    );
    const r = rows[0];
    if (!r) throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'وب‌هوک یافت نشد.');
    const parsedStatus = r.last_delivery_status ? Number(r.last_delivery_status) : NaN;
    return {
      endpoint: {
        id: r.id,
        tenantId: r.tenant_id,
        name: r.name,
        targetUrl: r.target_url,
        subscribedEvents: Array.isArray(r.events) ? r.events : [],
        signingSecretPreview: r.secret_preview ?? preview,
        isActive: Boolean(r.is_active),
        lastDeliveryAt: r.last_delivery_at ?? null,
        lastStatusCode: Number.isFinite(parsedStatus) ? parsedStatus : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      },
      signingSecret,
    };
  }

  public async testDispatchWebhook(
    caller: V1CallerContext,
    endpointId: string,
    eventType = 'radmux.webhook.test',
  ): Promise<V1WebhookDeliveryLogRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const rows = await this.restRequest<any[]>(
      `webhook_endpoints?id=eq.${encodeURIComponent(endpointId)}&tenant_id=eq.${caller.tenantId}&select=*&limit=1`,
      { caller },
    );
    const ep = rows[0];
    if (!ep) throw new V1AuthError(404, 'WEBHOOK_NOT_FOUND', 'وب‌هوک یافت نشد.');

    if (!ep.signing_secret_ciphertext || ep.secret_rotation_required) {
      throw new V1AuthError(409, 'WEBHOOK_SECRET_ROTATION_REQUIRED', 'این Webhook از قالب Secret قدیمی استفاده می‌کند؛ آن را حذف و با Secret جدید ایجاد کنید.');
    }
    const signingSecret = decryptWebhookSecret(ep.signing_secret_ciphertext, this.env);
    const resolvedTarget = await resolveValidatedWebhookTargetUrl(ep.target_url, this.env);
    const targetUrl = resolvedTarget.url.toString();
    const requestId = `req-${Date.now().toString(36)}`;
    const deliveredAt = new Date().toISOString();
    const payload = JSON.stringify({ id: requestId, eventType, tenantId: caller.tenantId, deliveredAt });
    const sig = createHmac('sha256', signingSecret).update(payload).digest('hex');
    const signatureHeader = `t=${Math.floor(Date.now() / 1000)},v1=${sig}`;

    let statusCode = 200;
    let success = true;
    let responsePreview = 'OK';
    const t0 = Date.now();
    try {
      const requestHeaders = {
        'Content-Type': 'application/json',
        'X-Radmux-Signature': signatureHeader,
        'X-Radmux-Event': eventType,
        'X-Radmux-Delivery-Id': requestId,
      };
      if ((this.env.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
        const result = await postWebhookOverPinnedHttps(resolvedTarget, payload, requestHeaders);
        statusCode = result.status;
        success = result.ok;
        responsePreview = result.bodyPreview;
      } else {
        const res = await this.fetchFn(targetUrl, {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
          headers: requestHeaders,
          body: payload,
        });
        statusCode = res.status;
        success = res.ok;
        responsePreview = (await res.text()).slice(0, 200) || `HTTP ${res.status}`;
      }
    } catch (err) {
      statusCode = 502;
      success = false;
      responsePreview = err instanceof Error ? err.message : 'DELIVERY_FAILED';
    }
    const latencyMs = Math.max(1, Date.now() - t0);

    const logId = randomUUID();
    await this.restRequest<any[]>('webhook_delivery_logs', {
      method: 'POST',
      caller,
      preferServiceRole: true,
      body: JSON.stringify({
        id: logId,
        tenant_id: caller.tenantId,
        webhook_endpoint_id: ep.id,
        event_type: eventType,
        payload_summary_json: {
          requestId,
          endpointName: ep.name,
          responsePreview,
        },
        http_status: statusCode,
        success,
        latency_ms: latencyMs,
        error_message: success ? null : responsePreview,
        delivered_at: deliveredAt,
      }),
    });

    await this.restRequest<any[]>(
      `webhook_endpoints?id=eq.${encodeURIComponent(ep.id)}&tenant_id=eq.${caller.tenantId}`,
      {
        method: 'PATCH',
        caller,
        preferServiceRole: true,
        body: JSON.stringify({
          last_delivery_status: String(statusCode),
          last_delivery_at: deliveredAt,
          updated_at: deliveredAt,
        }),
      },
    );

    return {
      id: logId,
      tenantId: caller.tenantId,
      endpointId: ep.id,
      endpointName: ep.name,
      eventType,
      requestId,
      statusCode,
      latencyMs,
      success,
      signatureHeader,
      responsePreview,
      deliveredAt,
    };
  }

  public async listWebhookDeliveryLogs(
    caller: V1CallerContext,
    endpointId?: string,
  ): Promise<V1WebhookDeliveryLogRecord[]> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const filter = endpointId
      ? `webhook_delivery_logs?tenant_id=eq.${caller.tenantId}&webhook_endpoint_id=eq.${encodeURIComponent(endpointId)}&select=*&order=delivered_at.desc&limit=50`
      : `webhook_delivery_logs?tenant_id=eq.${caller.tenantId}&select=*&order=delivered_at.desc&limit=50`;
    const rows = await this.restRequest<any[]>(filter, { caller });
    return rows.map((r) => {
      const summary = r.payload_summary_json ?? {};
      return {
        id: r.id,
        tenantId: r.tenant_id,
        endpointId: r.webhook_endpoint_id,
        endpointName: summary.endpointName ?? r.webhook_endpoint_id,
        eventType: r.event_type,
        requestId: summary.requestId ?? r.id,
        statusCode: Number(r.http_status ?? 200),
        latencyMs: Number(r.latency_ms ?? 1),
        success: Boolean(r.success),
        signatureHeader: '',
        responsePreview: summary.responsePreview ?? r.error_message ?? '',
        deliveredAt: r.delivered_at,
      };
    });
  }

  public async getTenantSubscription(
    caller: V1CallerContext,
  ): Promise<V1TenantSubscriptionRecord> {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    const subRows = await this.restRequest<any[]>(
      `tenant_subscriptions?tenant_id=eq.${encodeURIComponent(caller.tenantId)}&select=*&limit=1`,
      { caller },
    );
    const r = subRows[0];
    if (!r) throw new V1AuthError(402, 'SUBSCRIPTION_REQUIRED', 'اشتراک این مستأجر هنوز ایجاد نشده است.');
    const periodStart = new Date(r.current_period_start);
    const periodEnd = new Date(r.current_period_end);
    if (!Number.isFinite(periodStart.getTime()) || !Number.isFinite(periodEnd.getTime()) || periodEnd <= periodStart) {
      throw new V1AuthError(503, 'SUBSCRIPTION_PERIOD_INVALID', 'بازه صورتحساب مستأجر معتبر نیست.');
    }
    const usageRows = await this.restRequest<any[]>(
      'rpc/radmux_get_tenant_usage',
      {
        method: 'POST',
        preferServiceRole: true,
        body: JSON.stringify({
          p_tenant_id: caller.tenantId,
          p_period_start: periodStart.toISOString(),
          p_period_end: periodEnd.toISOString(),
        }),
      },
    );
    const usage = usageRows[0];
    if (!usage) throw new V1AuthError(503, 'SUBSCRIPTION_USAGE_UNAVAILABLE', 'امکان محاسبه مصرف اشتراک وجود ندارد.');
    const planCode = (r.plan_code ?? 'growth') as 'starter' | 'growth' | 'enterprise';
    const catalog = PLAN_CATALOG[planCode] ?? PLAN_CATALOG.growth;
    return {
      tenantId: caller.tenantId,
      planCode,
      planNameFa: catalog.planNameFa,
      status: r.status === 'canceled' ? 'past_due' : r.status,
      monthlyMessagesQuota: Number(r.ai_runs_limit),
      monthlyMessagesUsed: Number(usage.ai_runs_used ?? 0),
      voiceMinutesQuota: Number(r.voice_minutes_limit),
      voiceMinutesUsed: Math.round(Number(usage.voice_minutes_used ?? 0)),
      knowledgeDocsQuota: Number(r.knowledge_docs_limit),
      knowledgeDocsUsed: Number(usage.knowledge_docs_used ?? 0),
      seatsQuota: Number(r.seats_limit),
      seatsUsed: Number(usage.seats_used ?? 0),
      billingCycleStart: r.current_period_start,
      billingCycleEnd: r.current_period_end,
      updatedAt: r.updated_at,
    };
  }


  public async updateTenantSubscription(
    caller: V1CallerContext,
    patch: {
      readonly planCode: 'starter' | 'growth' | 'enterprise';
      readonly status?: V1TenantSubscriptionRecord['status'];
    },
  ): Promise<V1TenantSubscriptionRecord> {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    const cat = PLAN_CATALOG[patch.planCode] ?? PLAN_CATALOG.growth;
    const nowIso = new Date().toISOString();
    await this.restRequest<any[]>('tenant_subscriptions?on_conflict=tenant_id', {
      method: 'POST',
      caller,
      extraHeaders: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        tenant_id: caller.tenantId,
        plan_code: patch.planCode,
        status: patch.status ?? 'active',
        ai_runs_limit: cat.monthlyMessagesQuota,
        voice_minutes_limit: cat.voiceMinutesQuota,
        knowledge_docs_limit: cat.knowledgeDocsQuota,
        seats_limit: cat.seatsQuota,
        updated_at: nowIso,
      }),
    });
    return this.getTenantSubscription(caller);
  }

  public async createCustomerPortalVoiceLiveToken(
    portalCaller: V1CustomerPortalCallerContext,
    options?: { readonly sessionId?: string | null },
  ): Promise<V1VoiceLiveTokenDto> {
    if (!portalCaller.isSandboxMode) {
      const consentRow = await this.readCustomerPortalVoiceConsent(portalCaller);
      this.assertCustomerPortalRecordingConsent(consentRow);
    }
    const session = options?.sessionId
      ? (await this.listCustomerPortalVoiceSessions(portalCaller)).find(
          (s) => s.id === options.sessionId,
        )
      : await this.startCustomerPortalVoiceSession(portalCaller, {
          connectionMode: 'live_webrtc',
        });
    if (!session) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی یافت نشد.');
    }
    if (session.status !== 'active') {
      throw new V1AuthError(
        409,
        'VOICE_SESSION_NOT_ACTIVE',
        'برای نشست پایان‌یافته یا ناموفق نمی‌توان توکن تماس زنده صادر کرد.',
      );
    }

    const [assistantConfig, crmCustomerRows, tenantRows, tenantSettingsRows] = await Promise.all([
      this.getAssistantConfigForVerifiedPortalTenant(portalCaller.tenantId),
      this.restRequest<any[]>(
        `customers?id=eq.${encodeURIComponent(portalCaller.customerId)}&tenant_id=eq.${encodeURIComponent(portalCaller.tenantId)}&deleted_at=is.null&select=id,tenant_id,full_name,company_name,interested_product&limit=1`,
        { preferServiceRole: true },
      ),
      this.restRequest<any[]>(
        `tenants?id=eq.${encodeURIComponent(portalCaller.tenantId)}&select=id,name,slug&limit=1`,
        { preferServiceRole: true },
      ),
      this.restRequest<any[]>(
        `tenant_settings?tenant_id=eq.${encodeURIComponent(portalCaller.tenantId)}&select=settings_json&limit=1`,
        { preferServiceRole: true },
      ),
    ]);
    const crmCustomer = crmCustomerRows[0]?.tenant_id === portalCaller.tenantId
      ? crmCustomerRows[0]
      : null;
    const tenantRow = tenantRows[0];
    const tenantSettings = tenantSettingsRows[0]?.settings_json ?? {};
    const customerContext = {
      name: String(crmCustomer?.full_name ?? portalCaller.fullName),
      companyName: String(crmCustomer?.company_name ?? ''),
      interestedProduct: crmCustomer?.interested_product
        ? String(crmCustomer.interested_product)
        : undefined,
    };
    const businessContext = tenantRow
      ? {
          displayNameFa: String(tenantSettings.displayNameFa ?? tenantRow.name ?? ''),
          legalNameFa: String(tenantSettings.legalNameFa ?? ''),
          supportPhone: String(tenantSettings.supportPhone ?? ''),
          supportEmail: String(tenantSettings.supportEmail ?? ''),
          workingHoursFa: String(tenantSettings.workingHoursFa ?? ''),
          primaryDomain: String(tenantSettings.primaryDomain ?? 'localhost'),
        }
      : undefined;
    const systemInstruction = buildProfessionalPersianLiveVoicePrompt(assistantConfig, {
      customerContext,
      businessContext,
    });

    let token;
    try {
      token = await createGeminiLiveEphemeralToken({
        apiKey: this.env.GEMINI_API_KEY,
        model: resolveGeminiLiveModel(this.env.GEMINI_LIVE_MODEL),
        systemInstruction,
      });
    } catch (error) {
      if (error instanceof GeminiLiveProvisioningError) {
        // Keep operational telemetry useful without logging API keys, tokens,
        // customer/session identifiers, provider response bodies, or PII.
        console.error('[RADMUX] Gemini Live ephemeral-token provisioning failed', {
          errorCode: error.code,
          httpStatus: error.statusCode,
          providerHttpStatus: error.providerHttpStatus,
          providerErrorCode: error.providerErrorCode,
          providerErrorMessage: error.providerErrorMessage,
          apiKeyFormat: this.env.GEMINI_API_KEY?.startsWith('AQ.')
            ? 'google_aq_format'
            : this.env.GEMINI_API_KEY?.startsWith('AIza')
              ? 'google_legacy_AIza_format'
              : this.env.GEMINI_API_KEY?.trim()
                ? 'other_nonempty_format'
                : 'missing',
        });
        throw new V1AuthError(
          error.statusCode,
          error.code,
          error.message,
        );
      }
      throw error;
    }

    // The session row starts with the tenant's assistant voiceModel. Persist
    // the effective model from the minted token so audits show what Live used.
    try {
      await this.restRequest(
        `voice_sessions?id=eq.${encodeURIComponent(session.id)}&tenant_id=eq.${encodeURIComponent(portalCaller.tenantId)}`,
        {
          method: 'PATCH',
          preferServiceRole: true,
          body: JSON.stringify({
            model_used: token.model,
            implementation_status: 'LIVE',
          }),
        },
      );
    } catch {
      // Token issuance must not fail because optional model telemetry failed.
      console.warn('[RADMUX] Could not persist effective Customer Portal Live model metadata.');
    }

    return {
      mode: 'gemini_live_ephemeral',
      model: token.model,
      sessionId: session.id,
      wsEndpointHint:
        GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL,
      ephemeralToken: token.name,
      audioWorkletSampleRateHz: 16000,
      outputSampleRateHz: 24000,
      supportsBargeIn: true,
      diagnosticReasonFa:
        'توکن یک‌بارمصرف Gemini Live صادر شد؛ اعتبار شروع نشست ۶۰ ثانیه و اعتبار کل توکن ۳۰ دقیقه است.',
      expiresAt: token.expiresAt,
    };
  }
}

export const isValidSupabaseServerUrl = isSharedValidSupabaseServerUrl;
export const hasSupabaseServerConfig = (env: ServerEnvironmentMap): boolean =>
  hasSharedSupabaseServerConfig(env);

let sharedSandboxRepo: InMemoryV1DomainRepository | null = null;
let sharedSupabaseRepo: SupabaseV1DomainRepository | null = null;
let sharedSupabaseRepoFingerprint: string | null = null;

export function resetSharedV1DomainRepositoryCacheForTests(): void {
  sharedSandboxRepo = null;
  sharedSupabaseRepo = null;
  sharedSupabaseRepoFingerprint = null;
}

export function getDefaultV1DomainRepository(
  env: ServerEnvironmentMap = process.env as ServerEnvironmentMap,
): V1DomainRepository {
  if (hasSupabaseServerConfig(env)) {
    const cacheFingerprint = computeSupabaseRepoCacheFingerprint(
      env.SUPABASE_URL ?? '',
      env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    );
    if (!sharedSupabaseRepo || sharedSupabaseRepoFingerprint !== cacheFingerprint) {
      sharedSupabaseRepo = new SupabaseV1DomainRepository({ overrideEnv: env });
      sharedSupabaseRepoFingerprint = cacheFingerprint;
    }
    return sharedSupabaseRepo;
  }

  if (isV1SandboxAllowed(env)) {
    if (!sharedSandboxRepo) {
      sharedSandboxRepo = new InMemoryV1DomainRepository(true);
    }
    return sharedSandboxRepo;
  }

  void isNonPlaceholderServerSecret;

  throw new V1AuthError(
    503,
    'V1_STORAGE_UNAVAILABLE',
    'پایگاه داده عملیاتی Supabase در سرور تنظیم نشده و حالت Sandbox نیز به صورت امن غیرفعال است. در محیط پیش‌نمایش (Preview) مسیرهای وابسته به پایگاه داده با کد ۵۰۳ محافظت می‌شوند.',
  );
}
