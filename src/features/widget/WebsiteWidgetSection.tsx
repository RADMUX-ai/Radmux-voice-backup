import { type FormEvent, useEffect, useState } from 'react';
import {
  Code2,
  Copy,
  Check,
  Send,
  Sparkles,
  Globe,
  Palette,
  Save,
  MessageCircle,
  BookOpen,
} from 'lucide-react';
import {
  fetchV1WidgetConfig,
  sendPublicWidgetChatTurn,
  startPublicWidgetSession,
  updateV1WidgetConfig,
  type V1WidgetConfigDto,
  type V1WidgetMessageDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  PageHeader,
  SegmentedControl,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

type WidgetStudioTab = 'appearance' | 'domains' | 'install';

export function WebsiteWidgetSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  idToken?: string | null;
  tenantDisplayNameFa?: string;
  tenantSlug?: string;
}) {
  const { idToken, tenantDisplayNameFa, tenantSlug } = props;

  const [studioTab, setStudioTab] = useState<WidgetStudioTab>('appearance');
  const [widgetTitle, setWidgetTitle] = useState<string>(
    `مشاور هوشمند فروش و خدمات ${tenantDisplayNameFa || 'سازمان'}`,
  );
  const [welcomeMessage, setWelcomeMessage] = useState<string>(
    'سلام! چطور می‌توانم در بررسی محصولات، شرایط فروش یا خدمات پس از فروش به شما کمک کنم؟',
  );
  const [primaryColor, setPrimaryColor] = useState<string>('#0066CC');
  const [accentColor, setAccentColor] = useState<string>('#0284C7');
  const [position, setPosition] = useState<'bottom-right' | 'bottom-left'>('bottom-left');
  const [enableVoiceBeta, setEnableVoiceBeta] = useState<boolean>(true);
  const [enableProactiveGreeting, setEnableProactiveGreeting] = useState<boolean>(true);
  const [publicWidgetKey, setPublicWidgetKey] = useState<string>('');
  const [allowedDomainsText, setAllowedDomainsText] = useState<string>('localhost');
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [copiedEmbed, setCopiedEmbed] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  // Live Interactive Visitor Preview state
  const [visitorName, setVisitorName] = useState<string>('بازدیدکننده وب‌سایت');
  const [visitorPhone, setVisitorPhone] = useState<string>('');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [liveMessages, setLiveMessages] = useState<readonly V1WidgetMessageDto[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [sendingChat, setSendingChat] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    fetchV1WidgetConfig(idToken)
      .then((cfg: V1WidgetConfigDto | null) => {
        if (!active || !cfg) return;
        setWidgetTitle(cfg.widgetTitle);
        setWelcomeMessage(cfg.welcomeMessage);
        setPrimaryColor(cfg.primaryColor || '#0066CC');
        setAccentColor(cfg.accentColor || '#0284C7');
        setPosition(cfg.position);
        setEnableVoiceBeta(cfg.enableVoiceBeta);
        setEnableProactiveGreeting(cfg.enableProactiveGreeting);
        setPublicWidgetKey(cfg.publicWidgetKey);
        if (cfg.allowedDomains && cfg.allowedDomains.length > 0) {
          setAllowedDomainsText(cfg.allowedDomains.join(', '));
        }
      })
      .catch(() => {
        // Keep defaults
      });
    return () => {
      active = false;
    };
  }, [idToken]);

  const handleSaveWidgetSettings = async () => {
    setSavingConfig(true);
    setFeedback(null);
    try {
      const parsedDomains = allowedDomainsText
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      const updated = await updateV1WidgetConfig(
        {
          widgetTitle,
          welcomeMessage,
          primaryColor,
          accentColor,
          position,
          enableVoiceBeta,
          enableProactiveGreeting,
          allowedDomains: parsedDomains,
        },
        idToken,
      );
      setWidgetTitle(updated.widgetTitle);
      setWelcomeMessage(updated.welcomeMessage);
      setFeedback({
        tone: 'success',
        message: 'تنظیمات ویجت وب‌سایت ذخیره شد و در پیش‌نمایش زنده اعمال گردید.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات ویجت',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleStartLivePreviewSession = async () => {
    setSendingChat(true);
    setFeedback(null);
    try {
      const started = await startPublicWidgetSession({
        publicWidgetKey,
        visitorName,
        visitorPhone,
      });
      setSessionToken(started.sessionToken);
      setLiveMessages(started.conversation.messages);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در راه‌اندازی نشست آزمایشی ویجت',
      });
    } finally {
      setSendingChat(false);
    }
  };

  const handleSendLiveWidgetMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || sendingChat) return;
    setSendingChat(true);
    setFeedback(null);
    try {
      let activeToken = sessionToken;
      if (!activeToken) {
        const started = await startPublicWidgetSession({
          publicWidgetKey,
          visitorName,
          visitorPhone,
        });
        activeToken = started.sessionToken;
        setSessionToken(activeToken);
      }
      const turn = await sendPublicWidgetChatTurn({
        sessionToken: activeToken,
        body: chatInput.trim(),
      });
      setLiveMessages(turn.conversation.messages);
      setChatInput('');
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال پیام در ویجت',
      });
    } finally {
      setSendingChat(false);
    }
  };

  const loaderBaseOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-radmux-domain.com';
  const embedSnippet = `<script
  src="${loaderBaseOrigin}/widget/radmux-loader.js"
  data-radmux-key="${publicWidgetKey || 'YOUR_PUBLIC_WIDGET_KEY'}"
  data-tenant-slug="${tenantSlug || 'your-tenant'}"
  data-locale="fa-IR"
  data-dir="rtl"
  data-position="${position}"
  defer
></script>`;

  const handleCopySnippet = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(embedSnippet);
    }
    setCopiedEmbed(true);
    setTimeout(() => setCopiedEmbed(false), 2000);
  };

  return (
    <div className="space-y-5" data-testid="website-widget-section">
      <PageHeader
        title="ویجت وب‌سایت"
        subtitle="شخصی‌سازی ظاهر ویجت گفتگوی آنلاین، مدیریت دامنه‌های مجاز، دریافت کد نصب و پیش‌نمایش تعاملی زنده"
        actions={
          <div className="flex items-center gap-2">
            <SegmentedControl
              ariaLabel="بخش‌های استودیو ویجت"
              value={studioTab}
              onChange={setStudioTab}
              options={[
                { id: 'appearance', label: 'ظاهر و پیام‌ها' },
                { id: 'domains', label: 'امنیت و دامنه‌ها' },
                { id: 'install', label: 'کد نصب در سایت' },
              ]}
              size="sm"
            />
            <button
              type="button"
              onClick={() => void handleSaveWidgetSettings()}
              disabled={savingConfig}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingConfig ? 'در حال ذخیره...' : 'ذخیره تغییرات'}</span>
            </button>
          </div>
        }
      />

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Configuration Column (6 cols) */}
        <div className="lg:col-span-6 space-y-5">
          {studioTab === 'appearance' ? (
            <SurfacePanel
              title="هویت بصری و پیام خوش‌آمدگویی"
              subtitle="تنظیم عنوان، رنگ سازمانی، موقعیت قرارگیری و قابلیت‌های تعاملی ویجت"
              actions={<Palette className="w-4 h-4 text-slate-400" />}
            >
              <div className="space-y-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    عنوان بالای پنجره ویجت
                  </label>
                  <input
                    type="text"
                    value={widgetTitle}
                    onChange={(e) => setWidgetTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    پیام خوش‌آمدگویی اولیه
                  </label>
                  <textarea
                    rows={3}
                    value={welcomeMessage}
                    onChange={(e) => setWelcomeMessage(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 p-3 text-slate-900 leading-relaxed focus:border-[#0066CC] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">رنگ اصلی برند</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="w-8 h-8 rounded border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-slate-800"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">رنگ مکمل</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="w-8 h-8 rounded border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-slate-800"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">موقعیت در صفحه</label>
                    <select
                      value={position}
                      onChange={(e) =>
                        setPosition(e.target.value as 'bottom-right' | 'bottom-left')
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-slate-800 focus:border-[#0066CC] focus:outline-none"
                    >
                      <option value="bottom-left">پایین چپ</option>
                      <option value="bottom-right">پایین راست</option>
                    </select>
                  </div>
                </div>

                <div className="pt-2 space-y-2.5 border-t border-slate-200/75">
                  <label className="flex items-center gap-2.5 text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableProactiveGreeting}
                      onChange={(e) => setEnableProactiveGreeting(e.target.checked)}
                      className="rounded border-slate-300 text-[#0066CC]"
                    />
                    <span>نمایش حباب خوش‌آمدگویی خودکار پس از ورود بازدیدکننده</span>
                  </label>
                  <label className="flex items-center gap-2.5 text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableVoiceBeta}
                      onChange={(e) => setEnableVoiceBeta(e.target.checked)}
                      className="rounded border-slate-300 text-[#0066CC]"
                    />
                    <span>فعال‌سازی دکمه گفتگوی صوتی در ویجت</span>
                  </label>
                </div>
              </div>
            </SurfacePanel>
          ) : null}

          {studioTab === 'domains' ? (
            <SurfacePanel
              title="دامنه‌های مجاز و امنیت نشست"
              subtitle="محدودسازی بارگذاری ویجت به دامنه‌های رسمی سازمان"
              actions={<Globe className="w-4 h-4 text-slate-400" />}
            >
              <div className="space-y-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    فهرست دامنه‌های مجاز (جداشده با کاما)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={allowedDomainsText}
                    onChange={(e) => setAllowedDomainsText(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    درخواست‌های خارج از دامنه‌های فوق به‌صورت خودکار مسدود می‌شوند.
                  </p>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">شناسه عمومی ویجت</span>
                    <StatusDotText label="فعال" tone="success" />
                  </div>
                  <code dir="ltr" className="block font-mono text-slate-700">
                    {publicWidgetKey}
                  </code>
                </div>
              </div>
            </SurfacePanel>
          ) : null}

          {studioTab === 'install' ? (
            <SurfacePanel
              title="کد نصب در وب‌سایت"
              subtitle="این قطعه کد را پیش از بسته شدن تگ </body> در قالب وب‌سایت قرار دهید"
              actions={<Code2 className="w-4 h-4 text-slate-400" />}
            >
              <div className="space-y-3 text-xs">
                <pre
                  dir="ltr"
                  className="rounded-xl bg-slate-900 text-slate-100 p-4 font-mono text-[11px] overflow-x-auto leading-relaxed"
                >
                  {embedSnippet}
                </pre>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">
                    سازگار با تمامی سیستم‌های مدیریت محتوا و وب‌سایت‌های مدرن
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySnippet}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-medium cursor-pointer"
                  >
                    {copiedEmbed ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                        <span>کپی کد نصب</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </SurfacePanel>
          ) : null}
        </div>

        {/* Live Interactive Widget Preview (6 cols) */}
        <div className="lg:col-span-6">
          <SurfacePanel
            title="پیش‌نمایش زنده و تعاملی ویجت"
            subtitle="شبیه‌سازی واقعی تجربه بازدیدکننده وب‌سایت متصل به دستیار هوشمند"
            actions={<StatusDotText label="متصل به موتور پاسخگویی" tone="success" />}
          >
            {/* Simulated Website Canvas */}
            <div className="rounded-2xl border border-slate-200/90 bg-gradient-to-b from-slate-100/80 to-slate-200/50 p-4 sm:p-6">
              <div
                className={`max-w-md ${
                  position === 'bottom-left' ? 'mr-auto' : 'ml-auto'
                } bg-white rounded-2xl shadow-xl border border-slate-200/80 overflow-hidden flex flex-col`}
              >
                {/* Widget Top Header */}
                <div
                  style={{ backgroundColor: primaryColor }}
                  className="px-4 py-3.5 text-white flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 text-white" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold truncate">{widgetTitle}</h3>
                      <p className="text-[11px] text-white/80">
                        پاسخگویی برخط {tenantDisplayNameFa || 'سازمان'}
                      </p>
                    </div>
                  </div>
                  {sessionToken ? (
                    <span className="text-[10px] bg-white/20 px-2 py-0.5 rounded-full">
                      نشست فعال
                    </span>
                  ) : null}
                </div>

                {/* Visitor Identification Bar */}
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200/80 grid grid-cols-2 gap-2 text-[11px]">
                  <input
                    type="text"
                    value={visitorName}
                    onChange={(e) => setVisitorName(e.target.value)}
                    placeholder="نام بازدیدکننده"
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-slate-800"
                  />
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={visitorPhone}
                      onChange={(e) => setVisitorPhone(e.target.value)}
                      placeholder="0912..."
                      className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => void handleStartLivePreviewSession()}
                      disabled={sendingChat}
                      className="px-2.5 py-1 rounded-md bg-slate-900 text-white font-medium shrink-0 cursor-pointer"
                    >
                      شروع
                    </button>
                  </div>
                </div>

                {/* Messages Area */}
                <div className="p-4 space-y-3 max-h-72 overflow-y-auto bg-[#FAFAFC] text-xs">
                  <div className="rounded-xl bg-white border border-slate-200/80 p-3 text-slate-700 leading-relaxed shadow-2xs">
                    {welcomeMessage}
                  </div>

                  {liveMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl p-3 space-y-1.5 ${
                        msg.senderType === 'customer'
                          ? 'bg-[#0066CC] text-white mr-6'
                          : 'bg-white border border-slate-200/85 text-slate-900 ml-6 shadow-2xs'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] opacity-80">
                        <span className="font-semibold">{msg.senderName}</span>
                        {msg.confidence !== null ? (
                          <span>اطمینان: %{Math.round(msg.confidence * 100)}</span>
                        ) : null}
                      </div>
                      <p className="leading-relaxed whitespace-pre-line">{msg.body}</p>
                      {msg.citations && msg.citations.length > 0 ? (
                        <div className="pt-1.5 border-t border-slate-100 text-[10px] text-slate-500 flex items-center gap-1">
                          <BookOpen className="w-3 h-3 text-[#0066CC]" />
                          <span>
                            مستند به: {msg.citations.map((c) => c.sourceCode).join(', ')}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>

                {/* Widget Composer */}
                <form
                  onSubmit={(e) => void handleSendLiveWidgetMessage(e)}
                  className="p-3 bg-white border-t border-slate-200/80 flex gap-2"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="پیام خود را بنویسید..."
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingChat || !chatInput.trim()}
                    style={{ backgroundColor: primaryColor }}
                    className="px-3.5 py-1.5 rounded-lg text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>ارسال</span>
                  </button>
                </form>
              </div>

              {/* Floating Launcher Indicator */}
              <div
                className={`mt-3 flex ${
                  position === 'bottom-left' ? 'justify-end' : 'justify-start'
                }`}
              >
                <div
                  style={{ backgroundColor: primaryColor }}
                  className="w-11 h-11 rounded-full shadow-lg flex items-center justify-center text-white"
                >
                  <MessageCircle className="w-5 h-5" />
                </div>
              </div>
            </div>
          </SurfacePanel>
        </div>
      </div>
    </div>
  );
}
