import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  UserCheck,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  Send,
  AlertCircle,
} from 'lucide-react';
import type {
  ConversationPriority,
  OperatorNavKey,
  SupportTicketRecord,
  TicketLifecycleStatus,
} from '../../types/workspace.ts';
import { SAMPLE_TICKETS } from '../fixtures/arasb-sample-data.ts';
import {
  countTicketsByStatus,
  filterTickets,
  getPriorityMeta,
  getTicketStatusMeta,
} from '../../utils/workspace-domain.ts';
import {
  bulkUpdateV1TicketsApi,
  createV1TicketApi,
  fetchV1Tickets,
  updateV1TicketApi,
  type V1TicketServerDto,
} from '../../lib/api/v1-client.ts';
import {
  CleanEmptyState,
  InlineFeedbackBanner,
  ModalDialog,
  PageHeader,
  SearchInput,
  SegmentedControl,
  StatusDotText,
} from '../../design-system/components/Primitives.tsx';

const TICKET_STATUS_TABS: readonly {
  id: TicketLifecycleStatus | 'all';
  labelFa: string;
}[] = [
  { id: 'all', labelFa: 'همه' },
  { id: 'new', labelFa: 'جدید' },
  { id: 'open', labelFa: 'باز' },
  { id: 'in_progress', labelFa: 'در حال پیگیری' },
  { id: 'waiting_customer', labelFa: 'منتظر مشتری' },
  { id: 'escalated', labelFa: 'ارجاع‌شده' },
  { id: 'resolved', labelFa: 'حل‌شده' },
  { id: 'closed', labelFa: 'بسته‌شده' },
];

function mapServerTicketToUiRecord(srv: V1TicketServerDto): SupportTicketRecord {
  const mappedPriority: ConversationPriority =
    srv.priority === 'critical'
      ? 'urgent'
      : srv.priority === 'high'
        ? 'high'
        : srv.priority === 'low'
          ? 'low'
          : 'normal';

  const categoryMap: Record<string, string> = {
    price_inquiry: 'استعلام قیمت و شرایط فروش',
    leasing_Circular: 'تسهیلات و بخشنامه لیزینگ',
    warranty_claim: 'گارانتی و خدمات پس از فروش',
    spare_parts: 'تامین قطعات یدکی',
    technical_support: 'پشتیبانی فنی',
    general_inquiry: 'درخواست عمومی',
  };

  return {
    id: srv.id,
    code: srv.ticketCode,
    titleFa: srv.title,
    descriptionFa: srv.description,
    customerId: srv.customerId ?? `cust-${srv.id}`,
    customerNameFa: srv.customerName,
    customerCompanyFa: 'مشتری سازمانی',
    priority: mappedPriority,
    status: srv.status as TicketLifecycleStatus,
    assignedAgentFa: srv.assigneeName,
    createdAtFa: new Date(srv.createdAt).toLocaleDateString('fa-IR'),
    updatedAtFa: new Date(srv.updatedAt).toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    dueDateFa: new Date(srv.slaDueAt).toLocaleDateString('fa-IR'),
    relatedConversationCode: srv.linkedConversationId ?? 'CONV-PORTAL',
    categoryFa: categoryMap[srv.category] ?? srv.category,
    history: srv.events.map((ev) => ({
      id: ev.id,
      timestampFa: new Date(ev.createdAt).toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      actorFa: ev.actorName,
      actionFa: ev.commentBody || `تغییر وضعیت پرونده (${ev.eventType})`,
      visibility: ev.eventType === 'internal_comment' ? 'internal' : 'public',
    })),
  };
}

