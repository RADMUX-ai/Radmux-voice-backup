import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  PhoneCall,
  Send,
  Mic,
  BookOpen,
  Plus,
  UserCheck,
  Clock,
  Info,
} from 'lucide-react';
import type {
  MicrophonePermissionState,
  OperatorNavKey,
  VoiceConnectionState,
} from '../../types/workspace.ts';
import {
  listV1VoiceSessions,
  sendV1VoiceTurn,
  startV1VoiceSession,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  PageHeader,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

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
  const [customerNameInput, setCustomerNameInput] = useState<string>(
    'مهندس حسینی (مدیر ناوگان)',
  );
  const [customerPhoneInput, setCustomerPhoneInput] = useState<string>('09121112233');
  const [spokenInput, setSpokenInput] = useState<string>(
    'لطفاً مشخصات فنی کامیونت کاما ۶ تن و شرایط گارانتی را بفرمایید.',
  );
  const [busy, setBusy] = useState<boolean>(false);
  const [micPermission, setMicPermission] = useState<MicrophonePermissionState>('prompt');
  const [connectionState, setConnectionState] =
    useState<VoiceConnectionState>('disconnected');
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const refreshSessions = useCallback(async () => {
    try {
      const list = await listV1VoiceSessions(idToken);
      setSessions(list);
      if (list.length > 0) {
        setSelectedSessionId((prev) =>
          prev && list.some((s) => s.id === prev) ? prev : list[0].id,
        );
      }
    } catch {
      // Keep graceful state
    }
  }, [idToken]);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  const activeSession =
    sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null;

  const handleRequestMic = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicPermission('unsupported');
      return;
    }
    setMicPermission('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicPermission('granted');
    } catch {
      setMicPermission('denied');
    }
  };

  const handleStartNewSession = async () => {
    setBusy(true);
    setFeedback(null);
    setConnectionState('connecting');
    try {
      const created = await startV1VoiceSession(
        {
          customerName: customerNameInput.trim() || 'مشتری تماس صوتی',
          customerPhone: customerPhoneInput.trim() || '09120000000',
          direction: 'inbound',
        },
        idToken,
      );
      await refreshSessions();
      setSelectedSessionId(created.id);
      setConnectionState('listening');
      setFeedback({
        tone: 'success',
        message: `نشست گفتگوی صوتی برای «${created.customerName}» ایجاد شد.`,
      });
    } catch (err) {
      setConnectionState('failed');
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ایجاد نشست صوتی',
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
        message: err instanceof Error ? err.message : 'خطا در ارسال نوبت مکالمه',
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRequestMic()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5 text-slate-500" />
              <span>
                {micPermission === 'granted'
                  ? 'میکروفون متصل است'
                  : 'بررسی دسترسی میکروفون'}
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
              <span>شروع نشست صوتی جدید</span>
            </button>
          </div>
        }
      />

      {/* Calm, Truthful Capability Notice */}
      <div className="rmx-surface rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-slate-600">
          <Info className="w-4 h-4 text-[#0066CC] shrink-0" />
          <span>
            حالت اتصال فعلی:{' '}
            <strong className="text-slate-900">رله متنی و رونوشت هوشمند سرور</strong> — تمامی
            نوبت‌های مکالمه با سیاست‌های پایگاه دانش آراسب دیزل تطبیق داده شده و رونوشت کامل در
            پرونده مشتری ثبت می‌گردد.
          </span>
        </div>
        <StatusDotText
          label={
            connectionState === 'thinking'
              ? 'در حال پردازش پاسخ'
              : connectionState === 'speaking' || connectionState === 'listening'
                ? 'نشست فعال'
                : 'آماده برقراری نشست'
          }
          tone={
            connectionState === 'failed'
              ? 'danger'
              : connectionState === 'disconnected'
                ? 'neutral'
                : 'success'
          }
        />
      </div>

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
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">شماره تماس</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={customerPhoneInput}
                  onChange={(e) => setCustomerPhoneInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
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
                <div
                  data-testid="voice-transcript-list"
                  className="space-y-3 max-h-[380px] overflow-y-auto p-4 rounded-xl bg-[#FAFAFC] border border-slate-200/80 text-xs"
                >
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
                    placeholder="عبارت گفتاری مشتری را برای ثبت در نوبت مکالمه و دریافت پاسخ صوتی/متنی وارد کنید..."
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
                        : 'کامیونت کاما ۶ تن · شرایط گارانتی · فروش سازمانی'}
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
                        : 'آماده بازیابی از پایگاه دانش'}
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
