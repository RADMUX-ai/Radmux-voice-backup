import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  MessageSquare,
  Volume2,
  VolumeX,
  AlertCircle,
  Send,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Hand,
  UserCheck,
} from 'lucide-react';
import {
  requestV1PortalVoiceLiveToken,
  sendV1CustomerPortalVoiceTurn,
  startV1CustomerPortalVoiceSession,
  type PortalCallerSessionOptions,
  type V1VoiceLiveTokenDto,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';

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

function concatFloat32Chunks(chunks: readonly Float32Array[]): Float32Array {
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function encodePcm16SamplesToWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof window !== 'undefined' ? window.btoa(binary) : '';
}

export function CustomerLiveVoicePage(props: {
  readonly tenantSlug: string;
  readonly tenantNameFa: string;
  readonly customerName: string;
  readonly callerOptions: PortalCallerSessionOptions;
  readonly activeConversationId: string | null;
  readonly activeSession: V1VoiceSessionDto | null;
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
    onSessionUpdated,
    onSwitchToTextChat,
    onRequestHumanSupport,
  } = props;

  const [voiceState, setVoiceState] = useState<LiveVoiceConnectionState>(() =>
    activeSession && activeSession.status === 'active' ? 'listening' : 'idle',
  );
  const [micPermission, setMicPermission] = useState<'prompt' | 'granted' | 'denied'>('prompt');
  const [captureEngine, setCaptureEngine] = useState<'audioworklet' | 'scriptprocessor' | 'none'>('none');
  const [liveTokenInfo, setLiveTokenInfo] = useState<V1VoiceLiveTokenDto | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [speakerEnabled, setSpeakerEnabled] = useState<boolean>(true);
  const [vadAutoSend, setVadAutoSend] = useState<boolean>(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [spokenDraft, setSpokenDraft] = useState<string>('');
  const [interimSpeechText, setInterimSpeechText] = useState<string>('');
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState<boolean>(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [wasInterrupted, setWasInterrupted] = useState<boolean>(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [capturedSampleCount, setCapturedSampleCount] = useState<number>(0);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const workletBlobUrlRef = useRef<string | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const muteSinkGainRef = useRef<GainNode | null>(null);
  const activePlaybackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const capturedSamplesRef = useRef<Float32Array[]>([]);
  const speechRecognitionRef = useRef<any>(null);
  const isMutedRef = useRef<boolean>(false);
  const vadAutoSendRef = useRef<boolean>(false);
  const lastSpeechDetectedAtRef = useRef<number>(0);
  const callStartedAtMsRef = useRef<number | null>(null);

  useEffect(() => {
    vadAutoSendRef.current = vadAutoSend;
  }, [vadAutoSend]);

  const stopActiveAiAudioPlayback = useCallback((markInterrupted = false) => {
    if (activePlaybackSourceRef.current) {
      try {
        activePlaybackSourceRef.current.stop();
        activePlaybackSourceRef.current.disconnect();
      } catch {
        // Ignore already stopped source
      }
      activePlaybackSourceRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    if (markInterrupted) {
      setWasInterrupted(true);
      setVoiceState('interrupted');
    }
  }, []);

  const teardownMicrophoneAndAudio = useCallback(() => {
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
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecognitionRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    capturedSamplesRef.current = [];
    lastSpeechDetectedAtRef.current = 0;
    setCapturedSampleCount(0);
    setAudioLevel(0);
    setCaptureEngine('none');
  }, [stopActiveAiAudioPlayback]);

  useEffect(() => {
    return () => {
      teardownMicrophoneAndAudio();
      if (audioContextRef.current) {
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

  const playAiWavResponse = useCallback(
    async (base64Wav: string | null | undefined, responseTextFa: string) => {
      if (!speakerEnabled) {
        setVoiceState('listening');
        return;
      }
      stopActiveAiAudioPlayback(false);
      setVoiceState('speaking');

      let playedViaAudioContext = false;
      if (base64Wav && typeof window !== 'undefined') {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
              audioContextRef.current = new AudioCtx();
            }
            if (audioContextRef.current.state === 'suspended') {
              await audioContextRef.current.resume();
            }
            const binary = window.atob(base64Wav);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            const decodedBuffer = await audioContextRef.current.decodeAudioData(
              bytes.buffer.slice(0),
            );
            const source = audioContextRef.current.createBufferSource();
            source.buffer = decodedBuffer;
            source.connect(audioContextRef.current.destination);
            activePlaybackSourceRef.current = source;
            playedViaAudioContext = true;

            source.onended = () => {
              if (activePlaybackSourceRef.current === source) {
                activePlaybackSourceRef.current = null;
                setVoiceState((prev) => (prev === 'speaking' ? 'listening' : prev));
              }
            };
            source.start(0);
          }
        } catch {
          playedViaAudioContext = false;
        }
      }

      if (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        responseTextFa.trim() &&
        (!playedViaAudioContext || window.speechSynthesis.getVoices().length > 0)
      ) {
        try {
          const utterance = new SpeechSynthesisUtterance(responseTextFa);
          utterance.lang = 'fa-IR';
          utterance.rate = 1.0;
          if (!playedViaAudioContext) {
            utterance.onend = () => {
              setVoiceState((prev) => (prev === 'speaking' ? 'listening' : prev));
            };
            utterance.onerror = () => {
              setVoiceState((prev) => (prev === 'speaking' ? 'listening' : prev));
            };
          }
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Ignore SpeechSynthesis error
        }
      }

      if (!playedViaAudioContext) {
        setVoiceState('listening');
      }
    },
    [speakerEnabled, stopActiveAiAudioPlayback],
  );

  const appendPcmFrame = useCallback((samples: Float32Array, sourceRate: number, rms: number) => {
    if (isMutedRef.current || activePlaybackSourceRef.current) return;
    if (rms < 0.008) return;
    lastSpeechDetectedAtRef.current = Date.now();
    const pcm16k = downsampleSamplesTo16kHz(samples, sourceRate);
    const currentTotal = capturedSamplesRef.current.reduce((s, c) => s + c.length, 0);
    if (currentTotal + pcm16k.length <= 480000) {
      capturedSamplesRef.current.push(pcm16k);
      setCapturedSampleCount(currentTotal + pcm16k.length);
    }
  }, []);

  const startMicrophoneStreamAndMonitor = useCallback(async (): Promise<boolean> => {
    setVoiceState('requesting_mic');
    setErrorBanner(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setMicPermission('denied');
      setErrorBanner(
        'مرورگر فعلی از دسترسی مستقیم به میکروفن (AudioWorklet / getUserMedia) پشتیبانی نمی‌کند. می‌توانید جملات خود را در کادر صوتی زیر وارد کنید.',
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;
      setMicPermission('granted');

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
          audioContextRef.current = new AudioCtx();
        }
        const ctx = audioContextRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => undefined);
        }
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
            workletNode.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; rms: number; sampleRate: number }>) => {
              const floatSamples = new Float32Array(ev.data.pcm);
              appendPcmFrame(floatSamples, ev.data.sampleRate || ctx.sampleRate, ev.data.rms);
            };
            source.connect(workletNode);
            workletNode.connect(muteSink);
            workletNodeRef.current = workletNode;
            setCaptureEngine('audioworklet');
            workletInitialized = true;
          } catch {
            workletInitialized = false;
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

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const updateMeter = () => {
          if (!analyserRef.current || !mediaStreamRef.current) return;
          analyserRef.current.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length / 255;
          setAudioLevel(avg);

          if (avg > 0.35 && activePlaybackSourceRef.current) {
            stopActiveAiAudioPlayback(true);
          }
          animFrameRef.current = requestAnimationFrame(updateMeter);
        };
        animFrameRef.current = requestAnimationFrame(updateMeter);
      }

      const SpeechRec =
        (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const recognition = new SpeechRec();
          recognition.lang = 'fa-IR';
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.onresult = (event: any) => {
            let interim = '';
            let finalChunk = '';
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const transcriptPiece = event.results[i][0]?.transcript ?? '';
              if (event.results[i].isFinal) {
                finalChunk += transcriptPiece + ' ';
              } else {
                interim += transcriptPiece;
              }
            }
            if (interim) {
              setInterimSpeechText(interim);
              if (activePlaybackSourceRef.current) {
                stopActiveAiAudioPlayback(true);
              }
            }
            if (finalChunk.trim()) {
              setInterimSpeechText('');
              setSpokenDraft((prev) => (prev ? `${prev} ${finalChunk.trim()}` : finalChunk.trim()));
            }
          };
          recognition.start();
          speechRecognitionRef.current = recognition;
        } catch {
          // SpeechRecognition is optional enhancement over AudioWorklet capture
        }
      }

      return true;
    } catch {
      setMicPermission('denied');
      setErrorBanner(
        'دسترسی به میکروفن توسط مرورگر یا سیستم‌عامل رد شد. لطفاً مجوز میکروفن را در نوار آدرس مرورگر فعال کنید یا جمله خود را ارسال نمایید.',
      );
      return false;
    }
  }, [appendPcmFrame, stopActiveAiAudioPlayback]);

  const handleStartLiveVoiceCall = async () => {
    setErrorBanner(null);
    setElapsedSeconds(0);
    callStartedAtMsRef.current = Date.now();
    await startMicrophoneStreamAndMonitor();

    setVoiceState('connecting');
    try {
      const created = await startV1CustomerPortalVoiceSession(callerOptions, {
        conversationId: activeConversationId,
        connectionMode: 'live_webrtc',
      });
      onSessionUpdated(created);

      try {
        const tokenPayload = await requestV1PortalVoiceLiveToken(created.id, callerOptions);
        setLiveTokenInfo(tokenPayload);
      } catch {
        // Non-blocking fallback if ephemeral token endpoint unavailable
      }

      setVoiceState('connected');

      const openingTurn = created.transcript[created.transcript.length - 1];
      if (created.audioOutputBase64Wav || openingTurn?.text) {
        await playAiWavResponse(created.audioOutputBase64Wav, openingTurn?.text ?? '');
      } else {
        setVoiceState('listening');
      }
    } catch (err) {
      callStartedAtMsRef.current = null;
      setVoiceState('disconnected');
      setErrorBanner(
        err instanceof Error ? err.message : 'خطا در برقراری نشست صوتی زنده با سرور.',
      );
    }
  };

  const handleSendVoiceUtterance = useCallback(
    async (e?: FormEvent, overrideText?: string) => {
      if (e) e.preventDefault();
      if (!activeSession || activeSession.status !== 'active') return;

      const textToSend = (overrideText ?? spokenDraft ?? interimSpeechText).trim();
      if (!textToSend && capturedSamplesRef.current.length === 0) return;

      const interruptedPrev = wasInterrupted || voiceState === 'speaking';
      if (voiceState === 'speaking') {
        stopActiveAiAudioPlayback(true);
      }

      setSpokenDraft('');
      setInterimSpeechText('');
      setWasInterrupted(false);
      lastSpeechDetectedAtRef.current = 0;
      setVoiceState('processing');
      setErrorBanner(null);

      try {
        let audioBase64: string | undefined;
        if (capturedSamplesRef.current.length > 0) {
          const merged = concatFloat32Chunks(capturedSamplesRef.current);
          audioBase64 = encodePcm16SamplesToWavBase64(merged, 16000);
          capturedSamplesRef.current = [];
          setCapturedSampleCount(0);
        }

        const res = await sendV1CustomerPortalVoiceTurn(
          {
            sessionId: activeSession.id,
            spokenText: textToSend,
            audioBase64,
            audioMimeType: audioBase64 ? 'audio/wav' : undefined,
            interrupted: interruptedPrev,
          },
          callerOptions,
        );

        onSessionUpdated(res.session);
        const lastAiEntry = [...res.session.transcript]
          .reverse()
          .find((entry) => entry.speaker === 'ai_voice');
        await playAiWavResponse(
          res.audioOutputBase64Wav ?? lastAiEntry?.audioBase64Wav,
          res.aiTurn?.responseText ?? lastAiEntry?.text ?? '',
        );
      } catch (err) {
        setVoiceState('disconnected');
        setErrorBanner(
          err instanceof Error ? err.message : 'خطا در ارسال و پردازش نوبت صوتی.',
        );
      }
    },
    [
      activeSession,
      callerOptions,
      interimSpeechText,
      onSessionUpdated,
      playAiWavResponse,
      spokenDraft,
      stopActiveAiAudioPlayback,
      voiceState,
      wasInterrupted,
    ],
  );

  useEffect(() => {
    if (!vadAutoSend || voiceState !== 'listening') return;
    const interval = window.setInterval(() => {
      if (
        vadAutoSendRef.current &&
        capturedSamplesRef.current.length > 0 &&
        lastSpeechDetectedAtRef.current > 0 &&
        Date.now() - lastSpeechDetectedAtRef.current > 1400
      ) {
        void handleSendVoiceUtterance();
      }
    }, 350);
    return () => window.clearInterval(interval);
  }, [vadAutoSend, voiceState, handleSendVoiceUtterance]);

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
    teardownMicrophoneAndAudio();
    callStartedAtMsRef.current = null;
    if (activeSession && activeSession.status === 'active') {
      try {
        const res = await sendV1CustomerPortalVoiceTurn(
          {
            sessionId: activeSession.id,
            endSession: true,
          },
          callerOptions,
        );
        onSessionUpdated(res.session);
      } catch {
        // Ensure local teardown completes even if network call fails
      }
    }
    setVoiceState('ended');
  };

  const formattedDuration = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60,
  ).padStart(2, '0')}`;

  const isCallActive =
    activeSession?.status === 'active' &&
    voiceState !== 'idle' &&
    voiceState !== 'ended';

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
              className="px-6 py-3 min-h-[44px] rounded-2xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-xs transition-colors cursor-pointer flex items-center gap-2 shadow-sm"
            >
              <Mic className="w-4 h-4" />
              <span>شروع مکالمه صوتی</span>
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
                  const next = !speakerEnabled;
                  setSpeakerEnabled(next);
                  if (!next) stopActiveAiAudioPlayback(false);
                }}
                className="px-3.5 py-2.5 min-h-[44px] rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 hover:text-slate-900 transition-colors cursor-pointer flex items-center gap-1.5"
              >
                {speakerEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
                <span>{speakerEnabled ? 'خروجی صوتی فعال' : 'خروجی صوتی خاموش'}</span>
              </button>

              <button
                type="button"
                data-testid="voice-vad-toggle-btn"
                onClick={() => setVadAutoSend((v) => !v)}
                className={`px-3 py-2.5 min-h-[44px] rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                  vadAutoSend
                    ? 'bg-teal-50 border-teal-300 text-[#0F766E]'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                {vadAutoSend ? 'ارسال خودکار با سکوت: روشن' : 'ارسال دستی / سکوت: خاموش'}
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

            {capturedSampleCount > 0 ? (
              <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 tabular-nums">
                <span>
                  صوت دریافتی میکروفن آماده ارسال ({(capturedSampleCount / 16000).toFixed(1)} ثانیه، ۱۶kHz PCM)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    capturedSamplesRef.current = [];
                    setCapturedSampleCount(0);
                  }}
                  className="text-emerald-700 font-medium hover:underline cursor-pointer"
                >
                  پاک کردن بافر صوتی
                </button>
              </div>
            ) : null}
            <form
              onSubmit={(e) => void handleSendVoiceUtterance(e)}
              className="flex items-center gap-2 bg-white border border-slate-200 rounded-2xl p-2 shadow-xs"
            >
              <input
                type="text"
                data-testid="live-voice-utterance-input"
                value={spokenDraft || interimSpeechText}
                onChange={(e) => {
                  setInterimSpeechText('');
                  setSpokenDraft(e.target.value);
                }}
                placeholder="جمله صوتی شما (یا تایپ مستقیم برای ارسال در مکالمه زنده)..."
                className="flex-1 bg-transparent px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                data-testid="live-voice-send-turn-btn"
                disabled={
                  voiceState === 'processing' ||
                  !(
                    spokenDraft.trim() ||
                    interimSpeechText.trim() ||
                    capturedSampleCount > 0
                  )
                }
                className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>ارسال نوبت صوتی</span>
              </button>
            </form>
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
