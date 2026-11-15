import { type FormEvent, useState } from 'react';

interface CustomerPortalViewProps {
  onSwitchToOperatorWorkspace: () => void;
}

type PortalTab = 'chat' | 'voice' | 'ticket_status' | 'callback';

const QUICK_TOPICS_FA: readonly { id: string; labelFa: string; answerFa: string }[] = [
  {
    id: 'topic-services',
    labelFa: 'حوزه‌های فعالیت و خدمات آراسب دیزل چیست؟',
    answerFa:
      'گروه خودرویی آراسب دیزل (تأسیس ۱۳۸۸) در ۵ حوزه اصلی خدمات ارائه می‌دهد: ۱) فروش خودروهای تجاری (کشنده، کامیون، کامیونت)، ۲) تأمین و فروش قطعات اصلی، ۳) خدمات پس از فروش و گارانتی، ۴) مشاوره و کارشناسی خودروهای کارکرده، و ۵) لیزینگ و تأمین مالی.',
  },
  {
    id: 'topic-circulars',
    labelFa: 'استعلام قیمت روز و شرایط بخشنامه‌های فروش و اقساط',
    answerFa:
      'با توجه به به‌روزرسانی دوره‌ای بخشنامه‌های فروش (کامیونت کاما ۶ تن، کشنده شایان و محصولات سایپا دیزل) و لزوم بررسی دقیق شرایط پیش‌پرداخت و چک‌ها، قیمت قطعی صرفاً پس از ثبت درخواست شما توسط کارشناس واحد فروش تجاری اعلام می‌گردد.',
  },
  {
    id: 'topic-parts',
    labelFa: 'نحوه استعلام موجودی قطعات اصلی و نوبت‌دهی تعمیرگاه',
    answerFa:
      'برای استعلام دقیق قطعات یدکی اصلی، لطفاً شماره شاسی (VIN) یا کد فنی قطعه را در بخش ثبت درخواست وارد نمایید تا کارشناسان واحد قطعات موجودی و قیمت روز انبار را به شما اعلام کنند.',
  },
];