export function TicketsManagementSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, onEnableSampleFixtures, onNavigate, idToken } = props;

  const [statusFilter, setStatusFilter] = useState<TicketLifecycleStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<ConversationPriority | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [liveTickets, setLiveTickets] = useState<readonly SupportTicketRecord[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string>(
    SAMPLE_TICKETS[0]?.id ?? '',
  );
  const [createModalOpen, setCreateModalOpen] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newCategory, setNewCategory] = useState<string>('price_inquiry');
  const [newPriority, setNewPriority] = useState<string>('medium');
  const [newDescription, setNewDescription] = useState<string>('');
  const [commentInput, setCommentInput] = useState<string>('');
  const [commentVisibility, setCommentVisibility] = useState<'public' | 'internal'>(
    'public',
  );
  const [selectedTicketIds, setSelectedTicketIds] = useState<readonly string[]>([]);
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const refreshLiveTickets = useCallback(async () => {
    try {
      const rows = await fetchV1Tickets(idToken);
      const mapped = rows.map(mapServerTicketToUiRecord);
      setLiveTickets(mapped);
      if (mapped.length > 0) {
        setSelectedTicketId((prev) =>
          prev && mapped.some((t) => t.id === prev) ? prev : mapped[0].id,
        );
      }
    } catch {
      // Keep fallback
    }
  }, [idToken]);

  useEffect(() => {
    void refreshLiveTickets();
    const handleRealtimeResync = () => {
      void refreshLiveTickets();
    };
    window.addEventListener('radmux:realtime-resync', handleRealtimeResync);
    return () => window.removeEventListener('radmux:realtime-resync', handleRealtimeResync);
  }, [refreshLiveTickets]);

  const combinedTickets = useMemo(() => {
    if (liveTickets.length > 0 && !demoFixturesEnabled) {
      return liveTickets;
    }
    if (demoFixturesEnabled) {
      const liveIds = new Set(liveTickets.map((t) => t.id));
      return [
        ...liveTickets,
        ...SAMPLE_TICKETS.filter((t) => !liveIds.has(t.id)),
      ];
    }
    return [];
  }, [liveTickets, demoFixturesEnabled]);

  const statusCounts = useMemo(
    () => countTicketsByStatus(combinedTickets),
    [combinedTickets],
  );

  const filteredTickets = useMemo(
    () =>
      filterTickets(combinedTickets, {
        status: statusFilter,
        priority: priorityFilter,
        searchQuery,
      }),
    [combinedTickets, statusFilter, priorityFilter, searchQuery],
  );

  const activeTicket = useMemo(
    () =>
      filteredTickets.find((t) => t.id === selectedTicketId) ??
      filteredTickets[0] ??
      null,
    [filteredTickets, selectedTicketId],
  );

  const handleCreateTicketSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newCustomerName.trim() || actionBusy) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      const created = await createV1TicketApi(
        {
          title: newTitle.trim(),
          customerName: newCustomerName.trim(),
          description: newDescription.trim(),
          category: newCategory,
          priority: newPriority,
        },
        idToken,
      );
      setNewTitle('');
      setNewCustomerName('');
      setNewDescription('');
      setCreateModalOpen(false);
      await refreshLiveTickets();
      setSelectedTicketId(created.id);
      setFeedback({
        tone: 'success',
        message: `تیکت جدید با کد ${created.ticketCode} ثبت شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت تیکت',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateTicketAction = async (patch: {
    status?: string;
    assigneeName?: string;
    commentBody?: string;
    commentVisibility?: 'public' | 'internal';
    resolutionSummary?: string;
  }) => {
    if (!activeTicket || actionBusy) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      await updateV1TicketApi(
        {
          id: activeTicket.id,
          ...patch,
        },
        idToken,
      );
      setCommentInput('');
      await refreshLiveTickets();
      setFeedback({
        tone: 'success',
        message: 'تغییرات تیکت با موفقیت ذخیره شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بروزرسانی تیکت',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleTicketSelect = (id: string) => {
    setSelectedTicketIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkTicketUpdate = async (patch: {
    status?: 'in_progress' | 'resolved' | 'closed';
    priority?: 'high' | 'urgent';
    assigneeName?: string;
    labelFa: string;
  }) => {
    if (selectedTicketIds.length === 0 || actionBusy) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      const res = await bulkUpdateV1TicketsApi(
        {
          ticketIds: selectedTicketIds,
          status: patch.status,
          priority: patch.priority,
          assigneeName: patch.assigneeName,
        },
        idToken,
      );
      setSelectedTicketIds([]);
      await refreshLiveTickets();
      setFeedback({
        tone: 'success',
        message: `${patch.labelFa} برای ${res.updatedCount || selectedTicketIds.length} تیکت اعمال شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بروزرسانی گروهی تیکت‌ها',
      });
    } finally {
      setActionBusy(false);
    }
  };

  if (!demoFixturesEnabled && liveTickets.length === 0) {
    return (
      <div className="space-y-6" data-testid="tickets-management-section">
        <PageHeader
          title="تیکت‌ها"
          subtitle="مدیریت درخواست‌های فروش، لیزینگ، قطعات و خدمات پس از فروش با پایش زمان پاسخگویی (SLA)"
          actions={
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ثبت تیکت جدید</span>
            </button>
          }
        />
        <CleanEmptyState
          title="هیچ تیکتی ثبت نشده است"
          description="می‌توانید یک تیکت جدید ثبت کنید یا داده‌های نمونه را بارگذاری نمایید."
          actionLabel="بارگذاری داده‌های نمونه"
          onAction={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="tickets-management-section">
      <PageHeader
        title="تیکت‌ها"
        subtitle="پیگیری چرخه عمر پرونده‌های مشتریان، توافق‌نامه سطح خدمات (SLA) و تاریخچه اقدامات کارشناسان"
        actions={
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ثبت تیکت جدید</span>
          </button>
        }
      />

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {/* 7-Status Segmented Bar */}
      <div className="overflow-x-auto pb-1">
        <SegmentedControl
          ariaLabel="فیلتر وضعیت تیکت‌ها"
          value={statusFilter}
          onChange={setStatusFilter}
          options={TICKET_STATUS_TABS.map((t) => ({
            id: t.id,
            label: t.labelFa,
            count: statusCounts[t.id],
          }))}
          size="sm"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Ticket List Column */}
        <section
          aria-label="فهرست تیکت‌ها"
          className="lg:col-span-6 rmx-surface rounded-xl overflow-hidden"
        >
          <div className="p-3.5 border-b border-slate-200/80 bg-slate-50/50 space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <SearchInput
                id="ticket-search-input"
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="جستجوی کد تیکت، عنوان یا نام مشتری..."
                className="flex-1"
              />
              <select
                aria-label="فیلتر اولویت تیکت"
                value={priorityFilter}
                onChange={(e) =>
                  setPriorityFilter(e.target.value as ConversationPriority | 'all')
                }
                className="sm:w-40 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0066CC] focus:outline-none"
              >
                <option value="all">همه اولویت‌ها</option>
                <option value="urgent">فوری</option>
                <option value="high">بالا</option>
                <option value="normal">عادی</option>
                <option value="low">پایین</option>
              </select>
            </div>

            {filteredTickets.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-[#A2A7B2] cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="انتخاب همه تیکت‌های قابل مشاهده"
                    checked={
                      filteredTickets.length > 0 &&
                      filteredTickets.every((t) => selectedTicketIds.includes(t.id))
                    }
                    onChange={(e) =>
                      setSelectedTicketIds(
                        e.target.checked ? filteredTickets.map((t) => t.id) : [],
                      )
                    }
                    className="rounded border-white/20"
                  />
                  <span>
                    {selectedTicketIds.length > 0
                      ? `${selectedTicketIds.length} تیکت انتخاب‌شده`
                      : 'انتخاب چندتایی'}
                  </span>
                </label>

                {selectedTicketIds.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5" data-testid="tickets-bulk-bar">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleBulkTicketUpdate({
                          status: 'in_progress',
                          labelFa: 'تغییر وضعیت به در حال پیگیری',
                        })
                      }
                      className="px-2 py-1 rounded bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      در حال پیگیری
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleBulkTicketUpdate({
                          status: 'resolved',
                          labelFa: 'بستن و حل‌شدن گروهی',
                        })
                      }
                      className="px-2 py-1 rounded bg-emerald-600/90 hover:bg-emerald-600 text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      حل‌شده گروهی
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleBulkTicketUpdate({
                          priority: 'high',
                          labelFa: 'افزایش اولویت به بالا',
                        })
                      }
                      className="px-2 py-1 rounded bg-amber-600/90 hover:bg-amber-600 text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      اولویت بالا
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <ul className="divide-y divide-slate-200/75 max-h-[640px] overflow-y-auto">
            {filteredTickets.map((tck) => {
              const isSelected = activeTicket?.id === tck.id;
              const isChecked = selectedTicketIds.includes(tck.id);
              const statusMeta = getTicketStatusMeta(tck.status);
              const priorityMeta = getPriorityMeta(tck.priority);
              const statusTone =
                tck.status === 'resolved' || tck.status === 'closed'
                  ? 'success'
                  : tck.status === 'escalated'
                    ? 'danger'
                    : tck.status === 'in_progress'
                      ? 'brand'
                      : 'warning';

              return (
                <li
                  key={tck.id}
                  className={`flex items-start gap-2.5 px-3 py-3 transition-colors relative ${
                    isSelected ? 'bg-[#0066CC]/[0.06]' : 'bg-white hover:bg-slate-50/80'
                  }`}
                >
                  <input
                    type="checkbox"
                    aria-label={`انتخاب تیکت ${tck.code}`}
                    checked={isChecked}
                    onChange={() => handleToggleTicketSelect(tck.id)}
                    className="mt-1 rounded border-white/20 shrink-0 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedTicketId(tck.id)}
                    className="flex-1 min-w-0 text-right cursor-pointer space-y-1.5"
                  >
                    {isSelected ? (
                      <span
                        className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-[#0066CC]"
                        aria-hidden="true"
                      />
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 text-slate-500">
                        <code
                          dir="ltr"
                          className={`font-mono font-semibold ${
                            isSelected ? 'text-[#0066CC]' : 'text-slate-800'
                          }`}
                        >
                          {tck.code}
                        </code>
                        <span aria-hidden="true">·</span>
                        <span>{tck.categoryFa}</span>
                      </div>
                      <StatusDotText label={statusMeta.labelFa} tone={statusTone} />
                    </div>

                    <p className="text-xs sm:text-sm font-semibold text-slate-900">
                      {tck.titleFa}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{tck.customerNameFa}</span>
                      <span aria-hidden="true">·</span>
                      <span className={priorityMeta.toneClass}>
                        اولویت {priorityMeta.labelFa}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>مسئول: {tck.assignedAgentFa ?? 'تخصیص نیافته'}</span>
                      <span aria-hidden="true">·</span>
                      <span>مهلت SLA: {tck.dueDateFa}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Ticket Detail Workspace */}
        <section
          aria-label="جزئیات تیکت انتخاب‌شده"
          className="lg:col-span-6 rmx-surface rounded-xl overflow-hidden flex flex-col"
        >
          {activeTicket ? (
            <>
              <div className="p-5 border-b border-slate-200/80 bg-white space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <code dir="ltr" className="font-mono font-semibold text-slate-800">
                        {activeTicket.code}
                      </code>
                      <span aria-hidden="true">·</span>
                      <span>{activeTicket.categoryFa}</span>
                    </div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {activeTicket.titleFa}
                    </h2>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleUpdateTicketAction({
                          status: 'in_progress',
                          assigneeName: 'کارشناس فروش و پشتیبانی',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5 text-slate-500" />
                      <span>دریافت پرونده</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleUpdateTicketAction({
                          status: 'resolved',
                          resolutionSummary: 'رسیدگی و تایید نهایی توسط کارشناس واحد مربوطه',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>ثبت حل‌شدن</span>
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50/80 border border-slate-200/75 rounded-xl p-3.5">
                  {activeTicket.descriptionFa}
                </p>

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200/75 text-xs tabular-nums">
                  <div>
                    <dt className="text-slate-400">مشتری</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {activeTicket.customerNameFa}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">کارشناس مسئول</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {activeTicket.assignedAgentFa ?? 'بدون مسئول'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">مهلت پاسخگویی (SLA)</dt>
                    <dd className="font-medium text-slate-900 mt-0.5 inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-600" />
                      <span>{activeTicket.dueDateFa}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">گفتگوی مرتبط</dt>
                    <dd className="mt-0.5">
                      <button
                        type="button"
                        onClick={() => onNavigate('conversations')}
                        className="inline-flex items-center gap-1 font-mono text-[#0066CC] hover:underline cursor-pointer"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span dir="ltr">{activeTicket.relatedConversationCode}</span>
                      </button>
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Ticket Unified Activity Timeline */}
              <div className="p-5 space-y-3 bg-[#FAFAFC] max-h-[340px] overflow-y-auto">
                <h3 className="text-xs font-semibold text-slate-900">
                  تاریخچه پیگیری و مکاتبات تیکت
                </h3>
                {activeTicket.history.length === 0 ? (
                  <p className="text-xs text-slate-500">هنوز اقدامی روی این تیکت ثبت نشده است.</p>
                ) : (
                  <ul className="space-y-2.5 text-xs">
                    {activeTicket.history.map((h) => {
                      const isInternal = h.visibility === 'internal';
                      return (
                        <li
                          key={h.id}
                          className={`rounded-xl p-3.5 border space-y-1 ${
                            isInternal
                              ? 'bg-amber-50/85 border-amber-200/85 text-amber-950'
                              : 'bg-white border-slate-200/80 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span className="font-semibold inline-flex items-center gap-1.5">
                              {isInternal ? (
                                <Lock className="w-3 h-3 text-amber-700" />
                              ) : null}
                              <span>{h.actorFa}</span>
                              {isInternal ? (
                                <span className="text-amber-700 font-normal">
                                  · یادداشت داخلی محرمانه
                                </span>
                              ) : null}
                            </span>
                            <span className="text-slate-400">{h.timestampFa}</span>
                          </div>
                          <p className="leading-relaxed">{h.actionFa}</p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Reply / Note Composer */}
              <div className="p-4 border-t border-slate-200/80 bg-white space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200/70">
                    <button
                      type="button"
                      onClick={() => setCommentVisibility('public')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        commentVisibility === 'public'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      پاسخ عمومی (قابل مشاهده در درگاه مشتری)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommentVisibility('internal')}
                      className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        commentVisibility === 'internal'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Lock className="w-3 h-3" />
                      <span>یادداشت داخلی (محرمانه)</span>
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    placeholder={
                      commentVisibility === 'internal'
                        ? 'ثبت یادداشت محرمانه برای همکاران...'
                        : 'نگارش پاسخ رسمی برای مشتری روی تیکت...'
                    }
                    className={`flex-1 rounded-lg border px-3.5 py-2 text-xs focus:outline-none ${
                      commentVisibility === 'internal'
                        ? 'bg-amber-50/50 border-amber-300 text-slate-900'
                        : 'bg-slate-50/50 border-slate-200 text-slate-900 focus:bg-white focus:border-[#0066CC]'
                    }`}
                  />
                  <button
                    type="button"
                    disabled={actionBusy || !commentInput.trim()}
                    onClick={() =>
                      void handleUpdateTicketAction({
                        commentBody: commentInput.trim(),
                        commentVisibility,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-50 ${
                      commentVisibility === 'internal'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#0066CC] hover:bg-[#0052A3]'
                    }`}
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>ثبت</span>
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {/* Modal: Create New Ticket */}
      <ModalDialog
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="ثبت تیکت جدید"
        subtitle="ایجاد پرونده پیگیری در صف عملیات فروش و خدمات پس از فروش"
      >
        <form onSubmit={(e) => void handleCreateTicketSubmit(e)} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">عنوان تیکت</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="مثال: درخواست پیش‌فاکتور یا پیگیری پشتیبانی"
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">نام مشتری</label>
              <input
                type="text"
                required
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                placeholder="نام مشتری..."
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">دسته‌بندی</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-2.5 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="price_inquiry">استعلام قیمت و فروش</option>
                <option value="leasing_Circular">تسهیلات و لیزینگ</option>
                <option value="warranty_claim">گارانتی و خدمات</option>
                <option value="spare_parts">قطعات یدکی</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">اولویت</label>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-2.5 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="medium">عادی</option>
                <option value="high">بالا</option>
                <option value="critical">فوری</option>
                <option value="low">پایین</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">شرح درخواست</label>
            <textarea
              rows={3}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="جزئیات درخواست مشتری یا مورد ارجاعی..."
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-[#737A87]">
              <AlertCircle className="w-3.5 h-3.5" />
              <span>مهلت SLA بر اساس اولویت به‌صورت خودکار محاسبه می‌شود</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-white/[0.10] bg-[#1D2128] text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
              >
                {actionBusy ? 'در حال ثبت...' : 'ذخیره تیکت'}
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
