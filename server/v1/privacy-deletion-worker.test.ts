import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import {
  computePrivacyRetryBackoffSeconds,
  GoogleFirebaseUserDeleter,
  PrivacyDeletionWorkerError,
  runPrivacyDeletionWorkerBatch,
  SupabasePortalStorageCleaner,
  type ClaimedPrivacyDeletionJob,
  type PrivacyDeletionQueuePort,
} from './privacy-deletion-worker';
import { evaluateV1ApiRequest } from './api-router';

function makeJob(overrides: Partial<ClaimedPrivacyDeletionJob> = {}): ClaimedPrivacyDeletionJob {
  return {
    id: '00000000-0000-4000-8000-000000000901',
    tenantId: '00000000-0000-4000-8000-000000000001',
    privacyRequestId: '00000000-0000-4000-8000-000000000902',
    customerId: '00000000-0000-4000-8000-000000000903',
    portalAccountId: '00000000-0000-4000-8000-000000000904',
    firebaseUid: 'fb-customer-delete-01',
    status: 'processing',
    attempts: 1,
    maxAttempts: 5,
    leaseToken: 'lease-tok-abc',
    leaseExpiresAt: new Date(Date.now() + 120_000).toISOString(),
    firebaseDeletedAt: null,
    storageCleanedAt: null,
    dbRedactedAt: null,
    ...overrides,
  };
}

test('P0.1 Privacy worker completes 3-stage pipeline only after Firebase Auth and Storage cleanup succeed', async () => {
  const stages: string[] = [];
  let completed = false;
  let claimedOnce = false;

  const queue: PrivacyDeletionQueuePort = {
    async claimNextJob() {
      if (claimedOnce) return null;
      claimedOnce = true;
      return makeJob();
    },
    async recordStage(_jobId, _lease, stage) {
      stages.push(stage);
    },
    async completeJob() {
      completed = true;
      return { completedAt: new Date().toISOString() };
    },
    async failJob() {
      throw new Error('failJob should not be called on happy path');
    },
  };

  const batch = await runPrivacyDeletionWorkerBatch({
    queue,
    firebaseDeleter: {
      async deleteUser(uid) {
        assert.equal(uid, 'fb-customer-delete-01');
        return { deleted: true, alreadyAbsent: false };
      },
    },
    storageCleaner: {
      async deleteCustomerAttachments(tenantId, customerId) {
        return { deletedCount: 3, prefix: `${tenantId}/${customerId}` };
      },
    },
    workerId: 'test-worker-1',
  });

  assert.equal(batch.processed, 1);
  assert.equal(batch.completed, 1);
  assert.equal(batch.failed, 0);
  assert.deepEqual(stages, ['firebase_deleted', 'storage_cleaned']);
  assert.equal(completed, true);
});

test('P0.1 Privacy worker fails closed on Firebase 403 IAM missing (firebaseauth.users.delete) and never completes job', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(
        JSON.stringify({ access_token: 'ya29.mock-token', token_type: 'Bearer', expires_in: 3600 }),
        { status: 200 },
      );
    }
    if (url.includes('accounts:delete')) {
      return new Response(JSON.stringify({ error: { message: 'PERMISSION_DENIED' } }), { status: 403 });
    }
    return new Response('not found', { status: 404 });
  };

  const deleter = new GoogleFirebaseUserDeleter({
    overrideEnv: {
      FIREBASE_PROJECT_ID: 'radmux-prod',
      FIREBASE_CLIENT_EMAIL: 'worker@radmux-prod.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: pem,
    },
    fetchImpl: mockFetch,
  });

  let completeCalled = false;
  let failedWithCode = '';
  let claimed = false;

  const queue: PrivacyDeletionQueuePort = {
    async claimNextJob() {
      if (claimed) return null;
      claimed = true;
      return makeJob({ attempts: 2, maxAttempts: 5 });
    },
    async recordStage() {
      throw new Error('recordStage must not be called when Firebase delete fails');
    },
    async completeJob() {
      completeCalled = true;
      return { completedAt: new Date().toISOString() };
    },
    async failJob(params) {
      failedWithCode = params.errorCode;
      assert.equal(params.retryDelaySeconds, computePrivacyRetryBackoffSeconds(2));
      return { jobStatus: 'queued', attempts: 2, maxAttempts: 5 };
    },
  };

  const batch = await runPrivacyDeletionWorkerBatch({
    queue,
    firebaseDeleter: deleter,
    storageCleaner: {
      async deleteCustomerAttachments() {
        throw new Error('storageCleaner must not run after Firebase delete failure');
      },
    },
  });

  assert.equal(batch.processed, 1);
  assert.equal(batch.completed, 0);
  assert.equal(batch.failed, 1);
  assert.equal(completeCalled, false);
  assert.equal(failedWithCode, 'FIREBASE_DELETE_IAM_MISSING');
  assert.equal(batch.results[0]?.outcome, 'retry_scheduled');
});

