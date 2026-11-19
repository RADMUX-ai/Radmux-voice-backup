/**
 * RADMUX AI — Durable Customer Privacy Deletion Worker (Server-Only)
 *
 * Orchestrates the 3-stage customer erasure pipeline:
 *   1. Delete Firebase Authentication user via Identity Toolkit Admin REST API (`accounts:delete`).
 *      Requires service account IAM permission `firebaseauth.users.delete`. Fails closed on 403/5xx.
 *   2. List and delete customer-owned attachments in Supabase Storage bucket `portal-attachments`
 *      under prefix `${tenantId}/${customerId}/`. Fails closed on any storage API error.
 *   3. Finalize database PII redaction and mark `data_privacy_requests.status = 'completed'`
 *      via `service_role`-only RPC `radmux_complete_privacy_deletion_job`.
 *
 * Never uses setInterval or fire-and-forget loops; executes a bounded batch per invocation
 * (suitable for Vercel Cron / external worker scheduler).
 */

import {
  getServerEnv,
  resolveFirebaseServerConfig,
  type ServerEnvironmentMap,
} from '../auth/firebase-admin';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const IDENTITY_TOOLKIT_PROJECT_URL = 'https://identitytoolkit.googleapis.com/v1/projects';
const IDENTITY_TOOLKIT_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const PORTAL_ATTACHMENTS_BUCKET = 'portal-attachments';

export type PrivacyDeletionErrorCode =
  | 'FIREBASE_ADMIN_UNCONFIGURED'
  | 'FIREBASE_DELETE_IAM_MISSING'
  | 'FIREBASE_DELETE_FAILED'
  | 'STORAGE_CLEANUP_UNCONFIGURED'
  | 'STORAGE_CLEANUP_FAILED'
  | 'QUEUE_RPC_FAILED';

export class PrivacyDeletionWorkerError extends Error {
  public readonly code: PrivacyDeletionErrorCode;
  public readonly retryable: boolean;

  constructor(code: PrivacyDeletionErrorCode, message: string, retryable = true) {
    super(message);
    this.name = 'PrivacyDeletionWorkerError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface ClaimedPrivacyDeletionJob {
  readonly id: string;
  readonly tenantId: string;
  readonly privacyRequestId: string;
  readonly customerId: string;
  readonly portalAccountId: string | null;
  readonly firebaseUid: string;
  readonly status: string;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly leaseToken: string;
  readonly leaseExpiresAt: string;
  readonly firebaseDeletedAt: string | null;
  readonly storageCleanedAt: string | null;
  readonly dbRedactedAt: string | null;
}

export interface FirebaseUserDeleterPort {
  deleteUser(firebaseUid: string): Promise<{ readonly deleted: boolean; readonly alreadyAbsent: boolean }>;
}

export interface PortalStorageCleanerPort {
  deleteCustomerAttachments(
    tenantId: string,
    customerId: string,
  ): Promise<{ readonly deletedCount: number; readonly prefix: string }>;
}

export interface PrivacyDeletionQueuePort {
  claimNextJob(workerId: string, leaseSeconds: number): Promise<ClaimedPrivacyDeletionJob | null>;
  recordStage(
    jobId: string,
    leaseToken: string,
    stage: 'firebase_deleted' | 'storage_cleaned',
    metadata: Record<string, unknown>,
  ): Promise<void>;
  completeJob(jobId: string, leaseToken: string): Promise<{ readonly completedAt: string }>;
  failJob(params: {
    readonly jobId: string;
    readonly leaseToken: string;
    readonly errorCode: string;
    readonly errorMessage: string;
    readonly retryDelaySeconds: number;
  }): Promise<{ readonly jobStatus: string; readonly attempts: number; readonly maxAttempts: number }>;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function encodeJwtPart(value: Record<string, unknown>): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

function decodePkcs8Pem(pem: string): Uint8Array {
  const normalized = pem.replace(/\\n/g, '\n').trim();
  if (
    !normalized.startsWith('-----BEGIN PRIVATE KEY-----') ||
    !normalized.endsWith('-----END PRIVATE KEY-----')
  ) {
    throw new PrivacyDeletionWorkerError(
      'FIREBASE_ADMIN_UNCONFIGURED',
      'FIREBASE_PRIVATE_KEY must be a PKCS#8 PEM private key.',
      false,
    );
  }
  const base64 = normalized
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s+/g, '');
  try {
    return Uint8Array.from(globalThis.atob(base64), (c) => c.charCodeAt(0));
  } catch {
    throw new PrivacyDeletionWorkerError(
      'FIREBASE_ADMIN_UNCONFIGURED',
      'FIREBASE_PRIVATE_KEY is not valid base64 PEM.',
      false,
    );
  }
}

async function signGoogleServiceAccountJwt(input: {
  readonly clientEmail: string;
  readonly privateKeyPem: string;
  readonly nowSeconds: number;
}): Promise<string> {
  const header = encodeJwtPart({ alg: 'RS256', typ: 'JWT' });
  const payload = encodeJwtPart({
    iss: input.clientEmail,
    scope: IDENTITY_TOOLKIT_SCOPE,
    aud: GOOGLE_OAUTH_TOKEN_URL,
    iat: input.nowSeconds,
    exp: input.nowSeconds + 3600,
  });
  const unsigned = `${header}.${payload}`;
  const privateKey = await globalThis.crypto.subtle.importKey(
    'pkcs8',
    decodePkcs8Pem(input.privateKeyPem) as unknown as BufferSource,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      privateKey,
      new TextEncoder().encode(unsigned),
    ),
  );
  return `${unsigned}.${base64UrlEncode(sig)}`;
}

