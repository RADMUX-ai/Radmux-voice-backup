import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodePcm16Base64,
  encodePcm16Base64,
  GeminiLiveBrowserSession,
  resolveVoiceSpeakerToggleAction,
} from './gemini-live-browser';

class FakeWebSocket {
  static readonly instances: FakeWebSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  readonly sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  }

  close(code = 1000, reason = 'test close'): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean: true } as CloseEvent);
  }
}

test('speaker control recovers a suspended AudioContext instead of toggling an enabled speaker off', () => {
  assert.equal(resolveVoiceSpeakerToggleAction(true, 'running'), 'disable');
  assert.equal(resolveVoiceSpeakerToggleAction(true, 'suspended'), 'resume');
  assert.equal(resolveVoiceSpeakerToggleAction(true, 'interrupted'), 'resume');
  assert.equal(resolveVoiceSpeakerToggleAction(false, 'running'), 'enable');
  assert.equal(resolveVoiceSpeakerToggleAction(false, 'suspended'), 'enable-and-resume');
  assert.equal(resolveVoiceSpeakerToggleAction(false, 'interrupted'), 'enable-and-resume');
  assert.equal(resolveVoiceSpeakerToggleAction(true, 'closed'), 'restart');
  assert.equal(resolveVoiceSpeakerToggleAction(false, 'unavailable'), 'restart');
});

test('Gemini Live PCM16 encoder and decoder preserve signed little-endian samples', () => {
  const input = new Float32Array([-1, -0.5, 0, 0.5, 1]);
  const encoded = encodePcm16Base64(input);
  const decoded = decodePcm16Base64(encoded);

  assert.equal(decoded.length, input.length);
  assert.ok(Math.abs(decoded[0] + 1) < 0.0001);
  assert.ok(Math.abs(decoded[1] + 0.5) < 0.0001);
  assert.equal(decoded[2], 0);
  assert.ok(Math.abs(decoded[3] - 0.5) < 0.0001);
  assert.equal(decoded[4], 1);
});

test('Gemini Live browser session connects with constrained one-use token and documented v1alpha setup', async () => {
  FakeWebSocket.instances.length = 0;
  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/radmux-one-use-token',
    model: 'gemini-3.8-live',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: {} as AudioContext,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: { onFunctionCall: async () => ({ status: 'ok' }) },
  });

  const connecting = client.connect();
  const socket = FakeWebSocket.instances[0];
  assert.ok(socket);
  const url = new URL(socket.url);
  assert.equal(url.protocol, 'wss:');
  assert.equal(url.pathname, '/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained');
  assert.equal(url.searchParams.get('access_token'), 'auth_tokens/radmux-one-use-token');

  socket.open();
  const setup = JSON.parse(socket.sent[0] ?? '{}');
  assert.equal(setup.setup.model, 'models/gemini-3.8-live');
  assert.deepEqual(setup.setup.generationConfig.responseModalities, ['AUDIO']);
  assert.deepEqual(setup.setup.generationConfig.speechConfig, {
    languageCode: 'fa-IR',
    voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } },
  });
  assert.equal('responseModalities' in setup.setup, false);
  assert.equal('contextWindowCompression' in setup.setup, false);
  assert.equal('generationConfig' in setup.setup, true);
  socket.receive({ setupComplete: {} });
  await connecting;
  assert.equal(client.ready, true);

  client.sendAudio(new Float32Array([-1, 0, 1]));
  const audio = JSON.parse(socket.sent[1] ?? '{}');
  assert.equal(audio.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
  assert.deepEqual(
    Array.from(decodePcm16Base64(audio.realtimeInput.audio.data)),
    [-1, 0, 1],
  );

  client.close();
  assert.equal(client.ready, false);
});