test('P0.1 Privacy worker fails closed on Storage error and treats already-deleted Firebase user idempotently', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const fbFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(
        JSON.stringify({ access_token: 'ya29.mock-token', token_type: 'Bearer', expires_in: 3600 }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ error: { message: 'USER_NOT_FOUND' } }), { status: 400 });
  };

  const deleter = new GoogleFirebaseUserDeleter({
    overrideEnv: {
      FIREBASE_PROJECT_ID: 'radmux-prod',
      FIREBASE_CLIENT_EMAIL: 'worker@radmux-prod.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: pem,
    },
    fetchImpl: fbFetch,
  });

  const storageCleaner = new SupabasePortalStorageCleaner({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role',
    },
    fetchImpl: async () => new Response('storage down', { status: 503 }),
  });

  let stages: string[] = [];
  let completeCalled = false;
  let claimed = false;

  const queue: PrivacyDeletionQueuePort = {
    async claimNextJob() {
      if (claimed) return null;
      claimed = true;
      return makeJob({ attempts: 5, maxAttempts: 5 });
    },
    async recordStage(_id, _lease, stage) {
      stages.push(stage);
    },
    async completeJob() {
      completeCalled = true;
      return { completedAt: new Date().toISOString() };
    },
    async failJob(params) {
      assert.equal(params.errorCode, 'STORAGE_CLEANUP_FAILED');
      return { jobStatus: 'failed', attempts: 5, maxAttempts: 5 };
    },
  };

  const batch = await runPrivacyDeletionWorkerBatch({
    queue,
    firebaseDeleter: deleter,
    storageCleaner,
  });

  assert.deepEqual(stages, ['firebase_deleted']);
  assert.equal(completeCalled, false);
  assert.equal(batch.results[0]?.outcome, 'failed_terminal');
});

function createInMemoryStorageFetch(initialObjects: string[], options?: {
  readonly failListAtOffset?: number;
  readonly failDeleteBatchIndex?: number;
  readonly leaveResidualPaths?: readonly string[];
}): {
  readonly fetchImpl: typeof fetch;
  readonly deletedPaths: string[];
  readonly listCalls: Array<{ prefix: string; limit: number; offset: number }>;
  readonly remaining: Set<string>;
} {
  const remaining = new Set<string>(initialObjects);
  const deletedPaths: string[] = [];
  const listCalls: Array<{ prefix: string; limit: number; offset: number }> = [];
  let deleteCallIndex = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};

    if (url.includes('/storage/v1/object/list/portal-attachments')) {
      const prefix = String(body.prefix ?? '').replace(/\/+$/, '');
      const limit = Number(body.limit ?? 100);
      const offset = Number(body.offset ?? 0);
      listCalls.push({ prefix, limit, offset });

      if (options?.failListAtOffset !== undefined && offset >= options.failListAtOffset) {
        return new Response('page fetch failed', { status: 503 });
      }

      const childMap = new Map<string, { name: string; id: string | null }>();
      const prefixWithSlash = `${prefix}/`;
      for (const path of remaining) {
        if (!path.startsWith(prefixWithSlash)) continue;
        const rel = path.slice(prefixWithSlash.length);
        const slashIdx = rel.indexOf('/');
        if (slashIdx === -1) {
          childMap.set(`obj:${rel}`, { name: rel, id: `id-${path}` });
        } else {
          const dirName = rel.slice(0, slashIdx);
          childMap.set(`dir:${dirName}`, { name: dirName, id: null });
        }
      }

      const sorted = Array.from(childMap.values()).sort((a, b) => a.name.localeCompare(b.name));
      const page = sorted.slice(offset, offset + limit);
      return new Response(JSON.stringify(page), { status: 200 });
    }

    if (init?.method === 'DELETE' && url.includes('/storage/v1/object/portal-attachments')) {
      deleteCallIndex += 1;
      if (options?.failDeleteBatchIndex === deleteCallIndex) {
        return new Response('partial batch delete failure', { status: 502 });
      }
      const prefixes = Array.isArray(body.prefixes) ? (body.prefixes as string[]) : [];
      for (const p of prefixes) {
        deletedPaths.push(p);
        if (!options?.leaveResidualPaths?.includes(p)) {
          remaining.delete(p);
        }
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }

    return new Response('unexpected', { status: 500 });
  };

  return { fetchImpl, deletedPaths, listCalls, remaining };
}

