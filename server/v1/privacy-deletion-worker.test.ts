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

test('P0.1 Storage cleaner recursively lists and deletes customer attachments under tenantId/customerId', async () => {
  const deletedPrefixes: string[] = [];
  const cleaner = new SupabasePortalStorageCleaner({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role',
    },
    fetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (url.includes('/storage/v1/object/list/portal-attachments')) {
        if (body.prefix === 't1/c1') {
          return new Response(
            JSON.stringify([
              { name: 'invoice.pdf', id: 'obj-1' },
              { name: 'nested', id: null },
            ]),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify([{ name: 'photo.jpg', id: 'obj-2' }]), { status: 200 });
      }
      if (init?.method === 'DELETE' && url.includes('/storage/v1/object/portal-attachments')) {
        deletedPrefixes.push(...(body.prefixes ?? []));
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    },
  });

  const res = await cleaner.deleteCustomerAttachments('t1', 'c1');
  assert.equal(res.deletedCount, 2);
  assert.deepEqual(deletedPrefixes, ['t1/c1/invoice.pdf', 't1/c1/nested/photo.jpg']);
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
        storageCleaner: { async deleteCustomerAttachments() { return { deletedCount: 0, prefix: '' }; } },
      },
    },
  );
  assert.equal(authorized.statusCode, 200);
  assert.equal((authorized.body as any).batch.processed, 0);
  assert.ok(PrivacyDeletionWorkerError);
});
