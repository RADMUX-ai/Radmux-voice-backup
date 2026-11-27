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

 // Google documents ephemeral auth tokens as supported by the constrained Live API
 // on v1alpha only. Keep the create-token and WebSocket protocol versions aligned.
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
  ) {
    super(message);
    this.name = 'GeminiLiveProvisioningError';
  }
}

export async function createGeminiLiveEphemeralToken(
  options: CreateGeminiLiveEphemeralTokenOptions,
): Promise<GeminiLiveEphemeralToken> {
  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.startsWith('YOUR_')) {
    throw new GeminiLiveProvisioningError(
      'GEMINI_API_KEY_MISSING',
      'کلید سروری Gemini تنظیم نشده است. متغیر GEMINI_API_KEY باید در محیط سرور ثبت شود.',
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
      // Do not expose provider response bodies or key material to API callers.
      throw new GeminiLiveProvisioningError(
        'GEMINI_TOKEN_PROVISION_FAILED',
        response.status === 401 || response.status === 403
          ? 'کلید Gemini نامعتبر است یا دسترسی Live API برای آن فعال نیست.'
          : response.status === 429
            ? 'سهمیه یا نرخ درخواست Gemini Live موقتاً در دسترس نیست.'
            : 'صدور توکن امن Gemini Live ناموفق بود.',
        response.status === 429 ? 429 : 503,
        response.status,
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
