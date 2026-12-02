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
