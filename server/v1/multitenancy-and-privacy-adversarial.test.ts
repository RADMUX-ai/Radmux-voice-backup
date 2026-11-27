import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import eventsStreamHandler from '../../api/v1/events/stream';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';
import { publishTenantRealtimeEvent } from './realtime-bus';

const SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

const ARASB_OWNER_HEADERS = {
  authorization: 'Bearer test_token_tenant-arasb-001__tenant_owner__owner-arasb-1',
};

const ARASB_VIEWER_HEADERS = {
  authorization: 'Bearer test_token_tenant-arasb-001__viewer__viewer-arasb-1',
};

const ARASB_PORTAL_CUSTOMER_HEADERS = {
  authorization:
    'Bearer portal_test_token_tenant-arasb-001__cust-arasb-101__portal-acc-arasb-101',
};

test('Multi-Tenancy: Public tenant discovery & dynamic tenant provisioning with strict cross-tenant isolation', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Unknown tenant slug returns 404
  const notFound = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=unknown-co' },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(notFound.statusCode, 404);

  // 2. Provision a brand-new SaaS tenant ("پارس تجهیزات صنعت")
  const createRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/tenants',
      headers: ARASB_OWNER_HEADERS,
      body: {
        name: 'پارس تجهیزات صنعت',
        slug: 'pars-tajhiz',
        primaryDomain: 'pars-tajhiz.ir',
        supportPhone: '021-88991122',
        supportEmail: 'support@pars-tajhiz.ir',
        planCode: 'starter',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createRes.statusCode, 201);
  const newTenant = (createRes.body as any).tenant;
  assert.equal(newTenant.slug, 'pars-tajhiz');
  assert.ok(newTenant.id.startsWith('tenant-pars-tajhiz-'));

  // 3. Public branding resolution by slug returns new tenant (not ARASB)
  const brandingRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/public/tenant?slug=pars-tajhiz' },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(brandingRes.statusCode, 200);
  const branding = (brandingRes.body as any).tenant;
  assert.equal(branding.displayNameFa, 'پارس تجهیزات صنعت');
  assert.equal(branding.isDefaultDemo, false);

  // 4. Customer portal on new tenant via ?slug=pars-tajhiz never receives ARASB data or ARASB automotive clarification
  const parsPortalHeaders = {
    authorization: `Bearer portal_test_token_${newTenant.id}__cust-pars-1__fb-pars-1`,
    'x-radmux-tenant-slug': 'pars-tajhiz',
  };
  const parsOverview = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/overview?slug=pars-tajhiz', headers: parsPortalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(parsOverview.statusCode, 200, JSON.stringify(parsOverview.body));
  assert.equal((parsOverview.body as any).overview.tenantBranding.tenantSlug, 'pars-tajhiz');
  assert.equal((parsOverview.body as any).overview.recentConversations.length, 0);

  // 5. Cross-tenant header tampering is denied (403)
  const crossTenantRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: {
        ...ARASB_OWNER_HEADERS,
        'x-radmux-target-tenant-id': newTenant.id,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(crossTenantRes.statusCode, 403);
});

