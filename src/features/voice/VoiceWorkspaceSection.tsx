import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  PhoneCall,
  Send,
  Mic,
  MicOff,
  PhoneOff,
  Volume2,
  VolumeX,
  Radio,
  BookOpen,
  Plus,
  UserCheck,
  Clock,
  Info,
  RefreshCw,
} from 'lucide-react';
import type {
  MicrophonePermissionState,
  OperatorNavKey,
  VoiceConnectionState,
} from '../../types/workspace.ts';
import {
  listV1VoiceSessions,
  requestV1VoiceKnowledgeSearch,
  requestV1VoiceLiveToken,
  sendV1VoiceTurn,
  startV1VoiceSession,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import {
  GeminiLiveBrowserSession,
  resolveVoiceSpeakerToggleAction,
} from '../../lib/gemini-live-browser.ts';
import {
  InlineFeedbackBanner,
  PageHeader,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

const AUDIO_WORKLET_PROCESSOR_CODE = `
class RadmuxOperatorPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(2048);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs && inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    let sumSquares = 0;
    for (let i = 0; i < channel.length; i += 1) {
      const sample = channel[i];
      sumSquares += sample * sample;
      this._buffer[this._offset] = sample;
      this._offset += 1;
      if (this._offset >= this._buffer.length) {
        const copy = this._buffer.slice(0);
        this.port.postMessage({
          pcm: copy.buffer,
          rms: Math.sqrt(sumSquares / Math.max(1, channel.length)),
          sampleRate
        }, [copy.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('radmux-operator-pcm-capture', RadmuxOperatorPcmCaptureProcessor);
`;

async function ensureOperatorAudioContextRunning(
  context: AudioContext,
  failureMessage: string,
): Promise<void> {
  if (context.state === 'suspended') await context.resume();
  if (context.state !== 'running') throw new Error(failureMessage);
}

function downsampleOperatorPcmTo16kHz(samples: Float32Array, sourceRate: number): Float32Array {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0 || sourceRate === 16000) {
    return new Float32Array(samples);
  }
  const ratio = sourceRate / 16000;
  const targetLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(targetLength);
  for (let i = 0; i < targetLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += samples[j] ?? 0;
      count += 1;
    }
    result[i] = count ? sum / count : samples[Math.min(start, samples.length - 1)] ?? 0;
  }
  return result;
}

