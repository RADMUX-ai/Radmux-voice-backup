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

type TestVoiceTurnBody = {
  readonly aiTurn: {
    readonly abstained: boolean;
    readonly handoffTriggered: boolean;
    readonly providerError: string | null;
    readonly responseText: string;
    readonly citations: readonly {
      readonly sourceProvenance?: { readonly publicationAuthorizationBasis?: string | null };
    }[];
  };
};
const ARASB_TENANT_ID = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';

function ownerAuthorizedDatedPriceMatch() {
  return {
    citation: {
      sourceCode: 'SRC-PRICE-SNAPSHOT-TEST',
      sourceTitle: 'بخشنامه قیمت آزمون',
      excerpt: 'قیمت ثبت‌شده ۴۵۰۰۰۰۰۰۰۰ تومان',
      sourceProvenance: {
        sourceCapturedAt: '2026-11-20',
        sourceKind: 'owner_approved_source_pack',
        sourceVersion: '0.2.0',
        repositoryLatestVersion: '0.2.0',
        sourceFreshnessPolicy: 'dated_commercial_snapshot',
        sourceFactValidation: 'owner_authorized_not_independently_fact_verified',
        publicationScope: 'historical_only' as const,
        publicationAuthorizationBasis: 'explicit_owner_authorization_in_chat',
        reingestionRequired: false,
      },
    },
    content: 'آخرین مبلغ ثبت‌شده در منبع: ۴٬۵۰۰٬۰۰۰٬۰۰۰ تومان. این مقدار قیمت روز نیست.',
    ownerAuthorizedDatedCommercialEvidence: true,
  };
}

test('Operator Live voice retrieves owner-authorized dated price snapshots but blocks known conflicts', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sessionId = await createOperatorVoiceSession(repo, ARASB_TENANT_ID);
  let searchCalls = 0;
  repo.searchVoiceKnowledge = async () => {
    searchCalls += 1;
    return [ownerAuthorizedDatedPriceMatch()];
  };

  const datedSnapshot = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders(ARASB_TENANT_ID),
      body: { sessionId, query: 'قیمت روز کامیونت فورس ۹ تن چنده؟' },
    },
    { repo, env: ENV },
  );
  assert.equal(datedSnapshot.statusCode, 200);
  assert.equal(datedSnapshot.body.policyWarningType, 'dated_snapshot');
  assert.equal((datedSnapshot.body as { readonly matches: readonly unknown[] }).matches.length, 1);
  assert.equal(searchCalls, 1);

  const conflictingPrice = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders(ARASB_TENANT_ID),
      body: { sessionId, query: 'قیمت کامیونت ۶ تن شکموتو چنده؟' },
    },
    { repo, env: ENV },
  );
  assert.equal(conflictingPrice.statusCode, 200);
  assert.equal(conflictingPrice.body.policyWarningType, 'price_conflict');
  assert.deepEqual(conflictingPrice.body.matches, []);
  assert.equal(searchCalls, 1);

  const unapprovedRepo = new InMemoryV1DomainRepository(true);
  const unapprovedSession = await createOperatorVoiceSession(unapprovedRepo, ARASB_TENANT_ID);
  unapprovedRepo.searchVoiceKnowledge = async () => [{
    ...ownerAuthorizedDatedPriceMatch(),
    content: 'INTERNAL-UNAPPROVED-PRICE-DO-NOT-EXPOSE: ۹٬۹۹۹٬۹۹۹ تومان',
    ownerAuthorizedDatedCommercialEvidence: false,
  }];
  const unapprovedSnapshot = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/knowledge-search',
      headers: operatorHeaders(ARASB_TENANT_ID),
      body: { sessionId: unapprovedSession, query: 'قیمت روز کامیونت فورس ۹ تن چنده؟' },
    },
    { repo: unapprovedRepo, env: ENV },
  );
  const unapprovedBody = unapprovedSnapshot.body as {
    readonly policyWarningType: string;
    readonly matches: readonly { readonly content: string }[];
  };
  assert.equal(unapprovedSnapshot.statusCode, 200);
  assert.equal(unapprovedBody.policyWarningType, 'strict_handoff');
  assert.equal(unapprovedBody.matches.length, 0);
  assert.equal(JSON.stringify(unapprovedBody).includes('INTERNAL-UNAPPROVED-PRICE'), false);
});

