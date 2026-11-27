import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateV1ApiRequest,
  resetBusinessRegistrationRateLimitsForTest,
} from './api-router';
import { InMemoryV1DomainRepository, ROLE_PERMISSION_MATRIX } from './domain-repository';
import type { verifyFirebaseIdToken } from '../auth/verify-token';
import type { FoundationRepositoryPort } from '../supabase/admin-client';
import type {
  AppUserRecord,
  CanonicalPermissionKey,
  ResolvedTenantMembership,
} from '../types/foundation';

type VerifiedToken = Awaited<ReturnType<typeof verifyFirebaseIdToken>>;

const PILOT_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'false',
};

function createMockVerifier(
  tokenMap: Record<string, { sub: string; email?: string; email_verified?: boolean; name?: string }>,
): typeof verifyFirebaseIdToken {
  return async (token: string): Promise<VerifiedToken> => {
    const entry = tokenMap[token];
    if (!entry) {
      throw new Error('INVALID_TOKEN');
    }
    return {
      iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
      aud: 'gen-lang-client-0822250250',
      auth_time: Math.floor(Date.now() / 1000),
      user_id: entry.sub,
      sub: entry.sub,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      email: entry.email,
      email_verified: entry.email_verified,
      name: entry.name,
    } as VerifiedToken;
  };
}

function createInMemoryFoundationRepo(): {
  readonly foundationRepo: FoundationRepositoryPort;
  readonly grantOwnerMembership: (input: {
    firebaseUid: string;
    email: string;
    displayName: string;
    tenantId: string;
    tenantSlug: string;
    tenantName: string;
  }) => void;
} {
  const usersByUid = new Map<string, AppUserRecord>();
  const membershipsByUserId = new Map<string, ResolvedTenantMembership[]>();

  const upsertUser = (firebaseUid: string, email: string, displayName: string): AppUserRecord => {
    const existing = usersByUid.get(firebaseUid);
    if (existing) return existing;
    const now = new Date().toISOString();
    const row: AppUserRecord = {
      id: `app-user-${firebaseUid}`,
      firebase_uid: firebaseUid,
      email,
      display_name: displayName,
      avatar_path: null,
      status: 'active',
      last_seen_at: now,
      created_at: now,
      updated_at: now,
    };
    usersByUid.set(firebaseUid, row);
    return row;
  };

  const grantOwnerMembership = (input: {
    firebaseUid: string;
    email: string;
    displayName: string;
    tenantId: string;
    tenantSlug: string;
    tenantName: string;
  }) => {
    const user = upsertUser(input.firebaseUid, input.email, input.displayName);
    const list = membershipsByUserId.get(user.id) ?? [];
    list.push({
      membership_id: `mem-${input.tenantId}-${user.id}`,
      membership_status: 'active',
      tenant_id: input.tenantId,
      tenant_slug: input.tenantSlug,
      tenant_name: input.tenantName,
      tenant_status: 'active',
      role_id: 'role-tenant-owner',
      role_slug: 'tenant_owner',
      role_name: 'Tenant Owner',
      role_name_fa: 'مالک سازمان',
      role_description: null,
      role_is_system: true,
      permissions: [...ROLE_PERMISSION_MATRIX.tenant_owner] as unknown as CanonicalPermissionKey[],
      created_at: new Date().toISOString(),
    });
    membershipsByUserId.set(user.id, list);
  };

  const foundationRepo = {
    async findAppUserByFirebaseUid(firebaseUid: string) {
      return usersByUid.get(firebaseUid) ?? null;
    },
    async upsertAppUserOnBootstrap(input: { firebaseUid: string; email: string; displayName: string }) {
      const existed = usersByUid.has(input.firebaseUid);
      const user = upsertUser(input.firebaseUid, input.email, input.displayName);
      return { user, created: !existed };
    },
    async listActiveMembershipsForUser(appUserId: string) {
      return membershipsByUserId.get(appUserId) ?? [];
    },
    async writeAuditLog() {
      // no-op for unit test
    },
  } as unknown as FoundationRepositoryPort;

  return { foundationRepo, grantOwnerMembership };
}

