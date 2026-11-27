/**
 * RADMUX V1 Multi-Tenant Real-Time Event Bus & Distributed Transport Adapter
 *
 * Replaces single-process-only assumption with a pluggable distributed transport
 * (`V1DistributedRealtimeTransport`) supporting Supabase Realtime Broadcast
 * (`/realtime/v1/api/broadcast`, tenant-isolated topics `radmux:tenant:<tenantId>`)
 * or any shared pub/sub broker across serverless / multi-instance deployments.
 *
 * Strictly isolates listeners and replay buffers by `tenantId` and, for Customer
 * Portal subscribers, by `customerId`, ensuring zero cross-tenant leakage and
 * zero internal-note (`operatorOnly`) exposure to customers.
 *
 * When no distributed transport is configured, falls back transparently to
 * `in_process_single_instance` and reports `multiInstanceReady: false` so
 * readiness checks never misrepresent local EventBus as multi-instance realtime.
 */

import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { ServerEnvironmentMap } from '../auth/firebase-admin.ts';

export type V1RealtimeEventType =
  | 'connected'
  | 'heartbeat'
  | 'conversation.updated'
  | 'ticket.updated'
  | 'notification.created'
  | 'voice.updated'
  | 'knowledge.updated'
  | 'privacy.updated';

export interface V1RealtimeEventPayload {
  readonly id: string;
  readonly type: V1RealtimeEventType;
  readonly tenantId: string;
  readonly customerId?: string | null;
  readonly resourceId?: string | null;
  readonly summaryFa?: string;
  readonly operatorOnly?: boolean;
  readonly originInstanceId?: string;
  readonly timestamp: string;
}

export type V1RealtimeTransportMode =
  | 'supabase_realtime_broadcast'
  | 'distributed_broker'
  | 'in_process_single_instance';

export interface V1RealtimeTransportStatus {
  readonly mode: V1RealtimeTransportMode;
  readonly publishReady: boolean;
  readonly subscribeReady: boolean;
  readonly multiInstanceReady: boolean;
  readonly liveStagingVerified: boolean;
  readonly missingSubscriberReason: string | null;
  readonly lastPublishError: string | null;
  readonly lastSubscribeError: string | null;
  readonly implementationStatus: 'PARTIAL' | 'LIVE';
  readonly detail: string;
}

type RealtimeChannelStatus = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

interface V1RealtimeChannelBridge {
  subscribeTopic(
    topic: string,
    handler: (event: V1RealtimeEventPayload) => void,
    onStatus?: (status: RealtimeChannelStatus, error?: unknown) => void,
  ): () => void;
}

export interface V1DistributedRealtimeTransport {
  readonly mode: V1RealtimeTransportMode;
  readonly publishReady?: boolean;
  readonly subscribeReady?: boolean;
  readonly multiInstanceReady: boolean;
  readonly liveStagingVerified?: boolean;
  readonly missingSubscriberReason?: string | null;
  readonly lastPublishError?: string | null;
  readonly lastSubscribeError?: string | null;
  publish(event: V1RealtimeEventPayload): Promise<void> | void;
  subscribe(
    tenantId: string,
    onRemoteEvent: (event: V1RealtimeEventPayload) => void,
  ): () => void;
  listReplayEvents?(tenantId: string, lastEventId: string): Promise<V1RealtimeEventPayload[]> | V1RealtimeEventPayload[];
}

type Listener = (event: V1RealtimeEventPayload) => void;

const MAX_REPLAY_PER_TENANT = 100;

export function formatTenantRealtimeTopic(tenantId: string): string {
  return `radmux:tenant:${tenantId}`;
}

export function isEventVisibleToSubscriber(
  evt: V1RealtimeEventPayload,
  params: {
    readonly tenantId: string;
    readonly scope: 'operator' | 'customer_portal';
    readonly customerId?: string | null;
  },
): boolean {
  if (evt.tenantId !== params.tenantId) return false;
  if (params.scope === 'customer_portal') {
    if (evt.operatorOnly) return false;
    if (!params.customerId || evt.customerId !== params.customerId) {
      return false;
    }
  }
  return true;
}

/**
 * Supabase Realtime Broadcast REST publisher + pluggable channel subscription bridge.
 * Publishes tenant-isolated payloads to `${SUPABASE_URL}/realtime/v1/api/broadcast`
 * on topic `radmux:tenant:${tenantId}` using service_role authorization.
 *
 * Note: Vercel Serverless Functions cannot hold persistent inbound WebSocket
 * connections across invocations, so full cross-instance SSE fan-out requires
 * a persistent subscriber bridge or Supabase Realtime client channel subscription
 * on long-lived workers; status is therefore honestly reported as PARTIAL until
 * verified end-to-end across live instances.
 */