test('P0.1 Storage cleaner recursively lists, deletes, verifies absence, and is idempotent under tenantId/customerId', async () => {
  const storage = createInMemoryStorageFetch([
    't1/c1/invoice.pdf',
    't1/c1/nested/photo.jpg',
    't1/c2/other-customer-secret.pdf',
  ]);
  const cleaner = new SupabasePortalStorageCleaner({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role',
    },
    fetchImpl: storage.fetchImpl,
  });

  const res = await cleaner.deleteCustomerAttachments('t1', 'c1');
  assert.equal(res.deletedCount, 2);
  assert.equal(res.verifiedEmpty, true);
  assert.deepEqual(storage.deletedPaths.sort(), ['t1/c1/invoice.pdf', 't1/c1/nested/photo.jpg']);
  assert.equal(storage.remaining.has('t1/c2/other-customer-secret.pdf'), true, 'Other customer objects must remain untouched');

  // Idempotent second run on already-empty prefix succeeds with 0 deletions
  const second = await cleaner.deleteCustomerAttachments('t1', 'c1');
  assert.equal(second.deletedCount, 0);
  assert.equal(second.verifiedEmpty, true);
});

test('P0.1 Phase 2.5 Storage cleaner paginates >100 objects across multiple pages and nested folders beyond depth 4', async () => {
  const objects: string[] = [];
  for (let i = 1; i <= 235; i += 1) {
    objects.push(`t1/c1/file-${String(i).padStart(3, '0')}.pdf`);
  }
  // 6-level nested folder (previously silently truncated at depth > 4!)
  objects.push('t1/c1/d1/d2/d3/d4/d5/d6/deep-attachment.png');
  objects.push('t2/c1/other-tenant.pdf');

  const storage = createInMemoryStorageFetch(objects);
  const cleaner = new SupabasePortalStorageCleaner({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role',
    },
    fetchImpl: storage.fetchImpl,
    pageSize: 100,
    maxDepth: 12,
    maxObjects: 5000,
  });

  const res = await cleaner.deleteCustomerAttachments('t1', 'c1');
  assert.equal(res.deletedCount, 236);
  assert.equal(res.verifiedEmpty, true);
  assert.equal(storage.remaining.size, 1);
  assert.equal(storage.remaining.has('t2/c1/other-tenant.pdf'), true);
  assert.ok(
    storage.listCalls.some((c) => c.prefix === 't1/c1' && c.offset === 100) &&
      storage.listCalls.some((c) => c.prefix === 't1/c1' && c.offset === 200),
    'Storage cleaner must paginate past offset 0',
  );
});

