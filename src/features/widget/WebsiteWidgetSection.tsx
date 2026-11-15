import React, { useEffect, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Globe,
  MessageSquare,
  Mic,
  Send,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  fetchV1WidgetConfig,
  revokePublicWidgetSessionApi,
  sendPublicWidgetChatTurn,
  startPublicWidgetSession,
  updateV1WidgetConfig,
  type V1AiTurnDto,
  type V1WidgetConfigDto,
  type V1WidgetConversationDto,
} from '../../lib/api/v1-client';

interface WebsiteWidgetSectionProps {
  readonly idToken?: string | null;
  readonly onNotify: (message: string, tone?: 'success' | 'warning' | 'error') => void;
  readonly onWidgetConversationCreated?: (summary: {
    readonly visitorName: string;
    readonly visitorPhone: string;
    readonly lastMessage: string;
    readonly handoffTriggered: boolean;
    readonly handoffReason: string | null;
    readonly createdTicketId: string | null;
  }) => void;
}

const NEUTRAL_EMPTY_WIDGET_CONFIG: V1WidgetConfigDto = {
  id: '',
  publicWidgetKey: '',
  widgetTitle: 'پشتیبانی آنلاین مشتریان',
  welcomeMessage: 'سلام! پرسش خود را بنویسید تا پاسخ مستند را دریافت کنید.',
  primaryColor: '#0F172A',
  accentColor: '#0284C7',
  position: 'bottom-left',
  allowedDomains: [],
  enableVoiceBeta: false,
  enableProactiveGreeting: true,
  rateLimitPerMinute: 30,
  isActive: false,
};

