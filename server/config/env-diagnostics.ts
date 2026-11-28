/**
 * RADMUX Environment & Operational Diagnostics Service
 * Evaluates server-side configuration readiness and optional bounded read-only
 * infrastructure health probes without ever exposing raw secrets, URLs, or keys.
 *
 * Strictly evidence-based:
 * - Never labels a provider LIVE_VERIFIED merely because a secret or env var exists.
 * - Explicitly distinguishes LIVE_VERIFIED, CONFIGURED_UNVERIFIED, PARTIAL,
 *   BLOCKED, SANDBOX_ONLY, and NOT_TESTED.
 */

import type { ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import { verifyFirebaseIdToken } from '../auth/verify-token.ts';
import {
  hasSupabaseServerConfig,
  isNonPlaceholderServerSecret,
  isValidSupabaseServerUrl,
} from '../supabase/config-validator.ts';
import { resolveGeminiTextModel } from '../v1/ai-orchestrator.ts';
import { isV1SandboxAllowed } from '../v1/domain-repository.ts';
import {
  DEFAULT_GEMINI_LIVE_MODEL,
  GeminiLiveProvisioningError,
  resolveGeminiLiveModel,
} from '../v1/gemini-live.ts';

export type EvidenceVerificationStatus =
  | 'LIVE_VERIFIED'
  | 'CONFIGURED_UNVERIFIED'
  | 'PARTIAL'
  | 'BLOCKED'
  | 'SANDBOX_ONLY'
  | 'NOT_TESTED';

export interface ProviderDiagnosticStatus {
  readonly configured: boolean;
  readonly operationalMode:
    | 'live_verified'
    | 'configured_unverified'
    | 'partial'
    | 'sandbox_fallback'
    | 'unconfigured';
  readonly verificationStatus: EvidenceVerificationStatus;
  readonly safeErrorCode: string | null;
  readonly missingVariables: readonly string[];
  readonly requiredVariables: readonly {
    readonly name: string;
    readonly present: boolean;
    readonly scope: 'server_only' | 'client_public';
  }[];
  readonly summaryFa: string;
}

export interface RuntimePublicSupabaseClientDiagnostic {
  readonly urlConfigured: boolean;
  readonly publishableKeyConfigured: boolean;
  readonly configured: boolean;
  readonly verificationStatus: EvidenceVerificationStatus;
  readonly summaryFa: string;
}

export interface RuntimeDatabaseHealthDiagnostic {
  readonly status: 'healthy' | 'unreachable' | 'unconfigured' | 'not_probed';
  readonly verificationStatus: EvidenceVerificationStatus;
  readonly httpStatus: number | null;
  readonly safeErrorCode: string | null;
  readonly probedAt: string | null;
}

export interface RuntimeStorageAvailabilityDiagnostic {
  readonly status: 'healthy' | 'not_probed' | 'unreachable' | 'unconfigured';
  readonly verificationStatus: EvidenceVerificationStatus;
  readonly uploadWorkflowStatus: 'NOT_TESTED';
  readonly bucketName: string;
  readonly httpStatus: number | null;
  readonly safeErrorCode: string | null;
}

export interface RuntimeAuthenticationStateDiagnostic {
  readonly requestAuthenticated: boolean;
  readonly status: 'verified_firebase_bearer' | 'unauthenticated' | 'invalid_or_unverified_bearer';
  readonly safeErrorCode: string | null;
}

export interface RuntimeGeminiLiveDiagnostic {
  readonly status: 'configured_unverified' | 'invalid_model' | 'unconfigured' | 'sandbox_relay_only';
  readonly verificationStatus: EvidenceVerificationStatus;
  readonly model: string | null;
  readonly textModel: string;
  readonly embeddingModel: string;
  readonly safeErrorCode: string | null;
  readonly summaryFa: string;
}

export interface RuntimeWorkerSchedulingDiagnostic {
  readonly workerSecretConfigured: boolean;
  readonly cronFallbackConfigured: boolean;
  readonly webhookEncryptionKeyConfigured: boolean;
  readonly firstOwnerProvisioningSecretConfigured: boolean;
  readonly sessionEncryptionKeyConfigured: boolean;
  readonly schedulerStatus: 'not_verified_external';
  readonly verificationStatus: 'NOT_TESTED';
  readonly summaryFa: string;
}

export interface EnvironmentDiagnosticsReport {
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
    readonly reachable: true;
    readonly endpoint: '/api/v1/diagnostics/env';
    readonly verificationStatus: 'LIVE_VERIFIED';
  };
  readonly firebaseAuth: ProviderDiagnosticStatus & {
    readonly jwksProjectIdConfigured: boolean;
  };
  readonly authenticationState: RuntimeAuthenticationStateDiagnostic;
  readonly supabaseDatabase: ProviderDiagnosticStatus;
  readonly publicSupabaseClient: RuntimePublicSupabaseClientDiagnostic;
  readonly databaseHealth: RuntimeDatabaseHealthDiagnostic;
  readonly geminiAi: ProviderDiagnosticStatus & {
    readonly textModel: string;
    readonly liveModel: string | null;
    readonly embeddingModel: string;
  };
  readonly geminiLiveTokenProvisioning: RuntimeGeminiLiveDiagnostic;
  readonly storageAvailability: RuntimeStorageAvailabilityDiagnostic;
  readonly workerScheduling: RuntimeWorkerSchedulingDiagnostic;
}

