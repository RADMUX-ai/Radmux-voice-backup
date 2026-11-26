/**
 * RADMUX AI — First Owner Bootstrap & Controlled Provisioning Lifecycle Suite
 *
 * EVIDENCE CLASSIFICATION: `LOCAL_VERIFIED` (`LOCAL_CONTRACT_WITH_REAL_RS256_CRYPTO`)
 * - Uses genuine RS256 cryptographic JWT signing/verification (`verifyFirebaseIdToken`,
 *   `StaticJwksProvider`), `evaluateBootstrapRequest`, `evaluateIdentityMeRequest`,
 *   `evaluateV1ApiRequest`, and the controlled server-only `provisionInitialTenantOwner` workflow
 *   matching `docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`.
 * - NEVER uses `foundationRepo.seedMembership(...)` to simulate initial owner creation.
 * - Live Firebase Identity Toolkit + live Supabase SQL runbook execution against Staging remains
 *   `BLOCKED` until an approved Staging environment is provisioned.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  FirstOwnerProvisioningError,
  provisionInitialTenantOwner,
  type FirstOwnerProvisioningRepositoryPort,
  type PrivilegedOperatorAuthorization,
} from '../identity/first-owner-provisioning';
import {
  ARASB_DIESEL_TENANT_ID,
  ARASB_DIESEL_TENANT_SLUG,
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

const VALID_OPERATOR_AUTH: PrivilegedOperatorAuthorization = {
  mode: 'privileged_operator_runbook',
  operatorId: 'ops-dba-principal-01',
  reason: 'Controlled initial owner assignment verified out-of-band',
  firebaseUidVerifiedOutOfBand: true,
  ownerEmailVerifiedOutOfBand: true,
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

test('[Local Contract] FIRST_TENANT_OWNER_PROVISIONING_FA.md SQL runbook enforces locking, idempotency, anti-elevation, and audit logging', () => {
  const runbookSql = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md'),
    'utf-8',
  );
  assert.ok(runbookSql.includes('FOR UPDATE'), 'SQL runbook must serialize concurrent attempts via FOR UPDATE');
  assert.ok(runbookSql.includes('v_active_owner_count <> 0'), 'SQL runbook must block creating a second initial owner');
  assert.ok(runbookSql.includes("v_existing_role_name <> 'tenant_owner'"), 'SQL runbook must refuse silent role elevation');
  assert.ok(runbookSql.includes("v_existing_membership_status <> 'active'"), 'SQL runbook must refuse silent reactivation');
  assert.ok(runbookSql.includes("action = 'tenant.owner.initial_provision'"), 'SQL runbook must write idempotent audit log');
  assert.ok(runbookSql.includes("REPLACE_WITH_%"), 'SQL runbook must reject placeholder UID/email values');
});

test('[Local Contract RS256] First Owner Bootstrap Lifecycle: real RS256 auth, claim failure/retry, spoofing rejection, controlled owner provisioning, recovery, logout/re-login & foreign-tenant denial', async () => {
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
  //    Also verify interrupted bootstrap recovery (first attempt transiently fails -> retry succeeds)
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

  // 3. Refreshed token with `role: authenticated` — browser-supplied privilege spoofing rejected (403)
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

  // Cannot provision owner BEFORE bootstrap creates active app_users row
  await assert.rejects(
    () =>
      provisionInitialTenantOwner(foundationRepo, {
        tenantSlug: ARASB_DIESEL_TENANT_SLUG,
        verifiedFirebaseUid: ownerUid,
        verifiedOwnerEmail: ownerEmail,
        authorization: VALID_OPERATOR_AUTH,
      }),
    (err: unknown) =>
      err instanceof FirstOwnerProvisioningError &&
      err.code === 'OWNER_APP_USER_NOT_BOOTSTRAPPED',
  );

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

  // 5. Controlled privileged first-owner provisioning (NEVER via seedMembership or public HTTP route)
  // 5a. Reject placeholder values & missing operator authorization
  await assert.rejects(
    () =>
      provisionInitialTenantOwner(foundationRepo, {
        tenantSlug: ARASB_DIESEL_TENANT_SLUG,
        verifiedFirebaseUid: 'REPLACE_WITH_VERIFIED_FIREBASE_UID',
        verifiedOwnerEmail: ownerEmail,
        authorization: VALID_OPERATOR_AUTH,
      }),
    (err: unknown) =>
      err instanceof FirstOwnerProvisioningError && err.code === 'INVALID_PROVISIONING_INPUT',
  );

  // 5b. Interrupted execution recovery: fail during audit append after membership insert, then recover idempotently
  let failAuditOnce = true;
  const interruptingRepo: FirstOwnerProvisioningRepositoryPort = {
    findActiveTenantBySlug: (slug) => foundationRepo.findActiveTenantBySlug(slug),
    findActiveAppUserByUidAndEmail: (uid, email) =>
      foundationRepo.findActiveAppUserByUidAndEmail(uid, email),
    findCanonicalSystemRoleForTenant: (tenantId, role) =>
      foundationRepo.findCanonicalSystemRoleForTenant(tenantId, role),
    listTenantMembershipsWithRoles: (tenantId) =>
      foundationRepo.listTenantMembershipsWithRoles(tenantId),
    insertInitialOwnerMembership: (args) => foundationRepo.insertInitialOwnerMembership(args),
    hasInitialOwnerProvisionAuditLog: (tenantId, membershipId) =>
      foundationRepo.hasInitialOwnerProvisionAuditLog(tenantId, membershipId),
    withTenantProvisioningLock: (slug, fn) => foundationRepo.withTenantProvisioningLock(slug, fn),
    appendAuditLog: async (entry) => {
      if (failAuditOnce) {
        failAuditOnce = false;
        throw new Error('SIMULATED_CRASH_BEFORE_AUDIT_COMMIT');
      }
      return foundationRepo.appendAuditLog(entry);
    },
  };

  await assert.rejects(
    () =>
      provisionInitialTenantOwner(interruptingRepo, {
        tenantSlug: ARASB_DIESEL_TENANT_SLUG,
        verifiedFirebaseUid: ownerUid,
        verifiedOwnerEmail: ownerEmail,
        authorization: VALID_OPERATOR_AUTH,
      }),
    /SIMULATED_CRASH_BEFORE_AUDIT_COMMIT/,
  );

  // Retry recovers idempotently: reuses inserted membership & writes the missing immutable audit log
  const recoveredProvision = await provisionInitialTenantOwner(interruptingRepo, {
    tenantSlug: ARASB_DIESEL_TENANT_SLUG,
    verifiedFirebaseUid: ownerUid,
    verifiedOwnerEmail: ownerEmail,
    authorization: VALID_OPERATOR_AUTH,
  });
  assert.equal(recoveredProvision.tenantId, ARASB_DIESEL_TENANT_ID);
  assert.equal(recoveredProvision.appUserId, firstPayload.user.id);
  assert.equal(recoveredProvision.created, false);
  assert.equal(recoveredProvision.auditRecorded, true);

  // Second idempotent replay creates neither a duplicate membership nor a duplicate audit entry
  const idempotentReplay = await provisionInitialTenantOwner(foundationRepo, {
    tenantSlug: ARASB_DIESEL_TENANT_SLUG,
    verifiedFirebaseUid: ownerUid,
    verifiedOwnerEmail: ownerEmail,
    authorization: VALID_OPERATOR_AUTH,
  });
  assert.equal(idempotentReplay.created, false);
  assert.equal(idempotentReplay.auditRecorded, true);
  assert.equal(idempotentReplay.membershipId, recoveredProvision.membershipId);
  const ownerAuditLogs = foundationRepo
    .getAuditLogs()
    .filter((entry) => entry.action === 'tenant.owner.initial_provision');
  assert.equal(ownerAuditLogs.length, 1);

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

  // 7. Session recovery: repeated bootstrap restores exact tenant owner context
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


test('[Local API Contract] First-owner endpoint requires independent operator authorization and a verified Firebase identity', async () => {
  const foundationRepo = new InMemoryFoundationRepository();
  const ownerA = await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'firebase-owner-api-uid-a',
    email: 'owner-api-a@arasbdiesel.com',
    displayName: 'Owner API A',
  });
  const ownerB = await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'firebase-owner-api-uid-b',
    email: 'owner-api-b@arasbdiesel.com',
    displayName: 'Owner API B',
  });

  const operatorSecret = 'first-owner-operator-secret-for-tests-0001';
  const env = {
    ...PROD_LIKE_ENV,
    RADMUX_FIRST_OWNER_PROVISIONING_SECRET: operatorSecret,
  };
  let selectedIdentity: 'a' | 'b' = 'a';
  let emailVerified = true;
  const verifyToken: typeof verifyFirebaseIdToken = async (_token, options) => {
    assert.equal(options?.requireAuthenticatedRoleClaim, true);
    const user = selectedIdentity === 'a' ? ownerA.user : ownerB.user;
    return {
      sub: user.firebase_uid,
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      email: user.email ?? undefined,
      email_verified: emailVerified,
      role: 'authenticated',
    };
  };

  const request = (token: string, secret?: string) => ({
    method: 'POST',
    url: '/api/v1/internal/identity/provision-first-owner',
    headers: {
      authorization: `Bearer ${token}`,
      ...(secret ? { 'x-radmux-first-owner-secret': secret } : {}),
    },
    body: {
      tenantSlug: ARASB_DIESEL_TENANT_SLUG,
      operatorId: 'radmux-platform-operator',
      reason: 'One-time initial owner activation for the existing business tenant',
    },
  });

  const missingSecret = await evaluateV1ApiRequest(
    request('firebase-token-a'),
    { env, firstOwnerRepo: foundationRepo, verifyToken },
  );
  assert.equal(missingSecret.statusCode, 401);
  assert.equal((missingSecret.body as any).code, 'FIRST_OWNER_OPERATOR_UNAUTHORIZED');

  const wrongSecret = await evaluateV1ApiRequest(
    request('firebase-token-a', 'wrong-secret'),
    { env, firstOwnerRepo: foundationRepo, verifyToken },
  );
  assert.equal(wrongSecret.statusCode, 401);
  assert.equal((wrongSecret.body as any).code, 'FIRST_OWNER_OPERATOR_UNAUTHORIZED');

  emailVerified = false;
  const unverifiedEmail = await evaluateV1ApiRequest(
    request('firebase-token-a', operatorSecret),
    { env, firstOwnerRepo: foundationRepo, verifyToken },
  );
  assert.equal(unverifiedEmail.statusCode, 403);
  assert.equal((unverifiedEmail.body as any).code, 'VERIFIED_OWNER_EMAIL_REQUIRED');
  emailVerified = true;

  const provisioned = await evaluateV1ApiRequest(
    request('firebase-token-a', operatorSecret),
    { env, firstOwnerRepo: foundationRepo, verifyToken },
  );
  assert.equal(provisioned.statusCode, 201);
  assert.equal((provisioned.body as any).ok, true);
  assert.equal((provisioned.body as any).result.provisioningMethod, 'privileged_operator_api');

  const ownerMemberships = await foundationRepo.listTenantMembershipsWithRoles(ARASB_DIESEL_TENANT_ID);
  assert.equal(ownerMemberships.length, 1);
  assert.equal(ownerMemberships[0].membership.app_user_id, ownerA.user.id);
  assert.equal(ownerMemberships[0].roleName, 'tenant_owner');
  assert.equal(ownerMemberships[0].membership.status, 'active');
  assert.equal(
    foundationRepo.getAuditLogs().filter((entry) => entry.action === 'tenant.owner.initial_provision').length,
    1,
  );

  const replay = await evaluateV1ApiRequest(
    request('firebase-token-a', operatorSecret),
    { env, firstOwnerRepo: foundationRepo, verifyToken },
  );
  assert.equal(replay.statusCode, 200);
  assert.equal((replay.body as any).result.created, false);
  assert.equal(
    foundationRepo.getAuditLogs().filter((entry) => entry.action === 'tenant.owner.initial_provision').length,
    1,
  );

  selectedIdentity = 'b';
  const secondOwner = await evaluateV1ApiRequest(
    request('firebase-token-b', operatorSecret),
    { env, firstOwnerRepo: foundationRepo, verifyToken },
  );
  assert.equal(secondOwner.statusCode, 409);
  assert.equal((secondOwner.body as any).code, 'TENANT_ALREADY_HAS_ACTIVE_OWNER');
  assert.equal((await foundationRepo.listTenantMembershipsWithRoles(ARASB_DIESEL_TENANT_ID)).length, 1);
});

test('[Production-like API Contract] allowlisted verified Firebase owner claims the pre-seeded tenant through business onboarding without creating a duplicate tenant', async () => {
  const foundationRepo = new InMemoryFoundationRepository();
  const ownerUid = 'firebase-radmux-first-owner-uid';
  const ownerEmail = 'radmuxai@gmail.com';
  const otherUid = 'firebase-other-first-owner-candidate';
  const operatorSecret = 'radmux-first-owner-server-only-test-secret-0001';
  const env = {
    ...PROD_LIKE_ENV,
    RADMUX_FIRST_OWNER_TENANT_SLUG: ARASB_DIESEL_TENANT_SLUG,
    RADMUX_FIRST_OWNER_EMAIL: ownerEmail,
    RADMUX_FIRST_OWNER_PROVISIONING_SECRET: operatorSecret,
  };

  let selected: 'owner' | 'other' = 'owner';
  let emailVerified = true;
  const verifyToken: typeof verifyFirebaseIdToken = async (token) => {
    const identity = selected === 'owner'
      ? { sub: ownerUid, email: ownerEmail, name: 'Radmehr' }
      : { sub: otherUid, email: 'other@example.com', name: 'Other User' };
    assert.equal(token, selected === 'owner' ? 'owner-firebase-token' : 'other-firebase-token');
    return {
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      auth_time: Math.floor(Date.now() / 1000),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: identity.sub,
      user_id: identity.sub,
      email: identity.email,
      email_verified: emailVerified,
      name: identity.name,
      role: 'authenticated',
      firebase: { sign_in_provider: 'google.com' },
    };
  };

  const request = (token: string) => ({
    method: 'POST',
    url: '/api/v1/onboarding/register-business',
    headers: { authorization: `Bearer ${token}` },
    body: {
      ownerFullName: 'Radmehr',
      companyName: 'Arasb Diesel',
      tenantSlug: ARASB_DIESEL_TENANT_SLUG,
      termsAccepted: true,
      customerPortalRegistrationEnabled: false,
      idempotencyKey: 'preseeded-first-owner-claim-test',
    },
  });

  selected = 'other';
  selected = 'other';
  const unauthorizedEmail = await evaluateV1ApiRequest(
    request('other-firebase-token'),
    {
      env,
      repo: new InMemoryV1DomainRepository(),
      foundationRepo,
      firstOwnerRepo: foundationRepo,
      verifyToken,
    },
  );
  assert.equal(unauthorizedEmail.statusCode, 403);
  assert.equal((unauthorizedEmail.body as any).code, 'FIRST_OWNER_EMAIL_NOT_ALLOWED');
  assert.equal((await foundationRepo.findAppUserByFirebaseUid(otherUid)), null);

  selected = 'owner';
  emailVerified = false;
  const unverifiedOwner = await evaluateV1ApiRequest(
    request('owner-firebase-token'),
    {
      env,
      repo: new InMemoryV1DomainRepository(),
      foundationRepo,
      firstOwnerRepo: foundationRepo,
      verifyToken,
    },
  );
  assert.equal(unverifiedOwner.statusCode, 403);
  assert.equal((unverifiedOwner.body as any).error?.code, 'EMAIL_VERIFICATION_REQUIRED');
  assert.equal((await foundationRepo.findAppUserByFirebaseUid(ownerUid)), null);

  emailVerified = true;
  const provisioned = await evaluateV1ApiRequest(
    request('owner-firebase-token'),
    {
      env,
      repo: new InMemoryV1DomainRepository(),
      foundationRepo,
      firstOwnerRepo: foundationRepo,
      verifyToken,
    },
  );
  assert.equal(provisioned.statusCode, 201);
  assert.equal((provisioned.body as any).ok, true);
  assert.equal((provisioned.body as any).result.tenant.id, ARASB_DIESEL_TENANT_ID);
  assert.equal((provisioned.body as any).result.tenant.slug, ARASB_DIESEL_TENANT_SLUG);
  assert.equal((provisioned.body as any).result.ownerMembership.email, ownerEmail);
  assert.equal((provisioned.body as any).result.ownerMembership.roleName, 'tenant_owner');

  const bootstrapped = await foundationRepo.findAppUserByFirebaseUid(ownerUid);
  assert.ok(bootstrapped);
  assert.equal(bootstrapped.email, ownerEmail);

  const memberships = await foundationRepo.listTenantMembershipsWithRoles(ARASB_DIESEL_TENANT_ID);
  assert.equal(memberships.length, 1);
  assert.equal(memberships[0].membership.app_user_id, bootstrapped.id);
  assert.equal(memberships[0].roleName, 'tenant_owner');
  assert.equal(memberships[0].membership.status, 'active');
  assert.equal(
    foundationRepo.getAuditLogs().filter((entry) => entry.action === 'tenant.owner.initial_provision').length,
    1,
  );

  const replay = await evaluateV1ApiRequest(
    request('owner-firebase-token'),
    {
      env,
      repo: new InMemoryV1DomainRepository(),
      foundationRepo,
      firstOwnerRepo: foundationRepo,
      verifyToken,
    },
  );
  assert.equal(replay.statusCode, 200);
  assert.equal((replay.body as any).result.idempotentReplay, true);
  assert.equal((await foundationRepo.listTenantMembershipsWithRoles(ARASB_DIESEL_TENANT_ID)).length, 1);
  assert.equal(
    foundationRepo.getAuditLogs().filter((entry) => entry.action === 'tenant.owner.initial_provision').length,
    1,
  );
});

test('[Local Contract] Controlled first-owner provisioning is concurrency-safe and blocks silent elevation or second owner', async () => {
  const foundationRepo = new InMemoryFoundationRepository();

  // Bootstrap two competing candidate users
  const userA = await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'candidate-owner-uid-a',
    email: 'owner-a@arasbdiesel.com',
    displayName: 'Owner A',
  });
  const userB = await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'candidate-owner-uid-b',
    email: 'owner-b@arasbdiesel.com',
    displayName: 'Owner B',
  });

  // Concurrent race on the same tenant: exactly ONE wins, the second MUST fail closed
  const results = await Promise.allSettled([
    provisionInitialTenantOwner(foundationRepo, {
      tenantSlug: ARASB_DIESEL_TENANT_SLUG,
      verifiedFirebaseUid: userA.user.firebase_uid,
      verifiedOwnerEmail: 'owner-a@arasbdiesel.com',
      authorization: VALID_OPERATOR_AUTH,
    }),
    provisionInitialTenantOwner(foundationRepo, {
      tenantSlug: ARASB_DIESEL_TENANT_SLUG,
      verifiedFirebaseUid: userB.user.firebase_uid,
      verifiedOwnerEmail: 'owner-b@arasbdiesel.com',
      authorization: VALID_OPERATOR_AUTH,
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'Exactly one concurrent initial owner request may succeed');
  assert.equal(rejected.length, 1, 'Second concurrent initial owner request must be rejected');
  assert.ok(rejected[0].reason instanceof FirstOwnerProvisioningError);
  assert.equal(rejected[0].reason.code, 'TENANT_ALREADY_HAS_ACTIVE_OWNER');

  // Verify non-owner silent elevation is strictly blocked on a separate fresh tenant
  const repoElevation = new InMemoryFoundationRepository();
  const agentUser = await repoElevation.upsertAppUserOnBootstrap({
    firebaseUid: 'existing-support-agent-uid',
    email: 'agent@arasbdiesel.com',
    displayName: 'Support Agent',
  });
  // Insert non-owner membership directly to test anti-elevation guard
  await repoElevation.insertInitialOwnerMembership({
    tenantId: ARASB_DIESEL_TENANT_ID,
    appUserId: agentUser.user.id,
    roleId: ARASB_SYSTEM_ROLE_IDS.support_agent,
    firebaseUid: agentUser.user.firebase_uid,
    normalizedEmail: 'agent@arasbdiesel.com',
    operatorId: 'operator-test',
    reason: 'seed a non-owner membership for the anti-elevation guard test',
    nowIso: '2026-11-21T10:00:00.000Z',
  });

  await assert.rejects(
    () =>
      provisionInitialTenantOwner(repoElevation, {
        tenantSlug: ARASB_DIESEL_TENANT_SLUG,
        verifiedFirebaseUid: 'existing-support-agent-uid',
        verifiedOwnerEmail: 'agent@arasbdiesel.com',
        authorization: VALID_OPERATOR_AUTH,
      }),
    (err: unknown) =>
      err instanceof FirstOwnerProvisioningError &&
      (err.code === 'EXISTING_NON_OWNER_MEMBERSHIP' ||
        err.code === 'TENANT_OWNER_STATE_INCONSISTENT'),
  );
});
