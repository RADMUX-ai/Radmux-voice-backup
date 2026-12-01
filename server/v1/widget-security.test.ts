import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';

const SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

test('R5 Website Widget Security: rejects spoofed body.originDomain when HTTP Origin header is disallowed or absent', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Disallowed HTTP Origin with spoofed body.originDomain = 'localhost' MUST be rejected 403
  const spoofAttempt = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'https://evil-phishing.example.com' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        originDomain: 'localhost',
        visitorName: 'مهاجم',
        visitorPhone: '09120000000',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(spoofAttempt.statusCode, 403);
  assert.equal((spoofAttempt.body as any).error.code, 'WIDGET_ORIGIN_FORBIDDEN');

  // 2. Missing Origin & Referer header MUST be rejected 403
  const missingOrigin = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: {},
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        originDomain: 'localhost',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(missingOrigin.statusCode, 403);
  assert.equal((missingOrigin.body as any).error.code, 'WIDGET_ORIGIN_REQUIRED');

  // 3. Missing publicWidgetKey MUST be rejected 400
  const missingKey = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'http://localhost:3000' },
      body: { visitorName: 'تست' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(missingKey.statusCode, 400);
  assert.equal((missingKey.body as any).error.code, 'INVALID_WIDGET_KEY');
});

test('R5 Website Widget Security: hashes session token, sanitizes public DTO, enforces expiry, revocation, and rate limits', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // Configure strict rateLimitPerMinute = 2 via owner
  await evaluateV1ApiRequest(
    {
      method: 'PUT',
      url: '/api/v1/widget/config',
      headers: {
        authorization: 'Bearer test_token_tenant-arasb-001__tenant_owner__owner-1',
      },
      body: {
        allowedDomains: ['arasbdiesel.com'],
        rateLimitPerMinute: 2,
      },
    },
    { repo, env: SANDBOX_ENV },
  );

  const createdRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'https://arasbdiesel.com' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        visitorName: 'بازدیدکننده رسمی',
        visitorPhone: '09121234567',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createdRes.statusCode, 201);
  const body = createdRes.body as any;
  const rawToken: string = body.session.sessionToken;
  assert.ok(rawToken.startsWith('wsession_'));

  // Public installation DTO MUST NOT expose tenantId or allowedDomains
  assert.equal(body.installation.tenantId, undefined);
  assert.equal(body.installation.allowedDomains, undefined);

  // Public conversation DTO MUST NOT expose tenantId or internal notes
  assert.equal(body.conversation.tenantId, undefined);
  assert.equal(typeof body.conversation.handoffTriggered, 'boolean');

  // Verify raw token is NOT stored verbatim in repository records (SHA-256 only)
  const storedSession = repo.getStoredWidgetSessionForTest(body.session.id);
  assert.ok(storedSession);
  assert.notEqual(storedSession.sessionTokenHash, rawToken);
  assert.equal(storedSession.sessionTokenHash.length, 64);

  // Disallowed Origin sending messages using valid token is rejected 403
  const badMsgOrigin = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/messages',
      headers: { origin: 'https://attacker.com' },
      body: { sessionToken: rawToken, body: 'سلام' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(badMsgOrigin.statusCode, 403);
  assert.equal((badMsgOrigin.body as any).error.code, 'WIDGET_ORIGIN_FORBIDDEN');

  // Rate limit = 2/min: messages 1 & 2 succeed, message 3 returns 429
  for (let i = 0; i < 2; i += 1) {
    const okMsg = await evaluateV1ApiRequest(
      {
        method: 'POST',
        url: '/api/v1/public/widget/messages',
        headers: { origin: 'https://arasbdiesel.com' },
        body: { sessionToken: rawToken, body: `سوال شماره ${i + 1} درباره X5000` },
      },
      { repo, env: SANDBOX_ENV },
    );
    assert.equal(okMsg.statusCode, 200);
  }
  const rateLimited = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/messages',
      headers: { origin: 'https://arasbdiesel.com' },
      body: { sessionToken: rawToken, body: 'سوال سوم که باید محدود شود' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(rateLimited.statusCode, 429);
  assert.equal((rateLimited.body as any).error.code, 'WIDGET_RATE_LIMIT_EXCEEDED');

  // Revoke session -> further messages return 401 WIDGET_SESSION_REVOKED
  const revokeRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session/revoke',
      headers: { authorization: `Bearer ${rawToken}` },
      body: {},
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(revokeRes.statusCode, 200);

  const afterRevoke = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/messages',
      headers: { origin: 'https://arasbdiesel.com' },
      body: { sessionToken: rawToken, body: 'تلاش پس از ابطال' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(afterRevoke.statusCode, 401);
  assert.equal((afterRevoke.body as any).error.code, 'WIDGET_SESSION_REVOKED');

  // Expired session check -> 401 WIDGET_SESSION_EXPIRED
  const expCreated = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'https://arasbdiesel.com' },
      body: { publicWidgetKey: 'fixture-public-widget-key', visitorName: 'تست انقضا' },
    },
    { repo, env: SANDBOX_ENV },
  );
  const expBody = expCreated.body as any;
  repo.forceExpireWidgetSessionForTest(expBody.session.id);

  const afterExpiry = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/messages',
      headers: { origin: 'https://arasbdiesel.com' },
      body: { sessionToken: expBody.session.sessionToken, body: 'تست انقضا' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(afterExpiry.statusCode, 401);
  assert.equal((afterExpiry.body as any).error.code, 'WIDGET_SESSION_EXPIRED');
});

test('R5 Public Portal Tickets: rejects unauthenticated calls lacking valid widget key and allowed Origin', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const unauthNoKey = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/portal/tickets',
      headers: {},
      body: {
        title: 'درخواست بدون کلید',
        customerName: 'مهاجم',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(unauthNoKey.statusCode, 400);
  assert.equal((unauthNoKey.body as any).error.code, 'INVALID_WIDGET_KEY');

  const validPortal = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/portal/tickets',
      headers: { origin: 'http://localhost:3000' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        title: 'درخواست استعلام قطعه',
        customerName: 'شرکت حمل و نقل البرز',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(validPortal.statusCode, 201);
  assert.equal((validPortal.body as any).ticket.tenantId, 'tenant-arasb-001');
});
