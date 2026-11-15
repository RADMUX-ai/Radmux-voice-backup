import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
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
  ApiContractPendingBanner,
  EmptyWorkspaceState,
} from '../../components/feedback/WorkspaceStates.tsx';
import {
  createV1TicketApi,
  fetchV1Tickets,
  updateV1TicketApi,
  type V1TicketServerDto,
} from '../../lib/api/v1-client.ts';

const TICKET_STATUS_TABS: readonly {
  id: TicketLifecycleStatus | 'all';
  labelFa: string;
}[] = [
  { id: 'all', labelFa: 'همه' },
  { id: 'new', labelFa: 'جدید (New)' },
  { id: 'open', labelFa: 'باز (Open)' },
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

  return {
    id: srv.id,
    code: srv.ticketCode,
    titleFa: srv.title,
    descriptionFa: srv.description,
    customerId: srv.customerId ?? 'cust-arasb-101',
    customerNameFa: srv.customerName,
    customerCompanyFa: 'مشتری ارس‌ب دیزل',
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
    categoryFa: srv.category,
    history: srv.events.map((ev) => ({
      id: ev.id,
      timestampFa: new Date(ev.createdAt).toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      actorFa: ev.actorName,
      actionFa: ev.commentBody || `رویداد: ${ev.eventType}`,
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
  const { demoFixturesEnabled, isDevRuntime, onEnableSampleFixtures, onNavigate, idToken } =
    props;

  const [statusFilter, setStatusFilter] = useState<TicketLifecycleStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<ConversationPriority | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [liveTickets, setLiveTickets] = useState<readonly SupportTicketRecord[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string>(
    SAMPLE_TICKETS[0]?.id ?? '',
  );
  const [showCreateForm, setShowCreateForm] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newDescription, setNewDescription] = useState<string>('');
  const [commentInput, setCommentInput] = useState<string>('');
  const [commentVisibility, setCommentVisibility] = useState<'public' | 'internal'>(
    'public',
  );
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<{
    endpoint: string;
    explanationFa: string;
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
      // Keep fixture fallback if offline
    }
  }, [idToken]);

  useEffect(() => {
    void refreshLiveTickets();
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
    setSuccessToast(null);
    setPendingNotice(null);
    try {
      const created = await createV1TicketApi(
        {
          title: newTitle.trim(),
          customerName: newCustomerName.trim(),
          description: newDescription.trim(),
          priority: 'medium',
        },
        idToken,
      );
      setNewTitle('');
      setNewCustomerName('');
      setNewDescription('');
      setShowCreateForm(false);
      await refreshLiveTickets();
      setSelectedTicketId(created.id);
      setSuccessToast(`تیکت جدید با کد ${created.ticketCode} در سرور ثبت شد.`);
    } catch (err) {
      setPendingNotice({
        endpoint: 'POST /api/v1/tickets',
        explanationFa: err instanceof Error ? err.message : 'خطا در ثبت تیکت',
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
    setSuccessToast(null);
    setPendingNotice(null);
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
      setSuccessToast('بروزرسانی تیکت در سرور ذخیره شد.');
    } catch (err) {
      setPendingNotice({
        endpoint: 'PATCH /api/v1/tickets',
        explanationFa: err instanceof Error ? err.message : 'خطا در بروزرسانی تیکت',
      });
    } finally {
      setActionBusy(false);
    }
  };

  if (!demoFixturesEnabled && liveTickets.length === 0) {
    return (
      <div className="space-y-5">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            مدیریت تیکت‌ها و ارجاع‌های عملیاتی (<bdi dir="ltr">Ticket Management</bdi>)
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            پیگیری ۷ وضعیت استاندارد تیکت (New, Open, In Progress, Waiting, Escalated, Resolved, Closed) و زمان‌بندی SLA
          </p>
        </div>

        <EmptyWorkspaceState
          titleFa="هیچ تیکت زنده‌ای بارگذاری نشده است"
          descriptionFa="عملیات واکشی، ایجاد، تخصیص و تغییر وضعیت تیکت نیازمند استقرار مسیرهای /api/v1/tickets در بک‌اند است. هیچ تیکتی بدون تأیید واقعی سرور ایجادشده یا تغییریافته نشان داده نمی‌شود."
          apiEndpointHint="GET /api/v1/tickets"
          isDevRuntime={isDevRuntime}
          onEnableSampleFixtures={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="tickets-management-section">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            صف تیکت‌های فروش، لیزینگ و خدمات پس از فروش
          </h2>
          <p className="text-xs text-slate-600">
            پوشش کامل ۷ وضعیت چرخه عمر تیکت به همراه تاریخچه اقدامات عمومی و داخلی
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer self-start whitespace-nowrap shrink-0"
        >
          {showCreateForm ? 'انصراف از ثبت تیکت' : '+ ثبت تیکت جدید'}
        </button>
      </div>

      {showCreateForm ? (
        <form
          onSubmit={(e) => void handleCreateTicketSubmit(e)}
          className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
        >
          <h3 className="text-xs font-bold text-slate-900">فرم ثبت تیکت جدید در سرور</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="عنوان تیکت..."
              className="rounded border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
            <input
              type="text"
              required
              value={newCustomerName}
              onChange={(e) => setNewCustomerName(e.target.value)}
              placeholder="نام مشتری..."
              className="rounded border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>
          <textarea
            rows={2}
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            placeholder="شرح تیکت..."
            className="w-full rounded border border-slate-300 p-2.5 text-xs text-slate-900"
          />
          <button
            type="submit"
            disabled={actionBusy}
            className="rounded bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-600"
          >
            ذخیره تیکت در سرور
          </button>
        </form>
      ) : null}

      {successToast ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900"
        >
          {successToast}
        </div>
      ) : null}

      {pendingNotice ? (
        <ApiContractPendingBanner
          endpoint={pendingNotice.endpoint}
          explanationFa={pendingNotice.explanationFa}
          onDismiss={() => setPendingNotice(null)}
        />
      ) : null}

      {/* 7-Status Filter Bar */}
      <div
        role="group"
        aria-label="فیلتر وضعیت تیکت‌ها"
        className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
      >
        {TICKET_STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              statusFilter === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.labelFa} ({statusCounts[tab.id]})
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Ticket List Table/Column */}
        <section
          aria-label="فهرست تیکت‌ها"
          className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden"
        >
          <div className="p-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row gap-2.5">
            <div className="flex-1">
              <label htmlFor="ticket-search-input" className="sr-only">
                جستجو در تیکت‌ها
              </label>
              <input
                id="ticket-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجوی کد تیکت، عنوان، نام مشتری، KAM-064..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="sm:w-44">
              <label htmlFor="ticket-priority-filter" className="sr-only">
                فیلتر اولویت تیکت
              </label>
              <select
                id="ticket-priority-filter"
                value={priorityFilter}
                onChange={(e) =>
                  setPriorityFilter(e.target.value as ConversationPriority | 'all')
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="all">همه اولویت‌ها</option>
                <option value="urgent">فوری (Urgent)</option>
                <option value="high">بالا (High)</option>
                <option value="normal">عادی (Normal)</option>
                <option value="low">پایین (Low)</option>
              </select>
            </div>
          </div>

          <ul className="divide-y divide-slate-200">
            {filteredTickets.map((tck) => {
              const isSelected = activeTicket?.id === tck.id;
              const statusMeta = getTicketStatusMeta(tck.status);
              const priorityMeta = getPriorityMeta(tck.priority);
              return (
                <li key={tck.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedTicketId(tck.id)}
                    className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'bg-white hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <code dir="ltr" className="font-mono font-bold">
                          {tck.code}
                        </code>
                        <span aria-hidden="true">·</span>
                        <span>{tck.categoryFa}</span>
                      </div>
                      <span
                        className={`text-[11px] font-medium ${
                          isSelected ? 'text-slate-200' : 'text-slate-600'
                        }`}
                      >
                        وضعیت: {statusMeta.labelFa}
                      </span>
                    </div>

                    <p className="text-xs sm:text-sm font-semibold">{tck.titleFa}</p>

                    <div
                      className={`flex flex-wrap items-center gap-2 text-[11px] tabular-nums ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      <span>{tck.customerNameFa}</span>
                      <span aria-hidden="true">·</span>
                      <span className={isSelected ? 'text-amber-300' : priorityMeta.toneClass}>
                        اولویت: {priorityMeta.labelFa}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>مسئول: {tck.assignedAgentFa ?? 'تخصیص نیافته'}</span>
                      <span aria-hidden="true">·</span>
                      <span>سررسید SLA: {tck.dueDateFa}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Ticket Detail View */}
        <section
          aria-label="جزئیات تیکت انتخاب‌شده"
          className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          {activeTicket ? (
            <>
              <div className="border-b border-slate-200 pb-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <code dir="ltr" className="font-mono font-bold text-slate-900">
                    {activeTicket.code}
                  </code>
                  <span>{getTicketStatusMeta(activeTicket.status).labelFa}</span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  {activeTicket.titleFa}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {activeTicket.descriptionFa}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                <div>
                  <dt className="text-slate-500">مشتری و سازمان</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeTicket.customerNameFa} ({activeTicket.customerCompanyFa})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">کارشناس مسئول</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeTicket.assignedAgentFa ?? 'بدون مسئول (Unassigned)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">زمان ایجاد / آخرین بروزرسانی</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeTicket.createdAtFa} · {activeTicket.updatedAtFa}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">مهلت پاسخگویی (SLA Due)</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">{activeTicket.dueDateFa}</dd>
                </div>
              </dl>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-between text-xs">
                <span>
                  گفتگوی منشأ:{' '}
                  <code dir="ltr" className="font-mono font-semibold text-slate-900">
                    {activeTicket.relatedConversationCode}
                  </code>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('conversations')}
                  className="text-blue-700 hover:underline font-medium cursor-pointer"
                >
                  باز کردن گفتگوی مرتبط
                </button>
              </div>

              {/* Assignment, Status & Comment Actions */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <h4 className="text-xs font-semibold text-slate-900">
                  اقدامات عملیاتی روی تیکت (متصل به PATCH /api/v1/tickets)
                </h4>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void handleUpdateTicketAction({
                        status: 'in_progress',
                        assigneeName: 'اپراتور فروش و خدمات پس از فروش',
                      })
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    تخصیص به من (در حال پیگیری)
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
                    className="px-3 py-1.5 text-xs font-medium rounded bg-emerald-700 text-white hover:bg-emerald-600 cursor-pointer"
                  >
                    ثبت حل‌شدن تیکت (Resolved)
                  </button>
                </div>

                {/* Add Comment (Public vs Internal) */}
                <div className="space-y-2 pt-2">
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setCommentVisibility('public')}
                      className={`px-2 py-1 rounded text-[11px] font-semibold ${
                        commentVisibility === 'public'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      پاسخ عمومی (قابل مشاهده در پرتال مشتری)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommentVisibility('internal')}
                      className={`px-2 py-1 rounded text-[11px] font-semibold ${
                        commentVisibility === 'internal'
                          ? 'bg-amber-800 text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      یادداشت داخلی اپراتور (محرمانه)
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      placeholder={
                        commentVisibility === 'internal'
                          ? 'یادداشت داخلی محرمانه روی تیکت...'
                          : 'پاسخ رسمی برای مشتری روی تیکت...'
                      }
                      className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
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
                      className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      ثبت
                    </button>
                  </div>
                </div>
              </div>

              {/* Activity History */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <h4 className="text-xs font-semibold text-slate-900">تاریخچه فعالیت‌های تیکت</h4>
                {activeTicket.history.length === 0 ? (
                  <p className="text-xs text-slate-500">سابقه رویدادی برای این تیکت ثبت نشده است.</p>
                ) : (
                  <ul className="divide-y divide-slate-200 text-xs">
                    {activeTicket.history.map((h) => (
                      <li key={h.id} className="py-2 space-y-0.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                          <span className="font-semibold text-slate-800">{h.actorFa}</span>
                          <span>{h.timestampFa}</span>
                        </div>
                        <p className="text-slate-700">{h.actionFa}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