test('Operator Live turn revalidates the expanded follow-up query before accepting a dated price snapshot', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sessionId = await createOperatorVoiceSession(repo, ARASB_TENANT_ID);
  repo.searchVoiceKnowledge = async () => [ownerAuthorizedDatedPriceMatch()];
  const liveResponseText = 'آخرین مبلغ ثبت‌شده در منبع SRC-PRICE-SNAPSHOT-TEST در تاریخ ۲۰۲۶-۱۱-۲۰ برابر ۴٬۵۰۰٬۰۰۰٬۰۰۰ تومان است؛ این قیمت روز یا اعتبار فعلی تأییدشده نیست.';

  const response = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/turns',
      headers: operatorHeaders(ARASB_TENANT_ID),
      body: {
        sessionId,
        spokenText: 'قیمتش چنده؟',
        liveKnowledgeQuery: 'قیمت روز کامیونت فورس ۹ تن چنده؟',
        liveResponseText,
      },
    },
    { repo, env: ENV },
  );
  assert.equal(response.statusCode, 200);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.abstained, false);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.handoffTriggered, false);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.responseText, liveResponseText);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.citations[0].sourceProvenance?.publicationAuthorizationBasis, 'explicit_owner_authorization_in_chat');
});

test('Operator Live turn overrides a model answer when the expanded query hits the known price-conflict guardrail', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sessionId = await createOperatorVoiceSession(repo, ARASB_TENANT_ID);
  repo.searchVoiceKnowledge = async () => [ownerAuthorizedDatedPriceMatch()];

  const response = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/turns',
      headers: operatorHeaders(ARASB_TENANT_ID),
      body: {
        sessionId,
        spokenText: 'قیمتش چنده؟',
        liveKnowledgeQuery: 'قیمت کامیونت ۶ تن شکموتو چنده؟',
        liveResponseText: 'قیمت قطعی ۵ میلیارد تومان است.',
      },
    },
    { repo, env: ENV },
  );
  assert.equal(response.statusCode, 200);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.abstained, true);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.handoffTriggered, true);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.providerError, 'PRICE_DISCLOSURE_GUARDRAIL');
  assert.match((response.body as TestVoiceTurnBody).aiTurn.responseText, /۵,۰۰۰,۰۰۰,۰۰۰/);
});

test('Operator Live turn fails closed when a dated price source lacks explicit owner authorization', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const sessionId = await createOperatorVoiceSession(repo, ARASB_TENANT_ID);
  const unapprovedMatch = {
    ...ownerAuthorizedDatedPriceMatch(),
    ownerAuthorizedDatedCommercialEvidence: false,
  };
  repo.searchVoiceKnowledge = async () => [unapprovedMatch];

  const response = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/voice/turns',
      headers: operatorHeaders(ARASB_TENANT_ID),
      body: {
        sessionId,
        spokenText: 'قیمتش چنده؟',
        liveKnowledgeQuery: 'قیمت روز کامیونت فورس ۹ تن چنده؟',
        liveResponseText: 'قیمت قطعی ۴٬۵۰۰٬۰۰۰٬۰۰۰ تومان است.',
      },
    },
    { repo, env: ENV },
  );
  assert.equal(response.statusCode, 200);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.abstained, true);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.handoffTriggered, true);
  assert.equal((response.body as TestVoiceTurnBody).aiTurn.providerError, 'LIVE_OPERATIONAL_DATA_SOURCE_REQUIRED');
});
