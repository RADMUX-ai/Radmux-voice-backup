/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Server-Side Firebase ID Token Verification & Claim Boundary Enforcement
 *
 * Enforces identical security invariants to U0-1's `public.is_expected_firebase_project()`:
 * 1. `header.alg` MUST equal `'RS256'` and `header.kid` MUST be a non-empty string.
 * 2. Cryptographic RS256 signature MUST verify against the trusted JWK for `header.kid`.
 * 3. `sub` MUST be a non-empty string (`1..128` characters) and is treated strictly as an
 *    opaque TEXT identifier — NEVER parsed, validated, or cast as a UUID.
 * 4. `iss` MUST equal `'https://securetoken.google.com/' + expectedProjectId`.
 * 5. `aud` MUST equal `expectedProjectId`.
 * 6. `exp` MUST be a finite number strictly greater than `nowSeconds` (`exp > nowSeconds`).
 * 7. `iat` MUST be a finite number not in the future (`iat <= nowSeconds + clockSkewSeconds`).
 * 8. `auth_time` (if present) MUST be a finite number (`auth_time <= nowSeconds + clockSkewSeconds`).
 * 9. If `role` claim is present, it MUST be a string (and when enforcing Supabase bridge claims,
 *    equal to `'authenticated'`). Any developer claim other than the bridge `role` is rejected,
 *    including client-injected `tenant_id` and `permissions` claims.
 */

import type { VerifiedFirebaseTokenClaims } from '../types/foundation.ts';
import {
  FirebaseAuthConfigError,
  GoogleSecureTokenJwksProvider,
  type JwksProviderPort,
  resolveFirebaseServerConfig,
  type ServerEnvironmentMap,
} from './firebase-admin.ts';

export type TokenVerificationErrorCode =
  | 'AUTH_HEADER_MISSING'
  | 'AUTH_HEADER_MALFORMED'
  | 'TOKEN_MALFORMED_JWT'
  | 'TOKEN_INVALID_ALGORITHM'
  | 'TOKEN_MISSING_KID'
  | 'TOKEN_UNKNOWN_KID'
  | 'TOKEN_SIGNATURE_INVALID'
  | 'TOKEN_INVALID_SUB'
  | 'TOKEN_INVALID_ISSUER'
  | 'TOKEN_INVALID_AUDIENCE'
  | 'TOKEN_MISSING_EXP'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_INVALID_IAT'
  | 'TOKEN_INVALID_AUTH_TIME'
  | 'TOKEN_INVALID_ROLE_CLAIM';

export class FirebaseTokenVerificationError extends Error {
  public readonly code: TokenVerificationErrorCode;
  public readonly statusCode = 401 as const;

  constructor(code: TokenVerificationErrorCode, message: string) {
    super(message);
    this.name = 'FirebaseTokenVerificationError';
    this.code = code;
  }
}

export interface VerifyFirebaseTokenOptions {
  expectedProjectId?: string;
  env?: ServerEnvironmentMap;
  jwksProvider?: JwksProviderPort;
  now?: Date;
  clockSkewSeconds?: number;
  requireAuthenticatedRoleClaim?: boolean;
}

const defaultJwksProvider = new GoogleSecureTokenJwksProvider();

/**
 * Extracts the raw Bearer token from an HTTP Authorization header.
 */
export function extractBearerToken(authorizationHeader: string | undefined | null): string {
  if (!authorizationHeader || typeof authorizationHeader !== 'string') {
    throw new FirebaseTokenVerificationError(
      'AUTH_HEADER_MISSING',
      'Missing Authorization header.',
    );
  }

  const trimmed = authorizationHeader.trim();
  const match = /^Bearer\s+([^\s]+)$/i.exec(trimmed);
  if (!match || !match[1]) {
    throw new FirebaseTokenVerificationError(
      'AUTH_HEADER_MALFORMED',
      'Authorization header must follow "Bearer <token>" format.',
    );
  }

  return match[1];
}

export function base64UrlToUint8Array(base64Url: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(base64Url)) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MALFORMED_JWT',
      'JWT segment contains invalid base64url characters.',
    );
  }
  const padded = base64Url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(base64Url.length / 4) * 4, '=');

  let binary: string;
  try {
    binary = globalThis.atob(padded);
  } catch {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MALFORMED_JWT',
      'Failed to decode base64url JWT segment.',
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtJsonSegment(segment: string): Record<string, unknown> {
  const bytes = base64UrlToUint8Array(segment);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MALFORMED_JWT',
      'JWT segment is not valid JSON.',
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MALFORMED_JWT',
      'JWT segment must decode to a JSON object.',
    );
  }
  return parsed as Record<string, unknown>;
}

/**
 * Verifies a Firebase ID Token cryptographically (RS256) and validates all security claims.
 */
