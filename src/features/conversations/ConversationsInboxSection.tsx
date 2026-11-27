import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Send,
  Lock,
  Sparkles,
  UserCheck,
  CheckCircle2,
  Phone,
  Building2,
  Plus,
  BookOpen,
  ArrowUpLeft,
} from 'lucide-react';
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
  appendV1ConversationMessageApi,
  bulkUpdateV1ConversationsApi,
  createV1ConversationApi,
  fetchV1Conversations,
  updateV1ConversationStatusApi,
  type V1ConversationServerDto,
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
    customerId: srv.customerId ?? `cust-${srv.id}`,
    customerNameFa: srv.customerName,
    customerCompanyFa: srv.customerCompany || 'مشتری سازمانی',
    customerPhone: srv.customerPhone || '—',
    customerEmail: '',
    subjectFa: srv.subject,
    channel: mappedChannel,
    status: mappedStatus,
    priority: srv.priority === 'medium' ? 'normal' : srv.priority,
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
    tagsFa: [
      srv.channel === 'voice' ? 'تماس صوتی' : srv.channel === 'portal' ? 'درگاه مشتری' : 'چت وب',
      srv.status === 'needs_human'
        ? 'ارجاع به کارشناس'
        : srv.status === 'resolved'
          ? 'حل‌شده'
          : 'در جریان',
    ],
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

const FOLDER_OPTIONS: readonly { id: ConversationFolderFilter; label: string }[] = [
  { id: 'all', label: 'همه' },
  { id: 'open', label: 'باز' },
  { id: 'unread', label: 'خوانده‌نشده' },
  { id: 'assigned_to_me', label: 'محول‌شده به من' },
  { id: 'unassigned', label: 'بدون مسئول' },
  { id: 'resolved', label: 'حل‌شده' },
];