test('P0.1 Phase 2.5 Storage cleaner fails closed on depth overflow, object cap, page-2 failure, and residual objects (never records storage_cleaned)', async () => {
  // 1. Deep nesting beyond maxDepth fails closed with STORAGE_CLEANUP_LIMIT_EXCEEDED
  const deepStorage = createInMemoryStorageFetch(['t1/c1/a/b/c/d/e/f/g/too-deep.pdf']);
  const depthLimitedCleaner = new SupabasePortalStorageCleaner({
    overrideEnv: { SUPABASE_URL: 'https://mock.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc-role' },
    fetchImpl: deepStorage.fetchImpl,
    maxDepth: 5,
  });
  await assert.rejects(
    () => depthLimitedCleaner.deleteCustomerAttachments('t1', 'c1'),
    (err: any) => err instanceof PrivacyDeletionWorkerError && err.code === 'STORAGE_CLEANUP_LIMIT_EXCEEDED',
  );

  // 2. Object count cap exceeded fails closed
  const manyObjs = Array.from({ length: 12 }, (_, i) => `t1/c1/obj-${i}.txt`);
  const capLimitedCleaner = new SupabasePortalStorageCleaner({
    overrideEnv: { SUPABASE_URL: 'https://mock.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc-role' },
    fetchImpl: createInMemoryStorageFetch(manyObjs).fetchImpl,
    pageSize: 5,
    maxObjects: 10,
  });
  await assert.rejects(
    () => capLimitedCleaner.deleteCustomerAttachments('t1', 'c1'),
    (err: any) => err instanceof PrivacyDeletionWorkerError && err.code === 'STORAGE_CLEANUP_LIMIT_EXCEEDED',
  );

  // 3. Page 2+ API failure fails closed and never records storage_cleaned in worker batch
  const page2Objects = Array.from({ length: 150 }, (_, i) => `t1/c1/item-${String(i).padStart(3, '0')}.pdf`);
  const page2Failure = createInMemoryStorageFetch(page2Objects, { failListAtOffset: 100 });
  const page2Cleaner = new SupabasePortalStorageCleaner({
    overrideEnv: { SUPABASE_URL: 'https://mock.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc-role' },
    fetchImpl: page2Failure.fetchImpl,
    pageSize: 100,
  });

  const recordedStages: string[] = [];
  let claimed = false;
  const batchOnPage2Fail = await runPrivacyDeletionWorkerBatch({
    queue: {
      async claimNextJob() {
        if (claimed) return null;
        claimed = true;
        return makeJob({ tenantId: 't1', customerId: 'c1', firebaseDeletedAt: new Date().toISOString() });
      },
      async recordStage(_id, _lease, stage) {
        recordedStages.push(stage);
      },
      async completeJob() {
        throw new Error('completeJob must not be called when page 2 fails');
      },
      async failJob(p) {
        assert.equal(p.errorCode, 'STORAGE_CLEANUP_FAILED');
        return { jobStatus: 'queued', attempts: 1, maxAttempts: 5 };
      },
    },
    firebaseDeleter: { async deleteUser() { return { deleted: true, alreadyAbsent: false }; } },
    storageCleaner: page2Cleaner,
  });
  assert.equal(batchOnPage2Fail.failed, 1);
  assert.deepEqual(recordedStages, [], 'storage_cleaned must NEVER be recorded on incomplete traversal');

  // 4. Partial batch delete failure (batch 2 fails) followed by retry succeeds cleanly
  const batchObjects = Array.from({ length: 120 }, (_, i) => `t1/c1/b-${String(i).padStart(3, '0')}.pdf`);
  const partialStorage = createInMemoryStorageFetch(batchObjects, { failDeleteBatchIndex: 2 });
  const partialCleaner = new SupabasePortalStorageCleaner({
    overrideEnv: { SUPABASE_URL: 'https://mock.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc-role' },
    fetchImpl: partialStorage.fetchImpl,
  });
  await assert.rejects(
    () => partialCleaner.deleteCustomerAttachments('t1', 'c1'),
    (err: any) => err instanceof PrivacyDeletionWorkerError && err.code === 'STORAGE_CLEANUP_FAILED',
  );
  assert.equal(partialStorage.remaining.size, 20, '20 objects from failed batch 2 still remain');
  // Retry deletes remaining 20 objects and verifies empty
  const retryRes = await partialCleaner.deleteCustomerAttachments('t1', 'c1');
  assert.equal(retryRes.deletedCount, 20);
  assert.equal(retryRes.verifiedEmpty, true);
  assert.equal(partialStorage.remaining.size, 0);

  // 5. Post-delete residual object check fails closed with STORAGE_CLEANUP_INCOMPLETE
  const residualStorage = createInMemoryStorageFetch(['t1/c1/stubborn.pdf'], {
    leaveResidualPaths: ['t1/c1/stubborn.pdf'],
  });
  const residualCleaner = new SupabasePortalStorageCleaner({
    overrideEnv: { SUPABASE_URL: 'https://mock.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc-role' },
    fetchImpl: residualStorage.fetchImpl,
  });
  await assert.rejects(
    () => residualCleaner.deleteCustomerAttachments('t1', 'c1'),
    (err: any) => err instanceof PrivacyDeletionWorkerError && err.code === 'STORAGE_CLEANUP_INCOMPLETE',
  );
});

