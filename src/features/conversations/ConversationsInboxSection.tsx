import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ConversationChannel,
  ConversationFolderFilter,
  ConversationPriority,
  OperatorNavKey,
  SupportConversationRecord,
} from '../../types/workspace.ts';
import { SAMPLE_CONVERSATIONS, SAMPLE_CUSTOMERS } from '../fixtures/arasb-sample-data.ts';
import { filterConversations, getPriorityMeta } from '../../utils/workspace-domain.ts';
import {
  ApiContractPendingBanner,
  EmptyWorkspaceState,
} from '../../components/feedback/WorkspaceStates.tsx';
import {
  appendV1ConversationMessageApi,
  fetchV1Conversations,
  updateV1ConversationStatusApi,
  type V1ConversationServerDto,
} from '../../lib/api/v1-client.ts';

type MobileInboxPane = 'list' | 'thread' | 'context';

function mapServerConversationToUiRecord(
  srv: V1ConversationServerDto,
): SupportConversationRecord {
  const mappedChannel: ConversationChannel =
    srv.channel === 'voice'
      ? 'voice_call'
      : srv.channel === 'portal'
        ? 'portal_ticket'
        : 'web_chat';
  const mappedStatus: SupportConversationRecord['status'] =
    srv.status === 'resolved'
      ? 'resolved'
      : srv.status === 'needs_human'
        ? 'escalated'
        : 'open';

  return {
    id: srv.id,
    code: srv.code,
    customerId: srv.customerId ?? 'cust-arasb-101',
    customerNameFa: srv.customerName,
    customerCompanyFa: srv.customerCompany || 'مشتری ارس‌ب دیزل',
    customerPhone: srv.customerPhone || '09120000000',
    customerEmail: 'customer@arasbdiesel.com',
    subjectFa: srv.subject,
    channel: mappedChannel,
    status: mappedStatus,
    priority: srv.priority,
    unreadCount: srv.unreadCount,
    assignedToMe: Boolean(srv.assignedAgentName),
    assignedOperatorFa: srv.assignedAgentName,
    lastActivityFa: new Date(srv.updatedAt).toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    lastMessagePreviewFa: srv.lastMessagePreview,
    vehicleInterestFa: srv.subject,
    relatedTicketIds: [],
    tagsFa: [srv.channel, srv.status],
    messages: srv.messages.map((m) => ({
      id: m.id,
      senderType: m.isInternalNote
        ? 'internal_note'
        : m.senderType === 'human_agent'
          ? 'human_operator'
          : m.senderType === 'ai_assistant'
            ? 'ai_assistant'
            : 'customer',
      senderNameFa: m.senderName,
      createdAtFa: new Date(m.createdAt).toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      createdAtIso: m.createdAt,
      bodyFa: m.body,
      citations: m.citations.map((c, idx) => ({
        sourceId: c.sourceCode,
        documentTitle: c.sourceTitle,
        versionLabel: 'v1.0',
        chunkRef: c.chunkId ?? `CHK-${idx + 1}`,
        approvalStatus: 'published' as const,
        excerptFa: c.excerpt,
      })),
    })),
  };
}

