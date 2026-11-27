export interface GeminiLiveFunctionCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface GeminiLiveTurnTranscript {
  readonly inputText: string;
  readonly outputText: string;
  readonly knowledgeQuery: string;
}

/** Content-free browser telemetry for the Live PCM output path. */
export interface GeminiLiveAudioDiagnostics {
  readonly serverContentMessages: number;
  readonly outputTranscriptionEvents: number;
  readonly turnCompleteEvents: number;
  readonly modelTurnMessages: number;
  readonly modelTurnParts: number;
  readonly audioPartsReceived: number;
  readonly unsupportedAudioParts: number;
  readonly audioBytesReceived: number;
  readonly decodedSamples: number;
  readonly shortAudioParts: number;
  readonly silentAudioParts: number;
  readonly scheduledBuffers: number;
  readonly playbackErrors: number;
  readonly lastSampleRateHz: number | null;
  readonly lastPcmPeak: number;
  readonly lastPcmRms: number;
  readonly outputGraphPeak: number;
  readonly outputGraphRms: number;
  readonly audioContextState: AudioContextState;
  readonly audioContextSampleRateHz: number;
  readonly outputGraphConnected: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface GeminiLiveBrowserCallbacks {
  readonly onReady?: () => void;
  readonly onInputTranscript?: (text: string) => void;
  readonly onOutputTranscript?: (text: string) => void;
  readonly onAudioActivity?: (speaking: boolean) => void;
  readonly onAudioDiagnostics?: (diagnostics: GeminiLiveAudioDiagnostics) => void;
  readonly onTurnComplete?: (turn: GeminiLiveTurnTranscript) => void;
  readonly onError?: (message: string) => void;
  readonly onClosed?: (code: number, reason: string) => void;
  readonly onReconnect?: () => void;
  readonly onSessionResumption?: (handle: string) => void;
  readonly onFunctionCall: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
}

export interface GeminiLiveBrowserSessionOptions {
  readonly token: string;
  readonly model: string;
  readonly endpoint: string;
  readonly audioContext: AudioContext;
  readonly callbacks: GeminiLiveBrowserCallbacks;
  readonly outputSampleRateHz?: number;
  readonly renewEphemeralToken?: () => Promise<string>;
  readonly WebSocketImpl?: typeof WebSocket;
}

/**
 * Decide what a speaker-control gesture means from both the user's preference
 * and the real WebAudio state. A suspended context must be resumed, not toggled
 * off merely because the speaker preference was already enabled.
 */
export type VoiceSpeakerToggleAction =
  | 'disable'
  | 'enable'
  | 'resume'
  | 'enable-and-resume'
  | 'restart';

export function resolveVoiceSpeakerToggleAction(
  speakerEnabled: boolean,
  audioContextState: AudioContextState | 'unavailable' | 'interrupted',
): VoiceSpeakerToggleAction {
  if (audioContextState === 'closed' || audioContextState === 'unavailable') {
    return 'restart';
  }
  if (speakerEnabled) {
    return audioContextState === 'running' ? 'disable' : 'resume';
  }
  return audioContextState === 'running' ? 'enable' : 'enable-and-resume';
}

function mergeTranscript(current: string, incoming: string): string {
  const next = incoming.trim();
  if (!next) return current;
  if (!current) return next;
  if (next.startsWith(current)) return next;
  if (current.endsWith(next)) return current;
  return `${current} ${next}`.trim();
}

export function encodePcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(i * 2, int16, true);
  }
  let binary = '';
  const block = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += block) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + block)));
  }
  return btoa(binary);
}

export function decodePcm16Base64(base64: string): Float32Array {
  const binary = atob(base64);
  const usableLength = binary.length - (binary.length % 2);
  const pcm = new Float32Array(usableLength / 2);
  for (let i = 0; i < pcm.length; i += 1) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    let sample = (hi << 8) | lo;
    if (sample >= 0x8000) sample -= 0x10000;
    pcm[i] = sample < 0 ? sample / 32768 : sample / 32767;
  }
  return pcm;
}

