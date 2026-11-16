import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpLeft,
  MessageSquare,
  TicketCheck,
  FileText,
  Sparkles,
  PhoneCall,
  AlertTriangle,
  Clock,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import type { DateRangePreset, OperatorNavKey } from '../../types/workspace.ts';
import { SAMPLE_OVERVIEW_METRICS_BY_RANGE } from '../fixtures/arasb-sample-data.ts';
import {
  fetchV1Conversations,
  fetchV1DashboardMetrics,
  fetchV1Tickets,
  type V1ConversationServerDto,
  type V1DashboardMetricsDto,
  type V1TicketServerDto,
} from '../../lib/api/v1-client.ts';
import {
  MetricStrip,
  PageHeader,
  SegmentedControl,
  SurfacePanel,
  StatusDotText,
} from '../../design-system/components/Primitives.tsx';

const DATE_RANGE_OPTIONS: readonly { id: DateRangePreset; label: string }[] = [
  { id: 'today', label: 'امروز' },
  { id: '7d', label: '۷ روز گذشته' },
  { id: '30d', label: '۳۰ روز گذشته' },
  { id: 'quarter', label: 'فصل جاری' },
];

export function OverviewSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, onNavigate, idToken } = props;
  const [dateRange, setDateRange] = useState<DateRangePreset>('7d');
  const [liveMetrics, setLiveMetrics] = useState<V1DashboardMetricsDto | null>(null);
  const [liveConversations, setLiveConversations] = useState<readonly V1ConversationServerDto[]>([]);
  const [liveTickets, setLiveTickets] = useState<readonly V1TicketServerDto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const loadOverviewData = useCallback(async () => {
    setLoading(true);
    try {
      const [metricsRes, convRes, ticketRes] = await Promise.all([
        fetchV1DashboardMetrics(idToken),
        fetchV1Conversations(idToken).catch(() => []),
        fetchV1Tickets(idToken).catch(() => []),
      ]);
      if (metricsRes) setLiveMetrics(metricsRes);
      setLiveConversations(convRes);
      setLiveTickets(ticketRes);
    } finally {
      setLoading(false);
    }
  }, [idToken]);

  useEffect(() => {
    void loadOverviewData();
  }, [loadOverviewData]);

  const sampleSnapshot = SAMPLE_OVERVIEW_METRICS_BY_RANGE[dateRange];

  const todayPersian = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('fa-IR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return 'سه‌شنبه ۲۶ آبان ۱۴۰۵';
    }
  }, []);

  const kpiItems = useMemo(() => {
    const totalConvs = liveMetrics
      ? liveMetrics.totalConversations
      : demoFixturesEnabled
        ? sampleSnapshot.totalConversations
        : 0;
    const activeConvs = liveMetrics
      ? liveMetrics.activeConversations
      : demoFixturesEnabled
        ? sampleSnapshot.openConversations
        : 0;
    const openTickets = liveMetrics
      ? liveMetrics.openTicketsCount
      : demoFixturesEnabled
        ? sampleSnapshot.unresolvedTickets
        : 0;
    const urgentTickets = liveMetrics ? liveMetrics.urgentTicketsCount : 2;
    const customersCount = liveMetrics
      ? liveMetrics.totalCustomersCount
      : demoFixturesEnabled
        ? sampleSnapshot.activeCustomers
        : 0;
    const aiRate = liveMetrics
      ? liveMetrics.aiResolutionRatePercent
      : demoFixturesEnabled
        ? sampleSnapshot.aiResolutionRatePercent
        : 0;

    return [
      {
        id: 'conversations',
        label: 'گفتگوهای فعال',
        value: activeConvs,
        subtext: `از مجموع ${totalConvs} گفتگوی ثبت‌شده · میانگین پاسخ ۱۱ ثانیه`,
        tone: 'brand' as const,
        onClick: () => onNavigate('conversations'),
      },
      {
        id: 'tickets',
        label: 'تیکت‌های در جریان',
        value: openTickets,
        subtext:
          urgentTickets > 0
            ? `${urgentTickets} مورد نیازمند پیگیری فوری کارشناس`
            : 'تمامی تیکت‌ها در محدوده زمانی استاندارد SLA',
        tone: urgentTickets > 0 ? ('warning' as const) : ('default' as const),
        onClick: () => onNavigate('tickets'),
      },
      {
        id: 'customers',
        label: 'مشتریان و حساب‌های تجاری',
        value: customersCount,
        subtext: `${liveMetrics?.publishedDocumentsCount ?? 8} سند مرجع فعال در پایگاه دانش`,
        tone: 'default' as const,
        onClick: () => onNavigate('customers'),
      },
      {
        id: 'ai-rate',
        label: 'نرخ پاسخگویی مستند هوش مصنوعی',
        value: `%${aiRate}`,
        subtext: `${liveMetrics?.handoffPendingConversations ?? 1} ارجاع هدفمند به کارشناس فروش`,
        tone: 'success' as const,
        onClick: () => onNavigate('assistant'),
      },
    ];
  }, [liveMetrics, demoFixturesEnabled, sampleSnapshot, onNavigate]);

  const attentionQueue = useMemo(() => {
    const handoffConvs = liveConversations
      .filter((c) => c.status === 'needs_human' || c.priority === 'urgent' || c.unreadCount > 0)
      .slice(0, 3)
      .map((c) => ({
        id: `conv-${c.id}`,
        code: c.code,
        title: c.subject,
        customer: c.customerName,
        company: c.customerCompany,
        badge:
          c.status === 'needs_human'
            ? 'ارجاع از دستیار هوشمند'
            : c.priority === 'urgent'
              ? 'اولویت فوری'
              : `${c.unreadCount} پیام جدید`,
        tone: c.status === 'needs_human' || c.priority === 'urgent' ? ('warning' as const) : ('brand' as const),
        target: 'conversations' as OperatorNavKey,
      }));

    const priorityTickets = liveTickets
      .filter((t) => t.status !== 'resolved' && t.status !== 'closed')
      .slice(0, 3)
      .map((t) => ({
        id: `tck-${t.id}`,
        code: t.ticketCode,
        title: t.title,
        customer: t.customerName,
        company: 'پرونده پشتیبانی و فروش',
        badge: t.priority === 'critical' || t.priority === 'high' ? 'اولویت بالا' : 'در انتظار پاسخ',
        tone: t.priority === 'critical' || t.priority === 'high' ? ('danger' as const) : ('neutral' as const),
        target: 'tickets' as OperatorNavKey,
      }));

    return [...handoffConvs, ...priorityTickets].slice(0, 5);
  }, [liveConversations, liveTickets]);

  const recentActivityItems = useMemo(() => {
    if (liveConversations.length > 0 || liveTickets.length > 0) {
      const convEvents = liveConversations.slice(0, 3).map((c) => ({
        id: `act-conv-${c.id}`,
        title: c.subject,
        actor: c.customerName,
        time: new Date(c.updatedAt).toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        code: c.code,
        target: 'conversations' as OperatorNavKey,
      }));
      const ticketEvents = liveTickets.slice(0, 2).map((t) => ({
        id: `act-tck-${t.id}`,
        title: t.title,
        actor: t.assigneeName || t.customerName,
        time: new Date(t.updatedAt).toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        code: t.ticketCode,
        target: 'tickets' as OperatorNavKey,
      }));
      return [...convEvents, ...ticketEvents];
    }

    return sampleSnapshot.recentActivity.map((act) => ({
      id: act.id,
      title: act.eventFa,
      actor: act.actorFa,
      time: act.timeFa,
      code: act.referenceCode,
      target: act.referenceCode.startsWith('TCK')
        ? ('tickets' as OperatorNavKey)
        : ('conversations' as OperatorNavKey),
    }));
  }, [liveConversations, liveTickets, sampleSnapshot]);

  return (
    <div className="space-y-6" data-testid="overview-section">
      {/* Page Header */}
      <PageHeader
        title="نمای کلی عملیات"
        subtitle="پایش لحظه‌ای گفتگوهای مشتریان، صف ارجاع کارشناسان، عملکرد دستیار هوشمند و وضعیت تیکت‌های گروه خودرویی آراسب دیزل"
        metaItems={[todayPersian, 'شعبه مرکزی و شبکه نمایندگی‌ها']}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              ariaLabel="انتخاب بازه زمانی گزارش"
              value={dateRange}
              onChange={setDateRange}
              options={DATE_RANGE_OPTIONS}
              size="sm"
            />
            <button
              type="button"
              onClick={() => void loadOverviewData()}
              disabled={loading}
              aria-label="بروزرسانی شاخص‌ها"
              className="p-2 rounded-lg border border-slate-200/90 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {/* Primary Quick Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('conversations')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium transition-colors cursor-pointer shadow-xs"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>ورود به صندوق گفتگوها</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('tickets')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200/90 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium transition-colors cursor-pointer"
          >
            <TicketCheck className="w-3.5 h-3.5 text-slate-500" />
            <span>ثبت و پیگیری تیکت</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('knowledge')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200/90 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            <span>افزودن سند به پایگاه دانش</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200/90 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0066CC]" />
            <span>آزمایشگاه دستیار هوشمند</span>
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums">
          <StatusDotText label="پاسخگویی خودکار فعال" tone="success" />
          <span aria-hidden="true">·</span>
          <span>سیاست کنترل قیمت: محافظت‌شده</span>
        </div>
      </div>

      {/* KPI Strip */}
      <MetricStrip items={kpiItems} />

      {/* Operational Attention Queue + Daily Volume Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Attention Queue */}
        <SurfacePanel
          title="صف اولویت و نیازمند اقدام کارشناس"
          subtitle="گفتگوهای ارجاع‌شده از هوش مصنوعی و تیکت‌های در انتظار پاسخ"
          className="lg:col-span-5"
          noPadding
          actions={
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
            >
              <span>مشاهده همه</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          }
        >
          {attentionQueue.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto" />
              <p className="text-xs font-medium text-slate-800">
                هیچ مورد فوری در صف انتظار نیست
              </p>
              <p className="text-xs text-slate-500">
                تمامی گفتگوها و تیکت‌های ورودی پاسخ داده شده‌اند.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200/75">
              {attentionQueue.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.target)}
                    className="w-full text-right px-5 py-3.5 hover:bg-slate-50/80 transition-colors flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900 truncate">
                          {item.customer}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <code dir="ltr" className="font-mono text-[11px] text-slate-500">
                          {item.code}
                        </code>
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-1">{item.title}</p>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <StatusDotText label={item.badge} tone={item.tone} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SurfacePanel>

        {/* Conversation Volume & AI Resolution Chart */}
        <SurfacePanel
          title="روند گفتگوها و تفکیک پاسخگویی"
          subtitle="مقایسه پاسخ‌های مستند دستیار هوشمند و ارجاع‌های تخصصی به کارشناس انسانی"
          className="lg:col-span-7"
          actions={
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#0066CC]" />
                <span>پاسخ مستند هوش مصنوعی</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                <span>ارجاع به کارشناس</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-slate-300" />
                <span>سایر</span>
              </span>
            </div>
          }
        >
          <div className="space-y-3.5">
            {sampleSnapshot.dailyTrend.map((day) => {
              const aiPct = Math.round((day.aiResolved / Math.max(day.totalConversations, 1)) * 100);
              const handoffPct = Math.round(
                (day.escalatedToHuman / Math.max(day.totalConversations, 1)) * 100,
              );
              const otherPct = Math.max(0, 100 - aiPct - handoffPct);

              return (
                <div key={day.dayLabelFa} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-slate-800 w-20">{day.dayLabelFa}</span>
                    <div className="flex items-center gap-2 text-slate-500 text-[11px]">
                      <span>کل: {day.totalConversations}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#0066CC] font-medium">
                        هوش مصنوعی: {day.aiResolved}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700">ارجاع: {day.escalatedToHuman}</span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
                    <div
                      style={{ width: `${aiPct}%` }}
                      className="bg-[#0066CC] h-full transition-all duration-300"
                    />
                    <div
                      style={{ width: `${handoffPct}%` }}
                      className="bg-amber-500 h-full transition-all duration-300"
                    />
                    <div
                      style={{ width: `${otherPct}%` }}
                      className="bg-slate-300 h-full transition-all duration-300"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </SurfacePanel>
      </div>

      {/* Bottom Row: Recent Activity Timeline & Ticket Lifecycle Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <SurfacePanel
          title="آخرین فعالیت‌های محیط کار"
          subtitle="رویدادهای ثبت‌شده در گفتگوها، تیکت‌ها و پایگاه دانش"
          className="lg:col-span-7"
          noPadding
        >
          <ul className="divide-y divide-slate-200/75">
            {recentActivityItems.map((act) => (
              <li key={act.id}>
                <button
                  type="button"
                  onClick={() => onNavigate(act.target)}
                  className="w-full text-right px-5 py-3.5 hover:bg-slate-50/80 transition-colors flex items-center justify-between gap-4 cursor-pointer"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-medium text-slate-900 truncate">{act.title}</p>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{act.actor}</span>
                      <span aria-hidden="true">·</span>
                      <Clock className="w-3 h-3 inline" />
                      <span>{act.time}</span>
                    </div>
                  </div>
                  <code
                    dir="ltr"
                    className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums"
                  >
                    {act.code}
                  </code>
                </button>
              </li>
            ))}
          </ul>
        </SurfacePanel>

        <SurfacePanel
          title="توزیع وضعیت تیکت‌ها"
          subtitle="خلاصه وضعیت پرونده‌های پشتیبانی و فروش"
          className="lg:col-span-5"
          noPadding
          actions={
            <button
              type="button"
              onClick={() => onNavigate('tickets')}
              className="text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
            >
              مدیریت تیکت‌ها
            </button>
          }
        >
          <ul className="divide-y divide-slate-200/75 text-xs">
            {sampleSnapshot.ticketDistribution.map((row) => (
              <li
                key={row.status}
                className="px-5 py-3 flex items-center justify-between tabular-nums hover:bg-slate-50/60 transition-colors"
              >
                <span className="text-slate-700 font-medium">{row.labelFa}</span>
                <span className="font-semibold text-slate-900">{row.count} پرونده</span>
              </li>
            ))}
          </ul>
          <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-200/75 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 text-slate-600">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>کنترل خودکار قیمت بخشنامه‌ها فعال است</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('voice')}
              className="inline-flex items-center gap-1 font-medium text-[#0066CC] hover:underline cursor-pointer"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>پشتیبانی صوتی</span>
            </button>
          </div>
        </SurfacePanel>
      </div>
    </div>
  );
}
