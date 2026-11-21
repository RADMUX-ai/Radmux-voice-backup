import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronLeft,
  Globe,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { OperatorNavKey } from '../../types/workspace.ts';
import {
  fetchV1AssistantConfig,
  fetchV1KnowledgeDocuments,
  fetchV1WidgetConfig,
  fetchV1WorkspaceSettings,
  updateV1AssistantConfig,
  updateV1WidgetConfig,
  updateV1WorkspaceSettingsApi,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  ModalDialog,
} from '../../design-system/components/Primitives.tsx';

interface OnboardingStepSummary {
  readonly id: 'org' | 'knowledge' | 'assistant' | 'channels';
  readonly titleFa: string;
  readonly descriptionFa: string;
  readonly completed: boolean;
}

export function BusinessOnboardingWizard(props: {
  readonly idToken?: string | null;
  readonly activeTenantSlug: string;
  readonly onNavigate: (target: OperatorNavKey) => void;
  readonly onWorkspaceUpdated?: () => void;
}) {
  const { idToken, activeTenantSlug, onNavigate, onWorkspaceUpdated } = props;

  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
  const [activeStep, setActiveStep] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [dismissedBanner, setDismissedBanner] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'danger' | 'info';
    message: string;
  } | null>(null);

  // Step 1 — Organization profile
  const [displayNameFa, setDisplayNameFa] = useState<string>('');
  const [supportPhone, setSupportPhone] = useState<string>('');
  const [supportEmail, setSupportEmail] = useState<string>('');
  const [workingHoursFa, setWorkingHoursFa] = useState<string>('');
  const [primaryDomain, setPrimaryDomain] = useState<string>('');

  // Step 2 — Knowledge count
  const [publishedDocsCount, setPublishedDocsCount] = useState<number>(0);

  // Step 3 — Assistant config
  const [assistantNameFa, setAssistantNameFa] = useState<string>('');
  const [systemInstructionFa, setSystemInstructionFa] = useState<string>('');
  const [strictGroundingMode, setStrictGroundingMode] = useState<boolean>(true);

  // Step 4 — Widget & Portal activation
  const [widgetTitleFa, setWidgetTitleFa] = useState<string>('');
  const [widgetGreetingFa, setWidgetGreetingFa] = useState<string>('');
  const [widgetActive, setWidgetActive] = useState<boolean>(true);
  const [allowedDomainsText, setAllowedDomainsText] = useState<string>('');

  const loadWizardState = useCallback(async () => {
    setLoading(true);
    try {
      const [settings, docs, assistant, widget] = await Promise.all([
        fetchV1WorkspaceSettings(idToken).catch(() => null),
        fetchV1KnowledgeDocuments(idToken).catch(() => []),
        fetchV1AssistantConfig(idToken).catch(() => null),
        fetchV1WidgetConfig(idToken).catch(() => null),
      ]);

      if (settings) {
        setDisplayNameFa(settings.displayNameFa || '');
        setSupportPhone(settings.supportPhone || '');
        setSupportEmail(settings.supportEmail || '');
        setWorkingHoursFa(settings.workingHoursFa || '');
        setPrimaryDomain(settings.primaryDomain || '');
      }

      setPublishedDocsCount(
        docs.filter((d) => d.status === 'published' && d.approvalState === 'published').length,
      );

      if (assistant) {
        setAssistantNameFa(assistant.assistantNameFa || '');
        setSystemInstructionFa(assistant.systemInstructionFa || '');
        setStrictGroundingMode(Boolean(assistant.strictGroundingMode));
      }

      if (widget) {
        setWidgetTitleFa(widget.widgetTitle || '');
        setWidgetGreetingFa(widget.welcomeMessage || '');
        setWidgetActive(Boolean(widget.isActive));
        setAllowedDomainsText((widget.allowedDomains ?? []).join(', '));
      }
    } finally {
      setLoading(false);
    }
  }, [idToken]);

  useEffect(() => {
    void loadWizardState();
  }, [loadWizardState, activeTenantSlug]);

  const steps: readonly OnboardingStepSummary[] = [
    {
      id: 'org',
      titleFa: '۱. پروفایل و برندینگ سازمان',
      descriptionFa: 'نام تجاری، تلفن، ساعات پاسخگویی و دامنه اصلی',
      completed: Boolean(displayNameFa.trim() && supportPhone.trim()),
    },
    {
      id: 'knowledge',
      titleFa: '۲. پایگاه دانش منتشرشده',
      descriptionFa:
        publishedDocsCount > 0
          ? `${publishedDocsCount} سند مرجع آماده پاسخگویی مستند`
          : 'حداقل یک سند مرجع منتشر کنید',
      completed: publishedDocsCount > 0,
    },
    {
      id: 'assistant',
      titleFa: '۳. تنظیم شخصیت و گاردریل هوش مصنوعی',
      descriptionFa: 'نام دستیار، دستورالعمل پایه و الزام استناد به منبع',
      completed: Boolean(assistantNameFa.trim() && systemInstructionFa.trim()),
    },
    {
      id: 'channels',
      titleFa: '۴. فعال‌سازی ویجت و درگاه مشتریان',
      descriptionFa: 'دامنه‌های مجاز ویجت وب‌سایت و پیام خوش‌آمدگویی',
      completed: widgetActive && Boolean(widgetTitleFa.trim()),
    },
  ];

  const completedCount = steps.filter((s) => s.completed).length;

  const handleSaveOrgStep = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await updateV1WorkspaceSettingsApi(
        {
          displayNameFa: displayNameFa.trim(),
          supportPhone: supportPhone.trim(),
          supportEmail: supportEmail.trim(),
          workingHoursFa: workingHoursFa.trim(),
          primaryDomain: primaryDomain.trim(),
        },
        idToken,
      );
      setFeedback({
        tone: 'success',
        message: 'مشخصات سازمان با موفقیت در سرور ذخیره شد.',
      });
      onWorkspaceUpdated?.();
      setActiveStep(1);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره مشخصات سازمان',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAssistantStep = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await updateV1AssistantConfig(
        {
          assistantNameFa: assistantNameFa.trim(),
          systemInstructionFa: systemInstructionFa.trim(),
          strictGroundingMode,
          versionLabelFa: 'بروزرسانی از طریق راهنمای راه‌اندازی',
        },
        idToken,
      );
      setFeedback({
        tone: 'success',
        message: 'پیکربندی دستیار هوشمند و نسخه پرامپت جدید ذخیره شد.',
      });
      onWorkspaceUpdated?.();
      setActiveStep(3);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات دستیار',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveChannelsStep = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const domains = allowedDomainsText
        .split(/[\n,]+/)
        .map((d) => d.trim())
        .filter(Boolean);
      await updateV1WidgetConfig(
        {
          widgetTitle: widgetTitleFa.trim(),
          welcomeMessage: widgetGreetingFa.trim(),
          isActive: widgetActive,
          allowedDomains: domains,
        },
        idToken,
      );
      setFeedback({
        tone: 'success',
        message: 'تنظیمات ویجت وب‌سایت و دامنه‌های مجاز با موفقیت فعال شد.',
      });
      onWorkspaceUpdated?.();
      setWizardOpen(false);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره پیکربندی ویجت',
      });
    } finally {
      setSaving(false);
    }
  };

  if (dismissedBanner && !wizardOpen) {
    return null;
  }

  return (
    <>
      <section
        data-testid="business-onboarding-checklist"
        className="rounded-xl border border-white/[0.09] bg-[#14171D] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#2563EB]/15 border border-[#3B82F6]/30 flex items-center justify-center text-[#60A5FA] shrink-0">
              <Wand2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs font-semibold text-[#F5F6F8]">
                چک‌لیست راه‌اندازی کسب‌وکار ({completedCount} از {steps.length} گام آماده)
              </h3>
              <p className="text-[11px] text-[#8B92A0]">
                تنظیم سریع هویت سازمان، پایگاه دانش، دستیار هوشمند و ویجت وب‌سایت از یک مسیر یکپارچه
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="open-onboarding-wizard-btn"
              onClick={() => {
                setFeedback(null);
                setWizardOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <span>باز کردن راهنمای گام‌به‌گام</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDismissedBanner(true)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] text-[#8B92A0] hover:text-[#F5F6F8] cursor-pointer"
            >
              بستن
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {steps.map((step, idx) => (
            <button
              key={step.id}
              type="button"
              onClick={() => {
                setActiveStep(idx);
                setFeedback(null);
                setWizardOpen(true);
              }}
              className="text-right rounded-lg border border-white/[0.08] bg-[#101216] hover:border-white/[0.18] p-3 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F5F6F8]">{step.titleFa}</span>
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    step.completed ? 'text-emerald-400' : 'text-[#4E5460]'
                  }`}
                />
              </div>
              <p className="mt-1 text-[11px] text-[#8B92A0] line-clamp-1">{step.descriptionFa}</p>
            </button>
          ))}
        </div>
      </section>

      <ModalDialog
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        title="راهنمای راه‌اندازی سریع کسب‌وکار"
        subtitle="هر گام مستقیماً در تنظیمات زنده سازمان ذخیره می‌شود."
      >
        <div className="space-y-4 text-xs" data-testid="business-onboarding-modal">
          {/* Stepper Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {steps.map((step, idx) => (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  setActiveStep(idx);
                  setFeedback(null);
                }}
                className={`px-2.5 py-2 rounded-lg border text-right transition-colors cursor-pointer ${
                  activeStep === idx
                    ? 'border-[#3B82F6] bg-[#2563EB]/15 text-[#F5F6F8] font-semibold'
                    : 'border-white/[0.08] bg-[#101216] text-[#A2A7B2] hover:text-[#F5F6F8]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate">{step.titleFa}</span>
                  {step.completed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : null}
                </div>
              </button>
            ))}
          </div>

          {feedback ? (
            <InlineFeedbackBanner tone={feedback.tone} message={feedback.message} />
          ) : null}

          {loading ? (
            <div className="py-8 text-center text-[#A2A7B2]">در حال بارگذاری تنظیمات سازمان...</div>
          ) : activeStep === 0 ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[#F5F6F8] font-semibold">
                <Building2 className="w-4 h-4 text-[#60A5FA]" />
                <span>هویت سازمانی و اطلاعات تماس</span>
              </div>
              <div>
                <label className="block text-[#A2A7B2] mb-1">نام نمایشی سازمان</label>
                <input
                  type="text"
                  data-testid="onboarding-display-name-input"
                  value={displayNameFa}
                  onChange={(e) => setDisplayNameFa(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#A2A7B2] mb-1">تلفن پشتیبانی</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={supportPhone}
                    onChange={(e) => setSupportPhone(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8]"
                  />
                </div>
                <div>
                  <label className="block text-[#A2A7B2] mb-1">ایمیل پشتیبانی</label>
                  <input
                    type="email"
                    dir="ltr"
                    value={supportEmail}
                    onChange={(e) => setSupportEmail(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#A2A7B2] mb-1">ساعات پاسخگویی</label>
                  <input
                    type="text"
                    value={workingHoursFa}
                    onChange={(e) => setWorkingHoursFa(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
                  />
                </div>
                <div>
                  <label className="block text-[#A2A7B2] mb-1">دامنه اصلی</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={primaryDomain}
                    onChange={(e) => setPrimaryDomain(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  data-testid="onboarding-save-org-btn"
                  onClick={() => void handleSaveOrgStep()}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'در حال ذخیره...' : 'ذخیره و گام بعد'}
                </button>
              </div>
            </div>
          ) : activeStep === 1 ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-[#F5F6F8] font-semibold">
                <BookOpen className="w-4 h-4 text-[#60A5FA]" />
                <span>پایگاه دانش مستند (RAG)</span>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-[#101216] p-4 space-y-2">
                <p className="text-[#F5F6F8] font-semibold">
                  تعداد اسناد منتشرشده فعلی: {publishedDocsCount} سند
                </p>
                <p className="text-[#A2A7B2] leading-relaxed">
                  دستیار هوشمند صرفاً به اسناد با وضعیت منتشرشده (Published) استناد می‌کند و اسناد پیش‌نویس یا بایگانی‌شده هرگز وارد پاسخ مشتری نمی‌شوند.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setWizardOpen(false);
                    onNavigate('knowledge');
                  }}
                  className="px-3.5 py-2 rounded-lg border border-white/[0.12] bg-[#1D2128] hover:bg-[#232831] text-[#F5F6F8] font-medium cursor-pointer"
                >
                  ورود به مدیریت پایگاه دانش و آپلود سند
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStep(2)}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer"
                >
                  ادامه به تنظیمات دستیار
                </button>
              </div>
            </div>
          ) : activeStep === 2 ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[#F5F6F8] font-semibold">
                <Sparkles className="w-4 h-4 text-[#60A5FA]" />
                <span>شخصیت و قوانین ایمنی دستیار هوشمند</span>
              </div>
              <div>
                <label className="block text-[#A2A7B2] mb-1">نام دستیار نمایش‌داده‌شده به مشتری</label>
                <input
                  type="text"
                  value={assistantNameFa}
                  onChange={(e) => setAssistantNameFa(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
                />
              </div>
              <div>
                <label className="block text-[#A2A7B2] mb-1">دستورالعمل سیستمی (System Prompt)</label>
                <textarea
                  rows={4}
                  value={systemInstructionFa}
                  onChange={(e) => setSystemInstructionFa(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] leading-relaxed"
                />
              </div>
              <label className="flex items-center gap-2 text-[#F5F6F8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictGroundingMode}
                  onChange={(e) => setStrictGroundingMode(e.target.checked)}
                  className="rounded border-white/20"
                />
                <span>الزام استناد سخت‌گیرانه به پایگاه دانش (امتناع از پاسخ بدون منبع)</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveAssistantStep()}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'در حال ذخیره...' : 'ذخیره نسخه پرامپت و گام بعد'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[#F5F6F8] font-semibold">
                <Globe className="w-4 h-4 text-[#60A5FA]" />
                <span>فعال‌سازی ویجت وب‌سایت و پرتال مشتریان</span>
              </div>
              <div>
                <label className="block text-[#A2A7B2] mb-1">عنوان سربرگ ویجت</label>
                <input
                  type="text"
                  value={widgetTitleFa}
                  onChange={(e) => setWidgetTitleFa(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
                />
              </div>
              <div>
                <label className="block text-[#A2A7B2] mb-1">پیام خوش‌آمدگویی اولیه</label>
                <input
                  type="text"
                  value={widgetGreetingFa}
                  onChange={(e) => setWidgetGreetingFa(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
                />
              </div>
              <div>
                <label className="block text-[#A2A7B2] mb-1">دامنه‌های مجاز (جداشده با کاما)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={allowedDomainsText}
                  onChange={(e) => setAllowedDomainsText(e.target.value)}
                  placeholder="arasbdiesel.com, localhost"
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8]"
                />
              </div>
              <label className="flex items-center gap-2 text-[#F5F6F8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={widgetActive}
                  onChange={(e) => setWidgetActive(e.target.checked)}
                />
                <span>ویجت وب‌سایت در دامنه‌های مجاز فعال باشد</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  data-testid="onboarding-finish-btn"
                  onClick={() => void handleSaveChannelsStep()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'در حال ذخیره...' : 'تکمیل راه‌اندازی و ذخیره'}
                </button>
              </div>
            </div>
          )}
        </div>
      </ModalDialog>
    </>
  );
}
