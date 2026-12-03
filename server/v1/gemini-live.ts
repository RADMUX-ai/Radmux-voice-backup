import { GoogleGenAI, Modality } from '@google/genai';
import type { CreateAuthTokenConfig } from '@google/genai';

/**
 * Server-only Gemini Live API ephemeral token provisioning.
 *
 * The permanent GEMINI_API_KEY never leaves this module. The browser receives
 * a single-use, short-lived token constrained to the selected Live model and
 * the server-owned system instruction.
 */

// 3.8 Live is GA, but its Developer API realtimeInput audio path has had a
// recent upstream regression report. Use 3.1 Live for realtime microphone
// streaming by default until the 3.8 realtime-input path is verified stable.
// Deployments can explicitly opt into 3.8 with GEMINI_LIVE_MODEL.
export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.1-flash-live-preview';

// The pinned @google/genai 2.32.0 SDK supports authTokens.create and
// Gemini Live ephemeral-token WebSocket connections on v1alpha only.
export const GEMINI_LIVE_EPHEMERAL_TOKEN_CREATE_URL =
  'https://generativelanguage.googleapis.com/v1alpha/auth_tokens';
export const GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';

export const SUPPORTED_GEMINI_LIVE_MODELS = [
  'gemini-3.8-live',
  'gemini-3.1-flash-live-preview',
] as const;

export function resolveGeminiLiveModel(configuredModel?: string): string {
  const model = configuredModel?.trim() || DEFAULT_GEMINI_LIVE_MODEL;
  if (!(SUPPORTED_GEMINI_LIVE_MODELS as readonly string[]).includes(model)) {
    throw new GeminiLiveProvisioningError(
      'GEMINI_LIVE_MODEL_INVALID',
      'مدل انتخاب‌شده Gemini Live در فهرست مدل‌های پشتیبانی‌شده RADMUX نیست.',
      500,
    );
  }
  return model;
}

/**
 * Persian is explicitly listed as "fa" for Gemini 3.8 Live. Keep the legacy
 * regional hint for 3.1 rather than silently changing its existing setup.
 */
export function resolveGeminiLiveSpeechLanguageCode(model: string): 'fa' | 'fa-IR' {
  return model.trim() === 'gemini-3.8-live' ? 'fa' : 'fa-IR';
}

export const GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL = {
  functionDeclarations: [
    {
      name: 'search_tenant_knowledge',
      description:
        'Call this tool before answering any tenant-specific business question about products, brands, models, specifications, services, warranty, policies, prices recorded in source documents or procedures. Search only the authenticated tenant\'s approved, published static knowledge documents. Each result may include sourceProvenance (sourceCapturedAt, sourceKind, sourceVersion, repositoryLatestVersion, sourceFreshnessPolicy, sourceFactValidation, publicationScope, reingestionRequired); cite its source title/code in spoken answers, and cite the source date only when sourceCapturedAt or the source text itself records it. A null sourceCapturedAt means the source date is not recorded; never substitute ingestion time. A true reingestionRequired means the indexed source is older than the repository version. Use returned evidence only. This tool does NOT query live prices, inventory, orders, payment status, current campaign validity or delivery status; never present a dated snapshot as current or infer live status. Do not call it for ordinary greetings or unrelated small talk.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: {
            type: 'STRING',
            description: 'A concise search query in the customer\'s language.',
          },
        },
        required: ['query'],
      },
    },
  ],
} as const;

export interface GeminiLiveEphemeralToken {
  readonly name: string;
  readonly model: string;
  readonly expiresAt: string;
  readonly newSessionExpiresAt: string;
}

