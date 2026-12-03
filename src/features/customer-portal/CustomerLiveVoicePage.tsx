import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  MessageSquare,
  Volume2,
  VolumeX,
  AlertCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Hand,
  UserCheck,
  ShieldCheck,
} from 'lucide-react';
import {
  requestV1PortalVoiceKnowledgeSearch,
  requestV1PortalVoiceLiveToken,
  sendV1CustomerPortalVoiceTurn,
  startV1CustomerPortalVoiceSession,
  type PortalCallerSessionOptions,
  type V1VoiceLiveTokenDto,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import {
  GeminiLiveBrowserSession,
  resolveVoiceSpeakerToggleAction,
  type GeminiLiveAudioDiagnostics,
} from '../../lib/gemini-live-browser';

export type LiveVoiceConnectionState =
  | 'idle'
  | 'requesting_mic'
  | 'connecting'
  | 'connected'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'interrupted'
  | 'disconnected'
  | 'reconnecting'
  | 'ended'
  | 'unconfigured';

export const LIVE_VOICE_STATE_LABELS_FA: Record<LiveVoiceConnectionState, string> = {
  idle: 'آماده',
  requesting_mic: 'در انتظار مجوز میکروفن',
  connecting: 'در حال اتصال',
  connected: 'متصل',
  listening: 'در حال شنیدن',
  processing: 'در حال پردازش',
  speaking: 'دستیار در حال پاسخگویی',
  interrupted: 'پاسخ قطع شد',
  disconnected: 'اتصال از دست رفت',
  reconnecting: 'در حال اتصال مجدد',
  ended: 'تماس پایان یافت',
  unconfigured: 'سرویس تنظیم نشده',
};

const AUDIO_WORKLET_PROCESSOR_CODE = `
class RadmuxPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(2048);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs && inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    let sumSq = 0;
    for (let i = 0; i < channel.length; i += 1) {
      const s = channel[i];
      sumSq += s * s;
      this._buffer[this._offset] = s;
      this._offset += 1;
      if (this._offset >= this._buffer.length) {
        const rms = Math.sqrt(sumSq / Math.max(1, channel.length));
        const copy = this._buffer.slice(0);
        this.port.postMessage({ pcm: copy.buffer, rms, sampleRate }, [copy.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('radmux-pcm-capture', RadmuxPcmCaptureProcessor);
`;

async function ensureAudioContextRunning(context: AudioContext, failureMessage: string): Promise<void> {
  if (context.state === 'suspended') {
    await context.resume();
  }
  if (context.state !== 'running') {
    throw new Error(failureMessage);
  }
}

function downsampleSamplesTo16kHz(samples: Float32Array, sourceRate: number): Float32Array {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0 || sourceRate === 16000) {
    return new Float32Array(samples);
  }
  const ratio = sourceRate / 16000;
  const targetLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(targetLength);
  for (let i = 0; i < targetLength; i += 1) {
    const startIdx = Math.floor(i * ratio);
    const endIdx = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = startIdx; j < endIdx; j += 1) {
      sum += samples[j];
      count += 1;
    }
    result[i] = count > 0 ? sum / count : samples[Math.min(startIdx, samples.length - 1)] ?? 0;
  }
  return result;
}

