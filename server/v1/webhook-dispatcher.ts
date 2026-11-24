/**
 * RADMUX AI — Durable Webhook Event Outbox Dispatcher (Server-Only)
 *
 * Claims queued webhook deliveries via `service_role`-only RPCs, decrypts the
 * AES-256-GCM signing secret, enforces SSRF/public-IP/allowlist and DNS-pinned
 * HTTPS delivery in production, signs timestamped HMAC-SHA256 payloads, and
 * records delivery logs + bounded exponential retry backoff or dead-lettering.
 */

import { createHmac } from 'node:crypto';
import { getServerEnv, type ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import {
  decryptWebhookSecret,
  postWebhookOverPinnedHttps,
  resolveValidatedWebhookTargetUrl,
} from './domain-repository.ts';

export interface ClaimedWebhookDelivery {
  readonly id: string;
  readonly tenantId: string;
  readonly webhookEndpointId: string;
  readonly endpointName: string;
  readonly targetUrl: string;
  readonly signingSecretCiphertext: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly payloadJson: Record<string, unknown>;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly leaseToken: string;
  readonly leaseExpiresAt: string;
}

export interface WebhookOutboxPort {
  enqueueEvent(params: {
    readonly tenantId: string;
    readonly eventId: string;
    readonly eventType: string;
    readonly payload: Record<string, unknown>;
  }): Promise<{ readonly enqueuedCount: number; readonly deliveryIds: readonly string[] }>;

  claimNextDelivery(workerId: string, leaseSeconds: number): Promise<ClaimedWebhookDelivery | null>;

  completeDelivery(params: {
    readonly deliveryId: string;
    readonly leaseToken: string;
    readonly success: boolean;
    readonly httpStatus: number;
    readonly latencyMs: number;
    readonly responsePreview: string;
    readonly retryDelaySeconds: number;
  }): Promise<{ readonly status: string; readonly attempts: number; readonly maxAttempts: number }>;
}

export class SupabaseWebhookOutboxAdapter implements WebhookOutboxPort {
  private readonly env: ServerEnvironmentMap;
  private readonly fetchFn: typeof fetch;

  constructor(options?: {
    readonly overrideEnv?: ServerEnvironmentMap;
    readonly fetchImpl?: typeof fetch;
  }) {
    this.env = getServerEnv(options?.overrideEnv);
    this.fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private async callRpc<T>(rpcName: string, body: Record<string, unknown>): Promise<T[]> {
    const baseUrl = (this.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
    const serviceRoleKey = (this.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
    if (!baseUrl || !serviceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for webhook outbox RPCs.');
    }
    const res = await this.fetchFn(`${baseUrl}/rest/v1/rpc/${rpcName}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Webhook RPC ${rpcName} failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as T[];
    return Array.isArray(data) ? data : [];
  }

  public async enqueueEvent(params: {
    readonly tenantId: string;
    readonly eventId: string;
    readonly eventType: string;
    readonly payload: Record<string, unknown>;
  }): Promise<{ readonly enqueuedCount: number; readonly deliveryIds: readonly string[] }> {
    const rows = await this.callRpc<{ result_json?: any }>('radmux_enqueue_webhook_event', {
      p_tenant_id: params.tenantId,
      p_event_id: params.eventId,
      p_event_type: params.eventType,
      p_payload_json: params.payload,
    });
    const r = rows[0]?.result_json ?? {};
    return {
      enqueuedCount: Number(r.enqueued_count ?? 0),
      deliveryIds: Array.isArray(r.delivery_ids) ? r.delivery_ids.map(String) : [],
    };
  }

  public async claimNextDelivery(
    workerId: string,
    leaseSeconds: number,
  ): Promise<ClaimedWebhookDelivery | null> {
    const rows = await this.callRpc<{ delivery_json?: any }>('radmux_claim_webhook_delivery', {
      p_worker_id: workerId,
      p_lease_seconds: leaseSeconds,
    });
    const d = rows[0]?.delivery_json;
    if (!d) return null;
    return {
      id: String(d.id),
      tenantId: String(d.tenant_id),
      webhookEndpointId: String(d.webhook_endpoint_id),
      endpointName: String(d.endpoint_name ?? ''),
      targetUrl: String(d.target_url),
      signingSecretCiphertext: String(d.signing_secret_ciphertext),
      eventId: String(d.event_id),
      eventType: String(d.event_type),
      payloadJson: typeof d.payload_json === 'object' && d.payload_json !== null ? d.payload_json : {},
      attempts: Number(d.attempts ?? 1),
      maxAttempts: Number(d.max_attempts ?? 5),
      leaseToken: String(d.lease_token),
      leaseExpiresAt: String(d.lease_expires_at),
    };
  }

  public async completeDelivery(params: {
    readonly deliveryId: string;
    readonly leaseToken: string;
    readonly success: boolean;
    readonly httpStatus: number;
    readonly latencyMs: number;
    readonly responsePreview: string;
    readonly retryDelaySeconds: number;
  }): Promise<{ readonly status: string; readonly attempts: number; readonly maxAttempts: number }> {
    const rows = await this.callRpc<{ result_json?: any }>('radmux_complete_webhook_delivery', {
      p_delivery_id: params.deliveryId,
      p_lease_token: params.leaseToken,
      p_success: params.success,
      p_http_status: params.httpStatus,
      p_latency_ms: params.latencyMs,
      p_response_preview: params.responsePreview,
      p_retry_delay_seconds: params.retryDelaySeconds,
    });
    const r = rows[0]?.result_json ?? {};
    return {
      status: String(r.status ?? (params.success ? 'delivered' : 'queued')),
      attempts: Number(r.attempts ?? 1),
      maxAttempts: Number(r.max_attempts ?? 5),
    };
  }
}

export function computeWebhookSignatureHeader(
  signingSecret: string,
  payloadString: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): string {
  const sig = createHmac('sha256', signingSecret)
    .update(`${timestampSeconds}.${payloadString}`)
    .digest('hex');
  return `t=${timestampSeconds},v1=${sig}`;
}

export function computeWebhookRetryBackoffSeconds(attempts: number): number {
  const safeAttempt = Math.max(1, attempts);
  return Math.min(3600, 60 * 2 ** (safeAttempt - 1));
}

export interface WebhookBatchItemResult {
  readonly deliveryId: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly status: string;
  readonly httpStatus: number;
  readonly success: boolean;
}

export interface WebhookDispatcherBatchResult {
  readonly workerId: string;
  readonly processed: number;
  readonly delivered: number;
  readonly failed: number;
  readonly results: readonly WebhookBatchItemResult[];
}

export async function runWebhookDispatcherBatch(params: {
  readonly outbox: WebhookOutboxPort;
  readonly overrideEnv?: ServerEnvironmentMap;
  readonly fetchImpl?: typeof fetch;
  readonly workerId?: string;
  readonly maxDeliveries?: number;
  readonly leaseSeconds?: number;
}): Promise<WebhookDispatcherBatchResult> {
  const env = getServerEnv(params.overrideEnv);
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const workerId = (params.workerId ?? `webhook-worker-${Date.now().toString(36)}`).trim();
  const maxDeliveries = Math.max(1, Math.min(params.maxDeliveries ?? 10, 50));
  const leaseSeconds = Math.max(15, Math.min(params.leaseSeconds ?? 60, 600));

  const results: WebhookBatchItemResult[] = [];
  let delivered = 0;
  let failed = 0;

  for (let i = 0; i < maxDeliveries; i += 1) {
    const item = await params.outbox.claimNextDelivery(workerId, leaseSeconds);
    if (!item) break;

    const t0 = Date.now();
    let httpStatus = 502;
    let success = false;
    let responsePreview = 'DELIVERY_FAILED';

    try {
      const signingSecret = decryptWebhookSecret(item.signingSecretCiphertext, env);
      const resolvedTarget = await resolveValidatedWebhookTargetUrl(item.targetUrl, env);
      const timestampSec = Math.floor(Date.now() / 1000);
      const bodyPayload = JSON.stringify({
        id: item.eventId,
        deliveryId: item.id,
        eventType: item.eventType,
        tenantId: item.tenantId,
        timestamp: new Date(timestampSec * 1000).toISOString(),
        data: item.payloadJson,
      });
      const signatureHeader = computeWebhookSignatureHeader(
        signingSecret,
        bodyPayload,
        timestampSec,
      );
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Radmux-Signature': signatureHeader,
        'X-Radmux-Event': item.eventType,
        'X-Radmux-Event-Id': item.eventId,
        'X-Radmux-Delivery-Id': item.id,
      };

      if ((env.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
        const pinned = await postWebhookOverPinnedHttps(resolvedTarget, bodyPayload, headers);
        httpStatus = pinned.status;
        success = pinned.ok;
        responsePreview = pinned.bodyPreview;
      } else {
        const res = await fetchFn(resolvedTarget.url.toString(), {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
          headers,
          body: bodyPayload,
        });
        httpStatus = res.status;
        success = res.ok;
        responsePreview = (await res.text()).slice(0, 200) || `HTTP ${res.status}`;
      }
    } catch (err) {
      httpStatus = 502;
      success = false;
      responsePreview = err instanceof Error ? err.message.slice(0, 200) : 'DELIVERY_FAILED';
    }

    const latencyMs = Math.max(1, Date.now() - t0);
    const completion = await params.outbox.completeDelivery({
      deliveryId: item.id,
      leaseToken: item.leaseToken,
      success,
      httpStatus,
      latencyMs,
      responsePreview,
      retryDelaySeconds: computeWebhookRetryBackoffSeconds(item.attempts),
    });

    if (success) delivered += 1;
    else failed += 1;

    results.push({
      deliveryId: item.id,
      eventId: item.eventId,
      eventType: item.eventType,
      status: completion.status,
      httpStatus,
      success,
    });
  }

  return {
    workerId,
    processed: results.length,
    delivered,
    failed,
    results,
  };
}
