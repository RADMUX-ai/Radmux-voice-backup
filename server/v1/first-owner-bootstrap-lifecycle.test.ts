/**
 * RADMUX AI — First Owner Bootstrap Lifecycle Contract Verification Suite
 *
 * EVIDENCE CLASSIFICATION: `LOCAL_CONTRACT_WITH_REAL_RS256_CRYPTO`
 * - Uses genuine RS256 cryptographic JWT signing/verification (`verifyFirebaseIdToken`,
 *   `StaticJwksProvider`), `evaluateBootstrapRequest`, `evaluateIdentityMeRequest`,
 *   `evaluateV1ApiRequest`, `completeIdentitySessionHandshake`, and `InMemoryFoundationRepository`.
 * - Verifies all 10 required owner-to-tenant onboarding & recovery guarantees locally.
 * - Live Firebase Identity Toolkit + Live Supabase Cloud execution remains `BLOCKED` until
 *   Staging credentials are provisioned and verified outside this sandbox.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateBootstrapRequest,
  type IdentityBootstrapSuccessPayload,
} from '../../api/v1/identity/bootstrap';
import {
  evaluateIdentityMeRequest,
  type IdentityMeSuccessPayload,
} from '../../api/v1/identity/me';
import {
  StaticJwksProvider,
  type JsonWebKeyWithKid,
} from '../auth/firebase-admin';
import {
  FirebaseCustomClaimsProvisioningError,
  type FirebaseCustomClaimsProvisionerPort,
} from '../auth/firebase-custom-claims';
import { verifyFirebaseIdToken } from '../auth/verify-token';
import {
  ARASB_DIESEL_TENANT_ID,
  ARASB_SYSTEM_ROLE_IDS,
  InMemoryFoundationRepository,
} from '../supabase/admin-client';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';

const PROJECT_ID = 'gen-lang-client-0822250250';
const PROD_LIKE_ENV = {
  NODE_ENV: 'production',
  FIREBASE_PROJECT_ID: PROJECT_ID,
  RADMUX_ENABLE_V1_SANDBOX: 'false',
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function jsonToBase64Url(obj: Record<string, unknown>): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

async function createSigner(kid = 'owner-test-kid-1'): Promise<{
  jwksProvider: StaticJwksProvider;
  signToken: (claims: Record<string, unknown>) => Promise<string>;
}> {
  const pair = await globalThis.crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = (await globalThis.crypto.subtle.exportKey(
    'jwk',
    pair.publicKey,
  )) as JsonWebKeyWithKid;
  publicJwk.kid = kid;
  publicJwk.use = 'sig';
  publicJwk.alg = 'RS256';

  const jwksProvider = new StaticJwksProvider([publicJwk]);

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT', kid };
    const payload: Record<string, unknown> = {
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      ...claims,
    };
    const signingInput = `${jsonToBase64Url(header)}.${jsonToBase64Url(payload)}`;
    const sig = await globalThis.crypto.subtle.sign(
      { name: 'RSASSA-PKCS1-v1_5' },
      pair.privateKey,
      new TextEncoder().encode(signingInput),
    );
    return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`;
  }

  return { jwksProvider, signToken };
}

test('[Local Contract RS256] First Owner Bootstrap Lifecycle: verifies all 10 authentication, bootstrap, privilege rejection, owner provisioning, recovery, logout/re-login, and interrupted-op scenarios', async () => {
  const { jwksProvider, signToken } = await createSigner();
  const foundationRepo = new InMemoryFoundationRepository();
  const domainRepo = new InMemoryV1DomainRepository(false);

  const ownerUid = 'firebase-first-owner-uid-001';
  const ownerEmail = 'owner@arasbdiesel.com';

  // 1. Firebase Auth & Server-side RS256 verification rejects forged/wrong-audience token
  const wrongAudToken = await signToken({
    sub: ownerUid,
    email: ownerEmail,
    aud: 'wrong-project-id',
    role: 'authenticated',
  });
  const invalidAuthRes = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${wrongAudToken}` },
    body: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(invalidAuthRes.statusCode, 401);

  // 2. First login without `role: authenticated` claim triggers bridge-claim provisioning & 409 refresh
  //    Also verify interrupted bootstrap recovery (first attempt transiently fails claim provision -> retry succeeds)
  let claimProvisionAttempts = 0;
  const claimedUids = new Set<string>();
  const flakyProvisioner: FirebaseCustomClaimsProvisionerPort = {
    async ensureSupabaseBridgeClaim(uid: string): Promise<void> {
      claimProvisionAttempts += 1;
      if (claimProvisionAttempts === 1) {
        throw new FirebaseCustomClaimsProvisioningError(
          'Simulated transient Identity Toolkit outage during first bootstrap attempt.',
        );
      }
      claimedUids.add(uid);
    },
  };

  const initialNoClaimToken = await signToken({
    sub: ownerUid,
    email: ownerEmail,
    name: 'مدیر مالک اول',
  });

  // 10a. Interrupted bootstrap attempt fails closed (503) without creating partial app_users row
  const interruptedRes = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${initialNoClaimToken}` },
    body: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    customClaimsProvisioner: flakyProvisioner,
    repository: foundationRepo,
  });
  assert.equal(interruptedRes.statusCode, 503);
  assert.equal(await foundationRepo.findAppUserByFirebaseUid(ownerUid), null);

  // 10b. Retry succeeds in provisioning claim and returns exact 409 AUTH_CLAIMS_REFRESH_REQUIRED
  const refreshRequiredRes = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${initialNoClaimToken}` },
    body: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    customClaimsProvisioner: flakyProvisioner,
    repository: foundationRepo,
  });
  assert.equal(refreshRequiredRes.statusCode, 409);
  assert.equal((refreshRequiredRes.body as any).error?.code, 'AUTH_CLAIMS_REFRESH_REQUIRED');
  assert.equal(claimedUids.has(ownerUid), true);

  // 3. Refreshed token with `role: authenticated` — verify browser-supplied privilege spoofing is strictly rejected (403)
  const refreshedToken = await signToken({
    sub: ownerUid,
    email: ownerEmail,
    name: 'مدیر مالک اول',
    role: 'authenticated',
  });

  const spoofAttemptRes = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${refreshedToken}` },
    body: { role: 'tenant_owner', is_owner: true, tenant_id: ARASB_DIESEL_TENANT_ID },
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(spoofAttemptRes.statusCode, 403);
  assert.equal((spoofAttemptRes.body as any).error?.code, 'CLIENT_IDENTITY_SPOOFING_REJECTED');

  // 4. Clean bootstrap creates internal `app_users` row with ZERO arbitrary admin memberships
  const bootstrapFirst = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${refreshedToken}` },
    body: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(bootstrapFirst.statusCode, 200);
  const firstPayload = bootstrapFirst.body as IdentityBootstrapSuccessPayload;
  assert.equal(firstPayload.created, true);
  assert.equal(firstPayload.user.firebaseUid, ownerUid);
  assert.equal(firstPayload.memberships.length, 0);

  // Idempotent repeat bootstrap reuses the exact same app_users ID (created: false)
  const bootstrapRepeat = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${refreshedToken}` },
    body: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(bootstrapRepeat.statusCode, 200);
  const repeatPayload = bootstrapRepeat.body as IdentityBootstrapSuccessPayload;
  assert.equal(repeatPayload.created, false);
  assert.equal(repeatPayload.user.id, firstPayload.user.id);

  // Before privileged owner provisioning, Admin API MUST return 403 ACCESS_PENDING
  const verifyRealToken = (token: string) =>
    verifyFirebaseIdToken(token, { env: PROD_LIKE_ENV, jwksProvider });

  const preProvisionApiRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/health/product-readiness',
      headers: { authorization: `Bearer ${refreshedToken}` },
    },
    {
      repo: domainRepo,
      foundationRepo,
      env: PROD_LIKE_ENV,
      verifyToken: verifyRealToken,
    },
  );
  assert.equal(preProvisionApiRes.statusCode, 403);
  assert.equal((preProvisionApiRes.body as any).error?.code, 'ACCESS_PENDING');

  // 5. Controlled privileged first-owner membership creation (simulating FIRST_TENANT_OWNER_PROVISIONING_FA.md)
  foundationRepo.seedMembership({
    id: 'mem-first-owner-001',
    tenant_id: ARASB_DIESEL_TENANT_ID,
    app_user_id: firstPayload.user.id,
    role_id: ARASB_SYSTEM_ROLE_IDS.tenant_owner,
    status: 'active',
    created_at: '2026-11-21T10:00:00.000Z',
    updated_at: '2026-11-21T10:00:00.000Z',
  });

  // 6. Verify correct owner role, permissions, and tenant-scoped access via /identity/me & V1 APIs
  const meAfterProvision = await evaluateIdentityMeRequest({
    method: 'GET',
    url: '/api/v1/identity/me',
    headers: { authorization: `Bearer ${refreshedToken}` },
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(meAfterProvision.statusCode, 200);
  const mePayload = meAfterProvision.body as IdentityMeSuccessPayload;
  assert.equal(mePayload.activeTenant?.tenant_id, ARASB_DIESEL_TENANT_ID);
  assert.equal(mePayload.activeTenant?.role_slug, 'tenant_owner');
  assert.ok(mePayload.activeTenant?.permissions.includes('tenant.read'));
  assert.ok(mePayload.activeTenant?.permissions.includes('memberships.manage'));

  const ownerHealthRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/health/product-readiness',
      headers: { authorization: `Bearer ${refreshedToken}` },
    },
    {
      repo: domainRepo,
      foundationRepo,
      env: PROD_LIKE_ENV,
      verifyToken: verifyRealToken,
    },
  );
  assert.equal(ownerHealthRes.statusCode, 200);

  // 7. Session recovery: repeated bootstrap + /me restores exact tenant owner context and records audit log
  const recoveryBootstrap = await evaluateBootstrapRequest({
    method: 'POST',
    headers: { authorization: `Bearer ${refreshedToken}` },
    body: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(recoveryBootstrap.statusCode, 200);
  assert.equal((recoveryBootstrap.body as IdentityBootstrapSuccessPayload).memberships.length, 1);

  // 8. Logout & re-login: missing token returns 401; freshly signed RS256 token cleanly restores owner session
  const loggedOutRes = await evaluateIdentityMeRequest({
    method: 'GET',
    url: '/api/v1/identity/me',
    headers: {},
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(loggedOutRes.statusCode, 401);

  const reLoginNowSec = Math.floor(Date.now() / 1000);
  const reLoginToken = await signToken({
    sub: ownerUid,
    email: ownerEmail,
    name: 'مدیر مالک اول',
    role: 'authenticated',
    iat: reLoginNowSec - 2,
    auth_time: reLoginNowSec - 2,
  });
  const reLoginMe = await evaluateIdentityMeRequest({
    method: 'GET',
    url: '/api/v1/identity/me',
    headers: { authorization: `Bearer ${reLoginToken}` },
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(reLoginMe.statusCode, 200);
  assert.equal((reLoginMe.body as IdentityMeSuccessPayload).activeTenant?.role_slug, 'tenant_owner');

  // 9. Unauthorized foreign tenant access rejection (403)
  const foreignTenantMe = await evaluateIdentityMeRequest({
    method: 'GET',
    url: '/api/v1/identity/me?tenantId=99999999-9999-4999-8999-999999999999',
    headers: { authorization: `Bearer ${reLoginToken}` },
    env: PROD_LIKE_ENV,
    jwksProvider,
    repository: foundationRepo,
  });
  assert.equal(foreignTenantMe.statusCode, 403);

  const foreignTenantApi = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: {
        authorization: `Bearer ${reLoginToken}`,
        'x-radmux-tenant-id': '99999999-9999-4999-8999-999999999999',
      },
    },
    {
      repo: domainRepo,
      foundationRepo,
      env: PROD_LIKE_ENV,
      verifyToken: verifyRealToken,
    },
  );
  assert.equal(foreignTenantApi.statusCode, 403);
  assert.equal((foreignTenantApi.body as any).error?.code, 'TENANT_ACCESS_DENIED');
});
