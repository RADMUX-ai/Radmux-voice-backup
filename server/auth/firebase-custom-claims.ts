/**
 * Firebase Auth custom-claim provisioning for the Supabase Third-Party Auth bridge.
 *
 * Uses a service-account JWT assertion and the Identity Toolkit Admin REST API.
 * No Firebase Admin SDK dependency is introduced; private key material stays server-only.
 *
 * The only permitted developer custom claim is { role: "authenticated" }.
 */

import {
  getServerEnv,
  resolveFirebaseServerConfig,
  type ServerEnvironmentMap,
} from './firebase-admin.ts';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const IDENTITY_TOOLKIT_PROJECT_URL = 'https://identitytoolkit.googleapis.com/v1/projects';
const IDENTITY_TOOLKIT_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';

export class FirebaseCustomClaimsConfigError extends Error {
  public readonly code = 'FIREBASE_CLAIMS_CONFIG_MISSING' as const;
  public readonly statusCode = 503 as const;
  constructor(message: string) {
    super(message);
    this.name = 'FirebaseCustomClaimsConfigError';
  }
}

export class FirebaseCustomClaimsProvisioningError extends Error {
  public readonly code = 'FIREBASE_CLAIMS_PROVISIONING_FAILED' as const;
  public readonly statusCode = 503 as const;
  constructor(message: string) {
    super(message);
    this.name = 'FirebaseCustomClaimsProvisioningError';
  }
}

export class FirebaseCustomClaimsRefreshRequiredError extends Error {
  public readonly code = 'AUTH_CLAIMS_REFRESH_REQUIRED' as const;
  public readonly statusCode = 409 as const;
  constructor() {
    super('Supabase bridge claim was provisioned. Refresh the Firebase ID token and retry bootstrap.');
    this.name = 'FirebaseCustomClaimsRefreshRequiredError';
  }
}

export interface FirebaseCustomClaimsProvisionerPort {
  ensureSupabaseBridgeClaim(firebaseUid: string): Promise<void>;
}

interface OAuthTokenResponse {
  access_token?: string;
  expires_in?: number;
  token_type?: string;
}

interface FirebaseAccountLookupResponse {
  users?: Array<{
    localId?: unknown;
    customAttributes?: unknown;
  }>;
}

function parseExistingDeveloperClaims(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string') {
    throw new FirebaseCustomClaimsProvisioningError(
      'Firebase returned customAttributes in an unsupported format; refusing to overwrite existing claims.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    throw new FirebaseCustomClaimsProvisioningError(
      'Firebase returned malformed customAttributes JSON; refusing to overwrite existing claims.',
    );
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new FirebaseCustomClaimsProvisioningError(
      'Firebase customAttributes must be a JSON object; refusing to overwrite existing claims.',
    );
  }
  return parsed as Record<string, unknown>;
}

function mergeSupabaseBridgeClaim(existing: Record<string, unknown>): {
  serialized: string;
  alreadyPresent: boolean;
} {
  if (Object.prototype.hasOwnProperty.call(existing, 'role')
    && existing.role !== 'authenticated') {
    throw new FirebaseCustomClaimsProvisioningError(
      'Firebase user already has a conflicting developer role claim; manual review is required.',
    );
  }

  const merged = { ...existing, role: 'authenticated' as const };
  const serialized = JSON.stringify(merged);
  if (new TextEncoder().encode(serialized).byteLength > 1000) {
    throw new FirebaseCustomClaimsProvisioningError(
      'Merged Firebase custom claims exceed the 1000-byte limit; manual review is required.',
    );
  }

  return {
    serialized,
    alreadyPresent: existing.role === 'authenticated',
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function encodeJson(value: Record<string, unknown>): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

function decodePemPrivateKey(pem: string): Uint8Array {
  const normalized = pem.replace(/\\n/g, '\n').trim();
  const pemHeader = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  const pemFooter = ['-----END', 'PRIVATE KEY-----'].join(' ');
  if (!normalized.startsWith(pemHeader)
    || !normalized.endsWith(pemFooter)) {
    throw new FirebaseCustomClaimsConfigError(
      'FIREBASE_PRIVATE_KEY must be a PKCS#8 PEM service-account private key.',
    );
  }
  const base64 = normalized
    .replace(pemHeader, '')
    .replace(pemFooter, '')
    .replace(/\s+/g, '');
  try {
    return Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0));
  } catch {
    throw new FirebaseCustomClaimsConfigError('FIREBASE_PRIVATE_KEY is not valid base64 PEM.');
  }
}