export class GeminiLiveBrowserSession {
  private readonly options: GeminiLiveBrowserSessionOptions;
  private readonly outputRate: number;
  private socket: WebSocket | null = null;
  private setupComplete = false;
  private closed = false;
  private disposed = false;
  private resumptionPending = false;
  private resumptionInProgress = false;
  private speakerEnabled = true;
  private token: string;
  private sessionResumptionHandle: string | null = null;
  private goAwayTimer: ReturnType<typeof setTimeout> | null = null;
  private nextPlaybackTime = 0;
  private turnHadPlayableAudio = false;
  private readonly playbackSources = new Set<AudioBufferSourceNode>();
  private outputGainNode: GainNode | null = null;
  private outputAnalyserNode: AnalyserNode | null = null;
  private outputMeterFrameId: number | null = null;
  private outputMeterSamples: Float32Array<ArrayBuffer> | null = null;
  private outputMeterFrameCount = 0;
  private turnDiagnosticsCompleted = false;
  private readonly audioDiagnostics = {
    serverContentMessages: 0,
    outputTranscriptionEvents: 0,
    turnCompleteEvents: 0,
    modelTurnMessages: 0,
    modelTurnParts: 0,
    audioPartsReceived: 0,
    unsupportedAudioParts: 0,
    audioBytesReceived: 0,
    decodedSamples: 0,
    shortAudioParts: 0,
    silentAudioParts: 0,
    scheduledBuffers: 0,
    playbackErrors: 0,
    lastSampleRateHz: null as number | null,
    lastPcmPeak: 0,
    lastPcmRms: 0,
    outputGraphPeak: 0,
    outputGraphRms: 0,
  };
  private inputTranscript = '';
  private outputTranscript = '';
  private lastKnowledgeQuery = '';
  private pendingTurnTimer: ReturnType<typeof setTimeout> | null = null;
  private setupResolve: (() => void) | null = null;
  private setupReject: ((error: Error) => void) | null = null;

  constructor(options: GeminiLiveBrowserSessionOptions) {
    this.options = options;
    this.token = options.token;
    this.outputRate = options.outputSampleRateHz ?? 24_000;
  }

  public get ready(): boolean {
    return this.setupComplete && this.socket?.readyState === 1 && !this.closed;
  }

