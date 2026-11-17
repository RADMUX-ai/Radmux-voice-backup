/**
 * RADMUX V1 Multi-Tenant Real-Time Event Bus (SSE Fan-Out)
 *
 * Strictly isolates listeners by tenantId and, for Customer Portal subscribers,
 * by customerId so one tenant or customer never observes another's events.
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
  readonly timestamp: string;
}

type Listener = (event: V1RealtimeEventPayload) => void;

const listenersByTenant = new Map<string, Set<Listener>>();

export function publishTenantRealtimeEvent(input: {
  readonly type: V1RealtimeEventType;
  readonly tenantId: string;
  readonly customerId?: string | null;
  readonly resourceId?: string | null;
  readonly summaryFa?: string;
}): V1RealtimeEventPayload {
  const payload: V1RealtimeEventPayload = {
    id: `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type: input.type,
    tenantId: input.tenantId,
    customerId: input.customerId ?? null,
    resourceId: input.resourceId ?? null,
    summaryFa: input.summaryFa,
    timestamp: new Date().toISOString(),
  };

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

export function subscribeTenantRealtimeEvents(params: {
  readonly tenantId: string;
  readonly scope: 'operator' | 'customer_portal';
  readonly customerId?: string | null;
  readonly onEvent: Listener;
}): () => void {
  const wrapped: Listener = (evt) => {
    if (evt.tenantId !== params.tenantId) return;
    if (params.scope === 'customer_portal') {
      if (!params.customerId || evt.customerId !== params.customerId) {
        return;
      }
    }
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
