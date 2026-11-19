/**
 * RADMUX V1 Multi-Tenant Real-Time Event Bus (SSE Fan-Out + Scoped Replay)
 *
 * Strictly isolates listeners and replay buffers by tenantId and, for Customer
 * Portal subscribers, by customerId so one tenant or customer never observes
 * another's events or operator-only internal notes.
 */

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
  readonly timestamp: string;
}

type Listener = (event: V1RealtimeEventPayload) => void;

const MAX_REPLAY_PER_TENANT = 50;
const listenersByTenant = new Map<string, Set<Listener>>();
const replayBufferByTenant = new Map<string, V1RealtimeEventPayload[]>();

function isEventVisibleToSubscriber(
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

export function publishTenantRealtimeEvent(input: {
  readonly type: V1RealtimeEventType;
  readonly tenantId: string;
  readonly customerId?: string | null;
  readonly resourceId?: string | null;
  readonly summaryFa?: string;
  readonly operatorOnly?: boolean;
}): V1RealtimeEventPayload {
  const payload: V1RealtimeEventPayload = {
    id: `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: input.type,
    tenantId: input.tenantId,
    customerId: input.customerId ?? null,
    resourceId: input.resourceId ?? null,
    summaryFa: input.summaryFa,
    operatorOnly: input.operatorOnly ?? false,
    timestamp: new Date().toISOString(),
  };

  let history = replayBufferByTenant.get(input.tenantId);
  if (!history) {
    history = [];
    replayBufferByTenant.set(input.tenantId, history);
  }
  history.push(payload);
  if (history.length > MAX_REPLAY_PER_TENANT) {
    history.splice(0, history.length - MAX_REPLAY_PER_TENANT);
  }

  const set = listenersByTenant.get(input.tenantId);
  if (set && set.size > 0) {
    for (const listener of Array.from(set)) {
      try {
        listener(payload);
      } catch {
        // Never allow a dead socket listener to break mutation handlers
      }
    }
  }
  return payload;
}

export function getReplayableTenantRealtimeEvents(params: {
  readonly tenantId: string;
  readonly scope: 'operator' | 'customer_portal';
  readonly customerId?: string | null;
  readonly lastEventId?: string | null;
}): V1RealtimeEventPayload[] {
  const lastId = (params.lastEventId ?? '').trim();
  if (!lastId) return [];
  const history = replayBufferByTenant.get(params.tenantId);
  if (!history || history.length === 0) return [];
  const idx = history.findIndex((evt) => evt.id === lastId);
  if (idx === -1 || idx >= history.length - 1) return [];
  return history
    .slice(idx + 1)
    .filter((evt) => isEventVisibleToSubscriber(evt, params));
}

export function subscribeTenantRealtimeEvents(params: {
  readonly tenantId: string;
  readonly scope: 'operator' | 'customer_portal';
  readonly customerId?: string | null;
  readonly onEvent: Listener;
}): () => void {
  const wrapped: Listener = (evt) => {
    if (!isEventVisibleToSubscriber(evt, params)) return;
    params.onEvent(evt);
  };

  let set = listenersByTenant.get(params.tenantId);
  if (!set) {
    set = new Set<Listener>();
    listenersByTenant.set(params.tenantId, set);
  }
  set.add(wrapped);

  return () => {
    const current = listenersByTenant.get(params.tenantId);
    if (!current) return;
    current.delete(wrapped);
    if (current.size === 0) {
      listenersByTenant.delete(params.tenantId);
    }
  };
}
