/**
 * Server-side Firebase App Check verifier for custom backend requests.
 *
 * Verification follows Firebase's custom-resource-backend contract:
 * Google App Check JWKS, RS256 signature, typ=JWT, project-scoped issuer,
 * projects/<project_number> audience, expiry and optional Firebase App ID pin.
 */

import { getServerEnv, type ServerEnvironmentMap } from './firebase-admin.ts';
import type { JsonWebKeyWithKid } from './firebase-admin.ts';

const FIREBASE_APP_CHECK_JWKS_URL = 'https://firebaseappcheck.googleapis.com/v1/jwks';
const MAX_JWKS_CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_TOKEN_LENGTH = 12_000;

export class AppCheckConfigError extends Error {
  public readonly code = 'APP_CHECK_CONFIG_MISSING' as const;
  public readonly statusCode = 503 as const;
  constructor(message: string) {
    super(message);
    this.name = 'AppCheckConfigError';
  }
}

export class AppCheckVerificationError extends Error {
  public readonly code: 'APP_CHECK_TOKEN_REQUIRED' | 'APP_CHECK_TOKEN_INVALID';
  public readonly statusCode = 401 as const;
  constructor(code: 'APP_CHECK_TOKEN_REQUIRED' | 'APP_CHECK_TOKEN_INVALID', message: string) {
    super(message);
    this.name = 'AppCheckVerificationError';
    this.code = code;
  }
}

export interface AppCheckVerificationOutcome {
  enforced: boolean;
  verified: boolean;
  tokenPresent: boolean;
  appId?: string;
}

export interface AppCheckJwksProviderPort {
  getPublicJwkByKid(kid: string): Promise<JsonWebKeyWithKid | null>;
}

export class GoogleAppCheckJwksProvider implements AppCheckJwksProviderPort {
  private keys = new Map<string, JsonWebKeyWithKid>();
  private expiresAt = 0;
  private lastUnknownKidRefreshAt = 0;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly jwksUrl = FIREBASE_APP_CHECK_JWKS_URL,
    private readonly fallbackCacheMs = 60 * 60 * 1000,
  ) {}

  public async getPublicJwkByKid(kid: string): Promise<JsonWebKeyWithKid | null> {
    if (this.inFlight) await this.inFlight;
    const now = Date.now();
    if (now >= this.expiresAt) {
      await this.refresh();
    } else if (!this.keys.has(kid) && now - this.lastUnknownKidRefreshAt >= 60_000) {
      // Refresh once per minute for unknown KIDs (key rotation) to avoid attacker-driven
      // unbounded JWKS fetches with random kid values.
      this.lastUnknownKidRefreshAt = now;
      await this.refresh();
    }
    return this.keys.get(kid) ?? null;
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
        throw new Error(`APP_CHECK_JWKS_FETCH_FAILED: HTTP ${response.status}.`);
      }
      const body = (await response.json()) as { keys?: JsonWebKeyWithKid[] };
      if (!body || !Array.isArray(body.keys)) {
        throw new Error('APP_CHECK_JWKS_INVALID: missing keys array.');
      }

      const next = new Map<string, JsonWebKeyWithKid>();
      for (const key of body.keys) {
        if (key && typeof key.kid === 'string' && key.kid.length > 0) {
          next.set(key.kid, key);
        }
      }
      if (next.size === 0) throw new Error('APP_CHECK_JWKS_EMPTY: no usable verification keys.');

      const cacheControl = response.headers.get('cache-control') ?? '';
      const maxAgeMatch = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl);
      const advertisedMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : this.fallbackCacheMs;
      const safeTtl = Number.isFinite(advertisedMs) && advertisedMs > 0
        ? Math.min(advertisedMs, MAX_JWKS_CACHE_MS)
        : this.fallbackCacheMs;

      this.keys = next;
      this.expiresAt = Date.now() + safeTtl;
    })();
    try {
      await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }
}

export class StaticAppCheckJwksProvider implements AppCheckJwksProviderPort {
  private readonly byKid: ReadonlyMap<string, JsonWebKeyWithKid>;
  constructor(keys: readonly JsonWebKeyWithKid[]) {
    const map = new Map<string, JsonWebKeyWithKid>();
    for (const key of keys) {
      if (key.kid) map.set(key.kid, key);
    }
    this.byKid = map;
  }
  public async getPublicJwkByKid(kid: string): Promise<JsonWebKeyWithKid | null> {
    return this.byKid.get(kid) ?? null;
  }
}

export interface VerifyAppCheckOptions {
  env?: ServerEnvironmentMap;
  jwksProvider?: AppCheckJwksProviderPort;
  now?: Date;
  clockSkewSeconds?: number;
}

const defaultJwksProvider = new GoogleAppCheckJwksProvider();

function decodeSegment(segment: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new AppCheckVerificationError('APP_CHECK_TOKEN_INVALID', 'Malformed App Check JWT segment.');
  }
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  let jsonText: string;
  try {
    jsonText = new TextDecoder('utf-8', { fatal: true })
      .decode(Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0)));
  } catch {
    throw new AppCheckVerificationError('APP_CHECK_TOKEN_INVALID', 'App Check JWT segment is not valid base64url.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new AppCheckVerificationError('APP_CHECK_TOKEN_INVALID', 'App Check JWT segment is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppCheckVerificationError('APP_CHECK_TOKEN_INVALID', 'App Check JWT segment must be an object.');
  }
  return parsed as Record<string, unknown>;
}