export class SupabaseRealtimeBroadcastTransport implements V1DistributedRealtimeTransport {
  public readonly mode: V1RealtimeTransportMode = 'supabase_realtime_broadcast';
  public readonly publishReady = true;
  public readonly liveStagingVerified = false;

  private _lastPublishError: string | null = null;
  private _lastSubscribeError: string | null = null;

  private readonly supabaseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly channelBridge?: V1RealtimeChannelBridge;
  private readonly onPublishError?: (err: unknown, event: V1RealtimeEventPayload) => void;
  private readonly onSubscribeError?: (err: unknown, tenantId: string) => void;

  constructor(options: {
    readonly supabaseUrl: string;
    readonly serviceRoleKey: string;
    readonly fetchImpl?: typeof fetch;
    readonly channelBridge?: V1RealtimeChannelBridge;
    readonly onPublishError?: (err: unknown, event: V1RealtimeEventPayload) => void;
    readonly onSubscribeError?: (err: unknown, tenantId: string) => void;
  }) {
    this.supabaseUrl = options.supabaseUrl.trim().replace(/\/+$/, '');
    this.serviceRoleKey = options.serviceRoleKey.trim();
    this.fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.channelBridge = options.channelBridge;
    this.onPublishError = options.onPublishError;
    this.onSubscribeError = options.onSubscribeError;
  }

  public get subscribeReady(): boolean {
    return Boolean(this.channelBridge) && this._lastSubscribeError === null;
  }

  public get multiInstanceReady(): boolean {
    return this.publishReady && this.subscribeReady;
  }

  public get missingSubscriberReason(): string | null {
    return this.channelBridge
      ? (this._lastSubscribeError ? 'SUBSCRIBER_CHANNEL_UNHEALTHY' : null)
      : 'SUBSCRIBER_BRIDGE_UNCONFIGURED';
  }

  public get lastPublishError(): string | null {
    return this._lastPublishError;
  }

  public get lastSubscribeError(): string | null {
    return this._lastSubscribeError;
  }

