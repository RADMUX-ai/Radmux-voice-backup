/**
 * Server-Sent Events (SSE) Real-Time Multi-Tenant Event Stream (`/api/v1/events/stream`)
 *
 * Authenticates the caller strictly server-side (never trusts query-string tenantId)
 * and subscribes only to events scoped to caller.tenantId (and customerId for Portal).
 */

import type { NodeRequestLike, NodeResponseLike } from '../../health.ts';
import type { NodeRequestWithBodyLike } from '../identity/bootstrap.ts';
import {
  evaluateV1ApiRequest,
  resolveAnyV1StreamCaller,
  V1AuthError,
} from '../../../server/v1/api-router.ts';
import { getDefaultV1DomainRepository } from '../../../server/v1/domain-repository.ts';
import {
  configureDefaultRealtimeTransportFromEnv,
  getDefaultRealtimeTransportStatus,
  getReplayableTenantRealtimeEvents,
  subscribeTenantRealtimeEvents,
} from '../../../server/v1/realtime-bus.ts';

export interface SseResponseLike extends NodeResponseLike {
  write?: (chunk: string) => boolean | void;
  flushHeaders?: () => void;
  on?: (event: 'close' | 'error', listener: () => void) => void;
}

// A Vercel invocation is bounded, not a durable socket server. End this stream
// well before the platform ceiling; clients reconnect with Last-Event-ID.
const SSE_MAX_CONNECTION_MS = 240_000;
const SSE_HEARTBEAT_MS = 15_000;

export default async function eventsStreamHandler(
  req: NodeRequestLike & NodeRequestWithBodyLike,
  res: SseResponseLike,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    res.statusCode = 405;
    res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
    res.end?.(JSON.stringify({ ok: false, code: 'METHOD_NOT_ALLOWED' }));
    return;
  }

  const env = process.env as Record<string, string | undefined>;
  configureDefaultRealtimeTransportFromEnv(env);
  const transportStatus = getDefaultRealtimeTransportStatus();
  let repo: ReturnType<typeof getDefaultV1DomainRepository>;
  let streamCaller: Awaited<ReturnType<typeof resolveAnyV1StreamCaller>>;
  try {
    repo = getDefaultV1DomainRepository(env);
    streamCaller = await resolveAnyV1StreamCaller(
      { method, url: req.url, headers: req.headers },
      { repo, env },
      env,
    );
  } catch (err) {
    const statusCode = err instanceof V1AuthError ? err.statusCode : 401;
    const code = err instanceof V1AuthError ? err.errorCode : 'UNAUTHENTICATED';
    const message =
      err instanceof Error ? err.message : 'برای اتصال به استریم رویداد، احراز هویت الزامی است.';
    res.statusCode = statusCode;
    res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
    res.end?.(
      JSON.stringify({
        ok: false,
        code,
        error: { code, message },
      }),
    );
    return;
  }

  // Fallback check if non-streaming test stub doesn't expose write()
  if (typeof res.write !== 'function') {
    const ping = await evaluateV1ApiRequest(
      { method: 'GET', url: '/api/v1/health/product-readiness', headers: req.headers },
      { repo, env },
    );
    res.statusCode = ping.statusCode;
    res.setHeader?.('Content-Type', 'application/json; charset=utf-8');
    res.end?.(JSON.stringify(ping.body));
    return;
  }

  res.statusCode = 200;
  res.setHeader?.('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader?.('Cache-Control', 'no-cache, no-transform');
  res.setHeader?.('Connection', 'keep-alive');
  res.setHeader?.('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (eventName: string, data: unknown, eventId?: string) => {
    try {
      const idLine = eventId ? `id: ${eventId}\n` : '';
      res.write?.(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      // Closed stream
    }
  };

  res.write?.('retry: 1000\n\n');
  sendEvent('connected', {
    ok: true,
    scope: streamCaller.scope,
    tenantId: streamCaller.tenantId,
    customerId: streamCaller.customerId ?? null,
    transportMode: transportStatus.mode,
    publishReady: transportStatus.publishReady,
    subscribeReady: transportStatus.subscribeReady,
    multiInstanceReady: transportStatus.multiInstanceReady,
    liveStagingVerified: transportStatus.liveStagingVerified,
    missingSubscriberReason: transportStatus.missingSubscriberReason,
    connectedAt: new Date().toISOString(),
  });

  const rawLastEventId = req.headers?.['last-event-id'] ?? req.headers?.['Last-Event-ID'];
  const lastEventId = Array.isArray(rawLastEventId) ? rawLastEventId[0] : rawLastEventId;
  if (typeof lastEventId === 'string' && lastEventId.trim()) {
    const missed = getReplayableTenantRealtimeEvents({
      tenantId: streamCaller.tenantId,
      scope: streamCaller.scope,
      customerId: streamCaller.customerId ?? null,
      lastEventId: lastEventId.trim(),
    });
    for (const evt of missed) {
      sendEvent(evt.type, evt, evt.id);
    }
  }

  const unsubscribe = subscribeTenantRealtimeEvents({
    tenantId: streamCaller.tenantId,
    scope: streamCaller.scope,
    customerId: streamCaller.customerId ?? null,
    onEvent: (evt) => {
      sendEvent(evt.type, evt, evt.id);
    },
  });

  const heartbeatTimer = setInterval(() => {
    sendEvent('heartbeat', {
      type: 'heartbeat',
      tenantId: streamCaller.tenantId,
      timestamp: new Date().toISOString(),
    });
  }, SSE_HEARTBEAT_MS);

  let closed = false;
  let lifetimeTimer: ReturnType<typeof setTimeout> | null = null;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeatTimer);
    if (lifetimeTimer) clearTimeout(lifetimeTimer);
    unsubscribe();
    try {
      res.end?.();
    } catch {
      // Ignore already ended stream
    }
  };

  // Close before the serverless execution timeout and let the client reconnect.
  lifetimeTimer = setTimeout(cleanup, SSE_MAX_CONNECTION_MS);
  res.on?.('close', cleanup);
  res.on?.('error', cleanup);
}