export interface CreateGeminiLiveEphemeralTokenOptions {
  readonly apiKey?: string;
  readonly model?: string;
  readonly systemInstruction: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

interface GeminiAuthTokenResponse {
  readonly name?: unknown;
  readonly expireTime?: unknown;
  readonly newSessionExpireTime?: unknown;
}

export class GeminiLiveProvisioningError extends Error {
  constructor(
    readonly code:
      | 'GEMINI_API_KEY_MISSING'
      | 'GEMINI_LIVE_MODEL_INVALID'
      | 'GEMINI_TOKEN_PROVISION_FAILED'
      | 'GEMINI_TOKEN_RESPONSE_INVALID',
    message: string,
    readonly statusCode = 503,
    readonly providerHttpStatus: number | null = null,
    readonly providerErrorCode: string | null = null,
    readonly providerErrorMessage: string | null = null,
  ) {
    super(message);
    this.name = 'GeminiLiveProvisioningError';
  }
}

function sanitizeProviderDiagnostic(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const safe = value
    .replace(/\s+/g, ' ')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bAQ\.[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bauth_tokens\/[A-Za-z0-9_-]+\b/g, '[REDACTED_EPHEMERAL_TOKEN]')
    .trim();
  return safe ? safe.slice(0, 360) : null;
}

async function readSafeProviderError(response: Response): Promise<{
  readonly code: string | null;
  readonly message: string | null;
}> {
  try {
    const raw = await response.text();
    if (!raw || raw.length > 16_384) return { code: null, message: null };
    const parsed = JSON.parse(raw) as { error?: { status?: unknown; message?: unknown; code?: unknown } };
    const providerError = parsed && typeof parsed === 'object' ? parsed.error : undefined;
    if (!providerError || typeof providerError !== 'object') return { code: null, message: null };
    const rawCode = typeof providerError.status === 'string'
      ? providerError.status
      : typeof providerError.code === 'string'
        ? providerError.code
        : null;
    return {
      code: rawCode ? rawCode.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) || null : null,
      message: sanitizeProviderDiagnostic(providerError.message),
    };
  } catch {
    return { code: null, message: null };
  }
}

