import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
    readonly barClass: string;
  }
> = {
  LIVE: {
    labelFa: 'LIVE — عملیاتی و راستی‌آزمایی‌شده',
    badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-400',
    barClass: 'bg-emerald-500',
  },
  PARTIAL: {
    labelFa: 'PARTIAL — نیازمند تکمیل وابستگی یا راستی‌آزمایی زنده',
    badgeClass: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-400',
    barClass: 'bg-amber-500',
  },
  DEMO: {
    labelFa: 'DEMO — شبیه‌ساز توسعه (Sandbox)',
    badgeClass: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
    dotClass: 'bg-sky-400',
    barClass: 'bg-sky-500',
  },
  BLOCKED: {
    labelFa: 'BLOCKED — مسدود در زیرساخت',
    badgeClass: 'bg-rose-500/10 text-rose-300 border-rose-500/30',
    dotClass: 'bg-rose-400',
    barClass: 'bg-rose-500',
  },
  NOT_BUILT: {
    labelFa: 'NOT_BUILT — پیاده‌سازی‌نشده',
    badgeClass: 'bg-white/[0.05] text-[#A2A7B2] border-white/[0.12]',
    dotClass: 'bg-[#737A87]',
    barClass: 'bg-[#737A87]',
  },
};

const DOMAIN_BASE_OPTIONS: readonly {
  readonly key: 'all' | V1ProductHealthCapabilityItemDto['domain'];
  readonly labelFa: string;
}[] = [
  { key: 'all', labelFa: 'همه حوزه‌های معماری' },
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
        (item.summaryFa ?? '').toLowerCase().includes(q) ||
        item.domainLabelFa.toLowerCase().includes(q)
      );
    });
  }, [matrix, domainFilter, statusFilter, searchQuery]);

  const runtimeLabelFa =
    matrix?.runtimeMode === 'live_supabase'
      ? 'حالت اتصال زنده به Supabase PostgreSQL'
      : 'حالت شبیه‌ساز توسعه (Sandbox Memory — بدون ادعای LIVE)';

  return (
    <div className="space-y-6" dir="rtl" data-testid="product-health-center">
      {/* Header Banner */}
      <div className="rounded-xl border border-white/[0.08] bg-[#14171D] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-teal-400">
              <ShieldCheck className="h-4 w-4" />
              <span>مرکز سلامت محصول و شفافیت مهندسی (Evidence-Gated Readiness)</span>
              {matrix && (
                <span className="rounded-md border border-white/[0.10] bg-[#101216] px-2 py-0.5 text-[11px] font-medium text-[#A2A7B2]">
                  {runtimeLabelFa}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-[#F5F6F8]">
              ماتریس وضعیت قابلیت‌های پلتفرم دوگانه رادموکس (App A + App B + Widget)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#A2A7B2]">
              وضعیت LIVE صرفاً پس از راستی‌آزمایی مستقل سمت سرور صادر می‌شود؛ وجود کد، کلید محیطی یا
              داده آزمایشی هرگز به‌تنهایی وضعیت LIVE ایجاد نمی‌کند.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {matrix && (
              <div className="rounded-lg border border-white/[0.10] bg-[#101216] px-4 py-2 text-left">
                <div className="text-[11px] font-medium text-[#A2A7B2]">شاخص راستی‌آزمایی زنده</div>
                <div className="text-xl font-black text-[#F5F6F8] tabular-nums">
                  {matrix.overallReadinessPercent}%
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => void loadMatrix()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1A1E26] px-3.5 py-2 text-xs font-semibold text-[#F5F6F8] hover:bg-[#232833] disabled:opacity-50 cursor-pointer"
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
              className={`rounded-lg border p-3 text-right transition cursor-pointer ${
                statusFilter === 'LIVE'
                  ? 'border-emerald-400 bg-emerald-500/15 ring-1 ring-emerald-400/30'
                  : 'border-white/[0.08] bg-[#101216] hover:border-emerald-500/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-300">LIVE (عملیاتی)</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-1 text-2xl font-black text-[#F5F6F8] tabular-nums">
                {matrix.counts.live}
              </div>
              <div className="mt-0.5 text-[11px] text-[#737A87]">راستی‌آزمایی مستقل زنده</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'PARTIAL' ? 'all' : 'PARTIAL')}
              className={`rounded-lg border p-3 text-right transition cursor-pointer ${
                statusFilter === 'PARTIAL'
                  ? 'border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/30'
                  : 'border-white/[0.08] bg-[#101216] hover:border-amber-500/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-300">PARTIAL (نیمه‌کامل)</span>
                <Clock className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-1 text-2xl font-black text-[#F5F6F8] tabular-nums">
                {matrix.counts.partial}
              </div>
              <div className="mt-0.5 text-[11px] text-[#737A87]">نیازمند کلید یا تایید زنده</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'DEMO' ? 'all' : 'DEMO')}
              className={`rounded-lg border p-3 text-right transition cursor-pointer ${
                statusFilter === 'DEMO'
                  ? 'border-sky-400 bg-sky-500/15 ring-1 ring-sky-400/30'
                  : 'border-white/[0.08] bg-[#101216] hover:border-sky-500/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sky-300">DEMO (آزمایشی)</span>
                <Sparkles className="h-4 w-4 text-sky-400" />
              </div>
              <div className="mt-1 text-2xl font-black text-[#F5F6F8] tabular-nums">
                {matrix.counts.demo}
              </div>
              <div className="mt-0.5 text-[11px] text-[#737A87]">حافظه سندباکس توسعه</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'BLOCKED' ? 'all' : 'BLOCKED')}
              className={`rounded-lg border p-3 text-right transition cursor-pointer ${
                statusFilter === 'BLOCKED'
                  ? 'border-rose-400 bg-rose-500/15 ring-1 ring-rose-400/30'
                  : 'border-white/[0.08] bg-[#101216] hover:border-rose-500/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-300">BLOCKED (مسدود)</span>
                <AlertTriangle className="h-4 w-4 text-rose-400" />
              </div>
              <div className="mt-1 text-2xl font-black text-[#F5F6F8] tabular-nums">
                {matrix.counts.blocked}
              </div>
              <div className="mt-0.5 text-[11px] text-[#737A87]">مانع زیرساختی</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'NOT_BUILT' ? 'all' : 'NOT_BUILT')}
              className={`rounded-lg border p-3 text-right transition cursor-pointer ${
                statusFilter === 'NOT_BUILT'
                  ? 'border-white/30 bg-white/[0.08] ring-1 ring-white/20'
                  : 'border-white/[0.08] bg-[#101216] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#A2A7B2]">NOT_BUILT</span>
                <Layers className="h-4 w-4 text-[#737A87]" />
              </div>
              <div className="mt-1 text-2xl font-black text-[#F5F6F8] tabular-nums">
                {matrix.counts.notBuilt}
              </div>
              <div className="mt-0.5 text-[11px] text-[#737A87]">خارج از اسکوپ فعلی</div>
            </button>
          </div>
        )}
      </div>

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
              placeholder="جستجو در قابلیت‌ها یا شواهد..."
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

      {/* Capability Cards Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {filteredCapabilities.map((cap) => {
          const badge = STATUS_BADGE_MAP[cap.status];
          return (
            <div
              key={cap.id}
              className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#14171D] p-5 transition hover:border-white/[0.16]"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-md border border-white/[0.08] bg-[#101216] px-2.5 py-1 text-[11px] font-semibold text-[#A2A7B2]">
                    {cap.domainLabelFa}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-bold ${badge.badgeClass}`}
                  >
                    <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} />
                    <span>{badge.labelFa}</span>
                  </span>
                </div>

                <h3 className="mt-3 text-sm font-bold text-[#F5F6F8]">{cap.nameFa}</h3>
                <div className="mt-0.5 font-mono text-[11px] text-[#737A87]" dir="ltr">
                  {cap.nameEn}
                </div>
                {cap.summaryFa && (
                  <p className="mt-2 text-xs leading-relaxed text-[#A2A7B2]">{cap.summaryFa}</p>
                )}

                {/* Progress Bar */}
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#A2A7B2]">
                    <span>درصد راستی‌آزمایی زنده</span>
                    <span className="tabular-nums text-[#F5F6F8]">{cap.completionPercent}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className={`h-full rounded-full transition-all ${badge.barClass}`}
                      style={{ width: `${cap.completionPercent}%` }}
                    />
                  </div>
                </div>

                {/* Verification Evidence */}
                <div className="mt-4 rounded-lg border border-white/[0.07] bg-[#101216] p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#F5F6F8]">
                    <Database className="h-3.5 w-3.5 text-teal-400" />
                    <span>شواهد مهندسی و وضعیت راستی‌آزمایی:</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#A2A7B2]">
                    {cap.verificationEvidence}
                  </p>
                </div>
              </div>

              {/* Dependencies & Next Action */}
              <div className="mt-4 space-y-2 border-t border-white/[0.07] pt-3">
                {cap.missingDependencies.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-amber-300">وابستگی‌های محیطی:</span>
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
                    <strong className="font-semibold text-[#F5F6F8]">گام بعدی: </strong>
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
