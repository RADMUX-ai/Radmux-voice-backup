import { useState } from 'react';
import type { DateRangePreset, OperatorNavKey } from '../../types/workspace.ts';
import { SAMPLE_OVERVIEW_METRICS_BY_RANGE } from '../fixtures/arasb-sample-data.ts';
import { EmptyWorkspaceState } from '../../components/feedback/WorkspaceStates.tsx';
import { getTicketStatusMeta } from '../../utils/workspace-domain.ts';

export function OverviewSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
}) {
  const { demoFixturesEnabled, isDevRuntime, onEnableSampleFixtures, onNavigate } = props;
  const [dateRange, setDateRange] = useState<DateRangePreset>('7d');

  if (!demoFixturesEnabled) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              نمای کلی عملیات پشتیبانی و فروش (<bdi dir="ltr">Operational Overview</bdi>)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              پایش شاخص‌های کلیدی گفتگوها، نرخ پاسخگویی مستند هوش مصنوعی، تیکت‌های باز و تماس‌های صوتی
            </p>
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            وضعیت داده: <span className="font-semibold text-slate-800">حالت واقعی (بدون آمار ساختگی)</span>
          </div>
        </div>

        {/* Zeroed / Pending Metric Strip (No Fabricated Live Stats) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'کل گفتگوهای ثبت‌شده', value: '—', sub: 'نیازمند GET /api/v1/analytics/overview' },
            { label: 'گفتگوهای باز فعلی', value: '—', sub: 'نیازمند عضویت فعال مستأجر' },
            { label: 'تیکت‌های حل‌نشده', value: '—', sub: 'نیازمند GET /api/v1/tickets' },
            { label: 'نرخ پاسخ مستند هوش مصنوعی', value: '—', sub: 'نیازمند GET /api/v1/analytics/quality' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-white border border-slate-200 rounded-lg p-4 space-y-1.5"
            >
              <p className="text-xs text-slate-500">{stat.label}</p>
              <p className="text-2xl font-bold text-slate-400 tabular-nums font-mono">{stat.value}</p>
              <p className="text-[11px] text-slate-500" dir="ltr">
                {stat.sub}
              </p>
            </div>
          ))}
        </div>

        <EmptyWorkspaceState
          titleFa="آمار زنده‌ای برای مستأجر فعلی بارگذاری نشده است"
          descriptionFa="مطابق سیاست عدم جعل داده (Section 5.2)، تا زمان احراز هویت با حساب دارای عضویت فعال (tenant.read / analytics.read) و استقرار مسیرهای سرورلس /api/v1/analytics/*، هیچ آمار زنده‌ای نمایش داده نمی‌شود. برای بررسی بصری نمودارها و شاخص‌های آراسب دیزل در محیط توسعه، می‌توانید پیش‌نمایش داده‌های نمونه را فعال کنید."
          apiEndpointHint="GET /api/v1/analytics/overview"
          isDevRuntime={isDevRuntime}
          onEnableSampleFixtures={onEnableSampleFixtures}
          secondaryAction={
            <button
              type="button"
              onClick={() => onNavigate('identity')}
              className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              بررسی وضعیت احراز هویت و RLS
            </button>
          }
        />
      </div>
    );
  }

  const snapshot = SAMPLE_OVERVIEW_METRICS_BY_RANGE[dateRange];
  const maxTrendValue = Math.max(
    1,
    ...snapshot.dailyTrend.map((d) => d.totalConversations),
  );

  return (
    <div className="space-y-6" data-testid="overview-populated-section">
      {/* Header + Date Range Selector */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-amber-800 mb-1">
            <span className="font-semibold">داده نمونه توسعه (Sample Fixture)</span>
            <span aria-hidden="true">·</span>
            <span>{snapshot.rangeLabelFa}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            مرکز فرماندهی پشتیبانی و فروش — گروه خودرویی آراسب
          </h2>
        </div>

        <div
          role="group"
          aria-label="انتخاب بازه زمانی گزارش"
          className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start"
        >
          {(
            [
              { id: 'today', label: 'امروز' },
              { id: '7d', label: '۷ روز گذشته' },
              { id: '30d', label: '۳۰ روز گذشته' },
              { id: 'quarter', label: 'فصل جاری' },
            ] as const
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setDateRange(preset.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                dateRange === preset.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary KPI Grid (Tabular Numerals) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">کل گفتگوها (متنی و صوتی)</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {snapshot.totalConversations}
          </p>
          <p className="text-xs text-slate-600 tabular-nums">
            {snapshot.openConversations} گفتگوی باز در صف · {snapshot.voiceSessionsCount} تماس صوتی
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">تیکت‌های باز و در جریان</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {snapshot.unresolvedTickets}
          </p>
          <div className="flex items-center justify-between text-xs text-slate-600 pt-0.5">
            <span>نیازمند اقدام کارشناس</span>
            <button
              type="button"
              onClick={() => onNavigate('tickets')}
              className="text-blue-700 hover:underline font-medium cursor-pointer"
            >
              مشاهده صف تیکت‌ها
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">نرخ پاسخگویی مستند هوش مصنوعی (RAG)</p>
          <p className="text-2xl font-bold text-emerald-700 tabular-nums">
            %{snapshot.aiResolutionRatePercent}
          </p>
          <p className="text-xs text-slate-600 tabular-nums">
            نرخ ارجاع ایمن به انسان (Policy Handoff): %{snapshot.escalationRatePercent}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">میانگین زمان اولین پاسخ و مشتریان فعال</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {snapshot.avgFirstResponseSec} ثانیه
          </p>
          <p className="text-xs text-slate-600 tabular-nums">
            {snapshot.activeCustomers} پرونده مشتری فعال در بازه انتخابی
          </p>
        </div>
      </div>

      {/* Charts & Distribution Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Conversation Trend Chart with Accessible Summary */}
        <section
          aria-labelledby="conv-trend-heading"
          className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 id="conv-trend-heading" className="text-sm sm:text-base font-semibold text-slate-900">
                روند حجم گفتگوها و تفکیک پاسخ خودکار در برابر ارجاع انسانی
              </h3>
              <p className="text-xs text-slate-500">
                مقایسه کل ورودی‌ها، پاسخ‌های مستند به منابع تاییدشده و ارجاع‌های سیاستی (داده نمونه)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-900 inline-block" />
                کل گفتگوها
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                پاسخ مستند AI
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" />
                ارجاع به اپراتور
              </span>
            </div>
          </div>

          <div className="space-y-3 pt-2" role="table" aria-label="جدول روند گفتگوها">
            {snapshot.dailyTrend.map((point) => {
              const totalWidth = Math.round((point.totalConversations / maxTrendValue) * 100);
              const aiWidth = Math.round((point.aiResolved / maxTrendValue) * 100);
              const escWidth = Math.round((point.escalatedToHuman / maxTrendValue) * 100);
              return (
                <div key={point.dayLabelFa} role="row" className="space-y-1">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span role="cell" className="font-medium text-slate-800 w-24">
                      {point.dayLabelFa}
                    </span>
                    <div role="cell" className="flex items-center gap-3 text-slate-600">
                      <span>کل: {point.totalConversations}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700">پاسخ AI: {point.aiResolved}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700">ارجاع: {point.escalatedToHuman}</span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-100 rounded-sm h-2.5 overflow-hidden flex gap-0.5">
                    <div
                      style={{ width: `${aiWidth}%` }}
                      className="bg-emerald-600 h-full"
                      title={`پاسخ مستند AI: ${point.aiResolved}`}
                    />
                    <div
                      style={{ width: `${escWidth}%` }}
                      className="bg-amber-500 h-full"
                      title={`ارجاع به انسان: ${point.escalatedToHuman}`}
                    />
                    <div
                      style={{ width: `${Math.max(0, totalWidth - aiWidth - escWidth)}%` }}
                      className="bg-slate-400 h-full"
                      title="سایر گفتگوها"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Ticket Status Distribution */}
        <section
          aria-labelledby="ticket-dist-heading"
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div>
            <h3 id="ticket-dist-heading" className="text-sm sm:text-base font-semibold text-slate-900">
              توزیع وضعیت تیکت‌ها (۷ وضعیت استاندارد)
            </h3>
            <p className="text-xs text-slate-500">
              تفکیک تیکت‌ها بر اساس چرخه عمر استاندارد U0-1 / FR-030
            </p>
          </div>

          <ul className="divide-y divide-slate-100 text-xs">
            {snapshot.ticketDistribution.map((item) => {
              const meta = getTicketStatusMeta(item.status);
              return (
                <li
                  key={item.status}
                  className="py-2 flex items-center justify-between gap-2 tabular-nums"
                >
                  <span className="text-slate-700 font-medium">{meta.labelFa}</span>
                  <span className="font-mono font-semibold text-slate-900">{item.count} مورد</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {/* Bottom Row: Recent Operational Activity & Quick Workspace Jump */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section
          aria-labelledby="recent-activity-heading"
          className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 id="recent-activity-heading" className="text-sm sm:text-base font-semibold text-slate-900">
              آخرین رخدادهای عملیاتی و ممیزی دانش (نمونه توسعه)
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              ورود به صندوق گفتگوها
            </button>
          </div>

          <ul className="divide-y divide-slate-200 text-xs sm:text-sm">
            {snapshot.recentActivity.map((act) => (
              <li key={act.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-medium text-slate-900">{act.eventFa}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{act.actorFa}</span>
                    <span aria-hidden="true">·</span>
                    <span>{act.timeFa}</span>
                  </div>
                </div>
                <code
                  dir="ltr"
                  className="font-mono text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded self-start sm:self-center shrink-0"
                >
                  {act.referenceCode}
                </code>
              </li>
            ))}
          </ul>
        </section>

        <section
          aria-labelledby="ai-voice-readiness-heading"
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-2">
            <h3 id="ai-voice-readiness-heading" className="text-sm sm:text-base font-semibold text-slate-900">
              وضعیت سیاست افشای قیمت و هوش مصنوعی
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              بر اساس قوانین انتشار دانش آراسب دیزل (<bdi dir="ltr">Commercial Price Rule</bdi>)،
              اعلام قیمت، پیش‌پرداخت و مبلغ چک از اسنادی که فاقد تاریخ پایان اعتبار یا دارای ابهام هستند
              (<bdi dir="ltr">SRC-KAM-064, SRC-SHA-061, SRC-SAI-081</bdi>) به صورت خودکار مسدود و به
              اپراتور انسانی ارجاع می‌شود.
            </p>
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => onNavigate('knowledge')}
              className="w-full px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              بررسی پایگاه دانش و وضعیت اسناد
            </button>
            <button
              type="button"
              onClick={() => onNavigate('voice')}
              className="w-full px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              باز کردن میز کار تماس صوتی (Voice)
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