export const WebsiteWidgetSection: React.FC<WebsiteWidgetSectionProps> = ({
  idToken,
  onNotify,
  onWidgetConversationCreated,
}) => {
  const [config, setConfig] = useState<V1WidgetConfigDto>(NEUTRAL_EMPTY_WIDGET_CONFIG);
  const [configLoadError, setConfigLoadError] = useState<string | null>(null);
  const [domainsInput, setDomainsInput] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  // Live Interactive Widget Simulator State
  const [publicKeyOverride, setPublicKeyOverride] = useState('');
  const [visitorName, setVisitorName] = useState('مهندس علیرضا کاوه');
  const [visitorPhone, setVisitorPhone] = useState('09124458810');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [conversation, setConversation] = useState<V1WidgetConversationDto | null>(null);
  const [lastAiTurn, setLastAiTurn] = useState<V1AiTurnDto | null>(null);
  const [messageInput, setMessageInput] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);

  useEffect(() => {
    if (!idToken) {
      setConfigLoadError(null);
      return;
    }
    let active = true;
    setConfigLoadError(null);
    void fetchV1WidgetConfig(idToken)
      .then((loaded) => {
        if (!active || !loaded) return;
        setConfig(loaded);
        setPublicKeyOverride(loaded.publicWidgetKey);
        setDomainsInput((loaded.allowedDomains ?? []).join(', '));
      })
      .catch((err) => {
        if (!active) return;
        setConfigLoadError(
          err instanceof Error ? err.message : 'تنظیمات ویجت از سرور دریافت نشد.',
        );
      });
    return () => {
      active = false;
    };
  }, [idToken]);

  const effectivePublicWidgetKey = publicKeyOverride.trim() || config.publicWidgetKey.trim();

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config.widgetTitle.trim() || !config.welcomeMessage.trim()) {
      onNotify('عنوان ویجت و پیام خوش‌آمدگویی الزامی است.', 'warning');
      return;
    }
    setSavingConfig(true);
    try {
      const parsedDomains = domainsInput
        .split(/[،,\n]+/)
        .map((d) => d.trim())
        .filter(Boolean);
      const updated = await updateV1WidgetConfig(
        {
          widgetTitle: config.widgetTitle.trim(),
          welcomeMessage: config.welcomeMessage.trim(),
          position: config.position,
          enableVoiceBeta: config.enableVoiceBeta,
          enableProactiveGreeting: config.enableProactiveGreeting,
          allowedDomains: parsedDomains.length > 0 ? parsedDomains : ['localhost'],
        },
        idToken,
      );
      setConfig(updated);
      setPublicKeyOverride(updated.publicWidgetKey);
      onNotify('تنظیمات ویجت وب‌سایت و دامنه‌های مجاز در سرور ذخیره شد.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات ویجت', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleStartLiveSession = async () => {
    if (!effectivePublicWidgetKey) {
      onNotify('کلید عمومی ویجت (publicWidgetKey) بارگذاری یا وارد نشده است.', 'warning');
      return;
    }
    if (!visitorName.trim() || !visitorPhone.trim()) {
      onNotify('نام و شماره تماس بازدیدکننده برای شروع نشست الزامی است.', 'warning');
      return;
    }
    setSendingMessage(true);
    try {
      const started = await startPublicWidgetSession({
        publicWidgetKey: effectivePublicWidgetKey,
        visitorName: visitorName.trim(),
        visitorPhone: visitorPhone.trim(),
      });
      setSessionToken(started.sessionToken);
      setConversation(started.conversation);
      setLastAiTurn(null);
      onNotify('نشست زنده ویجت وب‌سایت با توکن کوتاه‌مدت راه‌اندازی شد.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در شروع نشست ویجت', 'error');
    } finally {
      setSendingMessage(false);
    }
  };

  const handleRevokeSession = async () => {
    if (!sessionToken) return;
    setSendingMessage(true);
    try {
      await revokePublicWidgetSessionApi({ sessionToken });
      setSessionToken(null);
      setConversation(null);
      setLastAiTurn(null);
      onNotify('نشست عمومی ویجت باطل (Revoked) شد.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در ابطال نشست ویجت', 'error');
    } finally {
      setSendingMessage(false);
    }
  };

  const handleSendWidgetMessage = async (presetText?: string) => {
    const textToSend = (presetText ?? messageInput).trim();
    if (!textToSend) return;

    if (!sessionToken && !effectivePublicWidgetKey) {
      onNotify('ابتدا تنظیمات ویجت را بارگذاری کنید یا کلید عمومی ویجت را وارد نمایید.', 'warning');
      return;
    }

    setSendingMessage(true);
    try {
      let activeToken = sessionToken;
      if (!activeToken) {
        const started = await startPublicWidgetSession({
          publicWidgetKey: effectivePublicWidgetKey,
          visitorName: visitorName.trim() || 'مهمان وب‌سایت',
          visitorPhone: visitorPhone.trim() || '09120000000',
        });
        activeToken = started.sessionToken;
        setSessionToken(activeToken);
      }

      const turn = await sendPublicWidgetChatTurn({
        sessionToken: activeToken,
        body: textToSend,
      });

      setConversation(turn.conversation);
      setLastAiTurn(turn.aiTurn);
      if (!presetText) {
        setMessageInput('');
      }

      if (onWidgetConversationCreated) {
        onWidgetConversationCreated({
          visitorName: visitorName.trim() || 'مهمان وب‌سایت',
          visitorPhone: visitorPhone.trim() || '09120000000',
          lastMessage: textToSend,
          handoffTriggered: turn.aiTurn.handoffTriggered,
          handoffReason: turn.aiTurn.handoffReason,
          createdTicketId: turn.aiTurn.aiRun.createdTicketId,
        });
      }

      if (turn.aiTurn.handoffTriggered) {
        onNotify(
          'گاردریل ایمنی فعال شد: گفتگو به کارشناس انسانی ارجاع شد و تیکت پیگیری ثبت گردید.',
          'warning',
        );
      } else {
        onNotify('پاسخ مستند هوش مصنوعی همراه با ارجاعات پایگاه دانش دریافت شد.', 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'خطا در ارسال پیام ویجت', 'error');
    } finally {
      setSendingMessage(false);
    }
  };

  const embedScriptSnippet = `<!-- RADMUX Embeddable Website Widget (v1) -->
<script
  src="${window.location.origin}/widget/radmux-loader.js"
  data-widget-key="${effectivePublicWidgetKey || '<WIDGET_KEY_FROM_SETTINGS>'}"
  data-position="${config.position}"
  data-voice-enabled="${config.enableVoiceBeta}"
  defer
></script>`;

  const handleCopySnippet = () => {
    void navigator.clipboard?.writeText(embedScriptSnippet);
    setCopiedSnippet(true);
    onNotify('کد اسکریپت نصب ویجت در کلیپ‌بورد کپی شد.', 'success');
    setTimeout(() => setCopiedSnippet(false), 2000);
  };

  const isHandoffActive =
    conversation?.status === 'handoff_pending' || Boolean(conversation?.handoffTriggered);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            ویجت وب‌سایت و درگاه گفتگوی آنلاین مشتریان (Website Widget)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            پیکربندی ویجت قابل‌نصب روی وب‌سایت کسب‌وکار، کنترل دامنه‌های مجاز (CORS / Origin Validation) و شبیه‌ساز زنده متصل به موتور RAG و ارجاع انسانی
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span>کلید عمومی ویجت:</span>
          <code className="rounded bg-slate-100 px-2 py-1 font-mono text-slate-900">
            {effectivePublicWidgetKey || 'بارگذاری‌نشده'}
          </code>
        </div>
      </div>

      {configLoadError ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
          <p className="font-bold">پیکربندی ویجت از سرور دریافت نشد:</p>
          <p className="mt-0.5">{configLoadError}</p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Configuration & Installation Snippet (7 cols) */}
        <div className="space-y-6 lg:col-span-7">
          <form
            onSubmit={(e) => void handleSaveConfig(e)}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                ۱. تنظیمات ظاهر، امنیت دامنه و رفتار ویجت
              </h3>
              <span className="text-xs text-slate-600 font-mono">/api/v1/widget/config</span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="widget-title-input"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  عنوان بالای پنجره ویجت
                </label>
                <input
                  id="widget-title-input"
                  type="text"
                  value={config.widgetTitle}
                  onChange={(e) => setConfig({ ...config, widgetTitle: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="widget-position-select"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  موقعیت قرارگیری دکمه شناور
                </label>
                <select
                  id="widget-position-select"
                  value={config.position}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      position: e.target.value as 'bottom-left' | 'bottom-right',
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="bottom-left">پایین چپ (استاندارد سایت‌های فارسی RTL)</option>
                  <option value="bottom-right">پایین راست</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="widget-welcome-input"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                پیام خوش‌آمدگویی اولیه دستیار هوشمند
              </label>
              <textarea
                id="widget-welcome-input"
                rows={2}
                value={config.welcomeMessage}
                onChange={(e) => setConfig({ ...config, welcomeMessage: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="widget-domains-input"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-700"
              >
                <Globe className="h-3.5 w-3.5 text-slate-500" />
                <span>دامنه‌های مجاز برای فراخوانی ویجت (Allowed Domains)</span>
              </label>
              <input
                id="widget-domains-input"
                type="text"
                dir="ltr"
                value={domainsInput}
                onChange={(e) => setDomainsInput(e.target.value)}
                placeholder="localhost, arasbdiesel.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                مبدأ درخواست مستقیماً از هدرهای HTTP Origin / Referer سرور بررسی می‌شود و هر دامنه غیرمجاز با کد 403 رد می‌گردد.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={config.enableVoiceBeta}
                  onChange={(e) => setConfig({ ...config, enableVoiceBeta: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>فعال‌سازی گفتگوی صوتی تحت وب در ویجت (Web Voice)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={config.enableProactiveGreeting}
                  onChange={(e) =>
                    setConfig({ ...config, enableProactiveGreeting: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>نمایش پیام خوش‌آمدگویی خودکار</span>
              </label>
            </div>

            <div className="flex items-center justify-end border-t border-slate-100 pt-3">
              <button
                type="submit"
                disabled={savingConfig}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {savingConfig ? 'در حال ذخیره...' : 'ذخیره تنظیمات ویجت'}
              </button>
            </div>
          </form>

          {/* Copyable Installation Script Card */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-slate-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  ۲. کد نصب ویجت در وب‌سایت (Embed Script)
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
              >
                {copiedSnippet ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>کپی شد</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-slate-600" />
                    <span>کپی اسکریپت نصب</span>
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-slate-600">
              کد زیر را پیش از بسته شدن تگ <code className="font-mono">&lt;/body&gt;</code> در قالب سایت قرار دهید. هیچ کلید محرمانه یا شناسه مستأجر در این اسکریپت قرار نمی‌گیرد:
            </p>

            <pre
              dir="ltr"
              className="overflow-x-auto rounded-lg bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100"
            >
              {embedScriptSnippet}
            </pre>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                توکن نشست با SHA-256 ذخیره می‌شود (بدون دسترسی به API داخلی)
              </span>
              <span>·</span>
              <span>محدودیت نرخ ارسال: {config.rateLimitPerMinute ?? 30} پیام در دقیقه</span>
            </div>
          </div>
        </div>

        {/* Right Column: Live Interactive Customer Widget Simulator (5 cols) */}
        <div className="lg:col-span-5">
          <div className="flex h-full flex-col justify-between rounded-xl border border-slate-300 bg-slate-50 p-4">
            {/* Widget Simulator Top Bar */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  پیش‌نمایش زنده و تعاملی ویجت مشتری
                </h3>
                <p className="text-[11px] text-slate-600">
                  متصل به <code className="font-mono">/api/v1/public/widget/*</code>
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {sessionToken ? (
                  <button
                    type="button"
                    onClick={() => void handleRevokeSession()}
                    disabled={sendingMessage}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100"
                  >
                    ابطال نشست
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleStartLiveSession()}
                  disabled={sendingMessage}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                >
                  {sessionToken ? 'شروع نشست جدید' : 'راه‌اندازی نشست'}
                </button>
              </div>
            </div>

            {/* Widget Public Key + Visitor Identity Bar */}
            <div className="mb-3 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
              <div>
                <label
                  htmlFor="widget-public-key-input"
                  className="block text-[11px] font-medium text-slate-600"
                >
                  کلید عمومی نصب ویجت (publicWidgetKey)
                </label>
                <input
                  id="widget-public-key-input"
                  type="text"
                  dir="ltr"
                  value={publicKeyOverride}
                  onChange={(e) => setPublicKeyOverride(e.target.value)}
                  placeholder="کلید ویجت بارگذاری‌شده از سرور"
                  className="mt-1 w-full rounded border border-slate-200 px-2 py-1 font-mono text-xs text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="widget-visitor-name"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    نام بازدیدکننده وب‌سایت
                  </label>
                  <input
                    id="widget-visitor-name"
                    type="text"
                    value={visitorName}
                    onChange={(e) => setVisitorName(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="widget-visitor-phone"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    شماره موبایل بازدیدکننده
                  </label>
                  <input
                    id="widget-visitor-phone"
                    type="text"
                    dir="ltr"
                    value={visitorPhone}
                    onChange={(e) => setVisitorPhone(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 px-2 py-1 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* Simulated Floating Widget Window */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm">
              {/* Widget Header */}
              <div className="bg-slate-900 px-4 py-3 text-white">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-sky-400" />
                    <span className="text-xs font-bold">{config.widgetTitle}</span>
                  </div>
                  <span className="text-[11px] text-slate-300">
                    {isHandoffActive ? 'ارجاع به کارشناس فروش' : 'پاسخگویی هوشمند مستند'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-300">
                  {sessionToken
                    ? `نشست فعال: ${sessionToken.slice(0, 16)}...`
                    : 'آماده شروع گفتگو با بازدیدکننده سایت'}
                </p>
              </div>

              {/* Handoff Banner inside Widget if triggered */}
              {isHandoffActive && (
                <div className="border-b border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <div className="flex items-center gap-1.5 font-bold">
                    <UserCheck className="h-4 w-4 text-amber-700" />
                    <span>گفتگو به صف کارشناس انسانی منتقل شد</span>
                  </div>
                  {lastAiTurn?.handoffReason || conversation?.handoffReason ? (
                    <p className="mt-0.5 text-[11px] text-amber-800">
                      {lastAiTurn?.handoffReason || conversation?.handoffReason}
                    </p>
                  ) : null}
                  {lastAiTurn?.aiRun.createdTicketId && (
                    <p className="mt-1 font-mono text-[11px] text-amber-900">
                      شناسه تیکت خودکار: {lastAiTurn.aiRun.createdTicketId}
                    </p>
                  )}
                </div>
              )}

              {/* Widget Messages Area */}
              <div className="max-h-72 min-h-[220px] flex-1 space-y-3 overflow-y-auto p-3.5">
                {!conversation ? (
                  <div className="rounded-lg bg-slate-100 p-3 text-xs leading-relaxed text-slate-800">
                    <p className="font-semibold text-slate-900">{config.widgetTitle}</p>
                    <p className="mt-1">{config.welcomeMessage}</p>
                  </div>
                ) : (
                  conversation.messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-lg p-3 text-xs leading-relaxed ${
                        msg.senderType === 'customer'
                          ? 'mr-6 bg-sky-700 text-white'
                          : 'ml-6 border border-slate-200 bg-slate-50 text-slate-900'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between text-[11px] opacity-80">
                        <span className="font-semibold">{msg.senderName}</span>
                        {msg.confidence !== null && (
                          <span className="font-mono tabular-nums">
                            اطمینان: {Math.round(msg.confidence * 100)}%
                          </span>
                        )}
                      </div>
                      <p className="whitespace-pre-line">{msg.body}</p>
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="mt-2 border-t border-slate-200 pt-1.5 text-[11px] text-slate-600">
                          <span className="font-semibold">منبع مستند: </span>
                          {msg.citations.map((c) => `${c.sourceTitle} (${c.sourceCode})`).join(' · ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Quick Scenario Presets for One-Click Testing */}
              <div className="border-t border-slate-100 bg-slate-50 px-3 py-2">
                <p className="mb-1.5 text-[11px] font-medium text-slate-600">
                  سناریوهای آماده تست ویجت:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={sendingMessage}
                    onClick={() =>
                      void handleSendWidgetMessage(
                        'شرایط فروش اقساطی لیزینگ کشنده شاکمن X5000 و پیش‌پرداخت چطور است؟',
                      )
                    }
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                  >
                    استعلام لیزینگ X5000 (پاسخ مستند)
                  </button>
                  <button
                    type="button"
                    disabled={sendingMessage}
                    onClick={() =>
                      void handleSendWidgetMessage(
                        'قیمت قطعی کامیونت ۶ تن شکموتو چقدر است؟ (تست ابهام SRC-SHA-061)',
                      )
                    }
                    className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-900 hover:bg-amber-100"
                  >
                    تست گاردریل قیمت ۶ تن (ارجاع انسانی)
                  </button>
                </div>
              </div>

              {/* Message Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendWidgetMessage();
                }}
                className="flex items-center gap-2 border-t border-slate-200 bg-white p-2.5"
              >
                {config.enableVoiceBeta && (
                  <button
                    type="button"
                    aria-label="ورودی صوتی ویجت"
                    onClick={() => {
                      setVoiceActive(!voiceActive);
                      if (!voiceActive) {
                        setMessageInput('مدت گارانتی کشنده شاکمن X5000 و سرویس اولیه چند کیلومتر است؟');
                        onNotify('متن نمونه پرسش صوتی آماده ارسال شد.', 'success');
                      }
                    }}
                    className={`rounded-lg p-2 transition-colors ${
                      voiceActive
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                )}
                <input
                  type="text"
                  aria-label="متن پیام مشتری در ویجت"
                  placeholder="پیام خود را به عنوان مشتری وب‌سایت بنویسید..."
                  value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sendingMessage || !messageInput.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>ارسال</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
