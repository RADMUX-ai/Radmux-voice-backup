import type { ReactNode } from 'react';
import type { IdentityMeSuccessPayload } from '../../auth/identity-bootstrap.ts';
import { Inbox, AlertCircle, X } from 'lucide-react';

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
    firebaseUserUid,
    meSnapshot,
    handshakeLoading,
    onNavigateToIdentity,
    onSignOut,
  } = props;

  const hasActiveMembership =
    Boolean(meSnapshot?.activeTenant) || (meSnapshot?.memberships.length ?? 0) > 0;

  if (hasActiveMembership || !firebaseUserUid) {
    return null;
  }

  return (
    <section
      aria-label="وضعیت دسترسی و عضویت مستأجر"
      data-testid="access-pending-banner"
      className="rmx-surface rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 text-slate-600">
        <span className="font-semibold text-slate-900">
          {!authInitialized
            ? 'در حال بررسی نشست کاربری...'
            : handshakeLoading
              ? 'در حال همگام‌سازی دسترسی‌های محیط کار...'
              : 'حساب کاربری تایید شد · در انتظار تخصیص دسترسی محیط کار'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onNavigateToIdentity}
          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0066CC] text-white hover:bg-[#0052A3] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          مشاهده وضعیت حساب
        </button>
        <button
          type="button"
          onClick={onSignOut}
          className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          خروج از حساب
        </button>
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
      className="rmx-surface rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 text-slate-600">
        <span className="font-medium text-slate-900">
          {demoFixturesEnabled ? 'داده‌های نمونه فعال است' : 'حالت داده زنده سرور'}
        </span>
      </div>

      <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200/80 rounded-lg">
        <button
          type="button"
          data-testid="mode-live-verified-btn"
          onClick={() => onToggleDemoFixtures(false)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            !demoFixturesEnabled
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          داده زنده سرور
        </button>
        <button
          type="button"
          data-testid="mode-dev-fixtures-btn"
          onClick={() => onToggleDemoFixtures(true)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            demoFixturesEnabled
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          داده‌های نمونه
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
      className="rmx-surface rounded-xl p-10 text-center max-w-2xl mx-auto my-4 space-y-3"
    >
      <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
        <Inbox className="w-5 h-5" />
      </div>
      <div className="space-y-1.5">
        <h3 className="text-base font-semibold text-slate-900">{titleFa}</h3>
        <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-lg mx-auto">
          {descriptionFa}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
        {isDevRuntime && onEnableSampleFixtures ? (
          <button
            type="button"
            data-testid="enable-sample-fixtures-cta"
            onClick={onEnableSampleFixtures}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0066CC] text-white hover:bg-[#0052A3] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            بارگذاری داده‌های نمونه
          </button>
        ) : null}
        {primaryActionLabelFa && onPrimaryAction ? (
          <button
            type="button"
            onClick={onPrimaryAction}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0066CC] text-white hover:bg-[#0052A3] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {primaryActionLabelFa}
          </button>
        ) : null}
        {secondaryActionLabelFa && onSecondaryAction ? (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
  const { explanationFa, actionLabelFa, onDismiss } = props;
  const resolvedExplanation =
    explanationFa ??
    (actionLabelFa
      ? `عملیات «${actionLabelFa}» نیازمند تکمیل تنظیمات سرویس در محیط کاری است.`
      : 'درخواست شما ثبت شد و در صف پردازش قرار گرفت.');
  return (
    <div
      role="status"
      data-testid="api-contract-pending-banner"
      className="bg-amber-50/90 border border-amber-200/90 rounded-xl px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
        <p className="font-medium leading-relaxed">{resolvedExplanation}</p>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="بستن اعلان"
          className="p-1 rounded-md text-amber-700 hover:bg-amber-100/80 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : null}
    </div>
  );
}
