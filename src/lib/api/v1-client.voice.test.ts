import assert from 'node:assert/strict';
import test from 'node:test';
import { startV1CustomerPortalVoiceSession } from './v1-client';

test('Customer Portal voice session start sends a single stable Idempotency-Key in header and body', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let requestedInit: RequestInit | undefined;
  const expectedSession = { id: 'voice-session-test-1', status: 'active' };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrl = String(input);
    requestedInit = init;
    return new Response(JSON.stringify({ ok: true, session: expectedSession }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const session = await startV1CustomerPortalVoiceSession(
      { idToken: 'verified-test-token' },
      {
        conversationId: 'conversation-test-1',
        connectionMode: 'live_webrtc',
        idempotencyKey: 'voice-start-test-0001',
      },
    );

    assert.equal(session.id, expectedSession.id);
    assert.equal(requestedUrl, '/api/v1/portal/voice/sessions');
    assert.equal(requestedInit?.method, 'POST');
    const headers = requestedInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer verified-test-token');
    assert.equal(headers['Idempotency-Key'], 'voice-start-test-0001');
    const body = JSON.parse(String(requestedInit?.body));
    assert.equal(body.idempotencyKey, headers['Idempotency-Key']);
    assert.equal(body.conversationId, 'conversation-test-1');
    assert.equal(body.connectionMode, 'live_webrtc');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Customer Portal voice session start generates a valid idempotency key when caller omits one', async () => {
  const originalFetch = globalThis.fetch;
  let requestedInit: RequestInit | undefined;

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestedInit = init;
    return new Response(JSON.stringify({ ok: true, session: { id: 'voice-session-test-2' } }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await startV1CustomerPortalVoiceSession({ idToken: 'verified-test-token' });
    const headers = requestedInit?.headers as Record<string, string>;
    const key = headers['Idempotency-Key'];
    assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    const body = JSON.parse(String(requestedInit?.body));
    assert.equal(body.idempotencyKey, key);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
