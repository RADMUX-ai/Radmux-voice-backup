import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryV1DomainRepository, ROLE_PERMISSION_MATRIX } from './domain-repository';
import { GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL } from './gemini-live';
import { isSimplePersianConversationalTurn } from './business-registration-rules';
import { GeminiLiveBrowserSession } from '../../src/lib/gemini-live-browser';
import type { V1CallerContext, V1CustomerPortalCallerContext } from './types';

test('isSimplePersianConversationalTurn distinguishes Persian greetings from factual business queries', () => {
  assert.equal(isSimplePersianConversationalTurn('سلام'), true);
  assert.equal(isSimplePersianConversationalTurn('سلام، خسته نباشید'), true);
  assert.equal(isSimplePersianConversationalTurn('ممنون از راهنمایی شما، خداحافظ'), true);
  assert.equal(isSimplePersianConversationalTurn('مشخصات فنی و قیمت کامیونت کاما ۶ تن چقدر است؟'), false);
  assert.equal(isSimplePersianConversationalTurn('وضعیت سفارش شماره ۵۴۳۲۱ من چیست؟'), false);
  assert.equal(isSimplePersianConversationalTurn('شرایط گارانتی و لیزینگ خودرو چیست؟'), false);
});

test('InMemoryV1DomainRepository persists Persian conversational greetings in Gemini Live without fabricating RAG queries or fake citations', async () => {
  const repo = new InMemoryV1DomainRepository();
  const caller: V1CallerContext = {
    tenantId: 'tenant-arasb-001',
    appUserId: 'owner-1',
    firebaseUid: 'fb-owner-1',
    email: 'owner@arasbdiesel.com',
    displayName: 'مدیر آزمایشی',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
  };

  const session = await repo.startVoiceSession(caller, {
    customerName: 'مشتری تماس صوتی',
    direction: 'web_rtc',
    connectionMode: 'live_webrtc',
  });

  const greetingTurn = await repo.processVoiceTurn(caller, session.id, {
    spokenText: 'سلام، وقت بخیر',
    liveResponseText: 'سلام و وقت بخیر! در چه موردی می‌توانم کمکتان کنم؟',
    idempotencyKey: 'voice-greeting-001',
  });

  assert.equal(greetingTurn.aiTurn?.abstained, false);
  assert.equal(greetingTurn.aiTurn?.handoffTriggered, false);
  assert.equal(greetingTurn.aiTurn?.citations.length, 0);
  assert.equal(
    greetingTurn.session.transcript.some((t) => t.text.includes('سلام و وقت بخیر')),
    true,
  );

  // Factual live-data operational query MUST still trigger live guardrail & handoff even if liveResponseText claims an answer
  const operationalTurn = await repo.processVoiceTurn(caller, session.id, {
    spokenText: 'قیمت روز قطعی کامیونت کاما ۶ تن و موجودی لحظه‌ای فیلتر روغن الان چقدر است؟',
    liveResponseText: 'قیمت الان ۵۰۰ میلیون تومان است.',
    idempotencyKey: 'voice-operational-002',
  });
  assert.equal(operationalTurn.aiTurn?.abstained, true);
  assert.equal(operationalTurn.aiTurn?.handoffTriggered, true);
});

