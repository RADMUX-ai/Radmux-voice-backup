import { useMemo, useState } from 'react';
import type { CustomerLifecycleStatus, OperatorNavKey } from '../../types/workspace.ts';
import { SAMPLE_CUSTOMERS } from '../fixtures/arasb-sample-data.ts';
import { filterCustomers } from '../../utils/workspace-domain.ts';
import {
  ApiContractPendingBanner,
  EmptyWorkspaceState,
} from '../../components/feedback/WorkspaceStates.tsx';

export function CustomersCrmSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
}) {
  const { demoFixturesEnabled, isDevRuntime, onEnableSampleFixtures, onNavigate } = props;

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lifecycleFilter, setLifecycleFilter] = useState<CustomerLifecycleStatus | 'all'>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    SAMPLE_CUSTOMERS[0]?.id ?? '',
  );
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);

  const filteredCustomers = useMemo(
    () =>
      demoFixturesEnabled
        ? filterCustomers(SAMPLE_CUSTOMERS, {
            searchQuery,
            lifecycle: lifecycleFilter,
            tag: 'all',
          })
        : [],
    [demoFixturesEnabled, searchQuery, lifecycleFilter],
  );

  const activeCustomer = useMemo(
    () =>
      filteredCustomers.find((c) => c.id === selectedCustomerId) ??
      filteredCustomers[0] ??
      null,
    [filteredCustomers, selectedCustomerId],
  );

  if (!demoFixturesEnabled) {
    return (
      <div className="space-y-5">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            مدیریت ارتباط با مشتریان و ناوگان (<bdi dir="ltr">Customer CRM Workspace</bdi>)
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            پروفایل خریداران خودروهای تجاری، حافظه ساختاریافته مشتری، تاریخچه تعاملات و تفکیک یادداشت‌های محرمانه
          </p>
        </div>

        <EmptyWorkspaceState
          titleFa="فهرست مشتریان در حالت واقعی خالی است"
          descriptionFa="واکشی پرونده مشتریان نیازمند استقرار مسیر GET /api/v1/customers و عضویت فعال مستأجر با مجوز customers.read است. برای بررسی ساختار پرونده مشتریان ناوگانی آراسب دیزل در محیط توسعه، پیش‌نمایش نمونه را فعال کنید."
          apiEndpointHint="GET /api/v1/customers"
          isDevRuntime={isDevRuntime}
          onEnableSampleFixtures={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="customers-crm-section">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            پرونده مشتریان و خریداران سازمانی (CRM)
          </h2>
          <p className="text-xs text-slate-600">
            تفکیک کامل اطلاعات قابل مشاهده برای مشتری از یادداشت‌های داخلی اپراتور و حافظه‌های تاییدنشده AI
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            setPendingNotice(
              'ایجاد پرونده مشتری جدید نیازمند مسیر سرورلس POST /api/v1/customers با اعتبارسنجی مجوز customers.write است.',
            )
          }
          className="px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer self-start whitespace-nowrap shrink-0"
        >
          ثبت پرونده مشتری جدید (Pending API)
        </button>
      </div>

      {pendingNotice ? (
        <ApiContractPendingBanner
          endpoint="POST /api/v1/customers"
          explanationFa={pendingNotice}
          onDismiss={() => setPendingNotice(null)}
        />
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Customer Directory Column */}
        <section
          aria-label="فهرست مشتریان"
          className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden"
        >
          <div className="p-3.5 border-b border-slate-200 space-y-2.5 bg-slate-50/60">
            <label htmlFor="crm-search-input" className="sr-only">
              جستجوی مشتری
            </label>
            <input
              id="crm-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجوی نام، شرکت، شهر، شماره تماس..."
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
            <div>
              <label htmlFor="crm-lifecycle-select" className="block text-[11px] text-slate-500 mb-0.5">
                چرخه عمر مشتری (Lifecycle)
              </label>
              <select
                id="crm-lifecycle-select"
                value={lifecycleFilter}
                onChange={(e) =>
                  setLifecycleFilter(e.target.value as CustomerLifecycleStatus | 'all')
                }
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
              >
                <option value="all">همه وضعیت‌ها</option>
                <option value="fleet_account">مشتری ناوگانی (Fleet Account)</option>
                <option value="active_buyer">خریدار فعال (Active Buyer)</option>
                <option value="after_sales">خدمات پس از فروش (After-Sales)</option>
                <option value="lead">سرنخ فروش (Lead)</option>
              </select>
            </div>
          </div>

          <ul className="divide-y divide-slate-200">
            {filteredCustomers.map((cust) => {
              const isSelected = activeCustomer?.id === cust.id;
              return (
                <li key={cust.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedCustomerId(cust.id)}
                    className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1 ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'bg-white hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold">{cust.fullNameFa}</span>
                      <code
                        dir="ltr"
                        className={`font-mono text-[11px] ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {cust.code}
                      </code>
                    </div>
                    <p className={`text-xs ${isSelected ? 'text-slate-200' : 'text-slate-700'}`}>
                      {cust.organizationFa} · {cust.cityFa}
                    </p>
                    <div
                      className={`flex items-center gap-2 text-[11px] pt-1 tabular-nums ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      <span>{cust.totalConversations} گفتگو</span>
                      <span aria-hidden="true">·</span>
                      <span>{cust.openTicketsCount} تیکت باز</span>
                      <span aria-hidden="true">·</span>
                      <span>آخرین تعامل: {cust.lastInteractionFa}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Customer Detail Column */}
        <section
          aria-label="جزئیات پرونده مشتری"
          className="lg:col-span-8 space-y-4"
        >
          {activeCustomer ? (
            <>
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <code dir="ltr" className="font-mono font-semibold text-slate-800">
                        {activeCustomer.code}
                      </code>
                      <span aria-hidden="true">·</span>
                      <span>شهر: {activeCustomer.cityFa}</span>
                      <span aria-hidden="true">·</span>
                      <span>مسئول پرونده: {activeCustomer.assignedOwnerFa}</span>
                    </div>
                    <h3 className="text-base sm:text-lg font-bold text-slate-900 mt-1">
                      {activeCustomer.fullNameFa} — {activeCustomer.organizationFa}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('conversations')}
                      className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      مشاهده گفتگوها
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('tickets')}
                      className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      تیکت‌های مشتری
                    </button>
                  </div>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <dt className="text-slate-500">شماره تماس مستقیم</dt>
                    <dd dir="ltr" className="font-mono font-semibold text-slate-900 text-right mt-0.5">
                      {activeCustomer.phone}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">پست الکترونیک</dt>
                    <dd dir="ltr" className="font-mono font-semibold text-slate-900 text-right mt-0.5">
                      {activeCustomer.email}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">محصولات مورد تقاضا</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {activeCustomer.interestedProductsFa.join(' ، ')}
                    </dd>
                  </div>
                </dl>

                <div className="pt-3 border-t border-slate-200 space-y-1">
                  <h4 className="text-xs font-semibold text-slate-900">
                    خلاصه عمومی پرونده (Public Customer Context)
                  </h4>
                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {activeCustomer.publicSummaryFa}
                  </p>
                </div>
              </div>

              {/* Customer Memory Policy (Section 10 of 07_AI_KNOWLEDGE_AND_GUARDRAILS) */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    حافظه ساختاریافته مشتری (<bdi dir="ltr">Customer Memory Policy</bdi>)
                  </h4>
                  <p className="text-xs text-slate-500">
                    حقایق استنتاج‌شده توسط هوش مصنوعی تا زمان تایید انسانی در وضعیت{' '}
                    <code dir="ltr">unverified</code> باقی می‌مانند و به صورت خودکار ترفیع نمی‌یابند.
                  </p>
                </div>

                {activeCustomer.memories.length === 0 ? (
                  <p className="text-xs text-slate-500">هیچ رکورد حافظه‌ای برای این مشتری ثبت نشده است.</p>
                ) : (
                  <ul className="divide-y divide-slate-200 text-xs">
                    {activeCustomer.memories.map((mem) => (
                      <li key={mem.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="font-semibold text-slate-900">
                            {mem.labelFa}: <span className="font-normal text-slate-700">{mem.valueFa}</span>
                          </p>
                          <p className="text-slate-500">منبع: {mem.provenance}</p>
                        </div>
                        <span
                          dir="ltr"
                          className={`font-mono text-[11px] font-semibold shrink-0 ${
                            mem.verificationStatus === 'verified'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {mem.verificationStatus.toUpperCase()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Separated Internal Operator Notes vs Timeline */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-amber-50/70 border border-amber-300 rounded-lg p-4 space-y-3">
                  <h4 className="text-xs sm:text-sm font-bold text-amber-950">
                    یادداشت‌های محرمانه اپراتور (فقط کارکنان مجاز — غیرقابل مشاهده برای مشتری)
                  </h4>
                  {activeCustomer.internalOperatorNotesFa.length === 0 ? (
                    <p className="text-xs text-amber-900">یادداشت داخلی ثبت نشده است.</p>
                  ) : (
                    <ul className="space-y-2 text-xs text-amber-950">
                      {activeCustomer.internalOperatorNotesFa.map((note) => (
                        <li key={note.id} className="bg-white/90 border border-amber-200 rounded p-2.5 space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-amber-800">
                            <span className="font-semibold">{note.authorFa}</span>
                            <span>{note.createdAtFa}</span>
                          </div>
                          <p className="leading-relaxed">{note.bodyFa}</p>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="space-y-2 pt-2 border-t border-amber-200">
                    <label htmlFor="crm-note-input" className="sr-only">
                      افزودن یادداشت داخلی جدید
                    </label>
                    <input
                      id="crm-note-input"
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="ثبت یادداشت داخلی جدید..."
                      className="w-full rounded border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPendingNotice(
                          `ذخیره یادداشت داخلی نیازمند مسیر POST /api/v1/customers/${activeCustomer.id}/notes است.`,
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium rounded bg-amber-900 text-white hover:bg-amber-800 cursor-pointer"
                    >
                      ثبت یادداشت محرمانه (Pending API)
                    </button>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                    خط زمانی فعالیت‌ها (Customer Timeline)
                  </h4>
                  <ul className="divide-y divide-slate-200 text-xs">
                    {activeCustomer.timeline.map((ev) => (
                      <li key={ev.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{ev.titleFa}</span>
                          <span className="text-[11px] text-slate-500 tabular-nums">{ev.timestampFa}</span>
                        </div>
                        <p className="text-slate-600 leading-relaxed">{ev.summaryFa}</p>
                        <div className="text-[11px] text-slate-500">
                          ثبت‌کننده: {ev.actorFa} ·{' '}
                          {ev.isInternalOnly ? 'سطح دسترسی: داخلی اپراتور' : 'سطح دسترسی: عمومی پرونده'}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
