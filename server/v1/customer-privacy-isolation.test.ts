import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';

const SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

const PROD_ENV = {
  NODE_ENV: 'production',
  RADMUX_ENABLE_V1_SANDBOX: 'false',
};

const OWNER_HEADERS = {
  authorization: 'Bearer test_token_tenant-arasb-001__tenant_owner__owner-1',
};

function createMockFirebaseVerifier(
  tokenMap: Record<
    string,
    { sub: string; email?: string; email_verified?: boolean; name?: string }
  >,
) {
  return async (token: string) => {
    const entry = tokenMap[token];
    if (!entry) {
      throw new Error('INVALID_TOKEN');
    }
    return {
      iss: 'https://securetoken.google.com/radmux-test',
      aud: 'radmux-test',
      sub: entry.sub,
      uid: entry.sub,
      email: entry.email,
      email_verified: entry.email_verified ?? true,
      name: entry.name,
      iat: Math.floor(Date.now() / 1000) - 60,
      exp: Math.floor(Date.now() / 1000) + 3600,
    } as any;
  };
}

test('Scenario 1: CustomerLoginPage and BusinessLoginPage contain zero static customer identities or hardcoded role grants', () => {
  const customerLoginSrc = readFileSync(
    resolve(process.cwd(), 'src/features/auth/CustomerLoginPage.tsx'),
    'utf8',
  );
  assert.equal(customerLoginSrc.includes('customer-quick-hosseini-btn'), false);
  assert.equal(customerLoginSrc.includes('customer-quick-karimi-btn'), false);
  assert.equal(customerLoginSrc.includes('مهندس رضا حسینی'), false);
  assert.equal(customerLoginSrc.includes('حاج محمود کریمی'), false);
  assert.equal(customerLoginSrc.includes('cust-arasb-101'), false);
  assert.equal(customerLoginSrc.includes('cust-arasb-102'), false);
  assert.equal(customerLoginSrc.includes("includes('karimi')"), false);
  assert.equal(customerLoginSrc.includes('ادامه با Google'), true);

  const businessLoginSrc = readFileSync(
    resolve(process.cwd(), 'src/features/auth/BusinessLoginPage.tsx'),
    'utf8',
  );
  assert.equal(businessLoginSrc.includes('admin-quick-owner-login-btn'), false);
  assert.equal(businessLoginSrc.includes('admin-quick-agent-login-btn'), false);
  assert.equal(businessLoginSrc.includes("startsWith('sales')"), false);
});

test('Scenarios 2–6: Unauthenticated access to all Customer Portal routes (/chat, /conversations, /tickets, /profile, /voice) is rejected with 401 and zero customer data', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const endpoints = [
    { method: 'GET', url: '/api/v1/portal/me' },
    { method: 'GET', url: '/api/v1/portal/overview' },
    { method: 'GET', url: '/api/v1/portal/conversations' },
    { method: 'GET', url: '/api/v1/portal/tickets' },
    { method: 'PATCH', url: '/api/v1/portal/profile', body: { fullName: 'مهاجم' } },
    { method: 'GET', url: '/api/v1/portal/voice/sessions' },
    { method: 'POST', url: '/api/v1/portal/voice/sessions', body: {} },
  ];

  for (const ep of endpoints) {
    // Without Authorization or sandbox UID
    const res1 = await evaluateV1ApiRequest(
      {
        method: ep.method,
        url: ep.url,
        headers: {},
        body: ep.body,
      },
      { repo, env: SANDBOX_ENV },
    );
    assert.equal(res1.statusCode, 401, `Expected 401 for unauthenticated ${ep.method} ${ep.url}`);
    assert.equal((res1.body as any).overview, undefined);

    // Even with x-radmux-dev-sandbox: 'true' but without an explicit x-radmux-portal-uid, must NOT default to cust-arasb-101
    const res2 = await evaluateV1ApiRequest(
      {
        method: ep.method,
        url: ep.url,
        headers: { 'x-radmux-dev-sandbox': 'true' },
        body: ep.body,
      },
      { repo, env: SANDBOX_ENV },
    );
    assert.equal(
      res2.statusCode,
      401,
      `Expected 401 when sandbox header lacks explicit portal UID on ${ep.url}`,
    );
  }
});

