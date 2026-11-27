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

 // Google's current Ephemeral Tokens documentation specifies v1beta for token creation
 // and Live API WebSocket connections. Keep both protocol versions aligned.
 export const GEMINI_LIVE_EPHEMERAL_TOKEN_CREATE_URL =
   'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
 export const GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL =
   'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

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

export const GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL = {
  functionDeclarations: [
    {
      name: 'search_tenant_knowledge',
      description:
        'Search only the authenticated tenant\'s approved, published static knowledge documents for product specifications, service descriptions, warranty text, company policies and procedures. This tool does NOT query live prices, inventory, orders, payment status, current campaign validity or delivery status. For those requests, do not infer from documents; explain that a human must verify the operational system.',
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
    .replace(/\\s+/g, ' ')
    .replace(/\\bAIza[0-9A-Za-z_-]{20,}\\b/g, '[REDACTED_API_KEY]')
    .replace(/\\bAQ\\.[A-Za-z0-9_-]{20,}\\b/g, '[REDACTED_API_KEY]')
    .replace(/\\bauth_tokens\\/[A-Za-z0-9_-]+\\b/g, '[REDACTED_EPHEMERAL_TOKEN]')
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
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);

  try {
    const response = await fetchImpl(GEMINI_LIVE_EPHEMERAL_TOKEN_CREATE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        uses: 1,
        expireTime: expiresAt,
        newSessionExpireTime: newSessionExpiresAt,
        liveConnectConstraints: {
          model: `models/${model}`,
          config: {
            responseModalities: ['AUDIO'],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            sessionResumption: {},
            contextWindowCompression: { slidingWindow: {} },
            tools: [GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL],
            toolConfig: {
              functionCallingConfig: {
                mode: 'AUTO',
                allowedFunctionNames: ['search_tenant_knowledge'],
              },
            },
            speechConfig: {
              languageCode: 'fa-IR',
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Aoede' },
              },
            },
            systemInstruction: {
              parts: [{ text: systemInstruction }],
            },
          },
        },
        lockAdditionalFields: [
          'systemInstruction',
          'tools',
          'toolConfig',
          'contextWindowCompression',
        ],
      }),
    });

    if (!response.ok) {
      // Read only Google's structured error fields for server-side diagnostics.
      // Never expose provider bodies, API keys or ephemeral tokens to API callers.
      const providerError = await readSafeProviderError(response);
      throw new GeminiLiveProvisioningError(
        'GEMINI_TOKEN_PROVISION_FAILED',
        response.status === 401 || response.status === 403
          ? 'کلید Gemini نامعتبر است یا دسترسی Live API برای آن فعال نیست.'
          : response.status === 429
            ? 'سهمیه یا نرخ درخواست Gemini Live موقتاً در دسترس نیست.'
            : 'صدور توکن امن Gemini Live ناموفق بود.',
        response.status === 429 ? 429 : 503,
        response.status,
        providerError.code,
        providerError.message,
      );
    }

    const payload = (await response.json()) as GeminiAuthTokenResponse;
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
      );
    }
    throw new GeminiLiveProvisioningError(
      'GEMINI_TOKEN_PROVISION_FAILED',
      'ارتباط با سرویس صدور توکن Gemini Live برقرار نشد.',
    );
  } finally {
    clearTimeout(timeout);
  }
}