async function signServiceAccountAssertion(input: {
  clientEmail: string;
  privateKeyPem: string;
  nowSeconds: number;
}): Promise<string> {
  const header = encodeJson({ alg: 'RS256', typ: 'JWT' });
  const payload = encodeJson({
    iss: input.clientEmail,
    scope: IDENTITY_TOOLKIT_SCOPE,
    aud: GOOGLE_OAUTH_TOKEN_URL,
    iat: input.nowSeconds,
    exp: input.nowSeconds + 3600,
  });
  const unsigned = `${header}.${payload}`;

  let privateKey: CryptoKey;
  try {
    privateKey = await globalThis.crypto.subtle.importKey(
      'pkcs8',
      decodePemPrivateKey(input.privateKeyPem) as unknown as BufferSource,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch (error) {
    if (error instanceof FirebaseCustomClaimsConfigError) throw error;
    throw new FirebaseCustomClaimsConfigError('Unable to import FIREBASE_PRIVATE_KEY as PKCS#8.');
  }

  const signature = new Uint8Array(await globalThis.crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(unsigned),
  ));
  return `${unsigned}.${base64UrlEncode(signature)}`;
}

export class GoogleFirebaseCustomClaimsProvisioner implements FirebaseCustomClaimsProvisionerPort {
  private readonly overrideEnv?: ServerEnvironmentMap;
  private cachedAccessToken: string | null = null;
  private accessTokenExpiresAtMs = 0;
  private tokenRequest: Promise<string> | null = null;

  constructor(overrideEnv?: ServerEnvironmentMap) {
    this.overrideEnv = overrideEnv;
  }

  public async ensureSupabaseBridgeClaim(firebaseUid: string): Promise<void> {
    if (typeof firebaseUid !== 'string' || firebaseUid.trim().length === 0 || firebaseUid.length > 128) {
      throw new FirebaseCustomClaimsProvisioningError('Firebase UID must be a non-empty opaque string of at most 128 characters.');
    }

    const env = getServerEnv(this.overrideEnv);
    const config = resolveFirebaseServerConfig(this.overrideEnv);
    const clientEmail = (env.FIREBASE_CLIENT_EMAIL ?? '').trim();
    const privateKeyPem = (env.FIREBASE_PRIVATE_KEY ?? '').trim();
    if (!clientEmail || !privateKeyPem) {
      throw new FirebaseCustomClaimsConfigError(
        'FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY are required to provision the Supabase bridge custom claim.',
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) {
      throw new FirebaseCustomClaimsConfigError('FIREBASE_CLIENT_EMAIL must be a Google service-account email.');
    }

    const accessToken = await this.getAccessToken(clientEmail, privateKeyPem);

    // Identity Toolkit customAttributes replaces the entire claims object.
    // Read first and merge so unrelated service claims are preserved.
    let lookupResponse: Response;
    try {
      lookupResponse = await globalThis.fetch(
        `${IDENTITY_TOOLKIT_PROJECT_URL}/${encodeURIComponent(config.projectId)}/accounts:lookup`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ localId: [firebaseUid] }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new FirebaseCustomClaimsProvisioningError('Firebase Identity Toolkit account lookup failed.');
    }

    if (!lookupResponse.ok) {
      throw new FirebaseCustomClaimsProvisioningError(
        `Firebase Identity Toolkit account lookup failed (HTTP ${lookupResponse.status}). Verify the service account has firebaseauth.users.get on the target project.`,
      );
    }

    let lookup: FirebaseAccountLookupResponse;
    try {
      lookup = await lookupResponse.json() as FirebaseAccountLookupResponse;
    } catch {
      throw new FirebaseCustomClaimsProvisioningError(
        'Firebase Identity Toolkit returned an unreadable account-lookup response.',
      );
    }

    if (!lookup || typeof lookup !== 'object'
      || !Array.isArray(lookup.users)
      || lookup.users.length !== 1
      || !lookup.users[0]
      || lookup.users[0].localId !== firebaseUid) {
      throw new FirebaseCustomClaimsProvisioningError(
        'Firebase Identity Toolkit account lookup did not return exactly the requested UID.',
      );
    }

    const merged = mergeSupabaseBridgeClaim(
      parseExistingDeveloperClaims(lookup.users[0].customAttributes),
    );
    if (merged.alreadyPresent) return;

    let response: Response;
    try {
      response = await globalThis.fetch(
        `${IDENTITY_TOOLKIT_PROJECT_URL}/${encodeURIComponent(config.projectId)}/accounts:update`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            localId: firebaseUid,
            customAttributes: merged.serialized,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new FirebaseCustomClaimsProvisioningError('Firebase Identity Toolkit custom-claim update failed.');
    }

    if (!response.ok) {
      // Do not expose upstream response bodies or account information to the caller.
      throw new FirebaseCustomClaimsProvisioningError(
        `Firebase Identity Toolkit rejected custom-claim provisioning (HTTP ${response.status}). Verify the service account has firebaseauth.users.update on the target project.`,
      );
    }

    let updatedAccount: { localId?: unknown };
    try {
      updatedAccount = await response.json() as { localId?: unknown };
    } catch {
      throw new FirebaseCustomClaimsProvisioningError(
        'Firebase Identity Toolkit returned an unreadable account-update response.',
      );
    }
    if (!updatedAccount || typeof updatedAccount !== 'object' || updatedAccount.localId !== firebaseUid) {
      throw new FirebaseCustomClaimsProvisioningError(
        'Firebase Identity Toolkit response did not confirm the requested Firebase UID.',
      );
    }
  }

  private async getAccessToken(clientEmail: string, privateKeyPem: string): Promise<string> {
    const nowMs = Date.now();
    if (this.cachedAccessToken && nowMs < this.accessTokenExpiresAtMs) {
      return this.cachedAccessToken;
    }
    if (this.tokenRequest) return this.tokenRequest;

    this.tokenRequest = (async () => {
      const assertion = await signServiceAccountAssertion({
        clientEmail,
        privateKeyPem,
        nowSeconds: Math.floor(nowMs / 1000),
      });

      let response: Response;
      try {
        response = await globalThis.fetch(GOOGLE_OAUTH_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion,
          }).toString(),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new FirebaseCustomClaimsProvisioningError('Google OAuth token exchange failed.');
      }
      if (!response.ok) {
        throw new FirebaseCustomClaimsProvisioningError(
          `Google OAuth token exchange failed (HTTP ${response.status}).`,
        );
      }

      const body = (await response.json()) as OAuthTokenResponse;
      if (typeof body.access_token !== 'string' || !body.access_token
        || body.token_type !== 'Bearer'
        || typeof body.expires_in !== 'number' || !Number.isFinite(body.expires_in)
        || body.expires_in <= 60) {
        throw new FirebaseCustomClaimsProvisioningError('Google OAuth returned an invalid service-account access token response.');
      }

      this.cachedAccessToken = body.access_token;
      this.accessTokenExpiresAtMs = Date.now() + (body.expires_in - 60) * 1000;
      return body.access_token;
    })();

    try {
      return await this.tokenRequest;
    } finally {
      this.tokenRequest = null;
    }
  }
}

const defaultProvisioner = new GoogleFirebaseCustomClaimsProvisioner();

export function getFirebaseCustomClaimsProvisioner(
  overrideEnv?: ServerEnvironmentMap,
): FirebaseCustomClaimsProvisionerPort {
  return overrideEnv ? new GoogleFirebaseCustomClaimsProvisioner(overrideEnv) : defaultProvisioner;
}

/** Retained as a deterministic test helper for the single permitted bridge claim. */
export function buildSupabaseBridgeCustomClaims(): Readonly<{ role: 'authenticated' }> {
  return Object.freeze({ role: 'authenticated' });
}