export function CustomerPortalView({
  onSwitchToOperatorWorkspace,
}: CustomerPortalViewProps) {
  const [activeTab, setActiveTab] = useState<PortalTab>('chat');
  const [selectedTopicId, setSelectedTopicId] = useState<string>(QUICK_TOPICS_FA[0].id);
  const [customerMessageInput, setCustomerMessageInput] = useState<string>('');
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const [ticketTrackingCode, setTicketTrackingCode] = useState<string>('');
  const [ticketPhoneLast4, setTicketPhoneLast4] = useState<string>('');
  const [ticketLookupMessage, setTicketLookupMessage] = useState<string | null>(null);

  const [callbackName, setCallbackName] = useState<string>('');
  const [callbackPhone, setCallbackPhone] = useState<string>('');
  const [callbackVehicle, setCallbackVehicle] = useState<string>('کامیونت کاما ۶ تن');
  const [callbackSubmittedNotice, setCallbackSubmittedNotice] = useState<string | null>(
    null,
  );

  const selectedTopic =
    QUICK_TOPICS_FA.find((t) => t.id === selectedTopicId) ?? QUICK_TOPICS_FA[0];

  const handleChatSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!customerMessageInput.trim()) return;
    setChatNotice(
      'مسیر سرورلس ارسال پیام عمومی مشتری (POST /api/v1/public/conversations) در فاز بعدی بک‌اند متصل می‌شود. پیام شما به صورت آزمایشی دررابط ثبت نشد تا هیچ داده کاذبی ایجاد نگردد.',
    );
  };

  const handleTicketLookup = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!ticketTrackingCode.trim()) return;
    setTicketLookupMessage(
      `استعلام زنده وضعیت تیکت «${ticketTrackingCode.trim()}» نیازمند فعال‌سازی مسیر عمومی GET /api/v1/public/tickets/status در بک‌اند است. یادداشت‌های داخلی اپراتورها در این درگاه مطلقاً غیرقابل مشاهده هستند.`,
    );
  };

  const handleCallbackSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!callbackName.trim() || !callbackPhone.trim()) return;
    setCallbackSubmittedNotice(
      'ثبت مستقیم درخواست تماس با کارشناس فروش نیازمند اتصال مسیر سرورلس POST /api/v1/public/leads است. در این مرحله هیچ رکورد ساختگی ذخیره نشد.',
    );
  };

  return (
    <div
      data-testid="customer-portal-view"
      className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      {/* Customer Portal Brand Card */}
      <div className="bg-slate-900 text-white rounded-xl p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/80 border border-emerald-700/70 px-2.5 py-1 rounded-md">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              پاسخگویی هوشمند برخط + کارشناسان فروش تجاری
            </span>
            <h2 className="text-lg sm:text-xl font-bold mt-2">
              درگاه ارتباط با مشتریان گروه خودرویی آراسب دیزل
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
              پاسخگویی سریع درباره خودروهای تجاری، بخشنامه‌های فروش و لیزینگ، قطعات اصلی و خدمات پس از فروش
            </p>
          </div>

          <button
            type="button"
            onClick={onSwitchToOperatorWorkspace}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer self-start sm:self-auto shrink-0"
          >
            بازگشت به کنسول اپراتور
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div
          role="tablist"
          aria-label="خدمات درگاه مشتری"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => setActiveTab('chat')}
            className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-white text-slate-900'
                : 'bg-slate-800/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            گفتگوی متنی هوشمند
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'voice'}
            onClick={() => setActiveTab('voice')}
            className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'voice'
                ? 'bg-white text-slate-900'
                : 'bg-slate-800/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            تماس صوتی تحت وب
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ticket_status'}
            onClick={() => setActiveTab('ticket_status')}
            className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'ticket_status'
                ? 'bg-white text-slate-900'
                : 'bg-slate-800/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            پیگیری کد درخواست
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'callback'}
            onClick={() => setActiveTab('callback')}
            className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'callback'
                ? 'bg-white text-slate-900'
                : 'bg-slate-800/80 text-slate-200 hover:bg-slate-800'
            }`}
          >
            درخواست تماس کارشناس
          </button>
        </div>
      </div>

      {/* Tab 1: Text Chat & Verified FAQ */}
      {activeTab === 'chat' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="space-y-2">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              پاسخ‌های سریع مبتنی بر اسناد رسمی آراسب دیزل
            </h3>
            <p className="text-xs text-slate-600">
              یک موضوع را انتخاب کنید یا سوال خود را در کادر پایین بنویسید:
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {QUICK_TOPICS_FA.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => setSelectedTopicId(topic.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    selectedTopic.id === topic.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {topic.labelFa}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2 text-xs sm:text-sm">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">پاسخ دستیار آراسب دیزل:</span>
              <span className="text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                اطلاعات رسمی تاییدشده
              </span>
            </div>
            <p className="text-slate-700 leading-relaxed">{selectedTopic.answerFa}</p>
          </div>

          {chatNotice ? (
            <div
              role="status"
              className="p-3.5 rounded-md border border-amber-300 bg-amber-50 text-xs text-amber-950 leading-relaxed"
            >
              {chatNotice}
            </div>
          ) : null}

          <form onSubmit={handleChatSubmit} className="space-y-3 pt-2 border-t border-slate-200">
            <label
              htmlFor="customer-chat-input"
              className="block text-xs font-semibold text-slate-800"
            >
              سوال یا درخواست خود را بنویسید:
            </label>
            <textarea
              id="customer-chat-input"
              rows={3}
              value={customerMessageInput}
              onChange={(e) => setCustomerMessageInput(e.target.value)}
              placeholder="مثلاً: شرایط اقساط کامیونت کاما ۶ تن خوابدار چگونه است؟"
              className="w-full rounded-lg border border-slate-300 bg-white p-3 text-xs sm:text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                لطفاً از ارسال رمز کارت بانکی یا اطلاعات محرمانه در چت خودداری فرمایید.
              </span>
              <button
                type="submit"
                className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
              >
                ارسال پیام به پشتیبانی
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Tab 2: Customer Voice Support Entry */}
      {activeTab === 'voice' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              گفتگوی صوتی هوشمند با پشتیبانی آراسب دیزل
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              امکان پرسش صوتی درباره محصولات و بخشنامه‌ها و انتقال مستقیم به کارشناس فروش در صورت نیاز به پیش‌فاکتور رسمی.
            </p>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-2">
            <p className="font-semibold text-slate-900">وضعیت فعلی سرویس تماس صوتی تحت وب:</p>
            <p className="leading-relaxed">
              درگاه صوتی مشتری در حال حاضر در مرحله آماده‌سازی توکن نشست سرورلس (
              <code dir="ltr">/api/v1/voice/sessions</code>) قرار دارد. شما می‌توانید از طریق تب «درخواست تماس کارشناس» شماره تماس خود را ثبت نمایید.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('callback')}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
            >
              ثبت درخواست تماس تلفنی کارشناس فروش
            </button>
          </div>
        </div>
      ) : null}

      {/* Tab 3: Customer Own Ticket Lookup */}
      {activeTab === 'ticket_status' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              پیگیری وضعیت درخواست یا تیکت ثبت‌شده
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              کد رهگیری تیکت و ۴ رقم پایانی شماره همراه خود را وارد نمایید:
            </p>
          </div>

          {ticketLookupMessage ? (
            <div
              role="status"
              className="p-3.5 rounded-md border border-amber-300 bg-amber-50 text-xs text-amber-950 leading-relaxed"
            >
              {ticketLookupMessage}
            </div>
          ) : null}

          <form onSubmit={handleTicketLookup} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label
                htmlFor="portal-ticket-code"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                کد رهگیری درخواست
              </label>
              <input
                id="portal-ticket-code"
                type="text"
                dir="ltr"
                value={ticketTrackingCode}
                onChange={(e) => setTicketTrackingCode(e.target.value)}
                placeholder="TCK-1405-882"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="portal-phone-last4"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                ۴ رقم آخر شماره موبایل
              </label>
              <input
                id="portal-phone-last4"
                type="text"
                dir="ltr"
                maxLength={4}
                value={ticketPhoneLast4}
                onChange={(e) => setTicketPhoneLast4(e.target.value)}
                placeholder="4419"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
            >
              بررسی وضعیت درخواست
            </button>
          </form>
        </div>
      ) : null}

      {/* Tab 4: Human Specialist Callback Request */}
      {activeTab === 'callback' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              درخواست مشاوره تلفنی با کارشناس فروش یا قطعات
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              جهت دریافت پیش‌فاکتور رسمی، شرایط لیزینگ ناوگان یا استعلام قطعات اصلی، مشخصات خود را ثبت فرمایید:
            </p>
          </div>

          {callbackSubmittedNotice ? (
            <div
              role="status"
              className="p-3.5 rounded-md border border-amber-300 bg-amber-50 text-xs text-amber-950 leading-relaxed"
            >
              {callbackSubmittedNotice}
            </div>
          ) : null}

          <form onSubmit={handleCallbackSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label
                htmlFor="callback-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نام و نام خانوادگی / شرکت
              </label>
              <input
                id="callback-name"
                type="text"
                value={callbackName}
                onChange={(e) => setCallbackName(e.target.value)}
                placeholder="مثلاً: شرکت حمل‌ونقل پویا"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="callback-phone"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                شماره تماس
              </label>
              <input
                id="callback-phone"
                type="tel"
                dir="ltr"
                value={callbackPhone}
                onChange={(e) => setCallbackPhone(e.target.value)}
                placeholder="0912..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="callback-vehicle"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                محصول یا خدمت مورد نظر
              </label>
              <select
                id="callback-vehicle"
                value={callbackVehicle}
                onChange={(e) => setCallbackVehicle(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="کامیونت کاما ۶ تن">کامیونت کاما ۶ تن (بخشنامه KAM-064)</option>
                <option value="کشنده شایان">کشنده شایان (بخشنامه SHA-061)</option>
                <option value="محصولات سایپا دیزل">محصولات سایپا دیزل (بخشنامه SAI-081)</option>
                <option value="قطعات اصلی و خدمات پس از فروش">قطعات اصلی و خدمات پس از فروش</option>
              </select>
            </div>

            <div className="sm:col-span-3 pt-1 flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
              >
                ثبت درخواست تماس کارشناس
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Privacy & Security Isolation Notice */}
      <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-100 text-[11px] text-slate-600 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <span>
          این درگاه مخصوص مشتریان است و به صورت کامل از یادداشت‌های داخلی اپراتورها، تنظیمات مستأجر و داده‌های سایر مشتریان ایزوله شده است.
        </span>
        <span dir="ltr" className="font-mono text-slate-500 shrink-0">
          Customer Portal Boundary
        </span>
      </div>
    </div>
  );
}
