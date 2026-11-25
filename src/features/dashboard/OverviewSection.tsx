import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpLeft,
  MessageSquare,
  TicketCheck,
  FileText,
  Sparkles,
  PhoneCall,
  ShieldCheck,
  Clock,
  CheckCircle2,
  RefreshCw,
  Building2,
  Plus,
} from 'lucide-react';
import type { DateRangePreset, OperatorNavKey, TicketLifecycleStatus } from '../../types/workspace.ts';
import {
  createV1TenantProvisioningApi,
  fetchV1Conversations,
  fetchV1DashboardMetrics,
  fetchV1Tenants,
  fetchV1Tickets,
  type V1ConversationServerDto,
  type V1DashboardMetricsDto,
  type V1TenantSummaryDto,
  type V1TicketServerDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  MetricStrip,
  ModalDialog,
  PageHeader,
  SegmentedControl,
  SurfacePanel,
  StatusDotText,
} from '../../design-system/components/Primitives.tsx';
import { BusinessOnboardingWizard } from '../onboarding/BusinessOnboardingWizard.tsx';

const DATE_RANGE_OPTIONS: readonly { id: DateRangePreset; label: string }[] = [
  { id: 'today', label: 'امروز' },
  { id: '7d', label: '۷ روز گذشته' },
  { id: '30d', label: '۳۰ روز گذشته' },
  { id: 'quarter', label: 'فصل جاری' },
];

const TICKET_STATUS_LABELS: readonly {
  status: TicketLifecycleStatus | 'pending_customer';
  labelFa: string;
}[] = [
  { status: 'open', labelFa: 'باز و در جریان بررسی' },
  { status: 'in_progress', labelFa: 'در حال اقدام کارشناس' },
  { status: 'pending_customer', labelFa: 'در انتظار پاسخ مشتری' },
  { status: 'resolved', labelFa: 'حل‌شده و تکمیل‌شده' },
];