export async function createGeminiLiveEphemeralToken(
  options: CreateGeminiLiveEphemeralTokenOptions,
): Promise<GeminiLiveEphemeralToken> {
  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.startsWith('YOUR_')) {
    throw new GeminiLiveProvisioningError(
      'GEMINI_API_KEY_MISSING',
      'کلید دسترسی سرویس هوش مصنوعی تنظیم نشده است؛ پشتیبانی صوتی در حال حاضر فعال نیست.',
    );
  }

  const model = resolveGeminiLiveModel(options.model ?? process.env.GEMINI_LIVE_MODEL);

  const systemInstruction = options.systemInstruction.trim();
  if (!systemInstruction || systemInstruction.length > 16_000) {
    throw new GeminiLiveProvisioningError(
      'GEMINI_TOKEN_PROVISION_FAILED',
      'دستور سیستمی مکالمه صوتی خالی یا بیش از حد مجاز است.',
      500,
    );
  }

  const now = (options.now ?? Date.now)();
  const expiresAt = new Date(now + 30 * 60_000).toISOString();
  const newSessionExpiresAt = new Date(now + 60_000).toISOString();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const controller = new AbortController();

  // Capture Google's structured diagnostics without consuming or exposing the
  // response body to callers. The original response is still passed to the SDK.
  let providerHttpStatus: number | null = null;
  let providerErrorCode: string | null = null;
  let providerErrorMessage: string | null = null;
  const diagnosticFetch: typeof fetch = async (input, init) => {
    let forwardedInit = init;
    if (typeof init?.body === 'string') {
      try {
        const requestBody = JSON.parse(init.body) as Record<string, unknown>;
        if (typeof requestBody.fieldMask === 'string') {
          // @google/genai 2.32.0 emits "tools.0" for a repeated tools field.
          // A protobuf FieldMask cannot index repeated fields; its canonical
          // path is "tools". Normalize only this known SDK serialization issue.
          const normalizedFields = requestBody.fieldMask
            .split(',')
            .map((field) => {
              if (!field.startsWith('tools.')) return field;
              const index = field.slice('tools.'.length);
              return index.length > 0 && [...index].every((digit) => digit >= '0' && digit <= '9')
                ? 'tools'
                : field;
            });
          requestBody.fieldMask = [...new Set(normalizedFields)].join(',');
          forwardedInit = { ...init, body: JSON.stringify(requestBody) };
        }
      } catch {
        // Leave the SDK request untouched if a future version changes its format.
      }
    }
    const response = await fetchImpl(input, forwardedInit);
    if (!response.ok) {
      providerHttpStatus = response.status;
      const diagnostic = await readSafeProviderError(response.clone());
      providerErrorCode = diagnostic.code;
      providerErrorMessage = diagnostic.message;
    }
    return response;
  };

  const client = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1alpha',
    httpOptions: {
      apiVersion: 'v1alpha',
      fetch: diagnosticFetch,
      retryOptions: { attempts: 1 },
      timeout: timeoutMs,
    },
  });

  try {
    // Do not serialize the auth_tokens REST payload ourselves. In @google/genai
    // 2.32.0 this input is translated to bidiGenerateContentSetup + fieldMask,
    // the wire contract expected by Google's v1alpha authTokens.create API.
    const tokenConfig = {
      uses: 1,
      expireTime: expiresAt,
      newSessionExpireTime: newSessionExpiresAt,
      liveConnectConstraints: {
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} },
          tools: [GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL],
          speechConfig: {
            languageCode: resolveGeminiLiveSpeechLanguageCode(model),
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Gacrux' },
            },
          },
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
        },
      },
      // Lock the server-owned setup fields. sessionResumption is deliberately
      // omitted so the browser can provide a fresh handle after reconnecting.
      lockAdditionalFields: [],
      abortSignal: controller.signal,
    } as unknown as CreateAuthTokenConfig;

    const payload = await client.authTokens.create({ config: tokenConfig });
    if (typeof payload.name !== 'string' || !payload.name.startsWith('auth_tokens/')) {
      throw new GeminiLiveProvisioningError(
        'GEMINI_TOKEN_RESPONSE_INVALID',
        'پاسخ سرویس Gemini شامل توکن موقت معتبر نیست.',
      );
    }

    return {
      name: payload.name,
      model,
      expiresAt:
        typeof payload.expireTime === 'string' ? payload.expireTime : expiresAt,
      newSessionExpiresAt:
        typeof payload.newSessionExpireTime === 'string'
          ? payload.newSessionExpireTime
          : newSessionExpiresAt,
    };
  } catch (error) {
    if (error instanceof GeminiLiveProvisioningError) throw error;
    if (controller.signal.aborted) {
      throw new GeminiLiveProvisioningError(
        'GEMINI_TOKEN_PROVISION_FAILED',
        'مهلت اتصال به سرویس صدور توکن Gemini Live تمام شد.',
        504,
        providerHttpStatus,
        providerErrorCode,
        providerErrorMessage,
      );
    }
    if (providerHttpStatus !== null) {
      throw new GeminiLiveProvisioningError(
        'GEMINI_TOKEN_PROVISION_FAILED',
        providerHttpStatus === 401 || providerHttpStatus === 403
          ? 'کلید Gemini نامعتبر است یا دسترسی Live API برای آن فعال نیست.'
          : providerHttpStatus === 429
            ? 'سهمیه یا نرخ درخواست Gemini Live موقتاً در دسترس نیست.'
            : 'صدور توکن امن Gemini Live ناموفق بود.',
        providerHttpStatus === 429 ? 429 : 503,
        providerHttpStatus,
        providerErrorCode,
        providerErrorMessage,
      );
    }
    throw new GeminiLiveProvisioningError(
      'GEMINI_TOKEN_PROVISION_FAILED',
      'ارتباط با سرویس صدور توکن Gemini Live برقرار نشد.',
    );
  }
}