test('Gemini Live resumes a suspended mobile AudioContext and plays non-silent 24 kHz PCM using the MIME sample rate', async () => {
  FakeWebSocket.instances.length = 0;
  let resumeCount = 0;
  let playbackStarts = 0;
  let createdSampleRate = 0;
  let playedSamples = new Float32Array(0);
  let audioActivity = false;
  const audioDiagnostics: { current: import('./gemini-live-browser').GeminiLiveAudioDiagnostics | null } = { current: null };
  let contextState: AudioContextState = 'suspended';
  const context = {
    get state() {
      return contextState;
    },
    currentTime: 1,
    destination: {},
    resume: async () => {
      resumeCount += 1;
      contextState = 'running';
    },
    createGain: () => ({ gain: { value: 1 }, connect: () => undefined }),
    createAnalyser: () => ({
      fftSize: 512,
      smoothingTimeConstant: 0,
      connect: () => undefined,
      getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.2),
    }),
    createBuffer: (_channels: number, length: number, sampleRate: number) => {
      createdSampleRate = sampleRate;
      playedSamples = new Float32Array(length);
      return {
        getChannelData: () => playedSamples,
        duration: length / sampleRate,
      };
    },
    createBufferSource: () => ({
      buffer: null as AudioBuffer | null,
      onended: null as (() => void) | null,
      connect: () => undefined,
      disconnect: () => undefined,
      start: () => {
        playbackStarts += 1;
      },
      stop: () => undefined,
    }),
  } as unknown as AudioContext;

  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/suspended-context-token',
    model: 'gemini-3.1-flash-live-preview',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: context,
    outputSampleRateHz: 16000,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: {
      onAudioActivity: (speaking) => {
        audioActivity = speaking;
      },
      onAudioDiagnostics: (diagnostics) => {
        audioDiagnostics.current = diagnostics;
      },
      onFunctionCall: async () => ({ status: 'ok' }),
    },
  });

  const connecting = client.connect();
  const socket = FakeWebSocket.instances[0]!;
  socket.open();
  socket.receive({ setupComplete: {} });
  await connecting;

  const pcm = new Int16Array(480);
  for (let i = 0; i < pcm.length; i += 1) {
    pcm[i] = i % 2 === 0 ? 12_000 : -12_000;
  }
  socket.receive({
    serverContent: {
      outputTranscription: { text: 'صدای آزمایشی' },
      modelTurn: {
        parts: [{
          inlineData: {
            mimeType: 'audio/pcm;rate=24000',
            data: Buffer.from(pcm.buffer).toString('base64'),
          },
        }],
      },
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(resumeCount, 1);
  assert.equal(context.state, 'running');
  assert.equal(createdSampleRate, 24000);
  assert.equal(playbackStarts, 1);
  assert.equal(playedSamples.length, 480);
  assert.ok(Math.max(...Array.from(playedSamples, Math.abs)) > 0.3);
  assert.equal(audioActivity, true);
  assert.equal(audioDiagnostics.current?.audioPartsReceived, 1);
  assert.equal(audioDiagnostics.current?.decodedSamples, 480);
  assert.equal(audioDiagnostics.current?.scheduledBuffers, 1);
  assert.equal(audioDiagnostics.current?.lastSampleRateHz, 24000);
  assert.equal(audioDiagnostics.current?.outputGraphConnected, true);

  client.close();
});

test('Gemini Live distinguishes a text-only model turn from a turn containing PCM audio', async () => {
  FakeWebSocket.instances.length = 0;
  const errors: string[] = [];
  const lastDiagnostics: { current: import('./gemini-live-browser').GeminiLiveAudioDiagnostics | null } = { current: null };
  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/text-only-diagnostic-token',
    model: 'gemini-3.1-flash-live-preview',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: {} as AudioContext,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: {
      onFunctionCall: async () => ({ status: 'ok' }),
      onError: (message) => errors.push(message),
      onAudioDiagnostics: (diagnostics) => { lastDiagnostics.current = diagnostics; },
    },
  });
  const connecting = client.connect();
  const socket = FakeWebSocket.instances[0]!;
  socket.open();
  socket.receive({ setupComplete: {} });
  await connecting;
  socket.receive({
    serverContent: {
      outputTranscription: { text: 'پاسخ متنی بدون PCM' },
      modelTurn: { parts: [] },
      turnComplete: true,
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 210));
  assert.equal(lastDiagnostics.current?.serverContentMessages, 1);
  assert.equal(lastDiagnostics.current?.outputTranscriptionEvents, 1);
  assert.equal(lastDiagnostics.current?.turnCompleteEvents, 1);
  assert.equal(lastDiagnostics.current?.modelTurnMessages, 1);
  assert.equal(lastDiagnostics.current?.modelTurnParts, 0);
  assert.equal(lastDiagnostics.current?.audioPartsReceived, 0);
  assert.equal(lastDiagnostics.current?.scheduledBuffers, 0);
  assert.ok(errors.some((message) => message.includes('هیچ فریم PCM از مدل دریافت نشد')));

  // The completed turn remains visible until a genuinely new model turn starts.
  assert.equal(lastDiagnostics.current?.outputTranscriptionEvents, 1);
  socket.receive({
    serverContent: {
      outputTranscription: { text: 'نوبت دوم بدون صدا' },
      modelTurn: { parts: [] },
      turnComplete: true,
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 210));
  assert.equal(lastDiagnostics.current?.serverContentMessages, 1);
  assert.equal(lastDiagnostics.current?.outputTranscriptionEvents, 1);
  assert.equal(lastDiagnostics.current?.turnCompleteEvents, 1);
  assert.equal(lastDiagnostics.current?.modelTurnMessages, 1);
  assert.equal(lastDiagnostics.current?.audioPartsReceived, 0);
  client.close();
});

test('Gemini Live reports silent PCM frames separately from playback failures', async () => {
  FakeWebSocket.instances.length = 0;
  const errors: string[] = [];
  const lastDiagnostics: { current: import('./gemini-live-browser').GeminiLiveAudioDiagnostics | null } = { current: null };
  const context = {
    state: 'running',
    currentTime: 1,
    sampleRate: 48000,
    destination: {},
    createGain: () => ({ gain: { value: 1 }, connect: () => undefined }),
    createAnalyser: () => ({
      fftSize: 512,
      smoothingTimeConstant: 0,
      connect: () => undefined,
      getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0),
    }),
    createBuffer: (_channels: number, length: number, sampleRate: number) => ({
      getChannelData: () => new Float32Array(length),
      duration: length / sampleRate,
    }),
    createBufferSource: () => ({
      buffer: null as AudioBuffer | null,
      onended: null as (() => void) | null,
      connect: () => undefined,
      disconnect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
    }),
  } as unknown as AudioContext;
  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/silent-pcm-diagnostic-token',
    model: 'gemini-3.1-flash-live-preview',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: context,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: {
      onFunctionCall: async () => ({ status: 'ok' }),
      onError: (message) => errors.push(message),
      onAudioDiagnostics: (diagnostics) => { lastDiagnostics.current = diagnostics; },
    },
  });
  const connecting = client.connect();
  const socket = FakeWebSocket.instances[0]!;
  socket.open();
  socket.receive({ setupComplete: {} });
  await connecting;
  const silence = new Int16Array(480);
  socket.receive({
    serverContent: {
      outputTranscription: { text: 'پاسخ با فریم صفر' },
      modelTurn: {
        parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.from(silence.buffer).toString('base64') } }],
      },
      turnComplete: true,
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 210));
  assert.equal(lastDiagnostics.current?.audioPartsReceived, 1);
  assert.equal(lastDiagnostics.current?.decodedSamples, 480);
  assert.equal(lastDiagnostics.current?.silentAudioParts, 1);
  assert.equal(lastDiagnostics.current?.scheduledBuffers, 0);
  assert.ok(errors.some((message) => message.includes('کاملاً صفر بودند')));
  client.close();
});