export function ConversationsInboxSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, onEnableSampleFixtures, onNavigate, idToken } = props;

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
  const [feedbackBanner, setFeedbackBanner] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);
  const [mobilePane, setMobilePane] = useState<MobileInboxPane>('list');
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);

  // New conversation modal
  const [createModalOpen, setCreateModalOpen] = useState<boolean>(false);
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newCustomerCompany, setNewCustomerCompany] = useState<string>('');
  const [newCustomerPhone, setNewCustomerPhone] = useState<string>('');
  const [newSubject, setNewSubject] = useState<string>('');
  const [newInitialMessage, setNewInitialMessage] = useState<string>('');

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
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        message:
          err instanceof Error
            ? err.message
            : 'خطا در دریافت فهرست گفتگوها از سرور. لطفاً دوباره تلاش کنید.',
      });
    }
  }, [idToken]);

  useEffect(() => {
    void refreshLiveConversations();
    const handleRealtimeResync = () => {
      void refreshLiveConversations();
    };
    window.addEventListener('radmux:realtime-resync', handleRealtimeResync);
    return () => window.removeEventListener('radmux:realtime-resync', handleRealtimeResync);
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
    setFeedbackBanner(null);
    try {
      await appendV1ConversationMessageApi(
        {
          conversationId: activeConversation.id,
          senderType: composerMode === 'internal_note' ? 'system_note' : 'human_agent',
          senderName: 'کارشناس پشتیبانی',
          body: draftText.trim(),
          isInternalNote: composerMode === 'internal_note',
        },
        idToken,
      );
      setDraftText('');
      await refreshLiveConversations();
      setFeedbackBanner({
        tone: 'success',
        message:
          composerMode === 'internal_note'
            ? 'یادداشت داخلی کارشناس ثبت شد (محرمانه و غیرقابل مشاهده برای مشتری).'
            : 'پاسخ رسمی کارشناس ارسال شد و در درگاه مشتری قابل مشاهده است.',
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت پیام',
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
    setFeedbackBanner(null);
    try {
      await updateV1ConversationStatusApi(
        {
          id: activeConversation.id,
          status: nextStatus,
          assignedAgentName:
            nextStatus === 'assigned_human' ? 'کارشناس فروش و پشتیبانی' : undefined,
          handoffReason: reason,
        },
        idToken,
      );
      await refreshLiveConversations();
      setFeedbackBanner({
        tone: 'success',
        message:
          nextStatus === 'resolved'
            ? 'گفتگو به وضعیت «حل‌شده» تغییر یافت.'
            : 'گفتگو به شما اختصاص یافت.',
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بروزرسانی وضعیت گفتگو',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleSelectConv = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkConversationAction = async (patch: {
    status?: 'resolved' | 'human_assigned';
    priority?: 'urgent' | 'high';
    assignedAgentName?: string;
    labelFa: string;
  }) => {
    if (selectedIds.length === 0 || actionBusy) return;
    setActionBusy(true);
    setFeedbackBanner(null);
    try {
      const res = await bulkUpdateV1ConversationsApi(
        {
          conversationIds: selectedIds,
          status: patch.status,
          priority: patch.priority,
          assignedAgentName: patch.assignedAgentName,
        },
        idToken,
      );
      setSelectedIds([]);
      await refreshLiveConversations();
      setFeedbackBanner({
        tone: 'success',
        message: `${patch.labelFa} برای ${res.updatedCount || selectedIds.length} گفتگو اعمال شد.`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در عملیات گروهی گفتگوها',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateConversation = async (e: FormEvent) => {
    e.preventDefault();
    if (!newCustomerName.trim() || !newSubject.trim() || actionBusy) return;
    setActionBusy(true);
    setFeedbackBanner(null);
    try {
      const res = await createV1ConversationApi(
        {
          customerName: newCustomerName.trim(),
          customerCompany: newCustomerCompany.trim() || 'مشتری سازمانی',
          customerPhone: newCustomerPhone.trim() || '09120000000',
          subject: newSubject.trim(),
          channel: 'web_chat',
          priority: 'medium',
          initialMessage: newInitialMessage.trim() || newSubject.trim(),
          autoAiReply: true,
        },
        idToken,
      );
      setCreateModalOpen(false);
      setNewCustomerName('');
      setNewCustomerCompany('');
      setNewCustomerPhone('');
      setNewSubject('');
      setNewInitialMessage('');
      await refreshLiveConversations();
      setSelectedConversationId(res.conversation.id);
      setMobilePane('thread');
      setFeedbackBanner({
        tone: 'success',
        message: `گفتگوی جدید (${res.conversation.code}) ایجاد شد و پاسخ اولیه دستیار هوشمند ثبت گردید.`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ایجاد گفتگو',
      });
    } finally {
      setActionBusy(false);
    }
  };

  if (!demoFixturesEnabled && liveConversations.length === 0) {
    return (
      <div className="space-y-6" data-testid="conversations-inbox-section">
        <PageHeader
          title="گفتگوها"
          subtitle="مدیریت یکپارچه پیام‌های مشتریان، پاسخ‌های دستیار هوشمند و یادداشت‌های تیمی"
          actions={
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>گفتگوی جدید</span>
            </button>
          }
        />
        <CleanEmptyState
          title="هیچ گفتگوی فعالی در صندوق وجود ندارد"
          description="می‌توانید یک گفتگوی جدید آغاز کنید یا داده‌های نمونه را برای بررسی صندوق گفتگوها بارگذاری نمایید."
          actionLabel="بارگذاری داده‌های نمونه"
          onAction={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="conversations-inbox-section">
      {/* Header & Folder Filter */}
      <PageHeader
        title="گفتگوها"
        subtitle="صندوق پشتیبانی و فروش با تفکیک پیام‌های عمومی مشتری، پاسخ‌های مستند هوش مصنوعی و یادداشت‌های داخلی"
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedControl
              ariaLabel="فیلتر پوشه گفتگوها"
              value={folderFilter}
              onChange={setFolderFilter}
              options={FOLDER_OPTIONS}
              size="sm"
            />
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium transition-colors cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>گفتگوی جدید</span>
            </button>
          </div>
        }
      />

      {feedbackBanner ? (
        <InlineFeedbackBanner
          message={feedbackBanner.message}
          tone={feedbackBanner.tone}
          onDismiss={() => setFeedbackBanner(null)}
        />
      ) : null}

      {/* Mobile / Tablet Pane Switcher */}
      <div
        role="tablist"
        aria-label="جا‌به‌جایی پنل‌های صندوق گفتگو در موبایل"
        className="flex lg:hidden items-center gap-1 p-1 bg-slate-200/75 rounded-lg"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'list'}
          onClick={() => setMobilePane('list')}
          className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer tabular-nums ${
            mobilePane === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          لیست گفتگوها ({filteredConversations.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'thread'}
          onClick={() => setMobilePane('thread')}
          className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
            mobilePane === 'thread' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          متن گفتگو
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'context'}
          onClick={() => setMobilePane('context')}
          className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
            mobilePane === 'context' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          پرونده مشتری
        </button>
      </div>

      {/* Balanced 3-Pane Support Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* PANE 1: Conversation List */}
        <section
          aria-label="فهرست گفتگوها"
          className={`lg:col-span-4 rmx-surface rounded-xl overflow-hidden flex flex-col ${
            mobilePane === 'list' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="p-3.5 border-b border-slate-200/80 space-y-2.5 bg-slate-50/50">
            <SearchInput
              id="inbox-search-input"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="جستجوی نام مشتری، کد گفتگو یا موضوع..."
            />

            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="فیلتر اولویت"
                value={priorityFilter}
                onChange={(e) =>
                  setPriorityFilter(e.target.value as ConversationPriority | 'all')
                }
                className="w-full rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0066CC] focus:outline-none"
              >
                <option value="all">همه اولویت‌ها</option>
                <option value="urgent">فوری</option>
                <option value="high">بالا</option>
                <option value="normal">عادی</option>
                <option value="low">پایین</option>
              </select>

              <select
                aria-label="فیلتر کانال"
                value={channelFilter}
                onChange={(e) =>
                  setChannelFilter(e.target.value as ConversationChannel | 'all')
                }
                className="w-full rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0066CC] focus:outline-none"
              >
                <option value="all">همه کانال‌ها</option>
                <option value="web_chat">چت وب‌سایت</option>
                <option value="voice_call">تماس صوتی</option>
                <option value="portal_ticket">درگاه مشتری</option>
              </select>
            </div>

            {filteredConversations.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-[#A2A7B2] cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="انتخاب همه گفتگوهای قابل مشاهده"
                    checked={
                      filteredConversations.length > 0 &&
                      filteredConversations.every((c) => selectedIds.includes(c.id))
                    }
                    onChange={(e) =>
                      setSelectedIds(
                        e.target.checked ? filteredConversations.map((c) => c.id) : [],
                      )
                    }
                    className="rounded border-white/20"
                  />
                  <span>
                    {selectedIds.length > 0
                      ? `${selectedIds.length} گفتگو انتخاب‌شده`
                      : 'انتخاب چندتایی'}
                  </span>
                </label>

                {selectedIds.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5" data-testid="conversations-bulk-bar">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleBulkConversationAction({
                          status: 'resolved',
                          labelFa: 'تغییر وضعیت به حل‌شده',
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
                        void handleBulkConversationAction({
                          status: 'human_assigned',
                          assignedAgentName: 'تیم پشتیبانی',
                          labelFa: 'ارجاع به کارشناس',
                        })
                      }
                      className="px-2 py-1 rounded bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      اختصاص گروهی
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleBulkConversationAction({
                          priority: 'urgent',
                          labelFa: 'تنظیم اولویت فوری',
                        })
                      }
                      className="px-2 py-1 rounded bg-amber-600/90 hover:bg-amber-600 text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      فوری
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {filteredConversations.length === 0 ? (
            <div className="p-8 text-center space-y-2.5 text-xs text-slate-500">
              <p className="font-medium text-slate-800">هیچ گفتگویی با فیلترهای انتخابی یافت نشد</p>
              <button
                type="button"
                onClick={() => {
                  setFolderFilter('all');
                  setPriorityFilter('all');
                  setChannelFilter('all');
                  setSearchQuery('');
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                پاک کردن فیلترها
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200/75 max-h-[660px] overflow-y-auto">
              {filteredConversations.map((conv) => {
                const isSelected = activeConversation?.id === conv.id;
                const isChecked = selectedIds.includes(conv.id);
                const priorityMeta = getPriorityMeta(conv.priority);
                return (
                  <li
                    key={conv.id}
                    className={`flex items-start gap-2.5 px-3 py-3 transition-colors relative ${
                      isSelected ? 'bg-[#0066CC]/[0.06]' : 'bg-white hover:bg-slate-50/80'
                    }`}
                  >
                    <input
                      type="checkbox"
                      aria-label={`انتخاب گفتگوی ${conv.customerNameFa}`}
                      checked={isChecked}
                      onChange={() => handleToggleSelectConv(conv.id)}
                      className="mt-1 rounded border-white/20 shrink-0 cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedConversationId(conv.id);
                        setMobilePane('thread');
                      }}
                      className="flex-1 min-w-0 text-right cursor-pointer space-y-1.5"
                    >
                      {isSelected ? (
                        <span
                          className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-[#0066CC]"
                          aria-hidden="true"
                        />
                      ) : null}

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-semibold truncate ${
                            isSelected ? 'text-[#0066CC]' : 'text-slate-900'
                          }`}
                        >
                          {conv.customerNameFa}
                        </span>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          {conv.unreadCount > 0 ? (
                            <span className="w-5 h-5 rounded-full bg-[#0066CC] text-white text-[11px] font-semibold inline-flex items-center justify-center">
                              {conv.unreadCount}
                            </span>
                          ) : null}
                          <span className="text-[11px] text-slate-400">
                            {conv.lastActivityFa}
                          </span>
                        </div>
                      </div>

                      <p className="text-xs font-medium text-slate-800 line-clamp-1">
                        {conv.subjectFa}
                      </p>

                      <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                        {conv.lastMessagePreviewFa}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-slate-400 tabular-nums">
                        <code dir="ltr" className="font-mono text-slate-500">
                          {conv.code}
                        </code>
                        <span aria-hidden="true">·</span>
                        <span>
                          {conv.channel === 'voice_call'
                            ? 'تماس صوتی'
                            : conv.channel === 'web_chat'
                              ? 'چت وب'
                              : 'درگاه مشتری'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={priorityMeta.toneClass}>
                          {priorityMeta.labelFa}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* PANE 2: Conversation Timeline & Composer */}
        <section
          aria-label="متن گفتگو و ارسال پیام"
          className={`lg:col-span-5 rmx-surface rounded-xl overflow-hidden flex flex-col ${
            mobilePane === 'thread' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {activeConversation ? (
            <>
              {/* Thread Header */}
              <div className="px-5 py-4 border-b border-slate-200/80 flex flex-wrap items-start justify-between gap-3 bg-white">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                    <code dir="ltr" className="font-mono font-medium text-slate-700">
                      {activeConversation.code}
                    </code>
                    <span aria-hidden="true">·</span>
                    <span>{activeConversation.customerCompanyFa}</span>
                  </div>
                  <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                    {activeConversation.subjectFa}
                  </h2>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      void handleUpdateConvStatus(
                        'assigned_human',
                        'پذیرش مستقیم توسط کارشناس در صندوق گفتگوها',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-slate-500" />
                    <span>اختصاص به من</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleUpdateConvStatus('resolved')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>حل‌شدن گفتگو</span>
                  </button>
                </div>
              </div>

              {/* Message Timeline */}
              <div className="p-5 space-y-4 max-h-[500px] overflow-y-auto bg-[#FAFAFC]">
                {activeConversation.messages.map((msg) => {
                  const isInternal = msg.senderType === 'internal_note';
                  const isAi = msg.senderType === 'ai_assistant';
                  const isCustomer = msg.senderType === 'customer';

                  return (
                    <article
                      key={msg.id}
                      className={`rounded-xl p-4 border space-y-2.5 text-xs sm:text-sm transition-all ${
                        isInternal
                          ? 'bg-amber-50/90 border-amber-200/90 text-amber-950'
                          : isAi
                            ? 'bg-sky-50/75 border-sky-200/80 text-slate-900'
                            : isCustomer
                              ? 'bg-white border-slate-200/85 text-slate-900 shadow-2xs'
                              : 'bg-[#0066CC]/[0.06] border-[#0066CC]/20 text-slate-900'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5">
                          {isInternal ? (
                            <Lock className="w-3.5 h-3.5 text-amber-700" />
                          ) : isAi ? (
                            <Sparkles className="w-3.5 h-3.5 text-[#0066CC]" />
                          ) : null}
                          <span className="font-semibold text-slate-900">
                            {msg.senderNameFa}
                          </span>
                          {isInternal ? (
                            <span className="text-[11px] text-amber-700 font-medium">
                              · یادداشت داخلی محرمانه
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                          {msg.isVoiceTranscript ? (
                            <span>رونوشت صوتی ({msg.voiceDurationSec ?? 0} ثانیه)</span>
                          ) : null}
                          <span>{msg.createdAtFa}</span>
                        </div>
                      </div>

                      <p className="leading-relaxed text-slate-800 whitespace-pre-line">
                        {msg.bodyFa}
                      </p>

                      {msg.citations && msg.citations.length > 0 ? (
                        <div className="pt-2.5 border-t border-sky-200/60 space-y-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                            <BookOpen className="w-3.5 h-3.5 text-[#0066CC]" />
                            <span>منابع مستند بازیابی‌شده از پایگاه دانش:</span>
                          </div>
                          <div className="space-y-1.5">
                            {msg.citations.map((cit) => (
                              <div
                                key={cit.chunkRef}
                                className="rounded-lg bg-white/90 border border-slate-200/80 px-3 py-2 text-xs space-y-1"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-medium text-slate-900">
                                    {cit.documentTitle}
                                  </span>
                                  <code
                                    dir="ltr"
                                    className="font-mono text-[11px] text-[#0066CC]"
                                  >
                                    {cit.sourceId}
                                  </code>
                                </div>
                                <p className="text-slate-600 text-[11px] leading-relaxed">
                                  {cit.excerptFa}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>

              {/* Message Composer */}
              <div className="p-4 border-t border-slate-200/80 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200/70">
                    <button
                      type="button"
                      onClick={() => setComposerMode('public_reply')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        composerMode === 'public_reply'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      پاسخ عمومی به مشتری
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('internal_note')}
                      className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        composerMode === 'internal_note'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Lock className="w-3 h-3" />
                      <span>یادداشت داخلی (محرمانه)</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate('voice')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>پشتیبانی صوتی</span>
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
                        ? 'ثبت یادداشت محرمانه برای همکاران فروش و پشتیبانی (به مشتری نمایش داده نمی‌شود)...'
                        : 'نگارش پاسخ رسمی به مشتری...'
                    }
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm focus:outline-none transition-colors ${
                      composerMode === 'internal_note'
                        ? 'bg-amber-50/50 border-amber-300 text-slate-900 focus:border-amber-500'
                        : 'bg-slate-50/50 border-slate-200/90 text-slate-900 focus:bg-white focus:border-[#0066CC]'
                    }`}
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {composerMode === 'internal_note'
                      ? 'صرفاً قابل مشاهده برای اعضای تیم داخلی'
                      : 'ارسال مستقیم به درگاه مشتری و ویجت گفتگو'}
                  </span>

                  <button
                    type="button"
                    disabled={actionBusy || !draftText.trim()}
                    onClick={() => void handleSendMessageOrNote()}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg text-white transition-colors cursor-pointer disabled:opacity-50 ${
                      composerMode === 'internal_note'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#0066CC] hover:bg-[#0052A3]'
                    }`}
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {actionBusy
                        ? 'در حال ثبت...'
                        : composerMode === 'internal_note'
                          ? 'ثبت یادداشت داخلی'
                          : 'ارسال پاسخ به مشتری'}
                    </span>
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </section>

        {/* PANE 3: Customer Context */}
        <aside
          aria-label="پرونده و زمینه مشتری"
          className={`lg:col-span-3 rmx-surface rounded-xl p-5 space-y-5 ${
            mobilePane === 'context' ? 'block' : 'hidden lg:block'
          }`}
        >
          {activeConversation ? (
            <>
              <div className="pb-4 border-b border-slate-200/80 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400">پرونده مشتری</span>
                  <StatusDotText
                    label={
                      activeConversation.status === 'resolved'
                        ? 'حل‌شده'
                        : activeConversation.status === 'escalated'
                          ? 'نیازمند کارشناس'
                          : 'فعال'
                    }
                    tone={
                      activeConversation.status === 'resolved'
                        ? 'success'
                        : activeConversation.status === 'escalated'
                          ? 'warning'
                          : 'brand'
                    }
                  />
                </div>
                <h3 className="text-base font-semibold text-slate-900">
                  {activeConversation.customerNameFa}
                </h3>
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{activeConversation.customerCompanyFa}</span>
                </p>
              </div>

              <dl className="space-y-3 text-xs">
                <div>
                  <dt className="text-slate-400">اطلاعات تماس</dt>
                  <dd dir="ltr" className="font-mono text-slate-800 text-right mt-0.5 tabular-nums">
                    {activeConversation.customerPhone}
                  </dd>
                  <dd dir="ltr" className="font-mono text-slate-500 text-right text-[11px]">
                    {activeConversation.customerEmail}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-400">محصول یا خدمت مورد تقاضا</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeConversation.vehicleInterestFa}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-400">کارشناس مسئول</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {activeConversation.assignedOperatorFa ?? 'تخصیص نیافته'}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-400">برچسب‌ها</dt>
                  <dd className="text-slate-700 mt-0.5">
                    {activeConversation.tagsFa.join(' · ')}
                  </dd>
                </div>
              </dl>

              {activeConversation.relatedTicketIds.length > 0 ? (
                <div className="pt-4 border-t border-slate-200/80 space-y-2">
                  <h4 className="text-xs font-semibold text-slate-900">تیکت‌های مرتبط</h4>
                  {activeConversation.relatedTicketIds.map((tckCode) => (
                    <div
                      key={tckCode}
                      className="px-3 py-2 rounded-lg border border-slate-200/80 bg-slate-50/70 flex items-center justify-between text-xs"
                    >
                      <code dir="ltr" className="font-mono font-medium text-slate-800">
                        {tckCode}
                      </code>
                      <button
                        type="button"
                        onClick={() => onNavigate('tickets')}
                        className="text-[#0066CC] hover:underline font-medium cursor-pointer"
                      >
                        مشاهده تیکت
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="pt-4 border-t border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-900">خلاصه سابقه در CRM</h4>
                  <button
                    type="button"
                    onClick={() => onNavigate('customers')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                  >
                    <span>پرونده کامل</span>
                    <ArrowUpLeft className="w-3 h-3" />
                  </button>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {linkedCustomer
                    ? linkedCustomer.publicSummaryFa
                    : 'پرونده مشتری در سیستم مدیریت ارتباط با مشتریان ثبت شده و آماده پیگیری فروش است.'}
                </p>
              </div>
            </>
          ) : null}
        </aside>
      </div>

      {/* Modal: Create New Conversation */}
      <ModalDialog
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="ایجاد گفتگوی جدید"
        subtitle="ثبت گفتگو در صندوق پشتیبانی با پاسخگویی اولیه دستیار هوشمند"
      >
        <form onSubmit={(e) => void handleCreateConversation(e)} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">نام و نام خانوادگی مشتری</label>
              <input
                type="text"
                required
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                placeholder="مثال: مهندس رضا حسینی"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">نام شرکت یا سازمان</label>
              <input
                type="text"
                value={newCustomerCompany}
                onChange={(e) => setNewCustomerCompany(e.target.value)}
                placeholder="مثال: ترابر لجستیک پارس"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">شماره تماس</label>
              <input
                type="tel"
                dir="ltr"
                value={newCustomerPhone}
                onChange={(e) => setNewCustomerPhone(e.target.value)}
                placeholder="0912..."
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] font-mono text-right focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">موضوع گفتگو</label>
              <input
                type="text"
                required
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                placeholder="مثال: استعلام شرایط فروش یا پشتیبانی"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">پیام اولیه مشتری</label>
            <textarea
              rows={3}
              value={newInitialMessage}
              onChange={(e) => setNewInitialMessage(e.target.value)}
              placeholder="متن پرسش یا درخواست مشتری را وارد کنید..."
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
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
              {actionBusy ? 'در حال ایجاد...' : 'ثبت و شروع گفتگو'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
