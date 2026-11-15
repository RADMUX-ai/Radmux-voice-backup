import type { ReactNode } from 'react';
import type { IdentityMeSuccessPayload } from '../../auth/identity-bootstrap.ts';

export function AccessPendingBanner(props: {
  authInitialized: boolean;
  firebaseUserEmail: string | null;
  firebaseUserUid: string | null;
  meSnapshot: IdentityMeSuccessPayload | null;
  handshakeLoading: boolean;
  onNavigateToIdentity: () => void;
  onSignOut: () => void;
}) {
  const {
    authInitialized,
    firebaseUserEmail,
    firebaseUserUid,
    meSnapshot,
    handshakeLoading,
    onNavigateToIdentity,
    onSignOut,
  } = props;

  const hasActiveMembership =
    Boolean(meSnapshot?.activeTenant) || (meSnapshot?.memberships.length ?? 0) > 0;

  if (hasActiveMembership) {
    return null;
  }

  return (
    <section
      aria-label="وضعیت دسترسی و عضویت مستأجر"
      data-testid="access-pending-banner"
      className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span className="font-semibold text-slate-900">
            {!authInitialized
              ? 'در حال بررسی نشست احراز هویت...'
              : !firebaseUserUid
                ? 'نشست احراز هویت فعال نیست (نیازمند ورود اپراتور)'
                : handshakeLoading
                  ? 'در حال اجرای هندشیک ۵ مرحله‌ای هویت و استعلام عضویت...'
                  : 'حساب کاربری احراز هویت شده · در انتظار تخصیص عضویت مستأجر (Access Pending)'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            منبع حقیقت: <bdi dir="ltr">GET /api/v1/identity/me</bdi>
          </span>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-4xl">
          {!firebaseUserUid ? (
            <>
              مطابق معماری امنیتی <bdi dir="ltr">ADR-0005</bdi>، داده‌های عملیاتی مستأجر تنها پس از
              احراز هویت واقعی <bdi dir="ltr">Firebase Authentication</bdi> و تأیید عضویت فعال در{' '}
              <bdi dir="ltr">Supabase PostgreSQL</bdi> بارگذاری می‌شوند. هیچ نقش یا دسترسی فرضی در
              فرانت‌اند جعل نمی‌شود.
            </>
          ) : (
            <>
              کاربر{' '}
              <code dir="ltr" className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                {firebaseUserEmail ?? firebaseUserUid}
              </code>{' '}
              با موفقیت وارد شده است؛ اما در حال حاضر هیچ رکورد عضویت فعالی (
              <code dir="ltr" className="font-mono text-xs">
                memberships: 0
              </code>
              ) در جدول <code dir="ltr">public.memberships</code> برای این حساب ثبت نشده است. تا زمان
              تخصیص رسمی نقش توسط مالک مستأجر، دسترسی به داده‌های واقعی مسدود (Fail-Closed) است.
            </>
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onNavigateToIdentity}
          className="px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {firebaseUserUid ? 'مشاهده وضعیت هندشیک و عضویت' : 'ورود به حساب کاربری'}
        </button>
        {firebaseUserUid ? (
          <button
            type="button"
            onClick={onSignOut}
            className="px-3 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            خروج ایمن از نشست
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function SampleDataModeControlBar(props: {
  isDevRuntime: boolean;
  demoFixturesEnabled: boolean;
  onToggleDemoFixtures: (enabled: boolean) => void;
}) {
  const { isDevRuntime, demoFixturesEnabled, onToggleDemoFixtures } = props;

  if (!isDevRuntime) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="کنترل داده نمونه محیط توسعه"
      data-testid="dev-fixture-control-bar"
      className={`border rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs ${
        demoFixturesEnabled
          ? 'bg-amber-50/90 border-amber-300 text-amber-950'
          : 'bg-slate-100/80 border-slate-200 text-slate-700'
      }`}
    >
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">
            {demoFixturesEnabled
              ? 'حالت نمایش فعلی: داده‌های نمونه توسعه (DEV Sample Fixtures — مستند به پیکره آراسب دیزل)'
              : 'حالت نمایش فعلی: داده واقعی سرور (Live Verified Mode — بدون داده ساختگی)'}
          </span>
          <span aria-hidden="true">·</span>
          <span>صرفاً فعال در محیط توسعه (<bdi dir="ltr">import.meta.env.DEV</bdi>)</span>
        </div>
        <p className="text-slate-600">
          {demoFixturesEnabled
            ? 'تمام آمارها، گفتگوها، تیکت‌ها و پرونده‌های نمایش‌داده‌شده صرفاً نمونه توسعه برای بازبینی رابط کاربری هستند و هیچ‌گونه مجوز، عضویت مستأجر یا عملیات نوشتن در دیتابیس ایجاد نمی‌کنند.'
            : 'در حالت واقعی، به دلیل عدم وجود عضویت فعال در دیتابیس و آماده نبودن APIهای دامنه فاز ۱+، وضعیت‌های خالی (Empty) و در انتظار دسترسی (Access Pending) واقعی نمایش داده می‌شوند.'}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-md w-full sm:w-auto sm:shrink-0">
        <button
          type="button"
          data-testid="mode-live-verified-btn"
          onClick={() => onToggleDemoFixtures(false)}
          className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer text-center ${
            !demoFixturesEnabled
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          حالت واقعی (Live Empty)
        </button>
        <button
          type="button"
          data-testid="mode-dev-fixtures-btn"
          onClick={() => onToggleDemoFixtures(true)}
          className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer text-center ${
            demoFixturesEnabled
              ? 'bg-amber-900 text-white'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          پیش‌نمایش نمونه توسعه (Sample Data)
        </button>
      </div>
    </div>
  );
}

export function EmptyWorkspaceState(props: {
  titleFa: string;
  descriptionFa: string;
  apiEndpointHint?: string;
  isDevRuntime?: boolean;
  onEnableSampleFixtures?: () => void;
  secondaryAction?: ReactNode;
  primaryActionLabelFa?: string;
  onPrimaryAction?: () => void;
  secondaryActionLabelFa?: string;
  onSecondaryAction?: () => void;
}) {
  const {
    titleFa,
    descriptionFa,
    apiEndpointHint,
    isDevRuntime,
    onEnableSampleFixtures,
    secondaryAction,
    primaryActionLabelFa,
    onPrimaryAction,
    secondaryActionLabelFa,
    onSecondaryAction,
  } = props;

  return (
    <div
      data-testid="empty-workspace-state"
      className="bg-white border border-slate-200 rounded-lg p-8 sm:p-10 text-center max-w-3xl mx-auto my-4 space-y-4"
    >
      <div className="space-y-1.5">
        {apiEndpointHint ? (
          <p className="text-xs font-mono text-slate-500" dir="ltr">
            API CONTRACT BOUNDARY · {apiEndpointHint}
          </p>
        ) : null}
        <h3 className="text-base sm:text-lg font-semibold text-slate-900">{titleFa}</h3>
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-xl mx-auto">
          {descriptionFa}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        {isDevRuntime && onEnableSampleFixtures ? (
          <button
            type="button"
            data-testid="enable-sample-fixtures-cta"
            onClick={onEnableSampleFixtures}
            className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            بارگذاری داده‌های نمونه توسعه (DEV Sample Fixtures)
          </button>
        ) : null}
        {primaryActionLabelFa && onPrimaryAction ? (
          <button
            type="button"
            onClick={onPrimaryAction}
            className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {primaryActionLabelFa}
          </button>
        ) : null}
        {secondaryActionLabelFa && onSecondaryAction ? (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {secondaryActionLabelFa}
          </button>
        ) : null}
        {secondaryAction}
      </div>
    </div>
  );
}

export function ApiContractPendingBanner(props: {
  endpoint: string;
  explanationFa?: string;
  actionLabelFa?: string;
  onDismiss?: () => void;
}) {
  const { endpoint, explanationFa, actionLabelFa, onDismiss } = props;
  const resolvedExplanation =
    explanationFa ??
    (actionLabelFa
      ? `عملیات «${actionLabelFa}» نیازمند استقرار و اتصال مسیر سرورلس در فاز بعدی بک‌اند است و هیچ تغییر کاذبی در کلاینت ذخیره نمی‌شود.`
      : 'این عملیات در انتظار پیاده‌سازی مسیر سرورلس بک‌اند است.');
  return (
    <div
      role="status"
      data-testid="api-contract-pending-banner"
      className="bg-amber-50 border border-amber-300 rounded-md p-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">عملیات در انتظار اتصال به API سرور (Backend Pending)</span>
          <span aria-hidden="true">·</span>
          <code dir="ltr" className="font-mono bg-white/80 px-1.5 py-0.5 rounded">
            {endpoint}
          </code>
        </div>
        <p className="text-amber-900 leading-relaxed">{resolvedExplanation}</p>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="px-3 py-1.5 text-xs font-medium rounded border border-amber-300 bg-white text-amber-950 hover:bg-amber-100 cursor-pointer shrink-0"
        >
          متوجه شدم
        </button>
      ) : null}
    </div>
  );
}
