import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  FileCode2,
  Filter,
  FlaskConical,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  fetchV1EnvironmentDiagnostics,
  fetchV1ProductReadinessMatrix,
  type V1CapabilityLayerStateDto,
  type V1EnvironmentDiagnosticsDto,
  type V1ProductCapabilityStatus,
  type V1ProductHealthCapabilityItemDto,
  type V1ProductHealthReadinessMatrixDto,
} from '../../lib/api/v1-client.ts';

interface ProductHealthCenterSectionProps {
  readonly idToken?: string | null;
  readonly demoFixturesEnabled?: boolean;
  readonly isDevRuntime?: boolean;
}

const STATUS_META: Record<
  V1ProductCapabilityStatus,
  {
    readonly labelFa: string;
    readonly shortFa: string;
    readonly badgeClass: string;
    readonly dotClass: string;
  }
> = {
  LIVE: {
    labelFa: 'LIVE — عملیاتی و راستی‌آزمایی‌شده',
    shortFa: 'LIVE',
    badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-400',
  },
  PARTIAL: {
    labelFa: 'PARTIAL — نیمه‌کامل / نیازمند تایید زنده',
    shortFa: 'PARTIAL',
    badgeClass: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-400',
  },
  DEMO: {
    labelFa: 'DEMO — سندباکس توسعه محلی',
    shortFa: 'DEMO',
    badgeClass: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
    dotClass: 'bg-sky-400',
  },
  BLOCKED: {
    labelFa: 'BLOCKED — مسدود در زیرساخت/اعتبارنامه',
    shortFa: 'BLOCKED',
    badgeClass: 'bg-rose-500/10 text-rose-300 border-rose-500/30',
    dotClass: 'bg-rose-400',
  },
  NOT_BUILT: {
    labelFa: 'NOT_BUILT — پیاده‌سازی‌نشده',
    shortFa: 'NOT_BUILT',
    badgeClass: 'bg-white/[0.05] text-[#A2A7B2] border-white/[0.12]',
    dotClass: 'bg-[#737A87]',
  },
};

const LAYER_STATE_META: Record<
  V1CapabilityLayerStateDto,
  { readonly label: string; readonly className: string }
> = {
  VERIFIED: {
    label: 'تاییدشده',
    className: 'text-emerald-300 border-emerald-500/25 bg-emerald-500/10',
  },
  SANDBOX_ONLY: {
    label: 'سندباکس',
    className: 'text-sky-300 border-sky-500/25 bg-sky-500/10',
  },
  PARTIAL: {
    label: 'نیمه‌کامل',
    className: 'text-amber-300 border-amber-500/25 bg-amber-500/10',
  },
  BLOCKED: {
    label: 'مسدود',
    className: 'text-rose-300 border-rose-500/25 bg-rose-500/10',
  },
  NOT_APPLICABLE: {
    label: 'غیرمرتبط',
    className: 'text-[#737A87] border-white/[0.08] bg-[#101216]',
  },
};

const DOMAIN_BASE_OPTIONS: readonly {
  readonly key: 'all' | V1ProductHealthCapabilityItemDto['domain'];
  readonly labelFa: string;
}[] = [
  { key: 'all', labelFa: 'همه حوزه‌ها' },
  { key: 'auth_tenancy', labelFa: 'احراز هویت و RBAC' },
  { key: 'admin_workspace', labelFa: 'پنل اپراتور (App A)' },
  { key: 'customer_portal', labelFa: 'پرتال مشتری (App B)' },
  { key: 'ai_rag_voice', labelFa: 'هوش مصنوعی، RAG و صوت' },
  { key: 'widget_channels', labelFa: 'ویجت و کانال‌ها' },
  { key: 'database_ops', labelFa: 'پایگاه داده و عملیات' },
];

