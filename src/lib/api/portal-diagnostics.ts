/**
 * Safe, PII-free Customer Portal & Public Gateway HTTP response reader,
 * WebKit/Safari header sanitizer, stage-by-stage diagnostic tracker, and typed
 * error classification engine.
 *
 * Security & privacy invariants:
 * - Never stores emails, passwords, Firebase UIDs, ID tokens, Authorization
 *   headers, API keys, private URLs, or request bodies containing personal data.
 * - Never exposes raw browser exception text (such as WebKit's
 *   `SyntaxError: The string did not match the expected pattern.`), raw HTML
 *   proxy pages, stack traces, or server env variable names to customer UI.
 */

export type CustomerRegistrationStage =
  | 'CUSTOMER_AUTH_INITIALIZATION'
  | 'FIREBASE_CREATE_ACCOUNT'
  | 'FIREBASE_SIGN_IN'
  | 'FIREBASE_GOOGLE_AUTH'
  | 'FIREBASE_REDIRECT_RECOVERY'
  | 'FIREBASE_ID_TOKEN_REFRESH'
  | 'CUSTOMER_PORTAL_ASSOCIATE'
  | 'CUSTOMER_PROFILE_UPDATE'
  | 'CUSTOMER_SESSION_ESTABLISH';

export type CustomerStageStatus = 'attempted' | 'skipped' | 'succeeded' | 'failed';

export type ResponseBodyClassification =
  | 'valid_json'
  | 'html_document'
  | 'empty_body'
  | 'malformed_json'
  | 'non_json_text'
  | 'unknown';

export type ApiResponseOrigin =
  | 'radmux-v1-router'
  | 'radmux-vite-middleware'
  | 'upstream_proxy_or_unknown';

export type CustomerAuthErrorCategory =
  | 'firebase_auth_rejection'
  | 'firebase_unauthorized_domain'
  | 'firebase_popup_or_redirect_failure'
  | 'firebase_initialization_failure'
  | 'webkit_dom_syntax_error'
  | 'fetch_network_failure'
  | 'invalid_json_response'
  | 'html_proxy_response'
  | 'backend_unconfigured_503'
  | 'provider_unavailable_503'
  | 'endpoint_not_found_404'
  | 'token_refresh_failure'
  | 'portal_association_failure'
  | 'profile_update_failure'
  | 'unknown_internal_failure';

export interface CustomerAuthStageRecord {
  readonly stage: CustomerRegistrationStage;
  readonly operation: string;
  readonly status: CustomerStageStatus;
  readonly errorClass: string | null;
  readonly errorName: string | null;
  readonly safeErrorCode: string | null;
  readonly httpStatus: number | null;
  readonly contentType: string | null;
  readonly bodyClassification: ResponseBodyClassification | null;
  readonly apiOrigin: ApiResponseOrigin | null;
  readonly correlationId: string;
  readonly recordedAtIso: string;
}

export interface CustomerAuthDiagnosticTrace {
  readonly correlationId: string;
  readonly flow: 'register' | 'login' | 'google' | 'redirect_recovery' | 'reset';
  readonly stages: readonly CustomerAuthStageRecord[];
  readonly failingStage: CustomerRegistrationStage | null;
}

