import {
  AppCheckConfigError,
  AppCheckVerificationError,
  StaticAppCheckJwksProvider,
  verifyAppCheckHeader,
} from './verify-app-check.ts';
import type { JsonWebKeyWithKid } from './firebase-admin.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`APP_CHECK_TEST_FAILED: ${message}`);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeJson(value: unknown): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function signToken(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT', kid: 'app-check-test-key' },
): Promise<string> {
  const unsigned = `${encodeJson(header)}.${encodeJson(payload)}`;
  const signature = new Uint8Array(await globalThis.crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(unsigned),
  ));
  return `${unsigned}.${toBase64Url(signature)}`;
}

async function expectCode(
  operation: () => Promise<unknown>,
  expected: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    assert((error as { code?: string }).code === expected, `expected ${expected}`);
    return;
  }
  throw new Error(`APP_CHECK_TEST_FAILED: expected rejection ${expected}`);
}

async function run(): Promise<void> {
  const projectNumber = '604584007726';
  const appId = '1:604584007726:web:2a614b9c7574b78c9927bf';
  const now = new Date('2026-11-08T12:00:00.000Z');
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const projectEnv = {
    FIREBASE_APP_CHECK_ENFORCED: 'true',
    FIREBASE_PROJECT_NUMBER: projectNumber,
    FIREBASE_APP_ID: appId,
  };

  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const exported = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicJwk: JsonWebKeyWithKid = {
    ...exported,
    kid: 'app-check-test-key',
    use: 'sig',
    alg: 'RS256',
  };
  const provider = new StaticAppCheckJwksProvider([publicJwk]);

  const validPayload = {
    iss: `https://firebaseappcheck.googleapis.com/${projectNumber}`,
    aud: [`projects/${projectNumber}`, 'projects/gen-lang-client-0822250250'],
    sub: appId,
    iat: nowSeconds - 30,
    exp: nowSeconds + 600,
  };
  const validToken = await signToken(pair.privateKey, validPayload);
  const outcome = await verifyAppCheckHeader(validToken, {
    env: projectEnv,
    jwksProvider: provider,
    now,
  });
  assert(outcome.enforced && outcome.verified && outcome.appId === appId, 'valid signed token accepted');

  const validWithoutIat = await signToken(pair.privateKey, {
    iss: `https://firebaseappcheck.googleapis.com/${projectNumber}`,
    aud: [`projects/${projectNumber}`],
    sub: appId,
    exp: nowSeconds + 600,
  });
  const noIatOutcome = await verifyAppCheckHeader(validWithoutIat, {
    env: projectEnv,
    jwksProvider: provider,
    now,
  });
  assert(noIatOutcome.verified, 'valid Firebase App Check token without optional iat is accepted');

  const futureIat = await signToken(pair.privateKey, {
    ...validPayload,
    iat: nowSeconds + 600,
  });
  await expectCode(
    () => verifyAppCheckHeader(futureIat, { env: projectEnv, jwksProvider: provider, now }),
    'APP_CHECK_TOKEN_INVALID',
  );

  await expectCode(
    () => verifyAppCheckHeader(undefined, {
      env: projectEnv,
      jwksProvider: provider,
      now,
    }),
    'APP_CHECK_TOKEN_REQUIRED',
  );

  const wrongIssuer = await signToken(pair.privateKey, {
    ...validPayload,
    iss: 'https://firebaseappcheck.googleapis.com/999999999999',
  });
  await expectCode(
    () => verifyAppCheckHeader(wrongIssuer, { env: projectEnv, jwksProvider: provider, now }),
    'APP_CHECK_TOKEN_INVALID',
  );

  const wrongAudience = await signToken(pair.privateKey, {
    ...validPayload,
    aud: ['projects/999999999999'],
  });
  await expectCode(
    () => verifyAppCheckHeader(wrongAudience, { env: projectEnv, jwksProvider: provider, now }),
    'APP_CHECK_TOKEN_INVALID',
  );

  const wrongApp = await signToken(pair.privateKey, { ...validPayload, sub: 'another-app-id' });
  await expectCode(
    () => verifyAppCheckHeader(wrongApp, { env: projectEnv, jwksProvider: provider, now }),
    'APP_CHECK_TOKEN_INVALID',
  );

  const expired = await signToken(pair.privateKey, { ...validPayload, exp: nowSeconds - 1 });
  await expectCode(
    () => verifyAppCheckHeader(expired, { env: projectEnv, jwksProvider: provider, now }),
    'APP_CHECK_TOKEN_INVALID',
  );

  await expectCode(
    () => verifyAppCheckHeader(validToken, {
      env: { FIREBASE_APP_CHECK_ENFORCED: 'true' },
      jwksProvider: provider,
      now,
    }),
    'APP_CHECK_CONFIG_MISSING',
  );

  const unenforced = await verifyAppCheckHeader(undefined, {
    env: { FIREBASE_APP_CHECK_ENFORCED: 'false' },
    jwksProvider: provider,
    now,
  });
  assert(!unenforced.enforced && !unenforced.verified, 'unenforced mode never claims token verification');

  let configError = false;
  try {
    await verifyAppCheckHeader(validToken, {
      env: { FIREBASE_APP_CHECK_ENFORCED: 'true', FIREBASE_PROJECT_NUMBER: projectNumber },
      jwksProvider: provider,
      now,
    });
  } catch (error) {
    configError = error instanceof AppCheckConfigError;
  }
  assert(configError, 'missing expected app ID fails closed as a configuration error');

  let invalidSignature = false;
  const signatureOffset = validToken.lastIndexOf('.') + 1;
  const firstSignatureChar = validToken[signatureOffset];
  const tampered = validToken.slice(0, signatureOffset)
    + (firstSignatureChar === 'A' ? 'B' : 'A')
    + validToken.slice(signatureOffset + 1);
  try {
    await verifyAppCheckHeader(tampered, { env: projectEnv, jwksProvider: provider, now });
  } catch (error) {
    invalidSignature = error instanceof AppCheckVerificationError
      && error.code === 'APP_CHECK_TOKEN_INVALID';
  }
  assert(invalidSignature, 'tampered JWT signature rejected');

  console.log('PASS: Firebase App Check cryptographic verifier (all negative and positive cases).');
}

void run();