export function OverviewSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
  activeTenantSlug?: string;
  activeTenantNameFa?: string;
  onTenantChanged?: (tenant: { id: string; slug: string; name: string }) => void;
}) {
  const {
    onNavigate,
    idToken,
    activeTenantSlug = 'arasb-diesel',
    activeTenantNameFa,
    onTenantChanged,
  } = props;
  const [dateRange, setDateRange] = useState<DateRangePreset>('7d');
  const [liveMetrics, setLiveMetrics] = useState<V1DashboardMetricsDto | null>(null);
  const [liveConversations, setLiveConversations] = useState<readonly V1ConversationServerDto[]>([]);
  const [liveTickets, setLiveTickets] = useState<readonly V1TicketServerDto[]>([]);
  const [tenants, setTenants] = useState<readonly V1TenantSummaryDto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [createTenantModalOpen, setCreateTenantModalOpen] = useState<boolean>(false);
  const [newTenantName, setNewTenantName] = useState<string>('');
  const [newTenantSlug, setNewTenantSlug] = useState<string>('');
  const [newTenantDomain, setNewTenantDomain] = useState<string>('');
  const [newTenantPhone, setNewTenantPhone] = useState<string>('');
  const [newTenantEmail, setNewTenantEmail] = useState<string>('');
  const [newTenantHours, setNewTenantHours] = useState<string>('شنبه تا چهارشنبه ۰۹:۰۰ تا ۱۷:۰۰');
  const [newTenantPlan, setNewTenantPlan] = useState<'starter' | 'growth' | 'enterprise'>('growth');
  const [creatingTenant, setCreatingTenant] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);

  const loadOverviewData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [metricsRes, convRes, ticketRes, tenantRes] = await Promise.allSettled([
        fetchV1DashboardMetrics(idToken),
        fetchV1Conversations(idToken),
        fetchV1Tickets(idToken),
        fetchV1Tenants(idToken),
      ]);

      const errors: string[] = [];
      if (metricsRes.status === 'fulfilled' && metricsRes.value) {
        setLiveMetrics(metricsRes.value);
      } else {
        setLiveMetrics(null);
        errors.push('شاخص‌های داشبورد');
      }

      if (convRes.status === 'fulfilled') {
        setLiveConversations(convRes.value);
      } else {
        errors.push('فهرست گفتگوها');
      }

      if (ticketRes.status === 'fulfilled') {
        setLiveTickets(ticketRes.value);
      } else {
        errors.push('فهرست تیکت‌ها');
      }

      if (tenantRes.status === 'fulfilled') {
        setTenants(tenantRes.value);
      }

      if (errors.length > 0) {
        setLoadError(`دریافت بخشی از داده‌های زنده (${errors.join('، ')}) از سرور ناموفق بود.`);
      }
    } finally {
      setLoading(false);
    }
  }, [idToken]);

  useEffect(() => {
    void loadOverviewData();
  }, [loadOverviewData, activeTenantSlug]);

  const handleSelectTenantSlug = (slug: string) => {
    const matched = tenants.find((t) => t.slug === slug);
    if (!matched) return;
    onTenantChanged?.({
      id: matched.id,
      slug: matched.slug,
      name: matched.name,
    });
    setFeedback({
      tone: 'info',
      message: `فضای کاری فعال به «${matched.name}» تغییر یافت.`,
    });
  };

  const handleCreateTenantSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTenantName.trim() || !newTenantSlug.trim() || creatingTenant) return;
    setCreatingTenant(true);
    setFeedback(null);
    try {
      const created = await createV1TenantProvisioningApi(
        {
          name: newTenantName.trim(),
          slug: newTenantSlug.trim().toLowerCase(),
          primaryDomain: newTenantDomain.trim() || undefined,
          supportPhone: newTenantPhone.trim() || undefined,
          supportEmail: newTenantEmail.trim() || undefined,
          workingHoursFa: newTenantHours.trim() || undefined,
          planCode: newTenantPlan,
        },
        idToken,
      );
      setCreateTenantModalOpen(false);
      setNewTenantName('');
      setNewTenantSlug('');
      setNewTenantDomain('');
      setNewTenantPhone('');
      setNewTenantEmail('');
      onTenantChanged?.({
        id: created.id,
        slug: created.slug,
        name: created.name,
      });
      await loadOverviewData();
      setFeedback({
        tone: 'success',
        message: `مستأجر جدید «${created.name}» با شناسه ${created.slug} راه‌اندازی و فعال شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ایجاد مستأجر جدید',
      });
    } finally {
      setCreatingTenant(false);
    }
  };

  const todayPersian = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('fa-IR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return '';
    }
  }, []);

  const kpiItems = useMemo(() => {
    const totalConvs = liveMetrics ? liveMetrics.totalConversations : liveConversations.length;
    const activeConvs = liveMetrics
      ? liveMetrics.activeConversations
      : liveConversations.filter((c) => c.status !== 'resolved').length;
    const openTickets = liveMetrics
      ? liveMetrics.openTicketsCount
      : liveTickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length;
    const urgentTickets = liveMetrics
      ? liveMetrics.urgentTicketsCount
      : liveTickets.filter((t) => t.priority === 'critical' || t.priority === 'high').length;
    const customersCount = liveMetrics ? liveMetrics.totalCustomersCount : 0;
    const publishedDocs = liveMetrics ? liveMetrics.publishedDocumentsCount : 0;
    const aiRate = liveMetrics ? liveMetrics.aiResolutionRatePercent : null;
    const handoffPending = liveMetrics
      ? liveMetrics.handoffPendingConversations
      : liveConversations.filter((c) => c.status === 'needs_human').length;

    return [
      {
        id: 'conversations',
        label: 'گفتگوهای فعال',
        value: activeConvs,
        subtext: `از مجموع ${totalConvs} گفتگوی ثبت‌شده در سیستم`,
        tone: 'brand' as const,
        onClick: () => onNavigate('conversations'),
      },
      {
        id: 'tickets',
        label: 'تیکت‌های در جریان',
        value: openTickets,
        subtext:
          urgentTickets > 0
            ? `${urgentTickets} تیکت با اولویت بالا یا فوری`
            : 'بدون تیکت فوری در صف انتظار',
        tone: urgentTickets > 0 ? ('warning' as const) : ('default' as const),
        onClick: () => onNavigate('tickets'),
      },
      {
        id: 'customers',
        label: 'مشتریان و حساب‌های تجاری',
        value: customersCount,
        subtext: `${publishedDocs} سند مرجع منتشرشده در پایگاه دانش`,
        tone: 'default' as const,
        onClick: () => onNavigate('customers'),
      },
      {
        id: 'ai-rate',
        label: 'نرخ پاسخگویی مستند هوش مصنوعی',
        value: aiRate === null ? '—' : `%${aiRate}`,
        subtext:
          aiRate === null
            ? 'اطلاعات کافی برای محاسبه نرخ ثبت نشده است'
            : `${handoffPending} گفتگوی ارجاع‌شده به کارشناس انسانی`,
        tone: aiRate === null ? ('default' as const) : ('success' as const),
        onClick: () => onNavigate('assistant'),
      },
    ];
  }, [liveMetrics, liveConversations, liveTickets, onNavigate]);

  const attentionQueue = useMemo(() => {
    const handoffConvs = liveConversations
      .filter((c) => c.status === 'needs_human' || c.priority === 'urgent' || c.unreadCount > 0)
      .slice(0, 4)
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
        tone:
          c.status === 'needs_human' || c.priority === 'urgent'
            ? ('warning' as const)
            : ('brand' as const),
        target: 'conversations' as OperatorNavKey,
      }));

    const priorityTickets = liveTickets
      .filter((t) => t.status !== 'resolved' && t.status !== 'closed')
      .slice(0, 4)
      .map((t) => ({
        id: `tck-${t.id}`,
        code: t.ticketCode,
        title: t.title,
        customer: t.customerName,
        company: 'پرونده پشتیبانی و فروش',
        badge:
          t.priority === 'critical' || t.priority === 'high' ? 'اولویت بالا' : 'در انتظار بررسی',
        tone:
          t.priority === 'critical' || t.priority === 'high'
            ? ('danger' as const)
            : ('neutral' as const),
        target: 'tickets' as OperatorNavKey,
      }));

    return [...handoffConvs, ...priorityTickets].slice(0, 6);
  }, [liveConversations, liveTickets]);

  const liveChannelBreakdown = useMemo(() => {
    const total = liveConversations.length;
    const webCount = liveConversations.filter(
      (c) => c.channel === 'web_chat' || c.channel === 'web_widget',
    ).length;
    const portalCount = liveConversations.filter((c) => c.channel === 'portal').length;
    const voiceCount = liveConversations.filter((c) => c.channel === 'voice').length;
    const aiHandledCount = liveConversations.filter((c) => c.status !== 'needs_human').length;
    const escalatedCount = liveConversations.filter((c) => c.status === 'needs_human').length;
    const pctOf = (count: number) => (total === 0 ? 0 : Math.round((count / total) * 100));

    return [
      {
        labelFa: 'پاسخگویی خودکار دستیار هوشمند (بدون نیاز به ارجاع)',
        count: aiHandledCount,
        pct: pctOf(aiHandledCount),
        barClass: 'bg-[#3B82F6]',
      },
      {
        labelFa: 'ارجاع هدفمند به کارشناس فروش و پشتیبانی',
        count: escalatedCount,
        pct: pctOf(escalatedCount),
        barClass: 'bg-amber-400',
      },
      {
        labelFa: 'گفتگوهای درگاه مشتریان و وب‌سایت',
        count: webCount + portalCount,
        pct: pctOf(webCount + portalCount),
        barClass: 'bg-emerald-400',
      },
      {
        labelFa: 'نشست‌های تعامل صوتی ثبت‌شده',
        count: voiceCount,
        pct: pctOf(voiceCount),
        barClass: 'bg-sky-400',
      },
    ];
  }, [liveConversations]);

  const recentActivityItems = useMemo(() => {
    const convEvents = liveConversations.slice(0, 4).map((c) => ({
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
    const ticketEvents = liveTickets.slice(0, 3).map((t) => ({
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
    return [...convEvents, ...ticketEvents].slice(0, 6);
  }, [liveConversations, liveTickets]);

  const realTicketDistribution = useMemo(() => {
    return TICKET_STATUS_LABELS.map((item) => ({
      status: item.status,
      labelFa: item.labelFa,
      count: liveTickets.filter((t) => t.status === item.status).length,
    }));
  }, [liveTickets]);

  const currentTenantObj = tenants.find((t) => t.slug === activeTenantSlug);
  const resolvedTenantDisplayName =
    activeTenantNameFa || currentTenantObj?.name || activeTenantSlug;

  const dataModeLabel =
    liveMetrics?.dataMode === 'live_supabase'
      ? 'پایگاه داده زنده (Supabase)'
      : liveMetrics?.dataMode === 'sandbox_memory'
        ? 'حالت آزمایشی حافظه (Sandbox)'
        : 'در انتظار همگام‌سازی سرور';

  return (
    <div className="space-y-6" data-testid="overview-section">
      {/* Page Header */}
      <PageHeader
        title="نمای کلی عملیات"
        subtitle={`پایش لحظه‌ای گفتگوهای مشتریان، صف ارجاع کارشناسان، عملکرد دستیار هوشمند و وضعیت تیکت‌های ${resolvedTenantDisplayName}`}
        metaItems={
          todayPersian
            ? [todayPersian, resolvedTenantDisplayName, dataModeLabel]
            : [resolvedTenantDisplayName, dataModeLabel]
        }
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {tenants.length > 0 ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <Building2 className="w-3.5 h-3.5 text-[#737A87] shrink-0" aria-hidden="true" />
                <select
                  aria-label="انتخاب مستأجر یا کسب‌وکار فعال"
                  data-testid="overview-tenant-switcher"
                  value={
                    tenants.some((t) => t.slug === activeTenantSlug)
                      ? activeTenantSlug
                      : tenants[0]?.slug ?? ''
                  }
                  onChange={(e) => handleSelectTenantSlug(e.target.value)}
                  className="max-w-[230px] truncate rounded-lg border border-white/[0.10] bg-[#171A20] px-2.5 py-1.5 text-xs text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none whitespace-nowrap"
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.slug}>
                      {t.name} ({t.slug})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <button
              type="button"
              data-testid="overview-create-tenant-btn"
              onClick={() => setCreateTenantModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] bg-[#171A20] hover:bg-[#1D2128] text-xs font-medium text-[#F5F6F8] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>ایجاد مستأجر جدید</span>
            </button>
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
              className="p-2 rounded-lg border border-white/[0.09] bg-[#171A20] text-[#A2A7B2] hover:text-[#F5F6F8] hover:bg-[#1D2128] transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {loadError ? (
        <div
          role="alert"
          data-testid="overview-load-error-banner"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-3"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadOverviewData()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium cursor-pointer"
          >
            تلاش مجدد
          </button>
        </div>
      ) : null}

      {feedback ? (
        <InlineFeedbackBanner tone={feedback.tone} message={feedback.message} />
      ) : null}

      {/* Primary Quick Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('conversations')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>ورود به صندوق گفتگوها</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('tickets')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/[0.09] bg-[#171A20] hover:bg-[#1D2128] text-[#F5F6F8] text-xs font-medium transition-colors cursor-pointer"
          >
            <TicketCheck className="w-3.5 h-3.5 text-[#A2A7B2]" />
            <span>ثبت و پیگیری تیکت</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('knowledge')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/[0.09] bg-[#171A20] hover:bg-[#1D2128] text-[#F5F6F8] text-xs font-medium transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#A2A7B2]" />
            <span>افزودن سند به پایگاه دانش</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/[0.09] bg-[#171A20] hover:bg-[#1D2128] text-[#F5F6F8] text-xs font-medium transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span>آزمایشگاه دستیار هوشمند</span>
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-[#A2A7B2] tabular-nums">
          <StatusDotText label="پاسخگویی مستند فعال" tone="success" />
          <span aria-hidden="true">·</span>
          <span>سیاست کنترل قیمت: محافظت‌شده</span>
        </div>
      </div>

      {/* KPI Strip — Strictly Real Backend Values */}
      <MetricStrip items={kpiItems} />

      {/* Guided Business Onboarding Checklist & Wizard */}
      <BusinessOnboardingWizard
        idToken={idToken}
        activeTenantSlug={activeTenantSlug}
        onNavigate={onNavigate}
        onWorkspaceUpdated={() => void loadOverviewData()}
      />

      {/* Operational Attention Queue + Live Resolution Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <SurfacePanel
          title="صف اولویت و نیازمند اقدام کارشناس"
          subtitle="گفتگوهای ارجاع‌شده از هوش مصنوعی و تیکت‌های در انتظار پاسخ"
          className="lg:col-span-6"
          noPadding
          actions={
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#60A5FA] hover:underline cursor-pointer"
            >
              <span>مشاهده همه</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          }
        >
          {attentionQueue.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto" />
              <p className="text-xs font-medium text-[#F5F6F8]">
                هیچ مورد فوری در صف انتظار نیست
              </p>
              <p className="text-xs text-[#A2A7B2]">
                تمامی گفتگوها و تیکت‌های ورودی بررسی شده‌اند.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {attentionQueue.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.target)}
                    className="w-full text-right px-5 py-3.5 hover:bg-[#1D2128] transition-colors flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-[#F5F6F8] truncate">
                          {item.customer}
                        </span>
                        <span aria-hidden="true" className="text-[#737A87]">
                          ·
                        </span>
                        <code dir="ltr" className="font-mono text-[11px] text-[#A2A7B2]">
                          {item.code}
                        </code>
                      </div>
                      <p className="text-xs text-[#A2A7B2] line-clamp-1">{item.title}</p>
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

        <SurfacePanel
          title="تفکیک زنده عملکرد گفتگوها و کانال‌ها"
          subtitle="برگرفته از نشست‌های واقعی ثبت‌شده در پایگاه داده"
          className="lg:col-span-6"
        >
          <div className="space-y-4">
            {liveChannelBreakdown.map((row) => (
              <div key={row.labelFa} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="font-medium text-[#F5F6F8]">{row.labelFa}</span>
                  <span className="text-[#A2A7B2]">
                    {row.count} مورد ({row.pct}٪)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-[#101216] overflow-hidden">
                  <div
                    style={{ width: `${row.pct}%` }}
                    className={`${row.barClass} h-full transition-all duration-300`}
                  />
                </div>
              </div>
            ))}
          </div>
        </SurfacePanel>
      </div>

      {/* Bottom Row: Recent Activity Timeline & Ticket Lifecycle Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <SurfacePanel
          title="آخرین فعالیت‌های ثبت‌شده"
          subtitle="رویدادهای واقعی گفتگوها و تیکت‌ها"
          className="lg:col-span-7"
          noPadding
        >
          {recentActivityItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#A2A7B2]">
              هنوز رویدادی ثبت نشده است.
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {recentActivityItems.map((act) => (
                <li key={act.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(act.target)}
                    className="w-full text-right px-5 py-3.5 hover:bg-[#1D2128] transition-colors flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-medium text-[#F5F6F8] truncate">{act.title}</p>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#A2A7B2] tabular-nums">
                        <span>{act.actor}</span>
                        <span aria-hidden="true">·</span>
                        <Clock className="w-3 h-3 inline" />
                        <span>{act.time}</span>
                      </div>
                    </div>
                    <code
                      dir="ltr"
                      className="font-mono text-[11px] text-[#A2A7B2] shrink-0 tabular-nums"
                    >
                      {act.code}
                    </code>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SurfacePanel>

        <SurfacePanel
          title="توزیع وضعیت تیکت‌ها"
          subtitle="شمارش زنده پرونده‌های پشتیبانی و فروش"
          className="lg:col-span-5"
          noPadding
          actions={
            <button
              type="button"
              onClick={() => onNavigate('tickets')}
              className="text-xs font-medium text-[#60A5FA] hover:underline cursor-pointer"
            >
              مدیریت تیکت‌ها
            </button>
          }
        >
          <ul className="divide-y divide-white/[0.08] text-xs">
            {realTicketDistribution.map((row) => (
              <li
                key={row.status}
                className="px-5 py-3 flex items-center justify-between tabular-nums hover:bg-[#1D2128] transition-colors"
              >
                <span className="text-[#A2A7B2] font-medium">{row.labelFa}</span>
                <span className="font-semibold text-[#F5F6F8]">{row.count} پرونده</span>
              </li>
            ))}
          </ul>
          <div className="px-5 py-3.5 bg-[#101216] border-t border-white/[0.08] flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 text-[#A2A7B2]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>محافظت خودکار قیمت بخشنامه‌ها فعال است</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('channels')}
              className="inline-flex items-center gap-1 font-medium text-[#60A5FA] hover:underline cursor-pointer"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>کانال‌های ارتباطی</span>
            </button>
          </div>
        </SurfacePanel>
      </div>

      <ModalDialog
        open={createTenantModalOpen}
        onClose={() => setCreateTenantModalOpen(false)}
        title="راه‌اندازی سازمان / مستأجر جدید"
        subtitle="ایجاد فضای کاری ایزوله به همراه تنظیمات پیش‌فرض، پایگاه دانش مجزا و کلید ویجت اختصاصی"
      >
        <form onSubmit={(e) => void handleCreateTenantSubmit(e)} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">
              نام تجاری کسب‌وکار (فارسی) <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              required
              data-testid="create-tenant-name-input"
              value={newTenantName}
              onChange={(e) => setNewTenantName(e.target.value)}
              placeholder="مثال: گروه فناوری پارس"
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">
                شناسه یکتا (Slug انگلیسی) <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                dir="ltr"
                required
                data-testid="create-tenant-slug-input"
                value={newTenantSlug}
                onChange={(e) =>
                  setNewTenantSlug(
                    e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
                  )
                }
                placeholder="pars-tech"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">دامنه اصلی وب‌سایت</label>
              <input
                type="text"
                dir="ltr"
                value={newTenantDomain}
                onChange={(e) => setNewTenantDomain(e.target.value)}
                placeholder="parstech.ir"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">تلفن پشتیبانی</label>
              <input
                type="text"
                dir="ltr"
                value={newTenantPhone}
                onChange={(e) => setNewTenantPhone(e.target.value)}
                placeholder="021-88000000"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">ایمیل پشتیبانی</label>
              <input
                type="email"
                dir="ltr"
                value={newTenantEmail}
                onChange={(e) => setNewTenantEmail(e.target.value)}
                placeholder="support@parstech.ir"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">ساعات پاسخگویی</label>
              <input
                type="text"
                value={newTenantHours}
                onChange={(e) => setNewTenantHours(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">طرح اشتراک اولیه</label>
              <select
                value={newTenantPlan}
                onChange={(e) =>
                  setNewTenantPlan(e.target.value as 'starter' | 'growth' | 'enterprise')
                }
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8]"
              >
                <option value="starter">پایه (Starter)</option>
                <option value="growth">رشد (Growth)</option>
                <option value="enterprise">سازمانی (Enterprise)</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateTenantModalOpen(false)}
              className="px-3.5 py-2 rounded-lg border border-white/[0.10] bg-[#1D2128] text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={creatingTenant}
              data-testid="confirm-create-tenant-btn"
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {creatingTenant ? 'در حال ایجاد...' : 'ایجاد و فعال‌سازی سازمان'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
