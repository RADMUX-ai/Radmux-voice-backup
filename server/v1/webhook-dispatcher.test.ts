import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import {
  encryptWebhookSecret,
  InMemoryV1DomainRepository,
  ROLE_PERMISSION_MATRIX,
} from './domain-repository';
import {
  computeWebhookRetryBackoffSeconds,
  runWebhookDispatcherBatch,
  type ClaimedWebhookDelivery,
  type WebhookOutboxPort,
} from './webhook-dispatcher';
import { evaluateV1ApiRequest } from './api-router';
import type { V1CallerContext } from './types';

const TEST_KEY_HEX = Buffer.alloc(32, 9).toString('hex');

function makeDelivery(overrides: Partial<ClaimedWebhookDelivery> = {}): ClaimedWebhookDelivery {
  const secret = 'whsec_test_dispatcher_secret_value';
  const ciphertext = encryptWebhookSecret(secret, { RADMUX_WEBHOOK_ENCRYPTION_KEY: TEST_KEY_HEX });
  return {
    id: '00000000-0000-4000-8000-000000000777',
    tenantId: '00000000-0000-4000-8000-000000000001',
    webhookEndpointId: '00000000-0000-4000-8000-000000000778',
    endpointName: 'ERP Webhook',
    targetUrl: 'https://hooks.example.com/events',
    signingSecretCiphertext: ciphertext,
    eventId: 'ticket.created:t-100',
    eventType: 'ticket.created',
    payloadJson: { ticketId: 't-100', priority: 'high' },
    attempts: 1,
    maxAttempts: 5,
    leaseToken: 'wh-lease-123',
    leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  };
}

test('P1.1 Webhook outbox dispatcher decrypts secret, signs timestamped HMAC-SHA256, and completes delivery', async () => {
  let claimed = false;
  let capturedSignature = '';
  let capturedBody = '';
  let completionRecord: any = null;

  const outbox: WebhookOutboxPort = {
    async enqueueEvent() {
      return { enqueuedCount: 1, deliveryIds: ['d-1'] };
    },
    async claimNextDelivery() {
      if (claimed) return null;
      claimed = true;
      return makeDelivery();
    },
    async completeDelivery(params) {
      completionRecord = params;
      return { status: params.success ? 'delivered' : 'queued', attempts: 1, maxAttempts: 5 };
    },
  };

  const batch = await runWebhookDispatcherBatch({
    outbox,
    overrideEnv: {
      NODE_ENV: 'test',
      RADMUX_WEBHOOK_ENCRYPTION_KEY: TEST_KEY_HEX,
    },
    fetchImpl: async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedSignature = headers['X-Radmux-Signature'] ?? '';
      capturedBody = String(init?.body ?? '');
      return new Response('accepted', { status: 202 });
    },
  });

  assert.equal(batch.processed, 1);
  assert.equal(batch.delivered, 1);
  assert.equal(batch.failed, 0);
  assert.equal(completionRecord.success, true);
  assert.equal(completionRecord.httpStatus, 202);

  // Independently verify HMAC-SHA256 signature over `${t}.${payload}`
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(capturedSignature);
  assert.ok(match, 'X-Radmux-Signature must include timestamp t= and 64-hex v1=');
  const expectedSig = createHmac('sha256', 'whsec_test_dispatcher_secret_value')
    .update(`${match[1]}.${capturedBody}`)
    .digest('hex');
  assert.equal(match[2], expectedSig);
});

