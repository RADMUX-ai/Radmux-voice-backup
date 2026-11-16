import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Sparkles,
  MessageSquare,
  TicketCheck,
  PhoneCall,
  Bell,
  User,
  Home,
  Send,
  Plus,
  CheckCircle2,
  BookOpen,
  ShieldCheck,
  Clock,
  Headphones,
  ChevronLeft,
} from 'lucide-react';
import type { CustomerPortalNavKey } from '../../types/workspace.ts';
import {
  createV1CustomerPortalConversation,
  createV1CustomerPortalTicket,
  fetchV1CustomerPortalConversations,
  fetchV1CustomerPortalNotifications,
  fetchV1CustomerPortalOverview,
  fetchV1CustomerPortalTickets,
  markV1CustomerPortalNotificationRead,
  replyV1CustomerPortalTicket,
  sendV1CustomerPortalMessage,
  sendV1VoiceTurn,
  startV1VoiceSession,
  updateV1CustomerPortalConversationStatus,
  updateV1CustomerPortalProfile,
  type PortalCallerSessionOptions,
  type V1ConversationServerDto,
  type V1CustomerPortalOverviewDto,
  type V1NotificationDto,
  type V1TicketServerDto,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  ModalDialog,
  StatusDotText,
} from '../../design-system/components/Primitives.tsx';

const PORTAL_NAV_ITEMS: readonly {
  id: CustomerPortalNavKey;
  labelFa: string;
  icon: typeof Home;
}[] = [
  { id: 'home', labelFa: 'پیشخوان', icon: Home },
  { id: 'ai_chat', labelFa: 'مشاور هوشمند', icon: Sparkles },
  { id: 'conversations', labelFa: 'گفتگوهای من', icon: MessageSquare },
  { id: 'tickets', labelFa: 'تیکت‌های من', icon: TicketCheck },
  { id: 'voice', labelFa: 'تماس صوتی', icon: PhoneCall },
  { id: 'notifications', labelFa: 'اعلان‌ها', icon: Bell },
  { id: 'profile', labelFa: 'پروفایل و حریم خصوصی', icon: User },
];

const QUICK_TOPICS: readonly { title: string; prompt: string; category: string }[] = [
  {
    title: 'مشخصات فنی کامیونت کاما ۶ تن و ۹ تن',
    prompt: 'لطفاً مشخصات فنی موتور، گیربکس و تناژ کامیونت کاما ۶ تن را توضیح دهید.',
    category: 'مشخصات فنی خودرو',
  },
  {
    title: 'شرایط گارانتی و شبکه خدمات پس از فروش',
    prompt: 'مدت گارانتی محصولات آراسب دیزل چند سال یا چند کیلومتر است و شامل چه قطعاتی می‌شود؟',
    category: 'گارانتی و خدمات',
  },
  {
    title: 'بخشنامه‌های فروش اقساطی و لیزینگ ناوگانی',
    prompt: 'شرایط خرید اقساطی و مدارک لازم برای ثبت‌نام کامیونت کاما چیست؟',
    category: 'فروش و لیزینگ',
  },
];

