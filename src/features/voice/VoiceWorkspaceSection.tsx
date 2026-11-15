import { type FormEvent, useState } from 'react';
import {
  sendV1VoiceTurn,
  startV1VoiceSession,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import type {
  MicrophonePermissionState,
  OperatorNavKey,
  VoiceConnectionState,
  VoiceTranscriptSegment,
} from '../../types/workspace.ts';
import { getVoiceConnectionStateMeta } from '../../utils/workspace-domain.ts';

interface VoiceWorkspaceSectionProps {
  sampleTranscript: readonly VoiceTranscriptSegment[];
  idToken?: string | null;
  isSampleDataActive: boolean;
  isDevelopmentBuild: boolean;
  onEnableSampleData: () => void;
  onNavigate: (target: OperatorNavKey) => void;
}

const ALL_VOICE_STATES: readonly VoiceConnectionState[] = [
  'disconnected',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'reconnecting',
  'finished',
  'failed',
];

export function VoiceWorkspaceSection({
  sampleTranscript,
  idToken,
  isSampleDataActive,
  isDevelopmentBuild,
  onEnableSampleData,
  onNavigate,
}: VoiceWorkspaceSectionProps) {
  const [connectionState, setConnectionState] =
    useState<VoiceConnectionState>('disconnected');
  const [micPermission, setMicPermission] =
    useState<MicrophonePermissionState>('prompt');
  const [recordingConsentAccepted, setRecordingConsentAccepted] =
    useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [sessionAttemptBanner, setSessionAttemptBanner] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<V1VoiceSessionDto | null>(null);
  const [customerName, setCustomerName] = useState('مشتری تماس صوتی آراسب');
  const [spokenTextInput, setSpokenTextInput] = useState('');
  const [voiceBusy, setVoiceBusy] = useState(false);

  const stateMeta = getVoiceConnectionStateMeta(connectionState);

  const handleCheckMicrophonePermission = async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setMicPermission('unsupported');
      return;
    }

    setMicPermission('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) {
        track.stop();
      }
      setMicPermission('granted');
    } catch {
      setMicPermission('denied');
    }
  };

  const handleStartLiveVoiceSession = async () => {
    if (!recordingConsentAccepted) {
      setSessionAttemptBanner(
        'برای آغاز نشست صوتی، تایید رضایت‌نامه ثبت رونوشت و قوانین حریم خصوصی (Consent) الزامی است.',
      );
      return;
    }

    setVoiceBusy(true);
    setConnectionState('connecting');
    setSessionAttemptBanner(null);
    try {
      const created = await startV1VoiceSession(
        {
          customerName: customerName.trim() || 'مشتری تماس صوتی',
          direction: 'web_rtc',
        },
        idToken,
      );
      setActiveSession(created);
      setConnectionState('listening');
      setSessionAttemptBanner(created.diagnosticReasonFa);
    } catch (err) {
      setConnectionState('failed');
      setSessionAttemptBanner(
        err instanceof Error ? err.message : 'خطا در شروع نشست از مسیر POST /api/v1/voice/sessions',
      );
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleSendVoiceTurn = async (e: FormEvent, endSession = false) => {
    e.preventDefault();
    if (!activeSession) return;
    if (!endSession && !spokenTextInput.trim()) return;

    setVoiceBusy(true);
    setConnectionState('thinking');
    try {
      const res = await sendV1VoiceTurn(
        {
          sessionId: activeSession.id,
          spokenText: endSession ? 'پایان تماس' : spokenTextInput.trim(),
          endSession,
        },
        idToken,
      );
      setActiveSession(res.session);
      if (!endSession) setSpokenTextInput('');
      setConnectionState(
        res.session.status === 'completed' ? 'finished' : 'listening',
      );
    } catch (err) {
      setConnectionState('failed');
      setSessionAttemptBanner(
        err instanceof Error ? err.message : 'خطا در ثبت نوبت مکالمه صوتی',
      );
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleResetVoiceState = () => {
    setConnectionState('disconnected');
    setSessionAttemptBanner(null);
    setActiveSession(null);
  };

  return (
    <div className="space-y-5" data-testid="voice-workspace-section">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              فضای تماس صوتی (<bdi dir="ltr">Voice Workspace</bdi>)
            </h2>
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded border ${stateMeta.badgeClass}`}
            >
              {stateMeta.labelFa}
            </span>
            <span
              dir="ltr"
              className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-950"
            >
              STATUS: {activeSession?.implementationStatus ?? 'PARTIAL'} (Text-Relay)
            </span>
          </div>
          <p className="text-xs text-slate-600">
            متصل به <code dir="ltr">/api/v1/voice/sessions</code> و{' '}
            <code dir="ltr">/api/v1/voice/turns</code> (نشست و رونوشت واقعی در حالت Text-Relay؛ اتصال صوتی دوجانبه WebSocket / Ephemeral Token در این نسخه فعال نیست)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('tickets')}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            مشاهده تیکت‌های ارجاع صوتی
          </button>
        </div>
      </div>

      {/* Honest Implementation Boundary Banner */}
      <div
        role="status"
        data-testid="voice-implementation-honesty-banner"
        className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-1"
      >
        <p className="font-bold">
          وضعیت صادقانه پیاده‌سازی سرویس صوتی (PARTIAL — Text-Relay &amp; Transcript Only)
        </p>
        <p className="leading-relaxed">
          نشست‌های تماس و نوبت‌های گفتگو از طریق <code dir="ltr">/api/v1/voice/sessions</code> و{' '}
          <code dir="ltr">/api/v1/voice/turns</code> به صورت واقعی ذخیره و توسط موتور RAG پردازش می‌شوند، اما صدور{' '}
          <code dir="ltr">Ephemeral Token</code> و پخش استریم صوتی دوجانبه Gemini Live PCM WebSocket هنوز پیاده‌سازی نشده است.
        </p>
      </div>

      {sessionAttemptBanner ? (
        <div
          role="alert"
          data-testid="voice-session-honest-banner"
          className="rounded-lg border border-slate-300 bg-slate-50 p-4 text-xs sm:text-sm text-slate-900 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="space-y-1">
            <p className="font-bold">
              وضعیت نشست فعلی ({activeSession ? activeSession.connectionMode : 'پیام سرور'})
            </p>
            <p className="leading-relaxed">{sessionAttemptBanner}</p>
          </div>
          <button
            type="button"
            onClick={handleResetVoiceState}
            className="px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 shrink-0 cursor-pointer"
          >
            بازگشت به حالت آماده (Disconnected)
          </button>
        </div>
      ) : null}

      {/* Main Voice Console + Transcript & Escalation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left/Right Main Voice Control Console */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                کنسول نشست و مجوز میکروفون
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {stateMeta.descriptionFa}
              </p>
            </div>
            <div className="text-left font-mono text-xs text-slate-700 tabular-nums" dir="ltr">
              {activeSession ? `TURNS: ${activeSession.turnCount}` : '00:00 / PARTIAL'}
            </div>
          </div>

          {/* Audio Visualizer & Connection State Orb */}
          <div className="rounded-lg border border-slate-200 bg-slate-900 text-white p-6 flex flex-col items-center justify-center text-center space-y-4">
            <div className="flex items-center gap-2">
              <span
                className={`w-3 h-3 rounded-full ${
                  connectionState === 'listening' || connectionState === 'speaking'
                    ? 'bg-emerald-400 animate-pulse'
                    : connectionState === 'connecting' || connectionState === 'reconnecting' || connectionState === 'thinking'
                      ? 'bg-amber-400 animate-pulse'
                      : connectionState === 'failed'
                        ? 'bg-red-400'
                        : 'bg-slate-400'
                }`}
              />
              <code dir="ltr" className="text-xs font-mono text-slate-300 uppercase">
                STATE: {connectionState}
              </code>
            </div>

            <p className="text-base sm:text-lg font-bold">{stateMeta.labelFa}</p>

            {/* Audio Level Bars */}
            <div
              aria-label="نشانگر سطح صدا"
              className="flex items-end justify-center gap-1.5 h-10"
            >
              {[18, 28, 36, 22, 40, 30, 20, 34, 24, 16].map((heightPx, idx) => (
                <span
                  key={idx}
                  className={`w-1.5 rounded-full transition-all ${
                    isMuted
                      ? 'bg-red-400/50 h-2'
                      : connectionState === 'listening' || connectionState === 'speaking'
                        ? 'bg-emerald-400'
                        : 'bg-slate-600'
                  }`}
                  style={{
                    height:
                      connectionState === 'listening' || connectionState === 'speaking'
                        ? `${heightPx}px`
                        : '8px',
                  }}
                />
              ))}
            </div>

            <p className="text-xs text-slate-300 max-w-md leading-relaxed">
              {isMuted
                ? 'میکروفون در حالت بی‌صدا (Mute) قرار دارد.'
                : 'پشتیبانی نشست از طریق Text-Relay سرورلس با رونوشت و ارجاعات پایگاه دانش انجام می‌شود (بدون استریم صوتی WebRTC زنده).'}
            </p>
          </div>

          {/* Microphone Readiness & Consent Checklist */}
          <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs">
            <div>
              <label htmlFor="voice-customer-name" className="block font-semibold text-slate-800 mb-1">
                نام مشتری تماس‌گیرنده
              </label>
              <input
                id="voice-customer-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <span className="font-bold text-slate-900 block">
                  ۱. وضعیت دسترسی میکروفون مرورگر (<bdi dir="ltr">Microphone Permission</bdi>)
                </span>
                <span className="text-slate-600">
                  وضعیت فعلی:{' '}
                  <strong className="text-slate-900">
                    {micPermission === 'prompt'
                      ? 'بررسی نشده (آماده درخواست)'
                      : micPermission === 'requesting'
                        ? 'در حال درخواست از مرورگر...'
                        : micPermission === 'granted'
                          ? 'مجوز میکروفون تایید شد'
                          : micPermission === 'denied'
                            ? 'دسترسی میکروفون مسدود یا رد شد'
                            : 'عدم پشتیبانی در این محیط'}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCheckMicrophonePermission()}
                className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                بررسی مجوز میکروفون
              </button>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={recordingConsentAccepted}
                onChange={(e) => setRecordingConsentAccepted(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              <span className="text-slate-700 leading-relaxed">
                <strong>۲. رضایت‌نامه ثبت رونوشت تماس:</strong> مطلع هستم که متن گفتگو و خلاصه تماس جهت پیگیری درخواست در پرونده مشتری آراسب دیزل ثبت می‌شود و اطلاعات کارت بانکی یا رمز عبور نباید اعلام شود.
              </span>
            </label>
          </div>

          {/* Primary Call Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="start-voice-call-btn"
                disabled={voiceBusy}
                onClick={() => void handleStartLiveVoiceSession()}
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {activeSession ? 'شروع نشست مجدد (Text-Relay)' : 'شروع نشست رونوشت (Text-Relay)'}
              </button>

              <button
                type="button"
                onClick={() => setIsMuted((prev) => !prev)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                  isMuted
                    ? 'border-red-300 bg-red-50 text-red-800'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                {isMuted ? 'لغو بی‌صدا (Unmute)' : 'بی‌صدا کردن میکروفون (Mute)'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('tickets')}
              className="px-3.5 py-2 text-xs font-semibold rounded-md border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100 cursor-pointer"
            >
              ارجاع فوری به کارشناس انسانی
            </button>
          </div>

          {activeSession && activeSession.status !== 'completed' ? (
            <form onSubmit={(e) => void handleSendVoiceTurn(e, false)} className="border-t border-slate-200 pt-3 space-y-2">
              <label htmlFor="voice-turn-input" className="block text-xs font-semibold text-slate-800">
                ارسال نوبت متنی در نشست صوتی (POST /api/v1/voice/turns)
              </label>
              <div className="flex gap-2">
                <input
                  id="voice-turn-input"
                  type="text"
                  value={spokenTextInput}
                  onChange={(e) => setSpokenTextInput(e.target.value)}
                  placeholder="پرسش مشتری را بنویسید (مثلاً مشخصات شاکمن X5000)..."
                  className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={voiceBusy || !spokenTextInput.trim()}
                  className="px-3 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  ثبت نوبت
                </button>
                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={(e) => void handleSendVoiceTurn(e, true)}
                  className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  پایان
                </button>
              </div>
            </form>
          ) : null}

          {/* DEV-Only 8-State Visual Machine Inspector */}
          {isDevelopmentBuild ? (
            <div className="border-t border-slate-200 pt-4 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-semibold text-slate-700">
                  بازرس ماشین وضعیت ۸ حالته صوتی (صرفاً محیط توسعه DEV):
                </span>
                <span dir="ltr" className="font-mono">
                  8-State UI Inspector
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_VOICE_STATES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setConnectionState(st)}
                    dir="ltr"
                    className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                      connectionState === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Right/Left Live Transcript & Call Summary */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                رونوشت نشست و استنادات پایگاه دانش (<bdi dir="ltr">Transcript &amp; Summary</bdi>)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                ثبت گام‌به‌گام مکالمه مشتری و دستیار به همراه استناد به کد بخشنامه
              </p>
            </div>
            {isSampleDataActive && !activeSession ? (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-violet-100 text-violet-900 border border-violet-300">
                رونوشت نمونه (DEV Fixture)
              </span>
            ) : null}
          </div>

          {activeSession ? (
            <div className="space-y-3">
              {activeSession.transcript.length === 0 ? (
                <div className="p-6 rounded-md border border-slate-200 bg-slate-50 text-center text-xs text-slate-600">
                  نشست با شناسه <code dir="ltr">{activeSession.id}</code> آماده دریافت نوبت متنی است.
                </div>
              ) : (
                activeSession.transcript.map((turn) => (
                  <div
                    key={turn.id}
                    className={`p-3.5 rounded-md border text-xs space-y-1.5 ${
                      turn.speaker === 'customer'
                        ? 'bg-slate-50 border-slate-200 text-slate-900'
                        : 'bg-emerald-50/50 border-emerald-200 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{turn.speakerLabel}</span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {turn.timestamp}
                      </span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-line">{turn.text}</p>
                    {turn.citations && turn.citations.length > 0 ? (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {turn.citations.map((c, i) => (
                          <code
                            key={i}
                            dir="ltr"
                            className="font-mono text-[11px] bg-white border border-emerald-300 text-emerald-900 px-2 py-0.5 rounded"
                          >
                            {c.sourceCode}
                          </code>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : sampleTranscript.length === 0 ? (
            <div className="p-8 rounded-md border border-slate-200 bg-slate-50 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-800">
                هیچ نشست صوتی فعالی در حال اجرا نیست
              </p>
              <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                پس از تایید رضایت‌نامه و شروع نشست در حالت Text-Relay، رونوشت مکالمه و استنادات آن در این بخش ذخیره می‌شوند.
              </p>
              {isDevelopmentBuild && !isSampleDataActive ? (
                <button
                  type="button"
                  onClick={onEnableSampleData}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md border border-violet-300 bg-violet-50 text-violet-950 hover:bg-violet-100 cursor-pointer"
                >
                  مشاهده رونوشت نمونه ممیزی SHA-061 (DEV)
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {sampleTranscript.map((seg) => (
                <div
                  key={seg.id}
                  className={`p-3.5 rounded-md border text-xs space-y-1.5 ${
                    seg.speaker === 'system'
                      ? 'bg-violet-50/70 border-violet-200 text-violet-950'
                      : seg.speaker === 'customer'
                        ? 'bg-slate-50 border-slate-200 text-slate-900'
                        : 'bg-emerald-50/50 border-emerald-200 text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{seg.speakerLabelFa}</span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {seg.timestampFa}
                    </span>
                  </div>
                  <p className="leading-relaxed">{seg.textFa}</p>
                  {seg.citationRef ? (
                    <div className="pt-1">
                      <code
                        dir="ltr"
                        className="font-mono text-[11px] bg-white border border-emerald-300 text-emerald-900 px-2 py-0.5 rounded"
                      >
                        Citation: {seg.citationRef}
                      </code>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