test('Customer Portal voice turn enforces voiceTranscriptStorage / recordingConsent redaction when customer disables transcript storage', async () => {
  const repo = new InMemoryV1DomainRepository();

  // Enable self-registration on a fresh business tenant
  const biz = await repo.registerBusinessTenant({
    verifiedFirebaseUid: 'fb-voice-owner',
    verifiedEmail: 'voice.owner@testco.ir',
    appUserId: 'app-voice-owner',
    ownerFullName: 'مالک تست صوتی',
    companyName: 'شرکت تست صوتی',
    tenantSlug: 'voice-consent-co',
    termsAccepted: true,
    customerPortalRegistrationEnabled: true,
  });

  // Register customer portal account (default consents: voiceTranscriptStorage = false, recordingConsent = false)
  const overview = await repo.associateOrGetCustomerPortalOverview({
    tenantId: biz.tenant.id,
    firebaseUid: 'fb-voice-customer-1',
    email: 'voice.customer@personal.ir',
    emailVerified: true,
    fullName: 'مشتری بدون رضایت رونوشت',
  });
  assert.equal(overview.account.recordingConsent, false);
  assert.equal(overview.account.consentPreferences.voiceTranscriptStorage, false);

  const portalCaller: V1CustomerPortalCallerContext = {
    tenantId: biz.tenant.id,
    customerId: overview.customer.id,
    portalAccountId: overview.account.id,
    firebaseUid: 'fb-voice-customer-1',
    email: 'voice.customer@personal.ir',
    emailVerified: true,
    phone: overview.customer.phone,
    fullName: overview.customer.fullName,
    isSandboxMode: false,
  };

  await assert.rejects(
    () => repo.startCustomerPortalVoiceSession(portalCaller, { connectionMode: 'live_webrtc' }),
    (error: any) => error?.errorCode === 'VOICE_RECORDING_CONSENT_REQUIRED',
  );

  // Recording/processing consent is independent from transcript-retention consent.
  await repo.updateCustomerPortalProfile(portalCaller, { recordingConsent: true });
  const session = await repo.startCustomerPortalVoiceSession(portalCaller, {
    connectionMode: 'live_webrtc',
  });

  const turn = await repo.processCustomerPortalVoiceTurn(portalCaller, session.id, {
    spokenText: 'سلام، خسته نباشید',
    liveResponseText: 'وقتتان بخیر، چطور می‌توانم همراهی‌تان کنم؟',
    idempotencyKey: 'voice-redacted-001',
  });

  assert.equal(turn.session.transcriptRedactedByConsent, true);
  assert.equal(
    turn.session.transcript.some((t) => t.text.includes('خسته نباشید') || t.text.includes('همراهی‌تان')),
    false,
  );

  // Now customer opts in to voice transcript storage -> transcripts persist normally on new session
  await repo.updateCustomerPortalProfile(portalCaller, {
    recordingConsent: true,
    consentPreferences: { voiceTranscriptStorage: true },
  });

  const optedInSession = await repo.startCustomerPortalVoiceSession(portalCaller, {
    connectionMode: 'live_webrtc',
  });

  const optedInTurn = await repo.processCustomerPortalVoiceTurn(portalCaller, optedInSession.id, {
    spokenText: 'سلام مجدد',
    liveResponseText: 'سلام! در خدمت شما هستم.',
    idempotencyKey: 'voice-allowed-002',
  });

  assert.equal(optedInTurn.session.transcriptRedactedByConsent, false);
  assert.equal(optedInTurn.session.transcript.some((t) => t.text.includes('سلام مجدد')), true);
  assert.equal(optedInTurn.session.transcript.some((t) => t.text.includes('در خدمت شما هستم')), true);

  // Revoking recording consent during an active Live session blocks all further audio turns.
  await repo.updateCustomerPortalProfile(portalCaller, { recordingConsent: false });
  await assert.rejects(
    () => repo.processCustomerPortalVoiceTurn(portalCaller, optedInSession.id, {
      spokenText: 'محتوای صوتی پس از لغو رضایت',
      idempotencyKey: 'voice-revoked-003',
    }),
    (error: any) => error?.errorCode === 'VOICE_RECORDING_CONSENT_REQUIRED',
  );
  await repo.updateCustomerPortalProfile(portalCaller, { recordingConsent: true });

  // A missing persisted consent record also blocks Live processing (fail closed).
  const missingAccountSession = await repo.startCustomerPortalVoiceSession(portalCaller, {
    connectionMode: 'live_webrtc',
  });
  (repo as any).portalAccounts.delete(`${biz.tenant.id}:fb-voice-customer-1`);
  await assert.rejects(
    () => repo.processCustomerPortalVoiceTurn(portalCaller, missingAccountSession.id, {
      spokenText: 'محتوای خصوصی بدون رکورد رضایت',
      liveResponseText: 'این پاسخ نیز نباید در Transcript ذخیره شود.',
      idempotencyKey: 'voice-missing-account-003',
    }),
    (error: any) => error?.errorCode === 'VOICE_RECORDING_CONSENT_REQUIRED',
  );

  const textRelaySession = await repo.startCustomerPortalVoiceSession(portalCaller, {
    connectionMode: 'partial_text_relay',
  });
  await assert.rejects(
    () => repo.searchCustomerPortalVoiceKnowledge(portalCaller, textRelaySession.id, 'شرایط گارانتی چیست؟'),
    (error: unknown) =>
      error instanceof Error &&
      'errorCode' in error &&
      error.errorCode === 'VOICE_SESSION_NOT_LIVE',
    'Customer Portal knowledge tool must only be callable for an active Live WebRTC session',
  );
});

