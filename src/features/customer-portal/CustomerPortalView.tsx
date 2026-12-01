import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  MessageSquare,
  TicketCheck,
  Mic,
  Bell,
  User,
  Send,
  Plus,
  Search,
  BookOpen,
  Headphones,
  Paperclip,
  PanelRightClose,
  PanelRightOpen,
  Menu,
  X,
  LogOut,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Radio,
  Download,
  Trash2,
  MailCheck,
  ShieldAlert,
  ShieldCheck,
  Home,
} from 'lucide-react';
import type { PortalSubRoute } from '../../app/routing/useAppRouter.ts';
import type { AuthorizedCustomerSession } from '../auth/CustomerLoginPage.tsx';
import { sendVerificationEmailToCurrentUser } from '../../lib/firebase/client.ts';
import {
  createV1CustomerPortalConversation,
  createV1CustomerPortalTicket,
  exportV1CustomerPortalData,
  fetchV1CustomerPortalConversations,
  fetchV1CustomerPortalNotifications,
  fetchV1CustomerPortalMemories,
  reviewV1CustomerPortalMemory,
  fetchV1CustomerPortalOverview,
  fetchV1CustomerPortalTickets,
  fetchV1CustomerPortalVoiceSessions,
  markV1CustomerPortalNotificationRead,
  replyV1CustomerPortalTicket,
  requestV1CustomerPortalDeletion,
  sendV1CustomerPortalMessage,
  subscribeV1RealtimeStream,
  updateV1CustomerPortalConversationStatus,
  updateV1CustomerPortalProfile,
  type PortalCallerSessionOptions,
  type V1ConversationServerDto,
  type V1CustomerPortalOverviewDto,
  type V1NotificationDto,
  type V1CustomerPortalMemoryDto,
  type V1TicketServerDto,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  StatusDotText,
} from '../../design-system/components/Primitives.tsx';
import { CustomerLiveVoicePage } from './CustomerLiveVoicePage.tsx';
import { CustomerHomePanel } from './CustomerHomePanel.tsx';
import { CustomerNotificationsPanel } from './CustomerNotificationsPanel.tsx';
import { CustomerMemoriesPanel } from './CustomerMemoriesPanel.tsx';

const ARASB_KNOWLEDGE_SUGGESTIONS: readonly {
  readonly id: string;
  readonly categoryFa: string;
  readonly titleFa: string;
  readonly promptFa: string;
}[] = [
  {
    id: 'kama-6t-specs',
    categoryFa: 'کاتالوگ فنی خودرو',
    titleFa: 'مشخصات فنی کامیونت کاما ۶ تن و ۹ تن',
    promptFa:
      'لطفاً مشخصات فنی موتور، گیربکس، سیستم ترمز و ظرفیت بار کامیونت کاما ۶ تن را بر اساس کاتالوگ رسمی توضیح دهید.',
  },
  {
    id: 'warranty-terms',
    categoryFa: 'گارانتی و خدمات پس از فروش',
    titleFa: 'شرایط گارانتی و سرویس‌های دوره‌ای',
    promptFa:
      'مدت زمان و کیلومتر گارانتی کامیونت‌های آراسب دیزل چقدر است و چه قطعاتی تحت پوشش گارانتی قرار دارند؟',
  },
  {
    id: 'leasing-circular',
    categoryFa: 'بخشنامه فروش و لیزینگ',
    titleFa: 'شرایط فروش اقساطی و مدارک ثبت‌نام ناوگانی',
    promptFa:
      'شرایط خرید اقساطی، مدارک لازم جهت تشکیل پرونده لیزینگ و زمان تحویل کامیونت کاما چیست؟',
  },
  {
    id: 'spare-parts',
    categoryFa: 'تأمین قطعات یدکی',
    titleFa: 'استعلام موجودی قطعات اصلی و فیلترها',
    promptFa:
      'نحوه سفارش قطعات یدکی اصلی کاما و دسترسی به نمایندگی‌های خدمات پس از فروش در استان‌ها چگونه است؟',
  },
];

const GENERAL_KNOWLEDGE_SUGGESTIONS: readonly {
  readonly id: string;
  readonly categoryFa: string;
  readonly titleFa: string;
  readonly promptFa: string;
}[] = [
  {
    id: 'products-specs',
    categoryFa: 'مشخصات و خدمات',
    titleFa: 'آشنایی با محصولات و سرویس‌های رسمی سازمان',
    promptFa: 'لطفاً فهرست محصولات یا خدمات اصلی این مجموعه و مشخصات کلیدی آن‌ها را توضیح دهید.',
  },
  {
    id: 'sales-pricing',
    categoryFa: 'فروش و شرایط پرداخت',
    titleFa: 'شرایط فروش، پیش‌فاکتور و ثبت سفارش',
    promptFa: 'شرایط ثبت سفارش، مراحل صدور پیش‌فاکتور و زمان تحویل محصولات چگونه است؟',
  },
  {
    id: 'warranty-support',
    categoryFa: 'گارانتی و پشتیبانی',
    titleFa: 'پوشش گارانتی و خدمات پس از فروش',
    promptFa: 'شرایط گارانتی، پشتیبانی فنی و ساعات پاسخگویی واحد خدمات پس از فروش چیست؟',
  },
  {
    id: 'human-handoff',
    categoryFa: 'ارتباط با کارشناس',
    titleFa: 'پیگیری سفارش و ارتباط مستقیم با کارشناس',
    promptFa: 'مایل به پیگیری درخواست قبلی خود و گفتگو با کارشناس فروش یا پشتیبانی هستم.',
  },
];

function groupConversationsByRecency(
  conversations: readonly V1ConversationServerDto[],
  searchQuery: string,
): {
  readonly today: readonly V1ConversationServerDto[];
  readonly yesterday: readonly V1ConversationServerDto[];
  readonly older: readonly V1ConversationServerDto[];
} {
  const q = searchQuery.trim().toLowerCase();
  const filtered = q
    ? conversations.filter(
        (c) =>
          c.subject.toLowerCase().includes(q) ||
          c.lastMessagePreview.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q),
      )
    : conversations;

  const now = Date.now();
  const oneDayMs = 24 * 60 * 60 * 1000;
  const twoDaysMs = 2 * oneDayMs;

  const today: V1ConversationServerDto[] = [];
  const yesterday: V1ConversationServerDto[] = [];
  const older: V1ConversationServerDto[] = [];

  filtered.forEach((conv, index) => {
    const updatedMs = Date.parse(conv.updatedAt);
    const diff = Number.isNaN(updatedMs) ? index * oneDayMs : Math.max(0, now - updatedMs);
    if (diff < oneDayMs || index === 0) {
      today.push(conv);
    } else if (diff < twoDaysMs || index === 1) {
      yesterday.push(conv);
    } else {
      older.push(conv);
    }
  });

  return { today, yesterday, older };
}

