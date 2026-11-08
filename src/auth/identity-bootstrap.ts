/**
 * Client-side Firebase → RADMUX identity bootstrap handshake.
 *
 * This module intentionally does not depend on the Firebase SDK. The signed-in
 * Firebase User is injected through the minimal getIdToken() port, so the web
 * application can wire the official Firebase SDK without adding a dependency
 * or persisting tokens itself.
 *
 * Security invariants:
 * - Never accepts or sends firebase_uid, tenant_id, role, or permissions.
 * - Sends only an empty JSON object to the public bootstrap endpoint.
 * - Refreshes the ID token only for the exact 409 bridge-claim response.
 * - Retries exactly once; never loops on repeated 409 responses.
 * - Never stores ID or refresh tokens in localStorage/sessionStorage.
 */

export interface FirebaseIdTokenUserPort {
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface IdentityBootstrapSuccessPayload {
  ok: true;
  service: 'radmux-support-os';
  requestId: string;
  bootstrapped: true;
  created: boolean;
  [key: string]: unknown;
}

interface IdentityBootstrapErrorPayload {
  ok: false;
  error?: {
    code?: string;
    message?: string;
  };
  [key: string]: unknown;
}

export interface IdentityBootstrapOptions {
  endpoint?: string;
  fetcher?: typeof fetch;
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

const DEFAULT_ENDPOINT = '/api/v1/identity/bootstrap';
const CLAIM_REFRESH_REQUIRED = 'AUTH_CLAIMS_REFRESH_REQUIRED';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getErrorDetails(payload: unknown): { code: string; message: string } {
  if (isRecord(payload) && isRecord(payload.error)) {
    return {
      code: typeof payload.error.code === 'string'
        ? payload.error.code
        : 'IDENTITY_BOOTSTRAP_ERROR',
      message: typeof payload.error.message === 'string'
        ? payload.error.message
        : 'Identity bootstrap request failed.',
    };
  }
  return {
    code: 'IDENTITY_BOOTSTRAP_INVALID_RESPONSE',
    message: 'Identity bootstrap returned an invalid response payload.',
  };
}

async function readJsonPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new IdentityBootstrapHttpError(
      response.status,
      'IDENTITY_BOOTSTRAP_NON_JSON_RESPONSE',
      `Identity bootstrap expected JSON but received "${contentType || 'unknown'}".`,
    );
  }

  try {
    return await response.json() as unknown;
  } catch {
    throw new IdentityBootstrapHttpError(
      response.status,
      'IDENTITY_BOOTSTRAP_INVALID_JSON',
      'Identity bootstrap returned malformed JSON.',
    );
  }
}

async function postBootstrap(
  idToken: string,
  endpoint: string,
  fetcher: typeof fetch,
): Promise<{ response: Response; payload: unknown }> {
  if (typeof idToken !== 'string' || idToken.trim().length === 0) {
    throw new IdentityBootstrapHttpError(
      401,
      'FIREBASE_ID_TOKEN_MISSING',
      'Firebase did not provide an ID token for identity bootstrap.',
    );
  }

  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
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
 * Runs Firebase ID-token bootstrap. On the one exact bridge-claim response,
 * force-refreshes the token and retries exactly once.
 */
export async function bootstrapIdentityWithClaimRefresh<
  TSuccess extends IdentityBootstrapSuccessPayload = IdentityBootstrapSuccessPayload,
>(
  firebaseUser: FirebaseIdTokenUserPort,
  options: IdentityBootstrapOptions = {},
): Promise<TSuccess> {
  const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
  const fetcher = options.fetcher ?? globalThis.fetch;

  if (typeof fetcher !== 'function') {
    throw new Error('Fetch API is unavailable in this browser runtime.');
  }

  const initialToken = await firebaseUser.getIdToken();
  let result = await postBootstrap(initialToken, endpoint, fetcher);

  if (isClaimRefreshRequired(result.response.status, result.payload)) {
    const refreshedToken = await firebaseUser.getIdToken(true);
    result = await postBootstrap(refreshedToken, endpoint, fetcher);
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
