import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatTenantRealtimeTopic,
  SupabaseRealtimeBroadcastTransport,
  V1RealtimeBus,
  type V1DistributedRealtimeTransport,
  type V1RealtimeEventPayload,
} from './realtime-bus';
import { buildProductHealthReadinessMatrix } from './product-readiness';

/**
 * Simulated shared distributed broker (e.g. Supabase Realtime / Redis pub-sub)
 * used to prove two completely independent server instances (`Instance A` and
 * `Instance B`) exchange authorized tenant/customer events across process boundaries.
 */
class InMemorySharedBroker {
  private readonly handlersByTopic = new Map<string, Set<(event: V1RealtimeEventPayload) => void>>();
  private readonly replayByTenant = new Map<string, V1RealtimeEventPayload[]>();

  public createTransportForInstance(): V1DistributedRealtimeTransport {
    return {
      mode: 'distributed_broker',
      multiInstanceReady: true,
      publish: (event) => {
        const topic = formatTenantRealtimeTopic(event.tenantId);
        let hist = this.replayByTenant.get(event.tenantId);
        if (!hist) {
          hist = [];
          this.replayByTenant.set(event.tenantId, hist);
        }
        hist.push(event);

        const subs = this.handlersByTopic.get(topic);
        if (!subs) return;
        for (const fn of Array.from(subs)) {
          fn(event);
        }
      },
      subscribe: (tenantId, onRemoteEvent) => {
        const topic = formatTenantRealtimeTopic(tenantId);
        let subs = this.handlersByTopic.get(topic);
        if (!subs) {
          subs = new Set();
          this.handlersByTopic.set(topic, subs);
        }
        subs.add(onRemoteEvent);
        return () => {
          subs?.delete(onRemoteEvent);
        };
      },
      listReplayEvents: (tenantId, lastEventId) => {
        const hist = this.replayByTenant.get(tenantId) ?? [];
        const idx = hist.findIndex((e) => e.id === lastEventId);
        if (idx === -1) return [];
        return hist.slice(idx + 1);
      },
    };
  }
}

test('P1.2 Distributed Realtime: cross-instance publish/subscribe delivers scoped events and blocks cross-tenant, cross-customer, and internal-note leaks', () => {
  const sharedBroker = new InMemorySharedBroker();
  const instanceA = new V1RealtimeBus({
    instanceId: 'vercel-fn-a',
    transport: sharedBroker.createTransportForInstance(),
  });
  const instanceB = new V1RealtimeBus({
    instanceId: 'vercel-fn-b',
    transport: sharedBroker.createTransportForInstance(),
  });

  const operatorT1Received: V1RealtimeEventPayload[] = [];
  const customer1Received: V1RealtimeEventPayload[] = [];
  const customer2Received: V1RealtimeEventPayload[] = [];
  const tenant2OperatorReceived: V1RealtimeEventPayload[] = [];

  // Subscribers live on Instance B while mutations publish on Instance A
  const u1 = instanceB.subscribe({
    tenantId: 'tenant-1',
    scope: 'operator',
    onEvent: (e) => operatorT1Received.push(e),
  });
  const u2 = instanceB.subscribe({
    tenantId: 'tenant-1',
    scope: 'customer_portal',
    customerId: 'cust-1',
    onEvent: (e) => customer1Received.push(e),
  });
  const u3 = instanceB.subscribe({
    tenantId: 'tenant-1',
    scope: 'customer_portal',
    customerId: 'cust-2',
    onEvent: (e) => customer2Received.push(e),
  });
  const u4 = instanceB.subscribe({
    tenantId: 'tenant-2',
    scope: 'operator',
    onEvent: (e) => tenant2OperatorReceived.push(e),
  });

  // 1. Customer-visible reply published on Instance A -> delivered to Tenant 1 operator + Customer 1 on Instance B
  const evt1 = instanceA.publish({
    type: 'conversation.updated',
    tenantId: 'tenant-1',
    customerId: 'cust-1',
    resourceId: 'conv-1',
    summaryFa: 'پاسخ کارشناس ارسال شد',
    operatorOnly: false,
  });

  // 2. Internal operator note published on Instance A -> delivered ONLY to Tenant 1 operator, NEVER to Customer 1 or 2!
  const evt2 = instanceA.publish({
    type: 'conversation.updated',
    tenantId: 'tenant-1',
    customerId: 'cust-1',
    resourceId: 'conv-1',
    summaryFa: 'یادداشت محرمانه داخلی اپراتور',
    operatorOnly: true,
  });

  // 3. Ticket update for Customer 2 on Instance A -> delivered to Tenant 1 operator + Customer 2, NEVER Customer 1 or Tenant 2
  const evt3 = instanceA.publish({
    type: 'ticket.updated',
    tenantId: 'tenant-1',
    customerId: 'cust-2',
    resourceId: 'ticket-2',
    summaryFa: 'به‌روزرسانی تیکت مشتری ۲',
    operatorOnly: false,
  });

  assert.equal(operatorT1Received.length, 3);
  assert.deepEqual(
    customer1Received.map((e) => e.id),
    [evt1.id],
    'Customer 1 must receive only non-internal events scoped to cust-1',
  );
  assert.deepEqual(
    customer2Received.map((e) => e.id),
    [evt3.id],
    'Customer 2 must receive only non-internal events scoped to cust-2',
  );
  assert.equal(tenant2OperatorReceived.length, 0, 'Tenant 2 must never observe Tenant 1 events');

  // 4. Last-Event-ID replay on reconnect to Instance B strictly respects customer isolation & operatorOnly
  const replayedForCust1 = instanceB.getReplayableEvents({
    tenantId: 'tenant-1',
    scope: 'customer_portal',
    customerId: 'cust-1',
    lastEventId: evt1.id,
  });
  assert.equal(replayedForCust1.length, 0, 'Replay after evt1 must filter out evt2 (operatorOnly) and evt3 (cust-2)');

  const replayedForOperator = instanceB.getReplayableEvents({
    tenantId: 'tenant-1',
    scope: 'operator',
    lastEventId: evt1.id,
  });
  assert.deepEqual(
    replayedForOperator.map((e) => e.id),
    [evt2.id, evt3.id],
    'Operator replay after evt1 receives evt2 and evt3 across instances',
  );

  u1();
  u2();
  u3();
  u4();
});