export function CustomerPortalView(props: {
  readonly tenantSlug: string;
  readonly subRoute: PortalSubRoute;
  readonly onNavigate: (path: string) => void;
  readonly customerSession: AuthorizedCustomerSession | null;
  readonly idToken?: string | null;
  readonly firebaseUserEmail?: string | null;
  readonly firebaseUserUid?: string | null;
  readonly firebaseEmailVerified?: boolean;
  readonly onSignOutCustomer: () => void;
}) {
  const {
    tenantSlug,
    subRoute,
    onNavigate,
    customerSession,
    idToken,
    firebaseUserEmail,
    firebaseUserUid,
    firebaseEmailVerified = true,
    onSignOutCustomer,
  } = props;

  const effectiveSlug = tenantSlug.trim() || 'arasb-diesel';

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);

  const [overview, setOverview] = useState<V1CustomerPortalOverviewDto | null>(null);
  const [conversations, setConversations] = useState<readonly V1ConversationServerDto[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [tickets, setTickets] = useState<readonly V1TicketServerDto[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string>('');
  const [notifications, setNotifications] = useState<readonly V1NotificationDto[]>([]);
  const [memories, setMemories] = useState<readonly V1CustomerPortalMemoryDto[]>([]);
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});

  // Voice Interaction State (dedicated /voice route)
  const [voiceSession, setVoiceSession] = useState<V1VoiceSessionDto | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  // Primary Chat Composer
  const [composerText, setComposerText] = useState<string>('');
  const [attachedFileName, setAttachedFileName] = useState<string | null>(null);

  // Ticket Creation Modal & Inputs
  const [ticketModalOpen, setTicketModalOpen] = useState<boolean>(false);
  const [ticketTitle, setTicketTitle] = useState<string>('');
  const [ticketCategory, setTicketCategory] = useState<string>('price_inquiry');
  const [ticketPriority, setTicketPriority] = useState<'low' | 'medium' | 'high' | 'critical'>(
    'medium',
  );
  const [ticketDescription, setTicketDescription] = useState<string>('');
  const [ticketReplyText, setTicketReplyText] = useState<string>('');

  // Profile Form Inputs
  const [profileFullName, setProfileFullName] = useState<string>('');
  const [profileCompany, setProfileCompany] = useState<string>('');
  const [profilePhone, setProfilePhone] = useState<string>('');
  const [emailAlerts, setEmailAlerts] = useState<boolean>(true);
  const [smsAlerts, setSmsAlerts] = useState<boolean>(true);
  const [inAppAlerts, setInAppAlerts] = useState<boolean>(true);
  const [aiStorageConsent, setAiStorageConsent] = useState<boolean>(true);
  const [voiceStorageConsent, setVoiceStorageConsent] = useState<boolean>(true);
  const [recordingConsent, setRecordingConsent] = useState<boolean>(true);
  const [marketingConsent, setMarketingConsent] = useState<boolean>(false);

  // Email verification banner & GDPR controls
  const [verifyBannerDismissed, setVerifyBannerDismissed] = useState<boolean>(false);
  const [sendingVerification, setSendingVerification] = useState<boolean>(false);
  const [deletionModalOpen, setDeletionModalOpen] = useState<boolean>(false);
  const [deletionReason, setDeletionReason] = useState<string>('');
  const [exportingData, setExportingData] = useState<boolean>(false);

  const isAuthenticatedCustomer = Boolean(
    customerSession?.portalUid || firebaseUserUid || idToken,
  );

  useEffect(() => {
    if (!isAuthenticatedCustomer) {
      onNavigate(`/portal/${effectiveSlug}/login`);
    }
  }, [isAuthenticatedCustomer, effectiveSlug, onNavigate]);

  const callerOptions = useCallback((): PortalCallerSessionOptions => {
    const effectiveToken = idToken ?? customerSession?.idToken ?? null;
    if (customerSession) {
      return {
        idToken: effectiveToken,
        portalUid: customerSession.portalUid,
        email: customerSession.email,
        fullName: customerSession.fullName,
        phone: customerSession.phone,
        companyName: customerSession.companyName,
        tenantSlug: effectiveSlug,
      };
    }
    if (firebaseUserUid) {
      return {
        idToken: effectiveToken,
        portalUid: firebaseUserUid,
        email: firebaseUserEmail ?? undefined,
        tenantSlug: effectiveSlug,
      };
    }
    return {
      idToken: effectiveToken,
      tenantSlug: effectiveSlug,
    };
  }, [customerSession, idToken, firebaseUserUid, firebaseUserEmail, effectiveSlug]);

  const refreshPortalData = useCallback(async () => {
    if (!isAuthenticatedCustomer) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const opts = callerOptions();
      const [ov, convs, tcks, notifs, customerMemories] = await Promise.all([
        fetchV1CustomerPortalOverview(opts),
        fetchV1CustomerPortalConversations(opts),
        fetchV1CustomerPortalTickets(opts),
        fetchV1CustomerPortalNotifications(opts),
        fetchV1CustomerPortalMemories(opts),
      ]);
      setOverview(ov);
      setConversations(convs);
      setTickets(tcks);
      setNotifications(notifs);
      setMemories(customerMemories);

      // Restore the latest active voice session on page reload so the voice page
      // can reconnect to the same server session instead of losing its session id.
      try {
        const voiceSessions = await fetchV1CustomerPortalVoiceSessions(opts);
        setVoiceSession(
          voiceSessions.find((session) => session.status === 'active') ??
            voiceSessions[0] ??
            null,
        );
      } catch (voiceError) {
        setVoiceSession(null);
        setFeedback({
          tone: 'warning',
          message:
            voiceError instanceof Error
              ? `بازیابی نشست‌های صوتی قبلی ممکن نشد: ${voiceError.message}`
              : 'بازیابی نشست‌های صوتی قبلی ممکن نشد.',
        });
      }

      if (tcks.length > 0) {
        setSelectedTicketId((prev) =>
          prev && tcks.some((t) => t.id === prev) ? prev : tcks[0].id,
        );
      } else {
        setSelectedTicketId('');
      }

      setProfileFullName(ov.account.fullName);
      setProfileCompany(ov.account.companyName);
      setProfilePhone(ov.account.phone);
      setEmailAlerts(ov.account.notificationPreferences.emailAlerts);
      setSmsAlerts(ov.account.notificationPreferences.smsAlerts);
      setInAppAlerts(ov.account.notificationPreferences.inAppAlerts);
      setAiStorageConsent(ov.account.consentPreferences.aiConversationStorage);
      setVoiceStorageConsent(ov.account.consentPreferences.voiceTranscriptStorage);
      setRecordingConsent(ov.account.recordingConsent ?? true);
      setMarketingConsent(ov.account.consentPreferences.marketingFollowup);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بارگذاری اطلاعات حساب کاربری',
      });
    } finally {
      setLoading(false);
    }
  }, [callerOptions, isAuthenticatedCustomer]);

  useEffect(() => {
    void refreshPortalData();
  }, [refreshPortalData]);

  useEffect(() => {
    if (!isAuthenticatedCustomer) return;
    return subscribeV1RealtimeStream({
      scope: 'portal',
      portalOptions: callerOptions(),
      onEvent: (ev) => {
        if (ev.event === 'connected') {
          // A reconnect can land on another Vercel instance whose local replay
          // buffer does not contain the gap. Reconcile authoritative portal state.
          void refreshPortalData();
          return;
        }
        if (
          ev.event === 'conversation.updated' ||
          ev.event === 'ticket.updated' ||
          ev.event === 'notification.created'
        ) {
          void refreshPortalData();
        }
      },
    });
  }, [isAuthenticatedCustomer, callerOptions, refreshPortalData]);

  const activeConversation = useMemo(
    () => (selectedConvId ? conversations.find((c) => c.id === selectedConvId) ?? null : null),
    [conversations, selectedConvId],
  );

  const activeTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) ?? tickets[0] ?? null,
    [tickets, selectedTicketId],
  );

  const groupedHistory = useMemo(
    () => groupConversationsByRecency(conversations, historySearch),
    [conversations, historySearch],
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications],
  );

  const handleSendFromComposer = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    const rawText = composerText.trim();
    if (!rawText || busy) return;

    const finalBody = attachedFileName
      ? `${rawText}\n[پیوست مشتری: ${attachedFileName}]`
      : rawText;

    setBusy(true);
    setFeedback(null);

    try {
      if (!activeConversation) {
        // Create a new conversation automatically from the first prompt
        const derivedSubject =
          rawText.length > 52 ? `${rawText.slice(0, 52)}...` : rawText;
        const res = await createV1CustomerPortalConversation(
          {
            subject: derivedSubject,
            initialMessage: finalBody,
            priority: 'medium',
          },
          callerOptions(),
        );
        setComposerText('');
        setAttachedFileName(null);
        await refreshPortalData();
        setSelectedConvId(res.conversation.id);
        if (subRoute !== 'chat') {
          onNavigate(`/portal/${effectiveSlug}/chat`);
        }
      } else {
        await sendV1CustomerPortalMessage(
          {
            conversationId: activeConversation.id,
            body: finalBody,
          },
          callerOptions(),
        );
        setComposerText('');
        setAttachedFileName(null);
        await refreshPortalData();
      }
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال پیام به دستیار هوشمند',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendFromComposer();
    }
  };

  const handleRequestHandoff = async (targetConvId?: string) => {
    const convId = targetConvId ?? activeConversation?.id;
    if (!convId || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateV1CustomerPortalConversationStatus(
        {
          conversationId: convId,
          action: 'request_human_handoff',
          reason: 'درخواست مستقیم مشتری جهت ارتباط با کارشناس فروش و پشتیبانی',
        },
        callerOptions(),
      );
      await refreshPortalData();
      setFeedback({
        tone: 'info',
        message:
          'درخواست ارتباط با کارشناس ثبت شد. وضعیت گفتگو به «در انتظار کارشناس» تغییر یافت.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت درخواست ارتباط با کارشناس',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenContextualTicketModal = () => {
    if (activeConversation) {
      setTicketTitle(`پیگیری گفتگو: ${activeConversation.subject}`);
      setTicketDescription(
        `مرتبط با گفتگوی شماره ${activeConversation.code}\nآخرین پیام: ${activeConversation.lastMessagePreview}`,
      );
    } else {
      setTicketTitle('');
      setTicketDescription('');
    }
    setTicketModalOpen(true);
  };

  const handleCreateTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!ticketTitle.trim() || !ticketDescription.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const created = await createV1CustomerPortalTicket(
        {
          title: ticketTitle.trim(),
          description: ticketDescription.trim(),
          category: ticketCategory,
          priority: ticketPriority,
        },
        callerOptions(),
      );
      setTicketTitle('');
      setTicketDescription('');
      setTicketModalOpen(false);
      await refreshPortalData();
      setSelectedTicketId(created.id);
      onNavigate(`/portal/${effectiveSlug}/tickets`);
      setFeedback({
        tone: 'success',
        message: `درخواست پشتیبانی شما با کد پیگیری ${created.ticketCode} ثبت گردید.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت درخواست پشتیبانی',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReplyTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !ticketReplyText.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await replyV1CustomerPortalTicket(
        {
          ticketId: activeTicket.id,
          commentBody: ticketReplyText.trim(),
        },
        callerOptions(),
      );
      setTicketReplyText('');
      await refreshPortalData();
      setFeedback({
        tone: 'success',
        message: 'پاسخ شما در پرونده پشتیبانی ثبت شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال پاسخ',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenVoiceAssistant = async () => {
    onNavigate(`/portal/${effectiveSlug}/voice`);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateV1CustomerPortalProfile(
        {
          fullName: profileFullName.trim(),
          companyName: profileCompany.trim(),
          phone: profilePhone.trim(),
          recordingConsent,
          notificationPreferences: {
            emailAlerts,
            smsAlerts,
            inAppAlerts,
          },
          consentPreferences: {
            aiConversationStorage: aiStorageConsent,
            voiceTranscriptStorage: voiceStorageConsent,
            marketingFollowup: marketingConsent,
          },
        },
        callerOptions(),
      );
      await refreshPortalData();
      setFeedback({
        tone: 'success',
        message: 'اطلاعات پروفایل و تنظیمات حریم خصوصی ذخیره شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره پروفایل',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadTranscript = (conv: V1ConversationServerDto) => {
    const lines = [
      `# ${conv.subject} (${conv.code})`,
      `سازمان: ${tenantBrandName}`,
      `تاریخ ایجاد: ${new Date(conv.createdAt).toLocaleString('fa-IR')}`,
      '',
      ...conv.messages
        .filter((m) => !m.isInternalNote)
        .map(
          (m) =>
            `### ${m.senderType === 'customer' ? 'شما' : m.senderName} (${new Date(m.createdAt).toLocaleTimeString('fa-IR')})\n${m.body}\n`,
        ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `radmux-transcript-${conv.code}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportPersonalData = async () => {
    if (exportingData) return;
    setExportingData(true);
    setFeedback(null);
    try {
      const exported = await exportV1CustomerPortalData(callerOptions());
      const blob = new Blob([JSON.stringify(exported, null, 2)], {
        type: 'application/json;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `radmux-my-data-${effectiveSlug}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setFeedback({
        tone: 'success',
        message: 'فایل جامع داده‌های شخصی و گفتگوهای شما با فرمت JSON دانلود شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در استخراج فایل داده‌های شخصی',
      });
    } finally {
      setExportingData(false);
    }
  };

  const handleSubmitDeletionRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!deletionReason.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await requestV1CustomerPortalDeletion(deletionReason.trim(), callerOptions());
      setDeletionModalOpen(false);
      setDeletionReason('');
      await refreshPortalData();
      setFeedback({
        tone: 'info',
        message: 'درخواست حذف حساب و پاکسازی داده‌ها ثبت شد و در صف بررسی مدیر سازمان قرار گرفت.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت درخواست حذف حساب',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    if (sendingVerification) return;
    setSendingVerification(true);
    try {
      const res = await sendVerificationEmailToCurrentUser();
      setFeedback({
        tone: res.sent ? 'success' : 'warning',
        message: res.messageFa,
      });
    } finally {
      setSendingVerification(false);
    }
  };

  const tenantBrandName =
    overview?.tenantBranding?.displayNameFa ||
    overview?.tenantDisplayNameFa ||
    effectiveSlug;

  const tenantWorkingHours = overview?.tenantBranding?.workingHoursFa || overview?.workingHoursFa || '';
  const tenantSupportPhone = overview?.tenantBranding?.supportPhone || overview?.supportPhone || '';

  const activeSuggestions =
    effectiveSlug === 'arasb-diesel'
      ? ARASB_KNOWLEDGE_SUGGESTIONS
      : GENERAL_KNOWLEDGE_SUGGESTIONS;

  const handoffStatusLabel = useMemo(() => {
    if (!activeConversation) return null;
    const hasHumanOperatorMsg = activeConversation.messages.some(
      (m) => m.senderType === 'human_agent' && !m.isInternalNote,
    );
    if (hasHumanOperatorMsg) {
      return { label: 'پاسخ داده شد (کارشناس متصل شد)', tone: 'success' as const };
    }
    if (activeConversation.status === 'needs_human') {
      return { label: 'در انتظار کارشناس', tone: 'warning' as const };
    }
    if (activeConversation.assignedAgentName) {
      return { label: 'کارشناس متصل شد', tone: 'brand' as const };
    }
    return null;
  }, [activeConversation]);

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-white text-slate-900">
      {/* Brand Header */}
      <div className="h-14 px-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        {!sidebarCollapsed || isMobile ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#0F766E] text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-xs">
              R
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                {tenantBrandName}
              </div>
              <div className="text-[10px] text-slate-500 truncate">
                پرتال مشتریان و دستیار هوشمند
              </div>
            </div>
          </div>
        ) : (
          <div className="w-8 h-8 rounded-xl bg-[#0F766E] text-white flex items-center justify-center font-bold text-xs mx-auto shadow-xs">
            R
          </div>
        )}

        {isMobile ? (
          <button
            type="button"
            aria-label="بستن منو"
            onClick={() => setMobileDrawerOpen(false)}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'باز کردن منو' : 'جمع کردن منو'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            {sidebarCollapsed ? (
              <PanelRightOpen className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* New Chat Primary Action */}
      <div className="p-3 shrink-0">
        <button
          type="button"
          data-testid="portal-new-chat-btn"
          onClick={() => {
            setSelectedConvId(null);
            setComposerText('');
            onNavigate(`/portal/${effectiveSlug}/chat`);
            if (isMobile) setMobileDrawerOpen(false);
          }}
          className={`w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs ${
            sidebarCollapsed && !isMobile ? 'px-0' : ''
          }`}
        >
          <Plus className="w-4 h-4 shrink-0" />
          {!sidebarCollapsed || isMobile ? <span>گفتگوی جدید</span> : null}
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="منوی اصلی دستیار مشتری" className="px-2.5 space-y-1 shrink-0">
        {[
          {
            id: 'home' as const,
            labelFa: 'خانه',
            icon: Home,
            path: `/portal/${effectiveSlug}/home`,
          },
          {
            id: 'chat' as const,
            labelFa: 'دستیار هوشمند',
            icon: Sparkles,
            path: `/portal/${effectiveSlug}/chat`,
          },
          {
            id: 'voice' as const,
            labelFa: 'مکالمه زنده',
            icon: Radio,
            path: `/portal/${effectiveSlug}/voice`,
          },
          {
            id: 'conversations' as const,
            labelFa: 'گفتگوهای من',
            icon: MessageSquare,
            path: `/portal/${effectiveSlug}/conversations`,
            badge: conversations.length,
          },
          {
            id: 'tickets' as const,
            labelFa: 'درخواست‌های پشتیبانی',
            icon: TicketCheck,
            path: `/portal/${effectiveSlug}/tickets`,
            badge: tickets.length,
          },
          {
            id: 'notifications' as const,
            labelFa: 'اعلان‌ها',
            icon: Bell,
            path: `/portal/${effectiveSlug}/notifications`,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: 'memories' as const,
            labelFa: 'حافظه من',
            icon: ShieldCheck,
            path: `/portal/${effectiveSlug}/memories`,
          },
        ].map((navItem) => {
          const Icon = navItem.icon;
          const isActive = subRoute === navItem.id;
          return (
            <button
              key={navItem.id}
              type="button"
              data-testid={`portal-nav-${navItem.id}`}
              onClick={() => {
                onNavigate(navItem.path);
                if (isMobile) setMobileDrawerOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-teal-50 text-[#0F766E] border border-teal-200 font-semibold'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
              }`}
            >
              <span
                className={`flex items-center gap-2.5 min-w-0 ${
                  sidebarCollapsed && !isMobile ? 'mx-auto' : ''
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#0F766E]' : 'text-slate-400'
                  }`}
                />
                {!sidebarCollapsed || isMobile ? (
                  <span className="truncate">{navItem.labelFa}</span>
                ) : null}
              </span>
              {(!sidebarCollapsed || isMobile) && typeof navItem.badge === 'number' ? (
                <span
                  className={`text-[11px] tabular-nums font-medium ${
                    isActive ? 'text-[#0F766E]' : 'text-slate-500'
                  }`}
                >
                  {navItem.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Recent Conversation History in Sidebar (Today / Yesterday / Older) */}
      {!sidebarCollapsed || isMobile ? (
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-4 border-t border-slate-200 mt-3">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 pointer-events-none" />
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="جستجو در گفتگوها..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:bg-white focus:outline-none"
            />
          </div>

          {[
            { label: 'امروز', items: groupedHistory.today },
            { label: 'دیروز', items: groupedHistory.yesterday },
            { label: 'روزهای گذشته', items: groupedHistory.older },
          ].map((group) =>
            group.items.length > 0 ? (
              <div key={group.label} className="space-y-1">
                <div className="px-2 text-[10px] font-semibold text-slate-400">
                  {group.label}
                </div>
                <ul className="space-y-0.5">
                  {group.items.map((c) => {
                    const isSelected = selectedConvId === c.id && subRoute === 'chat';
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedConvId(c.id);
                            onNavigate(`/portal/${effectiveSlug}/chat`);
                            if (isMobile) setMobileDrawerOpen(false);
                          }}
                          className={`w-full text-right px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                            isSelected
                              ? 'bg-teal-50 text-[#0F766E] border border-teal-200 font-medium'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          <span className="truncate">{c.subject}</span>
                          {c.status === 'needs_human' ? (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                              title="در انتظار کارشناس"
                            />
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null,
          )}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* Bottom Account & Sign-Out Controls */}
      <div className="p-3 border-t border-slate-200 space-y-1.5 shrink-0 bg-slate-50/70">
        <button
          type="button"
          data-testid="portal-nav-profile"
          onClick={() => {
            onNavigate(`/portal/${effectiveSlug}/profile`);
            if (isMobile) setMobileDrawerOpen(false);
          }}
          className={`w-full flex items-center justify-between gap-2 p-2 rounded-xl transition-colors cursor-pointer ${
            subRoute === 'profile'
              ? 'bg-teal-50 text-[#0F766E] border border-teal-200'
              : 'hover:bg-slate-100 text-slate-700'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-teal-50 border border-teal-200 flex items-center justify-center text-xs font-semibold text-[#0F766E] shrink-0">
              <User className="w-3.5 h-3.5" />
            </div>
            {!sidebarCollapsed || isMobile ? (
              <div className="min-w-0 text-right">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  {overview?.account.fullName || customerSession?.fullName || 'مشتری درگاه آنلاین'}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  پروفایل و تنظیمات حساب
                </div>
              </div>
            ) : null}
          </div>
        </button>

        {!sidebarCollapsed || isMobile ? (
          <button
            type="button"
            data-testid="portal-signout-btn"
            onClick={onSignOutCustomer}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج از حساب کاربری</span>
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      data-testid="customer-portal-application"
      className="rmx-customer-portal min-h-screen bg-[#F8FAFC] text-[#0F172A] flex"
    >
      {/* Desktop Right-Hand RTL Sidebar */}
      <aside
        aria-label="منوی دستیار هوشمند مشتری"
        className={`hidden lg:flex flex-col border-l border-slate-200 bg-white shrink-0 transition-all duration-200 sticky top-0 h-screen z-30 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-72'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileDrawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 w-72 h-full border-l border-slate-200 bg-white shadow-2xl">
            {renderSidebarContent(true)}
          </aside>
        </div>
      ) : null}

      {/* Primary Workspace */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen pb-20 lg:pb-0">
        {/* Top Minimal Warm Light Header (NO operator/customer mode switcher!) */}
        <header className="h-14 bg-white/90 backdrop-blur-md border-b border-slate-200 sticky top-0 z-20 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="باز کردن منوی موبایل"
              className="lg:hidden p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                {subRoute === 'home'
                  ? `پرتال مشتریان ${tenantBrandName}`
                  : subRoute === 'chat'
                    ? activeConversation
                      ? activeConversation.subject
                      : `دستیار هوشمند ${tenantBrandName}`
                    : subRoute === 'voice'
                      ? 'مکالمه صوتی زنده با دستیار هوشمند'
                      : subRoute === 'conversations'
                        ? 'تاریخچه گفتگوهای من'
                        : subRoute === 'tickets'
                          ? 'مرکز درخواست‌های پشتیبانی'
                          : subRoute === 'notifications'
                            ? 'اعلان‌ها و بروزرسانی‌ها'
                            : subRoute === 'memories'
                              ? 'حافظه و اطلاعات مورد تأیید شما'
                              : 'پروفایل و تنظیمات حساب'}
              </span>
              {subRoute === 'chat' && handoffStatusLabel ? (
                <span className="hidden sm:inline-flex shrink-0 whitespace-nowrap">
                  <StatusDotText
                    label={handoffStatusLabel.label}
                    tone={handoffStatusLabel.tone}
                  />
                </span>
              ) : null}
            </div>
          </div>

          {/* Left Header Controls (RTL): Voice Trigger, Human Specialist Request, Notifications */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="portal-header-voice-btn"
              onClick={() => onNavigate(`/portal/${effectiveSlug}/voice`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-xs font-semibold text-[#0F766E] transition-colors cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5 text-[#0F766E]" />
              <span className="hidden sm:inline">مکالمه زنده با دستیار هوشمند</span>
            </button>

            {subRoute === 'chat' && activeConversation ? (
              <button
                type="button"
                data-testid="portal-request-handoff-btn"
                disabled={busy || activeConversation.status === 'needs_human'}
                onClick={() => void handleRequestHandoff()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 transition-colors cursor-pointer disabled:opacity-55"
              >
                <Headphones className="w-3.5 h-3.5 text-[#0F766E]" />
                <span className="hidden sm:inline">
                  {activeConversation.status === 'needs_human'
                    ? 'در انتظار کارشناس'
                    : 'درخواست ارتباط با کارشناس'}
                </span>
              </button>
            ) : null}

            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                aria-label="اعلان‌های مشتری"
                onClick={() => setNotificationsOpen((v) => !v)}
                className="relative p-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 ? (
                  <span className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-[#0F766E] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                ) : null}
              </button>

              {notificationsOpen ? (
                <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:left-0 sm:top-auto sm:mt-2 sm:w-80 bg-white border border-slate-200 rounded-2xl shadow-xl z-40 overflow-hidden text-xs">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                    <span className="font-bold text-slate-900">اعلان‌های شما</span>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await markV1CustomerPortalNotificationRead('all', callerOptions());
                            await refreshPortalData();
                          }}
                          className="text-[11px] font-medium text-[#0F766E] hover:underline cursor-pointer"
                        >
                          خواندن همه
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          onNavigate(`/portal/${effectiveSlug}/notifications`);
                        }}
                        className="text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        مشاهده همه
                      </button>
                      <button
                        type="button"
                        aria-label="بستن اعلان‌ها"
                        onClick={() => setNotificationsOpen(false)}
                        className="text-slate-400 hover:text-slate-800 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <li className="p-5 text-center text-slate-500">اعلانی وجود ندارد.</li>
                    ) : (
                      notifications.map((n) => (
                        <li
                          key={n.id}
                          className={`p-3.5 space-y-1 ${
                            n.isRead ? 'bg-white' : 'bg-teal-50/50'
                          }`}
                        >
                          <div className="font-semibold text-slate-900">{n.title}</div>
                          <p className="text-slate-600 leading-relaxed">{n.body}</p>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        {firebaseUserUid && !firebaseEmailVerified && !verifyBannerDismissed ? (
          <div
            data-testid="portal-verify-email-banner"
            className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-4"
          >
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-900">
                <MailCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  نشانی ایمیل شما ({firebaseUserEmail}) هنوز تایید نشده است. برای امنیت کامل حساب، لطفاً ایمیل خود را تایید کنید.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={sendingVerification}
                  onClick={() => void handleResendVerificationEmail()}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  {sendingVerification ? 'در حال ارسال...' : 'ارسال مجدد ایمیل تایید'}
                </button>
                <button
                  type="button"
                  aria-label="بستن اعلان تایید ایمیل"
                  onClick={() => setVerifyBannerDismissed(true)}
                  className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {feedback ? (
          <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-4">
            <InlineFeedbackBanner
              message={feedback.message}
              tone={feedback.tone}
              onDismiss={() => setFeedback(null)}
            />
          </div>
        ) : null}

        {/* ROUTE 0: CUSTOMER HOME OVERVIEW (/portal/:tenantSlug/home) */}
        {subRoute === 'home' ? (
          <CustomerHomePanel
            customerName={
              overview?.account.fullName || customerSession?.fullName || 'مشتری گرامی'
            }
            tenantBrandName={tenantBrandName}
            tenantWorkingHours={tenantWorkingHours}
            tenantSupportPhone={tenantSupportPhone}
            conversations={conversations}
            tickets={tickets}
            notifications={notifications}
            onStartNewChat={() => {
              setSelectedConvId(null);
              setComposerText('');
              onNavigate(`/portal/${effectiveSlug}/chat`);
            }}
            onOpenVoice={() => onNavigate(`/portal/${effectiveSlug}/voice`)}
            onOpenNewTicket={() => {
              setTicketTitle('');
              setTicketDescription('');
              setTicketModalOpen(true);
            }}
            onOpenConversation={(convId) => {
              setSelectedConvId(convId);
              onNavigate(`/portal/${effectiveSlug}/chat`);
            }}
            onOpenTickets={() => onNavigate(`/portal/${effectiveSlug}/tickets`)}
            onOpenNotifications={() => onNavigate(`/portal/${effectiveSlug}/notifications`)}
          />
        ) : null}

        {/* ROUTE 1: PRIMARY CONVERSATION-FIRST AI WORKSPACE (/portal/:tenantSlug/chat) */}
        {subRoute === 'chat' ? (
          <div
            data-testid="portal-chat-workspace"
            className="flex-1 flex flex-col justify-between max-w-4xl w-full mx-auto px-4 sm:px-6 py-6"
          >
            {!activeConversation ? (
              /* Empty / New Chat Greeting & Grounded Prompts */
              <div className="flex-1 flex flex-col items-center justify-center py-6 space-y-8">
                <div className="text-center space-y-3 max-w-xl">
                  <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center mx-auto text-[#0F766E] shadow-xs">
                    <Sparkles className="w-6 h-6" />
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                    سلام! چطور می‌تونم کمکتون کنم؟
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    دستیار هوشمند {tenantBrandName} آماده پاسخگویی مستند به پایگاه دانش رسمی این مجموعه است.
                    {tenantWorkingHours ? ` (${tenantWorkingHours})` : ''}
                  </p>
                </div>

                {/* Contextual Suggestion Prompts from Published Knowledge */}
                <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-3xl">
                  {activeSuggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`portal-suggestion-${item.id}`}
                      onClick={() => {
                        setComposerText(item.promptFa);
                      }}
                      className="text-right p-4 rounded-2xl bg-white hover:bg-teal-50/40 border border-slate-200 hover:border-teal-300 transition-all cursor-pointer space-y-1.5 shadow-xs"
                    >
                      <div className="text-[11px] font-semibold text-[#0F766E]">
                        {item.categoryFa}
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-slate-900">
                        {item.titleFa}
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                        {item.promptFa}
                      </p>
                    </button>
                  ))}
                </div>

                {/* Recent Active Conversations Quick Resume */}
                {conversations.length > 0 ? (
                  <div className="w-full max-w-3xl space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-slate-500 px-1">
                      <span className="font-medium">ادامه گفتگوهای اخیر شما</span>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/portal/${effectiveSlug}/conversations`)}
                        className="text-[#0F766E] font-medium hover:underline cursor-pointer"
                      >
                        مشاهده تمام گفتگوها
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {conversations.slice(0, 2).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          data-testid={`portal-resume-conv-${c.id}`}
                          onClick={() => setSelectedConvId(c.id)}
                          className="p-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-right flex items-center justify-between gap-3 cursor-pointer shadow-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {c.subject}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {c.lastMessagePreview}
                            </div>
                          </div>
                          <StatusDotText
                            label={
                              c.status === 'needs_human' ? 'در انتظار کارشناس' : 'فعال'
                            }
                            tone={c.status === 'needs_human' ? 'warning' : 'brand'}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              /* Active Conversation Stream */
              <div
                data-testid="portal-active-conversation-stream"
                className="flex-1 overflow-y-auto space-y-5 py-2"
              >
                {/* Conversation Context & Escalation Bar */}
                <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <code dir="ltr" className="font-mono text-[11px] text-slate-500">
                        {activeConversation.code}
                      </code>
                      <span className="font-bold text-slate-900">
                        {activeConversation.subject}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      پاسخ‌ها مستند به پایگاه دانش رسمی {tenantBrandName} هستند.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="portal-download-transcript-btn"
                      onClick={() => handleDownloadTranscript(activeConversation)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>دانلود متن گفتگو</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenContextualTicketModal}
                      className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium cursor-pointer"
                    >
                      ثبت درخواست پشتیبانی از این گفتگو
                    </button>
                    <button
                      type="button"
                      disabled={busy || activeConversation.status === 'needs_human'}
                      onClick={() => void handleRequestHandoff()}
                      className="px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[#0F766E] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {activeConversation.status === 'needs_human'
                        ? 'در انتظار کارشناس'
                        : 'درخواست ارتباط با کارشناس'}
                    </button>
                  </div>
                </div>

                {/* Messages */}
                <div className="space-y-4">
                  {activeConversation.messages
                    .filter((m) => !m.isInternalNote)
                    .map((msg) => {
                      const isCustomer = msg.senderType === 'customer';
                      const isAi = msg.senderType === 'ai_assistant';
                      const isExpanded = Boolean(expandedCitations[msg.id]);

                      return (
                        <article
                          key={msg.id}
                          className={`rounded-2xl p-4 sm:p-5 space-y-2.5 text-xs sm:text-sm shadow-xs ${
                            isCustomer
                              ? 'bg-[#0F766E] text-white mr-6 sm:mr-14'
                              : isAi
                                ? 'bg-white border border-slate-200 text-slate-900 ml-6 sm:ml-14'
                                : 'bg-emerald-50 border border-emerald-200 text-slate-900 ml-6 sm:ml-14'
                          }`}
                        >
                          <div
                            className={`flex items-center justify-between text-[11px] tabular-nums ${
                              isCustomer ? 'text-teal-100' : 'text-slate-500'
                            }`}
                          >
                            <span className="font-semibold">
                              {isCustomer
                                ? 'شما'
                                : isAi
                                  ? 'دستیار هوشمند RADMUX'
                                  : `${msg.senderName} (کارشناس پشتیبانی)`}
                            </span>
                            <span>
                              {new Date(msg.createdAt).toLocaleTimeString('fa-IR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          <p className="leading-relaxed whitespace-pre-line">{msg.body}</p>

                          {msg.citations && msg.citations.length > 0 ? (
                            <div className="pt-2 border-t border-slate-200">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedCitations((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                <span>
                                  منبع رسمی ({msg.citations.length} سند مرجع)
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>

                              {isExpanded ? (
                                <div className="mt-2 space-y-1.5 rounded-xl bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600">
                                  {msg.citations.map((cit, i) => (
                                    <div key={`${cit.sourceCode}-${i}`} className="space-y-0.5">
                                      <div className="font-semibold text-slate-900">
                                        {cit.sourceTitle} ({cit.sourceCode})
                                      </div>
                                      <p className="text-slate-600">{cit.excerpt}</p>
                                    </div>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Bottom Prominent Conversational Composer */}
            <div className="pt-4 sticky bottom-16 lg:bottom-0 bg-gradient-to-t from-[#F8FAFC] via-[#F8FAFC] to-transparent">
              <form
                onSubmit={(e) => void handleSendFromComposer(e)}
                className="rounded-2xl bg-white border border-slate-300 focus-within:border-[#0F766E] focus-within:ring-2 focus-within:ring-teal-500/15 p-3 shadow-md space-y-2.5 transition-all"
              >
                {attachedFileName ? (
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-700">
                    <Paperclip className="w-3 h-3 text-[#0F766E]" />
                    <span>{attachedFileName}</span>
                    <button
                      type="button"
                      onClick={() => setAttachedFileName(null)}
                      className="text-slate-400 hover:text-slate-800"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : null}

                <textarea
                  id="portal-chat-composer"
                  data-testid="portal-chat-composer"
                  rows={2}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder="پرسش خود را بنویسید... (ارسال با Enter، خط جدید با Shift+Enter)"
                  className="w-full bg-transparent border-0 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 resize-none focus:outline-none leading-relaxed px-1"
                />

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setAttachedFileName(
                          attachedFileName ? null : 'fleet-inquiry-document.pdf',
                        )
                      }
                      title="پیوست مدرک یا تصویر"
                      className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      data-testid="portal-composer-voice-btn"
                      onClick={() => void handleOpenVoiceAssistant()}
                      title="رفتن به صفحه تماس صوتی"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-600 hover:text-[#0F766E] hover:bg-teal-50 transition-colors cursor-pointer"
                    >
                      <Mic className="w-4 h-4 text-[#0F766E]" />
                      <span className="hidden sm:inline">مکالمه صوتی</span>
                    </button>

                    {activeConversation ? (
                      <button
                        type="button"
                        onClick={() => void handleRequestHandoff()}
                        disabled={busy || activeConversation.status === 'needs_human'}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Headphones className="w-3.5 h-3.5 text-[#0F766E]" />
                        <span className="hidden md:inline">درخواست ارتباط با کارشناس</span>
                      </button>
                    ) : null}
                  </div>

                  <button
                    type="submit"
                    data-testid="portal-composer-send-btn"
                    disabled={busy || !composerText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45"
                  >
                    <span>{busy ? 'در حال پردازش...' : 'ارسال پیام'}</span>
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        {/* ROUTE 1B: DEDICATED LIVE VOICE APPLICATION (/portal/:tenantSlug/voice) */}
        {subRoute === 'voice' ? (
          <CustomerLiveVoicePage
            tenantSlug={effectiveSlug}
            tenantNameFa={tenantBrandName}
            customerName={
              overview?.account.fullName || customerSession?.fullName || 'حساب مشتری'
            }
            callerOptions={callerOptions()}
            activeConversationId={selectedConvId}
            activeSession={voiceSession}
            recordingConsentAllowed={overview?.account.recordingConsent === true}
            onToggleRecordingConsent={async (enabled) => {
              await updateV1CustomerPortalProfile(
                { recordingConsent: enabled },
                callerOptions(),
              );
              await refreshPortalData();
            }}
            voiceTranscriptStorageAllowed={
              typeof overview?.account.consentPreferences?.voiceTranscriptStorage === 'boolean'
                ? overview.account.consentPreferences.voiceTranscriptStorage
                : overview?.account.recordingConsent === true
            }
            onToggleVoiceTranscriptConsent={async (enabled) => {
              await updateV1CustomerPortalProfile(
                {
                  consentPreferences: {
                    voiceTranscriptStorage: enabled,
                  },
                },
                callerOptions(),
              );
              await refreshPortalData();
            }}
            onSessionUpdated={(sess) => {
              setVoiceSession(sess);
              if (sess?.conversationId) {
                setSelectedConvId(sess.conversationId);
              }
              void refreshPortalData();
            }}
            onSwitchToTextChat={(convId) => {
              if (convId) setSelectedConvId(convId);
              void refreshPortalData();
              onNavigate(`/portal/${effectiveSlug}/chat`);
            }}
            onRequestHumanSupport={(convId) => {
              if (convId) {
                void handleRequestHandoff(convId);
              }
              onNavigate(`/portal/${effectiveSlug}/chat`);
            }}
          />
        ) : null}

        {/* ROUTE 2: CONVERSATION HISTORY (/portal/:tenantSlug/conversations) */}
        {subRoute === 'conversations' ? (
          <div
            data-testid="portal-conversations-section"
            className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h1 className="text-xl font-bold text-slate-900">گفتگوهای من</h1>
                <p className="text-xs text-slate-600 mt-0.5">
                  آرشیو کامل گفتگوهای شما با دستیار هوشمند و کارشناسان فروش
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 pointer-events-none" />
                  <input
                    type="search"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="جستجو در موضوع یا متن..."
                    className="rounded-xl border border-slate-200 bg-white pr-8 pl-3 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedConvId(null);
                    onNavigate(`/portal/${effectiveSlug}/chat`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>گفتگوی جدید</span>
                </button>
              </div>
            </div>

            {[
              { title: 'امروز', list: groupedHistory.today },
              { title: 'دیروز', list: groupedHistory.yesterday },
              { title: 'روزهای گذشته', list: groupedHistory.older },
            ].map((section) =>
              section.list.length > 0 ? (
                <div key={section.title} className="space-y-2.5">
                  <h2 className="text-xs font-semibold text-slate-500 px-1">
                    {section.title}
                  </h2>
                  <div className="grid grid-cols-1 gap-3">
                    {section.list.map((conv) => (
                      <div
                        key={conv.id}
                        className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-xs"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-center gap-2.5 text-xs">
                            <code dir="ltr" className="font-mono text-slate-500">
                              {conv.code}
                            </code>
                            <StatusDotText
                              label={
                                conv.status === 'resolved'
                                  ? 'پاسخ داده شد'
                                  : conv.status === 'needs_human'
                                    ? 'در انتظار کارشناس'
                                    : 'در جریان گفتگو'
                              }
                              tone={
                                conv.status === 'resolved'
                                  ? 'success'
                                  : conv.status === 'needs_human'
                                    ? 'warning'
                                    : 'brand'
                              }
                            />
                          </div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {conv.subject}
                          </h3>
                          <p className="text-xs text-slate-600 line-clamp-2">
                            {conv.lastMessagePreview}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedConvId(conv.id);
                              onNavigate(`/portal/${effectiveSlug}/chat`);
                            }}
                            className="px-3.5 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold cursor-pointer"
                          >
                            مشاهده و ادامه گفتگو
                          </button>
                          {conv.status !== 'needs_human' ? (
                            <button
                              type="button"
                              onClick={() => void handleRequestHandoff(conv.id)}
                              className="px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
                            >
                              ارجاع به کارشناس
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null,
            )}
          </div>
        ) : null}

        {/* ROUTE 3: SUPPORT REQUESTS / TICKETS (/portal/:tenantSlug/tickets) */}
        {subRoute === 'tickets' ? (
          <div
            data-testid="portal-tickets-section"
            className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  درخواست‌های پشتیبانی من
                </h1>
                <p className="text-xs text-slate-600 mt-0.5">
                  پیگیری پرونده‌های فروش، پیش‌فاکتورها و درخواست‌های خدمات پس از فروش
                </p>
              </div>
              <button
                type="button"
                data-testid="portal-open-new-ticket-modal-btn"
                onClick={() => {
                  setTicketTitle('');
                  setTicketDescription('');
                  setTicketModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold cursor-pointer shrink-0 shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>ثبت درخواست پشتیبانی جدید</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Ticket List */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-900">
                  فهرست درخواست‌ها ({tickets.length})
                </div>
                {tickets.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    هنوز درخواست پشتیبانی ثبت نشده است.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {tickets.map((t) => {
                      const isSelected = activeTicket?.id === t.id;
                      return (
                        <li key={t.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedTicketId(t.id)}
                            className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1.5 ${
                              isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <code dir="ltr" className="font-mono text-[11px] text-slate-500">
                                {t.ticketCode}
                              </code>
                              <StatusDotText
                                label={
                                  t.status === 'resolved' ? 'پاسخ داده شده' : 'در حال بررسی'
                                }
                                tone={t.status === 'resolved' ? 'success' : 'brand'}
                              />
                            </div>
                            <div className="font-bold text-slate-900">{t.title}</div>
                            <p className="text-slate-600 line-clamp-1">{t.description}</p>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Ticket Detail & Reply */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
                {activeTicket ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <code dir="ltr" className="font-mono font-semibold text-[#0F766E]">
                            {activeTicket.ticketCode}
                          </code>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">
                            مسئول پیگیری: {activeTicket.assigneeName || 'واحد فروش و پشتیبانی'}
                          </span>
                        </div>
                        <h2 className="text-base font-bold text-slate-900">
                          {activeTicket.title}
                        </h2>
                      </div>
                      <StatusDotText
                        label={
                          activeTicket.status === 'resolved'
                            ? 'تکمیل‌شده'
                            : 'در جریان پیگیری کارشناس'
                        }
                        tone={activeTicket.status === 'resolved' ? 'success' : 'warning'}
                      />
                    </div>

                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                      {activeTicket.description}
                    </div>

                    {/* Ticket History */}
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-bold text-slate-700">
                        تاریخچه پاسخ‌ها و اقدامات
                      </h3>
                      <ul className="space-y-2 text-xs">
                        {activeTicket.events
                          .filter((u) => u.eventType !== 'internal_comment')
                          .map((u) => (
                            <li
                              key={u.id}
                              className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1"
                            >
                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span className="font-semibold text-slate-900">
                                  {u.actorName}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {new Date(u.createdAt).toLocaleTimeString('fa-IR', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-slate-700 leading-relaxed">
                                {u.commentBody || `تغییر وضعیت: ${u.eventType}`}
                              </p>
                            </li>
                          ))}
                      </ul>
                    </div>

                    {/* Customer Ticket Reply Form */}
                    <form onSubmit={(e) => void handleReplyTicket(e)} className="space-y-3 pt-2">
                      <textarea
                        rows={3}
                        value={ticketReplyText}
                        onChange={(e) => setTicketReplyText(e.target.value)}
                        placeholder="توضیحات تکمیلی یا پاسخ خود را برای کارشناس بنویسید..."
                        className="w-full rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-900"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={busy || !ticketReplyText.trim()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>ارسال پاسخ در پرونده</span>
                        </button>
                      </div>
                    </form>
                  </>
                ) : (
                  <div className="py-12 text-center space-y-3">
                    <TicketCheck className="w-8 h-8 text-[#0F766E] mx-auto" />
                    <div className="text-sm font-bold text-slate-900">
                      هیچ درخواست پشتیبانی انتخاب نشده است
                    </div>
                    <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                      برای استعلام پیش‌فاکتور رسمی، پیگیری تحویل خودرو یا خدمات گارانتی می‌توانید یک درخواست جدید ثبت کنید.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTicketModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>ثبت درخواست پشتیبانی جدید</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* ROUTE 3C: CUSTOMER MEMORY CONSENT (/portal/:tenantSlug/memories) */}
        {subRoute === 'memories' ? (
          <CustomerMemoriesPanel
            memories={memories}
            loading={loading}
            onConfirm={async (memoryId) => {
              await reviewV1CustomerPortalMemory({ memoryId, action: 'confirm' }, callerOptions());
              await refreshPortalData();
            }}
            onRevoke={async (memoryId) => {
              await reviewV1CustomerPortalMemory({ memoryId, action: 'revoke' }, callerOptions());
              await refreshPortalData();
            }}
          />
        ) : null}

        {/* ROUTE 3B: NOTIFICATIONS CENTER (/portal/:tenantSlug/notifications) */}
        {subRoute === 'notifications' ? (
          <CustomerNotificationsPanel
            notifications={notifications}
            onMarkRead={async (id) => {
              await markV1CustomerPortalNotificationRead(id, callerOptions());
              await refreshPortalData();
            }}
            onOpenReference={(notif) => {
              if (notif.referenceType === 'ticket') {
                onNavigate(`/portal/${effectiveSlug}/tickets`);
              } else {
                onNavigate(`/portal/${effectiveSlug}/conversations`);
              }
            }}
          />
        ) : null}

        {/* ROUTE 4: CUSTOMER PROFILE & PRIVACY (/portal/:tenantSlug/profile) */}
        {subRoute === 'profile' ? (
          <div
            data-testid="portal-profile-section"
            className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6"
          >
            <div className="pb-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  پروفایل و حریم خصوصی مشتری
                </h1>
                <p className="text-xs text-slate-600 mt-0.5">
                  مدیریت مشخصات تماس، اعلان‌ها و مجوزهای ذخیره‌سازی گفتگوهای هوشمند
                </p>
              </div>
              <button
                type="button"
                onClick={onSignOutCustomer}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>خروج از حساب</span>
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6 text-xs shadow-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="portal-profile-name"
                    className="block font-semibold text-slate-700 mb-1.5"
                  >
                    نام و نام خانوادگی
                  </label>
                  <input
                    id="portal-profile-name"
                    type="text"
                    value={profileFullName}
                    onChange={(e) => setProfileFullName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="portal-profile-company"
                    className="block font-semibold text-slate-700 mb-1.5"
                  >
                    شرکت یا سازمان
                  </label>
                  <input
                    id="portal-profile-company"
                    type="text"
                    value={profileCompany}
                    onChange={(e) => setProfileCompany(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="portal-profile-phone"
                    className="block font-semibold text-slate-700 mb-1.5"
                  >
                    شماره تماس
                  </label>
                  <input
                    id="portal-profile-phone"
                    type="tel"
                    dir="ltr"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">تنظیمات اطلاع‌رسانی</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    {
                      label: 'اعلان درون‌برنامه‌ای پاسخ کارشناس',
                      checked: inAppAlerts,
                      onChange: setInAppAlerts,
                    },
                    {
                      label: 'پیامک تغییر وضعیت درخواست پشتیبانی',
                      checked: smsAlerts,
                      onChange: setSmsAlerts,
                    },
                    {
                      label: 'ارسال خلاصه گفتگوها به ایمیل',
                      checked: emailAlerts,
                      onChange: setEmailAlerts,
                    },
                  ].map((pref) => (
                    <label
                      key={pref.label}
                      className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={pref.checked}
                        onChange={(e) => pref.onChange(e.target.checked)}
                        className="rounded border-slate-300 accent-[#0F766E]"
                      />
                      <span className="text-slate-800">{pref.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  حریم خصوصی و حافظه دستیار هوشمند
                </h2>
                <div className="space-y-2">
                  {[
                    {
                      label: 'ذخیره تاریخچه گفتگوهای متنی جهت شخصی‌سازی پاسخ‌های بعدی',
                      checked: aiStorageConsent,
                      onChange: setAiStorageConsent,
                    },
                    {
                      label: 'اجازه ضبط و پردازش جریان صوتی در تماس زنده (Recording Consent)',
                      checked: recordingConsent,
                      onChange: setRecordingConsent,
                    },
                    {
                      label: 'نگهداری رونوشت مکالمات صوتی در پرونده مشتری',
                      checked: voiceStorageConsent,
                      onChange: setVoiceStorageConsent,
                    },
                    {
                      label: 'دریافت اطلاعیه بخشنامه‌های جدید فروش و خدمات',
                      checked: marketingConsent,
                      onChange: setMarketingConsent,
                    },
                  ].map((item) => (
                    <label
                      key={item.label}
                      className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={(e) => item.onChange(e.target.checked)}
                        className="rounded border-slate-300 accent-[#0F766E]"
                      />
                      <span className="text-slate-800">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="portal-save-profile-btn"
                  className="px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold cursor-pointer"
                >
                  ذخیره تغییرات پروفایل
                </button>
              </div>
            </form>

            {/* Personal Data Export & Account Deletion (GDPR) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 text-xs shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    مالکیت داده‌ها، دریافت آرشیو و حذف حساب کاربری
                  </h2>
                  <p className="text-slate-600 mt-0.5">
                    تماس با پشتیبانی {tenantBrandName}
                    {tenantSupportPhone ? `: ${tenantSupportPhone}` : ''}
                  </p>
                </div>
                {overview?.account.status === 'deletion_requested' ||
                overview?.account.deletionRequestedAt ? (
                  <StatusDotText label="درخواست حذف در صف بررسی" tone="warning" />
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  data-testid="portal-export-my-data-btn"
                  disabled={exportingData}
                  onClick={() => void handleExportPersonalData()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#0F766E]" />
                  <span>{exportingData ? 'در حال آماده‌سازی...' : 'دریافت خروجی داده‌های شخصی (JSON)'}</span>
                </button>

                <button
                  type="button"
                  data-testid="portal-open-deletion-modal-btn"
                  disabled={
                    busy ||
                    overview?.account.status === 'deletion_requested' ||
                    Boolean(overview?.account.deletionRequestedAt)
                  }
                  onClick={() => setDeletionModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold cursor-pointer disabled:opacity-45"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>درخواست حذف حساب و پاکسازی داده‌ها</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Mobile Bottom Tab Bar (App B Customer Portal Mobile-First) */}
        <nav
          aria-label="ناوبری پایین موبایل پرتال مشتری"
          data-testid="portal-mobile-bottom-nav"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 flex items-center justify-around shadow-lg"
        >
          {[
            {
              id: 'home' as const,
              labelFa: 'خانه',
              icon: Home,
              path: `/portal/${effectiveSlug}/home`,
            },
            {
              id: 'chat' as const,
              labelFa: 'گفتگو',
              icon: Sparkles,
              path: `/portal/${effectiveSlug}/chat`,
            },
            {
              id: 'voice' as const,
              labelFa: 'صوتی',
              icon: Radio,
              path: `/portal/${effectiveSlug}/voice`,
            },
            {
              id: 'tickets' as const,
              labelFa: 'تیکت‌ها',
              icon: TicketCheck,
              path: `/portal/${effectiveSlug}/tickets`,
            },
            {
              id: 'profile' as const,
              labelFa: 'پروفایل',
              icon: User,
              path: `/portal/${effectiveSlug}/profile`,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = subRoute === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`portal-mobile-tab-${tab.id}`}
                onClick={() => onNavigate(tab.path)}
                className={`flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[48px] px-2 rounded-xl text-[10px] font-semibold transition-colors cursor-pointer ${
                  isActive ? 'text-[#0F766E] bg-teal-50' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.labelFa}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Account Deletion Request Modal (Light Theme) */}
      {deletionModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ثبت درخواست حذف حساب و پاکسازی داده‌ها"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden text-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  ثبت درخواست حذف حساب و پاکسازی داده‌ها
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  درخواست شما برای بررسی مدیر امنیت اطلاعات سازمان ارسال می‌شود
                </p>
              </div>
              <button
                type="button"
                aria-label="بستن"
                onClick={() => setDeletionModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => void handleSubmitDeletionRequest(e)}
              className="p-6 space-y-4 text-xs"
            >
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 flex items-start gap-2.5 text-rose-900 leading-relaxed">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>
                  پس از تایید مدیر سازمان، اطلاعات هویتی و سوابق تماس شما مطابق سیاست حفاظت از داده‌ها ناشناس یا حذف خواهد شد.
                </span>
              </div>
              <div>
                <label
                  htmlFor="portal-deletion-reason"
                  className="block font-semibold text-slate-700 mb-1.5"
                >
                  علت درخواست حذف حساب
                </label>
                <textarea
                  id="portal-deletion-reason"
                  data-testid="portal-deletion-reason-input"
                  rows={3}
                  required
                  value={deletionReason}
                  onChange={(e) => setDeletionReason(e.target.value)}
                  placeholder="لطفاً دلیل درخواست حذف حساب خود را بنویسید..."
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletionModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  data-testid="portal-submit-deletion-btn"
                  disabled={busy || !deletionReason.trim()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  ثبت نهایی درخواست حذف
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* New Ticket Modal (Light Theme) */}
      {ticketModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ثبت درخواست پشتیبانی جدید"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden text-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
              <div>
                <h2 className="text-sm font-bold text-slate-900">ثبت درخواست پشتیبانی جدید</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  درخواست شما مستقیماً در صف کارشناسان فروش و خدمات پس از فروش ثبت می‌شود
                </p>
              </div>
              <button
                type="button"
                aria-label="بستن"
                onClick={() => setTicketModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateTicket(e)} className="p-6 space-y-4 text-xs">
              <div>
                <label
                  htmlFor="portal-ticket-title"
                  className="block font-semibold text-slate-700 mb-1.5"
                >
                  عنوان درخواست
                </label>
                <input
                  id="portal-ticket-title"
                  data-testid="portal-ticket-title-input"
                  type="text"
                  required
                  value={ticketTitle}
                  onChange={(e) => setTicketTitle(e.target.value)}
                  placeholder="مثال: درخواست استعلام یا پیگیری پشتیبانی"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="portal-ticket-category"
                    className="block font-semibold text-slate-700 mb-1.5"
                  >
                    واحد مربوطه
                  </label>
                  <select
                    id="portal-ticket-category"
                    value={ticketCategory}
                    onChange={(e) => setTicketCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-900"
                  >
                    <option value="price_inquiry">فروش و استعلام پیش‌فاکتور</option>
                    <option value="fleet_sales">فروش سازمانی</option>
                    <option value="warranty_service">گارانتی و خدمات پس از فروش</option>
                    <option value="spare_parts">تأمین قطعات و خدمات</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="portal-ticket-priority"
                    className="block font-semibold text-slate-700 mb-1.5"
                  >
                    اولویت
                  </label>
                  <select
                    id="portal-ticket-priority"
                    value={ticketPriority}
                    onChange={(e) =>
                      setTicketPriority(
                        e.target.value as 'low' | 'medium' | 'high' | 'critical',
                      )
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-900"
                  >
                    <option value="low">عادی</option>
                    <option value="medium">متوسط</option>
                    <option value="high">فوری</option>
                    <option value="critical">بحرانی</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="portal-ticket-desc"
                  className="block font-semibold text-slate-700 mb-1.5"
                >
                  شرح کامل درخواست
                </label>
                <textarea
                  id="portal-ticket-desc"
                  data-testid="portal-ticket-desc-input"
                  rows={4}
                  required
                  value={ticketDescription}
                  onChange={(e) => setTicketDescription(e.target.value)}
                  placeholder="جزئیات درخواست یا شماره پیگیری خود را بنویسید..."
                  className="w-full rounded-xl border border-slate-200 bg-white p-3.5 text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTicketModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  data-testid="portal-submit-ticket-btn"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>ثبت درخواست پشتیبانی</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