export const ProductHealthCenterSection: React.FC<ProductHealthCenterSectionProps> = ({
  idToken,
  demoFixturesEnabled = false,
  isDevRuntime = false,
}) => {
  const [matrix, setMatrix] = useState<V1ProductHealthReadinessMatrixDto | null>(null);
  const [envDiag, setEnvDiag] = useState<V1EnvironmentDiagnosticsDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState<
    'all' | V1ProductHealthCapabilityItemDto['domain']
  >('all');
  const [statusFilter, setStatusFilter] = useState<'all' | V1ProductCapabilityStatus>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const loadMatrix = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [matrixResult, diagResult] = await Promise.allSettled([
        fetchV1ProductReadinessMatrix(idToken),
        fetchV1EnvironmentDiagnostics(idToken),
      ]);
      if (diagResult.status === 'fulfilled') {
        setEnvDiag(diagResult.value);
      }
      if (matrixResult.status === 'fulfilled') {
        setMatrix(matrixResult.value);
      } else {
        setErrorMessage(
          matrixResult.reason instanceof Error
            ? matrixResult.reason.message
            : 'خطا در بارگذاری ماتریس سلامت محصول',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [idToken]);

  useEffect(() => {
    void loadMatrix();
  }, [loadMatrix]);

  const filteredCapabilities = useMemo(() => {
    if (!matrix) return [];
    const q = searchQuery.trim().toLowerCase();
    return matrix.capabilities.filter((item) => {
      if (domainFilter !== 'all' && item.domain !== domainFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.nameFa.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.verificationEvidence.toLowerCase().includes(q) ||
        (item.summaryFa ?? '').toLowerCase().includes(q) ||
        item.domainLabelFa.toLowerCase().includes(q) ||
        (item.evidence?.relatedFiles ?? []).some((f) => f.toLowerCase().includes(q)) ||
        (item.evidence?.relatedTests ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [matrix, domainFilter, statusFilter, searchQuery]);

  const runtimeLabelFa =
    demoFixturesEnabled && isDevRuntime
      ? 'داده‌های نمونه محلی فعال با انتخاب صریح (Explicit Local Fixtures)'
      : envDiag?.dataMode === 'live_supabase' || matrix?.runtimeMode === 'live_supabase'
        ? 'متصل به پایگاه داده Supabase (بدون ادعای LIVE خودکار)'
        : envDiag?.dataMode === 'sandbox_memory'
          ? 'حالت شبیه‌ساز حافظه (Sandbox Memory — صفر قابلیت LIVE)'
          : 'پایگاه داده در این محیط تنظیم نشده است (Unconfigured Preview)';

  const clientDataSourceState = errorMessage
    ? {
        code: 'failed_api_request',
        labelFa: 'خطا در درخواست API',
        badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
      }
    : demoFixturesEnabled && isDevRuntime
      ? {
          code: 'explicit_local_fixtures',
          labelFa: 'فیکسچر محلی با انتخاب صریح کاربر',
          badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
        }
      : envDiag?.dataMode === 'unconfigured'
        ? {
            code: 'unconfigured_backend',
            labelFa: 'بک‌اند بدون پایگاه داده (Preview)',
            badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
          }
        : {
            code: 'live_backend_data',
            labelFa: 'داده دریافتی از API سرور',
            badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
          };

  return (
    <div className="space-y-6" dir="rtl" data-testid="product-health-center">
      {/* Header Banner — Zero arbitrary percentages */}
      <div className="rounded-xl border border-white/[0.08] bg-[#14171D] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-teal-400">
              <ShieldCheck className="h-4 w-4" />
              <span>مرکز سلامت مهندسی و شواهد راستی‌آزمایی</span>
              {matrix && (
                <span className="rounded-md border border-white/[0.10] bg-[#101216] px-2.5 py-0.5 text-[11px] font-medium text-[#A2A7B2]">
                  {runtimeLabelFa}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-[#F5F6F8]">
              ماتریس وضعیت واقعی ماژول‌ها (App A + App B + Widget + Infrastructure)
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#A2A7B2]">
              این مرکز بدون درصدهای نمایشی یا تخمینی، وضعیت واقعی هر قابلیت را در لایه‌های UI،
              API، پایگاه داده، احراز هویت/RLS، فضای ذخیره‌سازی، ارائه‌دهنده خارجی، کارگر پس‌زمینه و
              استقرار نمایش می‌دهد. وضعیت LIVE فقط با شواهد راستی‌آزمایی زنده سمت سرور صادر می‌شود.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {matrix && (
              <div className="rounded-lg border border-white/[0.10] bg-[#101216] px-4 py-2 text-right">
                <div className="text-[11px] font-medium text-[#A2A7B2]">کل قابلیت‌های رصدشده</div>
                <div className="text-xl font-black text-[#F5F6F8] tabular-nums">
                  {matrix.counts.total}{' '}
                  <span className="text-xs font-medium text-[#737A87]">ماژول</span>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => void loadMatrix()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1A1E26] px-3.5 py-2.5 text-xs font-semibold text-[#F5F6F8] hover:bg-[#232833] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>بروزرسانی شواهد</span>
            </button>
          </div>
        </div>

        {/* Honest Status Counters */}
        {matrix && (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(
              [
                {
                  key: 'LIVE' as const,
                  title: 'LIVE (عملیاتی)',
                  hint: 'تایید زنده سمت سرور',
                  count: matrix.counts.live,
                  icon: CheckCircle2,
                  color: 'emerald',
                },
                {
                  key: 'PARTIAL' as const,
                  title: 'PARTIAL (نیمه‌کامل)',
                  hint: 'وابستگی یا تایید زنده باقی‌مانده',
                  count: matrix.counts.partial,
                  icon: Clock,
                  color: 'amber',
                },
                {
                  key: 'DEMO' as const,
                  title: 'DEMO (سندباکس)',
                  hint: 'حافظه توسعه محلی',
                  count: matrix.counts.demo,
                  icon: Sparkles,
                  color: 'sky',
                },
                {
                  key: 'BLOCKED' as const,
                  title: 'BLOCKED (مسدود)',
                  hint: 'نیاز به اعتبارنامه یا زیرساخت',
                  count: matrix.counts.blocked,
                  icon: AlertTriangle,
                  color: 'rose',
                },
                {
                  key: 'NOT_BUILT' as const,
                  title: 'NOT_BUILT',
                  hint: 'خارج از پیاده‌سازی فعلی',
                  count: matrix.counts.notBuilt,
                  icon: Layers,
                  color: 'slate',
                },
              ] as const
            ).map((card) => {
              const Icon = card.icon;
              const isSelected = statusFilter === card.key;
              const activeStyles =
                card.color === 'emerald'
                  ? 'border-emerald-400 bg-emerald-500/15'
                  : card.color === 'amber'
                    ? 'border-amber-400 bg-amber-500/15'
                    : card.color === 'sky'
                      ? 'border-sky-400 bg-sky-500/15'
                      : card.color === 'rose'
                        ? 'border-rose-400 bg-rose-500/15'
                        : 'border-white/30 bg-white/[0.08]';
              const titleColor =
                card.color === 'emerald'
                  ? 'text-emerald-300'
                  : card.color === 'amber'
                    ? 'text-amber-300'
                    : card.color === 'sky'
                      ? 'text-sky-300'
                      : card.color === 'rose'
                        ? 'text-rose-300'
                        : 'text-[#A2A7B2]';
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setStatusFilter(isSelected ? 'all' : card.key)}
                  className={`rounded-lg border p-3 text-right transition cursor-pointer ${
                    isSelected
                      ? activeStyles
                      : 'border-white/[0.08] bg-[#101216] hover:border-white/[0.20]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold ${titleColor}`}>{card.title}</span>
                    <Icon className={`h-4 w-4 ${titleColor}`} />
                  </div>
                  <div className="mt-1 text-2xl font-black text-[#F5F6F8] tabular-nums">
                    {card.count}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#737A87]">{card.hint}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Safe Runtime Infrastructure Diagnostics (Zero Secrets Exposed) */}
      {envDiag && (
        <section
          aria-label="تشخیص امن محیط اجرایی سرور"
          data-testid="runtime-env-diagnostics-card"
          className="rounded-xl border border-white/[0.08] bg-[#14171D] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#F5F6F8]">
                وضعیت امن محیط اجرایی و مخزن داده (GET /api/v1/diagnostics/env)
              </h3>
              <p className="text-[11px] text-[#A2A7B2] mt-0.5">
                گزارش فقط وضعیت‌های بولی و شواهد راستی‌آزمایی را نمایش می‌دهد و هرگز مقدار کلیدها یا اسرار را افشا نمی‌کند.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="health-client-data-source"
                data-source-state={clientDataSourceState.code}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${clientDataSourceState.badgeClass}`}
              >
                {clientDataSourceState.labelFa}
              </span>
              <span
                dir="ltr"
                className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                  envDiag.dataMode === 'live_supabase'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : envDiag.dataMode === 'sandbox_memory'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {envDiag.dataMode} · {envDiag.selectedRepositoryType}
              </span>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-white/[0.08] bg-[#101216] p-3 space-y-1">
              <dt className="text-[11px] text-[#737A87]">محیط، Sandbox و فیکسچر کلاینت</dt>
              <dd dir="ltr" className="font-mono font-semibold text-[#F5F6F8] text-right">
                {envDiag.runtimeEnvironment.nodeEnv} · sandbox={String(envDiag.sandboxEnabled)} · fixtures={String(demoFixturesEnabled)}
              </dd>
              <p className="text-[11px] text-[#A2A7B2]">{envDiag.sandboxPolicy}</p>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#101216] p-3 space-y-1">
              <dt className="text-[11px] text-[#737A87]">Supabase PostgreSQL و کلاینت عمومی</dt>
              <dd dir="ltr" className="font-mono font-semibold text-[#F5F6F8] text-right">
                db={envDiag.databaseHealth.status} ({envDiag.databaseHealth.verificationStatus ?? 'NOT_TESTED'})
              </dd>
              <p className="text-[11px] text-[#A2A7B2]" dir="ltr">
                publicClient={String(envDiag.publicSupabaseClient?.configured ?? false)} ·{' '}
                {envDiag.databaseHealth.safeErrorCode ??
                  envDiag.supabaseDatabase.safeErrorCode ??
                  envDiag.supabaseDatabase.verificationStatus ??
                  'CONFIGURED_UNVERIFIED'}
              </p>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#101216] p-3 space-y-1">
              <dt className="text-[11px] text-[#737A87]">Firebase Auth و Gemini Live</dt>
              <dd dir="ltr" className="font-mono font-semibold text-[#F5F6F8] text-right">
                fb={envDiag.firebaseAuth.verificationStatus ?? 'BLOCKED'} · live={envDiag.geminiLiveTokenProvisioning.verificationStatus ?? 'BLOCKED'}
              </dd>
              <p className="text-[11px] text-[#A2A7B2]" dir="ltr">
                model: {envDiag.geminiLiveTokenProvisioning.model ?? '—'}
              </p>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#101216] p-3 space-y-1">
              <dt className="text-[11px] text-[#737A87]">Storage و کارگر پس‌زمینه</dt>
              <dd dir="ltr" className="font-mono font-semibold text-[#F5F6F8] text-right">
                storage={envDiag.storageAvailability.status} ({envDiag.storageAvailability.verificationStatus ?? 'NOT_TESTED'})
              </dd>
              <p className="text-[11px] text-[#A2A7B2]" dir="ltr">
                worker={String(envDiag.workerScheduling.workerSecretConfigured)} · scheduler={envDiag.workerScheduling.verificationStatus ?? 'NOT_TESTED'}
              </p>
            </div>
          </dl>
        </section>
      )}

      {/* Filters Bar */}
      <div className="rounded-xl border border-white/[0.08] bg-[#14171D] p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Filter className="ml-1 h-4 w-4 text-[#737A87]" />
            {DOMAIN_BASE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setDomainFilter(opt.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  domainFilter === opt.key
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-[#101216] text-[#A2A7B2] border border-white/[0.08] hover:text-[#F5F6F8]'
                }`}
              >
                {opt.key === 'all' && matrix
                  ? `${opt.labelFa} (${matrix.counts.total})`
                  : opt.labelFa}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute top-2.5 right-3 h-4 w-4 text-[#737A87]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در ماژول، فایل یا تست..."
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] py-2 pr-9 pl-3 text-xs text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          {errorMessage}
        </div>
      )}

      {/* Capability Engineering Evidence Matrix */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {filteredCapabilities.map((cap) => {
          const badge = STATUS_META[cap.status];
          const ev = cap.evidence;
          const layerRows: readonly { readonly label: string; readonly state: V1CapabilityLayerStateDto }[] =
            ev
              ? [
                  { label: 'UI', state: ev.uiStatus },
                  { label: 'API', state: ev.apiStatus },
                  { label: 'Database', state: ev.databaseStatus },
                  { label: 'Auth / RLS', state: ev.authRlsStatus },
                  { label: 'Storage', state: ev.storageStatus },
                  { label: 'Provider', state: ev.providerStatus },
                  { label: 'Worker', state: ev.workerStatus },
                  { label: 'Deploy', state: ev.deploymentStatus },
                ]
              : [];

          return (
            <div
              key={cap.id}
              data-testid={`health-capability-${cap.id}`}
              className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#14171D] p-5 transition hover:border-white/[0.16]"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#A2A7B2]">
                    {cap.domainLabelFa}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-bold ${badge.badgeClass}`}
                  >
                    <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} />
                    <span>{badge.labelFa}</span>
                  </span>
                </div>

                <h3 className="mt-2.5 text-sm font-bold text-[#F5F6F8]">{cap.nameFa}</h3>
                <div className="mt-0.5 font-mono text-[11px] text-[#737A87]" dir="ltr">
                  {cap.nameEn}
                </div>
                {cap.summaryFa && (
                  <p className="mt-2 text-xs leading-relaxed text-[#A2A7B2]">{cap.summaryFa}</p>
                )}

                {/* 8-Layer Verification Matrix */}
                {layerRows.length > 0 && (
                  <div className="mt-4 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {layerRows.map((layer) => {
                      const meta = LAYER_STATE_META[layer.state];
                      return (
                        <div
                          key={layer.label}
                          className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#101216] px-2.5 py-1.5"
                        >
                          <span className="font-mono text-[10px] text-[#8B92A0]" dir="ltr">
                            {layer.label}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Verification Evidence & Last Test */}
                <div className="mt-4 space-y-2 rounded-lg border border-white/[0.07] bg-[#101216] p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#F5F6F8]">
                    <Database className="h-3.5 w-3.5 text-teal-400" />
                    <span>شواهد مهندسی و آخرین آزمون:</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#A2A7B2]">
                    {cap.verificationEvidence}
                  </p>
                  {ev?.lastVerificationTest && (
                    <div className="flex items-start gap-1.5 pt-1 text-[11px] text-[#8B92A0]">
                      <FlaskConical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                      <span className="font-mono break-all" dir="ltr">
                        {ev.lastVerificationTest}
                      </span>
                    </div>
                  )}
                </div>

                {/* Known Limitations & Blockers */}
                {ev && (ev.blockersFa.length > 0 || ev.knownLimitationsFa.length > 0) && (
                  <div className="mt-3 space-y-1.5 text-xs">
                    {ev.blockersFa.map((blocker) => (
                      <div
                        key={blocker}
                        className="flex items-start gap-2 rounded-md border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 text-rose-200"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span>
                          <strong className="font-semibold">مانع فعلی: </strong>
                          {blocker}
                        </span>
                      </div>
                    ))}
                    {ev.knownLimitationsFa.map((limitation) => (
                      <div
                        key={limitation}
                        className="text-[11px] leading-relaxed text-[#8B92A0]"
                      >
                        • محدودیت شناخته‌شده: {limitation}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Files, Tests & Next Action */}
              <div className="mt-4 space-y-2 border-t border-white/[0.07] pt-3">
                {ev && ev.relatedFiles.length > 0 && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#8B92A0]">
                    <FileCode2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#737A87]" />
                    <span className="font-mono break-all" dir="ltr">
                      {ev.relatedFiles.join(' · ')}
                    </span>
                  </div>
                )}
                {cap.missingDependencies.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-amber-300">وابستگی محیطی:</span>
                    {cap.missingDependencies.map((dep) => (
                      <code
                        key={dep}
                        dir="auto"
                        className="rounded border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[11px] leading-relaxed text-amber-200 break-words"
                      >
                        {dep}
                      </code>
                    ))}
                  </div>
                )}
                <div className="flex items-start gap-1.5 text-xs text-[#A2A7B2]">
                  <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#737A87]" />
                  <span>
                    <strong className="font-semibold text-[#F5F6F8]">گام بعدی مهندسی: </strong>
                    {cap.nextActionFa}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
