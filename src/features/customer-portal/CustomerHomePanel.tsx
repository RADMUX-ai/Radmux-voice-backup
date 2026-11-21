import {
  ArrowLeft,
  Bell,
  Clock,
  MessageSquare,
  Mic,
  Phone,
  Plus,
  Sparkles,
  TicketCheck,
} from 'lucide-react';
import type {
  V1ConversationServerDto,
  V1NotificationDto,
  V1TicketServerDto,
} from '../../lib/api/v1-client.ts';

export function CustomerHomePanel(props: {
  readonly customerName: string;
  readonly tenantBrandName: string;
  readonly tenantWorkingHours: string;
  readonly tenantSupportPhone: string;
  readonly conversations: readonly V1ConversationServerDto[];
  readonly tickets: readonly V1TicketServerDto[];
  readonly notifications: readonly V1NotificationDto[];
  readonly onStartNewChat: () => void;
  readonly onOpenVoice: () => void;
  readonly onOpenNewTicket: () => void;
  readonly onOpenConversation: (conversationId: string) => void;
  readonly onOpenTickets: () => void;
  readonly onOpenNotifications: () => void;
}) {
  const {
    customerName,
    tenantBrandName,
    tenantWorkingHours,
    tenantSupportPhone,
    conversations,
    tickets,
    notifications,
    onStartNewChat,
    onOpenVoice,
    onOpenNewTicket,
    onOpenConversation,
    onOpenTickets,
    onOpenNotifications,
  } = props;

  const openTicketsCount = tickets.filter(
    (t) => t.status !== 'resolved' && t.status !== 'closed',
  ).length;
  const unreadNotifsCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div
      data-testid="portal-home-section"
      className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      {/* Welcoming Hero Banner */}
      <section className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-teal-700">
              <Sparkles className="w-4 h-4" />
              <span>پرتال خدمات مشتریان {tenantBrandName}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-snug">
              خوش آمدید، {customerName}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              تمامی گفتگوهای هوشمند، تماس‌های صوتی و درخواست‌های پشتیبانی شما در این فضا به صورت خصوصی و پیوسته نگهداری می‌شوند.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              data-testid="portal-home-start-chat-btn"
              onClick={onStartNewChat}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer shadow-sm"
            >
              <Sparkles className="w-4 h-4" />
              <span>گفتگوی جدید با دستیار</span>
            </button>
            <button
              type="button"
              data-testid="portal-home-open-ticket-btn"
              onClick={onOpenNewTicket}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4 text-teal-700" />
              <span>ثبت تیکت پشتیبانی</span>
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="mt-6 pt-5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={onStartNewChat}
            className="text-right rounded-xl bg-slate-50 hover:bg-teal-50/70 border border-slate-200/80 p-3.5 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500">گفتگوهای شما</div>
            <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
              {conversations.length}
            </div>
          </button>
          <button
            type="button"
            onClick={onOpenTickets}
            className="text-right rounded-xl bg-slate-50 hover:bg-teal-50/70 border border-slate-200/80 p-3.5 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500">تیکت‌های در جریان</div>
            <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
              {openTicketsCount}
            </div>
          </button>
          <button
            type="button"
            onClick={onOpenNotifications}
            className="text-right rounded-xl bg-slate-50 hover:bg-teal-50/70 border border-slate-200/80 p-3.5 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500">اعلان‌های خوانده‌نشده</div>
            <div className="mt-1 text-xl font-bold text-teal-700 tabular-nums">
              {unreadNotifsCount}
            </div>
          </button>
          <button
            type="button"
            onClick={onOpenVoice}
            className="text-right rounded-xl bg-teal-50 hover:bg-teal-100/70 border border-teal-200 p-3.5 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-teal-800">
              <span>مکالمه صوتی</span>
              <Mic className="w-3.5 h-3.5" />
            </div>
            <div className="mt-1 text-xs font-semibold text-teal-900">شروع تماس هوشمند</div>
          </button>
        </div>
      </section>

      {/* Two-Column Active Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Recent Conversations */}
        <section className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">آخرین گفتگوها</h2>
            </div>
            <button
              type="button"
              onClick={onStartNewChat}
              className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>ورود به چت</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          {conversations.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-800">هنوز گفتگویی شروع نکرده‌اید</p>
              <p className="text-xs text-slate-500">
                سؤال خود را از دستیار هوشمند بپرسید تا پاسخ مستند دریافت کنید.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {conversations.slice(0, 4).map((conv) => (
                <li key={conv.id}>
                  <button
                    type="button"
                    onClick={() => onOpenConversation(conv.id)}
                    className="w-full text-right px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {conv.subject}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {conv.lastMessagePreview}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] font-medium text-teal-700">
                      {conv.status === 'needs_human' ? 'در انتظار کارشناس' : 'فعال'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Recent Tickets */}
        <section className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TicketCheck className="w-4 h-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">تیکت‌های پشتیبانی</h2>
            </div>
            <button
              type="button"
              onClick={onOpenTickets}
              className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>مشاهده همه</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          {tickets.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-800">تیکت بازی وجود ندارد</p>
              <p className="text-xs text-slate-500">
                در صورت نیاز به پیگیری سفارش، پیش‌فاکتور یا گارانتی، تیکت جدید ثبت کنید.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {tickets.slice(0, 4).map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={onOpenTickets}
                    className="w-full text-right px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-slate-900 truncate">{t.title}</div>
                      <code dir="ltr" className="font-mono text-[11px] text-slate-500">
                        {t.ticketCode}
                      </code>
                    </div>
                    <span
                      className={`shrink-0 text-[11px] font-semibold ${
                        t.status === 'resolved' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {t.status === 'resolved' ? 'پاسخ داده شده' : 'در حال پیگیری'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Contact & Hours Strip */}
      <footer className="rounded-2xl bg-white border border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 shadow-sm">
        <div className="flex flex-wrap items-center gap-4">
          {tenantWorkingHours ? (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-teal-700" />
              <span>ساعات پاسخگویی: {tenantWorkingHours}</span>
            </span>
          ) : null}
          {tenantSupportPhone ? (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Phone className="w-4 h-4 text-teal-700" />
              <span dir="ltr">{tenantSupportPhone}</span>
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onOpenNotifications}
          className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:underline cursor-pointer"
        >
          <Bell className="w-3.5 h-3.5" />
          <span>مرکز اعلان‌ها ({unreadNotifsCount} جدید)</span>
        </button>
      </footer>
    </div>
  );
}
