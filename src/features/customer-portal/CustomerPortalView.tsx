import React, { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  FileText,
  Headphones,
  Home,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  Sparkles,
  Ticket,
  UserCheck,
  UserCog,
} from 'lucide-react';
import {
  createV1CustomerPortalConversation,
  createV1CustomerPortalTicket,
  fetchV1CustomerPortalConversations,
  fetchV1CustomerPortalNotifications,
  fetchV1CustomerPortalOverview,
  fetchV1CustomerPortalTickets,
  fetchV1CustomerPortalVoiceSessions,
  markV1CustomerPortalNotificationRead,
  type PortalCallerSessionOptions,
  replyV1CustomerPortalTicket,
  sendV1CustomerPortalMessage,
  sendV1CustomerPortalVoiceTurn,
  startV1CustomerPortalVoiceSession,
  updateV1CustomerPortalConversationStatus,
  updateV1CustomerPortalProfile,
  type V1ConversationServerDto,
  type V1CustomerPortalOverviewDto,
  type V1NotificationDto,
  type V1TicketServerDto,
  type V1VoiceSessionDto,
} from '../../lib/api/v1-client.ts';
import type { CustomerPortalNavKey } from '../../types/workspace.ts';

interface CustomerPortalViewProps {
  readonly onSwitchToOperatorWorkspace: () => void;
  readonly idToken?: string | null;
  readonly initialTab?: CustomerPortalNavKey;
}

interface DemoCustomerIdentityPreset {
  readonly key: string;
  readonly labelFa: string;
  readonly portalUid: string;
  readonly customerId: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly companyName: string;
}

const DEMO_CUSTOMER_PRESETS: readonly DemoCustomerIdentityPreset[] = [
  {
    key: 'cust_101',
    labelFa: 'حاج محمود رضایی — باربری رضایی (مشتری ۱)',
    portalUid: 'portal-customer-arasb-101',
    customerId: 'cust-arasb-101',
    email: 'portal.customer@arasbdiesel.com',
    fullName: 'حاج محمود رضایی (باربری رضایی)',
    phone: '09123456789',
    companyName: 'باربری و حمل‌ونقل رضایی',
  },
  {
    key: 'cust_102',
    labelFa: 'مهندس کاظمی — شرکت پخش البرز (مشتری ۲ ایزوله)',
    portalUid: 'portal-customer-arasb-202',
    customerId: 'cust-arasb-102',
    email: 'kazemi@alborzdist.ir',
    fullName: 'مهندس سهراب کاظمی',
    phone: '09121112233',
    companyName: 'شرکت پخش سراسری البرز',
  },
];

const QUICK_PROMPTS_FA: readonly {
  readonly id: string;
  readonly titleFa: string;
  readonly queryFa: string;
}[] = [
  {
    id: 'qp-kama',
    titleFa: 'مشخصات فنی و شرایط فروش کامیونت کاما ۶ تن',
    queryFa: 'مشخصات فنی کامیونت کاما ۶ تن و شرایط بخشنامه فروش اقساطی آن چیست؟',
  },
  {
    id: 'qp-shayan',
    titleFa: 'مشخصات کشنده شایان و گارانتی',
    queryFa: 'کشنده شایان چه مشخصات فنی و شرایط گارانتی در ارس‌ب دیزل دارد؟',
  },
  {
    id: 'qp-parts',
    titleFa: 'استعلام قطعات اصلی و خدمات پس از فروش',
    queryFa: 'چطور می‌توانم با شماره شاسی موجودی قطعات اصلی و نوبت تعمیرگاه بگیرم؟',
  },
];

const NAV_ITEMS: readonly {
  readonly key: CustomerPortalNavKey;
  readonly labelFa: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: 'home', labelFa: 'پیشخوان مشتری', icon: Home },
  { key: 'ai_chat', labelFa: 'پشتیبانی هوشمند (AI)', icon: Sparkles },
  { key: 'voice', labelFa: 'پشتیبانی صوتی', icon: Headphones },
  { key: 'conversations', labelFa: 'گفتگوهای من', icon: MessageSquare },
  { key: 'tickets', labelFa: 'تیکت‌های من', icon: Ticket },
  { key: 'notifications', labelFa: 'اعلان‌ها', icon: Bell },
  { key: 'profile', labelFa: 'پروفایل و حریم خصوصی', icon: UserCog },
];

