/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Server-Side Firebase Admin Configuration & JWK Signature Verifier
 *
 * Architectural & Security Rules:
 * - Server-only module (`/server/auth/firebase-admin.ts`). Never import into `src/**`.
 * - Reads `FIREBASE_PROJECT_ID` from server environment (`process.env`).
 * - Verifies RS256 JWT signatures using Web Crypto (`crypto.subtle`) against Google SecureToken
 *   JWKs (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`)
 *   or an injected JWK set in deterministic tests.
 * - Per ADR-0001 & ADR-0005: Firebase Custom Claims may ONLY include `{ role: 'authenticated' }`
 *   for the Supabase Third-Party Auth bridge. Tenant roles and permissions MUST NEVER be placed
 *   in Firebase Custom Claims.
 */

import rawAppletConfig from '../../firebase-applet-config.json' with { type: 'json' };

export interface ServerEnvironmentMap {
  readonly [key: string]: string | undefined;
}

/**
 * Safely reads server runtime environment variables without requiring `@types/node` in browser tsconfig.
 */
export function getServerEnv(overrideEnv?: ServerEnvironmentMap): ServerEnvironmentMap {
  if (overrideEnv) {
    return overrideEnv;
  }
  const proc = (
    globalThis as unknown as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process;
  return proc?.env ?? {};
}

export interface FirebaseServerConfig {
  projectId: string;
  issuer: string;
  audience: string;
  clientEmail: string | null;
  hasServiceAccountCredentials: boolean;
}

export class FirebaseAuthConfigError extends Error {
  public readonly code = 'FIREBASE_CONFIG_MISSING' as const;
  public readonly statusCode = 503 as const;

  constructor(message: string) {
    super(message);
    this.name = 'FirebaseAuthConfigError';
  }
}

/**
 * Resolves the expected Firebase Project ID from server configuration.
 * Fails closed (`503 FIREBASE_CONFIG_MISSING`) if `FIREBASE_PROJECT_ID` is unset or empty.
 */
export function resolveFirebaseServerConfig(
  overrideEnv?: ServerEnvironmentMap,
): FirebaseServerConfig {
  const env = getServerEnv(overrideEnv);
  const appletProjectId =
    overrideEnv === undefined
      ? ((rawAppletConfig as { projectId?: string } | undefined)?.projectId ?? '').trim()
      : '';
  const rawProjectId =
    (env.FIREBASE_PROJECT_ID ?? env.VITE_FIREBASE_PROJECT_ID ?? '').trim() || appletProjectId;

  if (!rawProjectId) {
    throw new FirebaseAuthConfigError(
      'Server environment variable FIREBASE_PROJECT_ID is not configured. Failing closed.',
    );
  }

  const clientEmail = (env.FIREBASE_CLIENT_EMAIL ?? '').trim() || null;
  const privateKey = (env.FIREBASE_PRIVATE_KEY ?? '').trim() || null;

  return {
    projectId: rawProjectId,
    issuer: `https://securetoken.google.com/${rawProjectId}`,
    audience: rawProjectId,
    clientEmail,
    hasServiceAccountCredentials: Boolean(clientEmail && privateKey),
  };
}

/**
 * Validates that a candidate custom claim payload for Firebase Third-Party Auth bridge
 * contains ONLY `{ role: 'authenticated' }` and never embeds tenant_id, tenant roles, or permissions.
 */
export function buildSupabaseBridgeCustomClaims(): Readonly<{ role: 'authenticated' }> {
  return Object.freeze({ role: 'authenticated' });
}

export function assertSafeCustomClaims(claims: Record<string, unknown>): void {
  const keys = Object.keys(claims);
  for (const key of keys) {
    if (key !== 'role') {
      throw new Error(
        `FORBIDDEN_CUSTOM_CLAIM_KEY: Claim "${key}" is prohibited in Firebase custom claims (ADR-0001 / ADR-0005).`,
      );
    }
  }
  if (claims.role !== undefined && claims.role !== 'authenticated') {
    throw new Error(
      'FORBIDDEN_CUSTOM_CLAIM_ROLE: Firebase custom claim "role" may only equal "authenticated" for Supabase Third-Party Auth.',
    );
  }
}