export function VoiceWorkspaceSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { onNavigate, idToken } = props;

  const [sessions, setSessions] = useState<readonly V1VoiceSessionDto[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [customerNameInput, setCustomerNameInput] = useState<string>('');
  const [customerPhoneInput, setCustomerPhoneInput] = useState<string>('');
  const [spokenInput, setSpokenInput] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [loadingSessions, setLoadingSessions] = useState<boolean>(false);
  const [micPermission, setMicPermission] = useState<MicrophonePermissionState>('prompt');
  const [connectionState, setConnectionState] =
    useState<VoiceConnectionState>('disconnected');
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const refreshSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const list = await listV1VoiceSessions(idToken);
      setSessions(list);
      if (list.length > 0) {
        setSelectedSessionId((prev) =>
          prev && list.some((s) => s.id === prev) ? prev : list[0].id,
        );
      }
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message:
          err instanceof Error
            ? err.message
            : 'خطا در دریافت فهرست نشست‌های صوتی از سرور.',
      });
    } finally {
      setLoadingSessions(false);
    }
  }, [idToken]);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  const activeSession =
    sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null;

  const [liveInputTranscript, setLiveInputTranscript] = useState<string>('');
  const [liveOutputTranscript, setLiveOutputTranscript] = useState<string>('');
  const [liveTokenModel, setLiveTokenModel] = useState<string>('');
  const [speakerEnabled, setSpeakerEnabled] = useState<boolean>(true);
  const [audioOutputContextState, setAudioOutputContextState] = useState<AudioContextState>('closed');
  const [microphoneMuted, setMicrophoneMuted] = useState<boolean>(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [captureEngine, setCaptureEngine] = useState<'audioworklet' | 'scriptprocessor' | 'none'>('none');

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioContextStateChangeHandlerRef = useRef<(() => void) | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const workletBlobUrlRef = useRef<string | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const muteSinkGainRef = useRef<GainNode | null>(null);
  const liveClientRef = useRef<GeminiLiveBrowserSession | null>(null);
  const liveSessionIdRef = useRef<string | null>(null);
  const isMutedRef = useRef<boolean>(false);
  const turnQueueRef = useRef<Promise<void>>(Promise.resolve());
  const animationFrameRef = useRef<number | null>(null);

  const appendPcmFrame = useCallback((samples: Float32Array, sourceRate: number) => {
    const frame = isMutedRef.current ? new Float32Array(samples.length) : samples;
    liveClientRef.current?.sendAudio(downsampleOperatorPcmTo16kHz(frame, sourceRate));
  }, []);

  const stopLiveAudioPipeline = useCallback((flushAudio = true) => {
    const liveClient = liveClientRef.current;
    if (liveClient) {
      if (flushAudio) liveClient.endAudioStream();
      liveClient.close();
      liveClientRef.current = null;
    }
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {
        // Ignore an already-disconnected audio node.
      }
      workletNodeRef.current = null;
    }
    if (workletBlobUrlRef.current) {
      URL.revokeObjectURL(workletBlobUrlRef.current);
      workletBlobUrlRef.current = null;
    }
    if (processorNodeRef.current) {
      processorNodeRef.current.onaudioprocess = null;
      processorNodeRef.current.disconnect();
      processorNodeRef.current = null;
    }
    muteSinkGainRef.current?.disconnect();
    muteSinkGainRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    if (audioContextRef.current) {
      if (audioContextStateChangeHandlerRef.current) {
        audioContextRef.current.removeEventListener('statechange', audioContextStateChangeHandlerRef.current);
        audioContextStateChangeHandlerRef.current = null;
      }
      void audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
    setAudioOutputContextState('closed');
    analyserRef.current = null;
    setAudioLevel(0);
    setCaptureEngine('none');
  }, []);

  useEffect(() => () => stopLiveAudioPipeline(), [stopLiveAudioPipeline]);

  const startMicrophoneCapture = useCallback(async (): Promise<boolean> => {
    setMicPermission('requesting');
    setFeedback(null);

    if (typeof window === 'undefined' || !window.isSecureContext) {
      setMicPermission('unsupported');
      setFeedback({
        tone: 'danger',
        message: 'برای تماس صوتی واقعی، صفحه باید از طریق HTTPS یا localhost باز شود؛ اتصال ناامن اجازه دسترسی میکروفن نمی‌دهد.',
      });
      return false;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setMicPermission('unsupported');
      setFeedback({
        tone: 'danger',
        message: 'مرورگر API میکروفن را ارائه نمی‌کند؛ تماس صوتی را در مرورگر اصلی و با HTTPS باز کنید.',
      });
      return false;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new Error('AudioContext در این مرورگر پشتیبانی نمی‌شود.');

      // Must happen directly from the user gesture before permission UI/network awaits.
      const context = new AudioCtx();
      audioContextRef.current = context;
      const handleAudioContextStateChange = () => setAudioOutputContextState(context.state);
      context.addEventListener('statechange', handleAudioContextStateChange);
      audioContextStateChangeHandlerRef.current = handleAudioContextStateChange;
      setAudioOutputContextState(context.state);
      await ensureOperatorAudioContextRunning(
        context,
        'مرورگر اجازه فعال‌سازی AudioContext را نداد؛ یک بار روی صفحه لمس کنید و دوباره تماس را شروع نمایید.',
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
      await ensureOperatorAudioContextRunning(
        context,
        'AudioContext پس از دریافت مجوز میکروفن فعال نماند؛ تماس صوتی شروع نشد.',
      );

      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const muteSink = context.createGain();
      muteSink.gain.value = 0;
      muteSink.connect(context.destination);
      muteSinkGainRef.current = muteSink;

      let captureReady = false;
      if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          const blob = new Blob([AUDIO_WORKLET_PROCESSOR_CODE], { type: 'application/javascript' });
          const blobUrl = URL.createObjectURL(blob);
          workletBlobUrlRef.current = blobUrl;
          await context.audioWorklet.addModule(blobUrl);
          const node = new AudioWorkletNode(context, 'radmux-operator-pcm-capture');
          node.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; sampleRate: number }>) => {
            appendPcmFrame(new Float32Array(event.data.pcm), event.data.sampleRate || context.sampleRate);
          };
          source.connect(node);
          node.connect(muteSink);
          workletNodeRef.current = node;
          setCaptureEngine('audioworklet');
          captureReady = true;
        } catch {
          captureReady = false;
          if (workletBlobUrlRef.current) {
            URL.revokeObjectURL(workletBlobUrlRef.current);
            workletBlobUrlRef.current = null;
          }
        }
      }

      if (!captureReady && typeof context.createScriptProcessor === 'function') {
        const processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) =>
          appendPcmFrame(event.inputBuffer.getChannelData(0), context.sampleRate);
        source.connect(processor);
        processor.connect(muteSink);
        processorNodeRef.current = processor;
        setCaptureEngine('scriptprocessor');
        captureReady = true;
      }
      if (!captureReady) {
        throw new Error('AudioWorklet و ScriptProcessor هر دو در این مرورگر در دسترس نیستند.');
      }

      const meterData = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        if (!analyserRef.current || !mediaStreamRef.current) return;
        analyser.getByteFrequencyData(meterData);
        let total = 0;
        for (let index = 0; index < meterData.length; index += 1) {
          total += meterData[index] ?? 0;
        }
        setAudioLevel(total / Math.max(1, meterData.length) / 255);
        animationFrameRef.current = requestAnimationFrame(updateMeter);
      };
      animationFrameRef.current = requestAnimationFrame(updateMeter);
      setMicPermission('granted');
      return true;
    } catch (error) {
      stopLiveAudioPipeline(false);
      const name = error instanceof DOMException ? error.name : '';
      setMicPermission(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unsupported');
      setFeedback({
        tone: 'danger',
        message:
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'مجوز میکروفن رد شد؛ در تنظیمات سایت Microphone را روی Allow قرار دهید.'
            : name === 'NotFoundError' || name === 'DevicesNotFoundError'
              ? 'هیچ میکروفن فعالی روی دستگاه پیدا نشد.'
              : name === 'NotReadableError' || name === 'TrackStartError'
                ? 'میکروفن توسط برنامه دیگری در حال استفاده است یا سیستم‌عامل اجازه خواندن آن را نمی‌دهد.'
                : error instanceof Error
                  ? error.message
                  : 'راه‌اندازی میکروفن و موتور صوتی مرورگر ناموفق بود.',
      });
      return false;
    }
  }, [appendPcmFrame, stopLiveAudioPipeline]);
  const persistLiveTurn = useCallback((turn: {
    readonly inputText: string;
    readonly outputText: string;
    readonly knowledgeQuery: string;
  }): Promise<void> => {
    const persist = async () => {
      const sessionId = liveSessionIdRef.current;
      const spokenText = turn.inputText.trim();
      const liveResponseText = turn.outputText.trim();
      const liveKnowledgeQuery = turn.knowledgeQuery.trim() || undefined;
      if (!sessionId || !spokenText || !liveResponseText) {
        setFeedback({ tone: 'warning', message: 'رونوشت یا پاسخ کامل نوبت زنده دریافت نشد؛ از ثبت پاسخ ناقص جلوگیری شد.' });
        setConnectionState('listening');
        return;
      }
      setConnectionState('thinking');
      try {
        const result = await sendV1VoiceTurn({
          sessionId,
          spokenText,
          liveResponseText,
          liveKnowledgeQuery,
          idempotencyKey: globalThis.crypto.randomUUID(),
        }, idToken);
        setSessions((current) => [result.session, ...current.filter((item) => item.id !== result.session.id)]);
        setSelectedSessionId(result.session.id);
        setLiveInputTranscript('');
        setLiveOutputTranscript('');
        setConnectionState('listening');
      } catch (error) {
        setConnectionState('failed');
        setFeedback({ tone: 'danger', message: error instanceof Error ? error.message : 'ثبت اتمیک نوبت صدای زنده ناموفق بود.' });
      }
    };
    const queued = turnQueueRef.current.then(persist, persist);
    turnQueueRef.current = queued.catch(() => undefined);
    return queued;
  }, [idToken]);

  const prepareLiveMicrophone = useCallback(async (): Promise<boolean> => {
    stopLiveAudioPipeline(true);
    isMutedRef.current = false;
    setMicrophoneMuted(false);
    setConnectionState('connecting');
    setFeedback(null);
    setLiveInputTranscript('');
    setLiveOutputTranscript('');
    return startMicrophoneCapture();
  }, [startMicrophoneCapture, stopLiveAudioPipeline]);

  const connectLiveSession = useCallback(async (sessionId: string) => {
    // The click handler has already activated AudioContext and acquired the microphone.
    liveClientRef.current?.close();
    liveClientRef.current = null;
    setConnectionState('connecting');
    setFeedback(null);
    liveSessionIdRef.current = sessionId;
    const tokenPayload = await requestV1VoiceLiveToken(sessionId, idToken);
    if (
      tokenPayload.mode !== 'gemini_live_ephemeral' ||
      !tokenPayload.ephemeralToken ||
      !tokenPayload.wsEndpointHint ||
      !/^gemini-[a-z0-9.-]{3,80}$/.test(tokenPayload.model)
    ) {
      throw new Error(
        tokenPayload.mode === 'server_relay_webrtc'
          ? 'این محیط در حالت Sandbox/Server Relay اجرا می‌شود و توکن واقعی Gemini Live ندارد. برای تماس زندهٔ دوطرفه، Backend باید به پایگاه‌داده و سرویس صوتی پیکربندی‌شده متصل باشد؛ تماس شبیه‌سازی‌شده جایگزین نمی‌شود.'
          : 'Backend توکن یک‌بارمصرف معتبر Gemini Live صادر نکرد؛ پیکربندی Gemini Live و گزارش خطای API سرور را بررسی کنید.',
      );
    }
    const audioContext = audioContextRef.current;
    if (!audioContext) throw new Error('AudioContext برای تماس زنده ساخته نشد.');
    await ensureOperatorAudioContextRunning(
      audioContext,
      'AudioContext در زمان دریافت توکن غیرفعال شده است؛ برای جلوگیری از تماس بی‌صدا، دوباره روی اتصال بزنید.',
    );

    const client = new GeminiLiveBrowserSession({
      token: tokenPayload.ephemeralToken,
      model: tokenPayload.model,
      endpoint: tokenPayload.wsEndpointHint,
      audioContext,
      outputSampleRateHz: tokenPayload.outputSampleRateHz,
      renewEphemeralToken: async () => {
        const renewed = await requestV1VoiceLiveToken(sessionId, idToken);
        if (renewed.mode !== 'gemini_live_ephemeral' || !renewed.ephemeralToken || renewed.model !== tokenPayload.model) {
          throw new Error('توکن تمدیدشده با مدل نشست اصلی یکسان نیست.');
        }
        return renewed.ephemeralToken;
      },
      callbacks: {
        onReady: () => {
          setLiveTokenModel(tokenPayload.model);
          setFeedback({ tone: 'success', message: `WebSocket زنده Gemini با مدل ${tokenPayload.model} متصل شد.` });
          setConnectionState('listening');
        },
        onInputTranscript: setLiveInputTranscript,
        onOutputTranscript: setLiveOutputTranscript,
        onAudioActivity: (speaking) => {
          setConnectionState((current) => {
            if (current === 'thinking' || current === 'failed' || current === 'finished') return current;
            return speaking ? 'speaking' : 'listening';
          });
        },
        onTurnComplete: (turn) => void persistLiveTurn(turn),
        onError: (message) => {
          setConnectionState('failed');
          setFeedback({ tone: 'danger', message });
        },
        onClosed: () => {
          setConnectionState((current) => current === 'finished' ? current : 'disconnected');
        },
        onReconnect: () => setConnectionState('reconnecting'),
        onFunctionCall: async (name, args) => {
          if (name !== 'search_tenant_knowledge') {
            return { status: 'error', retryable: false, message: 'ابزار درخواستی برای نشست مجاز نیست.', matches: [] };
          }
          const query = typeof args.query === 'string' ? args.query.trim().slice(0, 500) : '';
          if (!query) return { status: 'error', retryable: false, message: 'عبارت جست‌وجو خالی است.', matches: [] };
          const result = await requestV1VoiceKnowledgeSearch({ sessionId, query }, idToken);
          const datedSnapshotAvailable = result.policyWarningType === 'dated_snapshot' && result.matches.length > 0;
          return {
            status: datedSnapshotAvailable ? 'dated_snapshot' : result.policyWarning ? 'policy_guardrail' : result.matches.length ? 'ok' : 'no_results',
            query,
            policyWarning: result.policyWarning,
            instruction: datedSnapshotAvailable
              ? 'DATED COMMERCIAL SNAPSHOT ONLY: Quote only the matched owner-authorized historical value. Include source code/title, circular ID and circular date when present, sourceCapturedAt date, currency exactly as recorded, and value type. If any field is absent, explicitly say it is not recorded; never infer or convert it. Explicitly state this is a non-binding historical value, not a live quote, and inventory/current validity are NOT live-verified. Never present it as today’s/current price. If sources conflict, do not choose a value; explain the conflict and offer a human handoff.'
              : result.policyWarning
                ? 'DO NOT answer with historical or inferred values. Tell the caller: ' + result.policyWarning
                : result.matches.length
                  ? 'Answer only from the supplied published business sources.'
                  : 'No published business source matched. Do not guess; state that the answer cannot be verified and offer a human handoff.',
            matches: result.matches.map((match) => ({ citation: match.citation, content: match.content })),
          };
        },
      },
    });
    liveClientRef.current = client;
    await client.connect();
    setLiveTokenModel(tokenPayload.model);
  }, [idToken, persistLiveTurn]);

  const handleConnectSelectedSession = async () => {
    if (!activeSession) {
      setFeedback({ tone: 'warning', message: 'ابتدا یک نشست صوتی ایجاد یا انتخاب کنید.' });
      return;
    }
    if (activeSession.status !== 'active') {
      setFeedback({ tone: 'warning', message: 'این نشست پایان یافته است؛ برای تماس جدید یک نشست تازه ایجاد کنید.' });
      return;
    }
    try {
      if (!(await prepareLiveMicrophone())) {
        setConnectionState('failed');
        return;
      }
      await connectLiveSession(activeSession.id);
    } catch (error) {
      stopLiveAudioPipeline(false);
      setConnectionState('failed');
      setFeedback({ tone: 'danger', message: error instanceof Error ? error.message : 'اتصال Gemini Live ناموفق بود.' });
    }
  };

  const handleToggleMicrophone = () => {
    const next = !isMutedRef.current;
    isMutedRef.current = next;
    setMicrophoneMuted(next);
  };
  const handleToggleSpeaker = () => {
    const context = audioContextRef.current;
    const action = resolveVoiceSpeakerToggleAction(
      speakerEnabled,
      context?.state ?? 'unavailable',
    );
    if (action === 'restart') {
      setFeedback({
        tone: 'warning',
        message: 'موتور صدای مرورگر بسته یا در دسترس نیست؛ تماس را پایان دهید و دوباره متصل شوید.',
      });
      return;
    }
    if (action === 'disable') {
      setSpeakerEnabled(false);
      liveClientRef.current?.setSpeakerEnabled(false);
      setFeedback(null);
      return;
    }

    // Recover an OS-suspended AudioContext from this direct user gesture.
    setSpeakerEnabled(true);
    liveClientRef.current?.setSpeakerEnabled(true);
    if (action === 'resume' || action === 'enable-and-resume') {
      void context!.resume().then(() => {
        setAudioOutputContextState(context!.state);
        setFeedback(context!.state === 'running'
          ? { tone: 'success', message: 'خروجی صوتی مرورگر بازیابی شد.' }
          : { tone: 'warning', message: 'مرورگر هنوز خروجی صوتی را فعال نکرده است؛ دوباره روی بازیابی صدا بزنید.' });
      }).catch(() => {
        setAudioOutputContextState(context!.state);
        setFeedback({
          tone: 'danger',
          message: 'بازیابی خروجی صدا توسط مرورگر رد شد؛ صدای دستگاه و مجوز سایت را بررسی کنید.',
        });
      });
    } else {
      setFeedback(null);
    }
  };
  const handleInterruptLiveResponse = () => {
    liveClientRef.current?.interrupt();
    setConnectionState('listening');
  };
  const handleEndLiveCall = async () => {
    const sessionId = liveSessionIdRef.current;
    stopLiveAudioPipeline(true);
    if (sessionId) {
      try {
        const result = await sendV1VoiceTurn({
          sessionId,
          spokenText: '',
          endSession: true,
          idempotencyKey: globalThis.crypto.randomUUID(),
        }, idToken);
        setSessions((current) => [result.session, ...current.filter((item) => item.id !== result.session.id)]);
      } catch (error) {
        setFeedback({ tone: 'danger', message: error instanceof Error ? error.message : 'ثبت پایان تماس در سرور ناموفق بود.' });
      }
    }
    liveSessionIdRef.current = null;
    setConnectionState('finished');
    setLiveInputTranscript('');
    setLiveOutputTranscript('');
  };

  const handleRequestMic = async () => {
    await handleConnectSelectedSession();
  };

  const handleStartNewSession = async () => {
    setBusy(true);
    setFeedback(null);
    let createdSessionId: string | null = null;
    try {
      // Browser audio activation and permission must precede the server/network round-trip.
      if (!(await prepareLiveMicrophone())) {
        setConnectionState('failed');
        return;
      }

      const created = await startV1VoiceSession(
        {
          customerName: customerNameInput.trim() || 'مشتری تماس صوتی',
          customerPhone: customerPhoneInput.trim() || undefined,
          direction: 'inbound',
          connectionMode: 'live_webrtc',
        },
        idToken,
      );
      createdSessionId = created.id;
      liveSessionIdRef.current = created.id;
      await connectLiveSession(created.id);
      await refreshSessions();
      setSelectedSessionId(created.id);
      setFeedback({
        tone: 'success',
        message: `تماس زنده برای «${created.customerName}» ایجاد و متصل شد.`,
      });
    } catch (err) {
      stopLiveAudioPipeline(false);
      setConnectionState('failed');
      let cleanupError = '';
      if (createdSessionId) {
        try {
          const ended = await sendV1VoiceTurn({
            sessionId: createdSessionId,
            spokenText: '',
            endSession: true,
            idempotencyKey: globalThis.crypto.randomUUID(),
          }, idToken);
          setSessions((current) => [ended.session, ...current.filter((item) => item.id !== ended.session.id)]);
          liveSessionIdRef.current = null;
        } catch (endError) {
          cleanupError =
            endError instanceof Error
              ? ` پایان خودکار نشست ناموفق بود: ${endError.message}`
              : ' پایان خودکار نشست نیز ناموفق بود.';
        }
      }
      setFeedback({
        tone: 'danger',
        message: `${err instanceof Error ? err.message : 'خطا در ایجاد نشست صوتی'}${cleanupError}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendSpokenTurn = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSession || !spokenInput.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    setConnectionState('thinking');
    try {
      const res = await sendV1VoiceTurn(
        {
          sessionId: activeSession.id,
          spokenText: spokenInput.trim(),
        },
        idToken,
      );
      setSpokenInput('');
      await refreshSessions();
      setSelectedSessionId(res.session.id);
      setConnectionState('speaking');
    } catch (err) {
      setConnectionState('failed');
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال ورودی متنی جایگزین',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="voice-workspace-section">
      <PageHeader
        title="پشتیبانی صوتی"
        subtitle="مدیریت نشست‌های مکالمه صوتی، رونوشت لحظه‌ای، استخراج موجودیت‌های تجاری و استناد به پایگاه دانش"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingSessions}
              data-testid="voice-refresh-sessions-btn"
              onClick={() => void refreshSessions()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${loadingSessions ? 'animate-spin' : ''}`} />
              <span>بروزرسانی</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRequestMic()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5 text-slate-500" />
              <span>
                {connectionState === 'listening' || connectionState === 'speaking'
                  ? 'اتصال برقرار است'
                  : 'اتصال به نشست انتخاب‌شده'}
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              data-testid="start-live-voice-session-btn"
              onClick={() => void handleStartNewSession()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>شروع تماس زنده جدید</span>
            </button>
          </div>
        }
      />

      {/* Calm, Truthful Capability Notice */}
      <div className="rmx-surface rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-slate-600">
          <Info className="w-4 h-4 text-[#0066CC] shrink-0" />
          <span>
            موتور صوتی اپراتور: <strong className="text-slate-900">Gemini Live دوطرفه</strong> — PCM
            میکروفون 16kHz، صدای خروجی 24kHz، رونویسی لحظه‌ای، قطع صحبت دستیار و جست‌وجوی
            پایگاه دانش منتشرشده در محدوده همان مستأجر. فقط پس از برقراری WebSocket وضعیت «متصل» ثبت می‌شود.
          </span>
        </div>
        <StatusDotText
          label={
            connectionState === 'thinking'
              ? 'در حال پردازش پاسخ'
              : connectionState === 'speaking' || connectionState === 'listening'
                ? 'Gemini Live متصل'
                : 'آماده برقراری نشست'
          }
          tone={
            connectionState === 'failed'
              ? 'danger'
              : ['speaking', 'listening', 'thinking', 'reconnecting'].includes(connectionState)
                ? 'success'
                : 'neutral'
          }
        />
      </div>

      <SurfacePanel
        title="کنسول تماس زنده اپراتور"
        subtitle="کنترل میکروفون، WebSocket Gemini Live، صدای خروجی و ذخیره اتمیک رونوشت"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
              وضعیت: {connectionState === 'speaking' ? 'دستیار در حال صحبت' : connectionState === 'listening' ? 'در حال شنیدن' : connectionState === 'thinking' ? 'در حال ثبت نوبت' : connectionState === 'connecting' ? 'در حال اتصال' : connectionState === 'reconnecting' ? 'اتصال مجدد' : connectionState === 'finished' ? 'پایان‌یافته' : connectionState === 'failed' ? 'خطا' : 'قطع'}
            </span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700" dir="ltr">
              {liveTokenModel || activeSession?.modelUsed || 'Gemini Live'}
            </span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
              Capture: {captureEngine === 'audioworklet' ? 'AudioWorklet' : captureEngine === 'scriptprocessor' ? 'ScriptProcessor fallback' : '—'}
            </span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
              میکروفون: {micPermission === 'granted' ? (microphoneMuted ? 'بی‌صدا' : 'فعال') : micPermission === 'denied' ? 'رد شده' : 'آماده'}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden" aria-label="سطح ورودی میکروفون">
            <div className="h-full rounded-full bg-[#0066CC] transition-[width]" style={{ width: `${Math.min(100, Math.round(audioLevel * 100))}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleConnectSelectedSession} disabled={!activeSession || activeSession.status !== 'active' || busy || connectionState === 'listening' || connectionState === 'speaking'} className="px-3 py-2 rounded-lg bg-[#0066CC] text-white text-xs font-medium disabled:opacity-40">
              <Radio className="inline w-3.5 h-3.5 ml-1" /> اتصال زنده
            </button>
            <button type="button" onClick={handleToggleMicrophone} disabled={!liveSessionIdRef.current} className="px-3 py-2 rounded-lg border border-slate-200 text-xs disabled:opacity-40">
              {microphoneMuted ? <Mic className="inline w-3.5 h-3.5 ml-1" /> : <MicOff className="inline w-3.5 h-3.5 ml-1" />}
              {microphoneMuted ? 'وصل میکروفون' : 'قطع موقت میکروفون'}
            </button>
            <button type="button" onClick={handleToggleSpeaker} disabled={!liveSessionIdRef.current} className="px-3 py-2 rounded-lg border border-slate-200 text-xs disabled:opacity-40">
              {speakerEnabled && audioOutputContextState === 'running'
                ? <VolumeX className="inline w-3.5 h-3.5 ml-1" />
                : <Volume2 className="inline w-3.5 h-3.5 ml-1" />}
              {!speakerEnabled
                ? 'وصل صدای خروجی'
                : audioOutputContextState === 'running'
                  ? 'قطع صدای خروجی'
                  : audioOutputContextState === 'closed'
                    ? 'شروع مجدد موتور صدا'
                    : 'بازیابی صدای خروجی'}
            </button>
            <button type="button" onClick={handleInterruptLiveResponse} disabled={connectionState !== 'speaking'} className="px-3 py-2 rounded-lg border border-slate-200 text-xs disabled:opacity-40">
              <PhoneCall className="inline w-3.5 h-3.5 ml-1" /> قطع صحبت دستیار
            </button>
            <button type="button" onClick={() => void handleEndLiveCall()} disabled={!liveSessionIdRef.current} className="px-3 py-2 rounded-lg border border-rose-200 text-rose-700 text-xs disabled:opacity-40">
              <PhoneOff className="inline w-3.5 h-3.5 ml-1" /> پایان تماس
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 min-h-24">
              <div className="text-[11px] font-semibold text-slate-500 mb-2">رونوشت زنده مشتری</div>
              <p className="text-sm leading-relaxed text-slate-800">{liveInputTranscript || 'هنوز گفتاری دریافت نشده است.'}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 min-h-24">
              <div className="text-[11px] font-semibold text-slate-500 mb-2">پاسخ زنده دستیار</div>
              <p className="text-sm leading-relaxed text-slate-800">{liveOutputTranscript || 'پاسخ صوتی دستیار پس از اتصال اینجا نمایش داده می‌شود.'}</p>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            ذخیره هر نوبت فقط پس از دریافت متن مشتری، پاسخ Live و عبارت جست‌وجوی دانش انجام می‌شود؛ Backend دوباره اسناد منتشرشده را بررسی می‌کند و استنادهای ارسالی از مرورگر را معتبر فرض نمی‌کند.
          </p>
        </div>
      </SurfacePanel>

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Session List & New Session Setup (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <SurfacePanel
            title="ایجاد نشست جدید"
            subtitle="مشخصات تماس‌گیرنده برای ثبت در رونوشت"
          >
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">نام تماس‌گیرنده</label>
                <input
                  type="text"
                  value={customerNameInput}
                  onChange={(e) => setCustomerNameInput(e.target.value)}
                  placeholder="نام مشتری یا تماس‌گیرنده..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-900 placeholder:text-slate-400 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">شماره تماس (اختیاری)</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={customerPhoneInput}
                  onChange={(e) => setCustomerPhoneInput(e.target.value)}
                  placeholder="0912..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-right text-slate-900 placeholder:text-slate-400 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartNewSession()}
                className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-medium cursor-pointer disabled:opacity-50"
              >
                ثبت و آغاز نشست
              </button>
            </div>
          </SurfacePanel>

          <SurfacePanel
            title="فهرست نشست‌های صوتی"
            subtitle={`${sessions.length} نشست ثبت‌شده`}
            noPadding
          >
            <ul className="divide-y divide-slate-200/75 max-h-[420px] overflow-y-auto text-xs">
              {sessions.map((sess) => {
                const isSelected = activeSession?.id === sess.id;
                return (
                  <li key={sess.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedSessionId(sess.id)}
                      className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1 relative ${
                        isSelected ? 'bg-[#0066CC]/[0.06]' : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      {isSelected ? (
                        <span
                          className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-[#0066CC]"
                          aria-hidden="true"
                        />
                      ) : null}
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-semibold ${
                            isSelected ? 'text-[#0066CC]' : 'text-slate-900'
                          }`}
                        >
                          {sess.customerName}
                        </span>
                        <StatusDotText
                          label={
                            sess.status === 'handoff_queued'
                              ? 'ارجاع به کارشناس'
                              : sess.status === 'completed'
                                ? 'پایان‌یافته'
                                : 'فعال'
                          }
                          tone={
                            sess.status === 'handoff_queued'
                              ? 'warning'
                              : sess.status === 'completed'
                                ? 'neutral'
                                : 'success'
                          }
                        />
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums flex items-center gap-2">
                        <span dir="ltr" className="font-mono">
                          {sess.customerPhone}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{sess.turnCount} نوبت مکالمه</span>
                        <span aria-hidden="true">·</span>
                        <span>{sess.durationSeconds} ثانیه</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </SurfacePanel>
        </div>

        {/* Active Session Transcript & Context (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          {activeSession ? (
            <SurfacePanel
              title={`رونوشت مکالمه — ${activeSession.customerName}`}
              subtitle={`مدل پاسخگویی: ${activeSession.modelUsed} · مدت مکالمه: ${activeSession.durationSeconds} ثانیه`}
              actions={
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('conversations')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-slate-500" />
                    <span>مشاهده در صندوق گفتگوها</span>
                  </button>
                </div>
              }
            >
              <div className="space-y-4">
                {/* Transcript Timeline */}
                {activeSession.transcriptRedactedByConsent ? (
                  <div
                    data-testid="admin-voice-transcript-redacted-notice"
                    className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
                  >
                    مشتری رضایت ذخیره رونوشت صوتی را غیرفعال کرده است؛ تنها فراداده نشست و زمان‌بندی تماس ثبت شده است.
                  </div>
                ) : null}
                <div
                  data-testid="voice-transcript-list"
                  className="space-y-3 max-h-[380px] overflow-y-auto p-4 rounded-xl bg-[#FAFAFC] border border-slate-200/80 text-xs"
                >
                  {activeSession.transcript.length === 0 ? (
                    <p className="text-center text-slate-500 py-4">
                      هنوز نوبت مکالمه‌ای برای این نشست ثبت نشده است.
                    </p>
                  ) : null}
                  {activeSession.transcript.map((turn) => {
                    const isCustomer = turn.speaker === 'customer';
                    const isSupervisor = turn.speaker === 'human_supervisor';
                    return (
                      <article
                        key={turn.id}
                        className={`rounded-xl p-3.5 border space-y-1.5 ${
                          isCustomer
                            ? 'bg-white border-slate-200/85 text-slate-900 shadow-2xs'
                            : isSupervisor
                              ? 'bg-amber-50/90 border-amber-200 text-amber-950'
                              : 'bg-sky-50/75 border-sky-200/80 text-slate-900'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                          <span className="font-semibold text-slate-900">
                            {turn.speakerLabel}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>
                              {new Date(turn.timestamp).toLocaleTimeString('fa-IR', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                          </span>
                        </div>
                        <p className="leading-relaxed text-slate-800">{turn.text}</p>
                        {turn.citations && turn.citations.length > 0 ? (
                          <div className="pt-1.5 border-t border-sky-200/60 flex items-center gap-1.5 text-[11px] text-[#0066CC]">
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>
                              مستند به:{' '}
                              {turn.citations.map((c) => c.sourceTitle).join(' · ')}
                            </span>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>

                {/* Turn Composer */}
                <form
                  onSubmit={(e) => void handleSendSpokenTurn(e)}
                  className="flex flex-col sm:flex-row gap-2.5"
                >
                  <input
                    type="text"
                    value={spokenInput}
                    onChange={(e) => setSpokenInput(e.target.value)}
                    placeholder="ورودی متنی جایگزین / ثبت نوبت دستی (در کنار تماس زنده)..."
                    className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || !spokenInput.trim()}
                    data-testid="send-voice-turn-btn"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{busy ? 'در حال پردازش...' : 'ارسال نوبت مکالمه'}</span>
                  </button>
                </form>

                {/* Detected Entities & Citations */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200/80 text-xs">
                  <div>
                    <h4 className="font-semibold text-slate-900 mb-1.5">
                      موجودیت‌ها و کلیدواژه‌های تشخیص‌داده‌شده
                    </h4>
                    <p className="text-slate-600">
                      {activeSession.detectedEntities.length > 0
                        ? activeSession.detectedEntities.join(' · ')
                        : 'هنوز موجودیتی از رونوشت استخراج نشده است'}
                    </p>
                  </div>
                  <div>
                    <h4 className="font-semibold text-slate-900 mb-1.5">
                      اسناد مرجع استفاده‌شده در این تماس
                    </h4>
                    <p className="text-slate-600">
                      {activeSession.groundedCitations.length > 0
                        ? activeSession.groundedCitations
                            .map((c) => `${c.sourceTitle} (${c.sourceCode})`)
                            .join(' · ')
                        : 'هنوز استنادی به پایگاه دانش در این تماس ثبت نشده است'}
                    </p>
                  </div>
                </div>
              </div>
            </SurfacePanel>
          ) : (
            <SurfacePanel>
              <div className="p-8 text-center space-y-2 text-xs text-slate-500">
                <PhoneCall className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="font-semibold text-slate-800">هیچ نشست صوتی انتخاب نشده است</p>
                <p>از ستون سمت راست یک نشست جدید آغاز کنید.</p>
              </div>
            </SurfacePanel>
          )}
        </div>
      </div>
    </div>
  );
}
