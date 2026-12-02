import { useState } from 'react';
import { CheckCircle2, Clock3, ShieldCheck, ShieldX, Sparkles } from 'lucide-react';
import type { V1CustomerPortalMemoryDto } from '../../lib/api/v1-client.ts';

const TYPE_LABELS: Record<V1CustomerPortalMemoryDto['memoryType'], string> = {
  fact: 'اطلاعات ثبت‌شده',
  preference: 'ترجیحات شما',
  intent: 'نیاز یا درخواست',
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'نامشخص'
    : new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(date);
}

export function CustomerMemoriesPanel(props: {
  readonly memories: readonly V1CustomerPortalMemoryDto[];
  readonly loading: boolean;
  readonly onConfirm: (memoryId: string) => Promise<void>;
  readonly onRevoke: (memoryId: string) => Promise<void>;
}) {
  const { memories, loading, onConfirm, onRevoke } = props;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handleAction = async (memoryId: string, action: 'confirm' | 'revoke') => {
    setBusyId(memoryId);
    setMessage(null);
    try {
      if (action === 'confirm') await onConfirm(memoryId);
      else await onRevoke(memoryId);
      setMessage(
        action === 'confirm'
          ? 'تأیید شما با موفقیت ثبت شد.'
          : 'تأیید این مورد لغو شد و دیگر در حافظه فعال دستیار استفاده نمی‌شود.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'ثبت درخواست انجام نشد. دوباره تلاش کنید.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="portal-customer-memories-section"
      className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      <header className="pb-5 border-b border-slate-200 space-y-2">
        <div className="flex items-center gap-2 text-[#0F766E]">
          <ShieldCheck className="w-5 h-5" />
          <span className="text-xs font-semibold">کنترل اطلاعات شخصی شما</span>
        </div>
        <h1 className="text-xl font-bold text-slate-900">حافظه و اطلاعات مورد تأیید شما</h1>
        <p className="text-sm text-slate-600 leading-7">
          موارد زیر برای شخصی‌سازی پاسخ‌های دستیار پیشنهاد شده‌اند. فقط مواردی که خودتان تأیید کنید
          و همچنان معتبر باشند، می‌توانند در پاسخ‌های بعدی استفاده شوند. هر زمان بخواهید می‌توانید
          تأیید خود را لغو کنید.
        </p>
      </header>

      {message ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
        >
          {message}
        </div>
      ) : null}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          در حال دریافت اطلاعات حافظه...
        </div>
      ) : memories.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
          <Sparkles className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-bold text-slate-800">هنوز موردی برای تأیید وجود ندارد</h2>
          <p className="text-xs leading-6 text-slate-500 max-w-lg mx-auto">
            وقتی اطلاعات مجاز و مرتبطی برای بهبود پشتیبانی ثبت شود، پیش از استفاده در پاسخ‌های
            شخصی‌سازی‌شده در همین بخش به شما نمایش داده خواهد شد.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {memories.map((memory) => {
            const expired = Boolean(memory.expiresAt && Date.parse(memory.expiresAt) <= Date.now());
            const active = memory.approvalState === 'approved' && memory.isActive && !expired;
            const customerConfirmed = active && memory.verificationStatus === 'customer_confirmed';
            const awaitingCustomer = active && memory.verificationStatus === 'staff_verified';
            const canConfirm =
              awaitingCustomer ||
              memory.approvalState === 'revoked' ||
              (memory.approvalState === 'approved' && expired);
            const canRevoke = active;
            const busy = busyId === memory.id;
            return (
              <article
                key={memory.id}
                data-testid={`portal-memory-${memory.id}`}
                className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700">
                    {TYPE_LABELS[memory.memoryType]}
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                    {customerConfirmed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Clock3 className="w-3.5 h-3.5" />
                    )}
                    {customerConfirmed
                      ? 'تأییدشده توسط شما'
                      : awaitingCustomer
                        ? 'کارشناس تأیید کرده؛ منتظر تأیید شما'
                        : memory.approvalState === 'revoked'
                          ? 'تأیید قبلی لغو شده'
                          : expired
                            ? 'اعتبار این تأیید پایان یافته'
                            : 'در انتظار بررسی کارشناس'}
                  </div>
                </div>

                <p className="text-sm leading-7 text-slate-900 whitespace-pre-wrap">{memory.content}</p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                  <span>ثبت: {formatDate(memory.createdAt)}</span>
                  {memory.expiresAt ? <span>انقضا: {formatDate(memory.expiresAt)}</span> : null}
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {canConfirm ? (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleAction(memory.id, 'confirm')}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#0F766E] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#115E59] disabled:opacity-50"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {busy ? 'در حال ثبت...' : 'تأیید و اجازه استفاده'}
                    </button>
                  ) : null}
                  {canRevoke ? (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleAction(memory.id, 'revoke')}
                      className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <ShieldX className="w-4 h-4" />
                      {busy ? 'در حال ثبت...' : 'لغو تأیید'}
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