export interface EvaluateDiagnosticsProbeOptions {
  readonly probeLive?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly authorizationHeader?: string | null;
  readonly verifyToken?: typeof verifyFirebaseIdToken;
}

function isRealEnvValue(val: string | undefined): boolean {
  return isNonPlaceholderServerSecret(val);
}

function resolveSafeLiveModel(env: Record<string, string | undefined>): {
  readonly model: string | null;
  readonly invalidErrorCode: string | null;
} {
  try {
    return {
      model: resolveGeminiLiveModel(env.GEMINI_LIVE_MODEL),
      invalidErrorCode: null,
    };
  } catch (error) {
    if (error instanceof GeminiLiveProvisioningError) {
      return { model: null, invalidErrorCode: error.code };
    }
    return { model: null, invalidErrorCode: 'GEMINI_LIVE_MODEL_INVALID' };
  }
}

export function evaluateEnvironmentDiagnostics(
  env: Record<string, string | undefined> = process.env,
): EnvironmentDiagnosticsReport {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const isProduction = nodeEnv.toLowerCase() === 'production';
  const allowDevSandbox = isV1SandboxAllowed(env);

  const hasFirebaseProjectId = isRealEnvValue(env.FIREBASE_PROJECT_ID);
  const hasFirebaseClientEmail = isRealEnvValue(env.FIREBASE_CLIENT_EMAIL);
  const hasFirebasePrivateKey = isRealEnvValue(env.FIREBASE_PRIVATE_KEY);
  const firebaseConfigured = hasFirebaseProjectId && hasFirebaseClientEmail && hasFirebasePrivateKey;
  const missingFirebaseVars: string[] = [];
  if (!hasFirebaseProjectId) missingFirebaseVars.push('FIREBASE_PROJECT_ID');
  if (!hasFirebaseClientEmail) missingFirebaseVars.push('FIREBASE_CLIENT_EMAIL');
  if (!hasFirebasePrivateKey) missingFirebaseVars.push('FIREBASE_PRIVATE_KEY');

  const hasSupabaseUrl = isValidSupabaseServerUrl(env.SUPABASE_URL);
  const hasRawSupabaseUrl = isRealEnvValue(env.SUPABASE_URL);
  const hasSupabaseServiceRole = isRealEnvValue(env.SUPABASE_SERVICE_ROLE_KEY);
  const supabaseConfigured = hasSupabaseServerConfig(env);
  const missingSupabaseVars: string[] = [];
  if (!hasSupabaseUrl) missingSupabaseVars.push('SUPABASE_URL');
  if (!hasSupabaseServiceRole) missingSupabaseVars.push('SUPABASE_SERVICE_ROLE_KEY');

  const supabaseSafeErrorCode = supabaseConfigured
    ? null
    : hasRawSupabaseUrl && !hasSupabaseUrl
      ? 'SUPABASE_URL_INVALID'
      : 'SUPABASE_SERVER_CONFIG_MISSING';

  const publicSupabaseUrlConfigured =
    isValidSupabaseServerUrl(env.VITE_SUPABASE_URL) ||
    isValidSupabaseServerUrl(env.NEXT_PUBLIC_SUPABASE_URL);
  const publicSupabasePublishableKeyConfigured =
    isRealEnvValue(env.VITE_SUPABASE_PUBLISHABLE_KEY) ||
    isRealEnvValue(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ||
    isRealEnvValue(env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const publicSupabaseConfigured =
    publicSupabaseUrlConfigured && publicSupabasePublishableKeyConfigured;

  const hasGeminiKey = isRealEnvValue(env.GEMINI_API_KEY);
  const textModel = resolveGeminiTextModel(undefined, env);
  // The production RAG pipeline pins Gemini Embedding 2 to preserve the 1536d vector-space contract.
  // Do not report the retired/legacy 001 default or imply an environment override is honored.
  const embeddingModel = 'gemini-embedding-2';
  const liveModelResolution = resolveSafeLiveModel(env);
  const activeLiveModel = liveModelResolution.model;

  const selectedRepositoryType: EnvironmentDiagnosticsReport['selectedRepositoryType'] =
    supabaseConfigured
      ? 'SupabaseV1DomainRepository'
      : allowDevSandbox
        ? 'InMemoryV1DomainRepository'
        : 'none';

  const dataMode: EnvironmentDiagnosticsReport['dataMode'] = supabaseConfigured
    ? 'live_supabase'
    : allowDevSandbox
      ? 'sandbox_memory'
      : 'unconfigured';

  const geminiLiveStatus: RuntimeGeminiLiveDiagnostic['status'] =
    !supabaseConfigured && allowDevSandbox
      ? 'sandbox_relay_only'
      : liveModelResolution.invalidErrorCode
        ? 'invalid_model'
        : hasGeminiKey
          ? 'configured_unverified'
          : 'unconfigured';

  const geminiLiveVerificationStatus: EvidenceVerificationStatus =
    geminiLiveStatus === 'configured_unverified'
      ? 'CONFIGURED_UNVERIFIED'
      : geminiLiveStatus === 'sandbox_relay_only'
        ? 'SANDBOX_ONLY'
        : 'BLOCKED';

  const geminiLiveSafeErrorCode =
    geminiLiveStatus === 'sandbox_relay_only'
      ? 'SANDBOX_SERVER_RELAY_ONLY'
      : liveModelResolution.invalidErrorCode
        ? liveModelResolution.invalidErrorCode
        : hasGeminiKey
          ? null
          : 'GEMINI_API_KEY_MISSING';

  const workerSecretConfigured = isRealEnvValue(env.RADMUX_WORKER_SECRET);
  const cronFallbackConfigured = isRealEnvValue(env.CRON_SECRET);
  const webhookEncryptionKeyConfigured = isRealEnvValue(env.RADMUX_WEBHOOK_ENCRYPTION_KEY);
  const firstOwnerProvisioningSecretConfigured = isRealEnvValue(
    env.RADMUX_FIRST_OWNER_PROVISIONING_SECRET,
  );
  const sessionEncryptionKeyConfigured = isRealEnvValue(env.SESSION_ENCRYPTION_KEY);

  return {
    timestamp: new Date().toISOString(),
    nodeEnv,
    runtimeEnvironment: {
      nodeEnv,
      isProduction,
      appUrlConfigured: isRealEnvValue(env.APP_URL),
    },
    allowDevSandbox,
    sandboxEnabled: allowDevSandbox,
    sandboxPolicy: allowDevSandbox ? 'explicit_local_opt_in' : 'disabled_fail_closed',
    selectedRepositoryType,
    dataMode,
    apiReachability: {
      reachable: true,
      endpoint: '/api/v1/diagnostics/env',
      verificationStatus: 'LIVE_VERIFIED',
    },
    firebaseAuth: {
      configured: firebaseConfigured,
      jwksProjectIdConfigured: hasFirebaseProjectId,
      operationalMode: firebaseConfigured
        ? 'configured_unverified'
        : hasFirebaseProjectId
          ? 'partial'
          : allowDevSandbox
            ? 'sandbox_fallback'
            : 'unconfigured',
      verificationStatus: firebaseConfigured
        ? 'CONFIGURED_UNVERIFIED'
        : hasFirebaseProjectId
          ? 'PARTIAL'
          : allowDevSandbox
            ? 'SANDBOX_ONLY'
            : 'BLOCKED',
      safeErrorCode: firebaseConfigured
        ? null
        : hasFirebaseProjectId
          ? 'FIREBASE_SERVICE_ACCOUNT_INCOMPLETE'
          : 'FIREBASE_SERVER_CONFIG_MISSING',
      missingVariables: missingFirebaseVars,
      requiredVariables: [
        { name: 'FIREBASE_PROJECT_ID', present: hasFirebaseProjectId, scope: 'server_only' },
        { name: 'FIREBASE_CLIENT_EMAIL', present: hasFirebaseClientEmail, scope: 'server_only' },
        { name: 'FIREBASE_PRIVATE_KEY', present: hasFirebasePrivateKey, scope: 'server_only' },
      ],
      summaryFa: firebaseConfigured
        ? 'اعتبارنامه حساب سرویس Firebase Admin در سرور تنظیم شده است (CONFIGURED_UNVERIFIED؛ تأیید زنده نیازمند ورود واقعی و بررسی Custom Claims است).'
        : hasFirebaseProjectId
          ? 'فقط FIREBASE_PROJECT_ID تنظیم شده است (PARTIAL)؛ بررسی JWKS ممکن است اما صدور Custom Claims و حذف حساب Admin مسدود است.'
          : 'تنظیمات سروری Firebase Admin در این محیط تنظیم نشده است (BLOCKED در مسیرهای نیازمند Admin SDK).',
    },
    authenticationState: {
      requestAuthenticated: false,
      status: 'unauthenticated',
      safeErrorCode: null,
    },
    supabaseDatabase: {
      configured: supabaseConfigured,
      operationalMode: supabaseConfigured
        ? 'configured_unverified'
        : allowDevSandbox
          ? 'sandbox_fallback'
          : 'unconfigured',
      verificationStatus: supabaseConfigured
        ? 'CONFIGURED_UNVERIFIED'
        : allowDevSandbox
          ? 'SANDBOX_ONLY'
          : 'BLOCKED',
      safeErrorCode: supabaseSafeErrorCode,
      missingVariables: missingSupabaseVars,
      requiredVariables: [
        { name: 'SUPABASE_URL', present: hasSupabaseUrl, scope: 'server_only' },
        { name: 'SUPABASE_SERVICE_ROLE_KEY', present: hasSupabaseServiceRole, scope: 'server_only' },
      ],
      summaryFa: supabaseConfigured
        ? 'متغیرهای سروری Supabase تنظیم شده‌اند و مخزن SupabaseV1DomainRepository انتخاب شده است (وضعیت زنده فقط پس از probe واقعی تأیید می‌شود).'
        : allowDevSandbox
          ? 'متغیرهای سرور Supabase تنظیم نشده‌اند؛ حالت صریح RADMUX_ENABLE_V1_SANDBOX=true فعال است (SANDBOX_ONLY).'
          : 'پایگاه داده عملیاتی Supabase در این محیط (Preview) تنظیم نشده و حالت Sandbox نیز به‌صورت امن غیرفعال است (مسیرهای DB با کد ۵۰۳ محافظت می‌شوند).',
    },
    publicSupabaseClient: {
      urlConfigured: publicSupabaseUrlConfigured,
      publishableKeyConfigured: publicSupabasePublishableKeyConfigured,
      configured: publicSupabaseConfigured,
      verificationStatus: publicSupabaseConfigured
        ? 'CONFIGURED_UNVERIFIED'
        : publicSupabaseUrlConfigured || publicSupabasePublishableKeyConfigured
          ? 'PARTIAL'
          : 'NOT_TESTED',
      summaryFa: publicSupabaseConfigured
        ? 'پیکربندی عمومی کلاینت Supabase (URL و کلید عمومی Publishable/Anon) در محیط موجود است (مقدار افشا نمی‌شود).'
        : 'متغیرهای عمومی کلاینت Supabase در این محیط تنظیم نشده‌اند (در محیط Preview نیازی به اتصال مستقیم مرورگر به پایگاه داده نیست).',
    },
    databaseHealth: {
      status: supabaseConfigured ? 'not_probed' : 'unconfigured',
      verificationStatus: supabaseConfigured
        ? 'NOT_TESTED'
        : allowDevSandbox
          ? 'SANDBOX_ONLY'
          : 'BLOCKED',
      httpStatus: null,
      safeErrorCode: supabaseSafeErrorCode,
      probedAt: null,
    },
    geminiAi: {
      configured: hasGeminiKey,
      operationalMode: hasGeminiKey ? 'configured_unverified' : 'unconfigured',
      verificationStatus: hasGeminiKey ? 'CONFIGURED_UNVERIFIED' : 'BLOCKED',
      safeErrorCode: hasGeminiKey ? null : 'GEMINI_API_KEY_MISSING',
      missingVariables: hasGeminiKey ? [] : ['GEMINI_API_KEY'],
      textModel,
      liveModel: activeLiveModel,
      embeddingModel,
      requiredVariables: [
        { name: 'GEMINI_API_KEY', present: hasGeminiKey, scope: 'server_only' },
      ],
      summaryFa: hasGeminiKey
        ? `GEMINI_API_KEY در محیط سرور موجود است (CONFIGURED_UNVERIFIED). متن از مدل ${textModel} و صدای زنده از مدل ${activeLiveModel ?? DEFAULT_GEMINI_LIVE_MODEL} استفاده می‌کند؛ وجود کلید به‌تنهایی موفقیت فراخوانی API یا WebSocket را اثبات نمی‌کند.`
        : 'کلید سروری GEMINI_API_KEY در این محیط تنظیم نشده است (BLOCKED برای تولید پاسخ متنی و تماس صوتی زنده Gemini).',
    },
    geminiLiveTokenProvisioning: {
      status: geminiLiveStatus,
      verificationStatus: geminiLiveVerificationStatus,
      model: activeLiveModel,
      textModel,
      embeddingModel,
      safeErrorCode: geminiLiveSafeErrorCode,
      summaryFa:
        geminiLiveStatus === 'configured_unverified'
          ? `پیکربندی صدور توکن یک‌بارمصرف برای مدل ${activeLiveModel} در سرور موجود است (CONFIGURED_UNVERIFIED)؛ وضعیت واقعی تنها پس از آزمون زنده ephemeral token و WebSocket تأیید می‌شود.`
          : geminiLiveStatus === 'sandbox_relay_only'
            ? 'حالت Sandbox فعال است و مسیر مشتری در حافظه تنها server_relay_webrtc برمی‌گرداند (SANDBOX_ONLY).'
            : geminiLiveStatus === 'invalid_model'
              ? 'مقدار GEMINI_LIVE_MODEL در فهرست مدل‌های پشتیبانی‌شده RADMUX نیست (BLOCKED).'
              : 'GEMINI_API_KEY تنظیم نشده است؛ صدور توکن یک‌بارمصرف Gemini Live غیرفعال است (BLOCKED).',
    },
    storageAvailability: {
      status: supabaseConfigured ? 'not_probed' : 'unconfigured',
      verificationStatus: supabaseConfigured
        ? 'NOT_TESTED'
        : allowDevSandbox
          ? 'SANDBOX_ONLY'
          : 'BLOCKED',
      uploadWorkflowStatus: 'NOT_TESTED',
      bucketName: 'knowledge-documents',
      httpStatus: null,
      safeErrorCode: supabaseSafeErrorCode,
    },
    workerScheduling: {
      workerSecretConfigured,
      cronFallbackConfigured,
      webhookEncryptionKeyConfigured,
      firstOwnerProvisioningSecretConfigured,
      sessionEncryptionKeyConfigured,
      schedulerStatus: 'not_verified_external',
      verificationStatus: 'NOT_TESTED',
      summaryFa:
        workerSecretConfigured || cronFallbackConfigured
          ? 'کلید احراز هویت کارگر پس‌زمینه تنظیم شده است، اما زمان‌بند بیرونی (Cron/Worker Scheduler) در محیط فعلی راستی‌آزمایی نشده است (NOT_TESTED).'
          : 'کلید کارگر پس‌زمینه (RADMUX_WORKER_SECRET / CRON_SECRET) تنظیم نشده و زمان‌بند بیرونی راستی‌آزمایی نشده است (NOT_TESTED).',
    },
  };
}

async function probeSupabaseEndpoint(params: {
  readonly url: string;
  readonly serviceRoleKey: string;
  readonly method: 'HEAD' | 'GET';
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
}): Promise<{
  readonly ok: boolean;
  readonly httpStatus: number | null;
  readonly safeErrorCode: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const response = await params.fetchImpl(params.url, {
      method: params.method,
      headers: {
        apikey: params.serviceRoleKey,
        Authorization: `Bearer ${params.serviceRoleKey}`,
      },
      signal: controller.signal,
    });
    if (response.ok) {
      return { ok: true, httpStatus: response.status, safeErrorCode: null };
    }
    return {
      ok: false,
      httpStatus: response.status,
      safeErrorCode:
        response.status === 401 || response.status === 403
          ? 'SUPABASE_AUTH_REJECTED'
          : response.status === 404
            ? 'SUPABASE_RESOURCE_NOT_FOUND'
            : `SUPABASE_HTTP_${response.status}`,
    };
  } catch {
    return {
      ok: false,
      httpStatus: null,
      safeErrorCode: controller.signal.aborted
        ? 'SUPABASE_PROBE_TIMEOUT'
        : 'SUPABASE_PROBE_NETWORK_ERROR',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function evaluateEnvironmentDiagnosticsWithProbes(
  env: Record<string, string | undefined> = process.env,
  options: EvaluateDiagnosticsProbeOptions = {},
): Promise<EnvironmentDiagnosticsReport> {
  const base = evaluateEnvironmentDiagnostics(env);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 4_000;

  // 1. Optional request bearer verification (never leaks claims/tokens)
  let authenticationState: RuntimeAuthenticationStateDiagnostic = base.authenticationState;
  const rawAuth = (options.authorizationHeader ?? '').trim();
  if (rawAuth.toLowerCase().startsWith('bearer ')) {
    const token = rawAuth.slice(7).trim();
    if (token) {
      const verifyFn = options.verifyToken ?? verifyFirebaseIdToken;
      try {
        await verifyFn(token, { env: env as ServerEnvironmentMap });
        authenticationState = {
          requestAuthenticated: true,
          status: 'verified_firebase_bearer',
          safeErrorCode: null,
        };
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
            ? err.code
            : 'FIREBASE_TOKEN_UNVERIFIED';
        authenticationState = {
          requestAuthenticated: false,
          status: 'invalid_or_unverified_bearer',
          safeErrorCode: code,
        };
      }
    }
  }

  // 2. Optional bounded read-only Supabase DB & Storage reachability probes
  if (!options.probeLive || !base.supabaseDatabase.configured) {
    return {
      ...base,
      authenticationState,
    };
  }

  const supabaseBaseUrl = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const probedAt = new Date().toISOString();

  const [dbProbe, storageProbe] = await Promise.all([
    probeSupabaseEndpoint({
      url: `${supabaseBaseUrl}/rest/v1/tenants?select=id&limit=1`,
      serviceRoleKey,
      method: 'HEAD',
      fetchImpl,
      timeoutMs,
    }),
    probeSupabaseEndpoint({
      url: `${supabaseBaseUrl}/storage/v1/bucket/knowledge-documents`,
      serviceRoleKey,
      method: 'GET',
      fetchImpl,
      timeoutMs,
    }),
  ]);

  return {
    ...base,
    authenticationState,
    supabaseDatabase: {
      ...base.supabaseDatabase,
      operationalMode: dbProbe.ok ? 'live_verified' : 'configured_unverified',
      verificationStatus: dbProbe.ok ? 'LIVE_VERIFIED' : 'BLOCKED',
      safeErrorCode: dbProbe.ok ? null : dbProbe.safeErrorCode,
    },
    databaseHealth: {
      status: dbProbe.ok ? 'healthy' : 'unreachable',
      verificationStatus: dbProbe.ok ? 'LIVE_VERIFIED' : 'BLOCKED',
      httpStatus: dbProbe.httpStatus,
      safeErrorCode: dbProbe.safeErrorCode,
      probedAt,
    },
    storageAvailability: {
      status: storageProbe.ok ? 'healthy' : 'unreachable',
      // Bucket metadata reachability alone does not prove end-to-end private upload/download
      verificationStatus: storageProbe.ok ? 'PARTIAL' : 'BLOCKED',
      uploadWorkflowStatus: 'NOT_TESTED',
      bucketName: 'knowledge-documents',
      httpStatus: storageProbe.httpStatus,
      safeErrorCode: storageProbe.safeErrorCode,
    },
  };
}