export function createSafeCorrelationId(prefix = 'rmx'): string {
  try {
    const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
      const compact = cryptoApi.randomUUID().replace(/-/g, '').slice(0, 12);
      return `${prefix}-${compact}`;
    }
  } catch {
    // Fallback below
  }
  const timePart = Date.now().toString(36).slice(-6);
  const randPart = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${timePart}${randPart}`;
}

/**
 * Ensures any HTTP header value is strictly ISO-8859-1 safe and free of CR/LF
 * control characters so WebKit/Safari `fetch()` / `new Headers()` never throws
 * `DOMException` / `SyntaxError: The string did not match the expected pattern.`
 */
export function sanitizeAsciiHeaderValue(
  rawValue: string | null | undefined,
  options?: { readonly encodeNonAscii?: boolean },
): string | null {
  if (typeof rawValue !== 'string') return null;
  const cleaned = rawValue.replace(/[\r\n\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned) return null;

  let hasNonAscii = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned.charCodeAt(i) > 0x7e) {
      hasNonAscii = true;
      break;
    }
  }

  if (!hasNonAscii) {
    return cleaned;
  }

  if (options?.encodeNonAscii !== false) {
    return encodeURIComponent(cleaned);
  }

  // Strip non-ASCII bytes when caller explicitly requests ASCII-only token/ID values
  const asciiOnly = cleaned.replace(/[^\x20-\x7e]/g, '').trim();
  return asciiOnly || null;
}

export function isWebKitDomSyntaxError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    if (typeof error === 'string') {
      return /did not match the expected pattern/i.test(error);
    }
    return false;
  }

  const errObj = error as { name?: unknown; message?: unknown; code?: unknown };
  const name = typeof errObj.name === 'string' ? errObj.name : '';
  const message = typeof errObj.message === 'string' ? errObj.message : '';
  const domCode = typeof errObj.code === 'number' ? errObj.code : null;

  if (/did not match the expected pattern/i.test(message)) {
    return true;
  }

  // DOMException.SYNTAX_ERR === 12 in WebKit/Safari
  if (name === 'SyntaxError' && domCode === 12) {
    return true;
  }

  if (
    typeof DOMException !== 'undefined' &&
    error instanceof DOMException &&
    error.name === 'SyntaxError'
  ) {
    return true;
  }

  return false;
}

export function isNetworkFetchError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { name?: unknown; message?: unknown };
  const name = typeof errObj.name === 'string' ? errObj.name : '';
  const message = typeof errObj.message === 'string' ? errObj.message : '';

  if (name === 'AbortError') return true;
  if (
    name === 'TypeError' &&
    /load failed|failed to fetch|networkerror|network request failed|cancelled|fetch failed/i.test(
      message,
    )
  ) {
    return true;
  }
  return false;
}

export function classifyApiOriginHeader(
  headerValue: string | null | undefined,
): ApiResponseOrigin {
  const normalized = (headerValue ?? '').trim().toLowerCase();
  if (normalized === 'radmux-v1-router') return 'radmux-v1-router';
  if (normalized === 'radmux-vite-middleware') return 'radmux-vite-middleware';
  return 'upstream_proxy_or_unknown';
}

export function classifyRawResponseBody(
  rawText: string,
  contentType: string | null | undefined,
): {
  readonly classification: ResponseBodyClassification;
  readonly parsedJson: Record<string, unknown> | null;
  readonly parseError: unknown | null;
} {
  const normalizedCt = (contentType ?? '').trim().toLowerCase();
  const trimmed = rawText.trim();

  if (!trimmed) {
    return {
      classification: 'empty_body',
      parsedJson: null,
      parseError: null,
    };
  }

  const looksLikeHtml =
    normalizedCt.includes('text/html') ||
    normalizedCt.includes('application/xhtml+xml') ||
    /^<!doctype\s+html\b/i.test(trimmed) ||
    /^<html[\s>]/i.test(trimmed) ||
    /^<(?:head|body|title|meta|script|div)\b/i.test(trimmed);

  if (looksLikeHtml) {
    return {
      classification: 'html_document',
      parsedJson: null,
      parseError: null,
    };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        classification: 'valid_json',
        parsedJson: parsed as Record<string, unknown>,
        parseError: null,
      };
    }
    return {
      classification: 'malformed_json',
      parsedJson: null,
      parseError: new SyntaxError('JSON payload was not an object'),
    };
  } catch (err) {
    return {
      classification: normalizedCt.includes('application/json')
        ? 'malformed_json'
        : 'non_json_text',
      parsedJson: null,
      parseError: err,
    };
  }
}

export class CustomerPortalApiError extends Error {
  public readonly category: CustomerAuthErrorCategory;
  public readonly stage: CustomerRegistrationStage;
  public readonly operation: string;
  public readonly errorClass: string;
  public readonly safeErrorCode: string;
  public readonly httpStatus: number | null;
  public readonly contentType: string | null;
  public readonly bodyClassification: ResponseBodyClassification;
  public readonly apiOrigin: ApiResponseOrigin;
  public readonly correlationId: string;
  public readonly userMessageFa: string;

  constructor(params: {
    readonly category: CustomerAuthErrorCategory;
    readonly stage: CustomerRegistrationStage;
    readonly operation: string;
    readonly errorClass?: string;
    readonly safeErrorCode: string;
    readonly httpStatus?: number | null;
    readonly contentType?: string | null;
    readonly bodyClassification?: ResponseBodyClassification;
    readonly apiOrigin?: ApiResponseOrigin;
    readonly correlationId: string;
    readonly userMessageFa: string;
  }) {
    super(params.userMessageFa);
    this.name = 'CustomerPortalApiError';
    this.category = params.category;
    this.stage = params.stage;
    this.operation = params.operation;
    this.errorClass = params.errorClass ?? 'CustomerPortalApiError';
    this.safeErrorCode = params.safeErrorCode;
    this.httpStatus = params.httpStatus ?? null;
    this.contentType = params.contentType ?? null;
    this.bodyClassification = params.bodyClassification ?? 'unknown';
    this.apiOrigin = params.apiOrigin ?? 'upstream_proxy_or_unknown';
    this.correlationId = params.correlationId;
    this.userMessageFa = params.userMessageFa;
  }
}

export interface SafeJsonApiResponse<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly contentType: string | null;
  readonly bodyClassification: ResponseBodyClassification;
  readonly apiOrigin: ApiResponseOrigin;
  readonly correlationId: string;
  readonly data: T | null;
  readonly safeErrorCode: string | null;
  readonly serverSafeMessageFa: string | null;
}

const RAW_INTERNAL_LEAK_PATTERN =
  /SUPABASE_SERVICE_ROLE_KEY|FIREBASE_PRIVATE_KEY|GEMINI_API_KEY|RADMUX_WORKER_SECRET|BEGIN PRIVATE KEY|The string did not match the expected pattern|Unexpected token|JSON\.parse|<!doctype|<html/i;

function pickSafeServerMessageFa(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const errObj =
    payload.error && typeof payload.error === 'object' && !Array.isArray(payload.error)
      ? (payload.error as Record<string, unknown>)
      : null;
  const candidate =
    typeof errObj?.message === 'string'
      ? errObj.message.trim()
      : typeof payload.message === 'string'
        ? payload.message.trim()
        : '';
  if (!candidate) return null;
  if (RAW_INTERNAL_LEAK_PATTERN.test(candidate)) return null;
  // Only trust messages that contain Persian characters or known safe concise copy
  if (!/[\u0600-\u06FF]/.test(candidate)) return null;
  return candidate.slice(0, 260);
}

function pickSafeServerErrorCode(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const errObj =
    payload.error && typeof payload.error === 'object' && !Array.isArray(payload.error)
      ? (payload.error as Record<string, unknown>)
      : null;
  const raw =
    typeof errObj?.code === 'string'
      ? errObj.code.trim()
      : typeof payload.code === 'string'
        ? payload.code.trim()
        : '';
  if (!raw) return null;
  return /^[A-Za-z0-9_./:-]{2,64}$/.test(raw) ? raw : null;
}

/**
 * Shared safe response reader:
 * 1. Reads HTTP status, Content-Type, origin, and request correlation ID.
 * 2. Reads response body text exactly once.
 * 3. Parses JSON safely and distinguishes valid JSON errors (including 503/404)
 *    from HTML proxy responses, empty bodies, and malformed JSON.
 * 4. Never leaks raw HTML, stack traces, or raw browser exceptions.
 */
export async function readSafeJsonApiResponse<
  T extends Record<string, unknown> = Record<string, unknown>,
>(
  response: Response,
  options: {
    readonly correlationId: string;
    readonly stage: CustomerRegistrationStage;
    readonly operation: string;
  },
): Promise<SafeJsonApiResponse<T>> {
  const httpStatus = response.status;
  const contentType = response.headers.get('content-type');
  const apiOrigin = classifyApiOriginHeader(response.headers.get('x-radmux-api-origin'));
  const serverRequestId = sanitizeAsciiHeaderValue(response.headers.get('x-radmux-request-id'), {
    encodeNonAscii: false,
  });
  const correlationId = serverRequestId || options.correlationId;

  let rawText = '';
  try {
    rawText = await response.text();
  } catch (readErr) {
    if (isWebKitDomSyntaxError(readErr)) {
      throw new CustomerPortalApiError({
        category: 'webkit_dom_syntax_error',
        stage: options.stage,
        operation: options.operation,
        errorClass: readErr instanceof Error ? readErr.constructor.name : 'DOMException',
        safeErrorCode: 'WEBKIT_RESPONSE_READ_SYNTAX_ERROR',
        httpStatus,
        contentType,
        bodyClassification: 'unknown',
        apiOrigin,
        correlationId,
        userMessageFa:
          'پاسخ دریافتی از سرور در مرورگر قابل خواندن نبود. لطفاً صفحه را تازه‌سازی کنید یا دوباره تلاش نمایید.',
      });
    }
    throw new CustomerPortalApiError({
      category: 'fetch_network_failure',
      stage: options.stage,
      operation: options.operation,
      errorClass: readErr instanceof Error ? readErr.constructor.name : 'NetworkError',
      safeErrorCode: 'API_RESPONSE_READ_FAILED',
      httpStatus,
      contentType,
      bodyClassification: 'unknown',
      apiOrigin,
      correlationId,
      userMessageFa:
        'خواندن پاسخ از سرویس API کامل نشد. اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید.',
    });
  }

  const classified = classifyRawResponseBody(rawText, contentType);
  const safeErrorCode = pickSafeServerErrorCode(classified.parsedJson);
  const serverSafeMessageFa = pickSafeServerMessageFa(classified.parsedJson);

  return {
    ok: response.ok && classified.classification === 'valid_json',
    httpStatus,
    contentType,
    bodyClassification: classified.classification,
    apiOrigin,
    correlationId,
    data: classified.parsedJson as T | null,
    safeErrorCode,
    serverSafeMessageFa,
  };
}

export function buildTypedPortalApiFailure(params: {
  readonly parsed: SafeJsonApiResponse;
  readonly stage: CustomerRegistrationStage;
  readonly operation: string;
  readonly defaultFailureCategory:
    | 'portal_association_failure'
    | 'profile_update_failure'
    | 'unknown_internal_failure';
  readonly defaultFailureMessageFa: string;
}): CustomerPortalApiError {
  const { parsed, stage, operation } = params;

  // 1. HTML / upstream proxy response MUST be distinguished before generic JSON error
  if (parsed.bodyClassification === 'html_document') {
    return new CustomerPortalApiError({
      category: 'html_proxy_response',
      stage,
      operation,
      errorClass: 'UpstreamProxyHtmlError',
      safeErrorCode: parsed.safeErrorCode ?? 'UPSTREAM_HTML_PROXY_RESPONSE',
      httpStatus: parsed.httpStatus,
      contentType: parsed.contentType,
      bodyClassification: 'html_document',
      apiOrigin: parsed.apiOrigin,
      correlationId: parsed.correlationId,
      userMessageFa: `پاسخ غیرمعتبر (HTML/Proxy) از درگاه میانی دریافت شد و درخواست به سرویس API نرسید. لطفاً دوباره تلاش کنید (کد پیگیری: ${parsed.correlationId}).`,
    });
  }

  // 2. Supabase configuration failures only. A generic HTTP 503 can also
  // originate from Gemini Live or another upstream provider and must NEVER
  // be described to the customer as a database outage.
  if (
    parsed.bodyClassification === 'valid_json' &&
    (parsed.safeErrorCode === 'V1_STORAGE_UNAVAILABLE' ||
      parsed.safeErrorCode === 'SUPABASE_CONFIG_MISSING')
  ) {
    return new CustomerPortalApiError({
      category: 'backend_unconfigured_503',
      stage,
      operation,
      errorClass: 'BackendUnconfiguredError',
      safeErrorCode: parsed.safeErrorCode ?? 'V1_STORAGE_UNAVAILABLE',
      httpStatus: parsed.httpStatus,
      contentType: parsed.contentType,
      bodyClassification: 'valid_json',
      apiOrigin: parsed.apiOrigin,
      correlationId: parsed.correlationId,
      userMessageFa:
        'پایگاه داده عملیاتی در این محیط متصل نیست؛ بنابراین تکمیل ثبت‌نام و ذخیره حساب مشتری در سرور هم‌اکنون امکان‌پذیر نیست.',
    });
  }

  // 3. Other valid JSON 503 responses are upstream/service failures (e.g. Gemini).
  if (
    parsed.bodyClassification === 'valid_json' &&
    parsed.httpStatus === 503
  ) {
    return new CustomerPortalApiError({
      category: 'provider_unavailable_503',
      stage,
      operation,
      errorClass: 'UpstreamServiceUnavailableError',
      safeErrorCode: parsed.safeErrorCode ?? 'UPSTREAM_SERVICE_UNAVAILABLE',
      httpStatus: 503,
      contentType: parsed.contentType,
      bodyClassification: 'valid_json',
      apiOrigin: parsed.apiOrigin,
      correlationId: parsed.correlationId,
      userMessageFa:
        parsed.serverSafeMessageFa ||
        'سرویس موردنیاز برای برقراری تماس یا پردازش درخواست در حال حاضر پاسخگو نیست. لطفاً کمی بعد دوباره تلاش کنید.',
    });
  }

  // 4. Valid JSON HTTP 404 / endpoint or tenant not found
  if (
    parsed.bodyClassification === 'valid_json' &&
    (parsed.httpStatus === 404 ||
      parsed.safeErrorCode === 'ENDPOINT_NOT_FOUND' ||
      parsed.safeErrorCode === 'PORTAL_ENDPOINT_NOT_FOUND' ||
      parsed.safeErrorCode === 'TENANT_NOT_FOUND')
  ) {
    return new CustomerPortalApiError({
      category: 'endpoint_not_found_404',
      stage,
      operation,
      errorClass: 'EndpointNotFoundError',
      safeErrorCode: parsed.safeErrorCode ?? 'PORTAL_ENDPOINT_NOT_FOUND',
      httpStatus: parsed.httpStatus,
      contentType: parsed.contentType,
      bodyClassification: 'valid_json',
      apiOrigin: parsed.apiOrigin,
      correlationId: parsed.correlationId,
      userMessageFa:
        parsed.serverSafeMessageFa ||
        'مسیر یا سازمان درخواستی در سرویس درگاه مشتریان یافت نشد.',
    });
  }

  // 5. Empty body, malformed JSON, or unexpected non-JSON text
  if (parsed.bodyClassification !== 'valid_json') {
    return new CustomerPortalApiError({
      category: 'invalid_json_response',
      stage,
      operation,
      errorClass: 'InvalidJsonResponseError',
      safeErrorCode:
        parsed.bodyClassification === 'empty_body'
          ? 'EMPTY_API_RESPONSE'
          : 'INVALID_JSON_API_RESPONSE',
      httpStatus: parsed.httpStatus,
      contentType: parsed.contentType,
      bodyClassification: parsed.bodyClassification,
      apiOrigin: parsed.apiOrigin,
      correlationId: parsed.correlationId,
      userMessageFa: `پاسخ ساختاریافته معتبری از سرویس API دریافت نشد (کد پیگیری: ${parsed.correlationId}). لطفاً دقایقی دیگر دوباره تلاش کنید.`,
    });
  }

  // 6. Valid JSON domain/auth rejection from server (400/401/403/409/429/500)
  return new CustomerPortalApiError({
    category: params.defaultFailureCategory,
    stage,
    operation,
    errorClass: 'CustomerPortalDomainError',
    safeErrorCode: parsed.safeErrorCode ?? `HTTP_${parsed.httpStatus}`,
    httpStatus: parsed.httpStatus,
    contentType: parsed.contentType,
    bodyClassification: 'valid_json',
    apiOrigin: parsed.apiOrigin,
    correlationId: parsed.correlationId,
    userMessageFa: parsed.serverSafeMessageFa || params.defaultFailureMessageFa,
  });
}

export interface ClassifiedCustomerAuthError {
  readonly category: CustomerAuthErrorCategory;
  readonly stage: CustomerRegistrationStage;
  readonly operation: string;
  readonly errorClass: string;
  readonly errorName: string;
  readonly safeErrorCode: string;
  readonly httpStatus: number | null;
  readonly contentType: string | null;
  readonly bodyClassification: ResponseBodyClassification | null;
  readonly apiOrigin: ApiResponseOrigin | null;
  readonly correlationId: string;
  readonly userMessageFa: string;
}

/**
 * Classifies ANY failure across the customer registration/login pipeline into a
 * safe, typed Persian error without EVER propagating raw `err.message`.
 */
export function classifyCustomerAuthFailure(params: {
  readonly error: unknown;
  readonly stage: CustomerRegistrationStage;
  readonly operation: string;
  readonly correlationId: string;
  readonly firebaseCode?: string | null;
  readonly firebaseMessageFa?: string | null;
}): ClassifiedCustomerAuthError {
  const { error, stage, operation, correlationId } = params;

  if (error instanceof CustomerPortalApiError) {
    return {
      category: error.category,
      stage: error.stage,
      operation: error.operation,
      errorClass: error.errorClass,
      errorName: error.name,
      safeErrorCode: error.safeErrorCode,
      httpStatus: error.httpStatus,
      contentType: error.contentType,
      bodyClassification: error.bodyClassification,
      apiOrigin: error.apiOrigin,
      correlationId: error.correlationId,
      userMessageFa: error.userMessageFa,
    };
  }

  const errorName =
    error instanceof Error
      ? error.name || 'Error'
      : typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string'
        ? String((error as { name: string }).name)
        : 'UnknownError';
  const errorClass =
    error && typeof error === 'object' && error.constructor?.name
      ? error.constructor.name
      : typeof error;

  // Check exact WebKit/Safari DOMException SyntaxError FIRST before generic fallback
  if (isWebKitDomSyntaxError(error)) {
    return {
      category: 'webkit_dom_syntax_error',
      stage,
      operation,
      errorClass,
      errorName,
      safeErrorCode: 'WEBKIT_DOM_SYNTAX_ERROR',
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa: `مرورگر نتوانست درخواست یا پاسخ سرویس را پردازش کند (خطای سازگاری WebKit/Safari). لطفاً صفحه را تازه‌سازی کنید یا دوباره تلاش نمایید (کد پیگیری: ${correlationId}).`,
    };
  }

  // Firebase structured failure codes
  const fbCode = (params.firebaseCode ?? '').trim();
  if (fbCode) {
    if (fbCode === 'FIREBASE_WEBKIT_SYNTAX_ERROR' || fbCode === 'WEBKIT_DOM_SYNTAX_ERROR') {
      return {
        category: 'webkit_dom_syntax_error',
        stage,
        operation,
        errorClass: 'DOMException',
        errorName: 'SyntaxError',
        safeErrorCode: fbCode,
        httpStatus: null,
        contentType: null,
        bodyClassification: null,
        apiOrigin: null,
        correlationId,
        userMessageFa: `مرورگر نتوانست درخواست احراز هویت را پردازش کند (خطای سازگاری WebKit/Safari). لطفاً صفحه را تازه‌سازی کنید یا دوباره تلاش نمایید (کد پیگیری: ${correlationId}).`,
      };
    }

    if (fbCode === 'auth/unauthorized-domain') {
      return {
        category: 'firebase_unauthorized_domain',
        stage,
        operation,
        errorClass: 'FirebaseAuthError',
        errorName: 'FirebaseError',
        safeErrorCode: fbCode,
        httpStatus: null,
        contentType: null,
        bodyClassification: null,
        apiOrigin: null,
        correlationId,
        userMessageFa:
          params.firebaseMessageFa ||
          'این دامنه در فهرست دامنه‌های مجاز سامانه احراز هویت ثبت نشده است.',
      };
    }

    if (
      fbCode === 'FIREBASE_INIT_ERROR' ||
      fbCode === 'auth/invalid-api-key' ||
      fbCode === 'auth/app-not-authorized' ||
      fbCode === 'auth/configuration-not-found'
    ) {
      return {
        category: 'firebase_initialization_failure',
        stage,
        operation,
        errorClass: 'FirebaseInitError',
        errorName: 'FirebaseError',
        safeErrorCode: fbCode,
        httpStatus: null,
        contentType: null,
        bodyClassification: null,
        apiOrigin: null,
        correlationId,
        userMessageFa:
          'راه‌اندازی سرویس احراز هویت در مرورگر با خطا مواجه شد. لطفاً صفحه را تازه‌سازی کنید و دوباره تلاش نمایید.',
      };
    }

    if (
      fbCode === 'auth/popup-blocked' ||
      fbCode === 'auth/popup-closed-by-user' ||
      fbCode === 'auth/cancelled-popup-request' ||
      fbCode === 'auth/operation-not-supported-in-this-environment' ||
      fbCode === 'auth/web-storage-unsupported' ||
      fbCode === 'auth/redirect-cancelled-by-user' ||
      fbCode === 'auth/redirect-operation-pending'
    ) {
      return {
        category: 'firebase_popup_or_redirect_failure',
        stage,
        operation,
        errorClass: 'FirebaseAuthError',
        errorName: 'FirebaseError',
        safeErrorCode: fbCode,
        httpStatus: null,
        contentType: null,
        bodyClassification: null,
        apiOrigin: null,
        correlationId,
        userMessageFa:
          params.firebaseMessageFa ||
          'پنجره یا تغییر مسیر ورود Google در مرورگر تکمیل نشد. در صورت استفاده از Safari، دوباره روی «ادامه با Google» بزنید یا با ایمیل وارد شوید.',
      };
    }

    if (fbCode === 'auth/network-request-failed') {
      return {
        category: 'fetch_network_failure',
        stage,
        operation,
        errorClass: 'FirebaseNetworkError',
        errorName: 'FirebaseError',
        safeErrorCode: fbCode,
        httpStatus: null,
        contentType: null,
        bodyClassification: null,
        apiOrigin: null,
        correlationId,
        userMessageFa:
          'اتصال به سرویس احراز هویت برقرار نشد. لطفاً وضعیت شبکه خود را بررسی کرده و دوباره تلاش کنید.',
      };
    }

    const safeFbMessage =
      params.firebaseMessageFa && !RAW_INTERNAL_LEAK_PATTERN.test(params.firebaseMessageFa)
        ? params.firebaseMessageFa
        : 'احراز هویت توسط سرویس کاربری رد شد. لطفاً اطلاعات ورودی خود را بررسی کرده و دوباره تلاش کنید.';

    return {
      category: 'firebase_auth_rejection',
      stage,
      operation,
      errorClass: 'FirebaseAuthError',
      errorName: 'FirebaseError',
      safeErrorCode: fbCode,
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa: safeFbMessage,
    };
  }

  // Stage-specific ID token refresh failure
  if (stage === 'FIREBASE_ID_TOKEN_REFRESH') {
    return {
      category: 'token_refresh_failure',
      stage,
      operation,
      errorClass,
      errorName,
      safeErrorCode: 'FIREBASE_ID_TOKEN_REFRESH_FAILED',
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa: `تایید و تازه‌سازی نشست احراز هویت ناموفق بود. لطفاً یک بار دیگر وارد شوید (کد پیگیری: ${correlationId}).`,
    };
  }

  // Stage-specific initialization failure
  if (stage === 'CUSTOMER_AUTH_INITIALIZATION') {
    return {
      category: 'firebase_initialization_failure',
      stage,
      operation,
      errorClass,
      errorName,
      safeErrorCode: 'CUSTOMER_AUTH_INIT_FAILED',
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa:
        'راه‌اندازی اولیه سامانه احراز هویت در مرورگر با خطا روبه‌رو شد. لطفاً صفحه را تازه‌سازی کنید.',
    };
  }

  // Network / fetch disconnect failure
  if (isNetworkFetchError(error)) {
    return {
      category: 'fetch_network_failure',
      stage,
      operation,
      errorClass,
      errorName,
      safeErrorCode: 'API_NETWORK_UNREACHABLE',
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa:
        'امکان برقراری ارتباط با سرویس API در این لحظه وجود ندارد. اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید.',
    };
  }

  // Stage-specific fallback for association or profile update
  if (stage === 'CUSTOMER_PORTAL_ASSOCIATE') {
    return {
      category: 'portal_association_failure',
      stage,
      operation,
      errorClass,
      errorName,
      safeErrorCode: 'CUSTOMER_PORTAL_ASSOCIATE_FAILED',
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa: `اتصال حساب کاربری به درگاه مشتریان انجام نشد. لطفاً دقایقی دیگر دوباره تلاش کنید (کد پیگیری: ${correlationId}).`,
    };
  }

  if (stage === 'CUSTOMER_PROFILE_UPDATE') {
    return {
      category: 'profile_update_failure',
      stage,
      operation,
      errorClass,
      errorName,
      safeErrorCode: 'CUSTOMER_PROFILE_UPDATE_FAILED',
      httpStatus: null,
      contentType: null,
      bodyClassification: null,
      apiOrigin: null,
      correlationId,
      userMessageFa: `ذخیره تنظیمات اولیه پروفایل و رضایت‌نامه‌ها انجام نشد (کد پیگیری: ${correlationId}).`,
    };
  }

  return {
    category: 'unknown_internal_failure',
    stage,
    operation,
    errorClass,
    errorName,
    safeErrorCode: 'CUSTOMER_AUTH_INTERNAL_ERROR',
    httpStatus: null,
    contentType: null,
    bodyClassification: null,
    apiOrigin: null,
    correlationId,
    userMessageFa: `در پردازش درخواست ورود یا ثبت‌نام خطای غیرمنتظره‌ای رخ داد. لطفاً دوباره تلاش کنید (کد پیگیری: ${correlationId}).`,
  };
}