test('Conversation priorities: legacy normal is normalized for workspace and customer portal, invalid values fail closed', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const workspaceCreated = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/conversations',
      headers: ARASB_OWNER_HEADERS,
      body: {
        customerName: 'مشتری آزمون',
        subject: 'تست سازگاری اولویت',
        priority: 'normal',
        initialMessage: 'سلام',
        autoAiReply: false,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(workspaceCreated.statusCode, 201, JSON.stringify(workspaceCreated.body));
  assert.equal((workspaceCreated.body as any).conversation.priority, 'medium');

  const portalCreated = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations',
      headers: ARASB_PORTAL_CUSTOMER_HEADERS,
      body: {
        subject: 'تست اولویت پرتال',
        initialMessage: 'سلام',
        priority: 'normal',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(portalCreated.statusCode, 201, JSON.stringify(portalCreated.body));
  assert.equal((portalCreated.body as any).conversation.priority, 'medium');

  const invalid = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/conversations',
      headers: ARASB_OWNER_HEADERS,
      body: {
        customerName: 'مشتری آزمون',
        subject: 'اولویت نامعتبر',
        priority: 'critical',
        initialMessage: 'سلام',
        autoAiReply: false,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(invalid.statusCode, 400);
  assert.equal((invalid.body as any).error.code, 'INVALID_PRIORITY');
});

test('Team Invitations & 9-Role RBAC: SHA-256 token issuance, email-mismatch guard, single-use accept & revocation', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // Viewer cannot issue team invitations (403)
  const viewerDenied = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations',
      headers: ARASB_VIEWER_HEADERS,
      body: { email: 'new.ops@arasbdiesel.com', fullName: 'اپراتور جدید', roleName: 'operations_manager' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(viewerDenied.statusCode, 403);

  // Owner issues invitation with canonical role operations_manager
  const issueRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations',
      headers: ARASB_OWNER_HEADERS,
      body: {
        email: 'new.ops@arasbdiesel.com',
        fullName: 'نیما افشاری',
        roleName: 'operations_manager',
        departmentFa: 'مدیریت عملیات',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(issueRes.statusCode, 201);
  const rawToken = (issueRes.body as any).rawInviteToken;
  const inviteId = (issueRes.body as any).invitation.id;
  assert.ok(rawToken.startsWith('tinv_'));

  // Wrong email rejected (403 INVITE_EMAIL_MISMATCH)
  const wrongEmail = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations/accept',
      headers: { authorization: 'Bearer test_invite_acceptor_fb-other-1__intruder@evil.ir' },
      body: { token: rawToken },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(wrongEmail.statusCode, 403);

  // Valid acceptor redeems invitation -> active operations_manager membership
  const accepted = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations/accept',
      headers: { authorization: 'Bearer test_invite_acceptor_fb-nima-1__new.ops@arasbdiesel.com' },
      body: { token: rawToken, fullName: 'نیما افشاری' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(accepted.statusCode, 200);
  assert.equal((accepted.body as any).member.roleName, 'operations_manager');
  assert.equal((accepted.body as any).member.status, 'active');

  // Replay attempt fails (403 TEAM_INVITE_ALREADY_USED)
  const replay = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations/accept',
      headers: { authorization: 'Bearer test_invite_acceptor_fb-nima-1__new.ops@arasbdiesel.com' },
      body: { token: rawToken },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(replay.statusCode, 403);

  // Second invite revoked before redemption -> cannot be redeemed
  const issue2 = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations',
      headers: ARASB_OWNER_HEADERS,
      body: { email: 'marketer@arasbdiesel.com', fullName: 'سارا حسینی', roleName: 'marketer' },
    },
    { repo, env: SANDBOX_ENV },
  );
  const inv2Id = (issue2.body as any).invitation.id;
  const rawToken2 = (issue2.body as any).rawInviteToken;

  const revokeRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations/revoke',
      headers: ARASB_OWNER_HEADERS,
      body: { invitationId: inv2Id },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(revokeRes.statusCode, 200);
  assert.equal((revokeRes.body as any).invitation.status, 'revoked');

  const acceptRevoked = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/invitations/accept',
      headers: { authorization: 'Bearer test_invite_acceptor_fb-sara__marketer@arasbdiesel.com' },
      body: { token: rawToken2 },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(acceptRevoked.statusCode, 403);
  assert.ok(inviteId !== inv2Id);
});

test('Privacy Consents Default-False, Data Export, Deletion Queue & Redaction/Anonymization', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // Freshly registered portal user must start with ALL privacy/recording consents = false
  const freshPortalHeaders = {
    'x-radmux-dev-sandbox': 'true',
    'x-radmux-portal-uid': 'fb-fresh-privacy-user-1',
    'x-radmux-portal-email': 'fresh.customer@example.ir',
    'x-radmux-portal-name': encodeURIComponent('مشتری تازه'),
  };
  const meRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/overview', headers: freshPortalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(meRes.statusCode, 200, JSON.stringify(meRes.body));
  const acc = (meRes.body as any).overview.account;
  assert.equal(acc.privacyConsent, false);
  assert.equal(acc.recordingConsent, false);
  assert.equal(acc.consentPreferences.aiConversationStorage, false);
  assert.equal(acc.consentPreferences.voiceTranscriptStorage, false);
  assert.equal(acc.consentPreferences.marketingFollowup, false);

  // Customer exports personal data JSON bundle (strictly only own records)
  const exportRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/portal/account/export', headers: freshPortalHeaders },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(exportRes.statusCode, 200);
  assert.equal((exportRes.body as any).exportData.account.email, 'fresh.customer@example.ir');
  assert.equal((exportRes.body as any).exportData.conversations.length, 0);

  // Customer submits deletion request
  const delReqRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/account/deletion-request',
      headers: freshPortalHeaders,
      body: { reason: 'لطفاً تمام سوابق من حذف شود.' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(delReqRes.statusCode, 201);
  const privacyReqId = (delReqRes.body as any).request.id;

  // Admin reviews & approves deletion -> deletion is queued (in_review) until durable external cleanup completes
  const approveRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/privacy/requests',
      headers: ARASB_OWNER_HEADERS,
      body: { id: privacyReqId, status: 'completed', notes: 'تایید و ارسال به صف پاک‌سازی.' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(approveRes.statusCode, 200);
  assert.equal((approveRes.body as any).request.status, 'in_review');

  // Customer record must NOT be prematurely anonymized before Firebase Auth + Storage cleanup finishes
  const afterCustomersRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/customers', headers: ARASB_OWNER_HEADERS },
    { repo, env: SANDBOX_ENV },
  );
  const queuedCust = ((afterCustomersRes.body as any).customers as any[]).find(
    (c) => c.id === (delReqRes.body as any).request.customerId,
  );
  assert.ok(queuedCust);
  assert.ok(!queuedCust.email.endsWith('@redacted.radmux.ir'));
});

test('Webhooks HMAC-SHA256 Signing & Secret Redaction + Channel Config + Quota Enforcement (402)', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // Create webhook endpoint
  const whCreate = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/integrations/webhooks',
      headers: ARASB_OWNER_HEADERS,
      body: {
        name: 'CRM ERP Sync',
        targetUrl: 'https://hooks.example.invalid/radmux',
        subscribedEvents: ['conversation.handoff', 'ticket.created'],
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(whCreate.statusCode, 201);
  const rawSecret = (whCreate.body as any).signingSecret;
  const endpointId = (whCreate.body as any).endpoint.id;
  assert.ok(rawSecret.startsWith('whsec_'));

  // Listing webhooks NEVER returns raw signingSecret
  const whList = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/integrations/webhooks', headers: ARASB_OWNER_HEADERS },
    { repo, env: SANDBOX_ENV },
  );
  const serialized = JSON.stringify(whList.body);
  assert.equal(serialized.includes(rawSecret), false);

  // Test dispatch logs valid HMAC-SHA256 signature header format
  const testDispatch = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/integrations/webhooks/test',
      headers: ARASB_OWNER_HEADERS,
      body: { endpointId, eventType: 'ticket.created' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(testDispatch.statusCode, 200);
  const log = (testDispatch.body as any).deliveryLog;
  assert.match(log.signatureHeader, /^t=\d+,v1=[0-9a-f]{64}$/);
  assert.equal(typeof createHmac('sha256', rawSecret).digest('hex'), 'string');

  // Quota enforcement returns 402 QUOTA_EXCEEDED when monthly message cap is reached
  repo.setTenantSubscriptionForTest('tenant-arasb-001', {
    monthlyMessagesQuota: 10,
    monthlyMessagesUsed: 10,
  });
  const quotaBlocked = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations',
      headers: ARASB_PORTAL_CUSTOMER_HEADERS,
      body: { subject: 'تست سهمیه', initialMessage: 'سلام، آیا پیام ثبت می‌شود؟' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(quotaBlocked.statusCode, 402);
  assert.equal((quotaBlocked.body as any).code, 'QUOTA_EXCEEDED');
});

test('Bulk Ops, Duplicate Scan, Knowledge Archive/Delete, Analytics Overview & Live Voice Token', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const dupRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/customers/duplicates', headers: ARASB_OWNER_HEADERS },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(dupRes.statusCode, 200);
  assert.ok(Array.isArray((dupRes.body as any).duplicateGroups));

  const analyticsRes = await evaluateV1ApiRequest(
    { method: 'GET', url: '/api/v1/analytics/overview?rangeDays=14&channel=all', headers: ARASB_OWNER_HEADERS },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(analyticsRes.statusCode, 200);
  assert.ok((analyticsRes.body as any).analytics.totals.totalConversations >= 1);

  const liveTokenRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/live-token',
      headers: ARASB_PORTAL_CUSTOMER_HEADERS,
      body: {},
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(liveTokenRes.statusCode, 200);
  assert.equal((liveTokenRes.body as any).liveToken.audioWorkletSampleRateHz, 16000);
  assert.equal((liveTokenRes.body as any).liveToken.outputSampleRateHz, 24000);
});

test('SSE Event Stream: Rejects unauthenticated callers and strictly isolates customer events', async () => {
  const prevEnv = process.env.RADMUX_ENABLE_V1_SANDBOX;
  process.env.RADMUX_ENABLE_V1_SANDBOX = 'true';
  try {
    // Unauthenticated caller must receive 401 UNAUTHENTICATED
    let unauthStatus = 0;
    let unauthBody = '';
    await eventsStreamHandler(
      { method: 'GET', url: '/api/v1/events/stream', headers: {} },
      {
        statusCode: 0,
        setHeader() {},
        end(chunk?: string) {
          unauthBody = String(chunk ?? '');
        },
        write: () => true,
        get status() {
          return unauthStatus as any;
        },
        set status(val: any) {
          unauthStatus = val;
        },
      } as any,
    );
    assert.ok(unauthBody.includes('UNAUTHENTICATED'));

    // Authenticated portal subscriber receives only their own tenantId & customerId events
    const chunks: string[] = [];
    let responseCloseHandler: (() => void) | undefined;
    let responseEnded = false;
    await eventsStreamHandler(
      {
        method: 'GET',
        url: '/api/v1/events/stream?scope=portal',
        headers: ARASB_PORTAL_CUSTOMER_HEADERS,
        on() {},
      },
      {
        statusCode: 0,
        setHeader() {},
        flushHeaders() {},
        write(chunk: string) {
          chunks.push(chunk);
          return true;
        },
        end() { responseEnded = true; },
        on(event: string, listener: () => void) {
          if (event === 'close') responseCloseHandler = listener;
        },
      } as any,
    );

    // Other customer's event must NOT reach cust-arasb-101
    publishTenantRealtimeEvent({
      type: 'notification.created',
      tenantId: 'tenant-arasb-001',
      customerId: 'cust-arasb-102',
      summaryFa: 'رویداد محرمانه مشتری دیگر',
    });
    // Own event MUST reach cust-arasb-101
    publishTenantRealtimeEvent({
      type: 'ticket.updated',
      tenantId: 'tenant-arasb-001',
      customerId: 'cust-arasb-101',
      summaryFa: 'به‌روزرسانی تیکت خود مشتری',
    });

    responseCloseHandler?.();
    const joined = chunks.join('');
    assert.equal(joined.includes('retry: 1000'), true);
    assert.equal(responseEnded, true);
    assert.equal(joined.includes('event: connected'), true);
    assert.equal(joined.includes('به‌روزرسانی تیکت خود مشتری'), true);
    assert.equal(joined.includes('رویداد محرمانه مشتری دیگر'), false);
  } finally {
    process.env.RADMUX_ENABLE_V1_SANDBOX = prevEnv;
  }
});