  public async publish(event: V1RealtimeEventPayload): Promise<void> {
    const topic = formatTenantRealtimeTopic(event.tenantId);
    try {
      const res = await this.fetchFn(`${this.supabaseUrl}/realtime/v1/api/broadcast?private=true`, {
        method: 'POST',
        headers: {
          apikey: this.serviceRoleKey,
          Authorization: `Bearer ${this.serviceRoleKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [
            {
              topic,
              event: event.type,
              payload: event,
            },
          ],
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) {
        const err = new Error(`Supabase Realtime Broadcast failed (HTTP ${res.status})`);
        this._lastPublishError = err.message;
        this.onPublishError?.(err, event);
        return;
      }
      this._lastPublishError = null;
    } catch (err) {
      this._lastPublishError = err instanceof Error ? err.message : String(err ?? 'Unknown publish error');
      this.onPublishError?.(err, event);
    }
  }

  public subscribe(
    tenantId: string,
    onRemoteEvent: (event: V1RealtimeEventPayload) => void,
  ): () => void {
    if (!this.channelBridge) {
      const err = new Error(
        'SUBSCRIBER_BRIDGE_UNCONFIGURED: Supabase Realtime Broadcast transport cannot receive cross-instance events without a persistent subscriber channelBridge.',
      );
      this._lastSubscribeError = err.message;
      this.onSubscribeError?.(err, tenantId);
      return () => {};
    }
    const topic = formatTenantRealtimeTopic(tenantId);
    try {
      this._lastSubscribeError = null;
      return this.channelBridge.subscribeTopic(
        topic,
        (evt) => {
          if (evt.tenantId !== tenantId) return;
          onRemoteEvent(evt);
        },
        (status, error) => {
          if (status === 'SUBSCRIBED') {
            this._lastSubscribeError = null;
            return;
          }
          const detail = error instanceof Error ? error.message : String(error ?? status);
          this._lastSubscribeError = `Supabase Realtime channel ${status}: ${detail.slice(0, 240)}`;
          this.onSubscribeError?.(new Error(this._lastSubscribeError), tenantId);
        },
      );
    } catch (err) {
      this._lastSubscribeError =
        err instanceof Error ? err.message : String(err ?? 'Unknown subscribe error');
      this.onSubscribeError?.(err, tenantId);
      return () => {};
    }
  }
}

export class V1RealtimeBus {
  public readonly instanceId: string;
  private readonly listenersByTenant = new Map<string, Set<Listener>>();
  private readonly replayBufferByTenant = new Map<string, V1RealtimeEventPayload[]>();
  private readonly remoteUnsubsByTenant = new Map<string, () => void>();
  private readonly seenEventIds = new Set<string>();
  private transport: V1DistributedRealtimeTransport | null;
  private seq = 0;

  constructor(options?: {
    readonly instanceId?: string;
    readonly transport?: V1DistributedRealtimeTransport | null;
  }) {
    this.instanceId = options?.instanceId ?? `inst-${randomUUID().slice(0, 8)}`;
    this.transport = options?.transport ?? null;
  }

  public setTransport(transport: V1DistributedRealtimeTransport | null): void {
    for (const unsub of this.remoteUnsubsByTenant.values()) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors during transport switch
      }
    }
    this.remoteUnsubsByTenant.clear();
    this.transport = transport;

    if (this.transport) {
      for (const tenantId of this.listenersByTenant.keys()) {
        this.ensureRemoteSubscription(tenantId);
      }
    }
  }

  public getTransportStatus(): V1RealtimeTransportStatus {
    if (!this.transport) {
      return {
        mode: 'in_process_single_instance',
        publishReady: false,
        subscribeReady: false,
        multiInstanceReady: false,
        liveStagingVerified: false,
        missingSubscriberReason: 'DISTRIBUTED_TRANSPORT_UNCONFIGURED',
        lastPublishError: null,
        lastSubscribeError: null,
        implementationStatus: 'PARTIAL',
        detail:
          'Single-process in-memory EventBus active; cross-instance fan-out requires a distributed publisher and persistent subscriber bridge.',
      };
    }

    const publishReady = this.transport.publishReady ?? true;
    const subscribeReady = this.transport.subscribeReady ?? Boolean(this.transport.multiInstanceReady);
    const multiInstanceReady = Boolean(this.transport.multiInstanceReady && publishReady && subscribeReady);
    const liveStagingVerified = Boolean(this.transport.liveStagingVerified && multiInstanceReady);
    const missingSubscriberReason = subscribeReady
      ? null
      : (this.transport.missingSubscriberReason ?? 'SUBSCRIBER_BRIDGE_UNCONFIGURED');

    let detail: string;
    if (this.transport.mode === 'supabase_realtime_broadcast' && !subscribeReady) {
      detail =
        'Supabase Realtime Broadcast REST publisher is configured, but no persistent subscriber channelBridge is attached (publishReady=true, subscribeReady=false, multiInstanceReady=false).';
    } else if (this.transport.mode === 'supabase_realtime_broadcast') {
      detail =
        'Supabase Realtime Broadcast publisher and subscriber bridge attached (tenant-isolated topics); remains PARTIAL until verified end-to-end on live staging.';
    } else {
      detail = multiInstanceReady
        ? 'Distributed realtime pub/sub transport attached (publishReady=true, subscribeReady=true); remains PARTIAL until live staging verification.'
        : 'Distributed realtime transport attached without active subscriber readiness (multiInstanceReady=false).';
    }

    return {
      mode: this.transport.mode,
      publishReady,
      subscribeReady,
      multiInstanceReady,
      liveStagingVerified,
      missingSubscriberReason,
      lastPublishError: this.transport.lastPublishError ?? null,
      lastSubscribeError: this.transport.lastSubscribeError ?? null,
      implementationStatus: liveStagingVerified ? 'LIVE' : 'PARTIAL',
      detail,
    };
  }

  private recordInReplayBuffer(payload: V1RealtimeEventPayload): boolean {
    if (this.seenEventIds.has(payload.id)) return false;
    this.seenEventIds.add(payload.id);
    if (this.seenEventIds.size > 5000) {
      const first = this.seenEventIds.values().next().value;
      if (first) this.seenEventIds.delete(first);
    }

    let history = this.replayBufferByTenant.get(payload.tenantId);
    if (!history) {
      history = [];
      this.replayBufferByTenant.set(payload.tenantId, history);
    }
    history.push(payload);
    if (history.length > MAX_REPLAY_PER_TENANT) {
      history.splice(0, history.length - MAX_REPLAY_PER_TENANT);
    }
    return true;
  }

  private dispatchLocally(payload: V1RealtimeEventPayload): void {
    const isFresh = this.recordInReplayBuffer(payload);
    if (!isFresh) return;
    const set = this.listenersByTenant.get(payload.tenantId);
    if (!set || set.size === 0) return;
    for (const listener of Array.from(set)) {
      try {
        listener(payload);
      } catch {
        // Never allow a dead socket listener to break mutation handlers
      }
    }
  }

  private ensureRemoteSubscription(tenantId: string): void {
    if (!this.transport || this.remoteUnsubsByTenant.has(tenantId)) return;
    const unsub = this.transport.subscribe(tenantId, (remoteEvt) => {
      if (remoteEvt.tenantId !== tenantId) return;
      if (remoteEvt.originInstanceId === this.instanceId) return;
      if (this.seenEventIds.has(remoteEvt.id)) return;
      this.dispatchLocally(remoteEvt);
    });
    this.remoteUnsubsByTenant.set(tenantId, unsub);
  }

  public publish(input: {
    readonly type: V1RealtimeEventType;
    readonly tenantId: string;
    readonly customerId?: string | null;
    readonly resourceId?: string | null;
    readonly summaryFa?: string;
    readonly operatorOnly?: boolean;
  }): V1RealtimeEventPayload {
    this.seq += 1;
    const payload: V1RealtimeEventPayload = {
      id: `evt-${Date.now().toString(36)}-${this.instanceId}-${this.seq}`,
      type: input.type,
      tenantId: input.tenantId,
      customerId: input.customerId ?? null,
      resourceId: input.resourceId ?? null,
      summaryFa: input.summaryFa,
      operatorOnly: input.operatorOnly ?? false,
      originInstanceId: this.instanceId,
      timestamp: new Date().toISOString(),
    };

    this.dispatchLocally(payload);

    if (this.transport) {
      try {
        const maybePromise = this.transport.publish(payload);
        if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
          (maybePromise as Promise<void>).catch(() => {
            // Transport adapter handles its own error hooks; never break primary writes.
          });
        }
      } catch {
        // Never break primary writes on transient transport failure.
      }
    }

    return payload;
  }

  public getReplayableEvents(params: {
    readonly tenantId: string;
    readonly scope: 'operator' | 'customer_portal';
    readonly customerId?: string | null;
    readonly lastEventId?: string | null;
  }): V1RealtimeEventPayload[] {
    const lastId = (params.lastEventId ?? '').trim();
    if (!lastId) return [];

    // First check distributed replay log if transport supports synchronous replay
    if (this.transport?.listReplayEvents) {
      const maybeRemote = this.transport.listReplayEvents(params.tenantId, lastId);
      if (Array.isArray(maybeRemote) && maybeRemote.length > 0) {
        return maybeRemote.filter((evt) => isEventVisibleToSubscriber(evt, params));
      }
    }

    const history = this.replayBufferByTenant.get(params.tenantId);
    if (!history || history.length === 0) return [];
    const idx = history.findIndex((evt) => evt.id === lastId);
    if (idx === -1 || idx >= history.length - 1) return [];
    return history
      .slice(idx + 1)
      .filter((evt) => isEventVisibleToSubscriber(evt, params));
  }

  public subscribe(params: {
    readonly tenantId: string;
    readonly scope: 'operator' | 'customer_portal';
    readonly customerId?: string | null;
    readonly onEvent: Listener;
  }): () => void {
    const wrapped: Listener = (evt) => {
      if (!isEventVisibleToSubscriber(evt, params)) return;
      params.onEvent(evt);
    };

    let set = this.listenersByTenant.get(params.tenantId);
    if (!set) {
      set = new Set<Listener>();
      this.listenersByTenant.set(params.tenantId, set);
    }
    set.add(wrapped);
    this.ensureRemoteSubscription(params.tenantId);

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      const current = this.listenersByTenant.get(params.tenantId);
      if (!current) return;
      current.delete(wrapped);
      if (current.size === 0) {
        this.listenersByTenant.delete(params.tenantId);
        const remoteUnsub = this.remoteUnsubsByTenant.get(params.tenantId);
        if (remoteUnsub) {
          remoteUnsub();
          this.remoteUnsubsByTenant.delete(params.tenantId);
        }
      }
    };
  }
}

const defaultRealtimeBus = new V1RealtimeBus({ instanceId: 'radmux-default' });
let defaultRealtimeTransportFingerprint: string | null = null;
let defaultRealtimeTransportWasManuallySet = false;

function createSupabaseRealtimeChannelBridge(
  supabaseUrl: string,
  serviceRoleKey: string,
): V1RealtimeChannelBridge {
  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return {
    subscribeTopic(topic, handler, onStatus) {
      let active = true;
      const channel = client
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: '*' }, (message) => {
          const candidate = message && typeof message === 'object' && 'payload' in message
            ? (message as { payload?: unknown }).payload
            : message;
          if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return;
          const event = candidate as Partial<V1RealtimeEventPayload>;
          if (
            typeof event.id !== 'string' ||
            typeof event.tenantId !== 'string' ||
            typeof event.type !== 'string' ||
            typeof event.timestamp !== 'string' ||
            event.tenantId !== topic.slice('radmux:tenant:'.length)
          ) return;
          handler(event as V1RealtimeEventPayload);
        });

      channel.subscribe((status, error) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') onStatus?.('SUBSCRIBED');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          onStatus?.(status, error);
        }
      });

      return () => {
        if (!active) return;
        active = false;
        void client.removeChannel(channel).catch(() => undefined);
      };
    },
  };
}

export function configureDefaultRealtimeTransportFromEnv(
  env: ServerEnvironmentMap = process.env as ServerEnvironmentMap,
): V1RealtimeTransportStatus {
  const supabaseUrl = (env.SUPABASE_URL ?? '').trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const enableBroadcast =
    (env.RADMUX_REALTIME_TRANSPORT ?? '').trim().toLowerCase() === 'supabase_broadcast';
  const canEnable = Boolean(
    enableBroadcast && supabaseUrl && serviceRoleKey && !supabaseUrl.startsWith('YOUR_'),
  );

  if (!defaultRealtimeTransportWasManuallySet) {
    // Avoid replacing and dropping active tenant subscriptions on every warm request.
    const fingerprint = canEnable
      ? createHash('sha256').update(`${supabaseUrl}\\0${serviceRoleKey}`).digest('hex')
      : 'disabled';
    if (fingerprint !== defaultRealtimeTransportFingerprint) {
      if (canEnable) {
        defaultRealtimeBus.setTransport(
          new SupabaseRealtimeBroadcastTransport({
            supabaseUrl,
            serviceRoleKey,
            channelBridge: createSupabaseRealtimeChannelBridge(supabaseUrl, serviceRoleKey),
            onSubscribeError: (error, tenantId) => {
              console.error('[RADMUX] Supabase Realtime subscriber channel failed', {
                tenantId,
                error: error instanceof Error ? error.message.slice(0, 240) : 'UNKNOWN_SUBSCRIBE_ERROR',
              });
            },
          }),
        );
      } else {
        defaultRealtimeBus.setTransport(null);
      }
      defaultRealtimeTransportFingerprint = fingerprint;
    }
  }
  return defaultRealtimeBus.getTransportStatus();
}

export function setDefaultRealtimeTransport(
  transport: V1DistributedRealtimeTransport | null,
): void {
  defaultRealtimeTransportWasManuallySet = true;
  defaultRealtimeBus.setTransport(transport);
}

export function getDefaultRealtimeTransportStatus(): V1RealtimeTransportStatus {
  return defaultRealtimeBus.getTransportStatus();
}

export function publishTenantRealtimeEvent(input: {
  readonly type: V1RealtimeEventType;
  readonly tenantId: string;
  readonly customerId?: string | null;
  readonly resourceId?: string | null;
  readonly summaryFa?: string;
  readonly operatorOnly?: boolean;
}): V1RealtimeEventPayload {
  // Every Vercel route is an independent function entry point. Ensure that
  // mutation functions configure the same distributed transport as SSE handlers.
  configureDefaultRealtimeTransportFromEnv(process.env as ServerEnvironmentMap);
  return defaultRealtimeBus.publish(input);
}

export function getReplayableTenantRealtimeEvents(params: {
  readonly tenantId: string;
  readonly scope: 'operator' | 'customer_portal';
  readonly customerId?: string | null;
  readonly lastEventId?: string | null;
}): V1RealtimeEventPayload[] {
  return defaultRealtimeBus.getReplayableEvents(params);
}

export function subscribeTenantRealtimeEvents(params: {
  readonly tenantId: string;
  readonly scope: 'operator' | 'customer_portal';
  readonly customerId?: string | null;
  readonly onEvent: Listener;
}): () => void {
  return defaultRealtimeBus.subscribe(params);
}
