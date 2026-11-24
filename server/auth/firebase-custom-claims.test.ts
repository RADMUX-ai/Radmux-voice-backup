import {
  FirebaseCustomClaimsConfigError,
  FirebaseCustomClaimsProvisioningError,
  GoogleFirebaseCustomClaimsProvisioner,
} from './firebase-custom-claims.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FIREBASE_CLAIMS_TEST_FAILED: ${message}`);
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(globalThis.atob(padded), (char) => char.charCodeAt(0));
}

function decodeJson(segment: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(fromBase64Url(segment))) as Record<string, unknown>;
}

async function expectError<T extends Error>(
  operation: () => Promise<unknown>,
  type: new (...args: never[]) => T,
): Promise<T> {
  try {
    await operation();
  } catch (error) {
    assert(error instanceof type, `expected ${type.name}`);
    return error as T;
  }
  throw new Error(`FIREBASE_CLAIMS_TEST_FAILED: expected ${type.name}`);
}

async function run(): Promise<void> {
  const originalFetch = globalThis.fetch;
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const privateDer = new Uint8Array(await globalThis.crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const privateKey = `-----BEGIN PRIVATE KEY-----\n${base64(privateDer)}\n-----END PRIVATE KEY-----`;
  const env = {
    FIREBASE_PROJECT_ID: 'gen-lang-client-0822250250',
    FIREBASE_CLIENT_EMAIL: 'test-project-admin@test-project.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: privateKey,
  };
  const calls: Array<{ url: string; method: string; headers: Headers; body: string }> = [];
  let oauthCalls = 0;
  let lookupCalls = 0;
  let updateCalls = 0;
  let returnWrongLocalId = false;
  let currentCustomAttributes: string | undefined = JSON.stringify({
    billing_tier: 'gold',
    external_service_access: true,
  });

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, method, headers, body });

    if (url === 'https://oauth2.googleapis.com/token') {
      oauthCalls += 1;
      return new Response(JSON.stringify({
        access_token: 'test-service-access-token',
        expires_in: 3600,
        token_type: 'Bearer',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url === 'https://identitytoolkit.googleapis.com/v1/projects/gen-lang-client-0822250250/accounts:lookup') {
      lookupCalls += 1;
      assert(headers.get('authorization') === 'Bearer test-service-access-token', 'account lookup uses OAuth bearer');
      const payload = JSON.parse(body) as Record<string, unknown>;
      assert(JSON.stringify(payload.localId) === JSON.stringify(['opaque-firebase-uid-01']), 'lookup is scoped to the verified Firebase UID');
      assert(!('targetProjectId' in payload), 'project ID is carried only in the endpoint path');
      return new Response(JSON.stringify({
        users: [{
          localId: 'opaque-firebase-uid-01',
          customAttributes: currentCustomAttributes,
        }],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === 'https://identitytoolkit.googleapis.com/v1/projects/gen-lang-client-0822250250/accounts:update') {
      updateCalls += 1;
      assert(headers.get('authorization') === 'Bearer test-service-access-token', 'Identity Toolkit update uses OAuth bearer');
      const payload = JSON.parse(body) as Record<string, unknown>;
      assert(payload.localId === 'opaque-firebase-uid-01', 'opaque UID passed as localId');
      assert(!('targetProjectId' in payload), 'project ID is carried only in the endpoint path');
      assert(Object.keys(payload).sort().join(',') === 'customAttributes,localId', 'admin payload contains only supported fields');
      assert(typeof payload.customAttributes === 'string', 'merged custom claim JSON is serialized');
      const merged = JSON.parse(payload.customAttributes) as Record<string, unknown>;
      assert(merged.role === 'authenticated', 'generic authenticated bridge claim is added');
      assert(merged.billing_tier === 'gold', 'pre-existing billing claim is preserved');
      assert(merged.external_service_access === true, 'pre-existing external service claim is preserved');
      currentCustomAttributes = payload.customAttributes;
      return new Response(JSON.stringify({ localId: returnWrongLocalId ? 'unexpected-uid' : payload.localId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('unexpected route', { status: 500 });
  };

  try {
    const provisioner = new GoogleFirebaseCustomClaimsProvisioner(env);
    await provisioner.ensureSupabaseBridgeClaim('opaque-firebase-uid-01');
    await provisioner.ensureSupabaseBridgeClaim('opaque-firebase-uid-01');

    assert(oauthCalls === 1, 'service account access token cached between requests');
    assert(lookupCalls === 2, 'existing developer claims are read before each provisioning attempt');
    assert(updateCalls === 1, 'second attempt is idempotent because the bridge claim already exists');

    const lookupCall = calls.find((call) => call.url === 'https://identitytoolkit.googleapis.com/v1/projects/gen-lang-client-0822250250/accounts:lookup');
    assert(Boolean(lookupCall), 'project-scoped Identity Toolkit account lookup endpoint is used');
    const identityToolkitCall = calls.find((call) => call.url === 'https://identitytoolkit.googleapis.com/v1/projects/gen-lang-client-0822250250/accounts:update');
    assert(Boolean(identityToolkitCall), 'project-scoped Identity Toolkit update endpoint is used');
    const oauthRequest = calls.find((call) => call.url === 'https://oauth2.googleapis.com/token');
    assert(Boolean(oauthRequest), 'OAuth token exchange was issued');
    const oauthBody = new URLSearchParams(oauthRequest!.body);
    assert(oauthBody.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'JWT bearer grant used');
    const assertion = oauthBody.get('assertion');
    assert(Boolean(assertion), 'signed service account assertion included');
    const parts = assertion!.split('.');
    assert(parts.length === 3, 'service account assertion is a compact JWT');
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    assert(header.alg === 'RS256' && header.typ === 'JWT', 'service assertion uses RS256 JWT');
    assert(claims.iss === env.FIREBASE_CLIENT_EMAIL, 'assertion issuer is the service account');
    assert(claims.aud === 'https://oauth2.googleapis.com/token', 'assertion audience is Google OAuth');
    assert(claims.scope === 'https://www.googleapis.com/auth/identitytoolkit', 'least-purpose Identity Toolkit scope used');
    const validSignature = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      pair.publicKey,
      fromBase64Url(parts[2]) as unknown as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`) as unknown as BufferSource,
    );
    assert(validSignature, 'service-account assertion signature validates against test public key');
    assert(!calls.some((call) => call.body.includes(privateKey)), 'private key is never sent in request body');

    currentCustomAttributes = JSON.stringify({ role: 'tenant_owner', billing_tier: 'gold' });
    const updatesBeforeConflict = updateCalls;
    await expectError(
      () => provisioner.ensureSupabaseBridgeClaim('opaque-firebase-uid-01'),
      FirebaseCustomClaimsProvisioningError,
    );
    assert(updateCalls === updatesBeforeConflict, 'conflicting role claim aborts before update');

    currentCustomAttributes = '{not-json';
    await expectError(
      () => provisioner.ensureSupabaseBridgeClaim('opaque-firebase-uid-01'),
      FirebaseCustomClaimsProvisioningError,
    );
    assert(updateCalls === updatesBeforeConflict, 'malformed existing claims are never overwritten');

    currentCustomAttributes = JSON.stringify({ large_other_claim: 'x'.repeat(1100) });
    await expectError(
      () => provisioner.ensureSupabaseBridgeClaim('opaque-firebase-uid-01'),
      FirebaseCustomClaimsProvisioningError,
    );
    assert(updateCalls === updatesBeforeConflict, 'oversized merged claims are not sent');

    currentCustomAttributes = JSON.stringify({ billing_tier: 'gold' });
    returnWrongLocalId = true;
    await expectError(
      () => provisioner.ensureSupabaseBridgeClaim('opaque-firebase-uid-01'),
      FirebaseCustomClaimsProvisioningError,
    );
    returnWrongLocalId = false;

    const missingConfig = new GoogleFirebaseCustomClaimsProvisioner({
      FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID,
    });
    await expectError(
      () => missingConfig.ensureSupabaseBridgeClaim('opaque-firebase-uid-01'),
      FirebaseCustomClaimsConfigError,
    );

    const invalidUid = await expectError(
      () => provisioner.ensureSupabaseBridgeClaim(''),
      FirebaseCustomClaimsProvisioningError,
    );
    assert(invalidUid.code === 'FIREBASE_CLAIMS_PROVISIONING_FAILED', 'invalid UID fails closed');

    // Regression: default provisioner resolves projectId from firebase-applet-config.json
    // and fails closed with FIREBASE_CLAIMS_CONFIG_MISSING (not FIREBASE_CONFIG_MISSING)
    // when FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY are absent.
    const defaultUnconfigured = new GoogleFirebaseCustomClaimsProvisioner();
    const defaultErr = await expectError(
      () => defaultUnconfigured.ensureSupabaseBridgeClaim('opaque-firebase-uid-01'),
      FirebaseCustomClaimsConfigError,
    );
    assert(
      defaultErr.code === 'FIREBASE_CLAIMS_CONFIG_MISSING',
      'default provisioner surfaces FIREBASE_CLAIMS_CONFIG_MISSING when SA credentials are missing',
    );

    console.log('PASS: Firebase Supabase bridge custom-claim provisioning (OAuth assertion, REST payload, caching, and fail-closed validation).');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void run();