test('Gemini Live browser session executes only the server-approved tenant knowledge function and responds to toolCall', async () => {
  FakeWebSocket.instances.length = 0;
  let calledName = '';
  let calledQuery = '';
  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/radmux-tool-token',
    model: 'gemini-3.8-live',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: {} as AudioContext,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: {
      onFunctionCall: async (name, args) => {
        calledName = name;
        calledQuery = String(args.query ?? '');
        return { status: 'ok', matches: [{ content: 'Published business source only' }] };
      },
    },
  });

  const connecting = client.connect();
  const socket = FakeWebSocket.instances[0]!;
  socket.open();
  socket.receive({ setupComplete: {} });
  await connecting;

  socket.receive({
    toolCall: {
      functionCalls: [
        {
          id: 'call-tenant-knowledge-1',
          name: 'search_tenant_knowledge',
          args: { query: 'قیمت سرویس' },
        },
      ],
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(calledName, 'search_tenant_knowledge');
  assert.equal(calledQuery, 'قیمت سرویس');
  const response = JSON.parse(socket.sent[1] ?? '{}');
  assert.equal(
    response.toolResponse.functionResponses[0].id,
    'call-tenant-knowledge-1',
  );
  assert.equal(
    response.toolResponse.functionResponses[0].response.matches[0].content,
    'Published business source only',
  );
  client.close();
});


test('Gemini Live resumes a long-running session with the latest handle and a freshly issued ephemeral token', async () => {
  FakeWebSocket.instances.length = 0;
  let readyCount = 0;
  let reconnectCount = 0;
  let renewedTokenCount = 0;
  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/initial-token',
    model: 'gemini-3.8-live',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: {} as AudioContext,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    renewEphemeralToken: async () => {
      renewedTokenCount += 1;
      return 'auth_tokens/resumed-token';
    },
    callbacks: {
      onReady: () => {
        readyCount += 1;
      },
      onReconnect: () => {
        reconnectCount += 1;
      },
      onFunctionCall: async () => ({ status: 'ok' }),
    },
  });

  const initialConnect = client.connect();
  const firstSocket = FakeWebSocket.instances[0]!;
  firstSocket.open();
  firstSocket.receive({ setupComplete: {} });
  await initialConnect;

  firstSocket.receive({
    sessionResumptionUpdate: {
      resumable: true,
      newHandle: 'radmux-resumption-handle-1',
    },
  });
  firstSocket.receive({ goAway: { timeLeft: '1ms' } });

  await new Promise((resolve) => setTimeout(resolve, 10));
  const resumedSocket = FakeWebSocket.instances[1]!;
  assert.ok(resumedSocket);
  const resumedUrl = new URL(resumedSocket.url);
  assert.equal(resumedUrl.searchParams.get('access_token'), 'auth_tokens/resumed-token');

  resumedSocket.open();
  const resumedSetup = JSON.parse(resumedSocket.sent[0] ?? '{}');
  assert.deepEqual(resumedSetup.setup.sessionResumption, {
    handle: 'radmux-resumption-handle-1',
  });
  assert.equal('contextWindowCompression' in resumedSetup.setup, false);
  resumedSocket.receive({ setupComplete: {} });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(renewedTokenCount, 1);
  assert.equal(reconnectCount, 1);
  assert.equal(readyCount, 2);
  assert.equal(client.ready, true);
  client.close();
});


test('Gemini Live browser session rejects a v1beta endpoint for an ephemeral token before opening a socket', async () => {
  FakeWebSocket.instances.length = 0;
  const client = new GeminiLiveBrowserSession({
    token: 'auth_tokens/invalid-version-token',
    model: 'gemini-3.8-live',
    endpoint:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained',
    audioContext: {} as AudioContext,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: { onFunctionCall: async () => ({ status: 'ok' }) },
  });

  await assert.rejects(
    () => client.connect(),
    /پروتکل v1alpha/,
  );
  assert.equal(FakeWebSocket.instances.length, 0, 'must fail before creating a WebSocket');
});