test('P1.1 Webhook dispatcher schedules exponential backoff on 5xx and blocks SSRF private URLs', async () => {
  const deliveries = [
    makeDelivery({ id: 'd-500', attempts: 2 }),
    makeDelivery({ id: 'd-ssrf', targetUrl: 'https://127.0.0.1/internal', attempts: 1 }),
  ];
  const completions: any[] = [];
  let fetchCalledForSsrf = false;

  const outbox: WebhookOutboxPort = {
    async enqueueEvent() {
      return { enqueuedCount: 0, deliveryIds: [] };
    },
    async claimNextDelivery() {
      return deliveries.shift() ?? null;
    },
    async completeDelivery(params) {
      completions.push(params);
      return { status: 'queued', attempts: 2, maxAttempts: 5 };
    },
  };

  const batch = await runWebhookDispatcherBatch({
    outbox,
    overrideEnv: {
      NODE_ENV: 'test',
      RADMUX_WEBHOOK_ENCRYPTION_KEY: TEST_KEY_HEX,
    },
    fetchImpl: async (url) => {
      if (String(url).includes('127.0.0.1')) fetchCalledForSsrf = true;
      return new Response('server error', { status: 500 });
    },
  });

  assert.equal(batch.processed, 2);
  assert.equal(batch.failed, 2);
  assert.equal(fetchCalledForSsrf, false, 'SSRF private IP URL must be blocked before fetch');
  assert.equal(completions[0].httpStatus, 500);
  assert.equal(completions[0].retryDelaySeconds, computeWebhookRetryBackoffSeconds(2));
  assert.equal(completions[1].success, false);
});

test('P1.1 Webhook secret rotation rotates signing secret and internal worker endpoint fails closed', async () => {
  const repo = new InMemoryV1DomainRepository();
  const caller: V1CallerContext = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    appUserId: 'u-owner',
    firebaseUid: 'fb-owner',
    email: 'owner@arasbdiesel.com',
    displayName: 'مالک',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: true,
  };

  const created = await repo.createWebhookEndpoint(caller, {
    name: 'CRM Hook',
    targetUrl: 'https://hooks.example.com/crm',
    subscribedEvents: ['ticket.created'],
  });
  const rotated = await repo.rotateWebhookEndpointSecret(caller, created.endpoint.id);
  assert.notEqual(rotated.signingSecret, created.signingSecret);
  assert.ok(rotated.signingSecret.startsWith('whsec_'));

  const unauth = await evaluateV1ApiRequest(
    { method: 'POST', url: '/api/v1/internal/workers/webhooks', headers: {} },
    { env: { RADMUX_WORKER_SECRET: 'worker-secret-key-12345678' } },
  );
  assert.equal(unauth.statusCode, 401);

  const ok = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/internal/workers/webhooks',
      headers: { 'x-radmux-worker-secret': 'worker-secret-key-12345678' },
    },
    {
      env: { RADMUX_WORKER_SECRET: 'worker-secret-key-12345678' },
      webhookWorkerDeps: {
        outbox: {
          async enqueueEvent() { return { enqueuedCount: 0, deliveryIds: [] }; },
          async claimNextDelivery() { return null; },
          async completeDelivery() { return { status: 'delivered', attempts: 1, maxAttempts: 5 }; },
        },
      },
    },
  );
  assert.equal(ok.statusCode, 200);
  assert.equal((ok.body as any).batch.processed, 0);
});

test('P1.1 Phase 2.5 Webhook outbox durability: repository NEVER silently swallows outbox RPC failures', async () => {
  const { SupabaseV1DomainRepository } = await import('./domain-repository');
  const nowIso = '2026-11-19T12:00:00.000Z';

  const repo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      SUPABASE_PUBLISHABLE_KEY: 'pub-key',
    },
    fetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/rest/v1/customers') && init?.method === 'POST') {
        const b = JSON.parse(String(init.body));
        return new Response(JSON.stringify([{ ...b, created_at: nowIso, updated_at: nowIso }]), { status: 201 });
      }
      if (url.includes('/rest/v1/rpc/radmux_enqueue_webhook_event')) {
        return new Response(JSON.stringify({ code: 'PGRST202', message: 'function not found' }), { status: 404 });
      }
      return new Response('[]', { status: 200 });
    },
  });

  const caller: V1CallerContext = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    appUserId: '00000000-0000-4000-8000-000000000201',
    firebaseUid: 'fb-wh-test',
    firebaseIdToken: 'firebase.user.jwt',
    email: 'owner@arasbdiesel.com',
    displayName: 'مالک',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
  };

  await assert.rejects(
    () => repo.createCustomer(caller, { fullName: 'مشتری تست outbox', phone: '09120001234' }),
    (err: any) => err?.statusCode === 503 && err?.errorCode === 'WEBHOOK_OUTBOX_UNAVAILABLE',
  );
});