test('P1.2 SupabaseRealtimeBroadcastTransport publishes tenant-isolated topics and product readiness honestly reports PARTIAL', async () => {
  const postedRequests: Array<{ url: string; headers: Record<string, string>; body: any }> = [];

  const transport = new SupabaseRealtimeBroadcastTransport({
    supabaseUrl: 'https://mock-proj.supabase.co',
    serviceRoleKey: 'svc-role-secret',
    fetchImpl: async (input, init) => {
      postedRequests.push({
        url: typeof input === 'string' ? input : input.toString(),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    },
  });

  await transport.publish({
    id: 'evt-test-1',
    type: 'ticket.updated',
    tenantId: 'tenant-abc',
    customerId: 'cust-xyz',
    resourceId: 't-1',
    operatorOnly: false,
    timestamp: new Date().toISOString(),
  });

  assert.equal(postedRequests.length, 1);
  assert.equal(postedRequests[0]?.url, 'https://mock-proj.supabase.co/realtime/v1/api/broadcast');
  assert.equal(postedRequests[0]?.body?.messages?.[0]?.topic, 'radmux:tenant:tenant-abc');
  assert.equal(postedRequests[0]?.body?.messages?.[0]?.event, 'ticket.updated');

  // Single-process fallback must explicitly report multiInstanceReady = false
  const localBus = new V1RealtimeBus({ instanceId: 'local-only', transport: null });
  const localStatus = localBus.getTransportStatus();
  assert.equal(localStatus.mode, 'in_process_single_instance');
  assert.equal(localStatus.multiInstanceReady, false);

  // Readiness matrix must report realtime transport honestly as PARTIAL/DEMO (never falsely LIVE)
  const matrix = buildProductHealthReadinessMatrix({
    tenantId: 'tenant-abc',
    runtimeMode: 'live_supabase',
    env: {
      SUPABASE_URL: 'https://mock-proj.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role-secret',
    },
    publishedDocs: [],
    totalChunksCount: 0,
    widgetInstallation: null,
    totalConversationsCount: 0,
    totalTicketsCount: 0,
  });
  const realtimeCap = matrix.capabilities.find((c) => c.id === 'mod-realtime-transport');
  assert.ok(realtimeCap, 'mod-realtime-transport must be present in readiness matrix');
  assert.equal(realtimeCap.status, 'PARTIAL');
});