/**
 * Deletes Firebase Auth users via Identity Toolkit REST API (`accounts:delete`).
 * Fails closed when credentials are missing or when the service account lacks
 * `firebaseauth.users.delete` (HTTP 401/403).
 */
export class GoogleFirebaseUserDeleter implements FirebaseUserDeleterPort {
  private readonly env: ServerEnvironmentMap;
  private readonly fetchFn: typeof fetch;
  private cachedAccessToken: string | null = null;
  private accessTokenExpiresAtMs = 0;

  constructor(options?: {
    readonly overrideEnv?: ServerEnvironmentMap;
    readonly fetchImpl?: typeof fetch;
  }) {
    this.env = getServerEnv(options?.overrideEnv);
    this.fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public async deleteUser(
    firebaseUid: string,
  ): Promise<{ readonly deleted: boolean; readonly alreadyAbsent: boolean }> {
    const uid = (firebaseUid ?? '').trim();
    if (!uid || uid.length > 128) {
      throw new PrivacyDeletionWorkerError(
        'FIREBASE_DELETE_FAILED',
        'Invalid Firebase UID for deletion.',
        false,
      );
    }

    const config = resolveFirebaseServerConfig(this.env);
    const clientEmail = (this.env.FIREBASE_CLIENT_EMAIL ?? '').trim();
    const privateKeyPem = (this.env.FIREBASE_PRIVATE_KEY ?? '').trim();
    if (!clientEmail || !privateKeyPem) {
      throw new PrivacyDeletionWorkerError(
        'FIREBASE_ADMIN_UNCONFIGURED',
        'FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY are required for Firebase Auth user deletion.',
        false,
      );
    }

    const accessToken = await this.getAccessToken(clientEmail, privateKeyPem);
    let response: Response;
    try {
      response = await this.fetchFn(
        `${IDENTITY_TOOLKIT_PROJECT_URL}/${encodeURIComponent(config.projectId)}/accounts:delete`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ localId: uid }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch (err) {
      throw new PrivacyDeletionWorkerError(
        'FIREBASE_DELETE_FAILED',
        `Network error calling Firebase accounts:delete: ${err instanceof Error ? err.message : 'unknown'}`,
        true,
      );
    }

    if (response.ok) {
      return { deleted: true, alreadyAbsent: false };
    }

    const rawBody = await response.text().catch(() => '');
    if (response.status === 401 || response.status === 403) {
      throw new PrivacyDeletionWorkerError(
        'FIREBASE_DELETE_IAM_MISSING',
        `Firebase Identity Toolkit rejected accounts:delete (HTTP ${response.status}). Grant firebaseauth.users.delete IAM permission to the service account.`,
        false,
      );
    }
    if (response.status === 400 && rawBody.includes('USER_NOT_FOUND')) {
      return { deleted: true, alreadyAbsent: true };
    }

    throw new PrivacyDeletionWorkerError(
      'FIREBASE_DELETE_FAILED',
      `Firebase accounts:delete failed with HTTP ${response.status}.`,
      response.status >= 500 || response.status === 429,
    );
  }

  private async getAccessToken(clientEmail: string, privateKeyPem: string): Promise<string> {
    const nowMs = Date.now();
    if (this.cachedAccessToken && nowMs < this.accessTokenExpiresAtMs) {
      return this.cachedAccessToken;
    }

    const assertion = await signGoogleServiceAccountJwt({
      clientEmail,
      privateKeyPem,
      nowSeconds: Math.floor(nowMs / 1000),
    });

    const response = await this.fetchFn(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new PrivacyDeletionWorkerError(
        'FIREBASE_DELETE_FAILED',
        `Google OAuth token exchange failed (HTTP ${response.status}).`,
        response.status >= 500,
      );
    }

    const body = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      token_type?: string;
    };
    if (!body.access_token || body.token_type !== 'Bearer') {
      throw new PrivacyDeletionWorkerError(
        'FIREBASE_DELETE_FAILED',
        'Google OAuth returned an invalid access token payload.',
        true,
      );
    }

    this.cachedAccessToken = body.access_token;
    this.accessTokenExpiresAtMs = Date.now() + Math.max(60, (body.expires_in ?? 3600) - 60) * 1000;
    return body.access_token;
  }
}

/**
 * Recursively enumerates and deletes customer-owned objects inside `portal-attachments`
 * under `${tenantId}/${customerId}/`. Fails closed on any storage error.
 */
export class SupabasePortalStorageCleaner implements PortalStorageCleanerPort {
  private readonly env: ServerEnvironmentMap;
  private readonly fetchFn: typeof fetch;

