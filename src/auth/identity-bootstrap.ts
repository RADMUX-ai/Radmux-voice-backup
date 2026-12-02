/**
 * Client-side Firebase → RADMUX identity bootstrap & session verification handshake.
 *
 * This module intentionally does not depend on the Firebase SDK or server modules.
 * The signed-in Firebase User is injected through the minimal getIdToken() port,
 * so the web application can wire the official Firebase SDK without persisting
 * tokens itself.
 *
 * Security invariants:
 * - Never accepts or sends firebase_uid, tenant_id, role, or permissions in bootstrap body.
 * - Sends only an empty JSON object ('{}') to POST /api/v1/identity/bootstrap.
 * - Refreshes the ID token (getIdToken(true)) if and only if the response is
 *   HTTP 409 with error.code === "AUTH_CLAIMS_REFRESH_REQUIRED".
 * - Retries POST /api/v1/identity/bootstrap exactly once; never loops on repeated 409 responses.
 * - Retrieves authenticated user & tenant context from GET /api/v1/identity/me.
 * - Never stores ID or refresh tokens in localStorage/sessionStorage.
 */

export interface FirebaseIdTokenUserPort {
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

/**
 * Prevents a delayed identity handshake from being committed after the active
 * Firebase account or tenant context changes.
 */
export interface IdentityHandshakeAttempt {
  readonly generation: number;
  readonly firebaseUid: string;
  readonly tenantSlug: string;
}

export class IdentityHandshakeEpoch {
  private generation = 0;

  begin(firebaseUid: string, tenantSlug: string): IdentityHandshakeAttempt {
    this.generation += 1;
    return { generation: this.generation, firebaseUid, tenantSlug: tenantSlug.trim() };
  }

  invalidate(): void {
    this.generation += 1;
  }

  isCurrent(
    attempt: IdentityHandshakeAttempt,
    currentFirebaseUid: string | null,
    currentTenantSlug: string,
  ): boolean {
    return (
      attempt.generation === this.generation &&
      attempt.firebaseUid === currentFirebaseUid &&
      attempt.tenantSlug === currentTenantSlug.trim()
    );
  }
}

export type FirebaseTokenProviderUser = FirebaseIdTokenUserPort;

export interface IdentityTenantMembership {
  membership_id: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_name: string;
  tenant_status: 'active' | 'suspended' | 'archived';
  role_id: string;
  role_slug: 'tenant_owner' | 'tenant_admin' | 'sales_manager' | 'support_agent' | 'viewer';
  role_name_fa: string;
  hierarchy_level: number;
  is_owner: boolean;
  membership_status: 'invited' | 'active' | 'suspended' | 'revoked';
  permissions: string[];
}

export interface IdentityUserProfile {
  id: string;
  firebaseUid: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarPath: string | null;
  avatarUrl: string | null;
  status: 'active' | 'suspended' | 'deleted';
  lastSeenAt: string | null;
}

export interface IdentityBootstrapSuccessPayload {
  ok: true;
  service: 'radmux-support-os';
  requestId: string;
  bootstrapped: true;
  created: boolean;
  supabaseBridgeClaims?: {
    role: 'authenticated';
  };
  user?: IdentityUserProfile;
  memberships?: IdentityTenantMembership[];
  timestamp?: string;
  [key: string]: unknown;
}

export interface IdentityMeSuccessPayload {
  ok: true;
  service: 'radmux-support-os';
  requestId: string;
  user: IdentityUserProfile;
  activeTenant: IdentityTenantMembership | null;
  memberships: IdentityTenantMembership[];
  timestamp: string;
}

export interface IdentityBootstrapOptions {
  endpoint?: string;
  fetcher?: typeof fetch;
  appCheckTokenProvider?: () => Promise<string | null>;
}

export interface IdentityMeOptions {
  endpoint?: string;
  tenantId?: string;
  tenantSlug?: string;
  fetcher?: typeof fetch;
}

export interface IdentityHandshakeStepRecord {
  stepNumber: 1 | 2 | 3 | 4 | 5;
  stepKey:
    | 'firebase_auth_token'
    | 'bootstrap_initial_post'
    | 'claim_refresh_on_409'
    | 'bootstrap_single_retry'
    | 'identity_me_get';
  titleFa: string;
  status: 'PASS' | 'SKIPPED_NOT_NEEDED' | 'FAILED';
  detail: string;
}

export interface CompleteIdentityHandshakeResult {
  bootstrap: IdentityBootstrapSuccessPayload;
  me: IdentityMeSuccessPayload;
  claimRefreshPerformed: boolean;
  steps: IdentityHandshakeStepRecord[];
}

export interface CompleteIdentityHandshakeOptions {
  bootstrapEndpoint?: string;
  meEndpoint?: string;
  tenantId?: string;
  tenantSlug?: string;
  fetcher?: typeof fetch;
  appCheckTokenProvider?: () => Promise<string | null>;
  /**
   * Receives the exact Firebase ID token whose role claim was accepted by
   * the completed bootstrap + /me handshake. Called only after both requests
   * succeed, so consumers never switch operational requests to an unverified
   * pre-refresh token.
   */
  onFirebaseIdToken?: (idToken: string) => void;
}

export class IdentityBootstrapHttpError extends Error {
  public readonly httpStatus: number;
  public readonly apiCode: string;

