import assert from 'node:assert/strict';
import test from 'node:test';
import {
  InMemoryFoundationRepository,
  ARASB_DIESEL_TENANT_ID,
  ARASB_SYSTEM_ROLE_IDS,
} from '../supabase/admin-client';
import type { VerifiedFirebaseTokenClaims } from '../types/foundation';
import { evaluateV1ApiRequest } from './api-router';
import { DEFAULT_SANDBOX_TENANT_ID, InMemoryV1DomainRepository } from './domain-repository';

const SANDBOX_DISABLED_ENV = {
  NODE_ENV: 'production',
  RADMUX_ENABLE_V1_SANDBOX: 'false',
};

const NON_PROD_SANDBOX_OFF_ENV = {
  NODE_ENV: 'development',
};

function makeClaims(sub: string, email: string): VerifiedFirebaseTokenClaims {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub,
    iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
    aud: 'gen-lang-client-0822250250',
    exp: now + 3600,
    iat: now - 10,
    email,
    email_verified: true,
    name: 'کاربر تست',
    role: 'authenticated',
  };
}

test('R1 Auth & Membership: rejects x-radmux-dev-sandbox and test_token_ when RADMUX_ENABLE_V1_SANDBOX is not true or in production', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const prodHeaderBypass = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: { 'x-radmux-dev-sandbox': 'true' },
    },
    { repo, env: SANDBOX_DISABLED_ENV },
  );
  assert.equal(prodHeaderBypass.statusCode, 401);
  assert.equal((prodHeaderBypass.body as any).error.code, 'UNAUTHENTICATED');

  const devNoFlagBypass = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: { 'x-radmux-dev-sandbox': 'true' },
    },
    { repo, env: NON_PROD_SANDBOX_OFF_ENV },
  );
  assert.equal(devNoFlagBypass.statusCode, 401);

  const prodTestToken = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: {
        authorization: `Bearer test_token_${ARASB_DIESEL_TENANT_ID}__tenant_owner__u1`,
      },
    },
    {
      repo,
      env: SANDBOX_DISABLED_ENV,
      verifyToken: async () => {
        throw new Error('TOKEN_MALFORMED_JWT');
      },
    },
  );
  assert.equal(prodTestToken.statusCode, 401);
  assert.equal((prodTestToken.body as any).error.code, 'INVALID_BEARER_TOKEN');
});

test('R1 Auth & Membership: returns 503 V1_STORAGE_UNAVAILABLE when Supabase env is missing and sandbox is disabled', async () => {
  const res = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: {},
    },
    { env: NON_PROD_SANDBOX_OFF_ENV },
  );
  assert.equal(res.statusCode, 503);
  assert.equal((res.body as any).error.code, 'V1_STORAGE_UNAVAILABLE');
});

test('R1 Auth & Membership: resolves real user + membership from database and rejects x-radmux-role privilege escalation', async () => {
  const foundationRepo = new InMemoryFoundationRepository();
  const repo = new InMemoryV1DomainRepository(false);

  // Create viewer user & second tenant without membership
  const { user: viewerUser } = await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'fb-viewer-uid',
    email: 'viewer@arasbdiesel.com',
    displayName: 'مشاهده‌گر سیستم',
  });
  foundationRepo.seedMembership({
    id: 'mem-viewer-test-1',
    tenant_id: ARASB_DIESEL_TENANT_ID,
    app_user_id: viewerUser.id,
    role_id: ARASB_SYSTEM_ROLE_IDS.viewer,
    status: 'active',
    created_at: '2026-11-15T00:00:00.000Z',
    updated_at: '2026-11-15T00:00:00.000Z',
  });

  // Viewer tries to escalate via spoofed x-radmux-role: tenant_owner -> ignored!
  const writeAttempt = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers',
      headers: {
        authorization: 'Bearer real.firebase.jwt',
        'x-radmux-role': 'tenant_owner',
      },
      body: { fullName: 'مشتری تست', phone: '09120001111' },
    },
    {
      repo,
      foundationRepo,
      env: SANDBOX_DISABLED_ENV,
      verifyToken: async () => makeClaims('fb-viewer-uid', 'viewer@arasbdiesel.com'),
    },
  );
  assert.equal(writeAttempt.statusCode, 403);
  assert.equal((writeAttempt.body as any).error.code, 'INSUFFICIENT_PERMISSION');

  // Viewer CAN read conversations because DB role viewer has conversations.read
  const readAttempt = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/conversations',
      headers: {
        authorization: 'Bearer real.firebase.jwt',
      },
    },
    {
      repo,
      foundationRepo,
      env: SANDBOX_DISABLED_ENV,
      verifyToken: async () => makeClaims('fb-viewer-uid', 'viewer@arasbdiesel.com'),
    },
  );
  assert.equal(readAttempt.statusCode, 200);
});