export function CustomerLiveVoicePage(props: {
  readonly tenantSlug: string;
  readonly tenantNameFa: string;
  readonly customerName: string;
  readonly callerOptions: PortalCallerSessionOptions;
  readonly activeConversationId: string | null;
  readonly activeSession: V1VoiceSessionDto | null;
  readonly recordingConsentAllowed?: boolean;
  readonly onToggleRecordingConsent?: (enabled: boolean) => Promise<void>;
  readonly voiceTranscriptStorageAllowed?: boolean;
  readonly onToggleVoiceTranscriptConsent?: (enabled: boolean) => Promise<void>;
  readonly onSessionUpdated: (session: V1VoiceSessionDto | null) => void;
  readonly onSwitchToTextChat: (conversationId: string | null) => void;
  readonly onRequestHumanSupport: (conversationId: string | null) => void;
}) {
  const {
    tenantNameFa,
    customerName,
    callerOptions,
    activeConversationId,
    activeSession,
    recordingConsentAllowed = false,
    onToggleRecordingConsent,
    voiceTranscriptStorageAllowed = false,
    onToggleVoiceTranscriptConsent,
    onSessionUpdated,
    onSwitchToTextChat,
    onRequestHumanSupport,
  } = props;

  const [consentSaving, setConsentSaving] = useState<boolean>(false);
  const [isStartingCall, setIsStartingCall] = useState<boolean>(false);
  const [voiceState, setVoiceState] = useState<LiveVoiceConnectionState>(() =>
    activeSession && activeSession.status === 'active' ? 'disconnected' : 'idle',
  );
  const [micPermission, setMicPermission] = useState<'prompt' | 'granted' | 'denied'>('prompt');
  const [captureEngine, setCaptureEngine] = useState<'audioworklet' | 'scriptprocessor' | 'none'>('none');
  const [liveTokenInfo, setLiveTokenInfo] = useState<V1VoiceLiveTokenDto | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [speakerEnabled, setSpeakerEnabled] = useState<boolean>(true);
  const [audioOutputContextState, setAudioOutputContextState] = useState<AudioContextState>('closed');
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [liveInputTranscript, setLiveInputTranscript] = useState<string>('');
  const [liveOutputTranscript, setLiveOutputTranscript] = useState<string>('');
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState<boolean>(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [audioDiagnostics, setAudioDiagnostics] = useState<GeminiLiveAudioDiagnostics | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioContextStateChangeHandlerRef = useRef<(() => void) | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const workletBlobUrlRef = useRef<string | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const muteSinkGainRef = useRef<GainNode | null>(null);
  const liveClientRef = useRef<GeminiLiveBrowserSession | null>(null);
  const activeVoiceSessionIdRef = useRef<string | null>(
    activeSession?.status === 'active' ? activeSession.id : null,
  );
  const lastLiveKnowledgeQueryRef = useRef<string>('');
  const liveTurnQueueRef = useRef<Promise<void>>(Promise.resolve());
  const animFrameRef = useRef<number | null>(null);
  const isMutedRef = useRef<boolean>(false);
  const callStartedAtMsRef = useRef<number | null>(null);
  const callStartInFlightRef = useRef<boolean>(false);
  const recordingConsentAllowedRef = useRef<boolean>(recordingConsentAllowed);
  recordingConsentAllowedRef.current = recordingConsentAllowed;
  const handleEndCallRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    // Historical/completed sessions must never block a new call.
    // An active persisted session can be reconnected after a page reload or socket close.
    activeVoiceSessionIdRef.current =
      activeSession?.status === 'active' ? activeSession.id : null;
  }, [activeSession?.id, activeSession?.status]);

  const stopActiveAiAudioPlayback = useCallback((markInterrupted = false) => {
    if (markInterrupted) {
      liveClientRef.current?.interrupt();
      setVoiceState('interrupted');
      return;
    }
    liveClientRef.current?.stopPlayback();
  }, []);

  const teardownMicrophoneAndAudio = useCallback(() => {
    liveClientRef.current?.endAudioStream();
    liveClientRef.current?.close();
    liveClientRef.current = null;
    stopActiveAiAudioPlayback(false);
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      workletNodeRef.current = null;
    }
    if (workletBlobUrlRef.current) {
      try {
        URL.revokeObjectURL(workletBlobUrlRef.current);
      } catch {
        // Ignore
      }
      workletBlobUrlRef.current = null;
    }
    if (processorNodeRef.current) {
      try {
        processorNodeRef.current.onaudioprocess = null;
        processorNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorNodeRef.current = null;
    }
    if (muteSinkGainRef.current) {
      try {
        muteSinkGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      muteSinkGainRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setAudioLevel(0);
    setCaptureEngine('none');
  }, [stopActiveAiAudioPlayback]);

  useEffect(() => {
    return () => {
      teardownMicrophoneAndAudio();
      if (audioContextRef.current) {
        if (audioContextStateChangeHandlerRef.current) {
          audioContextRef.current.removeEventListener('statechange', audioContextStateChangeHandlerRef.current);
          audioContextStateChangeHandlerRef.current = null;
        }
        void audioContextRef.current.close().catch(() => undefined);
        audioContextRef.current = null;
      }
    };
  }, [teardownMicrophoneAndAudio]);

  useEffect(() => {
    if (
      voiceState !== 'connected' &&
      voiceState !== 'listening' &&
      voiceState !== 'processing' &&
      voiceState !== 'speaking' &&
      voiceState !== 'interrupted'
    ) {
      return;
    }
    if (!callStartedAtMsRef.current) {
      callStartedAtMsRef.current = Date.now();
    }
    const timer = window.setInterval(() => {
      if (callStartedAtMsRef.current) {
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - callStartedAtMsRef.current) / 1000)));
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [voiceState]);

  const appendPcmFrame = useCallback((samples: Float32Array, sourceRate: number, _rms: number) => {
    if (isMutedRef.current) return;
    // Send silence too: Gemini Live uses server-side VAD to detect turn boundaries.
    liveClientRef.current?.sendAudio(downsampleSamplesTo16kHz(samples, sourceRate));
  }, []);

  const startMicrophoneStreamAndMonitor = useCallback(async (): Promise<boolean> => {
    setVoiceState('requesting_mic');
    setErrorBanner(null);

    if (typeof window === 'undefined' || !window.isSecureContext) {
      setMicPermission('denied');
      setErrorBanner(
        'برای تماس صوتی واقعی، صفحه باید در HTTPS باز شده باشد (یا روی localhost اجرا شود). اتصال ناامن اجازه دسترسی میکروفن نمی‌دهد.',
      );
      return false;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setMicPermission('denied');
      setErrorBanner(
        'مرورگر به API میکروفن دسترسی ندارد. صفحه را در مرورگر اصلی و در HTTPS باز کنید و مجوز Microphone را فعال نمایید.',
      );
      return false;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('مرورگر شما از AudioContext لازم برای صدای زنده پشتیبانی نمی‌کند.');
      }

      // IMPORTANT: Create/resume AudioContext synchronously from the call button gesture,
      // before either getUserMedia permission UI or any network request can consume activation.
      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        const previousContext = audioContextRef.current;
        if (previousContext && audioContextStateChangeHandlerRef.current) {
          previousContext.removeEventListener('statechange', audioContextStateChangeHandlerRef.current);
        }
        const nextContext = new AudioCtx();
        audioContextRef.current = nextContext;
        const handleAudioContextStateChange = () => setAudioOutputContextState(nextContext.state);
        nextContext.addEventListener('statechange', handleAudioContextStateChange);
        audioContextStateChangeHandlerRef.current = handleAudioContextStateChange;
      }
      const ctx = audioContextRef.current;
      setAudioOutputContextState(ctx.state);
      await ensureAudioContextRunning(
        ctx,
        'مرورگر اجازه فعال‌سازی AudioContext را نداد. یک بار روی صفحه لمس کنید، صدای مرورگر را فعال کنید و تماس را دوباره شروع نمایید.',
      );

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      mediaStreamRef.current = stream;
      setMicPermission('granted');

      // Some mobile browsers suspend audio while the permission sheet is open.
      // Resume explicitly and fail visibly instead of silently building a dead graph.
      await ensureAudioContextRunning(
        ctx,
        'AudioContext پس از دریافت مجوز میکروفن فعال نماند؛ تماس صوتی شروع نشد.',
      );

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const muteSink = ctx.createGain();
      muteSink.gain.value = 0;
      muteSink.connect(ctx.destination);
      muteSinkGainRef.current = muteSink;

      let workletInitialized = false;
      if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet) {
        try {
          const blob = new Blob([AUDIO_WORKLET_PROCESSOR_CODE], {
            type: 'application/javascript',
          });
          const blobUrl = URL.createObjectURL(blob);
          workletBlobUrlRef.current = blobUrl;
          await ctx.audioWorklet.addModule(blobUrl);
          const workletNode = new AudioWorkletNode(ctx, 'radmux-pcm-capture');
          workletNode.port.onmessage = (
            ev: MessageEvent<{ pcm: ArrayBuffer; rms: number; sampleRate: number }>,
          ) => {
            const floatSamples = new Float32Array(ev.data.pcm);
            appendPcmFrame(floatSamples, ev.data.sampleRate || ctx.sampleRate, ev.data.rms);
          };
          source.connect(workletNode);
          workletNode.connect(muteSink);
          workletNodeRef.current = workletNode;
          setCaptureEngine('audioworklet');
          workletInitialized = true;
        } catch {
          // AudioWorklet may be unavailable under a restrictive mobile/CSP environment.
          // ScriptProcessor is the explicit legacy fallback, not a silent no-audio success.
          workletInitialized = false;
          if (workletBlobUrlRef.current) {
            URL.revokeObjectURL(workletBlobUrlRef.current);
            workletBlobUrlRef.current = null;
          }
        }
      }

      if (!workletInitialized && typeof ctx.createScriptProcessor === 'function') {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        source.connect(processor);
        processor.connect(muteSink);
        processorNodeRef.current = processor;
        setCaptureEngine('scriptprocessor');

        processor.onaudioprocess = (audioEvent) => {
          const channel = audioEvent.inputBuffer.getChannelData(0);
          let sumSquares = 0;
          for (let i = 0; i < channel.length; i += 1) {
            sumSquares += channel[i] * channel[i];
          }
          const rms = Math.sqrt(sumSquares / Math.max(1, channel.length));
          appendPcmFrame(channel, ctx.sampleRate, rms);
        };
      }

      if (!workletInitialized && !processorNodeRef.current) {
        throw new Error(
          'میکروفن مجاز شد اما موتور دریافت صدا در این مرورگر قابل راه‌اندازی نیست؛ AudioWorklet و ScriptProcessor هر دو در دسترس نیستند.',
        );
      }

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        if (!analyserRef.current || !mediaStreamRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        setAudioLevel(sum / dataArray.length / 255);
        animFrameRef.current = requestAnimationFrame(updateMeter);
      };
      animFrameRef.current = requestAnimationFrame(updateMeter);
      return true;
    } catch (error) {
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      setMicPermission('denied');
      const name = error instanceof DOMException ? error.name : '';
      const message =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'مجوز میکروفن رد شد. در تنظیمات سایت، Microphone را روی Allow قرار دهید و تماس را دوباره شروع کنید.'
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'هیچ میکروفن فعالی روی دستگاه پیدا نشد.'
            : name === 'NotReadableError' || name === 'TrackStartError'
              ? 'میکروفن توسط برنامه دیگری در حال استفاده است یا سیستم‌عامل اجازه خواندن آن را نمی‌دهد.'
              : error instanceof Error
                ? error.message
                : 'راه‌اندازی میکروفن و موتور صوتی مرورگر ناموفق بود.';
      setErrorBanner(message);
      return false;
    }
  }, [appendPcmFrame]);
  const persistGeminiLiveTurn = useCallback(
    (turn: { inputText: string; outputText: string; knowledgeQuery: string }): Promise<void> => {
      const persist = async () => {
        const sessionId = activeVoiceSessionIdRef.current;
        const spokenText = turn.inputText.trim();
        const liveResponseText = turn.outputText.trim();
        const liveKnowledgeQuery =
          (turn.knowledgeQuery.trim() || lastLiveKnowledgeQueryRef.current.trim()) || undefined;
        if (!sessionId || !spokenText || !liveResponseText) {
          setErrorBanner(
            'متن کامل نوبت صوتی دریافت نشد؛ این نوبت برای جلوگیری از ثبت پاسخ ناقص ذخیره نشد.',
          );
          setVoiceState('listening');
          return;
        }

        setVoiceState('processing');
        try {
          const result = await sendV1CustomerPortalVoiceTurn(
            {
              sessionId,
              spokenText,
              liveResponseText,
              liveKnowledgeQuery,
              idempotencyKey: globalThis.crypto.randomUUID(),
            },
            callerOptions,
          );
          onSessionUpdated(result.session);
          setLiveInputTranscript('');
          setLiveOutputTranscript('');
          lastLiveKnowledgeQueryRef.current = '';
          setVoiceState('listening');
        } catch (error) {
          setVoiceState('disconnected');
          setErrorBanner(
            error instanceof Error
              ? error.message
              : 'ذخیره اتمیک نوبت مکالمه Gemini Live ناموفق بود.',
          );
        }
      };

      const queued = liveTurnQueueRef.current.then(persist, persist);
      liveTurnQueueRef.current = queued.catch(() => undefined);
      return queued;
    },
    [callerOptions, onSessionUpdated],
  );

  const connectNativeGeminiLive = useCallback(
    async (sessionId: string) => {
      setVoiceState('connecting');
      if (!mediaStreamRef.current || !audioContextRef.current) {
        throw new Error('میکروفن و AudioContext پیش از ساخت نشست صوتی آماده نشده‌اند.');
      }
      if (audioContextRef.current.state !== 'running') {
        throw new Error('AudioContext فعال نیست؛ تماس صوتی بدون مسیر صوتی اجرا نخواهد شد.');
      }
      // Request the one-minute session-start token only after microphone permission
      // is granted, so a slow browser permission prompt cannot consume its TTL.
      const tokenPayload = await requestV1PortalVoiceLiveToken(sessionId, callerOptions);
      if (
        tokenPayload.mode !== 'gemini_live_ephemeral' ||
        !tokenPayload.ephemeralToken ||
        !tokenPayload.wsEndpointHint ||
        !/^gemini-[a-z0-9.-]{3,80}$/.test(tokenPayload.model)
      ) {
        throw new Error(
          tokenPayload.mode === 'server_relay_webrtc'
            ? 'این محیط فقط حالت Sandbox/Server Relay را برگرداند و تماس واقعی Gemini Live در آن فعال نیست. برای تماس زنده، Backend باید به پایگاه‌داده و سرویس صوتی پیکربندی‌شده متصل باشد؛ تماس شبیه‌سازی‌شده جایگزین نمی‌شود.'
            : 'سرویس Gemini Live توکن یک‌بارمصرف معتبر با مدل مجاز صادر نکرد؛ جزئیات در تنظیمات سرور یا گزارش خطای API باید بررسی شود.',
        );
      }
      setLiveTokenInfo(tokenPayload);
      const audioContext = audioContextRef.current;
      if (!audioContext) throw new Error('AudioContext مرورگر برای پخش صدای زنده ساخته نشد.');
      if (audioContext.state !== 'running') {
        throw new Error(
          'AudioContext پس از دریافت توکن در حالت فعال نیست. برای جلوگیری از تماس بی‌صدا، اتصال متوقف شد؛ دوباره روی شروع تماس بزنید تا مجوز صوتی از تعامل مستقیم شما فعال شود.',
        );
      }

      const client = new GeminiLiveBrowserSession({
        token: tokenPayload.ephemeralToken,
        model: tokenPayload.model,
        endpoint: tokenPayload.wsEndpointHint,
        audioContext,
        outputSampleRateHz: tokenPayload.outputSampleRateHz,
        renewEphemeralToken: async () => {
          const renewed = await requestV1PortalVoiceLiveToken(sessionId, callerOptions);
          if (
            renewed.mode !== 'gemini_live_ephemeral' ||
            !renewed.ephemeralToken ||
            renewed.model !== tokenPayload.model
          ) {
            throw new Error('صدور توکن تازه برای ادامه‌ی نشست Gemini Live معتبر نبود.');
          }
          setLiveTokenInfo(renewed);
          return renewed.ephemeralToken;
        },
        callbacks: {
          onReconnect: () => setVoiceState('connecting'),
          onReady: () => {
            setErrorBanner(null);
            setVoiceState('listening');
          },
          onInputTranscript: setLiveInputTranscript,
          onOutputTranscript: setLiveOutputTranscript,
          onAudioActivity: (speaking) => {
            setVoiceState((current) => {
              if (current === 'processing' || current === 'ended' || current === 'disconnected') return current;
              return speaking ? 'speaking' : 'listening';
            });
          },
          onAudioDiagnostics: setAudioDiagnostics,
          onTurnComplete: (turn) => void persistGeminiLiveTurn(turn),
          onFunctionCall: async (name, args) => {
            if (name !== 'search_tenant_knowledge') {
              return { status: 'error', retryable: false, message: 'ابزار درخواستی برای نشست مشتری مجاز نیست.', matches: [] };
            }
            const query = typeof args.query === 'string' ? args.query.trim().slice(0, 500) : '';
            if (!query) return { status: 'error', retryable: false, message: 'عبارت جست‌وجو خالی است.', matches: [] };
            lastLiveKnowledgeQueryRef.current = query;
            const result = await requestV1PortalVoiceKnowledgeSearch({ sessionId, query }, callerOptions);
            const datedSnapshotAvailable = result.policyWarningType === 'dated_snapshot' && result.matches.length > 0;
            return {
              status: datedSnapshotAvailable ? 'dated_snapshot' : result.policyWarning ? 'policy_guardrail' : result.matches.length > 0 ? 'ok' : 'no_results',
              query,
              policyWarning: result.policyWarning,
              instruction: datedSnapshotAvailable
                ? 'DATED COMMERCIAL SNAPSHOT ONLY: Quote only the matched owner-authorized historical value. Include source code/title, circular ID and circular date when present, sourceCapturedAt date, currency exactly as recorded, and value type. If any field is absent, explicitly say it is not recorded; never infer or convert it. Explicitly state this is a non-binding historical value, not a live quote, and inventory/current validity are NOT live-verified. Never present it as today’s/current price. If sources conflict, do not choose a value; explain the conflict and offer a human handoff.'
                : result.policyWarning
                  ? 'DO NOT answer with historical or inferred values. Tell the caller: ' + result.policyWarning
                  : result.matches.length > 0
                    ? 'Answer only from the supplied published business sources.'
                    : 'No approved source was found. Do not guess; state that you cannot verify the answer and offer a human agent.',
              matches: result.matches.map((match) => ({
                sourceCode: match.citation.sourceCode,
                sourceTitle: match.citation.sourceTitle,
                documentId: match.citation.documentId,
                chunkId: match.citation.chunkId,
                similarityScore: match.citation.similarityScore,
                excerpt: match.citation.excerpt,
                sourceProvenance: match.citation.sourceProvenance,
                content: match.content,
              })),
            };
          },
          onError: setErrorBanner,
          onClosed: (code, reason) => {
            if (callStartedAtMsRef.current !== null) {
              setVoiceState('disconnected');
              setErrorBanner(reason
                ? `اتصال Gemini Live بسته شد (کد ${code}): ${reason}`
                : `اتصال Gemini Live بسته شد (کد ${code}).`);
            }
          },
        },
      });
      liveClientRef.current = client;
      client.setSpeakerEnabled(speakerEnabled);
      await client.connect();
      setVoiceState('listening');
    },
    [callerOptions, persistGeminiLiveTurn, speakerEnabled],
  );

  const handleStartLiveVoiceCall = async () => {
    if (!recordingConsentAllowedRef.current) {
      setErrorBanner('برای شروع تماس صوتی زنده، ابتدا اجازه ضبط و پردازش جریان صوتی را فعال کنید.');
      return;
    }
    if (callStartInFlightRef.current || liveClientRef.current?.ready) return;
    const resumableSessionId =
      activeSession?.status === 'active'
        ? activeSession.id
        : activeVoiceSessionIdRef.current;
    callStartInFlightRef.current = true;
    setIsStartingCall(true);
    activeVoiceSessionIdRef.current = null;
    setErrorBanner(null);
    setElapsedSeconds(0);
    setLiveInputTranscript('');
    setLiveOutputTranscript('');
    setAudioDiagnostics(null);
    lastLiveKnowledgeQueryRef.current = '';
    callStartedAtMsRef.current = null;

    try {
      // A reconnect may follow a dead WebSocket with a still-open microphone graph.
      // Tear down the previous graph before creating a fresh one to avoid duplicate tracks/worklets.
      teardownMicrophoneAndAudio();

      // This must be the first asynchronous work initiated by the button click:
      // unlock AudioContext and acquire the microphone before creating a server session.
      if (!(await startMicrophoneStreamAndMonitor())) {
        teardownMicrophoneAndAudio();
        setVoiceState('disconnected');
        return;
      }
      if (!recordingConsentAllowedRef.current) {
        teardownMicrophoneAndAudio();
        setVoiceState('disconnected');
        return;
      }

      setVoiceState('connecting');
      let sessionId = resumableSessionId;
      if (!sessionId) {
        const startIdempotencyKey = globalThis.crypto.randomUUID();
        const created = await startV1CustomerPortalVoiceSession(callerOptions, {
          conversationId: activeConversationId,
          connectionMode: 'live_webrtc',
          idempotencyKey: startIdempotencyKey,
        });
        sessionId = created.id;
        onSessionUpdated(created);
      } else {
        // Reuse the same active server session; do not create a duplicate conversation after reload.
        setErrorBanner(null);
      }
      activeVoiceSessionIdRef.current = sessionId;
      callStartedAtMsRef.current = Date.now();
      await connectNativeGeminiLive(sessionId);
    } catch (error) {
      callStartedAtMsRef.current = null;
      teardownMicrophoneAndAudio();
      setVoiceState('disconnected');
      setErrorBanner(
        error instanceof Error
          ? error.message
          : 'راه‌اندازی تماس صوتی واقعی Gemini Live ناموفق بود.',
      );

      const sessionId = activeVoiceSessionIdRef.current;
      if (sessionId) {
        try {
          const ended = await sendV1CustomerPortalVoiceTurn(
            { sessionId, endSession: true, idempotencyKey: globalThis.crypto.randomUUID() },
            callerOptions,
          );
          onSessionUpdated(ended.session);
        } catch {
          // Keep the actual failure visible; the backend voice-session lease remains the recovery boundary.
        } finally {
          activeVoiceSessionIdRef.current = null;
        }
      }
    } finally {
      callStartInFlightRef.current = false;
      setIsStartingCall(false);
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    isMutedRef.current = nextMuted;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
  };

  const handleEndCall = async () => {
    const sessionId = activeVoiceSessionIdRef.current;
    callStartedAtMsRef.current = null;
    // Drain completed Live turns before finalizing the voice session.
    await liveTurnQueueRef.current;
    teardownMicrophoneAndAudio();
    if (sessionId) {
      try {
        const result = await sendV1CustomerPortalVoiceTurn(
          { sessionId, endSession: true, idempotencyKey: globalThis.crypto.randomUUID() },
          callerOptions,
        );
        onSessionUpdated(result.session);
      } catch (error) {
        setErrorBanner(error instanceof Error ? error.message : 'پایان‌دادن امن نشست صوتی ناموفق بود.');
      }
    }
    activeVoiceSessionIdRef.current = null;
    setVoiceState('ended');
  };
  
  useEffect(() => {
    recordingConsentAllowedRef.current = recordingConsentAllowed;
  }, [recordingConsentAllowed]);

  useEffect(() => {
    handleEndCallRef.current = handleEndCall;
  }, [handleEndCall]);

  useEffect(() => {
    if (
      !recordingConsentAllowed &&
      (mediaStreamRef.current || callStartInFlightRef.current || liveClientRef.current?.ready)
    ) {
      void handleEndCallRef.current?.();
    }
  }, [recordingConsentAllowed]);


  const formattedDuration = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60,
  ).padStart(2, '0')}`;

  const handleLocalSpeakerTest = () => {
    const context = audioContextRef.current;
    if (!context || context.state === 'closed') {
      setErrorBanner('برای آزمون بلندگو ابتدا یک تماس صوتی را شروع کنید تا موتور صدا آماده شود.');
      return;
    }
    // Resume synchronously in the user gesture for mobile autoplay policy.
    const resumePromise = context.state === 'running' ? Promise.resolve() : context.resume();
    void resumePromise.then(() => {
      if (context.state !== 'running') throw new Error('AudioContext در وضعیت running قرار نگرفت.');
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const now = context.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.02);
      gain.gain.setValueAtTime(0.12, now + 0.22);
      gain.gain.linearRampToValueAtTime(0, now + 0.30);
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(440, now);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(now);
      oscillator.stop(now + 0.30);
      setErrorBanner('آزمون محلی اجرا شد؛ باید یک بوق کوتاه بشنوید. این صدا مستقل از Gemini است.');
    }).catch((error) => {
      setErrorBanner(error instanceof Error ? 'آزمون خروجی صدا ناموفق بود: ' + error.message : 'آزمون خروجی صدا ناموفق بود.');
    });
  };

  const isCallActive =
    Boolean(activeVoiceSessionIdRef.current) &&
    voiceState !== 'idle' &&
    voiceState !== 'ended' &&
    voiceState !== 'disconnected';

  return (
    <div
      data-testid="customer-live-voice-page"
      className="flex-1 flex flex-col justify-between bg-[#F8FAFC] text-[#0F172A] p-4 sm:p-8 min-h-[calc(100vh-4rem)]"
    >
      {/* Top Status & Context Header */}
      <div className="max-w-3xl w-full mx-auto flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F766E]">
            <Radio className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-slate-900">
                مکالمه صوتی زنده با دستیار هوشمند {tenantNameFa}
              </h1>
              <span
                data-testid="live-voice-state-badge"
                className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold border ${
                  voiceState === 'speaking'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : voiceState === 'listening' || voiceState === 'connected'
                      ? 'bg-teal-50 text-[#0F766E] border-teal-200'
                      : voiceState === 'processing' || voiceState === 'connecting'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : voiceState === 'interrupted'
                          ? 'bg-purple-50 text-purple-800 border-purple-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {LIVE_VOICE_STATE_LABELS_FA[voiceState]}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              حساب مشتری: {customerName} · زمان مکالمه:{' '}
              <span className="font-mono tabular-nums text-slate-700" dir="ltr">
                {formattedDuration}
              </span>
              {liveTokenInfo ? (
                <span className="mr-2 text-[#0F766E] font-medium" dir="ltr">
                  · {liveTokenInfo.mode === 'gemini_live_ephemeral' ? 'Gemini Live Ephemeral' : 'Server Relay 16kHz'}
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="voice-switch-to-text-btn"
            onClick={() =>
              onSwitchToTextChat(activeSession?.conversationId ?? activeConversationId)
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#0F766E]" />
            <span>ادامه در گفتگوی متنی</span>
          </button>

          <button
            type="button"
            data-testid="voice-request-human-btn"
            onClick={() =>
              onRequestHumanSupport(activeSession?.conversationId ?? activeConversationId)
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <UserCheck className="w-3.5 h-3.5 text-amber-600" />
            <span>اتصال به کارشناس انسانی</span>
          </button>
        </div>
      </div>

      {/* Main Acoustic Visualizer & Barge-In Stage */}
      <div className="max-w-2xl w-full mx-auto my-auto py-8 flex flex-col items-center text-center space-y-6">
        {audioDiagnostics ? (
          <div
            data-testid="live-voice-audio-diagnostics"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[10px] text-slate-600 text-right"
            dir="rtl"
          >
            <div className="font-semibold text-slate-800 mb-1">عیب‌یابی خروجی صوتی (آمار محلی مرورگر)</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1">
              <span>فریم‌های PCM دریافتی: <b dir="ltr">{audioDiagnostics.audioPartsReceived}</b></span>
              <span>نمونه‌های PCM: <b dir="ltr">{audioDiagnostics.decodedSamples}</b></span>
              <span>بافرهای پخش‌شده: <b dir="ltr">{audioDiagnostics.scheduledBuffers}</b></span>
              <span>فریم‌های بی‌صدا: <b dir="ltr">{audioDiagnostics.silentAudioParts}</b></span>
              <span>فریم‌های کوتاه: <b dir="ltr">{audioDiagnostics.shortAudioParts}</b></span>
              <span>فریم‌های MIME دیگر: <b dir="ltr">{audioDiagnostics.unsupportedAudioParts}</b></span>
              <span>خطاهای پخش: <b dir="ltr">{audioDiagnostics.playbackErrors}</b></span>
              <span>AudioContext: <b dir="ltr">{audioDiagnostics.audioContextState}</b></span>
              <span>نرخ PCM: <b dir="ltr">{audioDiagnostics.lastSampleRateHz ?? '—'} Hz</b></span>
              <span>اوج سیگنال WebAudio: <b dir="ltr">{audioDiagnostics.outputGraphPeak.toFixed(3)}</b></span>
              <span>RMS خروجی: <b dir="ltr">{audioDiagnostics.outputGraphRms.toFixed(3)}</b></span>
            </div>
            <button
              type="button"
              data-testid="live-voice-local-output-test"
              onClick={handleLocalSpeakerTest}
              className="mt-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-[10px] font-semibold text-teal-800"
            >
              آزمایش مستقل بلندگو (بوق کوتاه)
            </button>
          </div>
        ) : null}
        {errorBanner ? (
          <div
            role="alert"
            data-testid="live-voice-error-banner"
            className="w-full rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5 text-right"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{errorBanner}</span>
          </div>
        ) : null}

        {liveTokenInfo ? (
          <div
            data-testid="live-voice-transport-banner"
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2 text-right shadow-xs"
          >
            <span>{liveTokenInfo.diagnosticReasonFa}</span>
            <span dir="ltr" className="font-mono font-medium text-[#0F766E]">
              {captureEngine === 'audioworklet'
                ? 'AudioWorklet 16kHz PCM'
                : captureEngine === 'scriptprocessor'
                  ? 'ScriptProcessor Fallback'
                  : 'Text/Voice Relay'}
            </span>
          </div>
        ) : null}

        <div
          data-testid="voice-transcript-consent-card"
          className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-3 text-right shadow-xs"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <ShieldCheck
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                voiceTranscriptStorageAllowed ? 'text-teal-700' : 'text-amber-600'
              }`}
            />
            <span className="leading-relaxed">
              {voiceTranscriptStorageAllowed
                ? 'ذخیره رونوشت مکالمات صوتی با رضایت شما فعال است و در تاریخچه حسابتان ثبت می‌شود.'
                : 'ذخیره متن مکالمه صوتی غیرفعال است — در صورت تماس، فقط فراداده و زمان نشست ثبت می‌شود و رونوشت متنی ذخیره نخواهد شد.'}
            </span>
          </div>
          {onToggleVoiceTranscriptConsent ? (
            <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer font-medium text-slate-800">
              <input
                type="checkbox"
                data-testid="voice-transcript-consent-toggle"
                disabled={consentSaving}
                checked={voiceTranscriptStorageAllowed}
                onChange={async (e) => {
                  setConsentSaving(true);
                  setErrorBanner(null);
                  try {
                    await onToggleVoiceTranscriptConsent(e.target.checked);
                  } catch (err) {
                    setErrorBanner(
                      err instanceof Error
                        ? err.message
                        : 'بروزرسانی رضایت ذخیره رونوشت صوتی ناموفق بود.',
                    );
                  } finally {
                    setConsentSaving(false);
                  }
                }}
                className="w-4 h-4 rounded border-slate-300 accent-[#0F766E]"
              />
              <span>{consentSaving ? 'در حال ذخیره...' : 'اجازه ذخیره رونوشت'}</span>
            </label>
          ) : null}
        </div>

        <div
          data-testid="voice-recording-consent-card"
          className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-3 text-right shadow-xs"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <ShieldCheck
              className={`w-4 h-4 shrink-0 mt-0.5 ${recordingConsentAllowed ? 'text-teal-700' : 'text-amber-600'}`}
            />
            <span className="leading-relaxed">
              {recordingConsentAllowed
                ? 'پردازش جریان صوتی زنده با اجازه شما فعال است. ذخیره متن مکالمه همچنان تابع رضایت جداگانه بالاست.'
                : 'پردازش صوت زنده غیرفعال است. برای فعال شدن میکروفن و تماس Gemini Live باید جداگانه اجازه پردازش صوت را بدهید.'}
            </span>
          </div>
          {onToggleRecordingConsent ? (
            <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer font-medium text-slate-800">
              <input
                type="checkbox"
                data-testid="voice-recording-consent-toggle"
                disabled={consentSaving}
                checked={recordingConsentAllowed}
                onChange={async (e) => {
                  setConsentSaving(true);
                  setErrorBanner(null);
                  try {
                    await onToggleRecordingConsent(e.target.checked);
                  } catch (err) {
                    setErrorBanner(
                      err instanceof Error
                        ? err.message
                        : 'بروزرسانی اجازه پردازش صوت زنده ناموفق بود.',
                    );
                  } finally {
                    setConsentSaving(false);
                  }
                }}
                className="w-4 h-4 rounded border-slate-300 accent-[#0F766E]"
              />
              <span>{consentSaving ? 'در حال ذخیره...' : 'اجازه پردازش صوت زنده'}</span>
            </label>
          ) : null}
        </div>

        {/* Central Reactive Voice Orb */}
        <div className="relative flex items-center justify-center py-4">
          <div
            style={{
              transform: `scale(${1 + Math.min(0.45, audioLevel * 1.4)})`,
            }}
            className={`w-36 h-36 rounded-full flex items-center justify-center transition-transform duration-150 border-2 ${
              voiceState === 'speaking'
                ? 'bg-emerald-50 border-emerald-400 shadow-[0_0_48px_rgba(16,185,129,0.22)]'
                : voiceState === 'listening'
                  ? 'bg-teal-50 border-[#0F766E] shadow-[0_0_44px_rgba(15,118,110,0.20)]'
                  : voiceState === 'processing'
                    ? 'bg-amber-50 border-amber-400'
                    : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="w-24 h-24 rounded-full bg-white border border-slate-200 shadow-xs flex flex-col items-center justify-center gap-1">
              {voiceState === 'speaking' ? (
                <Volume2 className="w-8 h-8 text-emerald-600" />
              ) : isCallActive && !isMuted ? (
                <Mic className="w-8 h-8 text-[#0F766E]" />
              ) : isMuted ? (
                <MicOff className="w-8 h-8 text-rose-600" />
              ) : (
                <Sparkles className="w-8 h-8 text-[#0F766E]" />
              )}
              <span className="text-[10px] font-mono font-semibold text-slate-500" dir="ltr">
                {micPermission === 'granted' ? 'MIC LIVE' : 'VOICE OS'}
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-slate-900">
            {LIVE_VOICE_STATE_LABELS_FA[voiceState]}
          </h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            {!isCallActive
              ? 'با فشردن دکمه «شروع مکالمه صوتی»، میکروفن شما با موتور AudioWorklet فعال شده و می‌توانید به صورت زنده و طبیعی به زبان فارسی با دستیار هوشمند گفتگو کنید.'
              : voiceState === 'speaking'
                ? 'دستیار در حال پاسخگویی صوتی است. هر زمان که صحبت کنید یا دکمه «قطع صحبت دستیار» را بزنید، پخش صوتی متوقف شده و نوبت به شما می‌رسد.'
                : 'سؤال خود را درباره محصولات، خدمات، شرایط فروش یا پشتیبانی مطرح کنید.'}
          </p>
        </div>

        {/* Primary Call Controls */}
        {!isCallActive ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              data-testid="start-live-voice-call-btn"
              onClick={() => void handleStartLiveVoiceCall()}
              disabled={isStartingCall || !recordingConsentAllowed}
              className="px-6 py-3 min-h-[44px] rounded-2xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-xs transition-colors cursor-pointer flex items-center gap-2 shadow-sm disabled:opacity-55 disabled:cursor-wait"
            >
              <Mic className="w-4 h-4" />
              <span>
                {isStartingCall
                  ? 'در حال آماده‌سازی میکروفن و اتصال...'
                  : activeSession?.status === 'active'
                    ? 'اتصال مجدد به تماس صوتی'
                    : 'شروع مکالمه صوتی'}
              </span>
            </button>
          </div>
        ) : (
          <div className="w-full space-y-4">
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                data-testid="voice-mute-toggle-btn"
                onClick={handleToggleMute}
                className={`px-4 py-2.5 min-h-[44px] rounded-xl border text-xs font-medium transition-colors cursor-pointer flex items-center gap-2 ${
                  isMuted
                    ? 'bg-rose-50 border-rose-300 text-rose-700'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-800'
                }`}
              >
                {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#0F766E]" />}
                <span>{isMuted ? 'لغو بی‌صدا (Unmute)' : 'بی‌صدا کردن میکروفن'}</span>
              </button>

              {voiceState === 'speaking' ? (
                <button
                  type="button"
                  data-testid="voice-interrupt-barge-in-btn"
                  onClick={() => stopActiveAiAudioPlayback(true)}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 text-xs font-medium transition-colors cursor-pointer flex items-center gap-2"
                >
                  <Hand className="w-4 h-4" />
                  <span>قطع صحبت دستیار (Barge-In)</span>
                </button>
              ) : null}

              <button
                type="button"
                data-testid="voice-speaker-toggle-btn"
                onClick={() => {
                  const context = audioContextRef.current;
                  const action = resolveVoiceSpeakerToggleAction(
                    speakerEnabled,
                    context?.state ?? 'unavailable',
                  );
                  if (action === 'restart') {
                    setErrorBanner('موتور صدای مرورگر بسته یا در دسترس نیست؛ تماس را پایان دهید و دوباره شروع کنید.');
                    return;
                  }
                  if (action === 'disable') {
                    setSpeakerEnabled(false);
                    liveClientRef.current?.setSpeakerEnabled(false);
                    return;
                  }

                  // If the OS suspended WebAudio while speakerEnabled was true,
                  // the first tap must recover it instead of switching it off.
                  setSpeakerEnabled(true);
                  liveClientRef.current?.setSpeakerEnabled(true);
                  if (action === 'resume' || action === 'enable-and-resume') {
                    // Call resume synchronously in the trusted click gesture.
                    void context!.resume().then(() => {
                      setAudioOutputContextState(context!.state);
                      if (context!.state === 'running') {
                        setErrorBanner(null);
                      } else {
                        setErrorBanner('مرورگر هنوز موتور خروجی صدا را فعال نکرده است؛ صفحه را لمس کنید و دوباره «بازیابی خروجی صوتی» را بزنید.');
                      }
                    }).catch(() => {
                      setAudioOutputContextState(context!.state);
                      setErrorBanner('بازیابی خروجی صدا توسط مرورگر رد شد؛ صدای دستگاه و مجوز صدای سایت را بررسی کنید.');
                    });
                  } else {
                    setErrorBanner(null);
                  }
                }}
                className="px-3.5 py-2.5 min-h-[44px] rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 hover:text-slate-900 transition-colors cursor-pointer flex items-center gap-1.5"
              >
                {speakerEnabled && audioOutputContextState === 'running' ? (
                  <Volume2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
                <span>
                  {!speakerEnabled
                    ? 'خروجی صوتی خاموش'
                    : audioOutputContextState === 'running'
                      ? 'خروجی صوتی فعال'
                      : audioOutputContextState === 'closed'
                        ? 'شروع مجدد موتور صدا'
                        : 'بازیابی خروجی صوتی'}
                </span>
              </button>

              <button
                type="button"
                data-testid="end-live-voice-call-btn"
                onClick={() => void handleEndCall()}
                className="px-4 py-2.5 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium transition-colors cursor-pointer flex items-center gap-2"
              >
                <PhoneOff className="w-4 h-4" />
                <span>پایان مکالمه صوتی</span>
              </button>
            </div>

            {liveInputTranscript || liveOutputTranscript ? (
              <div className="w-full rounded-xl border border-slate-200 bg-white p-3.5 text-right space-y-2">
                {liveInputTranscript ? (
                  <p className="text-xs leading-6 text-slate-600">
                    <span className="font-semibold text-slate-800">شما: </span>
                    {liveInputTranscript}
                  </p>
                ) : null}
                {liveOutputTranscript ? (
                  <p className="text-xs leading-6 text-[#0F766E]">
                    <span className="font-semibold">دستیار: </span>
                    {liveOutputTranscript}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Collapsible Live Transcript Drawer */}
      <div className="max-w-3xl w-full mx-auto bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <button
          type="button"
          data-testid="toggle-voice-transcript-btn"
          onClick={() => setShowTranscriptDrawer((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-slate-900 transition-colors cursor-pointer"
        >
          <span>متن زنده مکالمه صوتی ({activeSession?.transcript.length ?? 0} نوبت)</span>
          {showTranscriptDrawer ? (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          )}
        </button>

        {showTranscriptDrawer ? (
          <div
            data-testid="live-voice-transcript-list"
            className="px-4 pb-4 max-h-56 overflow-y-auto space-y-2 border-t border-slate-200 pt-3 bg-[#F8FAFC]"
          >
            {activeSession?.transcriptRedactedByConsent ? (
              <div
                data-testid="voice-transcript-redacted-notice"
                className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-900 text-right"
              >
                به دلیل غیرفعال بودن رضایت ذخیره رونوشت صوتی، متن این نشست ذخیره نشده و صرفاً فراداده تماس ثبت گردیده است.
              </div>
            ) : null}
            {!activeSession || activeSession.transcript.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-4">
                هنوز نوبتی در این تماس صوتی ثبت نشده است.
              </p>
            ) : (
              activeSession.transcript.map((turn) => (
                <div
                  key={turn.id}
                  className={`p-3 rounded-xl text-xs leading-relaxed ${
                    turn.speaker === 'customer'
                      ? 'bg-[#0F766E] text-white mr-auto max-w-[85%]'
                      : 'bg-white border border-slate-200 text-slate-800 ml-auto max-w-[90%]'
                  }`}
                >
                  <div
                    className={`flex items-center justify-between gap-2 text-[10px] mb-1 ${
                      turn.speaker === 'customer' ? 'text-teal-100' : 'text-slate-500'
                    }`}
                  >
                    <span className="font-semibold">{turn.speakerLabel}</span>
                    {turn.interrupted ? (
                      <span className={turn.speaker === 'customer' ? 'text-amber-200' : 'text-amber-700'}>
                        قطع‌شده با صحبت مشتری
                      </span>
                    ) : null}
                  </div>
                  <p>{turn.text}</p>
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