  constructor(httpStatus: number, apiCode: string, message: string) {
    super(message);
    this.name = 'IdentityBootstrapHttpError';
    this.httpStatus = httpStatus;
    this.apiCode = apiCode;
  }
}

const DEFAULT_BOOTSTRAP_ENDPOINT = '/api/v1/identity/bootstrap';
const DEFAULT_ME_ENDPOINT = '/api/v1/identity/me';
const CLAIM_REFRESH_REQUIRED = 'AUTH_CLAIMS_REFRESH_REQUIRED';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getErrorDetails(
  payload: unknown,
  fallbackCode = 'IDENTITY_BOOTSTRAP_ERROR',
  fallbackMessage = 'Identity request failed.',
): { code: string; message: string } {
  if (isRecord(payload) && isRecord(payload.error)) {
    return {
      code:
        typeof payload.error.code === 'string'
          ? payload.error.code
          : fallbackCode,
      message:
        typeof payload.error.message === 'string'
          ? payload.error.message
          : fallbackMessage,
    };
  }
  return {
    code: 'IDENTITY_BOOTSTRAP_INVALID_RESPONSE',
    message: 'Identity endpoint returned an invalid response payload.',
  };
}

async function readJsonPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new IdentityBootstrapHttpError(
      response.status,
      'IDENTITY_BOOTSTRAP_NON_JSON_RESPONSE',
      `Identity endpoint expected JSON but received "${contentType || 'unknown'}".`,
    );
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new IdentityBootstrapHttpError(
      response.status,
      'IDENTITY_BOOTSTRAP_INVALID_JSON',
      'Identity endpoint returned malformed JSON.',
    );
  }
}

function ensureNonEmptyToken(idToken: string): void {
  if (typeof idToken !== 'string' || idToken.trim().length === 0) {
    throw new IdentityBootstrapHttpError(
      401,
      'FIREBASE_ID_TOKEN_MISSING',
      'Firebase did not provide an ID token for identity bootstrap.',
    );
  }
}