test('Two-Account Pilot End-to-End: Tenant registration policy default-false, Claim Token enforcement, CRM enrichment, honest Dashboard metrics, and Customer<->Admin conversation privacy', async () => {
  resetBusinessRegistrationRateLimitsForTest();
  const repo = new InMemoryV1DomainRepository();
  const { foundationRepo, grantOwnerMembership } = createInMemoryFoundationRepo();
  const verifyToken = createMockVerifier({
    'tok-owner-a': {
      sub: 'uid-company-owner-a',
      email: 'owner@pilot-logistics.ir',
      email_verified: true,
      name: 'مهندس کریمی',
    },
    'tok-customer-b': {
      sub: 'uid-customer-b',
      email: 'customer.b@personal.ir',
      email_verified: true,
      name: 'سارا احمدی',
    },
    'tok-customer-c': {
      sub: 'uid-customer-c',
      email: 'customer.c@personal.ir',
      email_verified: true,
      name: 'رضا محمدی',
    },
    'tok-customer-c-unverified': {
      sub: 'uid-customer-c',
      email: 'customer.c@personal.ir',
      email_verified: false,
      name: 'رضا محمدی',
    },
  });

  // 1. Account A registers a brand-new company tenant
  const regRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/onboarding/register-business',
      headers: { authorization: 'Bearer tok-owner-a' },
      body: {
        ownerFullName: 'مهندس کریمی',
        companyName: 'ترابری پایلوت',
        tenantSlug: 'pilot-logistics',
        termsAccepted: true,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(regRes.statusCode, 201);
  const tenantId = (regRes.body as any).tenant.id as string;
  grantOwnerMembership({
    firebaseUid: 'uid-company-owner-a',
    email: 'owner@pilot-logistics.ir',
    displayName: 'مهندس کریمی',
    tenantId,
    tenantSlug: 'pilot-logistics',
    tenantName: 'ترابری پایلوت',
  });

  const ownerHeaders = {
    authorization: 'Bearer tok-owner-a',
    'x-radmux-tenant-id': tenantId,
  };

  // 2. Public tenant branding exposes customerPortalRegistrationEnabled === false by default
  const publicTenantRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/public/tenant?slug=pilot-logistics',
      headers: {},
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(publicTenantRes.statusCode, 200);
  assert.equal((publicTenantRes.body as any).tenant.customerPortalRegistrationEnabled, false);

  // 3. Honest Dashboard Metrics on new empty tenant: aiResolutionRatePercent MUST be null (never 100%)
  const emptyMetricsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/dashboard/metrics',
      headers: ownerHeaders,
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(emptyMetricsRes.statusCode, 200);
  assert.equal((emptyMetricsRes.body as any).metrics.totalConversations, 0);
  assert.equal((emptyMetricsRes.body as any).metrics.aiResolutionRatePercent, null);

  // 4. Account B tries to self-register while tenant policy is disabled -> 403 CUSTOMER_SELF_REGISTRATION_DISABLED
  const blockedSignupRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        fullName: 'سارا احمدی',
        phone: '09123334455',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(blockedSignupRes.statusCode, 403);
  assert.equal((blockedSignupRes.body as any).error.code, 'CUSTOMER_SELF_REGISTRATION_DISABLED');

  // 5. Account A creates a CRM customer record for Customer C and issues a single-use Claim Token
  const createCustRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers',
      headers: ownerHeaders,
      body: {
        fullName: 'رضا محمدی',
        companyName: 'باربری رضا',
        phone: '09127778899',
        email: 'customer.c@personal.ir',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(createCustRes.statusCode, 201);
  const crmCustomerCId = (createCustRes.body as any).customer.id as string;

  const issueTokenRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers/claim-token',
      headers: ownerHeaders,
      body: {
        customerId: crmCustomerCId,
        invitedEmail: 'customer.c@personal.ir',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(issueTokenRes.statusCode, 201);
  const rawClaimToken = (issueTokenRes.body as any).claimToken as string;
  assert.ok(rawClaimToken.startsWith('claim_'));

  // 6. Customer B (wrong email!) tries to redeem Customer C's Claim Token -> 403 CLAIM_TOKEN_EMAIL_MISMATCH
  const wrongEmailRedeemRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        claimToken: rawClaimToken,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(wrongEmailRedeemRes.statusCode, 403);
  assert.equal((wrongEmailRedeemRes.body as any).error.code, 'CLAIM_TOKEN_EMAIL_MISMATCH');

  // 7. An unverified mailbox cannot redeem a Claim Token, even when the invited email matches.
  // This failed attempt must not consume the one-time token; the verified identity can still redeem it.
  const unverifiedRedeemRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-c-unverified',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        claimToken: rawClaimToken,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(unverifiedRedeemRes.statusCode, 403);
  assert.equal((unverifiedRedeemRes.body as any).error.code, 'EMAIL_VERIFICATION_REQUIRED');

  // 8. Customer C redeems the Claim Token only after Firebase confirms the email.
  const validRedeemRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-c',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        claimToken: rawClaimToken,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(validRedeemRes.statusCode, 200);
  assert.equal((validRedeemRes.body as any).overview.customer.id, crmCustomerCId);

  // 9. Replaying the same single-use Claim Token is rejected
  const replayClaimRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        claimToken: rawClaimToken,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(replayClaimRes.statusCode, 403);

  // 10. Account A enables customerPortalRegistrationEnabled in Workspace Settings
  const enablePolicyRes = await evaluateV1ApiRequest(
    {
      method: 'PUT',
      url: '/api/v1/settings/workspace',
      headers: ownerHeaders,
      body: {
        customerPortalRegistrationEnabled: true,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(enablePolicyRes.statusCode, 200);
  assert.equal((enablePolicyRes.body as any).settings.customerPortalRegistrationEnabled, true);

  // 11. Now Account B can self-register cleanly and gets an independent CRM profile + portal account
  const customerBSignupRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        fullName: 'سارا احمدی',
        phone: '09123334455',
        companyName: 'شرکت سارا',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(customerBSignupRes.statusCode, 200);
  const customerBId = (customerBSignupRes.body as any).overview.customer.id as string;
  assert.notEqual(customerBId, crmCustomerCId);

  // An already-created Customer Portal account must not silently ignore a Claim Token
  // targeting a different CRM customer, because that would orphan its conversation history.
  const createCustDRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers',
      headers: ownerHeaders,
      body: {
        fullName: 'مشتری هدف جدید',
        companyName: 'شرکت هدف جدید',
        email: 'customer.b@personal.ir',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(createCustDRes.statusCode, 201);
  const crmCustomerDId = (createCustDRes.body as any).customer.id as string;
  const issueTokenDRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers/claim-token',
      headers: ownerHeaders,
      body: {
        customerId: crmCustomerDId,
        invitedEmail: 'customer.b@personal.ir',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(issueTokenDRes.statusCode, 201);
  const rawClaimTokenD = (issueTokenDRes.body as any).claimToken as string;
  const reboundAccountAttempt = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: { claimToken: rawClaimTokenD },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(reboundAccountAttempt.statusCode, 409);
  assert.equal((reboundAccountAttempt.body as any).error.code, 'CUSTOMER_PORTAL_ACCOUNT_ALREADY_LINKED');
  const accountBOverviewAfterRejectedClaim = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/overview',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(accountBOverviewAfterRejectedClaim.statusCode, 200);
  assert.equal((accountBOverviewAfterRejectedClaim.body as any).overview.customer.id, customerBId);

  // 12. Account B starts a persistent conversation
  const createConvRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
      body: {
        subject: 'سؤال درباره خدمات ارسال بار',
        initialMessage: 'سلام، ساعات کاری پشتیبانی شما چه ساعتی است؟',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(createConvRes.statusCode, 201);
  const convId = (createConvRes.body as any).conversation.id as string;

  // 12. Account A sees the conversation in Admin Inbox, posts a public reply AND a confidential internal note
  const adminInboxRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/conversations',
      headers: ownerHeaders,
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(adminInboxRes.statusCode, 200);
  assert.ok((adminInboxRes.body as any).conversations.some((c: any) => c.id === convId));

  const publicReplyRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/conversations/messages',
      headers: ownerHeaders,
      body: {
        conversationId: convId,
        senderType: 'human_agent',
        senderName: 'مهندس کریمی',
        body: 'سلام سرکار خانم احمدی، پشتیبانی ما همه روزه از ۸ تا ۱۷ پاسخگو است.',
        isInternalNote: false,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(publicReplyRes.statusCode, 201);

  const internalNoteRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/conversations/messages',
      headers: ownerHeaders,
      body: {
        conversationId: convId,
        senderType: 'system_note',
        senderName: 'مهندس کریمی',
        body: 'یادداشت محرمانه داخلی: تخفیف ویژه فعلاً تأیید نشده است.',
        isInternalNote: true,
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(internalNoteRes.statusCode, 201);

  // 13. Account B fetches conversations -> sees public reply, NEVER sees internal note
  const customerConvsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/conversations',
      headers: {
        authorization: 'Bearer tok-customer-b',
        'x-radmux-tenant-slug': 'pilot-logistics',
      },
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(customerConvsRes.statusCode, 200);
  const bConv = (customerConvsRes.body as any).conversations.find((c: any) => c.id === convId);
  assert.ok(bConv);
  assert.ok(bConv.messages.some((m: any) => m.body.includes('از ۸ تا ۱۷')));
  assert.equal(
    bConv.messages.some((m: any) => m.body.includes('یادداشت محرمانه داخلی') || m.isInternalNote === true),
    false,
  );

  // 14. Account A inspects CRM -> Customer B is visible with enriched portalAccount summary (no firebaseUid leaked) and real conversation count
  const crmListRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: ownerHeaders,
    },
    { env: PILOT_ENV, repo, foundationRepo, verifyToken },
  );
  assert.equal(crmListRes.statusCode, 200);
  const crmB = (crmListRes.body as any).customers.find((c: any) => c.id === customerBId);
  assert.ok(crmB);
  assert.equal(crmB.totalConversationsCount, 1);
  assert.ok(crmB.portalAccount);
  assert.equal(crmB.portalAccount.status, 'active');
  assert.equal(crmB.portalAccount.emailVerified, true);
  assert.equal('firebaseUid' in crmB.portalAccount, false);
});

test('Portal self-registration without a phone keeps contact data absent instead of fabricating CRM values', async () => {
  const repo = new InMemoryV1DomainRepository();
  const business = await repo.registerBusinessTenant({
    verifiedFirebaseUid: 'firebase-owner-no-phone',
    verifiedEmail: 'owner@no-phone.example',
    appUserId: 'app-owner-no-phone',
    ownerFullName: 'مالک بدون شماره',
    companyName: 'شرکت بدون شماره',
    tenantSlug: 'no-phone-registration',
    termsAccepted: true,
    customerPortalRegistrationEnabled: true,
  });

  const overview = await repo.associateOrGetCustomerPortalOverview({
    tenantId: business.tenant.id,
    firebaseUid: 'firebase-customer-no-phone',
    email: 'customer@no-phone.example',
    emailVerified: true,
    fullName: 'مشتری بدون شماره',
  });

  assert.equal(overview.customer.fullName, 'مشتری بدون شماره');
  assert.equal(overview.customer.phone, '');
  assert.equal(overview.customer.city, '');
  assert.equal(overview.customer.companyName, '');
  assert.equal(overview.account.phone, '');
});