test('R1 Auth & Membership: user with zero active memberships receives 403 ACCESS_PENDING, and unassigned tenant header receives 403', async () => {
  const foundationRepo = new InMemoryFoundationRepository();
  const repo = new InMemoryV1DomainRepository(false);

  await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'fb-pending-uid',
    email: 'pending@arasbdiesel.com',
    displayName: 'کاربر جدید',
  });

  const pendingRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/dashboard/metrics',
      headers: { authorization: 'Bearer valid.jwt' },
    },
    {
      repo,
      foundationRepo,
      env: SANDBOX_DISABLED_ENV,
      verifyToken: async () => makeClaims('fb-pending-uid', 'pending@arasbdiesel.com'),
    },
  );
  assert.equal(pendingRes.statusCode, 403);
  assert.equal((pendingRes.body as any).error.code, 'ACCESS_PENDING');

  // User with membership in ARASB cannot request a foreign tenant via x-radmux-tenant-id
  const { user: agentUser } = await foundationRepo.upsertAppUserOnBootstrap({
    firebaseUid: 'fb-agent-uid',
    email: 'agent@arasbdiesel.com',
    displayName: 'کارشناس',
  });
  foundationRepo.seedMembership({
    id: 'mem-agent-test-1',
    tenant_id: ARASB_DIESEL_TENANT_ID,
    app_user_id: agentUser.id,
    role_id: ARASB_SYSTEM_ROLE_IDS.support_agent,
    status: 'active',
    created_at: '2026-11-15T00:00:00.000Z',
    updated_at: '2026-11-15T00:00:00.000Z',
  });

  const foreignTenantRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/dashboard/metrics',
      headers: {
        authorization: 'Bearer valid.jwt',
        'x-radmux-tenant-id': '99999999-9999-4999-8999-999999999999',
      },
    },
    {
      repo,
      foundationRepo,
      env: SANDBOX_DISABLED_ENV,
      verifyToken: async () => makeClaims('fb-agent-uid', 'agent@arasbdiesel.com'),
    },
  );
  assert.equal(foreignTenantRes.statusCode, 403);
  assert.equal((foreignTenantRes.body as any).error.code, 'TENANT_ACCESS_DENIED');
});


test('portal tenant resolution rejects conflicting tenantId and slug instead of silently preferring tenantId', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const result = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: `/api/v1/portal/me?tenantId=${encodeURIComponent(DEFAULT_SANDBOX_TENANT_ID)}&slug=another-tenant`,
      headers: { authorization: 'Bearer valid.firebase.jwt' },
    },
    {
      repo,
      env: NON_PROD_SANDBOX_OFF_ENV,
      verifyToken: async () => makeClaims('fb-portal-mismatch-uid', 'portal-mismatch@example.com'),
    },
  );

  assert.equal(result.statusCode, 403);
  assert.equal((result.body as any).error.code, 'TENANT_CONTEXT_MISMATCH');

  const conflictingDuplicateIdentifier = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/me?tenantId=another-tenant-id',
      headers: {
        authorization: 'Bearer valid.firebase.jwt',
        'x-radmux-tenant-id': DEFAULT_SANDBOX_TENANT_ID,
      },
    },
    {
      repo,
      env: NON_PROD_SANDBOX_OFF_ENV,
      verifyToken: async () => makeClaims('fb-portal-mismatch-uid', 'portal-mismatch@example.com'),
    },
  );
  assert.equal(conflictingDuplicateIdentifier.statusCode, 403);
  assert.equal((conflictingDuplicateIdentifier.body as any).error.code, 'TENANT_CONTEXT_MISMATCH');
});