async function postBootstrap(
  idToken: string,
  endpoint: string,
  fetcher: typeof fetch,
  appCheckTokenProvider?: () => Promise<string | null>,
): Promise<{ response: Response; payload: unknown }> {
  ensureNonEmptyToken(idToken);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  const appCheckToken = await appCheckTokenProvider?.();
  if (appCheckToken) {
    if (
      appCheckToken.length > 12_000 ||
      /[\r\n\u0000-\u001f\u007f\s]/.test(appCheckToken)
    ) {
      throw new Error('Firebase App Check token is malformed.');
    }
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  const response = await fetcher(endpoint, {
    method: 'POST',
    headers,
    body: '{}',
    cache: 'no-store',
    credentials: 'same-origin',
  });

  return { response, payload: await readJsonPayload(response) };
}

function isClaimRefreshRequired(status: number, payload: unknown): boolean {
  if (status !== 409 || !isRecord(payload) || payload.ok !== false || !isRecord(payload.error)) {
    return false;
  }
  return payload.error.code === CLAIM_REFRESH_REQUIRED;
}

/**
 * Runs Firebase ID-token bootstrap. On the one exact bridge-claim response
 * (409 AUTH_CLAIMS_REFRESH_REQUIRED), force-refreshes the token and retries
 * exactly once.
 */
export async function bootstrapIdentityWithClaimRefresh<
  TSuccess extends IdentityBootstrapSuccessPayload = IdentityBootstrapSuccessPayload,
>(
  firebaseUser: FirebaseIdTokenUserPort,
  options: IdentityBootstrapOptions = {},
): Promise<TSuccess> {
  const endpoint = options.endpoint ?? DEFAULT_BOOTSTRAP_ENDPOINT;
  const fetcher = options.fetcher ?? globalThis.fetch;

  if (typeof fetcher !== 'function') {
    throw new Error('Fetch API is unavailable in this browser runtime.');
  }

  const initialToken = await firebaseUser.getIdToken();
  let result = await postBootstrap(initialToken, endpoint, fetcher, options.appCheckTokenProvider);

  if (isClaimRefreshRequired(result.response.status, result.payload)) {
    const refreshedToken = await firebaseUser.getIdToken(true);
    result = await postBootstrap(refreshedToken, endpoint, fetcher, options.appCheckTokenProvider);
  }

  if (!result.response.ok) {
    const details = getErrorDetails(result.payload);
    throw new IdentityBootstrapHttpError(
      result.response.status,
      details.code,
      details.message,
    );
  }

  if (!isRecord(result.payload) || result.payload.ok !== true) {
    throw new IdentityBootstrapHttpError(
      result.response.status,
      'IDENTITY_BOOTSTRAP_INVALID_SUCCESS',
      'Identity bootstrap returned an invalid success payload.',
    );
  }

  return result.payload as TSuccess;
}

/**
 * Retrieves the authenticated user profile, active tenant context, role, and
 * granted permissions from GET /api/v1/identity/me using the active Firebase ID token.
 */
export async function fetchAuthenticatedIdentityMe<
  TSuccess extends IdentityMeSuccessPayload = IdentityMeSuccessPayload,
>(
  firebaseUser: FirebaseIdTokenUserPort,
  options: IdentityMeOptions = {},
): Promise<TSuccess> {
  const endpoint = options.endpoint ?? DEFAULT_ME_ENDPOINT;
  const fetcher = options.fetcher ?? globalThis.fetch;

  if (typeof fetcher !== 'function') {
    throw new Error('Fetch API is unavailable in this browser runtime.');
  }

  const idToken = await firebaseUser.getIdToken();
  ensureNonEmptyToken(idToken);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${idToken}`,
  };

  if (options.tenantId && options.tenantId.trim().length > 0) {
    headers['x-tenant-id'] = options.tenantId.trim();
  }
  if (options.tenantSlug && options.tenantSlug.trim().length > 0) {
    headers['x-tenant-slug'] = options.tenantSlug.trim();
  }

  const response = await fetcher(endpoint, {
    method: 'GET',
    headers,
    cache: 'no-store',
    credentials: 'same-origin',
  });

  const payload = await readJsonPayload(response);

  if (!response.ok) {
    const details = getErrorDetails(
      payload,
      'IDENTITY_ME_ERROR',
      'Identity profile request failed.',
    );
    throw new IdentityBootstrapHttpError(
      response.status,
      details.code,
      details.message,
    );
  }

  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.user)) {
    throw new IdentityBootstrapHttpError(
      response.status,
      'IDENTITY_ME_INVALID_SUCCESS',
      'Identity profile endpoint returned an invalid success payload.',
    );
  }

  return payload as TSuccess;
}

/**
 * Executes the complete 5-step RADMUX identity handshake:
 * 1. Acquire Firebase ID token from authenticated Firebase user.
 * 2. Call POST /api/v1/identity/bootstrap (body: '{}').
 * 3. If and only if 409 AUTH_CLAIMS_REFRESH_REQUIRED, call getIdToken(true).
 * 4. Retry POST /api/v1/identity/bootstrap exactly once.
 * 5. Call GET /api/v1/identity/me to resolve full user profile & tenant context.
 */
export async function completeIdentitySessionHandshake(
  firebaseUser: FirebaseIdTokenUserPort,
  options: CompleteIdentityHandshakeOptions = {},
): Promise<CompleteIdentityHandshakeResult> {
  const bootstrapEndpoint = options.bootstrapEndpoint ?? DEFAULT_BOOTSTRAP_ENDPOINT;
  const meEndpoint = options.meEndpoint ?? DEFAULT_ME_ENDPOINT;
  const fetcher = options.fetcher ?? globalThis.fetch;

  if (typeof fetcher !== 'function') {
    throw new Error('Fetch API is unavailable in this browser runtime.');
  }

  const steps: IdentityHandshakeStepRecord[] = [];

  // Step 1: Acquire initial Firebase ID token
  const initialToken = await firebaseUser.getIdToken();
  ensureNonEmptyToken(initialToken);
  // Retain the token that actually completed the bridge handshake. If the
  // server provisions the Supabase role claim, this must become the refreshed
  // token rather than the initial token used for the first 409 response.
  let effectiveIdToken = initialToken;
  steps.push({
    stepNumber: 1,
    stepKey: 'firebase_auth_token',
    titleFa: '۱. احراز هویت Firebase و دریافت ID Token اولیه',
    status: 'PASS',
    detail: 'Firebase ID token acquired from active session.',
  });

  // Step 2: Initial POST /api/v1/identity/bootstrap
  let bootstrapOutcome = await postBootstrap(initialToken, bootstrapEndpoint, fetcher, options.appCheckTokenProvider);
  let claimRefreshPerformed = false;

  if (isClaimRefreshRequired(bootstrapOutcome.response.status, bootstrapOutcome.payload)) {
    steps.push({
      stepNumber: 2,
      stepKey: 'bootstrap_initial_post',
      titleFa: '۲. فراخوانی اولیه POST /api/v1/identity/bootstrap',
      status: 'PASS',
      detail: 'HTTP 409 AUTH_CLAIMS_REFRESH_REQUIRED received (bridge claim provisioned).',
    });

    // Step 3: Force refresh token via getIdToken(true)
    const refreshedToken = await firebaseUser.getIdToken(true);
    ensureNonEmptyToken(refreshedToken);
    effectiveIdToken = refreshedToken;
    claimRefreshPerformed = true;
    steps.push({
      stepNumber: 3,
      stepKey: 'claim_refresh_on_409',
      titleFa: '۳. تازه‌سازی اجباری توکن (getIdToken(true)) پس از 409',
      status: 'PASS',
      detail: 'Forced token refresh completed to include role="authenticated".',
    });

    // Step 4: Single bounded retry of POST /api/v1/identity/bootstrap
    bootstrapOutcome = await postBootstrap(refreshedToken, bootstrapEndpoint, fetcher, options.appCheckTokenProvider);
    if (!bootstrapOutcome.response.ok) {
      const details = getErrorDetails(bootstrapOutcome.payload);
      throw new IdentityBootstrapHttpError(
        bootstrapOutcome.response.status,
        details.code,
        details.message,
      );
    }
    steps.push({
      stepNumber: 4,
      stepKey: 'bootstrap_single_retry',
      titleFa: '۴. تکرار یک‌باره POST /api/v1/identity/bootstrap با توکن تازه',
      status: 'PASS',
      detail: 'Single retry succeeded with HTTP 200.',
    });
  } else {
    if (!bootstrapOutcome.response.ok) {
      const details = getErrorDetails(bootstrapOutcome.payload);
      throw new IdentityBootstrapHttpError(
        bootstrapOutcome.response.status,
        details.code,
        details.message,
      );
    }
    steps.push({
      stepNumber: 2,
      stepKey: 'bootstrap_initial_post',
      titleFa: '۲. فراخوانی اولیه POST /api/v1/identity/bootstrap',
      status: 'PASS',
      detail: 'HTTP 200 (token already contained role="authenticated").',
    });
    steps.push({
      stepNumber: 3,
      stepKey: 'claim_refresh_on_409',
      titleFa: '۳. تازه‌سازی اجباری توکن (getIdToken(true)) در صورت 409',
      status: 'SKIPPED_NOT_NEEDED',
      detail: 'Not needed: token already carried bridge claim role="authenticated".',
    });
    steps.push({
      stepNumber: 4,
      stepKey: 'bootstrap_single_retry',
      titleFa: '۴. تکرار یک‌باره POST /api/v1/identity/bootstrap',
      status: 'SKIPPED_NOT_NEEDED',
      detail: 'Not needed: initial bootstrap call succeeded on first attempt.',
    });
  }

  if (!isRecord(bootstrapOutcome.payload) || bootstrapOutcome.payload.ok !== true) {
    throw new IdentityBootstrapHttpError(
      bootstrapOutcome.response.status,
      'IDENTITY_BOOTSTRAP_INVALID_SUCCESS',
      'Identity bootstrap returned an invalid success payload.',
    );
  }

  const bootstrapPayload = bootstrapOutcome.payload as IdentityBootstrapSuccessPayload;

  // Step 5: GET /api/v1/identity/me
  const mePayload = await fetchAuthenticatedIdentityMe(firebaseUser, {
    endpoint: meEndpoint,
    tenantId: options.tenantId,
    tenantSlug: options.tenantSlug,
    fetcher,
  });

  steps.push({
    stepNumber: 5,
    stepKey: 'identity_me_get',
    titleFa: '۵. دریافت پروفایل و بافت مستأجر از GET /api/v1/identity/me',
    status: 'PASS',
    detail: `Resolved user ${mePayload.user.id} (${mePayload.memberships.length} active membership(s)).`,
  });

  // Hand off only after the refreshed/current token has passed bootstrap and
  // the authenticated /me request. This keeps the operational workspace from
  // continuing with the stale token that triggered AUTH_CLAIMS_REFRESH_REQUIRED.
  options.onFirebaseIdToken?.(effectiveIdToken);

  return {
    bootstrap: bootstrapPayload,
    me: mePayload,
    claimRefreshPerformed,
    steps,
  };
}
