import assert from 'node:assert/strict';
import test from 'node:test';
import { assertInternalWorkerAuthorized } from './api-router';

const WORKER_SECRET = 'worker-secret-0123456789abcdef';
const CRON_SECRET = 'cron-secret-0123456789abcdef';

function request(headers: Record<string, string>): any {
  return {
    method: 'POST',
    url: '/api/v1/internal/workers/webhooks',
    headers,
  };
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'errorCode' in error &&
    error.errorCode === code
  );
}

test('internal workers accept CRON_SECRET bearer when RADMUX_WORKER_SECRET is also configured', () => {
  assert.doesNotThrow(() =>
    assertInternalWorkerAuthorized(request({ authorization: 'Bearer ' + CRON_SECRET }), {
      RADMUX_WORKER_SECRET: WORKER_SECRET,
      CRON_SECRET,
    } as any),
  );
});

test('internal workers accept RADMUX_WORKER_SECRET header when both secrets are configured', () => {
  assert.doesNotThrow(() =>
    assertInternalWorkerAuthorized(request({ 'x-radmux-worker-secret': WORKER_SECRET }), {
      RADMUX_WORKER_SECRET: WORKER_SECRET,
      CRON_SECRET,
    } as any),
  );
});

test('internal workers accept CRON_SECRET when it is the only configured credential', () => {
  assert.doesNotThrow(() =>
    assertInternalWorkerAuthorized(request({ authorization: 'Bearer ' + CRON_SECRET }), {
      CRON_SECRET,
    } as any),
  );
});

test('internal workers reject an invalid credential even when both valid secrets are configured', () => {
  assert.throws(
    () =>
      assertInternalWorkerAuthorized(request({ authorization: 'Bearer invalid-worker-token' }), {
        RADMUX_WORKER_SECRET: WORKER_SECRET,
        CRON_SECRET,
      } as any),
    (error: unknown) => hasErrorCode(error, 'WORKER_UNAUTHORIZED'),
  );
});

test('internal workers fail closed when no sufficiently strong credential is configured', () => {
  assert.throws(
    () => assertInternalWorkerAuthorized(request({ authorization: 'Bearer ' + CRON_SECRET }), {}),
    (error: unknown) => hasErrorCode(error, 'WORKER_SECRET_UNCONFIGURED'),
  );
});