test('Scenarios 7–12: Customer A and Customer B registrations create strictly isolated accounts; phone/company/header spoofing never claims another customer', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const verifyToken = createMockFirebaseVerifier({
    'fb_jwt_customer_a': {
      sub: 'firebase-uid-customer-a-001',
      email: 'customer.a@ fleet-alpha.ir',
      email_verified: true,
      name: 'مهندس امید فرهادی',
    },
    'fb_jwt_customer_b': {
      sub: 'firebase-uid-customer-b-002',
      email: 'customer.b@fleet-beta.ir',
      email_verified: true,
      name: 'مهندس سهراب نیازی',
    },
  });

  // Scenario 7: Customer A registers and gets their own dedicated CRM customer & portal account
  const regARes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer fb_jwt_customer_a',
      },
      body: {
        fullName: 'مهندس امید فرهادی',
        phone: '09125550101',
        companyName: 'ناوگان ترابر البرز',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(regARes.statusCode, 200, JSON.stringify(regARes.body));
  const ovA = (regARes.body as any).overview;
  assert.equal(ovA.account.firebaseUid, 'firebase-uid-customer-a-001');
  assert.notEqual(ovA.account.customerId, 'cust-arasb-101');
  assert.notEqual(ovA.account.customerId, 'cust-arasb-102');
  const customerAId = ovA.account.customerId;

  // Scenario 8, 9, 10: Customer B registers using Customer A's EXACT phone number AND company name,
  // plus existing seed customer's phone ('09121112233') and company ('شرکت پخش سراسری زاگرس لجستیک')
  // -> Must NOT claim Customer A or cust-arasb-101!
  const regBRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: {
        authorization: 'Bearer fb_jwt_customer_b',
        // Scenario 11 & 12: Attempt to spoof Customer A's customerId and portalUid via headers
        'x-radmux-portal-customer-id': customerAId,
        'x-radmux-portal-uid': 'firebase-uid-customer-a-001',
      },
      body: {
        fullName: 'مهندس سهراب نیازی',
        phone: '09125550101', // Same phone as Customer A!
        companyName: 'ناوگان ترابر البرز', // Same company as Customer A!
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(regBRes.statusCode, 200);
  const ovB = (regBRes.body as any).overview;
  assert.equal(ovB.account.firebaseUid, 'firebase-uid-customer-b-002');
  assert.notEqual(ovB.account.customerId, customerAId);
  assert.notEqual(ovB.account.customerId, 'cust-arasb-101');
  assert.notEqual(ovB.account.id, ovA.account.id);

  // Verify Customer B's overview never exposes Customer A's name or conversations
  const getBMe = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/me',
      headers: {
        authorization: 'Bearer fb_jwt_customer_b',
        'x-radmux-portal-customer-id': customerAId,
        'x-radmux-portal-uid': 'firebase-uid-customer-a-001',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(getBMe.statusCode, 200);
  assert.equal((getBMe.body as any).overview.account.customerId, ovB.account.customerId);
  assert.equal((getBMe.body as any).overview.account.fullName, 'مهندس سهراب نیازی');
});

test('Scenarios 13–18: Complete Cross-Customer Isolation across Conversations, Messages, Tickets, Notifications, and Voice Sessions', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const verifyToken = createMockFirebaseVerifier({
    'fb_jwt_alice': {
      sub: 'fb-uid-alice-901',
      email: 'alice@radmux-client.ir',
      email_verified: true,
      name: 'الهه شریفی',
    },
    'fb_jwt_bob': {
      sub: 'fb-uid-bob-902',
      email: 'bob@radmux-client.ir',
      email_verified: true,
      name: 'بهرام کاظمی',
    },
  });

  // 1. Alice creates a conversation
  const aliceConvRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations',
      headers: { authorization: 'Bearer fb_jwt_alice' },
      body: {
        subject: 'استعلام خصوصی الهه شریفی برای کامیونت کاما ۶ تن',
        initialMessage: 'قیمت کامیونت کاما ۶ تن چقدر است؟',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(aliceConvRes.statusCode, 201);
  const aliceConvId = (aliceConvRes.body as any).conversation.id;

  // 2. Alice creates a support ticket
  const aliceTicketRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/tickets',
      headers: { authorization: 'Bearer fb_jwt_alice' },
      body: {
        title: 'درخواست پیش‌فاکتور اختصاصی الهه شریفی',
        description: 'پیش‌فاکتور ۲ دستگاه کامیونت کاما ۶ تن',
        category: 'price_inquiry',
        priority: 'high',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(aliceTicketRes.statusCode, 201);
  const aliceTicketId = (aliceTicketRes.body as any).ticket.id;

  // Explicitly grant the two separate voice consents for this test customer.
  const aliceVoiceConsentRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/portal/profile',
      headers: { authorization: 'Bearer fb_jwt_alice' },
      body: {
        recordingConsent: true,
        consentPreferences: { voiceTranscriptStorage: true },
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(aliceVoiceConsentRes.statusCode, 200);

  // 3. Alice starts a live voice session and sends a voice turn
  const aliceVoiceStartRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: { authorization: 'Bearer fb_jwt_alice' },
      body: {
        conversationId: aliceConvId,
        connectionMode: 'live_webrtc',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(aliceVoiceStartRes.statusCode, 201);
  const aliceVoiceSession = (aliceVoiceStartRes.body as any).session;
  assert.equal(aliceVoiceSession.implementationStatus, 'PARTIAL');
  assert.equal(aliceVoiceSession.audioOutputBase64Wav, null);
  assert.ok(Array.isArray(aliceVoiceSession.transcript) && aliceVoiceSession.transcript.length > 0);
  const aliceVoiceSessionId = aliceVoiceSession.id;

  // Scenario 13: Bob lists conversations -> must NOT see Alice's conversation
  const bobConvsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/conversations',
      headers: { authorization: 'Bearer fb_jwt_bob' },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobConvsRes.statusCode, 200);
  assert.equal((bobConvsRes.body as any).conversations.length, 0);

  // Scenario 14: Bob attempts to append a message to Alice's conversation -> 403
  const bobMsgAttack = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations/messages',
      headers: { authorization: 'Bearer fb_jwt_bob' },
      body: {
        conversationId: aliceConvId,
        body: 'پیام غیرمجاز در گفتگوی مشتری دیگر',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobMsgAttack.statusCode, 403);
  assert.equal((bobMsgAttack.body as any).code, 'CUSTOMER_OWNERSHIP_VIOLATION');

  // Scenario 15: Bob lists tickets -> must NOT see Alice's ticket
  const bobTicketsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/tickets',
      headers: { authorization: 'Bearer fb_jwt_bob' },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobTicketsRes.statusCode, 200);
  assert.equal((bobTicketsRes.body as any).tickets.length, 0);

  // Scenario 16: Bob attempts to reply to Alice's ticket -> 403
  const bobTicketAttack = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/tickets/reply',
      headers: { authorization: 'Bearer fb_jwt_bob' },
      body: {
        ticketId: aliceTicketId,
        commentBody: 'پاسخ غیرمجاز به تیکت مشتری دیگر',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobTicketAttack.statusCode, 403);
  assert.equal((bobTicketAttack.body as any).code, 'CUSTOMER_OWNERSHIP_VIOLATION');

  // Scenario 17: Bob lists notifications -> must NOT see Alice's notifications
  const bobNotifsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/notifications',
      headers: { authorization: 'Bearer fb_jwt_bob' },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobNotifsRes.statusCode, 200);
  assert.equal(
    (bobNotifsRes.body as any).notifications.some(
      (n: any) => n.referenceId === aliceConvId || n.referenceId === aliceTicketId,
    ),
    false,
  );

  // Scenario 18: Bob lists voice sessions and attempts to send a turn to Alice's voice session -> 0 sessions & 403
  const bobVoiceListRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/voice/sessions',
      headers: { authorization: 'Bearer fb_jwt_bob' },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobVoiceListRes.statusCode, 200);
  assert.equal((bobVoiceListRes.body as any).sessions.length, 0);

  const bobVoiceTurnAttack = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: { authorization: 'Bearer fb_jwt_bob' },
      body: {
        sessionId: aliceVoiceSessionId,
        spokenText: 'تلاش نفوذ به تماس صوتی الهه شریفی',
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(bobVoiceTurnAttack.statusCode, 403);
  assert.equal((bobVoiceTurnAttack.body as any).code, 'CUSTOMER_OWNERSHIP_VIOLATION');
});

test('Single-Use Hashed CRM Claim Token Flow: Operator issues claim token -> Customer claims unclaimed CRM record -> Second use is rejected', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const verifyToken = createMockFirebaseVerifier({
    'fb_jwt_claimed_customer': {
      sub: 'fb-uid-claimed-501',
      email: 'kiani@zagros-fleet.ir',
      email_verified: true,
      name: 'مهندس کیانی',
    },
    'fb_jwt_second_attacker': {
      sub: 'fb-uid-attacker-502',
      email: 'attacker@example.com',
      email_verified: true,
      name: 'مهاجم',
    },
  });

  // 1. Business operator creates a new CRM customer record
  const createCustRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers',
      headers: OWNER_HEADERS,
      body: {
        fullName: 'مهندس بهرام کیانی',
        companyName: 'ترابر لجستیک زاگرس',
        phone: '09127776655',
        email: 'kiani@zagros-fleet.ir',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createCustRes.statusCode, 201);
  const crmCustomerId = (createCustRes.body as any).customer.id;

  // 2. Business operator issues a single-use claim token for this CRM customer
  const claimTokenRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers/claim-token',
      headers: OWNER_HEADERS,
      body: {
        customerId: crmCustomerId,
        invitedEmail: 'kiani@zagros-fleet.ir',
        expiresInHours: 24,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(claimTokenRes.statusCode, 201);
  const rawClaimToken = (claimTokenRes.body as any).claimToken;
  assert.ok(rawClaimToken.startsWith('claim_'));

  // 3. Customer redeems the single-use claim token
  const associateRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: { authorization: 'Bearer fb_jwt_claimed_customer' },
      body: {
        claimToken: rawClaimToken,
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(associateRes.statusCode, 200, JSON.stringify(associateRes.body));
  assert.equal((associateRes.body as any).overview.account.customerId, crmCustomerId);

  // 4. Attacker attempts to reuse the same claim token -> 403 INVALID_CUSTOMER_CLAIM_TOKEN
  const replayAttackRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/auth/associate',
      headers: { authorization: 'Bearer fb_jwt_second_attacker' },
      body: {
        claimToken: rawClaimToken,
      },
    },
    { repo, env: PROD_ENV, verifyToken },
  );
  assert.equal(replayAttackRes.statusCode, 403);
  assert.equal((replayAttackRes.body as any).code, 'INVALID_CUSTOMER_CLAIM_TOKEN');
});