  constructor(options?: {
    readonly overrideEnv?: ServerEnvironmentMap;
    readonly fetchImpl?: typeof fetch;
  }) {
    this.env = getServerEnv(options?.overrideEnv);
    this.fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public async deleteCustomerAttachments(
    tenantId: string,
    customerId: string,
  ): Promise<{ readonly deletedCount: number; readonly prefix: string }> {
    const baseUrl = (this.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
    const serviceRoleKey = (this.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
    if (!baseUrl || !serviceRoleKey) {
      throw new PrivacyDeletionWorkerError(
        'STORAGE_CLEANUP_UNCONFIGURED',
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for Storage attachment cleanup.',
        false,
      );
    }

    const rootPrefix = `${tenantId}/${customerId}`;
    const objectPaths = await this.listPrefixRecursive(baseUrl, serviceRoleKey, rootPrefix, 0);

    if (objectPaths.length === 0) {
      return { deletedCount: 0, prefix: rootPrefix };
    }

    // Delete in bounded chunks of 100 paths
    let deletedCount = 0;
    for (let i = 0; i < objectPaths.length; i += 100) {
      const batch = objectPaths.slice(i, i + 100);
      const res = await this.fetchFn(
        `${baseUrl}/storage/v1/object/${PORTAL_ATTACHMENTS_BUCKET}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${serviceRoleKey}`,
            apikey: serviceRoleKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prefixes: batch }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!res.ok) {
        throw new PrivacyDeletionWorkerError(
          'STORAGE_CLEANUP_FAILED',
          `Supabase Storage delete failed for ${rootPrefix} (HTTP ${res.status}).`,
          res.status >= 500 || res.status === 429,
        );
      }
      deletedCount += batch.length;
    }

    return { deletedCount, prefix: rootPrefix };
  }

  private async listPrefixRecursive(
    baseUrl: string,
    serviceRoleKey: string,
    prefix: string,
    depth: number,
  ): Promise<string[]> {
    if (depth > 4) return [];

    const res = await this.fetchFn(
      `${baseUrl}/storage/v1/object/list/${PORTAL_ATTACHMENTS_BUCKET}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prefix,
          limit: 100,
          offset: 0,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (!res.ok) {
      throw new PrivacyDeletionWorkerError(
        'STORAGE_CLEANUP_FAILED',
        `Supabase Storage list failed for ${prefix} (HTTP ${res.status}).`,
        res.status >= 500 || res.status === 429,
      );
    }

    const entries = (await res.json()) as Array<{ name?: string; id?: string | null }>;
    if (!Array.isArray(entries) || entries.length === 0) return [];

    const paths: string[] = [];
    for (const entry of entries) {
      const name = (entry?.name ?? '').trim();
      if (!name || name === '.emptyFolderPlaceholder') continue;
      const fullPath = `${prefix}/${name}`;
      if (entry.id === null) {
        const nested = await this.listPrefixRecursive(baseUrl, serviceRoleKey, fullPath, depth + 1);
        paths.push(...nested);
      } else {
        paths.push(fullPath);
      }
    }
    return paths;
  }
}

export class SupabasePrivacyDeletionQueueAdapter implements PrivacyDeletionQueuePort {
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
      throw new PrivacyDeletionWorkerError(
        'QUEUE_RPC_FAILED',
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for privacy deletion queue RPCs.',
        false,
      );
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
      throw new PrivacyDeletionWorkerError(
        'QUEUE_RPC_FAILED',
        `RPC ${rpcName} failed (HTTP ${res.status}): ${text.slice(0, 200)}`,
        res.status >= 500,
      );
    }
    const data = (await res.json()) as T[];
    return Array.isArray(data) ? data : [];
  }

  public async claimNextJob(
    workerId: string,
    leaseSeconds: number,
  ): Promise<ClaimedPrivacyDeletionJob | null> {
    const rows = await this.callRpc<{ job_json?: any }>('radmux_claim_privacy_deletion_job', {
      p_worker_id: workerId,
      p_lease_seconds: leaseSeconds,
    });
    const j = rows[0]?.job_json;
    if (!j) return null;
    return {
      id: String(j.id),
      tenantId: String(j.tenant_id),
      privacyRequestId: String(j.privacy_request_id),
      customerId: String(j.customer_id),
      portalAccountId: j.portal_account_id ? String(j.portal_account_id) : null,
      firebaseUid: String(j.firebase_uid),
      status: String(j.status),
      attempts: Number(j.attempts ?? 1),
      maxAttempts: Number(j.max_attempts ?? 5),
      leaseToken: String(j.lease_token),
      leaseExpiresAt: String(j.lease_expires_at),
      firebaseDeletedAt: j.firebase_deleted_at ? String(j.firebase_deleted_at) : null,
      storageCleanedAt: j.storage_cleaned_at ? String(j.storage_cleaned_at) : null,
      dbRedactedAt: j.db_redacted_at ? String(j.db_redacted_at) : null,
    };
  }

  public async recordStage(
    jobId: string,
    leaseToken: string,
    stage: 'firebase_deleted' | 'storage_cleaned',
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.callRpc('radmux_record_privacy_deletion_stage', {
      p_job_id: jobId,
      p_lease_token: leaseToken,
      p_stage: stage,
      p_metadata: metadata,
    });
  }

  public async completeJob(
    jobId: string,
    leaseToken: string,
  ): Promise<{ readonly completedAt: string }> {
    const rows = await this.callRpc<{ result_json?: any }>('radmux_complete_privacy_deletion_job', {
      p_job_id: jobId,
      p_lease_token: leaseToken,
    });
    return {
      completedAt: String(rows[0]?.result_json?.completed_at ?? new Date().toISOString()),
    };
  }

  public async failJob(params: {
    readonly jobId: string;
    readonly leaseToken: string;
    readonly errorCode: string;
    readonly errorMessage: string;
    readonly retryDelaySeconds: number;
  }): Promise<{ readonly jobStatus: string; readonly attempts: number; readonly maxAttempts: number }> {
    const rows = await this.callRpc<{ result_json?: any }>('radmux_fail_privacy_deletion_job', {
      p_job_id: params.jobId,
      p_lease_token: params.leaseToken,
      p_error_code: params.errorCode,
      p_error_message: params.errorMessage,
      p_retry_delay_seconds: params.retryDelaySeconds,
    });
    const r = rows[0]?.result_json ?? {};
    return {
      jobStatus: String(r.job_status ?? 'queued'),
      attempts: Number(r.attempts ?? 1),
      maxAttempts: Number(r.max_attempts ?? 5),
    };
  }
}

export interface PrivacyDeletionBatchItemResult {
  readonly jobId: string;
  readonly privacyRequestId: string;
  readonly outcome: 'completed' | 'retry_scheduled' | 'failed_terminal';
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface PrivacyDeletionBatchResult {
  readonly workerId: string;
  readonly processed: number;
  readonly completed: number;
  readonly failed: number;
  readonly results: readonly PrivacyDeletionBatchItemResult[];
}

export function computePrivacyRetryBackoffSeconds(attempts: number): number {
  const safeAttempt = Math.max(1, attempts);
  return Math.min(3600, 60 * 2 ** (safeAttempt - 1));
}

export async function runPrivacyDeletionWorkerBatch(params: {
  readonly queue: PrivacyDeletionQueuePort;
  readonly firebaseDeleter: FirebaseUserDeleterPort;
  readonly storageCleaner: PortalStorageCleanerPort;
  readonly workerId?: string;
  readonly maxJobs?: number;
  readonly leaseSeconds?: number;
}): Promise<PrivacyDeletionBatchResult> {
  const workerId = (params.workerId ?? `privacy-worker-${Date.now().toString(36)}`).trim();
  const maxJobs = Math.max(1, Math.min(params.maxJobs ?? 5, 25));
  const leaseSeconds = Math.max(30, Math.min(params.leaseSeconds ?? 120, 900));

  const results: PrivacyDeletionBatchItemResult[] = [];
  let completed = 0;
  let failed = 0;

  for (let i = 0; i < maxJobs; i += 1) {
    const job = await params.queue.claimNextJob(workerId, leaseSeconds);
    if (!job) break;

    try {
      // Stage 1: Firebase Authentication user deletion
      if (!job.firebaseDeletedAt) {
        const fbRes = await params.firebaseDeleter.deleteUser(job.firebaseUid);
        await params.queue.recordStage(job.id, job.leaseToken, 'firebase_deleted', {
          provider: 'identitytoolkit',
          alreadyAbsent: fbRes.alreadyAbsent,
        });
      }

      // Stage 2: Supabase Storage customer attachments deletion
      if (!job.storageCleanedAt) {
        const storageRes = await params.storageCleaner.deleteCustomerAttachments(
          job.tenantId,
          job.customerId,
        );
        await params.queue.recordStage(job.id, job.leaseToken, 'storage_cleaned', {
          bucket: PORTAL_ATTACHMENTS_BUCKET,
          prefix: storageRes.prefix,
          deletedCount: storageRes.deletedCount,
        });
      }

      // Stage 3: Transactional DB PII redaction & privacy request finalization
      await params.queue.completeJob(job.id, job.leaseToken);
      completed += 1;
      results.push({
        jobId: job.id,
        privacyRequestId: job.privacyRequestId,
        outcome: 'completed',
      });
    } catch (err) {
      const errorCode =
        err instanceof PrivacyDeletionWorkerError ? err.code : 'PRIVACY_WORKER_UNEXPECTED_ERROR';
      const errorMessage = err instanceof Error ? err.message : 'Unexpected worker error';
      const retryDelaySeconds = computePrivacyRetryBackoffSeconds(job.attempts);

      const failRes = await params.queue.failJob({
        jobId: job.id,
        leaseToken: job.leaseToken,
        errorCode,
        errorMessage,
        retryDelaySeconds,
      });
      failed += 1;
      results.push({
        jobId: job.id,
        privacyRequestId: job.privacyRequestId,
        outcome: failRes.jobStatus === 'failed' ? 'failed_terminal' : 'retry_scheduled',
        errorCode,
        errorMessage,
      });
    }
  }

  return {
    workerId,
    processed: results.length,
    completed,
    failed,
    results,
  };
}