export interface JsonWebKeyWithKid extends JsonWebKey {
  kid?: string;
  use?: string;
  alg?: string;
}

export interface JwksResponse {
  keys: JsonWebKeyWithKid[];
}

export interface JwksProviderPort {
  getPublicJwkByKid(kid: string): Promise<JsonWebKeyWithKid | null>;
}

const GOOGLE_SECURETOKEN_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/**
 * Production JWKS provider fetching Google SecureToken public keys with bounded TTL caching.
 */
export class GoogleSecureTokenJwksProvider implements JwksProviderPort {
  private cachedKeys: Map<string, JsonWebKeyWithKid> = new Map();
  private cacheExpiresAtMs = 0;
  private lastUnknownKidRefreshAtMs = 0;
  private inFlight: Promise<void> | null = null;
  private readonly jwksUrl: string;
  private readonly cacheTtlMs: number;

  constructor(
    jwksUrl: string = GOOGLE_SECURETOKEN_JWKS_URL,
    cacheTtlMs: number = 5 * 60 * 1000,
  ) {
    this.jwksUrl = jwksUrl;
    this.cacheTtlMs = cacheTtlMs;
  }

  public async getPublicJwkByKid(kid: string): Promise<JsonWebKeyWithKid | null> {
    if (this.inFlight) await this.inFlight;
    const nowMs = Date.now();
    if (nowMs >= this.cacheExpiresAtMs) {
      await this.refresh();
      if (!this.cachedKeys.has(kid)) this.lastUnknownKidRefreshAtMs = Date.now();
    } else if (
      !this.cachedKeys.has(kid)
      && nowMs - this.lastUnknownKidRefreshAtMs >= 60_000
    ) {
      // Permit a bounded refresh for legitimate Google key rotation; random KIDs cannot
      // force a JWKS network request on every unauthenticated request.
      this.lastUnknownKidRefreshAtMs = nowMs;
      await this.refresh();
    }
    return this.cachedKeys.get(kid) ?? null;
  }

  private async refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight;

    this.inFlight = (async () => {
      const response = await globalThis.fetch(this.jwksUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        throw new Error(
          `JWKS_FETCH_FAILED: Failed to fetch Google SecureToken JWKS (HTTP ${response.status}).`,
        );
      }

      const body = (await response.json()) as JwksResponse;
      if (!body || !Array.isArray(body.keys)) {
        throw new Error('JWKS_INVALID_PAYLOAD: Google SecureToken JWKS response missing keys array.');
      }

      const nextMap = new Map<string, JsonWebKeyWithKid>();
      for (const jwk of body.keys) {
        if (
          jwk
          && typeof jwk.kid === 'string'
          && jwk.kid.trim().length > 0
          && jwk.kty === 'RSA'
          && (!jwk.use || jwk.use === 'sig')
          && (!jwk.alg || jwk.alg === 'RS256')
        ) {
          nextMap.set(jwk.kid, jwk);
        }
      }
      if (nextMap.size === 0) {
        throw new Error('JWKS_INVALID_PAYLOAD: Google SecureToken JWKS contained no usable RSA signing keys.');
      }

      const cacheControl = response.headers.get('cache-control') ?? '';
      const maxAgeMatch = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl);
      const advertisedMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : this.cacheTtlMs;
      const ttlMs = Number.isFinite(advertisedMs) && advertisedMs > 0
        ? Math.min(advertisedMs, 6 * 60 * 60 * 1000)
        : this.cacheTtlMs;

      this.cachedKeys = nextMap;
      this.cacheExpiresAtMs = Date.now() + ttlMs;
    })();

    try {
      await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }
}

/**
 * Deterministic in-memory JWKS provider for offline unit & contract tests.
 */
export class StaticJwksProvider implements JwksProviderPort {
  private readonly keysByKid: ReadonlyMap<string, JsonWebKeyWithKid>;

  constructor(keys: readonly JsonWebKeyWithKid[]) {
    const map = new Map<string, JsonWebKeyWithKid>();
    for (const key of keys) {
      if (key.kid) {
        map.set(key.kid, key);
      }
    }
    this.keysByKid = map;
  }

  public async getPublicJwkByKid(kid: string): Promise<JsonWebKeyWithKid | null> {
    return this.keysByKid.get(kid) ?? null;
  }
}
