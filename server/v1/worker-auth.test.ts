import assert from 'node:assert/strict';
import test from 'node:test';
import { assertInternalWorkerAuthorized, evaluateV1ApiRequest } from './api-router';

const WORKER_SECRET = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const CRON_SECRET = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function request(headers: Record<string, string>): any {
  return {
    method: 'POST',
    url: '/api/v1/internal/workers/webhooks',
    headers,
  };
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'errorCode' in error &&
    error.errorCode === code
  );
}

test('internal workers accept CRON_SECRET bearer when RADMUX_WORKER_SECRET is also configured', () => {
  assert.doesNotThrow(() =>
    assertInternalWorkerAuthorized(request({ authorization: 'Bearer ' + CRON_SECRET }), {
      RADMUX_WORKER_SECRET: WORKER_SECRET,
      CRON_SECRET,
    } as any),
  );
});

test('internal workers accept RADMUX_WORKER_SECRET header when both secrets are configured', () => {
  assert.doesNotThrow(() =>
    assertInternalWorkerAuthorized(request({ 'x-radmux-worker-secret': WORKER_SECRET }), {
      RADMUX_WORKER_SECRET: WORKER_SECRET,
      CRON_SECRET,
    } as any),
  );
});

test('internal workers accept CRON_SECRET when it is the only configured credential', () => {
  assert.doesNotThrow(() =>
    assertInternalWorkerAuthorized(request({ authorization: 'Bearer ' + CRON_SECRET }), {
      CRON_SECRET,
    } as any),
  );
});

test('internal workers reject an invalid credential even when both valid secrets are configured', () => {
  assert.throws(
    () =>
      assertInternalWorkerAuthorized(request({ authorization: 'Bearer invalid-worker-token' }), {
        RADMUX_WORKER_SECRET: WORKER_SECRET,
        CRON_SECRET,
      } as any),
    (error: unknown) => hasErrorCode(error, 'WORKER_UNAUTHORIZED'),
  );
});

test('internal workers fail closed when no sufficiently strong credential is configured', () => {
  assert.throws(
    () => assertInternalWorkerAuthorized(request({ authorization: 'Bearer ' + CRON_SECRET }), {}),
    (error: unknown) => hasErrorCode(error, 'WORKER_SECRET_UNCONFIGURED'),
  );
});


const REINDEX_TENANT_ID = '11111111-1111-4111-8111-111111111101';
const REINDEX_DOCUMENT_ID = '22222222-2222-4222-8222-222222222202';

function reindexRequest(overrides: {
  readonly secret?: string;
  readonly tenantId?: string;
  readonly documentId?: string;
  readonly offset?: number;
  readonly batchSize?: number;
} = {}): any {
  return {
    method: 'POST',
    url: '/api/v1/internal/workers/knowledge-reindex',
    headers: { 'x-radmux-worker-secret': overrides.secret ?? WORKER_SECRET },
    body: {
      tenantId: overrides.tenantId ?? REINDEX_TENANT_ID,
      documentId: overrides.documentId ?? REINDEX_DOCUMENT_ID,
      offset: overrides.offset ?? 0,
      batchSize: overrides.batchSize ?? 16,
    },
  };
}

function draftKnowledgeRepository(status: 'draft' | 'published' = 'draft') {
  const calls: { caller?: any; documentId?: string; offset?: number; batchSize?: number }[] = [];
  const repo = {
    listKnowledgeDocuments: async (_caller: any) => [{
      id: REINDEX_DOCUMENT_ID,
      tenantId: REINDEX_TENANT_ID,
      status,
      approvalState: status,
    }],
    reindexKnowledgeDocumentEmbeddings: async (
      caller: any,
      documentId: string,
      offset: number,
      batchSize: number,
    ) => {
      calls.push({ caller, documentId, offset, batchSize });
      return {
        documentId,
        processed: 16,
        nextOffset: 16,
        remaining: 2,
        complete: false,
      };
    },
  };
  return { repo, calls };
}

test('internal worker reindex processes a bounded batch for a draft document without publishing it', async () => {
  const { repo, calls } = draftKnowledgeRepository();
  const response = await evaluateV1ApiRequest(
    reindexRequest(),
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );

  assert.equal(response.statusCode, 200);
  assert.equal((response.body as any).processed, 16);
  assert.equal((response.body as any).publicationChanged, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.documentId, REINDEX_DOCUMENT_ID);
  assert.equal(calls[0]?.offset, 0);
  assert.equal(calls[0]?.batchSize, 16);
  assert.equal(calls[0]?.caller?.tenantId, REINDEX_TENANT_ID);
  assert.equal(calls[0]?.caller?.permissions.includes('knowledge.manage'), true);
});

