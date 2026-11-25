import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';

const ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
} as const;

type VoiceApiResult = {
  readonly session: { readonly id: string };
};

async function createOperatorVoiceSession(
  repo: InMemoryV1DomainRepository,
  tenant: string,
  role: 'tenant_owner' | 'viewer' = 'tenant_owner',
  connectionMode: 'live_webrtc' | 'partial_text_relay' = 'live_webrtc',
): Promise<string> {
  const response = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/sessions',
      headers: {
        authorization: `Bearer test_token_${tenant}__tenant_owner__owner-${tenant}`,
      },
      body: {
        customerName: 'مشتری آزمون',
        customerPhone: '09120000000',
        direction: 'inbound',
        connectionMode,
      },
    },
    { repo, env: ENV },
  );
  assert.equal(response.statusCode, 201, JSON.stringify(response.body));
  return (response.body as VoiceApiResult).session.id;
}

function operatorHeaders(tenant: string, role: 'tenant_owner' | 'viewer' = 'tenant_owner') {
  return {
    authorization: `Bearer test_token_${tenant}__${role}__operator-${tenant}`,
  };
}

test('Operator Gemini Live endpoints fail closed without authentication and for read-only roles', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const unauthenticated = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/live-token',
      headers: {},
      body: { sessionId: 'voice-session-1' },
    },
    { repo, env: ENV },
  );
  assert.equal(unauthenticated.statusCode, 401);

  const sessionId = await createOperatorVoiceSession(repo, 'tenant-alpha');
  const viewerAttempt = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/live-token',
      headers: operatorHeaders('tenant-alpha', 'viewer'),
      body: { sessionId },
    },
    { repo, env: ENV },
  );
  assert.equal(viewerAttempt.statusCode, 403);
});

test('Operator Gemini Live endpoints enforce tenant ownership and reject Text-Relay sessions', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sessionA = await createOperatorVoiceSession(repo, 'tenant-alpha');
  const sessionB = await createOperatorVoiceSession(repo, 'tenant-beta');
  const partialSession = await createOperatorVoiceSession(
    repo,
    'tenant-alpha',
    'tenant_owner',
    'partial_text_relay',
  );

  const ownKnowledgeSearch = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId: sessionA, query: 'شرایط گارانتی محصول' },
    },
    { repo, env: ENV },
  );
  assert.equal(ownKnowledgeSearch.statusCode, 200);

  const dynamicInventorySearch = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId: sessionA, query: 'آیا فیلتر اصلی در انبار موجود است؟' },
    },
    { repo, env: ENV },
  );
  assert.equal(dynamicInventorySearch.statusCode, 200);
  assert.equal(dynamicInventorySearch.body.policyWarning !== null, true);
  assert.deepEqual(dynamicInventorySearch.body.matches, []);

  const foreignKnowledgeSearch = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId: sessionB, query: 'اطلاعات مشتری دیگر' },
    },
    { repo, env: ENV },
  );
  assert.equal(foreignKnowledgeSearch.statusCode, 404);

  const foreignLiveToken = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/live-token',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId: sessionB },
    },
    { repo, env: ENV },
  );
  assert.equal(foreignLiveToken.statusCode, 404);

  const partialLiveToken = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/live-token',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId: partialSession },
    },
    { repo, env: ENV },
  );
  assert.equal(partialLiveToken.statusCode, 409);
});

test('Operator voice knowledge search validates session and query input before retrieval', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sessionId = await createOperatorVoiceSession(repo, 'tenant-alpha');

  const emptyQuery = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId, query: '   ' },
    },
    { repo, env: ENV },
  );
  assert.equal(emptyQuery.statusCode, 400);

  const oversizedQuery = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders('tenant-alpha'),
      body: { sessionId, query: 'x'.repeat(501) },
    },
    { repo, env: ENV },
  );
  assert.equal(oversizedQuery.statusCode, 400);
});