export function CustomerPortalView(props: {
  idToken?: string | null;
  firebaseUserEmail?: string | null;
  firebaseUserUid?: string | null;
  onSwitchToOperatorWorkspace: () => void;
}) {
  const { idToken, firebaseUserEmail, firebaseUserUid } = props;

  const [activeNav, setActiveNav] = useState<CustomerPortalNavKey>('home');
  const [portalIdentityKey, setPortalIdentityKey] = useState<'hosseini' | 'karimi'>(
    'hosseini',
  );
  const [overview, setOverview] = useState<V1CustomerPortalOverviewDto | null>(null);
  const [conversations, setConversations] = useState<readonly V1ConversationServerDto[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string>('');
  const [tickets, setTickets] = useState<readonly V1TicketServerDto[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string>('');
  const [notifications, setNotifications] = useState<readonly V1NotificationDto[]>([]);
  const [voiceSession, setVoiceSession] = useState<V1VoiceSessionDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  // Chat & Conversation inputs
  const [newSubject, setNewSubject] = useState<string>('');
  const [newMessage, setNewMessage] = useState<string>('');
  const [replyText, setReplyText] = useState<string>('');

  // Ticket creation modal & inputs
  const [ticketModalOpen, setTicketModalOpen] = useState<boolean>(false);
  const [ticketTitle, setTicketTitle] = useState<string>('');
  const [ticketCategory, setTicketCategory] = useState<string>('price_inquiry');
  const [ticketPriority, setTicketPriority] = useState<'low' | 'medium' | 'high' | 'critical'>(
    'medium',
  );
  const [ticketDescription, setTicketDescription] = useState<string>('');
  const [ticketReplyText, setTicketReplyText] = useState<string>('');

  // Voice input
  const [voiceSpokenText, setVoiceSpokenText] = useState<string>(
    'سلام، شرایط گارانتی و سرویس‌های دوره‌ای کامیونت کاما ۶ تن چیست؟',
  );

  // Profile form inputs
  const [profileFullName, setProfileFullName] = useState<string>('');
  const [profileCompany, setProfileCompany] = useState<string>('');
  const [profilePhone, setProfilePhone] = useState<string>('');
  const [emailAlerts, setEmailAlerts] = useState<boolean>(true);
  const [smsAlerts, setSmsAlerts] = useState<boolean>(true);
  const [inAppAlerts, setInAppAlerts] = useState<boolean>(true);
  const [aiStorageConsent, setAiStorageConsent] = useState<boolean>(true);
  const [voiceStorageConsent, setVoiceStorageConsent] = useState<boolean>(true);
  const [marketingConsent, setMarketingConsent] = useState<boolean>(false);

  const callerOptions = useCallback((): PortalCallerSessionOptions => {
    if (firebaseUserUid) {
      return {
        idToken,
        portalUid: firebaseUserUid,
        email: firebaseUserEmail ?? undefined,
      };
    }
    if (portalIdentityKey === 'karimi') {
      return {
        idToken,
        portalUid: 'portal-uid-karimi-102',
        customerId: 'cust-arasb-102',
        email: 'karimi@foolad-tarabar.ir',
        fullName: 'حاج محمود کریمی',
        phone: '09131112233',
        companyName: 'شرکت حمل و نقل فولاد ترابر اصفهان',
      };
    }
    return {
      idToken,
      portalUid: 'portal-uid-hosseini-101',
      customerId: 'cust-arasb-101',
      email: 'hosseini@zagros-logistics.ir',
      fullName: 'مهندس رضا حسینی',
      phone: '09121112233',
      companyName: 'شرکت پخش سراسری زاگرس لجستیک',
    };
  }, [idToken, firebaseUserUid, firebaseUserEmail, portalIdentityKey]);

  const refreshPortalData = useCallback(async () => {
    setLoading(true);
    try {
      const opts = callerOptions();
      const [ov, convs, tcks, notifs] = await Promise.all([
        fetchV1CustomerPortalOverview(opts),
        fetchV1CustomerPortalConversations(opts),
        fetchV1CustomerPortalTickets(opts),
        fetchV1CustomerPortalNotifications(opts),
      ]);
      setOverview(ov);
      setConversations(convs);
      setTickets(tcks);
      setNotifications(notifs);

      if (convs.length > 0) {
        setSelectedConvId((prev) =>
          prev && convs.some((c) => c.id === prev) ? prev : convs[0].id,
        );
      } else {
        setSelectedConvId('');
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
      setMarketingConsent(ov.account.consentPreferences.marketingFollowup);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بارگذاری اطلاعات حساب کاربری',
      });
    } finally {
      setLoading(false);
    }
  }, [callerOptions]);

  useEffect(() => {
    void refreshPortalData();
  }, [refreshPortalData]);

  const activeConversation =
    conversations.find((c) => c.id === selectedConvId) ?? conversations[0] ?? null;

  const activeTicket =
    tickets.find((t) => t.id === selectedTicketId) ?? tickets[0] ?? null;

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleStartConversation = async (e: FormEvent) => {
    e.preventDefault();
    if (!newSubject.trim() || !newMessage.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createV1CustomerPortalConversation(
        {
          subject: newSubject.trim(),
          initialMessage: newMessage.trim(),
          priority: 'normal',
        },
        callerOptions(),
      );
      setNewSubject('');
      setNewMessage('');
      await refreshPortalData();
      setSelectedConvId(res.conversation.id);
      setActiveNav('conversations');
      setFeedback({
        tone: 'success',
        message: `گفتگوی شما ثبت شد و پاسخ مشاور هوشمند دریافت گردید.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت گفتگو',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendConversationReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !replyText.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await sendV1CustomerPortalMessage(
        {
          conversationId: activeConversation.id,
          body: replyText.trim(),
        },
        callerOptions(),
      );
      setReplyText('');
      await refreshPortalData();
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال پیام',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestHandoff = async () => {
    if (!activeConversation || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateV1CustomerPortalConversationStatus(
        {
          conversationId: activeConversation.id,
          action: 'request_human_handoff',
          reason: 'درخواست مستقیم مشتری از درگاه مشتریان جهت گفتگو با کارشناس فروش',
        },
        callerOptions(),
      );
      await refreshPortalData();
      setFeedback({
        tone: 'info',
        message: 'درخواست شما به واحد فروش ارجاع شد و کارشناس مربوطه به‌زودی پاسخ خواهد داد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت درخواست کارشناس',
      });
    } finally {
      setBusy(false);
    }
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
      setActiveNav('tickets');
      setFeedback({
        tone: 'success',
        message: `تیکت شما با شماره پیگیری ${created.ticketCode} ثبت گردید.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت تیکت',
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
        message: 'پاسخ شما در پرونده تیکت ثبت شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال پاسخ تیکت',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStartPortalVoice = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const sess = await startV1VoiceSession(
        {
          customerName: overview?.account.fullName || 'مشتری درگاه آراسب دیزل',
          customerPhone: overview?.account.phone || '09121112233',
          direction: 'inbound',
        },
        idToken,
      );
      setVoiceSession(sess);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در شروع تماس صوتی',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendPortalVoiceTurn = async (e: FormEvent) => {
    e.preventDefault();
    if (!voiceSession || !voiceSpokenText.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await sendV1VoiceTurn(
        {
          sessionId: voiceSession.id,
          spokenText: voiceSpokenText.trim(),
        },
        idToken,
      );
      setVoiceSession(res.session);
      setVoiceSpokenText('');
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ارسال پیام صوتی',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMarkNotificationRead = async (id: string | 'all') => {
    try {
      await markV1CustomerPortalNotificationRead(id, callerOptions());
      await refreshPortalData();
    } catch {
      // ignore
    }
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
        message: 'اطلاعات پروفایل و تنظیمات حریم خصوصی شما ذخیره شد.',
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

  return (
    <div
      data-testid="customer-portal-application"
      className="min-h-screen bg-[#FAFAFC] text-slate-900"
    >
      {/* Consumer-Friendly Portal Header */}
      <header className="bg-white/90 backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-[#0066CC] text-white flex items-center justify-center shadow-xs">
              <Headphones className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-semibold text-slate-900">
                {overview?.tenantDisplayNameFa || 'گروه خودرویی آراسب دیزل'}
              </h1>
              <p className="text-[11px] text-slate-500">
                درگاه خدمات مشتریان، پیگیری سفارشات و مشاوره هوشمند
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {!firebaseUserUid ? (
              <div className="flex items-center gap-1.5 text-xs">
                <label htmlFor="portal-identity-switcher" className="text-slate-400 hidden sm:inline">
                  حساب مشتری:
                </label>
                <select
                  id="portal-identity-switcher"
                  data-testid="portal-identity-switcher"
                  value={portalIdentityKey}
                  onChange={(e) =>
                    setPortalIdentityKey(e.target.value as 'hosseini' | 'karimi')
                  }
                  className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0066CC] focus:outline-none"
                >
                  <option value="hosseini">مهندس رضا حسینی (زاگرس لجستیک)</option>
                  <option value="karimi">حاج محمود کریمی (فولاد ترابر)</option>
                </select>
              </div>
            ) : null}
          </div>
        </div>

        {/* Clean Consumer Navigation Bar */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 border-t border-slate-100">
          <nav
            aria-label="منوی درگاه مشتری"
            className="flex items-center gap-1 overflow-x-auto py-2"
          >
            {PORTAL_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`portal-nav-${item.id}`}
                  onClick={() => setActiveNav(item.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#0066CC] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.labelFa}</span>
                  {item.id === 'notifications' && unreadCount > 0 ? (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                        isActive
                          ? 'bg-white text-[#0066CC]'
                          : 'bg-[#0066CC] text-white'
                      }`}
                    >
                      {unreadCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {feedback ? (
          <InlineFeedbackBanner
            message={feedback.message}
            tone={feedback.tone}
            onDismiss={() => setFeedback(null)}
          />
        ) : null}

        {loading && !overview ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-xs text-slate-500">
            در حال آماده‌سازی درگاه اختصاصی شما...
          </div>
        ) : null}

        {/* TAB 1: HOME DASHBOARD */}
        {activeNav === 'home' && overview ? (
          <div className="space-y-6" data-testid="portal-home-section">
            {/* Welcoming Hero Card */}
            <section className="bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-2xs flex flex-col md:flex-row md:items-center md:justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <StatusDotText label="حساب کاربری تاییدشده" tone="success" />
                <h2 className="text-xl sm:text-2xl font-semibold text-slate-900">
                  سلام، {overview.account.fullName}
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                  به درگاه اختصاصی مشتریان {overview.tenantDisplayNameFa} خوش آمدید. از این بخش
                  می‌توانید به‌صورت مستقیم با مشاور هوشمند گفتگو کنید، تیکت‌های خود را پیگیری
                  نمایید یا درخواست تماس کارشناس فروش ثبت کنید.
                </p>
                <div className="pt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span>{overview.account.companyName}</span>
                  <span aria-hidden="true">·</span>
                  <span>ساعات پاسخگویی: {overview.workingHoursFa}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveNav('ai_chat')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium shadow-xs transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>شروع گفتگو با مشاور هوشمند</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTicketModalOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-slate-500" />
                  <span>ثبت تیکت جدید</span>
                </button>
              </div>
            </section>

            {/* Quick Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  label: 'گفتگوهای فعال من',
                  value: overview.stats.activeConversationsCount,
                  sub: 'پاسخگویی برخط',
                  onClick: () => setActiveNav('conversations'),
                },
                {
                  label: 'تیکت‌های در حال پیگیری',
                  value: overview.stats.openTicketsCount,
                  sub: 'در صف کارشناسان',
                  onClick: () => setActiveNav('tickets'),
                },
                {
                  label: 'تیکت‌های تکمیل‌شده',
                  value: overview.stats.resolvedTicketsCount,
                  sub: 'پرونده‌های مختومه',
                  onClick: () => setActiveNav('tickets'),
                },
                {
                  label: 'اعلان‌های جدید',
                  value: overview.stats.unreadNotificationsCount,
                  sub: 'پیام‌های سیستم و کارشناس',
                  onClick: () => setActiveNav('notifications'),
                },
              ].map((stat) => (
                <button
                  key={stat.label}
                  type="button"
                  onClick={stat.onClick}
                  className="bg-white rounded-2xl border border-slate-200/80 p-5 text-right hover:border-[#0066CC]/40 transition-colors cursor-pointer shadow-2xs"
                >
                  <span className="text-xs text-slate-500">{stat.label}</span>
                  <div className="text-2xl font-semibold text-slate-900 mt-1.5 tabular-nums">
                    {stat.value}
                  </div>
                  <span className="text-[11px] text-slate-400 mt-1 block">{stat.sub}</span>
                </button>
              ))}
            </div>

            {/* Recent Conversations & Recent Tickets */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <section className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">آخرین گفتگوهای من</h3>
                  <button
                    type="button"
                    onClick={() => setActiveNav('conversations')}
                    className="text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                  >
                    مشاهده همه
                  </button>
                </div>
                {conversations.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    هنوز گفتگویی ثبت نکرده‌اید.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {conversations.slice(0, 3).map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedConvId(c.id);
                            setActiveNav('conversations');
                          }}
                          className="w-full text-right px-5 py-4 hover:bg-slate-50/80 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="space-y-1 min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{c.subject}</p>
                            <p className="text-slate-500 line-clamp-1">{c.lastMessagePreview}</p>
                          </div>
                          <ChevronLeft className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">تیکت‌های پشتیبانی من</h3>
                  <button
                    type="button"
                    onClick={() => setActiveNav('tickets')}
                    className="text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                  >
                    مشاهده همه
                  </button>
                </div>
                {tickets.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    هیچ تیکتی ثبت نشده است.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {tickets.slice(0, 3).map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTicketId(t.id);
                            setActiveNav('tickets');
                          }}
                          className="w-full text-right px-5 py-4 hover:bg-slate-50/80 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <code dir="ltr" className="font-mono text-slate-500">
                                {t.ticketCode}
                              </code>
                              <span className="font-semibold text-slate-900 truncate">
                                {t.title}
                              </span>
                            </div>
                            <p className="text-slate-500 line-clamp-1">{t.description}</p>
                          </div>
                          <StatusDotText
                            label={t.status === 'resolved' ? 'حل‌شده' : 'در حال پیگیری'}
                            tone={t.status === 'resolved' ? 'success' : 'brand'}
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Helpful Topics */}
            <section className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-500 px-1">
                پرسش‌های پرتکرار و راهنمای سریع خرید
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {QUICK_TOPICS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => {
                      setNewSubject(item.title);
                      setNewMessage(item.prompt);
                      setActiveNav('ai_chat');
                    }}
                    className="bg-white rounded-2xl border border-slate-200/80 p-5 text-right hover:border-[#0066CC]/40 transition-all cursor-pointer space-y-2 shadow-2xs"
                  >
                    <span className="text-[11px] font-medium text-[#0066CC]">
                      {item.category}
                    </span>
                    <h4 className="text-xs sm:text-sm font-semibold text-slate-900">
                      {item.title}
                    </h4>
                    <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                      {item.prompt}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : null}

        {/* TAB 2: AI CHAT & NEW CONVERSATION */}
        {activeNav === 'ai_chat' ? (
          <div
            className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-2xs space-y-6"
            data-testid="portal-ai-chat-section"
          >
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0066CC]">
                <Sparkles className="w-4 h-4" />
                <span>مشاور هوشمند آراسب دیزل</span>
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-slate-900">
                پرسش خود را مطرح کنید
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                پاسخ‌ها مستقیماً از کاتالوگ‌های رسمی خودرو، شرایط گارانتی و بخشنامه‌های معتبر
                استخراج می‌شوند. در صورت نیاز به پیش‌فاکتور رسمی، گفتگو به کارشناس فروش ارجاع
                می‌شود.
              </p>
            </div>

            <form onSubmit={(e) => void handleStartConversation(e)} className="space-y-4 text-xs">
              <div>
                <label
                  htmlFor="portal-new-conv-subject"
                  className="block font-medium text-slate-700 mb-1.5"
                >
                  موضوع گفتگو
                </label>
                <input
                  id="portal-new-conv-subject"
                  type="text"
                  required
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="مثال: مشخصات فنی و شرایط فروش کامیونت کاما ۶ تن"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="portal-new-conv-message"
                  className="block font-medium text-slate-700 mb-1.5"
                >
                  شرح پرسش یا درخواست شما
                </label>
                <textarea
                  id="portal-new-conv-message"
                  rows={4}
                  required
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="سوال خود را درباره مشخصات خودروها، شرایط اقساط، گارانتی یا قطعات بنویسید..."
                  className="w-full rounded-xl border border-slate-200 p-3.5 text-slate-900 leading-relaxed focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <span className="text-[11px] text-slate-400">
                  پاسخ فوری به همراه ذکر منبع رسمی
                </span>
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="portal-submit-new-conv-btn"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{busy ? 'در حال دریافت پاسخ...' : 'ارسال و شروع گفتگو'}</span>
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {/* TAB 3: MY CONVERSATIONS */}
        {activeNav === 'conversations' ? (
          <div
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
            data-testid="portal-conversations-section"
          >
            <section className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">گفتگوهای من</h2>
                <button
                  type="button"
                  onClick={() => setActiveNav('ai_chat')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>گفتگوی جدید</span>
                </button>
              </div>

              {conversations.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  هنوز گفتگویی ثبت نشده است.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs max-h-[560px] overflow-y-auto">
                  {conversations.map((conv) => {
                    const isSelected = activeConversation?.id === conv.id;
                    return (
                      <li key={conv.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedConvId(conv.id)}
                          className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1.5 relative ${
                            isSelected ? 'bg-[#0066CC]/[0.06]' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {isSelected ? (
                            <span
                              className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-[#0066CC]"
                              aria-hidden="true"
                            />
                          ) : null}
                          <div className="flex items-center justify-between gap-2">
                            <code dir="ltr" className="font-mono text-[11px] text-slate-400">
                              {conv.code}
                            </code>
                            <StatusDotText
                              label={
                                conv.status === 'resolved'
                                  ? 'حل‌شده'
                                  : conv.status === 'needs_human'
                                    ? 'در صف کارشناس'
                                    : 'در جریان'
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
                          <p className="font-semibold text-slate-900">{conv.subject}</p>
                          <p className="text-slate-500 line-clamp-2 leading-relaxed">
                            {conv.lastMessagePreview}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs flex flex-col">
              {activeConversation ? (
                <>
                  <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-400 font-mono" dir="ltr">
                        {activeConversation.code}
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">
                        {activeConversation.subject}
                      </h3>
                    </div>

                    <button
                      type="button"
                      disabled={busy || activeConversation.status === 'needs_human'}
                      data-testid="portal-request-handoff-btn"
                      onClick={() => void handleRequestHandoff()}
                      className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                    >
                      {activeConversation.status === 'needs_human'
                        ? 'در صف بررسی کارشناس فروش'
                        : 'درخواست گفتگو با کارشناس انسانی'}
                    </button>
                  </div>

                  <div className="p-6 space-y-4 max-h-[440px] overflow-y-auto bg-[#FAFAFC] text-xs sm:text-sm">
                    {activeConversation.messages
                      .filter((m) => !m.isInternalNote)
                      .map((msg) => {
                        const isCustomer = msg.senderType === 'customer';
                        const isAi = msg.senderType === 'ai_assistant';
                        return (
                          <article
                            key={msg.id}
                            className={`rounded-2xl p-4 space-y-2 ${
                              isCustomer
                                ? 'bg-[#0066CC] text-white mr-8'
                                : isAi
                                  ? 'bg-white border border-slate-200/85 text-slate-900 ml-8 shadow-2xs'
                                  : 'bg-emerald-50/90 border border-emerald-200 text-slate-900 ml-8'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] opacity-80 tabular-nums">
                              <span className="font-semibold">{msg.senderName}</span>
                              <span>
                                {new Date(msg.createdAt).toLocaleTimeString('fa-IR', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <p className="leading-relaxed whitespace-pre-line">{msg.body}</p>
                            {msg.citations && msg.citations.length > 0 ? (
                              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center gap-1.5">
                                <BookOpen className="w-3.5 h-3.5 text-[#0066CC]" />
                                <span>
                                  منبع:{' '}
                                  {msg.citations.map((c) => c.sourceTitle).join(' · ')}
                                </span>
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                  </div>

                  <form
                    onSubmit={(e) => void handleSendConversationReply(e)}
                    className="p-4 bg-white border-t border-slate-100 flex gap-2.5"
                  >
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="پیام جدید خود را بنویسید..."
                      className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-xs text-slate-900 focus:border-[#0066CC] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busy || !replyText.trim()}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>ارسال</span>
                    </button>
                  </form>
                </>
              ) : null}
            </section>
          </div>
        ) : null}

        {/* TAB 4: MY TICKETS */}
        {activeNav === 'tickets' ? (
          <div className="space-y-5" data-testid="portal-tickets-section">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">تیکت‌های پشتیبانی من</h2>
                <p className="text-xs text-slate-500">
                  پیگیری شفاف درخواست‌های فروش، پیش‌فاکتور، گارانتی و خدمات پس از فروش
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTicketModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ثبت تیکت جدید</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
                {tickets.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    هنوز تیکتی ثبت نکرده‌اید.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {tickets.map((tck) => {
                      const isSelected = activeTicket?.id === tck.id;
                      return (
                        <li key={tck.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedTicketId(tck.id)}
                            className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1.5 relative ${
                              isSelected ? 'bg-[#0066CC]/[0.06]' : 'hover:bg-slate-50/80'
                            }`}
                          >
                            {isSelected ? (
                              <span
                                className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-[#0066CC]"
                                aria-hidden="true"
                              />
                            ) : null}
                            <div className="flex items-center justify-between">
                              <code dir="ltr" className="font-mono text-slate-500">
                                {tck.ticketCode}
                              </code>
                              <StatusDotText
                                label={tck.status === 'resolved' ? 'پاسخ داده‌شده' : 'در حال بررسی'}
                                tone={tck.status === 'resolved' ? 'success' : 'brand'}
                              />
                            </div>
                            <p className="font-semibold text-slate-900">{tck.title}</p>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              آخرین بروزرسانی:{' '}
                              {new Date(tck.updatedAt).toLocaleDateString('fa-IR')}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-2xs space-y-5">
                {activeTicket ? (
                  <>
                    <div className="pb-4 border-b border-slate-100 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <code dir="ltr" className="font-mono text-slate-600">
                          {activeTicket.ticketCode}
                        </code>
                        <span>مسئول پیگیری: {activeTicket.assigneeName}</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">
                        {activeTicket.title}
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {activeTicket.description}
                      </p>
                    </div>

                    <div className="space-y-3">
                      <h4 className="text-xs font-semibold text-slate-900">
                        سابقه پاسخ‌ها و اقدامات
                      </h4>
                      <ul className="space-y-2.5 text-xs">
                        {activeTicket.events
                          .filter((ev) => ev.eventType !== 'internal_comment')
                          .map((ev) => (
                            <li
                              key={ev.id}
                              className="rounded-xl bg-slate-50/80 border border-slate-200/75 p-3.5 space-y-1"
                            >
                              <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                                <span className="font-semibold text-slate-800">
                                  {ev.actorName}
                                </span>
                                <span>
                                  {new Date(ev.createdAt).toLocaleTimeString('fa-IR', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-slate-700 leading-relaxed">
                                {ev.commentBody || 'ثبت و بررسی در صف پشتیبانی'}
                              </p>
                            </li>
                          ))}
                      </ul>
                    </div>

                    <form
                      onSubmit={(e) => void handleReplyTicket(e)}
                      className="pt-3 border-t border-slate-100 flex gap-2"
                    >
                      <input
                        type="text"
                        value={ticketReplyText}
                        onChange={(e) => setTicketReplyText(e.target.value)}
                        placeholder="ارسال توضیحات تکمیلی برای کارشناس..."
                        className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-xs text-slate-900 focus:border-[#0066CC] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy || !ticketReplyText.trim()}
                        className="px-4 py-2 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        ارسال پاسخ
                      </button>
                    </form>
                  </>
                ) : null}
              </section>
            </div>
          </div>
        ) : null}

        {/* TAB 5: VOICE SUPPORT */}
        {activeNav === 'voice' ? (
          <div
            className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-2xs space-y-5"
            data-testid="portal-voice-section"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-slate-900">پشتیبانی صوتی و رونوشت زنده</h2>
                <p className="text-xs text-slate-500">
                  دریافت راهنمایی صوتی/متنی به همراه ثبت خودکار خلاصه گفتگو در حساب شما
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartPortalVoice()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>{voiceSession ? 'شروع نشست جدید' : 'برقراری نشست صوتی'}</span>
              </button>
            </div>

            {voiceSession ? (
              <div className="space-y-4 text-xs">
                <div className="space-y-2.5 max-h-72 overflow-y-auto p-4 rounded-xl bg-[#FAFAFC] border border-slate-200/80">
                  {voiceSession.transcript.map((t) => (
                    <div
                      key={t.id}
                      className={`rounded-xl p-3 space-y-1 ${
                        t.speaker === 'customer'
                          ? 'bg-[#0066CC] text-white mr-6'
                          : 'bg-white border border-slate-200/80 text-slate-900 ml-6'
                      }`}
                    >
                      <div className="font-semibold text-[11px] opacity-80">
                        {t.speakerLabel}
                      </div>
                      <p className="leading-relaxed">{t.text}</p>
                    </div>
                  ))}
                </div>

                <form onSubmit={(e) => void handleSendPortalVoiceTurn(e)} className="flex gap-2">
                  <input
                    type="text"
                    value={voiceSpokenText}
                    onChange={(e) => setVoiceSpokenText(e.target.value)}
                    placeholder="سوال خود را بنویسید یا بیان کنید..."
                    className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || !voiceSpokenText.trim()}
                    className="px-4 py-2 rounded-xl bg-[#0066CC] text-white font-medium cursor-pointer"
                  >
                    ارسال
                  </button>
                </form>
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                <PhoneCall className="w-7 h-7 text-[#0066CC] mx-auto" />
                <p className="font-medium text-slate-800">آماده برقراری ارتباط با مشاور صوتی</p>
                <p>روی دکمه «برقراری نشست صوتی» کلیک کنید تا گفتگو آغاز شود.</p>
              </div>
            )}
          </div>
        ) : null}

        {/* TAB 6: NOTIFICATIONS */}
        {activeNav === 'notifications' ? (
          <div
            className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs"
            data-testid="portal-notifications-section"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">اعلان‌ها و پیام‌های من</h2>
                <p className="text-xs text-slate-500">
                  اطلاع‌رسانی پاسخ کارشناسان و تغییر وضعیت تیکت‌ها
                </p>
              </div>
              {unreadCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleMarkNotificationRead('all')}
                  className="text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                >
                  علامت‌گذاری همه به‌عنوان خوانده‌شده
                </button>
              ) : null}
            </div>

            {notifications.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                هیچ اعلانی ثبت نشده است.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {notifications.map((n) => (
                  <li
                    key={n.id}
                    className={`px-6 py-4 flex items-start justify-between gap-4 ${
                      n.isRead ? 'bg-white' : 'bg-[#0066CC]/[0.04]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        {!n.isRead ? (
                          <span className="w-2 h-2 rounded-full bg-[#0066CC]" />
                        ) : null}
                        <span className="font-semibold text-slate-900">{n.title}</span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{n.body}</p>
                      <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        <span>{new Date(n.createdAt).toLocaleDateString('fa-IR')}</span>
                      </span>
                    </div>
                    {!n.isRead ? (
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationRead(n.id)}
                        className="text-[11px] font-medium text-[#0066CC] hover:underline shrink-0 cursor-pointer"
                      >
                        خواندم
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {/* TAB 7: PROFILE & PRIVACY */}
        {activeNav === 'profile' ? (
          <div
            className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-2xs space-y-6"
            data-testid="portal-profile-section"
          >
            <div className="space-y-1 pb-4 border-b border-slate-100">
              <h2 className="text-lg font-semibold text-slate-900">
                پروفایل کاربری و تنظیمات حریم خصوصی
              </h2>
              <p className="text-xs text-slate-500">
                مدیریت مشخصات تماس، نحوه دریافت اطلاع‌رسانی‌ها و مجوزهای ذخیره‌سازی گفتگو
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-6 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    نام و نام خانوادگی
                  </label>
                  <input
                    type="text"
                    value={profileFullName}
                    onChange={(e) => setProfileFullName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    نام شرکت یا سازمان
                  </label>
                  <input
                    type="text"
                    value={profileCompany}
                    onChange={(e) => setProfileCompany(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">شماره همراه</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">پست الکترونیک</label>
                  <input
                    type="email"
                    dir="ltr"
                    readOnly
                    value={overview?.account.email ?? ''}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-right text-slate-500"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-100">
                <h3 className="font-semibold text-slate-900">تنظیمات دریافت اعلان‌ها</h3>
                <label className="flex items-center gap-2.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smsAlerts}
                    onChange={(e) => setSmsAlerts(e.target.checked)}
                    className="rounded border-slate-300 text-[#0066CC]"
                  />
                  <span>دریافت پیامک هنگام تغییر وضعیت تیکت یا صدور پیش‌فاکتور</span>
                </label>
                <label className="flex items-center gap-2.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={emailAlerts}
                    onChange={(e) => setEmailAlerts(e.target.checked)}
                    className="rounded border-slate-300 text-[#0066CC]"
                  />
                  <span>ارسال خلاصه مکاتبات و پاسخ‌های رسمی به ایمیل</span>
                </label>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-[#0066CC]" />
                  <span>حریم خصوصی و مجوزهای هوش مصنوعی</span>
                </div>
                <label className="flex items-center gap-2.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiStorageConsent}
                    onChange={(e) => setAiStorageConsent(e.target.checked)}
                    className="rounded border-slate-300 text-[#0066CC]"
                  />
                  <span>نگهداری سابقه گفتگوهای متنی جهت تسریع پیگیری‌های بعدی</span>
                </label>
                <label className="flex items-center gap-2.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceStorageConsent}
                    onChange={(e) => setVoiceStorageConsent(e.target.checked)}
                    className="rounded border-slate-300 text-[#0066CC]"
                  />
                  <span>ذخیره رونوشت تماس‌های صوتی در پرونده کاربری من</span>
                </label>
                <label className="flex items-center gap-2.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={marketingConsent}
                    onChange={(e) => setMarketingConsent(e.target.checked)}
                    className="rounded border-slate-300 text-[#0066CC]"
                  />
                  <span>دریافت اطلاعیه بخشنامه‌های فروش ویژه و تسهیلات لیزینگ</span>
                </label>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{busy ? 'در حال ذخیره...' : 'ذخیره تنظیمات حساب'}</span>
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </main>

      {/* Modal: Create Ticket from Portal */}
      <ModalDialog
        open={ticketModalOpen}
        onClose={() => setTicketModalOpen(false)}
        title="ثبت تیکت پشتیبانی جدید"
        subtitle="درخواست شما مستقیماً در صف کارشناسان آراسب دیزل قرار می‌گیرد"
      >
        <form onSubmit={(e) => void handleCreateTicket(e)} className="space-y-4 text-xs">
          <div>
            <label
              htmlFor="portal-ticket-title-input"
              className="block font-medium text-slate-700 mb-1"
            >
              عنوان درخواست
            </label>
            <input
              id="portal-ticket-title-input"
              type="text"
              required
              value={ticketTitle}
              onChange={(e) => setTicketTitle(e.target.value)}
              placeholder="مثال: درخواست پیش‌فاکتور رسمی کامیونت کاما ۶ تن"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">موضوع</label>
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-800"
              >
                <option value="price_inquiry">فروش و پیش‌فاکتور</option>
                <option value="leasing_Circular">تسهیلات لیزینگ</option>
                <option value="warranty_claim">گارانتی و خدمات</option>
                <option value="spare_parts">قطعات یدکی</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">فوریت</label>
              <select
                value={ticketPriority}
                onChange={(e) =>
                  setTicketPriority(
                    e.target.value as 'low' | 'medium' | 'high' | 'critical',
                  )
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-800"
              >
                <option value="medium">عادی</option>
                <option value="high">بالا</option>
                <option value="critical">فوری</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="portal-ticket-desc-input"
              className="block font-medium text-slate-700 mb-1"
            >
              توضیحات تکمیلی
            </label>
            <textarea
              id="portal-ticket-desc-input"
              rows={3}
              required
              value={ticketDescription}
              onChange={(e) => setTicketDescription(e.target.value)}
              placeholder="جزئیات درخواست، شماره شاسی یا تعداد خودروی مدنظر را وارد کنید..."
              className="w-full rounded-xl border border-slate-200 p-3 text-slate-900 focus:border-[#0066CC] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTicketModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={busy}
              data-testid="portal-submit-ticket-btn"
              className="px-5 py-2 rounded-xl bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'در حال ثبت...' : 'ارسال تیکت'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
