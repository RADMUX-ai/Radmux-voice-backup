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

export interface GeminiLiveBrowserCallbacks {
  readonly onReady?: () => void;
  readonly onInputTranscript?: (text: string) => void;
  readonly onOutputTranscript?: (text: string) => void;
  readonly onAudioActivity?: (speaking: boolean) => void;
  readonly onTurnComplete?: (turn: GeminiLiveTurnTranscript) => void;
  readonly onError?: (message: string) => void;
  readonly onClosed?: (code: number, reason: string) => void;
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
  readonly WebSocketImpl?: typeof WebSocket;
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
  private speakerEnabled = true;
  private nextPlaybackTime = 0;
  private readonly playbackSources = new Set<AudioBufferSourceNode>();
  private inputTranscript = '';
  private outputTranscript = '';
  private lastKnowledgeQuery = '';
  private pendingTurnTimer: ReturnType<typeof setTimeout> | null = null;
  private setupResolve: (() => void) | null = null;
  private setupReject: ((error: Error) => void) | null = null;

  constructor(options: GeminiLiveBrowserSessionOptions) {
    this.options = options;
    this.outputRate = options.outputSampleRateHz ?? 24_000;
  }

  public get ready(): boolean {
    return this.setupComplete && this.socket?.readyState === 1 && !this.closed;
  }

  public async connect(timeoutMs = 12_000): Promise<void> {
    if (!this.options.token.trim()) throw new Error('توکن موقت Gemini Live دریافت نشده است.');
    if (!this.options.endpoint.startsWith('wss://')) {
      throw new Error('نشانی امن WebSocket برای Gemini Live معتبر نیست.');
    }
    const WebSocketClass = this.options.WebSocketImpl ?? globalThis.WebSocket;
    if (!WebSocketClass) throw new Error('این مرورگر از WebSocket پشتیبانی نمی‌کند.');

    const url = new URL(this.options.endpoint);
    url.searchParams.set('access_token', this.options.token);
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
        // System instruction, tools and toolConfig are locked into the one-use
        // token on the server. The client does not get to replace those fields.
        socket.send(
          JSON.stringify({
            setup: {
              model: `models/${this.options.model}`,
              generationConfig: {
                responseModalities: ['AUDIO'],
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              sessionResumption: {},
            },
          }),
        );
      };

      socket.onmessage = (event) => {
        void this.handleMessage(event.data);
      };
      socket.onerror = () => {
        const error = new Error('ارتباط WebSocket با Gemini Live برقرار نشد.');
        this.setupReject?.(error);
        this.options.callbacks.onError?.(error.message);
      };
      socket.onclose = (event) => {
        this.closed = true;
        this.setupReject?.(new Error(`اتصال Gemini Live بسته شد (کد ${event.code}).`));
        this.options.callbacks.onClosed?.(event.code, event.reason);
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

  public stopPlayback(): void {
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
    if (this.pendingTurnTimer) clearTimeout(this.pendingTurnTimer);
    this.pendingTurnTimer = null;
    this.stopPlayback();
    this.closed = true;
    this.setupComplete = false;
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < 2) socket.close(1000, 'customer ended voice session');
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
      if (this.socket?.readyState !== 1) return;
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

  private scheduleAudio(base64Pcm: string): void {
    if (!this.speakerEnabled || !base64Pcm || !this.options.callbacks.onAudioActivity) return;
    const context = this.options.audioContext;
    const samples = decodePcm16Base64(base64Pcm);
    if (samples.length === 0) return;
    const buffer = context.createBuffer(1, samples.length, this.outputRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const startAt = Math.max(context.currentTime + 0.035, this.nextPlaybackTime);
    this.nextPlaybackTime = startAt + buffer.duration;
    this.playbackSources.add(source);
    this.options.callbacks.onAudioActivity?.(true);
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
  }

  private queueTurnComplete(): void {
    if (this.pendingTurnTimer) clearTimeout(this.pendingTurnTimer);
    // Transcription events may arrive immediately after the last audio chunk.
    this.pendingTurnTimer = setTimeout(() => {
      this.pendingTurnTimer = null;
      const turn: GeminiLiveTurnTranscript = {
        inputText: this.inputTranscript.trim(),
        outputText: this.outputTranscript.trim(),
        knowledgeQuery: this.lastKnowledgeQuery.trim(),
      };
      this.inputTranscript = '';
      this.outputTranscript = '';
      this.lastKnowledgeQuery = '';
      if (turn.inputText || turn.outputText) this.options.callbacks.onTurnComplete?.(turn);
    }, 180);
  }

  private async handleMessage(raw: unknown): Promise<void> {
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

    const inputTranscription =
      message.inputTranscription && typeof message.inputTranscription === 'object'
        ? (message.inputTranscription as Record<string, unknown>)
        : null;
    if (typeof inputTranscription?.text === 'string') {
      this.inputTranscript = mergeTranscript(this.inputTranscript, inputTranscription.text);
      this.options.callbacks.onInputTranscript?.(this.inputTranscript);
    }

    const outputTranscription =
      message.outputTranscription && typeof message.outputTranscription === 'object'
        ? (message.outputTranscription as Record<string, unknown>)
        : null;
    if (typeof outputTranscription?.text === 'string') {
      this.outputTranscript = mergeTranscript(this.outputTranscript, outputTranscription.text);
      this.options.callbacks.onOutputTranscript?.(this.outputTranscript);
    }

    const serverContent =
      message.serverContent && typeof message.serverContent === 'object'
        ? (message.serverContent as Record<string, unknown>)
        : null;
    if (serverContent) {
      if (serverContent.interrupted === true) this.stopPlayback();
      const modelTurn =
        serverContent.modelTurn && typeof serverContent.modelTurn === 'object'
          ? (serverContent.modelTurn as Record<string, unknown>)
          : null;
      const parts = Array.isArray(modelTurn?.parts) ? modelTurn!.parts as unknown[] : [];
      for (const rawPart of parts) {
        if (!rawPart || typeof rawPart !== 'object') continue;
        const part = rawPart as Record<string, unknown>;
        const inlineData =
          part.inlineData && typeof part.inlineData === 'object'
            ? (part.inlineData as Record<string, unknown>)
            : null;
        if (
          typeof inlineData?.data === 'string' &&
          (typeof inlineData.mimeType !== 'string' || inlineData.mimeType.startsWith('audio/pcm'))
        ) {
          this.scheduleAudio(inlineData.data);
        }
        const functionCall =
          part.functionCall && typeof part.functionCall === 'object'
            ? (part.functionCall as Record<string, unknown>)
            : null;
        if (functionCall) {
          await this.handleFunctionCalls({ functionCalls: [functionCall] });
        }
      }
      if (serverContent.turnComplete === true) this.queueTurnComplete();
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
        update.resumableSession?.newHandle ??
        update.resumptionHandle;
      if (typeof handle === 'string') this.options.callbacks.onSessionResumption?.(handle);
    }

    if (message.goAway) {
      this.options.callbacks.onError?.('سرویس Gemini Live به‌زودی اتصال را می‌بندد؛ تماس باید دوباره متصل شود.');
    }
  }
}