function decodeSignature(segment: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new AppCheckVerificationError('APP_CHECK_TOKEN_INVALID', 'App Check JWT signature is malformed.');
  }
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  try {
    return Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0));
  } catch {
    throw new AppCheckVerificationError('APP_CHECK_TOKEN_INVALID', 'App Check JWT signature cannot be decoded.');
  }
}

function invalidToken(): never {
  throw new AppCheckVerificationError(
    'APP_CHECK_TOKEN_INVALID',
    'Firebase App Check token verification failed.',
  );
}

export async function verifyAppCheckHeader(
  appCheckHeader: string | undefined | null,
  overrideEnvOrOptions?: ServerEnvironmentMap | VerifyAppCheckOptions,
): Promise<AppCheckVerificationOutcome> {
  const options: VerifyAppCheckOptions = overrideEnvOrOptions
    && ('env' in overrideEnvOrOptions || 'jwksProvider' in overrideEnvOrOptions
      || 'now' in overrideEnvOrOptions || 'clockSkewSeconds' in overrideEnvOrOptions)
    ? overrideEnvOrOptions as VerifyAppCheckOptions
    : { env: overrideEnvOrOptions as ServerEnvironmentMap | undefined };

  const env = getServerEnv(options.env);
  const enforced = (env.FIREBASE_APP_CHECK_ENFORCED ?? '').trim().toLowerCase() === 'true';
  const token = (appCheckHeader ?? '').trim();
  const tokenPresent = token.length > 0;

  if (!enforced) {
    return { enforced: false, verified: false, tokenPresent };
  }
  if (!tokenPresent) {
    throw new AppCheckVerificationError(
      'APP_CHECK_TOKEN_REQUIRED',
      'X-Firebase-AppCheck is required while App Check enforcement is active.',
    );
  }
  if (token.length > MAX_TOKEN_LENGTH) invalidToken();

  const projectNumber = (env.FIREBASE_PROJECT_NUMBER ?? '').trim();
  const expectedAppId = (env.FIREBASE_APP_ID ?? '').trim();
  if (!/^\d{6,20}$/.test(projectNumber)) {
    throw new AppCheckConfigError('FIREBASE_PROJECT_NUMBER must be configured before App Check enforcement is enabled.');
  }
  if (!expectedAppId || expectedAppId.length > 200) {
    throw new AppCheckConfigError('FIREBASE_APP_ID must be configured before App Check enforcement is enabled.');
  }

  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) invalidToken();

  const header = decodeSegment(parts[0]);
  const payload = decodeSegment(parts[1]);
  const signature = decodeSignature(parts[2]);

  if (header.alg !== 'RS256' || header.typ !== 'JWT'
    || typeof header.kid !== 'string' || !header.kid.trim()) invalidToken();

  let jwk: JsonWebKeyWithKid | null;
  try {
    jwk = await (options.jwksProvider ?? defaultJwksProvider).getPublicJwkByKid(header.kid);
  } catch {
    // A verifier outage must fail closed. It is not a client-token error.
    throw new AppCheckConfigError('Unable to load Firebase App Check verification keys.');
  }
  if (!jwk || jwk.kty !== 'RSA' || (jwk.use && jwk.use !== 'sig')
    || (jwk.alg && jwk.alg !== 'RS256')) invalidToken();

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    );
    const valid = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      signature as unknown as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`) as unknown as BufferSource,
    );
    if (!valid) invalidToken();
  } catch (error) {
    if (error instanceof AppCheckVerificationError) throw error;
    invalidToken();
  }

  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const skew = options.clockSkewSeconds ?? 60;
  const issuer = `https://firebaseappcheck.googleapis.com/${projectNumber}`;
  const audience = payload.aud;
  const issuedAt = payload.iat;

  // Firebase's custom-backend verification contract requires exp but does not require iat.
  // Validate iat when present without rejecting otherwise valid provider-issued tokens.
  if (issuedAt !== undefined && (
    typeof issuedAt !== 'number'
    || !Number.isFinite(issuedAt)
    || issuedAt <= 0
    || issuedAt > nowSeconds + skew
  )) invalidToken();

  if (payload.iss !== issuer
    || !Array.isArray(audience)
    || !audience.every((value) => typeof value === 'string')
    || !audience.includes(`projects/${projectNumber}`)
    || typeof payload.sub !== 'string'
    || payload.sub.trim().length === 0
    || typeof payload.exp !== 'number'
    || !Number.isFinite(payload.exp)
    || payload.exp <= nowSeconds
    || (typeof issuedAt === 'number' && payload.exp <= issuedAt)) invalidToken();

  if (payload.sub !== expectedAppId) invalidToken();

  return {
    enforced: true,
    verified: true,
    tokenPresent: true,
    appId: payload.sub,
  };
}
