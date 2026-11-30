import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { assertInternalWorkerAuthorized, evaluateV1ApiRequest } from './api-router';

const WORKER_SECRET = 'worker-secret-0123456789abcdef';
const CRON_SECRET = 'cron-secret-0123456789abcdef';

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

function signedReindexUrl(options: {
  readonly secret?: string;
  readonly expiresAt?: number;
  readonly signatureOverride?: string;
  readonly tenantId?: string;
  readonly documentId?: string;
} = {}): string {
  const offset = 0;
  const batchSize = 16;
  const expiresAt = options.expiresAt ?? Math.floor(Date.now() / 1000) + 60;
  const tenantId = options.tenantId ?? REINDEX_TENANT_ID;
  const documentId = options.documentId ?? REINDEX_DOCUMENT_ID;
  const canonical = [
    'RADMUX_KNOWLEDGE_REINDEX_V1',
    tenantId,
    documentId,
    String(offset),
    String(batchSize),
    String(expiresAt),
  ].join('\n');
  const signature = options.signatureOverride ?? createHmac(
    'sha256',
    options.secret ?? WORKER_SECRET,
  ).update(canonical).digest('hex');
  const query = new URLSearchParams({
    tenantId,
    documentId,
    offset: String(offset),
    batchSize: String(batchSize),
    expiresAt: String(expiresAt),
    signature,
  });
  return '/api/v1/internal/ops/knowledge-reindex-once?' + query.toString();
}

function draftKnowledgeRepository(status: 'draft' | 'published' = 'draft') {
  const calls: { caller?: any; documentId?: string; offset?: number; batchSize?: number }[] = [];
  const repo = {
    listKnowledgeDocuments: async (caller: any) => [{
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

test('signed internal reindex processes a bounded batch for a draft document without publishing it', async () => {
  const { repo, calls } = draftKnowledgeRepository();
  const response = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: signedReindexUrl(),
      headers: {},
    } as any,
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

test('signed internal reindex rejects invalid signatures before repository access', async () => {
  const { repo, calls } = draftKnowledgeRepository();
  const response = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: signedReindexUrl({ signatureOverride: '0'.repeat(64) }),
      headers: {},
    } as any,
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );
  assert.equal(response.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('signed internal reindex rejects expired signatures', async () => {
  const { repo, calls } = draftKnowledgeRepository();
  const response = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: signedReindexUrl({ expiresAt: Math.floor(Date.now() / 1000) - 1 }),
      headers: {},
    } as any,
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );
  assert.equal(response.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('signed internal reindex refuses published documents', async () => {
  const { repo, calls } = draftKnowledgeRepository('published');
  const response = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: signedReindexUrl(),
      headers: {},
    } as any,
    {
      repo: repo as any,
      env: { NODE_ENV: 'production', RADMUX_WORKER_SECRET: WORKER_SECRET } as any,
    } as any,
  );
  assert.equal(response.statusCode, 409);
  assert.equal(calls.length, 0);
});
