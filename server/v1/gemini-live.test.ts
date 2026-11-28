import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGeminiLiveEphemeralToken,
  GEMINI_LIVE_EPHEMERAL_TOKEN_CREATE_URL,
  GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL,
  GeminiLiveProvisioningError,
  resolveGeminiLiveModel,
  resolveGeminiLiveSpeechLanguageCode,
} from './gemini-live';


test('Gemini Live model resolution defaults to the current realtime-audio compatibility model and allows explicit 3.8 opt-in', () => {
  assert.equal(resolveGeminiLiveModel(undefined), 'gemini-3.1-flash-live-preview');
  assert.equal(resolveGeminiLiveModel(' gemini-3.1-flash-live-preview '), 'gemini-3.1-flash-live-preview');
  assert.equal(resolveGeminiLiveModel('gemini-3.8-live'), 'gemini-3.8-live');
});

test('Gemini Live selects the documented Persian language code for each model family', () => {
  assert.equal(resolveGeminiLiveSpeechLanguageCode('gemini-3.8-live'), 'fa');
  assert.equal(resolveGeminiLiveSpeechLanguageCode('gemini-3.1-flash-live-preview'), 'fa-IR');
});

test('Gemini Live model resolution rejects unapproved model identifiers', () => {
  assert.throws(
    () => resolveGeminiLiveModel('gemini-unknown-live'),
    (error: unknown) =>
      error instanceof GeminiLiveProvisioningError &&
      error.code === 'GEMINI_LIVE_MODEL_INVALID' &&
      error.statusCode === 500,
  );
});

test('Gemini Live knowledge tool requires tenant-specific retrieval and spoken evidence attribution', () => {
  const declaration = GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL.functionDeclarations[0]!;
  assert.equal(declaration.name, 'search_tenant_knowledge');
  assert.match(declaration.description, /Call this tool before answering any tenant-specific business question/);
  assert.match(declaration.description, /cite its source title\/code in spoken answers/);
  assert.match(declaration.description, /does NOT query live prices, inventory/);
  assert.deepEqual(declaration.parameters.required, ['query']);
});

test('Gemini Live token provisioning requires a server-only API key', async () => {
  await assert.rejects(
    () =>
      createGeminiLiveEphemeralToken({
        apiKey: '',
        systemInstruction: 'You are RADMUX.',
      }),
    (error: unknown) =>
      error instanceof GeminiLiveProvisioningError &&
      error.code === 'GEMINI_API_KEY_MISSING' &&
      error.statusCode === 503,
  );
});