export function ConversationsInboxSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, isDevRuntime, onEnableSampleFixtures, onNavigate, idToken } =
    props;

  const [folderFilter, setFolderFilter] = useState<ConversationFolderFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<ConversationPriority | 'all'>('all');
  const [channelFilter, setChannelFilter] = useState<ConversationChannel | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [liveConversations, setLiveConversations] = useState<
    readonly SupportConversationRecord[]
  >([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string>(
    SAMPLE_CONVERSATIONS[0]?.id ?? '',
  );
  const [composerMode, setComposerMode] = useState<'public_reply' | 'internal_note'>(
    'public_reply',
  );
  const [draftText, setDraftText] = useState<string>('');
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [actionSuccessToast, setActionSuccessToast] = useState<string | null>(null);
  const [pendingActionNotice, setPendingActionNotice] = useState<{
    endpoint: string;
    explanationFa: string;
  } | null>(null);
  const [mobilePane, setMobilePane] = useState<MobileInboxPane>('list');

  const refreshLiveConversations = useCallback(async () => {
    try {
      const rows = await fetchV1Conversations(idToken);
      const mapped = rows.map(mapServerConversationToUiRecord);
      setLiveConversations(mapped);
      if (mapped.length > 0) {
        setSelectedConversationId((prev) =>
          prev && mapped.some((c) => c.id === prev) ? prev : mapped[0].id,
        );
      }
    } catch {
      // Keep fixture fallback if offline
    }
  }, [idToken]);

  useEffect(() => {
    void refreshLiveConversations();
  }, [refreshLiveConversations]);

  const combinedConversations = useMemo(() => {
    if (liveConversations.length > 0 && !demoFixturesEnabled) {
      return liveConversations;
    }
    if (demoFixturesEnabled) {
      const liveIds = new Set(liveConversations.map((c) => c.id));
      return [
        ...liveConversations,
        ...SAMPLE_CONVERSATIONS.filter((c) => !liveIds.has(c.id)),
      ];
    }
    return [];
  }, [liveConversations, demoFixturesEnabled]);

  const filteredConversations = useMemo(
    () =>
      filterConversations(combinedConversations, {
        folder: folderFilter,
        priority: priorityFilter,
        channel: channelFilter,
        searchQuery,
      }),
    [combinedConversations, folderFilter, priorityFilter, channelFilter, searchQuery],
  );

  const activeConversation = useMemo(
    () =>
      filteredConversations.find((c) => c.id === selectedConversationId) ??
      filteredConversations[0] ??
      null,
    [filteredConversations, selectedConversationId],
  );

  const linkedCustomer = useMemo(
    () =>
      activeConversation
        ? SAMPLE_CUSTOMERS.find((cust) => cust.id === activeConversation.customerId) ?? null
        : null,
    [activeConversation],
  );

  const handleSendMessageOrNote = async () => {
    if (!activeConversation || !draftText.trim() || actionBusy) return;
    setActionBusy(true);
    setActionSuccessToast(null);
    setPendingActionNotice(null);
    try {
      await appendV1ConversationMessageApi(
        {
          conversationId: activeConversation.id,
          senderType: composerMode === 'internal_note' ? 'system_note' : 'human_agent',
          senderName: 'اپراتور پشتیبانی ارس‌ب دیزل',
          body: draftText.trim(),
          isInternalNote: composerMode === 'internal_note',
        },
        idToken,
      );
      setDraftText('');
      await refreshLiveConversations();
      setActionSuccessToast(
        composerMode === 'internal_note'
          ? 'یادداشت داخلی اپراتور در سرور ذخیره شد (محرمانه و غیرقابل مشاهده برای مشتری).'
          : 'پاسخ عمومی کارشناس در سرور ثبت شد و در پرتال مشتری قابل مشاهده است.',
      );
    } catch (err) {
      setPendingActionNotice({
        endpoint: 'POST /api/v1/conversations/messages',
        explanationFa: err instanceof Error ? err.message : 'خطا در ارسال پیام',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateConvStatus = async (
    nextStatus: 'assigned_human' | 'resolved',
    reason?: string,
  ) => {
    if (!activeConversation || actionBusy) return;
    setActionBusy(true);
    setActionSuccessToast(null);
    try {
      await updateV1ConversationStatusApi(
        {
          id: activeConversation.id,
          status: nextStatus,
          assignedAgentName:
            nextStatus === 'assigned_human' ? 'اپراتور فروش و پشتیبانی' : undefined,
          handoffReason: reason,
        },
        idToken,
      );
      await refreshLiveConversations();
      setActionSuccessToast(
        nextStatus === 'resolved'
          ? 'گفتگو در سرور به وضعیت «حل‌شده» تغییر یافت.'
          : 'گفتگو به کارشناس انسانی اختصاص یافت.',
      );
    } catch (err) {
      setPendingActionNotice({
        endpoint: 'PATCH /api/v1/conversations',
        explanationFa: err instanceof Error ? err.message : 'خطا در تغییر وضعیت گفتگو',
      });
    } finally {
      setActionBusy(false);
    }
  };

  if (!demoFixturesEnabled && liveConversations.length === 0) {
    return (
      <div className="space-y-5">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            صندوق یکپارچه گفتگوهای مشتریان (<bdi dir="ltr">Support &amp; Sales Inbox</bdi>)
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            مدیریت ۳ ستونه گفتگوهای متنی، رونوشت تماس‌های صوتی، ارجاع‌های هوش مصنوعی و پرونده زمینه مشتری
          </p>
        </div>

        <EmptyWorkspaceState
          titleFa="صندوق گفتگوها در حالت واقعی خالی است (API سرور گفتگوها هنوز مستقر نشده)"
          descriptionFa="مسیرهای سرورلس GET /api/v1/conversations و POST /api/v1/conversations/:id/messages مربوط به فازهای بعدی بک‌اند هستند و هیچ پیام ساختگی به‌عنوان داده واقعی نمایش داده نمی‌شود. برای بررسی کامل تجربه ۳ ستونه صندوق گفتگوها، فیلترها، رونوشت تماس‌ها و شواهد RAG در محیط توسعه، پیش‌نمایش نمونه را فعال کنید."
          apiEndpointHint="GET /api/v1/conversations"
          isDevRuntime={isDevRuntime}
          onEnableSampleFixtures={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="conversations-inbox-section">
      {/* Header & Folder Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            صندوق گفتگوهای پشتیبانی و فروش (۳ ستونه)
          </h2>
          <p className="text-xs text-slate-600">
            جداسازی صریح پیام‌های عمومی مشتری، پاسخ‌های مستند هوش مصنوعی و یادداشت‌های محرمانه اپراتور
          </p>
        </div>

        <div
          role="group"
          aria-label="فیلتر پوشه گفتگوها"
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
        >
          {(
            [
              { id: 'all', label: 'همه گفتگوها' },
              { id: 'open', label: 'باز' },
              { id: 'unread', label: 'خوانده‌نشده' },
              { id: 'assigned_to_me', label: 'محول‌شده به من' },
              { id: 'unassigned', label: 'بدون مسئول' },
              { id: 'resolved', label: 'حل‌شده' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFolderFilter(tab.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                folderFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {actionSuccessToast ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900"
        >
          {actionSuccessToast}
        </div>
      ) : null}

      {pendingActionNotice ? (
        <ApiContractPendingBanner
          endpoint={pendingActionNotice.endpoint}
          explanationFa={pendingActionNotice.explanationFa}
          onDismiss={() => setPendingActionNotice(null)}
        />
      ) : null}

      {/* Mobile Responsive 3-Pane Switcher (Visible below lg breakpoint) */}
      <div
        role="tablist"
        aria-label="جا‌به‌جایی پنل‌های صندوق گفتگو در موبایل"
        className="flex lg:hidden items-center gap-1 p-1 bg-slate-200/80 rounded-lg"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'list'}
          onClick={() => setMobilePane('list')}
          className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
            mobilePane === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700'
          }`}
        >
          ۱. لیست گفتگوها ({filteredConversations.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'thread'}
          onClick={() => setMobilePane('thread')}
          className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
            mobilePane === 'thread' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700'
          }`}
        >
          ۲. متن گفتگو
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'context'}
          onClick={() => setMobilePane('context')}
          className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
            mobilePane === 'context' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700'
          }`}
        >
          ۳. پرونده مشتری
        </button>
      </div>

      {/* Three-Pane Inbox Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT PANE (in RTL: Right-most column visually): Conversation List */}
        <section
          aria-label="فهرست گفتگوها"
          className={`lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden ${
            mobilePane === 'list' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="p-3.5 border-b border-slate-200 space-y-2.5 bg-slate-50/60">
            <div>
              <label htmlFor="inbox-search-input" className="sr-only">
                جستجو در گفتگوها
              </label>
              <input
                id="inbox-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجوی نام مشتری، کد گفتگو، کاما ۶ تن، شایان..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="inbox-priority-select" className="block text-[11px] text-slate-500 mb-0.5">
                  فیلتر اولویت
                </label>
                <select
                  id="inbox-priority-select"
                  value={priorityFilter}
                  onChange={(e) =>
                    setPriorityFilter(e.target.value as ConversationPriority | 'all')
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                >
                  <option value="all">همه اولویت‌ها</option>
                  <option value="urgent">فوری (Urgent)</option>
                  <option value="high">بالا (High)</option>
                  <option value="normal">عادی (Normal)</option>
                  <option value="low">پایین (Low)</option>
                </select>
              </div>
              <div>
                <label htmlFor="inbox-channel-select" className="block text-[11px] text-slate-500 mb-0.5">
                  کانال ارتباطی
                </label>
                <select
                  id="inbox-channel-select"
                  value={channelFilter}
                  onChange={(e) =>
                    setChannelFilter(e.target.value as ConversationChannel | 'all')
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                >
                  <option value="all">همه کانال‌ها</option>
                  <option value="web_chat">چت وب (Web Chat)</option>
                  <option value="voice_call">تماس صوتی (Voice Call)</option>
                  <option value="portal_ticket">پرتال تیکت</option>
                </select>
              </div>
            </div>
          </div>

          {filteredConversations.length === 0 ? (
            <div className="p-6 text-center space-y-2 text-xs text-slate-600">
              <p className="font-semibold text-slate-800">هیچ گفتگویی با فیلترهای فعلی یافت نشد.</p>
              <button
                type="button"
                onClick={() => {
                  setFolderFilter('all');
                  setPriorityFilter('all');
                  setChannelFilter('all');
                  setSearchQuery('');
                }}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                پاک کردن فیلترها
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 max-h-[640px] overflow-y-auto">
              {filteredConversations.map((conv) => {
                const isSelected = activeConversation?.id === conv.id;
                const priorityMeta = getPriorityMeta(conv.priority);
                return (
                  <li key={conv.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedConversationId(conv.id);
                        setMobilePane('thread');
                      }}
                      className={`w-full text-right p-3.5 transition-colors cursor-pointer space-y-1.5 ${
                        isSelected
                          ? 'bg-slate-900 text-white'
                          : 'bg-white hover:bg-slate-50 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold truncate">{conv.customerNameFa}</span>
                        <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                          {conv.unreadCount > 0 ? (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                                isSelected
                                  ? 'bg-amber-400 text-slate-950'
                                  : 'bg-blue-700 text-white'
                              }`}
                            >
                              {conv.unreadCount} خوانده‌نشده
                            </span>
                          ) : null}
                          <span className={isSelected ? 'text-slate-300' : 'text-slate-500'}>
                            {conv.lastActivityFa}
                          </span>
                        </div>
                      </div>

                      <p
                        className={`text-xs font-medium line-clamp-1 ${
                          isSelected ? 'text-slate-100' : 'text-slate-800'
                        }`}
                      >
                        {conv.subjectFa}
                      </p>

                      <p
                        className={`text-xs line-clamp-2 leading-relaxed ${
                          isSelected ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {conv.lastMessagePreviewFa}
                      </p>

                      <div
                        className={`flex flex-wrap items-center gap-1.5 pt-1 text-[11px] ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        <code dir="ltr" className="font-mono">
                          {conv.code}
                        </code>
                        <span aria-hidden="true">·</span>
                        <span>
                          {conv.channel === 'voice_call'
                            ? 'تماس صوتی'
                            : conv.channel === 'web_chat'
                              ? 'چت وب'
                              : 'پرتال تیکت'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={isSelected ? 'text-amber-300' : priorityMeta.toneClass}>
                          اولویت: {priorityMeta.labelFa}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {conv.assignedOperatorFa ? conv.assignedOperatorFa : 'بدون مسئول'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* MIDDLE PANE: Conversation History & Composer */}
        <section
          aria-label="متن گفتگو و ارسال پیام"
          className={`lg:col-span-5 bg-white border border-slate-200 rounded-lg flex flex-col ${
            mobilePane === 'thread' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {activeConversation ? (
            <>
              {/* Conversation Thread Header */}
              <div className="p-4 border-b border-slate-200 space-y-2 bg-slate-50/50">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <code dir="ltr" className="font-mono font-semibold text-slate-800">
                        {activeConversation.code}
                      </code>
                      <span aria-hidden="true">·</span>
                      <span>{activeConversation.customerCompanyFa}</span>
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 mt-0.5">
                      {activeConversation.subjectFa}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleUpdateConvStatus(
                          'assigned_human',
                          'تخصیص مستقیم به اپراتور در صندوق گفتگوها',
                        )
                      }
                      className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      پذیرش و تخصیص به من
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleUpdateConvStatus('resolved')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      بستن و حل‌شدن گفتگو
                    </button>
                  </div>
                </div>
              </div>

              {/* Message History */}
              <div className="p-4 space-y-4 max-h-[480px] overflow-y-auto">
                {activeConversation.messages.map((msg) => {
                  const isInternal = msg.senderType === 'internal_note';
                  const isAi = msg.senderType === 'ai_assistant';
                  const isCustomer = msg.senderType === 'customer';

                  return (
                    <article
                      key={msg.id}
                      className={`rounded-lg p-3.5 border space-y-2 text-xs sm:text-sm ${
                        isInternal
                          ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                          : isAi
                            ? 'bg-slate-900 text-white border-slate-800'
                            : isCustomer
                              ? 'bg-slate-50 border-slate-200 text-slate-900'
                              : 'bg-blue-50/70 border-blue-200 text-slate-900'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold">{msg.senderNameFa}</span>
                        <div className="flex items-center gap-2 tabular-nums opacity-80">
                          {msg.isVoiceTranscript ? (
                            <span>
                              رونوشت صوتی ({msg.voiceDurationSec ?? 0} ثانیه)
                            </span>
                          ) : null}
                          <span>{msg.createdAtFa}</span>
                        </div>
                      </div>

                      <p className="leading-relaxed">{msg.bodyFa}</p>

                      {msg.decisionType ? (
                        <div className="pt-2 border-t border-slate-700/60 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                          <span>
                            تصمیم سیاست AI:{' '}
                            <code dir="ltr" className="font-mono text-amber-300">
                              decision={msg.decisionType}
                            </code>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            باند اطمینان شواهد:{' '}
                            <code dir="ltr" className="font-mono text-emerald-300">
                              confidence={msg.confidenceBand ?? 'high'}
                            </code>
                          </span>
                        </div>
                      ) : null}

                      {msg.citations && msg.citations.length > 0 ? (
                        <div className="pt-2 border-t border-slate-700/60 space-y-1.5">
                          <p className="text-[11px] font-semibold text-slate-300">
                            منابع و شواهد بازیابی‌شده (RAG Citations):
                          </p>
                          {msg.citations.map((cit) => (
                            <div
                              key={cit.chunkRef}
                              className="bg-slate-800/90 border border-slate-700 rounded p-2.5 text-xs space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-white">{cit.documentTitle}</span>
                                <code dir="ltr" className="font-mono text-[11px] text-amber-300">
                                  {cit.sourceId} · {cit.chunkRef}
                                </code>
                              </div>
                              <p className="text-slate-300 text-[11px] leading-relaxed">
                                {cit.excerptFa}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>

              {/* Message Composer (Public Reply vs Internal Note) */}
              <div className="p-3.5 border-t border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 p-0.5 bg-slate-200 rounded-md">
                    <button
                      type="button"
                      onClick={() => setComposerMode('public_reply')}
                      className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                        composerMode === 'public_reply'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-700'
                      }`}
                    >
                      پاسخ عمومی به مشتری
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('internal_note')}
                      className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                        composerMode === 'internal_note'
                          ? 'bg-amber-900 text-white'
                          : 'text-slate-700'
                      }`}
                    >
                      یادداشت داخلی اپراتور (محرمانه)
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate('voice')}
                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    اتاق تماس صوتی
                  </button>
                </div>

                <div>
                  <label htmlFor="conversation-composer-textarea" className="sr-only">
                    متن پیام یا یادداشت
                  </label>
                  <textarea
                    id="conversation-composer-textarea"
                    rows={3}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder={
                      composerMode === 'internal_note'
                        ? 'ثبت یادداشت محرمانه برای همکاران فروش/پشتیبانی (به مشتری نمایش داده نمی‌شود)...'
                        : 'نگارش پاسخ رسمی به مشتری...'
                    }
                    className={`w-full rounded-md border px-3 py-2 text-xs sm:text-sm focus:outline-none ${
                      composerMode === 'internal_note'
                        ? 'bg-amber-50/60 border-amber-300 text-slate-900'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPendingActionNotice({
                        endpoint: 'POST /api/v1/knowledge/documents (Attachment Upload)',
                        explanationFa:
                          'پیوست فایل به گفتگو نیازمند باکت خصوصی Supabase Storage و مسیر امضاشده سرور است.',
                      })
                    }
                    className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    پیوست سند / پیش‌فاکتور (Pending API)
                  </button>

                  <button
                    type="button"
                    disabled={actionBusy || !draftText.trim()}
                    onClick={() => void handleSendMessageOrNote()}
                    className="px-4 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {actionBusy
                      ? 'در حال ثبت...'
                      : composerMode === 'internal_note'
                        ? 'ثبت یادداشت داخلی محرمانه'
                        : 'ارسال پاسخ رسمی به مشتری'}
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </section>

        {/* RIGHT PANE (in RTL: Left-most column visually): Customer Context */}
        <aside
          aria-label="پرونده و زمینه مشتری"
          className={`lg:col-span-3 bg-white border border-slate-200 rounded-lg p-4 space-y-4 ${
            mobilePane === 'context' ? 'block' : 'hidden lg:block'
          }`}
        >
          {activeConversation ? (
            <>
              <div className="border-b border-slate-200 pb-3 space-y-1">
                <p className="text-[11px] text-slate-500">پرونده مشتری مرتبط (Customer Context)</p>
                <h3 className="text-sm font-bold text-slate-900">
                  {activeConversation.customerNameFa}
                </h3>
                <p className="text-xs text-slate-600">{activeConversation.customerCompanyFa}</p>
              </div>

              <dl className="space-y-2.5 text-xs">
                <div>
                  <dt className="text-slate-500">شماره تماس و ایمیل</dt>
                  <dd dir="ltr" className="font-mono text-slate-900 text-right mt-0.5">
                    {activeConversation.customerPhone} · {activeConversation.customerEmail}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">محصول / خدمت مورد علاقه</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeConversation.vehicleInterestFa}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">کارشناس مسئول پرونده</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeConversation.assignedOperatorFa ?? 'تخصیص نیافته'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">برچسب‌های پرونده</dt>
                  <dd className="text-slate-700 mt-0.5">
                    {activeConversation.tagsFa.join(' · ')}
                  </dd>
                </div>
              </dl>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <h4 className="text-xs font-semibold text-slate-900">تیکت‌های مرتبط</h4>
                {activeConversation.relatedTicketIds.map((tckCode) => (
                  <div
                    key={tckCode}
                    className="p-2.5 rounded border border-slate-200 bg-slate-50 flex items-center justify-between text-xs"
                  >
                    <code dir="ltr" className="font-mono font-semibold text-slate-900">
                      {tckCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => onNavigate('tickets')}
                      className="text-blue-700 hover:underline font-medium cursor-pointer"
                    >
                      مشاهده تیکت
                    </button>
                  </div>
                ))}
              </div>

              {linkedCustomer ? (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-900">خلاصه پرونده در CRM</h4>
                    <button
                      type="button"
                      onClick={() => onNavigate('customers')}
                      className="text-xs text-blue-700 hover:underline cursor-pointer"
                    >
                      پرونده کامل CRM
                    </button>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {linkedCustomer.publicSummaryFa}
                  </p>
                </div>
              ) : null}
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
