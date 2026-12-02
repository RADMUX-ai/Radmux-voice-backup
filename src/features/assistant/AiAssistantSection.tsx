import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Sparkles,
  ShieldCheck,
  History,
  Send,
  BookOpen,
  RotateCcw,
  Save,
  Sliders,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { OperatorNavKey } from '../../types/workspace.ts';
import {
  executeV1AiAssistantQuery,
  fetchV1AssistantConfig,
  fetchV1AssistantRuns,
  fetchV1AssistantVersions,
  rollbackV1AssistantVersion,
  updateV1AssistantConfig,
  type V1AiRunDto,
  type V1AiTurnDto,
  type V1AssistantConfigDto,
  type V1AssistantPromptVersionDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  PageHeader,
  SegmentedControl,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

type AssistantTabKey =
  | 'overview'
  | 'instructions'
  | 'guardrails'
  | 'playground'
  | 'versions';

const PLAYGROUND_PRESETS: readonly string[] = [
  'مشخصات موتور و گیربکس کامیونت کاما ۶ تن چیست؟',
  'شرایط گارانتی محصولات آراسب دیزل چند سال یا چند کیلومتر است؟',
  'قیمت نهایی و مبلغ پیش‌پرداخت بخشنامه کاما چقدر است؟',
];

export function AiAssistantSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { onNavigate, idToken } = props;

  const [activeTab, setActiveTab] = useState<AssistantTabKey>('overview');
  const [config, setConfig] = useState<V1AssistantConfigDto | null>(null);
  const [versions, setVersions] = useState<readonly V1AssistantPromptVersionDto[]>([]);
  const [runs, setRuns] = useState<readonly V1AiRunDto[]>([]);
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [versionLabelInput, setVersionLabelInput] = useState<string>('');
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  // Live Playground state
  const [queryText, setQueryText] = useState<string>(PLAYGROUND_PRESETS[0]);
  const [runningQuery, setRunningQuery] = useState<boolean>(false);
  const [lastTurnResult, setLastTurnResult] = useState<V1AiTurnDto | null>(null);

  const loadAssistantWorkspace = useCallback(async () => {
    try {
      const [cfg, verList, runList] = await Promise.all([
        fetchV1AssistantConfig(idToken),
        fetchV1AssistantVersions(idToken).catch(() => []),
        fetchV1AssistantRuns(idToken).catch(() => []),
      ]);
      setConfig(cfg);
      setVersions(verList);
      setRuns(runList);
    } catch {
      // Keep graceful state
    }
  }, [idToken]);

  useEffect(() => {
    void loadAssistantWorkspace();
  }, [loadAssistantWorkspace]);

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!config || savingConfig) return;
    setSavingConfig(true);
    setFeedback(null);
    try {
      const updated = await updateV1AssistantConfig(
        {
          assistantNameFa: config.assistantNameFa,
          systemInstructionFa: config.systemInstructionFa,
          temperature: config.temperature,
          confidenceThreshold: config.confidenceThreshold,
          strictGroundingMode: config.strictGroundingMode,
          priceDisclosurePolicy: config.priceDisclosurePolicy,
          abstainOnMissingCitation: config.abstainOnMissingCitation,
          autoCreateTicketOnHandoff: config.autoCreateTicketOnHandoff,
          versionLabelFa:
            versionLabelInput.trim() ||
            `بروزرسانی تنظیمات (${new Date().toLocaleTimeString('fa-IR', {
              hour: '2-digit',
              minute: '2-digit',
            })})`,
        },
        idToken,
      );
      setConfig(updated);
      setVersionLabelInput('');
      const verList = await fetchV1AssistantVersions(idToken).catch(() => []);
      setVersions(verList);
      setFeedback({
        tone: 'success',
        message: 'تنظیمات دستیار هوشمند ذخیره شد و نسخه جدید در تاریخچه ثبت گردید.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات دستیار',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAlignRuntimeModels = async () => {
    if (!config || savingConfig) return;
    setSavingConfig(true);
    setFeedback(null);
    try {
      await updateV1AssistantConfig(
        {
          primaryModel: 'gemini-3.5-flash-lite',
          embeddingModel: 'gemini-embedding-2',
          changeNote:
            'همسان‌سازی text_model و embedding_model با مدل‌های تأییدشده Runtime پس از آزمون زنده Production',
          versionLabelFa: 'همسان‌سازی مدل‌های Text و Embedding با Runtime',
        },
        idToken,
      );

      const verified = await fetchV1AssistantConfig(idToken);
      const aligned =
        verified.primaryModel === 'gemini-3.5-flash-lite' &&
        verified.embeddingModel === 'gemini-embedding-2';
      if (!aligned) {
        throw new Error(
          'ذخیره تنظیمات پاسخ موفق داد، اما Read-after-write با مدل‌های Runtime همسان نیست. وضعیت را دوباره بررسی کنید.',
        );
      }

      setConfig(verified);
      const verList = await fetchV1AssistantVersions(idToken).catch(() => []);
      setVersions(verList);
      setFeedback({
        tone: 'success',
        message:
          'مدل‌های Text و Embedding از API تنظیمات ذخیره و دوباره خوانده شدند؛ مقادیر ذخیره‌شده با Runtime تأییدشده یکسان است. Voice تا پذیرش زنده جداگانه باقی می‌ماند.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'همسان‌سازی مدل‌های Runtime ناموفق بود.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRollbackVersion = async (versionId: string, versionNumber: number) => {
    if (rollingBackId) return;
    setRollingBackId(versionId);
    setFeedback(null);
    try {
      const restored = await rollbackV1AssistantVersion(versionId, idToken);
      setConfig(restored);
      const verList = await fetchV1AssistantVersions(idToken).catch(() => []);
      setVersions(verList);
      setFeedback({
        tone: 'success',
        message: `پیکربندی دستیار به نسخه v${versionNumber} بازگردانی شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بازگردانی نسخه',
      });
    } finally {
      setRollingBackId(null);
    }
  };

  const handleRunPlaygroundQuery = async (e: FormEvent) => {
    e.preventDefault();
    if (!queryText.trim() || runningQuery) return;
    setRunningQuery(true);
    setFeedback(null);
    try {
      const res = await executeV1AiAssistantQuery(queryText.trim(), idToken);
      setLastTurnResult(res);
      const updatedRuns = await fetchV1AssistantRuns(idToken).catch(() => []);
      setRuns(updatedRuns);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در اجرای پرسش آزمایشی',
      });
    } finally {
      setRunningQuery(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="ai-assistant-section">
      <PageHeader
        title="دستیار هوشمند"
        subtitle="پیکربندی هویت، دستورالعمل‌های پاسخگویی، قوانین استناد به پایگاه دانش، سیاست‌های ارجاع به کارشناس و آزمایشگاه زنده"
        actions={
          <SegmentedControl
            ariaLabel="بخش‌های مرکز کنترل دستیار هوشمند"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { id: 'overview', label: 'نمای کلی و هویت' },
              { id: 'instructions', label: 'دستورالعمل‌ها و دانش' },
              { id: 'guardrails', label: 'سیاست‌ها و ارجاع' },
              { id: 'playground', label: 'آزمایشگاه گفتگو' },
              { id: 'versions', label: 'تاریخچه نسخه‌ها', count: versions.length },
            ]}
            size="sm"
          />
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
        {/* Left/Right Main Configuration Area (7 cols) */}
        <div className="lg:col-span-7 space-y-5">
          {activeTab === 'overview' && config ? (
            <SurfacePanel
              title="هویت و وضعیت عملیاتی دستیار هوشمند"
              subtitle="تنظیم نام تجاری، مدل پردازش زبانی و خلاصه رفتار پاسخگویی"
            >
              <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      نام نمایشی دستیار در گفتگوها
                    </label>
                    <input
                      type="text"
                      value={config.assistantNameFa}
                      onChange={(e) =>
                        setConfig({ ...config, assistantNameFa: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      مدل اصلی پاسخگویی
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      readOnly
                      value={config.primaryModel}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      مدل معنایی Embedding
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      readOnly
                      value={config.embeddingModel ?? 'نامشخص'}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-600"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      مدل ذخیره‌شده Voice (منتظر آزمون زنده)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      readOnly
                      value={config.voiceModel ?? 'نامشخص'}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-600"
                    />
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                      Runtime فعلی: gemini-3.1-flash-live-preview؛ پس از آزمون واقعی Gemini Live همسان‌سازی می‌شود.
                    </p>
                  </div>
                </div>

                {config.primaryModel !== 'gemini-3.5-flash-lite' ||
                config.embeddingModel !== 'gemini-embedding-2' ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-semibold text-amber-900">اختلاف تنظیمات DB و Runtime</div>
                      <p className="text-amber-800 leading-relaxed">
                        مقادیر ذخیره‌شده هنوز با مدل‌های تأییدشده Runtime یکسان نیستند.
                        همسان‌سازی فقط برای نقش دارای مجوز تنظیمات سازمان مجاز است.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAlignRuntimeModels()}
                      disabled={savingConfig}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingConfig ? 'در حال همسان‌سازی...' : 'همسان‌سازی با Runtime'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-emerald-700">
                    پیکربندی DB و Runtime برای Text و Embedding همسان است؛ Voice پس از پذیرش زنده بررسی می‌شود.
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
                    <span className="text-slate-400">استناد اجباری به منابع</span>
                    <div>
                      <StatusDotText
                        label={config.strictGroundingMode ? 'فعال و سخت‌گیرانه' : 'انعطاف‌پذیر'}
                        tone={config.strictGroundingMode ? 'success' : 'warning'}
                      />
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
                    <span className="text-slate-400">آستانه اطمینان پاسخ</span>
                    <div className="text-sm font-semibold text-slate-900 tabular-nums">
                      %{Math.round(config.confidenceThreshold * 100)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
                    <span className="text-slate-400">تیکت خودکار هنگام ارجاع</span>
                    <div>
                      <StatusDotText
                        label={config.autoCreateTicketOnHandoff ? 'فعال' : 'غیرفعال'}
                        tone={config.autoCreateTicketOnHandoff ? 'brand' : 'neutral'}
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200/75 flex items-center justify-end">
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingConfig ? 'در حال ذخیره...' : 'ذخیره تغییرات'}</span>
                  </button>
                </div>
              </form>
            </SurfacePanel>
          ) : null}

          {activeTab === 'instructions' && config ? (
            <SurfacePanel
              title="دستورالعمل‌های سیستمی و لحن پاسخگویی"
              subtitle="تعیین شخصیت، لحن رسمی فارسی و نحوه استفاده از اسناد پایگاه دانش"
            >
              <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    دستورالعمل اصلی دستیار (System Prompt)
                  </label>
                  <textarea
                    rows={7}
                    value={config.systemInstructionFa}
                    onChange={(e) =>
                      setConfig({ ...config, systemInstructionFa: e.target.value })
                    }
                    className="w-full rounded-xl border border-slate-200 p-3.5 text-slate-900 leading-relaxed focus:border-[#0066CC] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      دما و خلاقیت پاسخ (Temperature: {config.temperature})
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="0.8"
                      step="0.05"
                      value={config.temperature}
                      onChange={(e) =>
                        setConfig({ ...config, temperature: Number(e.target.value) })
                      }
                      className="w-full accent-[#0066CC]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      برچسب نسخه جدید در تاریخچه
                    </label>
                    <input
                      type="text"
                      value={versionLabelInput}
                      onChange={(e) => setVersionLabelInput(e.target.value)}
                      placeholder="مثال: بهینه‌سازی لحن پاسخگویی فروش"
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200/75 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => onNavigate('knowledge')}
                    className="text-[#0066CC] hover:underline font-medium cursor-pointer"
                  >
                    مدیریت منابع در پایگاه دانش
                  </button>
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>ذخیره و ثبت نسخه</span>
                  </button>
                </div>
              </form>
            </SurfacePanel>
          ) : null}

          {activeTab === 'guardrails' && config ? (
            <SurfacePanel
              title="سیاست‌های کنترل قیمت، ایمنی و ارجاع به کارشناس"
              subtitle="تنظیم مرزهای مجاز پاسخگویی خودکار و شرایط انتقال گفتگو به تیم فروش"
            >
              <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      سیاست افشای قیمت و شرایط بخشنامه
                    </label>
                    <select
                      value={config.priceDisclosurePolicy}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          priceDisclosurePolicy: e.target
                            .value as V1AssistantConfigDto['priceDisclosurePolicy'],
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                    >
                      <option value="strict_verification_first">
                        سخت‌گیرانه — امتناع از قیمت قطعی و ارجاع به کارشناس فروش
                      </option>
                      <option value="allow_catalog_ranges">
                        اعلام محدوده قیمت کاتالوگ‌های منتشرشده
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      حداقل امتیاز اطمینان شواهد ({Math.round(config.confidenceThreshold * 100)}%)
                    </label>
                    <input
                      type="range"
                      min="0.3"
                      max="0.95"
                      step="0.05"
                      value={config.confidenceThreshold}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          confidenceThreshold: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#0066CC] mt-2"
                    />
                  </div>
                </div>

                <div className="space-y-2.5 pt-2">
                  <label className="flex items-center gap-2.5 text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.strictGroundingMode}
                      onChange={(e) =>
                        setConfig({ ...config, strictGroundingMode: e.target.checked })
                      }
                      className="rounded border-slate-300 text-[#0066CC]"
                    />
                    <span>پاسخگویی صرفاً بر اساس اسناد تاییدشده پایگاه دانش (Strict Grounding)</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.abstainOnMissingCitation}
                      onChange={(e) =>
                        setConfig({ ...config, abstainOnMissingCitation: e.target.checked })
                      }
                      className="rounded border-slate-300 text-[#0066CC]"
                    />
                    <span>امتناع ایمن در صورت نبود منبع مستند مرتبط</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.autoCreateTicketOnHandoff}
                      onChange={(e) =>
                        setConfig({ ...config, autoCreateTicketOnHandoff: e.target.checked })
                      }
                      className="rounded border-slate-300 text-[#0066CC]"
                    />
                    <span>ثبت خودکار تیکت پیگیری هنگام ارجاع گفتگو به کارشناس انسانی</span>
                  </label>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>قواعد ایمنی فعال:</span>
                  </div>
                  <ul className="list-disc pr-4 space-y-1 text-slate-600">
                    {config.safetyGuardrailsFa.map((rule) => (
                      <li key={rule}>{rule}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-slate-200/75 flex items-center justify-end">
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>ذخیره سیاست‌ها</span>
                  </button>
                </div>
              </form>
            </SurfacePanel>
          ) : null}

          {activeTab === 'playground' ? (
            <SurfacePanel
              title="گزارش آخرین اجراهای آزمایشی دستیار"
              subtitle="سوابق پاسخ‌های تولیدشده، میزان اطمینان و زمان پاسخگویی"
              noPadding
            >
              {runs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  هنوز پرسشی در آزمایشگاه اجرا نشده است. از پنل سمت چپ یک پرسش آزمایشی ارسال کنید.
                </div>
              ) : (
                <ul className="divide-y divide-slate-200/75 text-xs">
                  {runs.slice(0, 6).map((r) => (
                    <li key={r.id} className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{r.queryText}</span>
                        <StatusDotText
                          label={r.handoffTriggered ? 'ارجاع به کارشناس' : 'پاسخ مستند'}
                          tone={r.handoffTriggered ? 'warning' : 'success'}
                        />
                      </div>
                      <p className="text-slate-600 line-clamp-2 leading-relaxed">
                        {r.responseText}
                      </p>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        زمان پردازش: {r.latencyMs}ms · منابع استنادشده: {r.citations.length} مورد
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SurfacePanel>
          ) : null}

          {activeTab === 'versions' ? (
            <SurfacePanel
              title="تاریخچه نسخه‌های دستورالعمل و پیکربندی"
              subtitle="امکان بازگردانی سریع به نسخه‌های قبلی در صورت نیاز"
              noPadding
            >
              <ul className="divide-y divide-slate-200/75 text-xs">
                {versions.map((ver) => (
                  <li
                    key={ver.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <code
                          dir="ltr"
                          className="font-mono font-semibold text-slate-900"
                        >
                          v{ver.versionNumber}
                        </code>
                        <span className="font-semibold text-slate-900">{ver.labelFa}</span>
                        {ver.isActive ? (
                          <StatusDotText label="نسخه فعال" tone="success" />
                        ) : null}
                      </div>
                      <p className="text-slate-500 line-clamp-1">{ver.systemInstructionFa}</p>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        ثبت توسط {ver.createdByName} · آستانه اطمینان:{' '}
                        {Math.round(ver.confidenceThreshold * 100)}%
                      </div>
                    </div>

                    {!ver.isActive ? (
                      <button
                        type="button"
                        disabled={rollingBackId === ver.id}
                        onClick={() => void handleRollbackVersion(ver.id, ver.versionNumber)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>بازگردانی به این نسخه</span>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </SurfacePanel>
          ) : null}
        </div>

        {/* Right/Left Always-Available Live Test Playground (5 cols) */}
        <div className="lg:col-span-5">
          <SurfacePanel
            title="آزمایشگاه زنده دستیار هوشمند"
            subtitle="بررسی بلادرنگ نحوه بازیابی اسناد، پاسخگویی و تصمیم‌گیری ارجاع"
            actions={<Sparkles className="w-4 h-4 text-[#0066CC]" />}
          >
            <div className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <span className="text-[11px] text-slate-400">نمونه پرسش‌های آماده:</span>
                <div className="flex flex-wrap gap-1.5">
                  {PLAYGROUND_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQueryText(preset)}
                      className="text-right px-2.5 py-1.5 rounded-lg border border-slate-200/90 bg-slate-50/70 hover:bg-white text-[11px] text-slate-700 transition-colors cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <form onSubmit={(e) => void handleRunPlaygroundQuery(e)} className="space-y-3">
                <div>
                  <label htmlFor="playground-query-input" className="sr-only">
                    متن پرسش آزمایشی
                  </label>
                  <textarea
                    id="playground-query-input"
                    rows={3}
                    value={queryText}
                    onChange={(e) => setQueryText(e.target.value)}
                    placeholder="پرسش مشتری را برای آزمایش رفتار دستیار وارد کنید..."
                    className="w-full rounded-xl border border-slate-200 p-3 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={runningQuery || !queryText.trim()}
                  data-testid="run-ai-playground-btn"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {runningQuery ? 'در حال بازیابی شواهد و تولید پاسخ...' : 'اجرای تست پاسخگویی'}
                  </span>
                </button>
              </form>

              {lastTurnResult ? (
                <div
                  data-testid="ai-playground-result-card"
                  className="pt-4 border-t border-slate-200/80 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <StatusDotText
                      label={
                        lastTurnResult.handoffTriggered
                          ? 'امتناع ایمن و ارجاع به کارشناس'
                          : 'پاسخ مستند به پایگاه دانش'
                      }
                      tone={lastTurnResult.handoffTriggered ? 'warning' : 'success'}
                    />
                    {lastTurnResult.confidence !== null ? (
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        اطمینان شواهد: %{Math.round(lastTurnResult.confidence * 100)}
                      </span>
                    ) : null}
                  </div>

                  <div className="rounded-xl bg-sky-50/70 border border-sky-200/80 p-3.5 text-slate-900 leading-relaxed whitespace-pre-line">
                    {lastTurnResult.responseText}
                  </div>

                  {lastTurnResult.handoffTriggered && lastTurnResult.handoffReason ? (
                    <div className="rounded-xl bg-amber-50/90 border border-amber-200 p-3 text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">علت ارجاع به کارشناس انسانی:</div>
                        <div className="text-amber-900 mt-0.5">{lastTurnResult.handoffReason}</div>
                      </div>
                    </div>
                  ) : null}

                  {lastTurnResult.citations.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                        <BookOpen className="w-3.5 h-3.5 text-[#0066CC]" />
                        <span>منابع استنادشده از پایگاه دانش:</span>
                      </div>
                      {lastTurnResult.citations.map((cit, idx) => (
                        <div
                          key={`${cit.sourceCode}-${idx}`}
                          className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-slate-900">{cit.sourceTitle}</span>
                            <code dir="ltr" className="font-mono text-[11px] text-[#0066CC]">
                              {cit.sourceCode}
                            </code>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            {cit.excerpt}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </SurfacePanel>
        </div>
      </div>
    </div>
  );
}