export async function verifyFirebaseIdToken(
  rawToken: string,
  options: VerifyFirebaseTokenOptions = {},
): Promise<VerifiedFirebaseTokenClaims> {
  const expectedProjectId =
    options.expectedProjectId?.trim() ||
    resolveFirebaseServerConfig(options.env).projectId;

  if (!expectedProjectId) {
    throw new FirebaseAuthConfigError('Expected Firebase project ID is not configured.');
  }

  if (!rawToken || typeof rawToken !== 'string') {
    throw new FirebaseTokenVerificationError('TOKEN_MALFORMED_JWT', 'Token must be a string.');
  }

  const parts = rawToken.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MALFORMED_JWT',
      'JWT must consist of exactly three dot-separated segments.',
    );
  }

  const [headerSegment, payloadSegment, signatureSegment] = parts;
  const header = decodeJwtJsonSegment(headerSegment);
  const payload = decodeJwtJsonSegment(payloadSegment);
  const signatureBytes = base64UrlToUint8Array(signatureSegment);

  if (header.alg !== 'RS256') {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_ALGORITHM',
      `Unsupported JWT algorithm "${String(header.alg)}". Expected "RS256".`,
    );
  }

  if (typeof header.kid !== 'string' || header.kid.trim().length === 0) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MISSING_KID',
      'JWT header is missing a valid "kid" string.',
    );
  }

  const jwksProvider = options.jwksProvider ?? defaultJwksProvider;
  const jwk = await jwksProvider.getPublicJwkByKid(header.kid);
  if (!jwk) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_UNKNOWN_KID',
      `No trusted public key found for kid "${header.kid}".`,
    );
  }

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    throw new FirebaseTokenVerificationError(
      'TOKEN_SIGNATURE_INVALID',
      'Failed to import public JWK for signature verification.',
    );
  }

  const signingInputBytes = new TextEncoder().encode(`${headerSegment}.${payloadSegment}`);
  const isSignatureValid = await globalThis.crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes as unknown as BufferSource,
    signingInputBytes as unknown as BufferSource,
  );

  if (!isSignatureValid) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_SIGNATURE_INVALID',
      'JWT cryptographic signature verification failed.',
    );
  }

  // Claim 1: `sub` MUST be a non-empty opaque TEXT string (1..128 chars), NEVER cast to UUID.
  const sub = payload.sub;
  if (
    typeof sub !== 'string' ||
    sub.trim().length === 0 ||
    sub.length > 128
  ) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_SUB',
      'JWT "sub" claim must be a non-empty opaque string of 1..128 characters.',
    );
  }

  // If `user_id` or `uid` is present in payload, it must match `sub`.
  if (payload.user_id !== undefined && payload.user_id !== sub) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_SUB',
      'JWT "user_id" claim does not match "sub".',
    );
  }

  // Claim 2: `iss` MUST match `https://securetoken.google.com/<expectedProjectId>`.
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (typeof payload.iss !== 'string' || payload.iss !== expectedIssuer) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_ISSUER',
      `JWT "iss" claim mismatch. Expected "${expectedIssuer}".`,
    );
  }

  // Claim 3: `aud` MUST match `<expectedProjectId>`.
  if (typeof payload.aud !== 'string' || payload.aud !== expectedProjectId) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_AUDIENCE',
      `JWT "aud" claim mismatch. Expected "${expectedProjectId}".`,
    );
  }

  // Claim 4: `exp` MUST be a finite number strictly in the future (`exp > nowSeconds`).
  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const clockSkewSeconds = options.clockSkewSeconds ?? 30;

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_MISSING_EXP',
      'JWT "exp" claim is mandatory and must be a finite numeric Unix timestamp.',
    );
  }

  if (payload.exp <= nowSeconds) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_EXPIRED',
      'JWT has expired (exp <= now).',
    );
  }

  // Claim 5: `iat` MUST be a finite number not in the future.
  if (
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSeconds + clockSkewSeconds
  ) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_IAT',
      'JWT "iat" claim must be a valid numeric timestamp not in the future.',
    );
  }

  // Claim 6: `auth_time` (when present) MUST be a finite number not in the future.
  if (payload.auth_time !== undefined) {
    if (
      typeof payload.auth_time !== 'number' ||
      !Number.isFinite(payload.auth_time) ||
      payload.auth_time > nowSeconds + clockSkewSeconds
    ) {
      throw new FirebaseTokenVerificationError(
        'TOKEN_INVALID_AUTH_TIME',
        'JWT "auth_time" claim must be a valid numeric timestamp not in the future.',
      );
    }
  }

  // Firebase developer custom claims are deliberately restricted to the one Supabase
  // bridge claim. Firebase's documented standard ID-token claims remain allowed.
  const standardFirebaseClaims = new Set([
    'iss', 'aud', 'auth_time', 'user_id', 'sub', 'iat', 'exp',
    'email', 'email_verified', 'name', 'picture', 'phone_number',
    'firebase', 'role',
  ]);
  const unexpectedCustomClaims = Object.keys(payload).filter((key) => !standardFirebaseClaims.has(key));
  if (unexpectedCustomClaims.length > 0) {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_ROLE_CLAIM',
      'Firebase developer custom claims are restricted to the single Supabase bridge claim.',
    );
  }

  // Claim 7: `role` claim validation (for Supabase Third-Party Auth bridge).
  if (payload.role !== undefined && typeof payload.role !== 'string') {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_ROLE_CLAIM',
      'JWT "role" claim must be a string when present.',
    );
  }

  if (payload.role !== undefined && payload.role !== 'authenticated') {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_ROLE_CLAIM',
      'JWT "role" claim may only equal "authenticated" for the Supabase Third-Party Auth bridge.',
    );
  }

  if (options.requireAuthenticatedRoleClaim && payload.role !== 'authenticated') {
    throw new FirebaseTokenVerificationError(
      'TOKEN_INVALID_ROLE_CLAIM',
      'JWT "role" claim must equal "authenticated".',
    );
  }

  const firebaseMeta =
    payload.firebase && typeof payload.firebase === 'object' && !Array.isArray(payload.firebase)
      ? (payload.firebase as Record<string, unknown>)
      : undefined;

  return {
    sub,
    iss: payload.iss,
    aud: payload.aud,
    exp: payload.exp,
    iat: payload.iat,
    auth_time: typeof payload.auth_time === 'number' ? payload.auth_time : undefined,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    email_verified:
      typeof payload.email_verified === 'boolean' ? payload.email_verified : false,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    role: typeof payload.role === 'string' ? payload.role : undefined,
    sign_in_provider:
      firebaseMeta && typeof firebaseMeta.sign_in_provider === 'string'
        ? firebaseMeta.sign_in_provider
        : undefined,
  };
}