test('P0.1 Phase 2.5 Cross-tenant Firebase identity guard preserves shared Firebase user and detaches tenant-only', async () => {
  let firebaseDeleteCalled = false;
  const stageMeta: Array<{ stage: string; meta: Record<string, unknown> }> = [];
  let claimed = false;

  const batch = await runPrivacyDeletionWorkerBatch({
    queue: {
      async claimNextJob() {
        if (claimed) return null;
        claimed = true;
        return makeJob({
          firebaseUid: 'fb-shared-across-two-tenants',
          firebaseDeleteAllowed: false,
          firebaseSharedReason: 'shared_across_other_tenant_portal',
        });
      },
      async recordStage(_id, _lease, stage, meta) {
        stageMeta.push({ stage, meta });
      },
      async completeJob() {
        return { completedAt: new Date().toISOString() };
      },
      async failJob() {
        throw new Error('failJob should not be called');
      },
    },
    firebaseDeleter: {
      async deleteUser() {
        firebaseDeleteCalled = true;
        return { deleted: true, alreadyAbsent: false };
      },
    },
    storageCleaner: {
      async deleteCustomerAttachments(tenantId, customerId) {
        return { deletedCount: 0, prefix: `${tenantId}/${customerId}`, verifiedEmpty: true };
      },
    },
  });

  assert.equal(batch.completed, 1);
  assert.equal(firebaseDeleteCalled, false, 'Global Firebase Auth user must NOT be deleted when shared with another tenant or operator');
  assert.equal(stageMeta[0]?.stage, 'firebase_deleted');
  assert.equal(stageMeta[0]?.meta.action, 'detached_tenant_only');
  assert.equal(stageMeta[0]?.meta.sharedIdentityPreserved, true);
});

test('P0.1 Internal worker HTTP route fails closed without RADMUX_WORKER_SECRET and executes when authorized', async () => {
  const unconfigured = await evaluateV1ApiRequest(
    { method: 'POST', url: '/api/v1/internal/workers/privacy-deletions', headers: {} },
    { env: {} },
  );
  assert.equal(unconfigured.statusCode, 503);

  const unauthorized = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/internal/workers/privacy-deletions',
      headers: { authorization: 'Bearer wrong-secret-value-123456' },
    },
    { env: { RADMUX_WORKER_SECRET: 'super-secret-worker-token-9999' } },
  );
  assert.equal(unauthorized.statusCode, 401);

  const authorized = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/internal/workers/privacy-deletions',
      headers: { authorization: 'Bearer super-secret-worker-token-9999' },
      body: { maxJobs: 3 },
    },
    {
      env: { RADMUX_WORKER_SECRET: 'super-secret-worker-token-9999' },
      privacyWorkerDeps: {
        queue: {
          async claimNextJob() {
            return null;
          },
          async recordStage() {},
          async completeJob() {
            return { completedAt: new Date().toISOString() };
          },
          async failJob() {
            return { jobStatus: 'queued', attempts: 1, maxAttempts: 5 };
          },
        },
        firebaseDeleter: { async deleteUser() { return { deleted: true, alreadyAbsent: false }; } },
        storageCleaner: { async deleteCustomerAttachments() { return { deletedCount: 0, prefix: '', verifiedEmpty: true }; } },
      },
    },
  );
  assert.equal(authorized.statusCode, 200);
  assert.equal((authorized.body as any).batch.processed, 0);
  assert.ok(PrivacyDeletionWorkerError);
});