  public async connect(timeoutMs = 12_000): Promise<void> {
    if (this.disposed) throw new Error('نشست صوتی توسط مشتری پایان داده شده است.');
    if (!this.token.trim()) throw new Error('توکن موقت Gemini Live دریافت نشده است.');
    this.closed = false;
    this.setupComplete = false;
    const previousSocket = this.socket;
    this.socket = null;
    if (previousSocket && previousSocket.readyState < 2) {
      previousSocket.close(1000, 'reconnecting Gemini Live session');
    }
    let liveEndpoint: URL;
    try {
      liveEndpoint = new URL(this.options.endpoint);
    } catch {
      throw new Error('نشانی WebSocket برای Gemini Live معتبر نیست.');
    }
    if (
      liveEndpoint.protocol !== 'wss:' ||
      liveEndpoint.hostname !== 'generativelanguage.googleapis.com' ||
      liveEndpoint.pathname !==
        '/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained' ||
      liveEndpoint.search.length > 0 ||
      liveEndpoint.hash.length > 0
    ) {
      throw new Error('نسخه یا میزبان WebSocket برای توکن موقت Gemini Live معتبر نیست؛ اتصال باید از پروتکل v1alpha استفاده کند.');
    }
    const WebSocketClass = this.options.WebSocketImpl ?? globalThis.WebSocket;
    if (!WebSocketClass) throw new Error('این مرورگر از WebSocket پشتیبانی نمی‌کند.');

    const url = liveEndpoint;
    url.searchParams.set('access_token', this.token);
    const socket = new WebSocketClass(url.toString());
    this.socket = socket;
    socket.binaryType = 'arraybuffer';

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close(1000, 'setup timeout');
        reject(new Error('مهلت برقراری اتصال Gemini Live تمام شد.'));
      }, timeoutMs);
      this.setupResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.setupResolve = null;
        this.setupReject = null;
        resolve();
      };
      this.setupReject = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.setupResolve = null;
        this.setupReject = null;
        reject(error);
      };

      socket.onopen = () => {
        // System instruction, tools, audio modalities and speech configuration
        // are locked into the one-use token and generated by the server SDK.
        // Session resumption remains client-controlled for reconnects.
        socket.send(
          JSON.stringify({
            setup: {
              model: `models/${this.options.model}`,
              generationConfig: {
                responseModalities: ['AUDIO'],
                // Live ephemeral-token deployments have reported that speechConfig
                // supplied only at token creation can be ignored by the runtime.
                // Send the same server-approved voice config in the initial setup.
                speechConfig: {
                  languageCode: 'fa-IR',
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: 'Aoede' },
                  },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              sessionResumption: this.sessionResumptionHandle
                ? { handle: this.sessionResumptionHandle }
                : {},
            },
          }),
        );
      };

      socket.onmessage = (event) => {
        if (this.socket !== socket) return;
        void this.handleMessage(event.data);
      };
      socket.onerror = () => {
        if (this.socket !== socket) return;
        const error = new Error('ارتباط WebSocket با Gemini Live برقرار نشد.');
        this.setupReject?.(error);
        this.options.callbacks.onError?.(error.message);
      };
      socket.onclose = (event) => {
        if (this.socket !== socket) return;
        this.closed = true;
        this.setupReject?.(new Error(`اتصال Gemini Live بسته شد (کد ${event.code}).`));
        if (!this.resumptionPending) {
          this.options.callbacks.onClosed?.(event.code, event.reason);
        }
      };
    });
  }

  public sendAudio(samples16k: Float32Array): void {
    if (!this.ready || samples16k.length === 0) return;
    const data = encodePcm16Base64(samples16k);
    this.socket!.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data,
            mimeType: 'audio/pcm;rate=16000',
          },
        },
      }),
    );
  }

  public endAudioStream(): void {
    if (!this.ready) return;
    this.socket!.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
  }

  public setSpeakerEnabled(enabled: boolean): void {
    this.speakerEnabled = enabled;
    if (!enabled) this.stopPlayback();
  }

  public interrupt(): void {
    if (this.ready) {
      this.socket!.send(JSON.stringify({ realtimeInput: { activityStart: {} } }));
    }
    this.stopPlayback();
  }

  private reportAudioDiagnostics(): void {
    const context = this.options.audioContext;
    this.options.callbacks.onAudioDiagnostics?.({
      ...this.audioDiagnostics,
      audioContextState: context.state,
      audioContextSampleRateHz: context.sampleRate,
      outputGraphConnected: this.outputAnalyserNode !== null,
    });
  }

  private resetTurnAudioDiagnostics(): void {
    Object.assign(this.audioDiagnostics, {
      serverContentMessages: 0,
      outputTranscriptionEvents: 0,
      turnCompleteEvents: 0,
      modelTurnMessages: 0,
      modelTurnParts: 0,
      audioPartsReceived: 0,
      unsupportedAudioParts: 0,
      audioBytesReceived: 0,
      decodedSamples: 0,
      shortAudioParts: 0,
      silentAudioParts: 0,
      scheduledBuffers: 0,
      playbackErrors: 0,
      lastSampleRateHz: null,
      lastPcmPeak: 0,
      lastPcmRms: 0,
      outputGraphPeak: 0,
      outputGraphRms: 0,
    });
  }

  /** A unity-gain master bus allows us to measure the signal reaching the output graph. */
  private ensureOutputBus(): AudioNode {
    if (this.outputGainNode) return this.outputGainNode;
    const context = this.options.audioContext;
    if (typeof context.createGain !== 'function' || typeof context.createAnalyser !== 'function') {
      return context.destination;
    }
    const gain = context.createGain();
    const analyser = context.createAnalyser();
    gain.gain.value = 1;
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0;
    gain.connect(analyser);
    analyser.connect(context.destination);
    this.outputGainNode = gain;
    this.outputAnalyserNode = analyser;
    this.outputMeterSamples = new Float32Array(analyser.fftSize);
    return gain;
  }

  private startOutputMeter(): void {
    const analyser = this.outputAnalyserNode;
    if (
      !analyser ||
      !this.outputMeterSamples ||
      this.outputMeterFrameId !== null ||
      typeof globalThis.requestAnimationFrame !== 'function'
    ) return;

    const measure = () => {
      if (this.disposed || this.playbackSources.size === 0) {
        this.outputMeterFrameId = null;
        this.reportAudioDiagnostics();
        return;
      }
      try {
        const samples = this.outputMeterSamples!;
        analyser.getFloatTimeDomainData(samples);
        let peak = 0;
        let sumSquares = 0;
        for (let index = 0; index < samples.length; index += 1) {
          const sample = samples[index] ?? 0;
          peak = Math.max(peak, Math.abs(sample));
          sumSquares += sample * sample;
        }
        this.audioDiagnostics.outputGraphPeak = Math.max(this.audioDiagnostics.outputGraphPeak, peak);
        this.audioDiagnostics.outputGraphRms = Math.sqrt(sumSquares / Math.max(1, samples.length));
        this.outputMeterFrameCount += 1;
        if (this.outputMeterFrameCount % 8 === 0) this.reportAudioDiagnostics();
      } catch {
        // Diagnostic sampling must never interrupt playback.
      }
      this.outputMeterFrameId = globalThis.requestAnimationFrame(measure);
    };
    this.outputMeterFrameId = globalThis.requestAnimationFrame(measure);
  }

  private stopOutputMeter(): void {
    if (this.outputMeterFrameId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(this.outputMeterFrameId);
    }
    this.outputMeterFrameId = null;
  }

  public stopPlayback(): void {
    this.stopOutputMeter();
    for (const source of this.playbackSources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.playbackSources.clear();
    this.nextPlaybackTime = this.options.audioContext.currentTime;
    this.options.callbacks.onAudioActivity?.(false);
  }

  public close(): void {
    this.disposed = true;
    if (this.pendingTurnTimer) clearTimeout(this.pendingTurnTimer);
    if (this.goAwayTimer) clearTimeout(this.goAwayTimer);
    this.pendingTurnTimer = null;
    this.goAwayTimer = null;
    this.stopPlayback();
    this.closed = true;
    this.setupComplete = false;
    this.resumptionPending = false;
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < 2) socket.close(1000, 'customer ended voice session');
  }

  public async resume(): Promise<void> {
    if (this.disposed) return;
    if (this.resumptionInProgress) return;
    if (!this.sessionResumptionHandle) {
      throw new Error('Gemini Live has not provided a resumable session handle.');
    }

    this.resumptionInProgress = true;
    this.resumptionPending = true;
    this.options.callbacks.onReconnect?.();
    try {
      if (this.options.renewEphemeralToken) {
        const renewedToken = await this.options.renewEphemeralToken();
        if (!renewedToken.trim()) {
          throw new Error('صدور توکن جدید برای ادامه‌ی تماس Gemini Live ناموفق بود.');
        }
        this.token = renewedToken;
      }
      await this.connect();
      this.resumptionPending = false;
    } finally {
      this.resumptionInProgress = false;
    }
  }

  private async handleFunctionCalls(message: Record<string, unknown>): Promise<void> {
    const calls = Array.isArray(message.functionCalls) ? message.functionCalls : [];
    for (const rawCall of calls) {
      if (!rawCall || typeof rawCall !== 'object') continue;
      const call = rawCall as Record<string, unknown>;
      const id = typeof call.id === 'string' ? call.id : '';
      const name = typeof call.name === 'string' ? call.name : '';
      const args =
        call.args && typeof call.args === 'object' && !Array.isArray(call.args)
          ? (call.args as Record<string, unknown>)
          : {};
      if (!id || !name) continue;
      if (name === 'search_tenant_knowledge' && typeof args.query === 'string' && args.query.trim()) {
        this.lastKnowledgeQuery = args.query.trim();
      }

      let response: unknown;
      try {
        response = await this.options.callbacks.onFunctionCall(name, args);
      } catch (error) {
        response = {
          status: 'error',
          retryable: true,
          message: error instanceof Error ? error.message : 'جست‌وجوی پایگاه دانش ناموفق بود.',
          matches: [],
        };
      }
      if (this.disposed || this.socket?.readyState !== 1) return;
      this.socket.send(
        JSON.stringify({
          toolResponse: {
            functionResponses: [
              {
                id,
                name,
                response:
                  response && typeof response === 'object'
                    ? response
                    : { result: response ?? null },
              },
            ],
          },
        }),
      );
    }
  }

  private async scheduleAudio(base64Pcm: string, mimeType?: string): Promise<void> {
    if (this.disposed || !this.speakerEnabled || !base64Pcm) return;
    const context = this.options.audioContext;
    this.audioDiagnostics.audioPartsReceived += 1;
    this.audioDiagnostics.audioBytesReceived += Math.floor((base64Pcm.length * 3) / 4);

    try {
      // Mobile browsers can suspend WebAudio after a permission sheet, app
      // switch, screen lock, or OS audio-route change. Recover before scheduling.
      if (context.state !== 'running') {
        await context.resume();
      }
      if (context.state !== 'running') {
        throw new Error('AudioContext پس از دریافت پاسخ صوتی فعال نیست؛ خروجی صدا در مرورگر تعلیق شده است.');
      }
      if (this.disposed || !this.speakerEnabled) return;

      const rateMatch = typeof mimeType === 'string'
        ? /(?:^|;)\s*rate=(\d+)/i.exec(mimeType)
        : null;
      const parsedRate = rateMatch ? Number(rateMatch[1]) : this.outputRate;
      const sampleRate = Number.isFinite(parsedRate) && parsedRate >= 8_000 && parsedRate <= 96_000
        ? parsedRate
        : this.outputRate;
      const samples = decodePcm16Base64(base64Pcm);
      this.audioDiagnostics.decodedSamples += samples.length;
      this.audioDiagnostics.lastSampleRateHz = sampleRate;

      // Ignore sub-millisecond/partial frames and all-zero PCM. Some Live
      // sessions emit a tiny leading frame before the actual audio begins.
      if (samples.length < 24) {
        this.audioDiagnostics.shortAudioParts += 1;
        this.reportAudioDiagnostics();
        return;
      }
      let peak = 0;
      let sumSquares = 0;
      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index] ?? 0;
        peak = Math.max(peak, Math.abs(sample));
        sumSquares += sample * sample;
      }
      const rms = Math.sqrt(sumSquares / Math.max(1, samples.length));
      this.audioDiagnostics.lastPcmPeak = peak;
      this.audioDiagnostics.lastPcmRms = rms;
      if (peak <= 0) {
        this.audioDiagnostics.silentAudioParts += 1;
        this.reportAudioDiagnostics();
        return;
      }

      const buffer = context.createBuffer(1, samples.length, sampleRate);
      buffer.getChannelData(0).set(samples);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.ensureOutputBus());
      const startAt = Math.max(context.currentTime + 0.035, this.nextPlaybackTime);
      this.nextPlaybackTime = startAt + buffer.duration;
      this.playbackSources.add(source);
      source.onended = () => {
        this.playbackSources.delete(source);
        try {
          source.disconnect();
        } catch {
          // Ignore already disconnected audio nodes.
        }
        if (this.playbackSources.size === 0) {
          this.options.callbacks.onAudioActivity?.(false);
        }
      };
      source.start(startAt);
      this.audioDiagnostics.scheduledBuffers += 1;
      this.turnHadPlayableAudio = true;
      this.startOutputMeter();
      this.reportAudioDiagnostics();
      this.options.callbacks.onAudioActivity?.(true);
    } catch (error) {
      this.audioDiagnostics.playbackErrors += 1;
      this.reportAudioDiagnostics();
      this.nextPlaybackTime = context.currentTime;
      this.options.callbacks.onError?.(
        error instanceof Error
          ? `پخش صدای Gemini ناموفق بود: ${error.message}`
          : 'پخش صدای Gemini در مرورگر ناموفق بود.',
      );
    }
  }

  private queueTurnComplete(): void {
    if (this.disposed) return;
    if (this.pendingTurnTimer) clearTimeout(this.pendingTurnTimer);
    // Transcription events may arrive immediately after the last audio chunk.
    this.pendingTurnTimer = setTimeout(() => {
      this.pendingTurnTimer = null;
      if (this.disposed) return;
      const turn: GeminiLiveTurnTranscript = {
        inputText: this.inputTranscript.trim(),
        outputText: this.outputTranscript.trim(),
        knowledgeQuery: this.lastKnowledgeQuery.trim(),
      };
      this.inputTranscript = '';
      this.outputTranscript = '';
      this.lastKnowledgeQuery = '';
      this.reportAudioDiagnostics();
      if (turn.outputText && this.speakerEnabled && !this.turnHadPlayableAudio) {
        const diagnostics = this.audioDiagnostics;
        const summary =
          `PCM frames=${diagnostics.audioPartsReceived}, decoded samples=${diagnostics.decodedSamples}, ` +
          `scheduled buffers=${diagnostics.scheduledBuffers}, silent frames=${diagnostics.silentAudioParts}, ` +
          `short frames=${diagnostics.shortAudioParts}, unsupported audio MIME parts=${diagnostics.unsupportedAudioParts}, ` +
          `playback errors=${diagnostics.playbackErrors}, AudioContext=${this.options.audioContext.state}.`;
        const cause = diagnostics.audioPartsReceived === 0 && diagnostics.unsupportedAudioParts > 0
          ? 'مدل داده صوتی فرستاد، اما MIME آن audio/pcm نبود و پخش‌کننده آن را قبول نکرد.'
          : diagnostics.audioPartsReceived === 0
            ? 'هیچ فریم PCM از مدل دریافت نشد؛ مشکل قبل از پخش و در خروجی مدل یا پیام دریافتی است.'
            : diagnostics.shortAudioParts > 0 && diagnostics.scheduledBuffers === 0
              ? 'فریم PCM دریافت شد، اما داده‌ها کوتاه‌تر از حداقل قابل‌پخش بودند.'
              : diagnostics.decodedSamples === 0
                ? 'فریم صوتی رسید، اما داده PCM قابل رمزگشایی نبود.'
                : diagnostics.silentAudioParts > 0 && diagnostics.scheduledBuffers === 0
                  ? 'فریم‌های PCM دریافت شدند، اما نمونه‌های آن‌ها کاملاً صفر بودند.'
                  : diagnostics.playbackErrors > 0
                    ? 'داده PCM دریافت شد، اما ساخت یا زمان‌بندی مسیر پخش خطا داد.'
                    : 'داده PCM دریافت شد، اما هیچ بافر پخشی زمان‌بندی نشد.';
        this.options.callbacks.onError?.(`پاسخ متنی دریافت شد اما صدا پخش نشد. ${cause} ${summary}`);
      }
      this.turnHadPlayableAudio = false;
      if (turn.inputText || turn.outputText) this.options.callbacks.onTurnComplete?.(turn);
      // Keep the completed turn's diagnostics visible until the next actual
      // assistant output arrives. Resetting here caused the UI to show zeros
      // immediately after a failed audio turn.
      this.turnDiagnosticsCompleted = true;
    }, 180);
  }

  private async handleMessage(raw: unknown): Promise<void> {
    if (this.disposed) return;
    let message: Record<string, unknown>;
    try {
      const text =
        typeof raw === 'string'
          ? raw
          : raw instanceof Blob
            ? await raw.text()
            : raw instanceof ArrayBuffer
              ? new TextDecoder().decode(raw)
              : '';
      if (!text) return;
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      this.options.callbacks.onError?.('پاسخ دریافتی از Gemini Live قابل‌خواندن نبود.');
      return;
    }

    if (message.setupComplete) {
      this.setupComplete = true;
      this.resumptionPending = false;
      this.setupResolve?.();
      this.options.callbacks.onReady?.();
    }

    if (message.error && typeof message.error === 'object') {
      const detail = message.error as Record<string, unknown>;
      const error = new Error(
        typeof detail.message === 'string' ? detail.message : 'Gemini Live خطای اتصال برگرداند.',
      );
      this.setupReject?.(error);
      this.options.callbacks.onError?.(error.message);
    }

    const serverContent =
      message.serverContent && typeof message.serverContent === 'object'
        ? (message.serverContent as Record<string, unknown>)
        : null;

    const inputTranscription =
      (message.inputTranscription && typeof message.inputTranscription === 'object'
        ? (message.inputTranscription as Record<string, unknown>)
        : null) ??
      (serverContent?.inputTranscription && typeof serverContent.inputTranscription === 'object'
        ? (serverContent.inputTranscription as Record<string, unknown>)
        : null);
    if (typeof inputTranscription?.text === 'string') {
      this.inputTranscript = mergeTranscript(this.inputTranscript, inputTranscription.text);
      this.options.callbacks.onInputTranscript?.(this.inputTranscript);
    }

    const outputTranscription =
      (message.outputTranscription && typeof message.outputTranscription === 'object'
        ? (message.outputTranscription as Record<string, unknown>)
        : null) ??
      (serverContent?.outputTranscription && typeof serverContent.outputTranscription === 'object'
        ? (serverContent.outputTranscription as Record<string, unknown>)
        : null);
    if (typeof outputTranscription?.text === 'string') {
      if (this.turnDiagnosticsCompleted) {
        this.resetTurnAudioDiagnostics();
        this.turnDiagnosticsCompleted = false;
      }
      this.audioDiagnostics.outputTranscriptionEvents += 1;
      this.outputTranscript = mergeTranscript(this.outputTranscript, outputTranscription.text);
      this.options.callbacks.onOutputTranscript?.(this.outputTranscript);
    }

    if (serverContent) {
      if (this.turnDiagnosticsCompleted && serverContent.modelTurn) {
        this.resetTurnAudioDiagnostics();
        this.turnDiagnosticsCompleted = false;
      }
      this.audioDiagnostics.serverContentMessages += 1;
      if (serverContent.interrupted === true) this.stopPlayback();
      const modelTurn =
        serverContent.modelTurn && typeof serverContent.modelTurn === 'object'
          ? (serverContent.modelTurn as Record<string, unknown>)
          : null;
      const parts = Array.isArray(modelTurn?.parts) ? modelTurn!.parts as unknown[] : [];
      if (modelTurn) this.audioDiagnostics.modelTurnMessages += 1;
      this.audioDiagnostics.modelTurnParts += parts.length;
      for (const rawPart of parts) {
        if (!rawPart || typeof rawPart !== 'object') continue;
        const part = rawPart as Record<string, unknown>;
        const inlineData =
          part.inlineData && typeof part.inlineData === 'object'
            ? (part.inlineData as Record<string, unknown>)
            : null;
        if (typeof inlineData?.data === 'string') {
          const normalizedMimeType = typeof inlineData.mimeType === 'string'
            ? inlineData.mimeType.trim().toLowerCase()
            : '';
          if (!normalizedMimeType || normalizedMimeType.startsWith('audio/pcm')) {
            await this.scheduleAudio(
              inlineData.data,
              typeof inlineData.mimeType === 'string' ? inlineData.mimeType : undefined,
            );
          } else if (normalizedMimeType.startsWith('audio/')) {
            this.audioDiagnostics.unsupportedAudioParts += 1;
          }
        }
        const functionCall =
          part.functionCall && typeof part.functionCall === 'object'
            ? (part.functionCall as Record<string, unknown>)
            : null;
        if (functionCall) {
          await this.handleFunctionCalls({ functionCalls: [functionCall] });
        }
      }
      if (serverContent.turnComplete === true) {
        this.audioDiagnostics.turnCompleteEvents += 1;
        this.queueTurnComplete();
      }
      this.reportAudioDiagnostics();
    }

    if (message.toolCall && typeof message.toolCall === 'object') {
      await this.handleFunctionCalls(message.toolCall as Record<string, unknown>);
    }

    if (
      message.sessionResumptionUpdate &&
      typeof message.sessionResumptionUpdate === 'object'
    ) {
      const update = message.sessionResumptionUpdate as Record<string, unknown>;
      const handle =
        update.newHandle ??
        (isRecord(update.resumableSession) ? update.resumableSession.newHandle : undefined) ??
        update.resumptionHandle;
      if (update.resumable === true && typeof handle === 'string') {
        this.sessionResumptionHandle = handle;
        this.options.callbacks.onSessionResumption?.(handle);
      }
    }

    if (message.goAway && isRecord(message.goAway)) {
      // onReconnect is emitted once by resume() when the reconnect attempt begins.
      // Emitting it here as well double-notifies the UI for a single GOAWAY cycle.
      if (this.goAwayTimer) clearTimeout(this.goAwayTimer);
      const rawTimeLeft = message.goAway.timeLeft;
      let timeLeftMs = 1_000;
      if (typeof rawTimeLeft === 'string') {
        const match = /^(\d+(?:\.\d+)?)(ms|s)?$/.exec(rawTimeLeft.trim());
        if (match) {
          const amount = Number(match[1]);
          timeLeftMs = match[2] === 'ms' ? amount : amount * 1_000;
        }
      } else if (typeof rawTimeLeft === 'number' && Number.isFinite(rawTimeLeft)) {
        timeLeftMs = Math.max(0, rawTimeLeft);
      }
      const reconnectDelay = Math.max(0, Math.min(60_000, timeLeftMs - 750));
      this.resumptionPending = true;
      this.goAwayTimer = setTimeout(() => {
        this.goAwayTimer = null;
        void this.resume().catch((error) => {
          this.resumptionPending = false;
          this.options.callbacks.onError?.(
            error instanceof Error ? error.message : 'ادامه‌ی امن نشست Gemini Live ناموفق بود.',
          );
          this.options.callbacks.onClosed?.(1006, 'Gemini Live session resumption failed');
        });
      }, reconnectDelay);
    }
  }
}
