import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTypedPortalApiFailure,
  readSafeJsonApiResponse,
  type CustomerRegistrationStage,
} from './portal-diagnostics';

const stage: CustomerRegistrationStage = 'CUSTOMER_SESSION_ESTABLISH';
const operation = 'POST /api/v1/portal/voice/live-token';

async function classify(status: number, code: string, message: string) {
  const response = new Response(
    JSON.stringify({
      ok: false,
      code,
      error: { code, message },
    }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-radmux-api-origin': 'radmux-v1-router',
        'x-radmux-request-id': 'voice-test-correlation-001',
      },
    },
  );

  const parsed = await readSafeJsonApiResponse(response, { correlationId: 'voice-test-correlation-001', stage, operation });
  return buildTypedPortalApiFailure({
    parsed,
    stage,
    operation,
    defaultFailureCategory: 'unknown_internal_failure',
    defaultFailureMessageFa: 'سرویس صوتی در حال حاضر در دسترس نیست.',
  });
}

test('Portal voice classifier keeps actual Supabase configuration failures in the database category', async () => {
  for (const code of ['V1_STORAGE_UNAVAILABLE', 'SUPABASE_CONFIG_MISSING']) {
    const error = await classify(
      503,
      code,
      'تنظیمات پایگاه داده سرور کامل نیست.',
    );
    assert.equal(error.category, 'backend_unconfigured_503');
    assert.equal(error.safeErrorCode, code);
    assert.match(error.userMessageFa, /پایگاه داده عملیاتی/);
  }
});

test('Portal voice classifier does not mislabel a Gemini API key failure as a database outage', async () => {
  const message = 'کلید Gemini نامعتبر است یا دسترسی Live API برای آن فعال نیست.';
  const error = await classify(503, 'GEMINI_TOKEN_PROVISION_FAILED', message);

  assert.equal(error.category, 'provider_unavailable_503');
  assert.equal(error.errorClass, 'UpstreamServiceUnavailableError');
  assert.equal(error.safeErrorCode, 'GEMINI_TOKEN_PROVISION_FAILED');
  assert.equal(error.httpStatus, 503);
  assert.equal(error.userMessageFa, message);
  assert.doesNotMatch(error.userMessageFa, /پایگاه داده عملیاتی/);
});

test('Portal voice classifier shows a precise configured-key failure without exposing raw provider details', async () => {
  const message = 'کلید دسترسی سرویس هوش مصنوعی تنظیم نشده است؛ پشتیبانی صوتی در حال حاضر فعال نیست.';
  const error = await classify(503, 'GEMINI_API_KEY_MISSING', message);

  assert.equal(error.category, 'provider_unavailable_503');
  assert.equal(error.safeErrorCode, 'GEMINI_API_KEY_MISSING');
  assert.equal(error.userMessageFa, message);
  assert.doesNotMatch(error.userMessageFa, /پایگاه داده عملیاتی|secret|AIza/);
});

test('Unknown upstream 503 remains an upstream failure and preserves safe correlation metadata', async () => {
  const message = 'سرویس صدور توکن موقت Gemini Live ناموفق بود.';
  const error = await classify(503, 'INTERNAL_PROVIDER_FAILURE', message);

  assert.equal(error.category, 'provider_unavailable_503');
  assert.equal(error.safeErrorCode, 'INTERNAL_PROVIDER_FAILURE');
  assert.equal(error.apiOrigin, 'radmux-v1-router');
  assert.equal(error.correlationId, 'voice-test-correlation-001');
  assert.equal(error.userMessageFa, message);
});
