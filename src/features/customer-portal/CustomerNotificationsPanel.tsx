import { useState } from 'react';
import { Bell, Check, CheckCheck, Clock } from 'lucide-react';
import type { V1NotificationDto } from '../../lib/api/v1-client.ts';

export function CustomerNotificationsPanel(props: {
  readonly notifications: readonly V1NotificationDto[];
  readonly onMarkRead: (id: string | 'all') => Promise<void>;
  readonly onOpenReference?: (notif: V1NotificationDto) => void;
}) {
  const { notifications, onMarkRead, onOpenReference } = props;
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const visibleItems =
    filter === 'unread' ? notifications.filter((n) => !n.isRead) : notifications;

  const handleMark = async (id: string | 'all') => {
    setBusyId(id);
    try {
      await onMarkRead(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid="portal-notifications-section"
      className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900">اعلان‌ها و بروزرسانی‌ها</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            پاسخ کارشناسان، تغییرات وضعیت تیکت‌ها و پیام‌های مهم حساب کاربری شما
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                filter === 'all' ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              همه ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                filter === 'unread'
                  ? 'bg-[#0F766E] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              خوانده‌نشده ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 ? (
            <button
              type="button"
              data-testid="portal-mark-all-notifications-read-btn"
              disabled={busyId === 'all'}
              onClick={() => void handleMark('all')}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-medium text-slate-800 cursor-pointer disabled:opacity-50"
            >
              <CheckCheck className="w-4 h-4 text-teal-700" />
              <span>خواندن همه</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-sm">
        {visibleItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Bell className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">
              {filter === 'unread' ? 'اعلان خوانده‌نشده‌ای وجود ندارد' : 'اعلانی ثبت نشده است'}
            </p>
            <p className="text-xs text-slate-500">
              هر زمان کارشناس به تیکت یا گفتگوی شما پاسخ دهد، در اینجا مطلع خواهید شد.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visibleItems.map((notif) => (
              <li
                key={notif.id}
                className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 transition-colors ${
                  notif.isRead ? 'bg-white' : 'bg-teal-50/45'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    {!notif.isRead ? (
                      <span className="w-2 h-2 rounded-full bg-[#0F766E] shrink-0" />
                    ) : null}
                    <h2 className="text-xs sm:text-sm font-bold text-slate-900">{notif.title}</h2>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{notif.body}</p>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums pt-0.5">
                    <Clock className="w-3 h-3" />
                    <span>{new Date(notif.createdAt).toLocaleString('fa-IR')}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onOpenReference && notif.referenceType ? (
                    <button
                      type="button"
                      onClick={() => onOpenReference(notif)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      مشاهده جزئیات
                    </button>
                  ) : null}
                  {!notif.isRead ? (
                    <button
                      type="button"
                      disabled={busyId === notif.id}
                      onClick={() => void handleMark(notif.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-teal-200 bg-white hover:bg-teal-50 text-xs font-medium text-teal-800 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>خوانده شد</span>
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