test('Gemini Live token provisioning applies the configured Live model to the one-use token', async () => {
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  const token = await createGeminiLiveEphemeralToken({
    apiKey: 'server-only-test-key',
    model: resolveGeminiLiveModel('gemini-3.1-flash-live-preview'),
    systemInstruction: 'Answer in Persian and use approved knowledge only.',
    now: () => Date.parse('2026-11-23T10:00:00.000Z'),
    fetchImpl: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(
        JSON.stringify({
          name: 'auth_tokens/radmux-test-token',
          expireTime: '2026-11-23T10:30:00.000Z',
          newSessionExpireTime: '2026-11-23T10:01:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  assert.equal(
    requestUrl,
    GEMINI_LIVE_EPHEMERAL_TOKEN_CREATE_URL,
  );
  assert.equal(requestUrl, 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens');
  assert.equal(requestInit?.method, 'POST');
  const headers = new Headers(requestInit?.headers);
  assert.equal(headers.get('x-goog-api-key'), 'server-only-test-key');

  const body = JSON.parse(String(requestInit?.body));
  assert.equal(body.uses, 1);
  assert.equal(body.bidiGenerateContentSetup.model, 'models/gemini-3.1-flash-live-preview');
  assert.deepEqual(body.bidiGenerateContentSetup.generationConfig.responseModalities, ['AUDIO']);
  assert.deepEqual(body.bidiGenerateContentSetup.inputAudioTranscription, {});
  assert.deepEqual(body.bidiGenerateContentSetup.outputAudioTranscription, {});
  assert.deepEqual(
    body.bidiGenerateContentSetup.contextWindowCompression,
    { slidingWindow: {} },
  );
  assert.equal(
    body.bidiGenerateContentSetup.generationConfig.speechConfig.languageCode,
    'fa-IR',
  );
  assert.equal(
    body.bidiGenerateContentSetup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
    'Gacrux',
  );
  assert.equal(
    body.bidiGenerateContentSetup.systemInstruction.parts[0].text,
    'Answer in Persian and use approved knowledge only.',
  );
  assert.deepEqual(
    body.bidiGenerateContentSetup.tools,
    [GEMINI_LIVE_TENANT_KNOWLEDGE_TOOL],
  );
  assert.equal('sessionResumption' in body.bidiGenerateContentSetup, false);
  assert.equal('liveConnectConstraints' in body, false);
  assert.equal('lockAdditionalFields' in body, false);
  assert.equal('toolConfig' in body.bidiGenerateContentSetup, false);
  assert.equal(typeof body.fieldMask, 'string');
  for (const field of [
    'model',
    'generationConfig.responseModalities',
    'generationConfig.speechConfig',
    'inputAudioTranscription',
    'outputAudioTranscription',
    'contextWindowCompression.slidingWindow',
    'systemInstruction.parts',
    'tools',
  ]) {
    assert.ok(body.fieldMask.split(',').includes(field), `fieldMask is missing ${field}: ${body.fieldMask}`);
  }

  assert.equal(token.name, 'auth_tokens/radmux-test-token');
  assert.equal(token.model, 'gemini-3.1-flash-live-preview');
  assert.equal(token.expiresAt, '2026-11-23T10:30:00.000Z');
  assert.equal(token.newSessionExpiresAt, '2026-11-23T10:01:00.000Z');
  assert.equal(JSON.stringify(token).includes('server-only-test-key'), false);
});

test('Gemini Live token provisioning fails closed when Google rejects the API key', async () => {
  await assert.rejects(
    () =>
      createGeminiLiveEphemeralToken({
        apiKey: 'invalid-test-key',
        systemInstruction: 'You are RADMUX.',
        fetchImpl: async () =>
          new Response('secret provider diagnostic must not escape', { status: 401 }),
      }),
    (error: unknown) =>
      error instanceof GeminiLiveProvisioningError &&
      error.code === 'GEMINI_TOKEN_PROVISION_FAILED' &&
      error.statusCode === 503 &&
      error.providerHttpStatus === 401 &&
      !error.message.includes('secret provider diagnostic'),
  );
});

test('Gemini Live token provisioning distinguishes rate limits', async () => {
  await assert.rejects(
    () =>
      createGeminiLiveEphemeralToken({
        apiKey: 'test-key',
        systemInstruction: 'You are RADMUX.',
        fetchImpl: async () => new Response('{}', { status: 429 }),
      }),
    (error: unknown) =>
      error instanceof GeminiLiveProvisioningError &&
      error.statusCode === 429 &&
      error.providerHttpStatus === 429,
  );
});


test('Gemini Live preserves sanitized provider diagnostics while redacting API keys and ephemeral tokens', async () => {
  const rawKey = 'AQ.' + 'A'.repeat(36);
  const rawToken = 'auth_tokens/' + 'secret-token-123';
  const providerMessage = `Invalid key ${rawKey}; rejected token ${rawToken}`;

  await assert.rejects(
    () => createGeminiLiveEphemeralToken({
      apiKey: 'test-server-key',
      systemInstruction: 'You are RADMUX.',
      fetchImpl: async () => new Response(
        JSON.stringify({
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: providerMessage,
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      ),
    }),
    (error: unknown) => {
      assert.ok(error instanceof GeminiLiveProvisioningError);
      assert.equal(error.providerHttpStatus, 400);
      assert.equal(error.providerErrorCode, 'INVALID_ARGUMENT');
      assert.ok(error.providerErrorMessage?.includes('[REDACTED_API_KEY]'));
      assert.ok(error.providerErrorMessage?.includes('[REDACTED_EPHEMERAL_TOKEN]'));
      assert.equal(error.providerErrorMessage?.includes(rawKey), false);
      assert.equal(error.providerErrorMessage?.includes(rawToken), false);
      assert.equal(error.message.includes(providerMessage), false);
      return true;
    },
  );
});