export function CustomerPortalView({
  onSwitchToOperatorWorkspace,
  idToken,
  initialTab = 'home',
}: CustomerPortalViewProps) {
  const [activeNav, setActiveNav] = useState<CustomerPortalNavKey>(initialTab);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(
    DEMO_CUSTOMER_PRESETS[0].key,
  );

  const activePreset = useMemo(
    () =>
      DEMO_CUSTOMER_PRESETS.find((p) => p.key === selectedPresetKey) ??
      DEMO_CUSTOMER_PRESETS[0],
    [selectedPresetKey],
  );

  const sessionOptions: PortalCallerSessionOptions = useMemo(
    () => ({
      idToken,
      portalUid: activePreset.portalUid,
      customerId: activePreset.customerId,
      email: activePreset.email,
      fullName: activePreset.fullName,
      phone: activePreset.phone,
      companyName: activePreset.companyName,
    }),
    [idToken, activePreset],
  );

  const [overview, setOverview] = useState<V1CustomerPortalOverviewDto | null>(null);
  const [conversations, setConversations] = useState<readonly V1ConversationServerDto[]>([]);
  const [tickets, setTickets] = useState<readonly V1TicketServerDto[]>([]);
  const [notifications, setNotifications] = useState<readonly V1NotificationDto[]>([]);
  const [voiceSessions, setVoiceSessions] = useState<readonly V1VoiceSessionDto[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Active selection states
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [conversationSearch, setConversationSearch] = useState<string>('');
  const [newChatSubject, setNewChatSubject] = useState<string>(
    'استعلام شرایط فروش و مشخصات فنی',
  );
  const [chatMessageInput, setChatMessageInput] = useState<string>('');

  // Ticket states
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketTitleInput, setTicketTitleInput] = useState<string>('');
  const [ticketDescInput, setTicketDescInput] = useState<string>('');
  const [ticketCategoryInput, setTicketCategoryInput] = useState<string>('price_inquiry');
  const [ticketPriorityInput, setTicketPriorityInput] = useState<string>('medium');
  const [ticketReplyInput, setTicketReplyInput] = useState<string>('');

  // Voice states
  const [activeVoiceSession, setActiveVoiceSession] = useState<V1VoiceSessionDto | null>(null);
  const [voiceSpokenInput, setVoiceSpokenInput] = useState<string>('');
  const [isSimulatedMicListening, setIsSimulatedMicListening] = useState<boolean>(false);

  // Profile states
  const [profileFullName, setProfileFullName] = useState<string>('');
  const [profileCompanyName, setProfileCompanyName] = useState<string>('');
  const [profilePhone, setProfilePhone] = useState<string>('');
  const [notifEmail, setNotifEmail] = useState<boolean>(true);
  const [notifSms, setNotifSms] = useState<boolean>(true);
  const [notifInApp, setNotifInApp] = useState<boolean>(true);
  const [consentAiChat, setConsentAiChat] = useState<boolean>(true);
  const [consentVoice, setConsentVoice] = useState<boolean>(true);
  const [consentMarketing, setConsentMarketing] = useState<boolean>(false);

  const loadPortalData = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const [ov, convs, tks, notifs, vSessions] = await Promise.all([
        fetchV1CustomerPortalOverview(sessionOptions),
        fetchV1CustomerPortalConversations(sessionOptions),
        fetchV1CustomerPortalTickets(sessionOptions),
        fetchV1CustomerPortalNotifications(sessionOptions),
        fetchV1CustomerPortalVoiceSessions(sessionOptions),
      ]);
      setOverview(ov);
      setConversations(convs);
      setTickets(tks);
      setNotifications(notifs);
      setVoiceSessions(vSessions);

      if (convs.length > 0) {
        setSelectedConversationId((prev) =>
          prev && convs.some((c) => c.id === prev) ? prev : convs[0].id,
        );
      } else {
        setSelectedConversationId(null);
      }

      if (tks.length > 0) {
        setSelectedTicketId((prev) =>
          prev && tks.some((t) => t.id === prev) ? prev : tks[0].id,
        );
      } else {
        setSelectedTicketId(null);
      }

      if (vSessions.length > 0) {
        setActiveVoiceSession((prev) =>
          prev && vSessions.some((v) => v.id === prev.id) ? prev : vSessions[0],
        );
      } else {
        setActiveVoiceSession(null);
      }

      // Sync profile inputs
      setProfileFullName(ov.account.fullName);
      setProfileCompanyName(ov.account.companyName);
      setProfilePhone(ov.account.phone);
      setNotifEmail(ov.account.notificationPreferences.emailAlerts);
      setNotifSms(ov.account.notificationPreferences.smsAlerts);
      setNotifInApp(ov.account.notificationPreferences.inAppAlerts);
      setConsentAiChat(ov.account.consentPreferences.aiConversationStorage);
      setConsentVoice(ov.account.consentPreferences.voiceTranscriptStorage);
      setConsentMarketing(ov.account.consentPreferences.marketingFollowup);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'خطا در بارگذاری اطلاعات پرتال مشتریان',
      );
    } finally {
      setLoading(false);
    }
  }, [sessionOptions]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  const selectedConversation = useMemo(
    () =>
      conversations.find((c) => c.id === selectedConversationId) ??
      conversations[0] ??
      null,
    [conversations, selectedConversationId],
  );

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) ?? tickets[0] ?? null,
    [tickets, selectedTicketId],
  );

  const filteredConversations = useMemo(() => {
    const q = conversationSearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q),
    );
  }, [conversations, conversationSearch]);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications],
  );

  const handleStartNewConversation = async (initialText?: string) => {
    const msg = (initialText ?? chatMessageInput).trim();
    if (!msg) return;
    setActionBusy(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const created = await createV1CustomerPortalConversation(
        {
          subject: newChatSubject.trim() || msg.slice(0, 50),
          initialMessage: msg,
          priority: 'normal',
        },
        sessionOptions,
      );
      setChatMessageInput('');
      await loadPortalData();
      setSelectedConversationId(created.conversation.id);
      setSuccessBanner('گفتگوی شما ثبت شد و پاسخ مستند دستیار هوشمند دریافت گردید.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در شروع گفتگو');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendPortalChatMessage = async (e: FormEvent) => {
    e.preventDefault();
    const text = chatMessageInput.trim();
    if (!text || actionBusy) return;

    if (!selectedConversation) {
      await handleStartNewConversation(text);
      return;
    }

    setActionBusy(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const res = await sendV1CustomerPortalMessage(
        {
          conversationId: selectedConversation.id,
          body: text,
        },
        sessionOptions,
      );
      setChatMessageInput('');
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c)),
      );
      await loadPortalData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ارسال پیام');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRequestHumanHandoff = async (conversationId: string) => {
    setActionBusy(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      await updateV1CustomerPortalConversationStatus(
        {
          conversationId,
          action: 'request_human_handoff',
          reason: 'درخواست مستقیم مشتری از پرتال برای اتصال به کارشناس فروش/فنی',
        },
        sessionOptions,
      );
      await loadPortalData();
      setSuccessBanner(
        'درخواست اتصال به کارشناس انسانی ثبت شد و در صندوق ورودی اپراتورها در اولویت قرار گرفت.',
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ثبت درخواست کارشناس');
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkConversationResolved = async (conversationId: string) => {
    setActionBusy(true);
    setErrorBanner(null);
    try {
      await updateV1CustomerPortalConversationStatus(
        {
          conversationId,
          action: 'mark_resolved',
        },
        sessionOptions,
      );
      await loadPortalData();
      setSuccessBanner('گفتگو با موفقیت به وضعیت «حل‌شده» تغییر یافت.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در بستن گفتگو');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!ticketTitleInput.trim() || !ticketDescInput.trim() || actionBusy) return;
    setActionBusy(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const created = await createV1CustomerPortalTicket(
        {
          title: ticketTitleInput.trim(),
          description: ticketDescInput.trim(),
          category: ticketCategoryInput,
          priority: ticketPriorityInput,
          linkedConversationId: selectedConversation?.id ?? null,
        },
        sessionOptions,
      );
      setTicketTitleInput('');
      setTicketDescInput('');
      await loadPortalData();
      setSelectedTicketId(created.id);
      setSuccessBanner(`تیکت پشتیبانی با کد رهگیری ${created.ticketCode} ثبت گردید.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ثبت تیکت');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReplyTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !ticketReplyInput.trim() || actionBusy) return;
    setActionBusy(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      await replyV1CustomerPortalTicket(
        {
          ticketId: selectedTicket.id,
          commentBody: ticketReplyInput.trim(),
          reopenIfResolved: true,
        },
        sessionOptions,
      );
      setTicketReplyInput('');
      await loadPortalData();
      setSuccessBanner('پاسخ شما در پرونده تیکت ثبت شد و به کارشناس مربوطه اطلاع داده شد.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ثبت پاسخ تیکت');
    } finally {
      setActionBusy(false);
    }
  };

  const handleStartVoiceCall = async () => {
    setActionBusy(true);
    setErrorBanner(null);
    try {
      const session = await startV1CustomerPortalVoiceSession(sessionOptions);
      setActiveVoiceSession(session);
      await loadPortalData();
      setSuccessBanner('نشست صوتی هوشمند آغاز شد. می‌توانید عبارت صوتی خود را ارسال کنید.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در شروع تماس صوتی');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendVoiceTurn = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeVoiceSession || !voiceSpokenInput.trim() || actionBusy) return;
    setActionBusy(true);
    setErrorBanner(null);
    try {
      const res = await sendV1CustomerPortalVoiceTurn(
        {
          sessionId: activeVoiceSession.id,
          spokenText: voiceSpokenInput.trim(),
        },
        sessionOptions,
      );
      setVoiceSpokenInput('');
      setActiveVoiceSession(res.session);
      await loadPortalData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ارسال نوبت صوتی');
    } finally {
      setActionBusy(false);
    }
  };

  const handleEndVoiceCall = async () => {
    if (!activeVoiceSession || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await sendV1CustomerPortalVoiceTurn(
        {
          sessionId: activeVoiceSession.id,
          spokenText: '',
          endSession: true,
        },
        sessionOptions,
      );
      setActiveVoiceSession(res.session);
      await loadPortalData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در پایان تماس صوتی');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      await updateV1CustomerPortalProfile(
        {
          fullName: profileFullName.trim(),
          companyName: profileCompanyName.trim(),
          phone: profilePhone.trim(),
          notificationPreferences: {
            emailAlerts: notifEmail,
            smsAlerts: notifSms,
            inAppAlerts: notifInApp,
          },
          consentPreferences: {
            aiConversationStorage: consentAiChat,
            voiceTranscriptStorage: consentVoice,
            marketingFollowup: consentMarketing,
          },
        },
        sessionOptions,
      );
      await loadPortalData();
      setSuccessBanner('اطلاعات پروفایل و تنظیمات حریم خصوصی شما با موفقیت ذخیره شد.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ذخیره پروفایل');
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkNotificationsRead = async (id: string | 'all') => {
    try {
      await markV1CustomerPortalNotificationRead(id, sessionOptions);
      await loadPortalData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در بروزرسانی اعلان‌ها');
    }
  };

  return (
    <div
      data-testid="customer-portal-view"
      dir="rtl"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6"
    >
      {/* Top Customer Portal Identity & Brand Header */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 text-white shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-950/80 px-2.5 py-1 text-xs font-semibold text-teal-300">
                <span className="h-2 w-2 rounded-full bg-teal-400" />
                <span>Application B — پرتال اختصاصی مشتریان رادموکس × ارس‌ب دیزل</span>
              </span>
              {overview && (
                <span className="rounded-md bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-slate-300">
                  Customer ID: {overview.customer.id}
                </span>
              )}
            </div>
            <h2 className="mt-2 text-lg font-bold sm:text-xl">
              {overview?.tenantDisplayNameFa ?? 'گروه صنعتی و خودرویی ارس‌ب دیزل'} — میز خدمت و پشتیبانی هوشمند مشتری
            </h2>
            <p className="mt-1 text-xs text-slate-300 sm:text-sm">
              دسترسی یکپارچه به دستیار هوشمند فروش و فنی، تماس صوتی تحت وب، تاریخچه گفتگوها و پیگیری تیکت‌ها با ایزولاسیون کامل امنیتی
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Customer Account Switcher for verifying multi-customer isolation */}
            <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5">
              <UserCheck className="h-4 w-4 text-teal-400" />
              <label htmlFor="portal-customer-switcher" className="sr-only">
                حساب مشتری فعال
              </label>
              <select
                id="portal-customer-switcher"
                data-testid="portal-customer-switcher"
                aria-label="حساب مشتری فعال در پرتال"
                value={selectedPresetKey}
                onChange={(e) => setSelectedPresetKey(e.target.value)}
                className="bg-transparent text-xs font-semibold text-white focus:outline-none"
              >
                {DEMO_CUSTOMER_PRESETS.map((preset) => (
                  <option key={preset.key} value={preset.key} className="text-slate-900">
                    {preset.labelFa}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void loadPortalData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>همگام‌سازی</span>
            </button>

            <button
              type="button"
              onClick={onSwitchToOperatorWorkspace}
              className="rounded-lg border border-teal-500/50 bg-teal-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-500"
            >
              بازگشت به کنسول اپراتور (App A)
            </button>
          </div>
        </div>

        {/* Navigation Bar */}
        <nav
          aria-label="ناوبری پرتال مشتریان"
          className="mt-5 flex flex-wrap gap-1.5 border-t border-slate-800 pt-4"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`portal-nav-${item.key}`}
                onClick={() => {
                  setActiveNav(item.key);
                  setErrorBanner(null);
                  setSuccessBanner(null);
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                  isActive
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.labelFa}</span>
                {item.key === 'notifications' && unreadNotificationsCount > 0 && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-black text-white tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                )}
                {item.key === 'conversations' && conversations.length > 0 && (
                  <span className="rounded-md bg-slate-700/80 px-1.5 py-0.2 text-[10px] text-slate-200 tabular-nums">
                    {conversations.length}
                  </span>
                )}
                {item.key === 'tickets' && tickets.length > 0 && (
                  <span className="rounded-md bg-slate-700/80 px-1.5 py-0.2 text-[10px] text-slate-200 tabular-nums">
                    {tickets.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Status Alerts */}
      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-800"
        >
          {errorBanner}
        </div>
      )}
      {successBanner && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-semibold text-emerald-900"
        >
          {successBanner}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: HOME (Customer Dashboard) */}
      {/* ===================================================================== */}
      {activeNav === 'home' && overview && (
        <div className="space-y-6">
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>گفتگوهای فعال من</span>
                <MessageSquare className="h-4 w-4 text-teal-600" />
              </div>
              <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
                {overview.stats.activeConversationsCount}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                متصل به دستیار هوشمند و کارشناسان فروش
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>تیکت‌های باز در جریان</span>
                <Ticket className="h-4 w-4 text-amber-600" />
              </div>
              <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
                {overview.stats.openTicketsCount}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                در حال بررسی توسط واحد فروش و خدمات
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>درخواست‌های تکمیل‌شده</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
                {overview.stats.resolvedTicketsCount}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">تیکت‌های پاسخ‌داده‌شده</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>اعلان‌های خوانده‌نشده</span>
                <Bell className="h-4 w-4 text-rose-600" />
              </div>
              <div className="mt-2 text-2xl font-black text-slate-900 tabular-nums">
                {overview.stats.unreadNotificationsCount}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">بروزرسانی‌های پرونده و تیکت</div>
            </div>
          </div>

          {/* Quick Actions + Customer Info */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  شروع سریع مشاوره هوشمند بر اساس اسناد رسمی ارس‌ب دیزل
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveNav('ai_chat')}
                  className="text-xs font-bold text-teal-700 hover:underline"
                >
                  ورود به اتاق گفتگو ←
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {QUICK_PROMPTS_FA.map((qp) => (
                  <button
                    key={qp.id}
                    type="button"
                    onClick={() => {
                      setChatMessageInput(qp.queryFa);
                      setActiveNav('ai_chat');
                    }}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-right transition hover:border-teal-600 hover:bg-teal-50/30"
                  >
                    <div className="text-xs font-bold text-slate-900">{qp.titleFa}</div>
                    <div className="mt-2 text-[11px] text-slate-600 line-clamp-2">
                      {qp.queryFa}
                    </div>
                  </button>
                ))}
              </div>

              {/* Recent Conversations */}
              <div className="border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-bold text-slate-800">آخرین گفتگوهای من</h4>
                  <button
                    type="button"
                    onClick={() => setActiveNav('conversations')}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    مشاهده همه ({conversations.length})
                  </button>
                </div>
                {conversations.length === 0 ? (
                  <p className="text-xs text-slate-500">هنوز گفتگویی برای این حساب ثبت نشده است.</p>
                ) : (
                  <div className="space-y-2">
                    {conversations.slice(0, 3).map((conv) => (
                      <div
                        key={conv.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 p-3 hover:bg-slate-50"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] text-slate-500">
                              {conv.code}
                            </span>
                            <span className="text-xs font-bold text-slate-900">
                              {conv.subject}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-600 line-clamp-1">
                            {conv.lastMessagePreview}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedConversationId(conv.id);
                            setActiveNav('conversations');
                          }}
                          className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          باز کردن
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Customer Profile Summary Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">پرونده تجاری شما در ارس‌ب دیزل</h3>
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 border border-emerald-200">
                  تأییدشده
                </span>
              </div>
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">نام و نام خانوادگی:</dt>
                  <dd className="font-bold text-slate-900">{overview.account.fullName}</dd>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">شرکت / ناوگان:</dt>
                  <dd className="font-semibold text-slate-800">
                    {overview.account.companyName || '—'}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">شماره همراه:</dt>
                  <dd className="font-mono text-slate-800" dir="ltr">
                    {overview.account.phone}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2">
                  <dt className="text-slate-500">محصول مورد علاقه:</dt>
                  <dd className="font-semibold text-teal-800">
                    {overview.customer.interestedProduct}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">کارشناس پرونده:</dt>
                  <dd className="font-semibold text-slate-800">
                    {overview.customer.assignedOwnerName}
                  </dd>
                </div>
              </dl>

              <div className="rounded-lg bg-slate-50 p-3 text-[11px] text-slate-600 space-y-1 border border-slate-200">
                <div className="font-bold text-slate-800">ساعات پاسخگویی مستقیم:</div>
                <div>{overview.workingHoursFa}</div>
                <div dir="ltr" className="font-mono text-slate-700">
                  {overview.supportPhone}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: AI SUPPORT CHAT (`ai_chat`) */}
      {/* ===================================================================== */}
      {activeNav === 'ai_chat' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Left/Main Chat Thread */}
          <div className="lg:col-span-2 flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {selectedConversation
                    ? `گفتگوی فعال: ${selectedConversation.subject} (${selectedConversation.code})`
                    : 'شروع گفتگوی جدید با دستیار هوشمند ارس‌ب دیزل'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  پاسخ‌ها مستقیماً با استناد به پایگاه دانش رسمی (RAG) و سیاست عدم اعلام قیمت تاییدنشده تولید می‌شوند.
                </p>
              </div>
              {selectedConversation && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleRequestHumanHandoff(selectedConversation.id)}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                  >
                    اتصال به کارشناس انسانی
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTicketTitleInput(`پیگیری گفتگو: ${selectedConversation.subject}`);
                      setTicketDescInput(
                        `درخواست بررسی تخصصی پیرو گفتگوی ${selectedConversation.code}`,
                      );
                      setActiveNav('tickets');
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    ثبت تیکت از این گفتگو
                  </button>
                </div>
              )}
            </div>

            {/* Messages Area */}
            <div className="flex-1 space-y-4 overflow-y-auto p-5 max-h-[460px] bg-slate-50/40">
              {!selectedConversation || selectedConversation.messages.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
                  سوال خود را درباره مشخصات فنی کامیونت کاما، کشنده شایان، بخشنامه‌های فروش یا قطعات یدکی در کادر پایین بنویسید.
                </div>
              ) : (
                selectedConversation.messages.map((msg) => {
                  const isCustomer = msg.senderType === 'customer';
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl p-4 text-xs leading-relaxed shadow-2xs ${
                          isCustomer
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 bg-white text-slate-900'
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-3 text-[11px] opacity-80">
                          <span className="font-bold">{msg.senderName}</span>
                          {msg.confidence !== null && (
                            <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-800">
                              اطمینان: {Math.round(msg.confidence * 100)}%
                            </span>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap">{msg.body}</p>
                        {msg.citations && msg.citations.length > 0 && (
                          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2">
                            <div className="text-[10px] font-bold text-teal-800">
                              منابع رسمی مستند (RAG Citations):
                            </div>
                            {msg.citations.map((cit) => (
                              <div
                                key={`${msg.id}-${cit.sourceCode}`}
                                className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-700 border border-slate-200"
                              >
                                <span className="font-mono font-bold text-teal-700">
                                  [{cit.sourceCode}]
                                </span>{' '}
                                <span className="font-semibold">{cit.sourceTitle}:</span>{' '}
                                <span>{cit.excerpt}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => void handleSendPortalChatMessage(e)}
              className="border-t border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="متن پیام به دستیار هوشمند"
                  value={chatMessageInput}
                  onChange={(e) => setChatMessageInput(e.target.value)}
                  placeholder="سوال فنی، استعلام بخشنامه یا درخواست پیش‌فاکتور..."
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={actionBusy || !chatMessageInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-teal-600 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{actionBusy ? 'در حال ارسال...' : 'ارسال پیام'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Right Sidebar: Conversation Switcher & New Thread */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h4 className="text-xs font-bold text-slate-900">شروع موضوع گفتگوی جدید</h4>
            <div className="space-y-2">
              <label htmlFor="new-portal-chat-subject" className="block text-[11px] text-slate-600">
                موضوع گفتگو:
              </label>
              <input
                id="new-portal-chat-subject"
                type="text"
                value={newChatSubject}
                onChange={(e) => setNewChatSubject(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  void handleStartNewConversation(
                    chatMessageInput.trim() ||
                      'سلام، لطفاً شرایط روز فروش و مشخصات فنی محصولات ارس‌ب دیزل را راهنمایی بفرمایید.',
                  )
                }
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>ایجاد گفتگوی جدید</span>
              </button>
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-2">
              <div className="text-xs font-bold text-slate-800">گفتگوهای فعال شما:</div>
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedConversationId(c.id)}
                  className={`w-full rounded-lg border p-3 text-right transition ${
                    selectedConversation?.id === c.id
                      ? 'border-teal-600 bg-teal-50/60'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-slate-500">{c.code}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                      {c.status}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-bold text-slate-900">{c.subject}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: VOICE SUPPORT (`voice`) */}
      {/* ===================================================================== */}
      {activeNav === 'voice' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  درگاه مکالمه صوتی هوشمند مشتری (Web Voice Support)
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  پرسش و پاسخ صوتی زنده با دستیار رادموکس همراه با ثبت رونوشت مستند و ارجاع به کارشناس در صورت نیاز
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!activeVoiceSession || activeVoiceSession.status === 'completed' ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleStartVoiceCall()}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-600"
                  >
                    <PhoneCall className="h-4 w-4" />
                    <span>شروع تماس صوتی جدید</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleEndVoiceCall()}
                    className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-rose-500"
                  >
                    <MicOff className="h-4 w-4" />
                    <span>پایان تماس صوتی</span>
                  </button>
                )}
              </div>
            </div>

            {activeVoiceSession ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    <span className="font-bold text-slate-900">
                      وضعیت نشست: {activeVoiceSession.status}
                    </span>
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                      حالت اتصال: {activeVoiceSession.implementationStatus} (
                      {activeVoiceSession.connectionMode})
                    </span>
                  </div>
                  <div className="font-mono text-xs text-slate-600 tabular-nums">
                    نوبت‌ها: {activeVoiceSession.turnCount} | مدت:{' '}
                    {activeVoiceSession.durationSeconds} ثانیه
                  </div>
                </div>

                {/* Transcript */}
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4 max-h-80 overflow-y-auto">
                  {activeVoiceSession.transcript.map((turn) => (
                    <div
                      key={turn.id}
                      className={`rounded-xl p-3 text-xs ${
                        turn.speaker === 'customer'
                          ? 'bg-slate-900 text-white mr-8'
                          : 'bg-white border border-slate-200 text-slate-900 ml-8'
                      }`}
                    >
                      <div className="flex justify-between text-[11px] opacity-75 mb-1">
                        <span className="font-bold">{turn.speakerLabel}</span>
                        <span className="tabular-nums">{turn.timestamp}</span>
                      </div>
                      <p className="leading-relaxed">{turn.text}</p>
                    </div>
                  ))}
                </div>

                {/* Voice Turn Input */}
                {activeVoiceSession.status !== 'completed' && (
                  <form
                    onSubmit={(e) => void handleSendVoiceTurn(e)}
                    className="flex flex-col gap-2 sm:flex-row"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setIsSimulatedMicListening((v) => !v);
                        if (!voiceSpokenInput) {
                          setVoiceSpokenInput(
                            'شرایط گارانتی و سرویس اولیه کامیونت کاما ۶ تن به چه صورت است؟',
                          );
                        }
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
                        isSimulatedMicListening
                          ? 'border-rose-300 bg-rose-50 text-rose-700'
                          : 'border-slate-300 bg-slate-100 text-slate-800'
                      }`}
                    >
                      <Mic className="h-4 w-4" />
                      <span>
                        {isSimulatedMicListening ? 'میکروفون فعال (گفتار نمونه)' : 'ورودی میکروفون'}
                      </span>
                    </button>
                    <input
                      type="text"
                      aria-label="متن گفتار صوتی مشتری"
                      value={voiceSpokenInput}
                      onChange={(e) => setVoiceSpokenInput(e.target.value)}
                      placeholder="عبارت صوتی خود را وارد کنید یا دکمه میکروفون را بزنید..."
                      className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy || !voiceSpokenInput.trim()}
                      className="rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      ارسال نوبت صوتی
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                برای شروع مکالمه صوتی با دستیار هوشمند ارس‌ب دیزل، روی دکمه «شروع تماس صوتی جدید» کلیک کنید.
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <h4 className="text-xs font-bold text-slate-900">تاریخچه تماس‌های صوتی شما</h4>
            {voiceSessions.length === 0 ? (
              <p className="text-xs text-slate-500">تماس صوتی ثبت‌شده‌ای وجود ندارد.</p>
            ) : (
              voiceSessions.map((vs) => (
                <button
                  key={vs.id}
                  type="button"
                  onClick={() => setActiveVoiceSession(vs)}
                  className={`w-full rounded-lg border p-3 text-right text-xs ${
                    activeVoiceSession?.id === vs.id
                      ? 'border-teal-600 bg-teal-50/50'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex justify-between font-bold text-slate-900">
                    <span>تماس صوتی ({vs.turnCount} نوبت)</span>
                    <span className="text-[11px] text-teal-700">{vs.status}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    مدل: {vs.modelUsed}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: MY CONVERSATIONS (`conversations`) */}
      {/* ===================================================================== */}
      {activeNav === 'conversations' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 right-3 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={conversationSearch}
                onChange={(e) => setConversationSearch(e.target.value)}
                placeholder="جستجو در گفتگوهای من..."
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900"
              />
            </div>

            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {filteredConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedConversationId(conv.id)}
                  className={`w-full rounded-xl border p-3.5 text-right transition ${
                    selectedConversation?.id === conv.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] opacity-80">
                    <span className="font-mono">{conv.code}</span>
                    <span>{conv.status}</span>
                  </div>
                  <div className="mt-1 text-xs font-bold">{conv.subject}</div>
                  <p className="mt-1 text-[11px] opacity-75 line-clamp-1">
                    {conv.lastMessagePreview}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            {selectedConversation ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-teal-700">
                        {selectedConversation.code}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900">
                        {selectedConversation.subject}
                      </h3>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      کانال: {selectedConversation.channel} | کارشناس مسئول:{' '}
                      {selectedConversation.assignedAgentName || 'دستیار هوشمند رادموکس'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedConversation.status !== 'resolved' && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleMarkConversationResolved(selectedConversation.id)
                        }
                        className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                      >
                        تأیید حل‌شدن گفتگو
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-3 max-h-96 overflow-y-auto p-2">
                  {selectedConversation.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl p-3.5 text-xs ${
                        m.senderType === 'customer'
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-200 bg-slate-50 text-slate-900'
                      }`}
                    >
                      <div className="flex justify-between text-[11px] opacity-75 mb-1">
                        <span className="font-bold">{m.senderName}</span>
                        <span>{new Date(m.createdAt).toLocaleTimeString('fa-IR')}</span>
                      </div>
                      <p className="leading-relaxed">{m.body}</p>
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => void handleSendPortalChatMessage(e)}
                  className="flex gap-2 border-t border-slate-200 pt-3"
                >
                  <input
                    type="text"
                    value={chatMessageInput}
                    onChange={(e) => setChatMessageInput(e.target.value)}
                    placeholder="ارسال پیام جدید در این گفتگو..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={actionBusy || !chatMessageInput.trim()}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    ارسال پاسخ
                  </button>
                </form>
              </>
            ) : (
              <p className="text-xs text-slate-500">گفتگویی انتخاب نشده است.</p>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: MY TICKETS (`tickets`) */}
      {/* ===================================================================== */}
      {activeNav === 'tickets' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Create Ticket + List */}
          <div className="space-y-4">
            <form
              onSubmit={(e) => void handleCreateTicket(e)}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3"
            >
              <h3 className="text-xs font-bold text-slate-900">ثبت تیکت پشتیبانی جدید</h3>
              <input
                type="text"
                required
                aria-label="عنوان تیکت مشتری"
                value={ticketTitleInput}
                onChange={(e) => setTicketTitleInput(e.target.value)}
                placeholder="عنوان درخواست (مثلاً: پیش‌فاکتور کاما ۶ تن)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="دسته‌بندی تیکت"
                  value={ticketCategoryInput}
                  onChange={(e) => setTicketCategoryInput(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="price_inquiry">استعلام قیمت و پیش‌فاکتور</option>
                  <option value="leasing_Circular">شرایط لیزینگ و اقساط</option>
                  <option value="spare_parts">قطعات یدکی اصلی</option>
                  <option value="warranty_claim">گارانتی و خدمات پس از فروش</option>
                  <option value="technical_support">مشاوره فنی</option>
                </select>
                <select
                  aria-label="اولویت تیکت"
                  value={ticketPriorityInput}
                  onChange={(e) => setTicketPriorityInput(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="low">عادی</option>
                  <option value="medium">متوسط</option>
                  <option value="high">فوری</option>
                </select>
              </div>
              <textarea
                rows={3}
                required
                aria-label="شرح کامل تیکت مشتری"
                value={ticketDescInput}
                onChange={(e) => setTicketDescInput(e.target.value)}
                placeholder="شرح دقیق درخواست، شماره شاسی یا تعداد ناوگان مورد نظر..."
                className="w-full rounded-lg border border-slate-300 p-3 text-xs text-slate-900"
              />
              <button
                type="submit"
                disabled={actionBusy}
                className="w-full rounded-lg bg-teal-700 py-2.5 text-xs font-bold text-white hover:bg-teal-600 disabled:opacity-50"
              >
                ثبت رسمی تیکت در ارس‌ب دیزل
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2">
              <h4 className="text-xs font-bold text-slate-900">
                فهرست تیکت‌های من ({tickets.length})
              </h4>
              {tickets.map((tk) => (
                <button
                  key={tk.id}
                  type="button"
                  onClick={() => setSelectedTicketId(tk.id)}
                  className={`w-full rounded-lg border p-3 text-right transition ${
                    selectedTicket?.id === tk.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] opacity-80">
                    <span className="font-mono font-bold">{tk.ticketCode}</span>
                    <span>{tk.status}</span>
                  </div>
                  <div className="mt-1 text-xs font-bold">{tk.title}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Ticket Detail & Public Timeline */}
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            {selectedTicket ? (
              <>
                <div className="border-b border-slate-200 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-md bg-teal-50 px-2.5 py-1 font-mono text-xs font-bold text-teal-800 border border-teal-200">
                      {selectedTicket.ticketCode}
                    </span>
                    <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800">
                      وضعیت: {selectedTicket.status} | اولویت: {selectedTicket.priority}
                    </span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-slate-900">
                    {selectedTicket.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    {selectedTicket.description}
                  </p>
                  <div className="mt-2 text-[11px] text-slate-500">
                    واحد رسیدگی‌کننده: {selectedTicket.assigneeName}
                  </div>
                </div>

                {/* Public Timeline (Internal operator notes are stripped by backend) */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-800">
                    تاریخچه رسیدگی و مکاتبات رسمی پرونده:
                  </h4>
                  {selectedTicket.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-bold text-slate-800">{ev.actorName}</span>
                        <span>{new Date(ev.createdAt).toLocaleString('fa-IR')}</span>
                      </div>
                      <p className="mt-1 text-slate-700">
                        {ev.commentBody || `رویداد: ${ev.eventType}`}
                      </p>
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => void handleReplyTicket(e)}
                  className="border-t border-slate-200 pt-4 space-y-2"
                >
                  <label
                    htmlFor="portal-ticket-reply-input"
                    className="block text-xs font-bold text-slate-800"
                  >
                    ارسال توضیحات تکمیلی یا پاسخ به کارشناس (در صورت بسته‌بودن تیکت، مجدداً بازگشایی می‌شود):
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="portal-ticket-reply-input"
                      type="text"
                      value={ticketReplyInput}
                      onChange={(e) => setTicketReplyInput(e.target.value)}
                      placeholder="پیام یا شماره شاسی تکمیلی خود را بنویسید..."
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy || !ticketReplyInput.trim()}
                      className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      ارسال پاسخ تیکت
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <p className="text-xs text-slate-500">تیکتی انتخاب نشده است.</p>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: NOTIFICATIONS (`notifications`) */}
      {/* ===================================================================== */}
      {activeNav === 'notifications' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">مرکز اعلان‌های مشتری</h3>
              <p className="text-xs text-slate-500">
                اطلاع‌رسانی لحظه‌ای درباره پاسخ کارشناسان، تغییر وضعیت تیکت‌ها و ارجاع گفتگوها
              </p>
            </div>
            {unreadNotificationsCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkNotificationsRead('all')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                علامت‌گذاری همه به‌عنوان خوانده‌شده
              </button>
            )}
          </div>

          {notifications.length === 0 ? (
            <p className="text-xs text-slate-500">اعلانی برای حساب شما ثبت نشده است.</p>
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`flex items-start justify-between gap-4 rounded-xl border p-4 ${
                    n.isRead
                      ? 'border-slate-200 bg-white'
                      : 'border-teal-300 bg-teal-50/40'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      {!n.isRead && (
                        <span className="h-2 w-2 rounded-full bg-teal-600" />
                      )}
                      <span className="text-xs font-bold text-slate-900">{n.title}</span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(n.createdAt).toLocaleString('fa-IR')}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{n.body}</p>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => void handleMarkNotificationsRead(n.id)}
                      className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      خوانده شد
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 7: MY PROFILE & CONSENT SETTINGS (`profile`) */}
      {/* ===================================================================== */}
      {activeNav === 'profile' && overview && (
        <form
          onSubmit={(e) => void handleSaveProfile(e)}
          className="grid grid-cols-1 gap-6 lg:grid-cols-2"
        >
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              مشخصات هویتی و سازمانی مشتری
            </h3>
            <div>
              <label
                htmlFor="portal-profile-fullname"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                نام و نام خانوادگی
              </label>
              <input
                id="portal-profile-fullname"
                type="text"
                value={profileFullName}
                onChange={(e) => setProfileFullName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label
                htmlFor="portal-profile-company"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                نام شرکت / باربری / ناوگان
              </label>
              <input
                id="portal-profile-company"
                type="text"
                value={profileCompanyName}
                onChange={(e) => setProfileCompanyName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label
                htmlFor="portal-profile-phone"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                شماره تلفن همراه
              </label>
              <input
                id="portal-profile-phone"
                type="tel"
                dir="ltr"
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              تنظیمات اطلاع‌رسانی و رضایت‌نامه حریم خصوصی (AI & Voice Consent)
            </h3>

            <div className="space-y-2.5 text-xs">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifInApp}
                  onChange={(e) => setNotifInApp(e.target.checked)}
                />
                <span>دریافت اعلان‌های درون‌برنامه‌ای پرتال</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifSms}
                  onChange={(e) => setNotifSms(e.target.checked)}
                />
                <span>اطلاع‌رسانی پیامکی تغییر وضعیت تیکت‌ها</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifEmail}
                  onChange={(e) => setNotifEmail(e.target.checked)}
                />
                <span>ارسال رونوشت پاسخ‌های رسمی به ایمیل</span>
              </label>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-2.5 text-xs">
              <div className="font-bold text-slate-800">حریم خصوصی هوش مصنوعی:</div>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentAiChat}
                  onChange={(e) => setConsentAiChat(e.target.checked)}
                />
                <span>ذخیره تاریخچه گفتگوهای متنی هوشمند برای پیگیری بعدی</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentVoice}
                  onChange={(e) => setConsentVoice(e.target.checked)}
                />
                <span>ذخیره رونوشت متنی تماس‌های صوتی در پرونده مشتری</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentMarketing}
                  onChange={(e) => setConsentMarketing(e.target.checked)}
                />
                <span>دریافت اطلاعیه بخشنامه‌های فروش اقساطی جدید ارس‌ب دیزل</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={actionBusy}
              className="w-full rounded-xl bg-slate-900 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              ذخیره تغییرات پروفایل و حریم خصوصی
            </button>
          </div>
        </form>
      )}

      {/* Security Boundary Footer */}
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-100 p-3.5 text-[11px] text-slate-600 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-teal-700" />
          <span>
            تضمین ایزولاسیون پرتال مشتریان: تمام درخواست‌ها به{' '}
            <code dir="ltr">customer_id</code> اختصاصی شما محدود بوده و یادداشت‌های داخلی اپراتورها در سطح سرور حذف می‌شوند.
          </span>
        </div>
        <span dir="ltr" className="font-mono text-slate-500">
          /api/v1/portal/* • RLS Enforced
        </span>
      </div>
    </div>
  );
}
