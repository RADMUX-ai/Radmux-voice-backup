import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Filter,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  fetchV1ProductReadinessMatrix,
  type V1ProductCapabilityStatus,
  type V1ProductHealthCapabilityItemDto,
  type V1ProductHealthReadinessMatrixDto,
} from '../../lib/api/v1-client.ts';

interface ProductHealthCenterSectionProps {
  readonly idToken?: string | null;
}

const STATUS_BADGE_MAP: Record<
  V1ProductCapabilityStatus,
  {
    readonly labelFa: string;
    readonly badgeClass: string;
    readonly dotClass: string;
  }
> = {
  LIVE: {
    labelFa: 'LIVE — عملیاتی و راستی‌آزمایی‌شده',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  PARTIAL: {
    labelFa: 'PARTIAL — نیازمند تکمیل وابستگی محیطی',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  DEMO: {
    labelFa: 'DEMO — شبیه‌ساز توسعه',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  BLOCKED: {
    labelFa: 'BLOCKED — مسدود',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    dotClass: 'bg-rose-500',
  },
  NOT_BUILT: {
    labelFa: 'NOT_BUILT — پیاده‌سازی‌نشده',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    dotClass: 'bg-slate-400',
  },
};

const DOMAIN_FILTER_OPTIONS: readonly {
  readonly key: 'all' | V1ProductHealthCapabilityItemDto['domain'];
  readonly labelFa: string;
}[] = [
  { key: 'all', labelFa: 'همه حوزه‌های معماری (۱۶ قابلیت)' },
  { key: 'auth_tenancy', labelFa: 'احراز هویت، مستأجر و RBAC' },
  { key: 'admin_workspace', labelFa: 'محیط کار اپراتور (App A)' },
  { key: 'customer_portal', labelFa: 'پرتال مشتریان (App B)' },
  { key: 'ai_rag_voice', labelFa: 'هوش مصنوعی، RAG و صوت' },
  { key: 'widget_channels', labelFa: 'ویجت وب‌سایت و کانال‌ها' },
  { key: 'database_ops', labelFa: 'پایگاه داده و عملیات' },
];

export const ProductHealthCenterSection: React.FC<ProductHealthCenterSectionProps> = ({
  idToken,
}) => {
  const [matrix, setMatrix] = useState<V1ProductHealthReadinessMatrixDto | null>(null);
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
      const res = await fetchV1ProductReadinessMatrix(idToken);
      setMatrix(res);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'خطا در بارگذاری ماتریس سلامت محصول',
      );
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
        item.domainLabelFa.toLowerCase().includes(q)
      );
    });
  }, [matrix, domainFilter, statusFilter, searchQuery]);

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-700">
              <ShieldCheck className="h-4 w-4" />
              <span>مرکز سلامت محصول، شفافیت معماری و پیشرفت مهندسی (Evidence-Based Readiness)</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-slate-900">
              ماتریس زنده وضعیت قابلیت‌های پلتفرم دوگانه رادموکس (App A + App B)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              این گزارش مستقیماً از وضعیت واقعی سرور، پایگاه داده PostgreSQL، تست‌های امنیتی RLS و متغیرهای محیطی تولید می‌شود و هیچ قابلیت ناقصی را به‌عنوان «عملیاتی کامل» نمایش نمی‌دهد.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {matrix && (
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2 text-left">
                <div className="text-[11px] font-medium text-teal-800">شاخص کل آمادگی تولید</div>
                <div className="text-xl font-black text-teal-950 tabular-nums">
                  {matrix.overallReadinessPercent}%
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => void loadMatrix()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>بروزرسانی شواهد</span>
            </button>
          </div>
        </div>

        {/* Summary Counters */}
        {matrix && (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'LIVE' ? 'all' : 'LIVE')}
              className={`rounded-lg border p-3 text-right transition ${
                statusFilter === 'LIVE'
                  ? 'border-emerald-500 bg-emerald-50/90 ring-2 ring-emerald-500/20'
                  : 'border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-900">LIVE (عملیاتی)</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-1 text-2xl font-black text-emerald-950 tabular-nums">
                {matrix.counts.live}
              </div>
              <div className="mt-0.5 text-[11px] text-emerald-700">تأییدشده با تست و API</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'PARTIAL' ? 'all' : 'PARTIAL')}
              className={`rounded-lg border p-3 text-right transition ${
                statusFilter === 'PARTIAL'
                  ? 'border-amber-500 bg-amber-50/90 ring-2 ring-amber-500/20'
                  : 'border-amber-200 bg-amber-50/40 hover:bg-amber-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-900">PARTIAL (نیمه‌کامل)</span>
                <Clock className="h-4 w-4 text-amber-600" />
              </div>
              <div className="mt-1 text-2xl font-black text-amber-950 tabular-nums">
                {matrix.counts.partial}
              </div>
              <div className="mt-0.5 text-[11px] text-amber-700">نیازمند کلید محیطی/سرویس</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'DEMO' ? 'all' : 'DEMO')}
              className={`rounded-lg border p-3 text-right transition ${
                statusFilter === 'DEMO'
                  ? 'border-sky-500 bg-sky-50/90 ring-2 ring-sky-500/20'
                  : 'border-sky-200 bg-sky-50/40 hover:bg-sky-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sky-900">DEMO (آزمایشی)</span>
                <Sparkles className="h-4 w-4 text-sky-600" />
              </div>
              <div className="mt-1 text-2xl font-black text-sky-950 tabular-nums">
                {matrix.counts.demo}
              </div>
              <div className="mt-0.5 text-[11px] text-sky-700">صرفاً داده نمونه</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'BLOCKED' ? 'all' : 'BLOCKED')}
              className={`rounded-lg border p-3 text-right transition ${
                statusFilter === 'BLOCKED'
                  ? 'border-rose-500 bg-rose-50/90 ring-2 ring-rose-500/20'
                  : 'border-rose-200 bg-rose-50/40 hover:bg-rose-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-900">BLOCKED (مسدود)</span>
                <AlertTriangle className="h-4 w-4 text-rose-600" />
              </div>
              <div className="mt-1 text-2xl font-black text-rose-950 tabular-nums">
                {matrix.counts.blocked}
              </div>
              <div className="mt-0.5 text-[11px] text-rose-700">مانع زیرساختی</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'NOT_BUILT' ? 'all' : 'NOT_BUILT')}
              className={`rounded-lg border p-3 text-right transition ${
                statusFilter === 'NOT_BUILT'
                  ? 'border-slate-500 bg-slate-100 ring-2 ring-slate-400/20'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">NOT_BUILT</span>
                <Layers className="h-4 w-4 text-slate-500" />
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900 tabular-nums">
                {matrix.counts.notBuilt}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">خارج از اسکوپ فعلی</div>
            </button>
          </div>
        )}
      </div>

      {/* Filters Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Filter className="ml-1 h-4 w-4 text-slate-400" />
            {DOMAIN_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setDomainFilter(opt.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  domainFilter === opt.key
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {opt.labelFa}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute top-2.5 right-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در قابلیت‌ها یا شواهد تست..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          {errorMessage}
        </div>
      )}

      {/* Capability Cards Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {filteredCapabilities.map((cap) => {
          const badge = STATUS_BADGE_MAP[cap.status];
          return (
            <div
              key={cap.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-slate-300"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-md bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                    {cap.domainLabelFa}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-bold ${badge.badgeClass}`}
                  >
                    <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} />
                    <span>{badge.labelFa}</span>
                  </span>
                </div>

                <h3 className="mt-3 text-sm font-bold text-slate-900">{cap.nameFa}</h3>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500" dir="ltr">
                  {cap.nameEn}
                </div>

                {/* Progress Bar */}
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span>درصد تکمیل و راستی‌آزمایی</span>
                    <span className="tabular-nums">{cap.completionPercent}%</span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        cap.status === 'LIVE' ? 'bg-emerald-600' : 'bg-amber-500'
                      }`}
                      style={{ width: `${cap.completionPercent}%` }}
                    />
                  </div>
                </div>

                {/* Verification Evidence */}
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                    <Database className="h-3.5 w-3.5 text-teal-700" />
                    <span>شواهد مهندسی و فایل‌های مرجع:</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-700">
                    {cap.verificationEvidence}
                  </p>
                </div>
              </div>

              {/* Dependencies & Next Action */}
              <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                {cap.missingDependencies.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-amber-800">وابستگی‌های محیطی:</span>
                    {cap.missingDependencies.map((dep) => (
                      <code
                        key={dep}
                        dir="ltr"
                        className="rounded bg-amber-100/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-900"
                      >
                        {dep}
                      </code>
                    ))}
                  </div>
                )}
                <div className="flex items-start gap-1.5 text-xs text-slate-600">
                  <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>
                    <strong className="font-semibold text-slate-800">گام بعدی: </strong>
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
