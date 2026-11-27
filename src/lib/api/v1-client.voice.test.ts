import assert from 'node:assert/strict';
import test from 'node:test';
import { startV1CustomerPortalVoiceSession, subscribeV1RealtimeStream } from './v1-client';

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


test('Realtime SSE client reconnects after a bounded stream and resumes with Last-Event-ID', async () => {
  const originalFetch = globalThis.fetch;
  const requestedHeaders: Array<Record<string, string>> = [];
  const encoder = new TextEncoder();
  let requestCount = 0;
  let unsubscribe: () => void = () => {};
  const received: string[] = [];

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestCount += 1;
    requestedHeaders.push({ ...((init?.headers ?? {}) as Record<string, string>) });
    const eventId = requestCount === 1 ? 'evt-resume-1' : 'evt-resume-2';
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const firstFrame = requestCount === 1 ? 'retry: 250\\n\\n' : '';
        controller.enqueue(
          encoder.encode(
            `${firstFrame}event: ticket.updated\\nid: ${eventId}\\ndata: {"id":"${eventId}"}\\n\\n`,
          ),
        );
        controller.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as typeof fetch;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('SSE reconnect test timed out')), 4_000);
      unsubscribe = subscribeV1RealtimeStream({
        scope: 'operator',
        onEvent: (event) => {
          received.push(event.id ?? '');
          if (received.length === 2) {
            clearTimeout(timeout);
            unsubscribe();
            resolve();
          }
        },
      });
    });

    assert.equal(requestCount, 2);
    assert.deepEqual(received, ['evt-resume-1', 'evt-resume-2']);
    assert.equal(requestedHeaders[1]?.['Last-Event-ID'], 'evt-resume-1');
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
  }
});
