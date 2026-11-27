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

  public injectRawEventToTopic(topic: string, event: V1RealtimeEventPayload): void {
    const subs = this.handlersByTopic.get(topic);
    if (!subs) return;
    for (const fn of Array.from(subs)) {
      fn(event);
    }
  }

  public createTransportForInstance(): V1DistributedRealtimeTransport {
    return {
      mode: 'distributed_broker',
      publishReady: true,
      subscribeReady: true,
      multiInstanceReady: true,
      liveStagingVerified: false,
      missingSubscriberReason: null,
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

test('P1.2 Distributed Realtime: bidirectional A<->B delivery, cross-tenant isolation, customer/internal-note filtering, and scoped replay', () => {
  const sharedBroker = new InMemorySharedBroker();
  const instanceA = new V1RealtimeBus({
    instanceId: 'vercel-fn-a',
    transport: sharedBroker.createTransportForInstance(),
  });
  const instanceB = new V1RealtimeBus({
    instanceId: 'vercel-fn-b',
    transport: sharedBroker.createTransportForInstance(),
  });

  const operatorT1OnAReceived: V1RealtimeEventPayload[] = [];
  const operatorT1OnBReceived: V1RealtimeEventPayload[] = [];
  const customer1Received: V1RealtimeEventPayload[] = [];
  const customer2Received: V1RealtimeEventPayload[] = [];
  const tenant2OperatorReceived: V1RealtimeEventPayload[] = [];

  const uA = instanceA.subscribe({
    tenantId: 'tenant-1',
    scope: 'operator',
    onEvent: (e) => operatorT1OnAReceived.push(e),
  });
  const u1 = instanceB.subscribe({
    tenantId: 'tenant-1',
    scope: 'operator',
    onEvent: (e) => operatorT1OnBReceived.push(e),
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

  // 1. Instance A -> Instance B (customer-visible reply)
  const evt1 = instanceA.publish({
    type: 'conversation.updated',
    tenantId: 'tenant-1',
    customerId: 'cust-1',
    resourceId: 'conv-1',
    summaryFa: 'پاسخ کارشناس ارسال شد',
    operatorOnly: false,
  });

  // 2. Internal operator note published on Instance A -> delivered ONLY to operators, NEVER customers
  const evt2 = instanceA.publish({
    type: 'conversation.updated',
    tenantId: 'tenant-1',
    customerId: 'cust-1',
    resourceId: 'conv-1',
    summaryFa: 'یادداشت محرمانه داخلی اپراتور',
    operatorOnly: true,
  });

  // 3. Instance B -> Instance A (bidirectional delivery) for Customer 2
  const evt3 = instanceB.publish({
    type: 'ticket.updated',
    tenantId: 'tenant-1',
    customerId: 'cust-2',
    resourceId: 'ticket-2',
    summaryFa: 'به‌روزرسانی تیکت مشتری ۲',
    operatorOnly: false,
  });

  assert.deepEqual(
    operatorT1OnBReceived.map((e) => e.id),
    [evt1.id, evt2.id, evt3.id],
    'Instance B operator receives A->B and local events',
  );
  assert.deepEqual(
    operatorT1OnAReceived.map((e) => e.id),
    [evt1.id, evt2.id, evt3.id],
    'Instance A operator receives local and B->A events',
  );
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

  // 4. Duplicate remote delivery of an already-seen event ID must be deduplicated
  sharedBroker.injectRawEventToTopic(formatTenantRealtimeTopic('tenant-1'), evt1);
  sharedBroker.injectRawEventToTopic(formatTenantRealtimeTopic('tenant-1'), evt1);
  assert.equal(
    operatorT1OnBReceived.filter((e) => e.id === evt1.id).length,
    1,
    'Duplicate broker delivery must not emit duplicate events to subscribers',
  );
  assert.equal(
    customer1Received.filter((e) => e.id === evt1.id).length,
    1,
    'Duplicate broker delivery must not emit duplicate events to customer subscribers',
  );

  // 5. Scoped Last-Event-ID replay on reconnect respects customer isolation & operatorOnly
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

  uA();
  u1();
  u2();
  u3();
  u4();
});

test('P1.2 Distributed Realtime: disconnected subscriber recovery & idempotent double-unsubscribe', () => {
  const sharedBroker = new InMemorySharedBroker();
  const instanceA = new V1RealtimeBus({
    instanceId: 'inst-pub',
    transport: sharedBroker.createTransportForInstance(),
  });
  const instanceB = new V1RealtimeBus({
    instanceId: 'inst-sub',
    transport: sharedBroker.createTransportForInstance(),
  });

  const receivedBeforeDisconnect: V1RealtimeEventPayload[] = [];
  const unsub1 = instanceB.subscribe({
    tenantId: 'tenant-r',
    scope: 'operator',
    onEvent: (e) => receivedBeforeDisconnect.push(e),
  });

  const e1 = instanceA.publish({ type: 'ticket.updated', tenantId: 'tenant-r', resourceId: 't-1' });
  assert.equal(receivedBeforeDisconnect.length, 1);

  // Disconnect (calling unsubscribe twice must be safe/idempotent)
  unsub1();
  unsub1();

  // Event published while disconnected is missed live, then recovered via replay on reconnect
  const e2 = instanceA.publish({ type: 'ticket.updated', tenantId: 'tenant-r', resourceId: 't-2' });
  assert.equal(receivedBeforeDisconnect.length, 1);

  const missed = instanceB.getReplayableEvents({
    tenantId: 'tenant-r',
    scope: 'operator',
    lastEventId: e1.id,
  });
  assert.deepEqual(missed.map((e) => e.id), [e2.id]);

  // Reconnect subscriber -> receives subsequent remote events cleanly
  const receivedAfterReconnect: V1RealtimeEventPayload[] = [];
  const unsub2 = instanceB.subscribe({
    tenantId: 'tenant-r',
    scope: 'operator',
    onEvent: (e) => receivedAfterReconnect.push(e),
  });
  const e3 = instanceA.publish({ type: 'ticket.updated', tenantId: 'tenant-r', resourceId: 't-3' });
  assert.deepEqual(receivedAfterReconnect.map((e) => e.id), [e3.id]);
  unsub2();
});

test('P1.2 SupabaseRealtimeBroadcastTransport honestly distinguishes publishReady vs subscribeReady, surfaces missing channelBridge/publish errors, and readiness stays PARTIAL', async () => {
  const postedRequests: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const subscribeErrors: Array<{ err: unknown; tenantId: string }> = [];
  const publishErrors: Array<{ err: unknown; eventId: string }> = [];
  let failNextPublish = false;

  // 1. Without channelBridge: publishReady=true, subscribeReady=false, multiInstanceReady=false, explicit reason!
  const publishOnlyTransport = new SupabaseRealtimeBroadcastTransport({
    supabaseUrl: 'https://mock-proj.supabase.co',
    serviceRoleKey: 'svc-role-secret',
    fetchImpl: async (input, init) => {
      if (failNextPublish) {
        return new Response('gateway error', { status: 502 });
      }
      postedRequests.push({
        url: typeof input === 'string' ? input : input.toString(),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    },
    onPublishError: (err, evt) => publishErrors.push({ err, eventId: evt.id }),
    onSubscribeError: (err, tenantId) => subscribeErrors.push({ err, tenantId }),
  });

  assert.equal(publishOnlyTransport.publishReady, true);
  assert.equal(publishOnlyTransport.subscribeReady, false);
  assert.equal(
    publishOnlyTransport.multiInstanceReady,
    false,
    'multiInstanceReady MUST be false when channelBridge is missing',
  );
  assert.equal(publishOnlyTransport.liveStagingVerified, false);
  assert.equal(publishOnlyTransport.missingSubscriberReason, 'SUBSCRIBER_BRIDGE_UNCONFIGURED');

  const busWithoutBridge = new V1RealtimeBus({ instanceId: 'fn-no-bridge', transport: publishOnlyTransport });
  const statusNoBridge = busWithoutBridge.getTransportStatus();
  assert.equal(statusNoBridge.mode, 'supabase_realtime_broadcast');
  assert.equal(statusNoBridge.publishReady, true);
  assert.equal(statusNoBridge.subscribeReady, false);
  assert.equal(statusNoBridge.multiInstanceReady, false);
  assert.equal(statusNoBridge.liveStagingVerified, false);
  assert.equal(statusNoBridge.missingSubscriberReason, 'SUBSCRIBER_BRIDGE_UNCONFIGURED');
  assert.equal(statusNoBridge.implementationStatus, 'PARTIAL');

  // Subscribing without channelBridge MUST explicitly report error via callback & lastSubscribeError
  const unsub = busWithoutBridge.subscribe({
    tenantId: 'tenant-abc',
    scope: 'operator',
    onEvent: () => {},
  });
  assert.equal(subscribeErrors.length, 1);
  assert.equal(subscribeErrors[0]?.tenantId, 'tenant-abc');
  assert.match(busWithoutBridge.getTransportStatus().lastSubscribeError ?? '', /SUBSCRIBER_BRIDGE_UNCONFIGURED/);
  unsub();

  // Publishing succeeds on 202 and hits tenant-isolated topic
  await publishOnlyTransport.publish({
    id: 'evt-test-1',
    type: 'ticket.updated',
    tenantId: 'tenant-abc',
    customerId: 'cust-xyz',
    resourceId: 't-1',
    operatorOnly: false,
    timestamp: new Date().toISOString(),
  });
  assert.equal(postedRequests.length, 1);
  assert.equal(
    postedRequests[0]?.url,
    'https://mock-proj.supabase.co/realtime/v1/api/broadcast/radmux%3Atenant%3Atenant-abc/events/ticket.updated?private=true',
  );
  assert.equal(postedRequests[0]?.body?.tenantId, 'tenant-abc');
  assert.equal(postedRequests[0]?.body?.id, 'evt-test-1');
  assert.equal(publishOnlyTransport.lastPublishError, null);

  // Publish HTTP failure is surfaced explicitly (not silently swallowed)
  failNextPublish = true;
  await publishOnlyTransport.publish({
    id: 'evt-test-fail',
    type: 'ticket.updated',
    tenantId: 'tenant-abc',
    timestamp: new Date().toISOString(),
  });
  assert.equal(publishErrors.length, 1);
  assert.match(publishOnlyTransport.lastPublishError ?? '', /HTTP 502/);

  // 2. With channelBridge attached: publishReady=true, subscribeReady=true, multiInstanceReady=true,
  //    yet liveStagingVerified=false and implementationStatus remains PARTIAL!
  let remoteTopic = '';
  let remoteHandler: ((event: V1RealtimeEventPayload) => void) | undefined;
  const bridgedTransport = new SupabaseRealtimeBroadcastTransport({
    supabaseUrl: 'https://mock-proj.supabase.co',
    serviceRoleKey: 'svc-role-secret',
    channelBridge: {
      subscribeTopic: (topic, handler, onStatus) => {
        remoteTopic = topic;
        remoteHandler = handler;
        onStatus?.('SUBSCRIBED');
        return () => {};
      },
    },
  });
  const busWithBridge = new V1RealtimeBus({ instanceId: 'fn-with-bridge', transport: bridgedTransport });
  const statusWithBridge = busWithBridge.getTransportStatus();
  assert.equal(statusWithBridge.publishReady, true);
  assert.equal(statusWithBridge.subscribeReady, true);
  assert.equal(statusWithBridge.multiInstanceReady, true);
  assert.equal(statusWithBridge.liveStagingVerified, false);
  assert.equal(statusWithBridge.missingSubscriberReason, null);
  assert.equal(statusWithBridge.implementationStatus, 'PARTIAL');
  const bridgedEvents: V1RealtimeEventPayload[] = [];
  const stopBridge = busWithBridge.subscribe({
    tenantId: 'tenant-abc',
    scope: 'operator',
    onEvent: (event) => bridgedEvents.push(event),
  });
  assert.equal(remoteTopic, 'radmux:tenant:tenant-abc');
  remoteHandler?.({
    id: 'evt-bridged-live-test',
    type: 'ticket.updated',
    tenantId: 'tenant-abc',
    timestamp: new Date().toISOString(),
  });
  assert.deepEqual(bridgedEvents.map((event) => event.id), ['evt-bridged-live-test']);
  stopBridge();

  // 3. Single-process fallback explicitly reports publishReady=false, subscribeReady=false, multiInstanceReady=false
  const localBus = new V1RealtimeBus({ instanceId: 'local-only', transport: null });
  const localStatus = localBus.getTransportStatus();
  assert.equal(localStatus.mode, 'in_process_single_instance');
  assert.equal(localStatus.publishReady, false);
  assert.equal(localStatus.subscribeReady, false);
  assert.equal(localStatus.multiInstanceReady, false);
  assert.equal(localStatus.liveStagingVerified, false);

  // 4. Readiness matrix MUST report realtime transport honestly as PARTIAL (never LIVE)
  const matrix = buildProductHealthReadinessMatrix({
    tenantId: 'tenant-abc',
    runtimeMode: 'live_supabase',
    env: {
      SUPABASE_URL: 'https://mock-proj.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role-secret',
      RADMUX_REALTIME_TRANSPORT: 'supabase_broadcast',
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
  assert.match(realtimeCap.summaryFa, /channelBridge|subscribeReady/);
});