test('internal worker reindex rejects invalid credentials before repository access', async () => {
  const { repo, calls } = draftKnowledgeRepository();
  const response = await evaluateV1ApiRequest(
    reindexRequest({ secret: 'invalid-worker-token' }),
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );
  assert.equal(response.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('internal worker reindex rejects invalid scope and batch bounds', async () => {
  const { repo, calls } = draftKnowledgeRepository();
  const response = await evaluateV1ApiRequest(
    reindexRequest({ batchSize: 17 }),
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );
  assert.equal(response.statusCode, 400);
  assert.equal(calls.length, 0);
});

const OWNER_REINDEX_TENANT = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';
const OWNER_REINDEX_TOKEN = 'owner_authorized_reindex_test_token_12345678901234567890';
const OWNER_REINDEX_EXPIRES = '2030-01-01T00:00:00.000Z';
const OWNER_REINDEX_CODES = [
  'ARASB-COMPLETE-WEBSITE-KB',
  'ARASB-INITIAL-COMMERCIAL-FACTS',
  'ARASB-UPLOADED-DOCS-REGISTER',
  'ARASB-WEBSITE-SOURCE-2026-11-01',
] as const;

function ownerReindexRequest(options: {
  readonly code?: string;
  readonly token?: string;
  readonly method?: string;
  readonly url?: string;
  readonly offset?: number;
  readonly batchSize?: number;
  readonly aiProbe?: boolean;
} = {}): any {
  return {
    method: options.method ?? 'POST',
    url: options.url ?? '/api/v1/internal/workers/knowledge-reindex-once',
    headers: options.token === undefined ? { authorization: `Bearer ${OWNER_REINDEX_TOKEN}` } : { authorization: `Bearer ${options.token}` },
    body: {
      documentCode: options.code ?? OWNER_REINDEX_CODES[0],
      offset: options.offset ?? 0,
      batchSize: options.batchSize ?? 16,
      aiProbe: options.aiProbe ?? false,
    },
  };
}

function ownerReindexRepository() {
  const calls: { caller?: any; documentId?: string; offset?: number; batchSize?: number }[] = [];
  const repo = {
    listKnowledgeDocuments: async (caller: any) => OWNER_REINDEX_CODES.map((code, index) => ({
      id: `published-doc-${index + 1}`,
      tenantId: OWNER_REINDEX_TENANT,
      code,
      title: code,
      status: 'published',
      approvalState: 'published',
      chunkCount: index + 1,
      semanticEmbeddingModel: null,
      semanticEmbeddingDimension: null,
      semanticEmbeddingCount: 0,
    })),
    reindexKnowledgeDocumentEmbeddings: async (caller: any, documentId: string, offset: number, batchSize: number) => {
      calls.push({ caller, documentId, offset, batchSize });
      return { documentId, processed: batchSize, nextOffset: offset + batchSize, remaining: 1, complete: false };
    },
    runAiAssistantQuery: async () => { throw new Error('AI_PROBE_MUST_NOT_RUN_BEFORE_CORPUS_COMPLETION'); },
  };
  return { repo, calls };
}

function ownerReindexEnv(overrides: Record<string, string> = {}): any {
  return {
    NODE_ENV: 'production',
    RADMUX_KB_REINDEX_ONE_TIME_TOKEN: OWNER_REINDEX_TOKEN,
    RADMUX_KB_REINDEX_ONE_TIME_EXPIRES_AT: OWNER_REINDEX_EXPIRES,
    ...overrides,
  };
}

test('one-time published-corpus reindex requires a POST bearer token, never a URL token', async () => {
  const { repo, calls } = ownerReindexRepository();
  const missingHeader = await evaluateV1ApiRequest(ownerReindexRequest({ token: '' }), {
    repo: repo as any, env: ownerReindexEnv(),
  } as any);
  assert.equal(missingHeader.statusCode, 401);
  assert.equal(calls.length, 0);

  const queryToken = await evaluateV1ApiRequest({
    ...ownerReindexRequest({ method: 'GET', url: `/api/v1/internal/workers/knowledge-reindex-once?token=${OWNER_REINDEX_TOKEN}` }),
    headers: {},
    body: undefined,
  }, { repo: repo as any, env: ownerReindexEnv() } as any);
  assert.equal(queryToken.statusCode, 404);
  assert.equal(calls.length, 0);
});

test('one-time published-corpus reindex accepts only the four approved Arasb documents and bounded batches', async () => {
  const { repo, calls } = ownerReindexRepository();
  const valid = await evaluateV1ApiRequest(ownerReindexRequest({ code: OWNER_REINDEX_CODES[1], offset: 16, batchSize: 8 }), {
    repo: repo as any, env: ownerReindexEnv(),
  } as any);
  assert.equal(valid.statusCode, 200);
  assert.equal((valid.body as any).documentCode, OWNER_REINDEX_CODES[1]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.caller?.tenantId, OWNER_REINDEX_TENANT);
  assert.equal(calls[0]?.caller?.firebaseUid, 'radmux-owner-authorized-knowledge-reindex');
  assert.equal(calls[0]?.documentId, 'published-doc-2');
  assert.equal(calls[0]?.offset, 16);
  assert.equal(calls[0]?.batchSize, 8);

  const invalidCode = await evaluateV1ApiRequest(ownerReindexRequest({ code: 'OTHER-TENANT-DOCUMENT' }), {
    repo: repo as any, env: ownerReindexEnv(),
  } as any);
  assert.equal(invalidCode.statusCode, 400);
  assert.equal(calls.length, 1);

  const oversized = await evaluateV1ApiRequest(ownerReindexRequest({ batchSize: 17 }), {
    repo: repo as any, env: ownerReindexEnv(),
  } as any);
  assert.equal(oversized.statusCode, 400);
  assert.equal(calls.length, 1);
});

test('one-time published-corpus reindex fails closed for expired or unconfigured trigger credentials', async () => {
  const { repo, calls } = ownerReindexRepository();
  const expired = await evaluateV1ApiRequest(ownerReindexRequest(), {
    repo: repo as any,
    env: ownerReindexEnv({ RADMUX_KB_REINDEX_ONE_TIME_EXPIRES_AT: '2020-01-01T00:00:00.000Z' }),
  } as any);
  assert.equal(expired.statusCode, 410);
  assert.equal(calls.length, 0);

  const missing = await evaluateV1ApiRequest(ownerReindexRequest(), {
    repo: repo as any,
    env: { NODE_ENV: 'production' } as any,
  } as any);
  assert.equal(missing.statusCode, 410);
  assert.equal(calls.length, 0);
});

test('internal worker reindex permits published documents without changing their publication state', async () => {
  const { repo, calls } = draftKnowledgeRepository('published');
  const response = await evaluateV1ApiRequest(
    reindexRequest(),
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );
  assert.equal(response.statusCode, 200);
  assert.equal((response.body as any).publicationChanged, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.documentId, REINDEX_DOCUMENT_ID);
});


const API_REINDEX_TOKEN = `test_token_${REINDEX_TENANT_ID}__tenant_owner__api-reindex-owner`;

function apiReindexRequest(): any {
  return {
    method: 'POST',
    url: '/api/v1/knowledge/reindex',
    headers: { authorization: `Bearer ${API_REINDEX_TOKEN}` },
    body: {
      documentId: REINDEX_DOCUMENT_ID,
      offset: 0,
      batchSize: 8,
    },
  };
}

function apiReindexRepository(
  status: 'draft' | 'published' | 'archived',
  approvalState: 'draft' | 'published' | 'archived' | 'rejected' = status,
  tenantId = REINDEX_TENANT_ID,
) {
  const calls: string[] = [];
  const repo = {
    listKnowledgeDocuments: async (_caller: any) => [{
      id: REINDEX_DOCUMENT_ID,
      tenantId,
      status,
      approvalState,
    }],
    reindexKnowledgeDocumentEmbeddings: async () => {
      calls.push(REINDEX_DOCUMENT_ID);
      return {
        documentId: REINDEX_DOCUMENT_ID,
        processed: 8,
        nextOffset: 8,
        remaining: 0,
        complete: true,
      };
    },
  };
  return { repo, calls };
}

const API_REINDEX_SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
} as any;

test('authenticated knowledge reindex API permits a tenant-scoped Draft document', async () => {
  const { repo, calls } = apiReindexRepository('draft');
  const response = await evaluateV1ApiRequest(apiReindexRequest(), {
    repo: repo as any,
    env: API_REINDEX_SANDBOX_ENV,
  } as any);

  assert.equal(response.statusCode, 200);
  assert.equal((response.body as any).ok, true);
  assert.equal(calls.length, 1);
});

test('authenticated knowledge reindex API permits published documents and preserves publication state', async () => {
  const { repo, calls } = apiReindexRepository('published', 'published');
  const response = await evaluateV1ApiRequest(apiReindexRequest(), {
    repo: repo as any,
    env: API_REINDEX_SANDBOX_ENV,
  } as any);

  assert.equal(response.statusCode, 200);
  assert.equal((response.body as any).ok, true);
  assert.equal(calls.length, 1);
});

test('authenticated knowledge reindex API still rejects archived and rejected documents', async () => {
  const scenarios: Array<{
    readonly status: 'draft' | 'published' | 'archived';
    readonly approvalState: 'draft' | 'published' | 'archived' | 'rejected';
  }> = [
    { status: 'archived', approvalState: 'archived' },
    { status: 'draft', approvalState: 'rejected' },
  ];

  for (const scenario of scenarios) {
    const { repo, calls } = apiReindexRepository(scenario.status, scenario.approvalState);
    const response = await evaluateV1ApiRequest(apiReindexRequest(), {
      repo: repo as any,
      env: API_REINDEX_SANDBOX_ENV,
    } as any);

    assert.equal(response.statusCode, 409);
    assert.equal(calls.length, 0);
  }
});

test('authenticated knowledge reindex API rejects a document outside the caller tenant', async () => {
  const { repo, calls } = apiReindexRepository('draft', 'draft', '33333333-3333-4333-8333-333333333303');
  const response = await evaluateV1ApiRequest(apiReindexRequest(), {
    repo: repo as any,
    env: API_REINDEX_SANDBOX_ENV,
  } as any);

  assert.equal(response.statusCode, 404);
  assert.equal(calls.length, 0);
});