test('GeminiLiveBrowserSession parses serverContent.inputTranscription/outputTranscription, tracks lastKnowledgeQuery, and plays audio even without onAudioActivity callback', async () => {
  const completedTurns: Array<{ inputText: string; outputText: string; knowledgeQuery: string }> = [];
  let audioBufferSourceStarted = 0;

  let lastWs: FakeWebSocket | null = null;
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((ev: { code: number; reason: string }) => void) | null = null;
    constructor(public url: string) {
      lastWs = this;
      queueMicrotask(() => this.onopen?.());
    }
    send(payload: string) {
      this.sent.push(payload);
    }
    close() {
      this.readyState = 3;
    }
  }

  const fakeAudioContext = {
    state: 'running',
    currentTime: 0,
    destination: {},
    createBuffer: (_channels: number, length: number, _rate: number) => ({
      getChannelData: () => new Float32Array(length),
      duration: length / 24000,
    }),
    createBufferSource: () => ({
      buffer: null,
      onended: null as (() => void) | null,
      connect: () => undefined,
      start: () => {
        audioBufferSourceStarted += 1;
      },
      stop: () => undefined,
    }),
  } as unknown as AudioContext;

  const session = new GeminiLiveBrowserSession({
    token: 'auth_tokens/test-ephemeral',
    model: 'gemini-3.8-live',
    endpoint: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained',
    audioContext: fakeAudioContext,
    outputSampleRateHz: 24000,
    WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    callbacks: {
      // Intentionally omit onAudioActivity to verify audio playback still runs!
      onTurnComplete: (turn) => {
        completedTurns.push(turn);
      },
      onFunctionCall: async (_name, args) => ({
        status: 'ok',
        query: args.query,
        matches: [{
          citation: {
            sourceCode: 'ARASB-WEBSITE-SOURCE-2026-11-01',
            sourceTitle: 'نسخه ثبت‌شده وب‌سایت آراسب',
            sourceProvenance: {
              sourceCapturedAt: '2026-11-01T00:00:00Z',
              sourceKind: 'owner_authorized_website_snapshot',
              sourceVersion: '1.0.0',
              repositoryLatestVersion: '1.0.0',
              sourceFreshnessPolicy: 'dated_snapshot_not_live_current',
              sourceFactValidation: 'owner_authorized_not_independently_fact_verified',
              publicationScope: 'historical_only',
              reingestionRequired: false,
            },
          },
          content: 'شرایط ثبت‌شده در سند تاریخی.',
        }],
      }),
    },
  });

  const connectPromise = session.connect();
  await new Promise((r) => setTimeout(r, 10));
  const ws = lastWs as FakeWebSocket | null;
  assert.ok(ws);
  ws.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
  await connectPromise;

  // Simulate tool call
  ws.onmessage?.({
    data: JSON.stringify({
      toolCall: {
        functionCalls: [
          { id: 'fc-1', name: 'search_tenant_knowledge', args: { query: 'گارانتی کاما ۶ تن' } },
        ],
      },
    }),
  });
  await new Promise((r) => setTimeout(r, 10));

  const toolResponseEnvelope = ws.sent
    .map((payload) => JSON.parse(payload) as Record<string, any>)
    .find((payload) => payload.toolResponse?.functionResponses?.length);
  assert.ok(toolResponseEnvelope, 'Live browser must return the knowledge tool result to Gemini');
  assert.equal(
    toolResponseEnvelope.toolResponse.functionResponses[0].response.matches[0].citation.sourceProvenance.sourceCapturedAt,
    '2026-11-01T00:00:00Z',
  );
  assert.equal(
    toolResponseEnvelope.toolResponse.functionResponses[0].response.matches[0].citation.sourceProvenance.publicationScope,
    'historical_only',
  );

  // Simulate serverContent with nested inputTranscription, outputTranscription, audio chunk, and turnComplete
  // Send a complete non-silent PCM frame (20 ms at 24 kHz), not a 4-sample
  // fragment that the production playback path correctly rejects as incomplete.
  const pcmSamples = new Int16Array(480);
  for (let index = 0; index < pcmSamples.length; index += 1) {
    pcmSamples[index] = index % 2 === 0 ? 12_000 : -12_000;
  }
  const pcmChunkBase64 = Buffer.from(pcmSamples.buffer).toString('base64');
  ws.onmessage?.({
    data: JSON.stringify({
      serverContent: {
        inputTranscription: { text: 'شرایط گارانتی چیست؟' },
        outputTranscription: { text: 'بر اساس سند منتشرشده، گارانتی ۲ سال است.' },
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmChunkBase64 } }],
        },
        turnComplete: true,
      },
    }),
  });
  await new Promise((r) => setTimeout(r, 240));

  assert.equal(audioBufferSourceStarted, 1);
  assert.equal(completedTurns.length, 1);
  assert.equal(completedTurns[0].inputText, 'شرایط گارانتی چیست؟');
  assert.equal(completedTurns[0].outputText, 'بر اساس سند منتشرشده، گارانتی ۲ سال است.');
  assert.equal(completedTurns[0].knowledgeQuery, 'گارانتی کاما ۶ تن');

  session.close();
});


test('InMemory Gemini Live token response uses the canonical WebSocket endpoint accepted by the browser', async () => {
  const repo = new InMemoryV1DomainRepository();
  const caller: V1CallerContext = {
    tenantId: 'tenant-arasb-001',
    appUserId: 'owner-live-endpoint',
    firebaseUid: 'fb-owner-live-endpoint',
    email: 'owner-live-endpoint@arasbdiesel.com',
    displayName: 'مدیر آزمایشی',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
  };
  const session = await repo.startVoiceSession(caller, {
    customerName: 'مشتری آزمایشی',
    direction: 'web_rtc',
    connectionMode: 'live_webrtc',
  });

  const previousApiKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-gemini-api-key';
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        name: 'auth_tokens/sandbox-endpoint-test',
        expireTime: new Date(Date.now() + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  try {
    const token = await repo.createVoiceLiveToken(caller, { sessionId: session.id });
    assert.equal(token.mode, 'gemini_live_ephemeral');
    assert.equal(token.wsEndpointHint, GEMINI_LIVE_EPHEMERAL_TOKEN_WEBSOCKET_URL);
  } finally {
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
    globalThis.fetch = previousFetch;
  }
});
