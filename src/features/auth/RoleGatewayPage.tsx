import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Building2,
  Sparkles,
  ShieldCheck,
  MessageSquare,
  Mic,
  BookOpen,
  Phone,
  Clock,
} from 'lucide-react';
import {
  classifyPublicTenantBrandingFailure,
  fetchPublicTenantBranding,
  PublicTenantBrandingError,
  type PublicTenantBrandingErrorKind,
  type V1PublicTenantBrandingDto,
} from '../../lib/api/v1-client.ts';

export function RoleGatewayPage(props: {
  readonly tenantSlug: string;
  readonly onNavigate: (path: string) => void;
  readonly onSelectTenantSlug?: (slug: string) => void;
}) {
  const { tenantSlug, onNavigate, onSelectTenantSlug } = props;
  const effectiveSlug = tenantSlug.trim() || 'arasb-diesel';
  const [slugInput, setSlugInput] = useState<string>(effectiveSlug);
  const [branding, setBranding] = useState<V1PublicTenantBrandingDto | null>(null);
  const [brandingStatus, setBrandingStatus] = useState<{
    readonly kind: PublicTenantBrandingErrorKind;
    readonly messageFa: string;
    readonly safeErrorCode: string | null;
    readonly apiOrigin: string;
    readonly correlationId: string;
  } | null>(null);

  useEffect(() => {
    setSlugInput(effectiveSlug);
    let active = true;
    void fetchPublicTenantBranding({ slug: effectiveSlug })
      .then((res) => {
        if (!active) return;
        setBranding(res);
        setBrandingStatus(null);
      })
      .catch((err) => {
        if (!active) return;
        setBranding(null);
        const classified =
          err instanceof PublicTenantBrandingError
            ? err
            : classifyPublicTenantBrandingFailure({ rawError: err });
        setBrandingStatus({
          kind: classified.kind,
          messageFa: classified.userMessageFa,
          safeErrorCode: classified.safeErrorCode,
          apiOrigin: classified.apiOrigin,
          correlationId: classified.correlationId,
        });
      });
    return () => {
      active = false;
    };
  }, [effectiveSlug]);

  const handleSlugSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = slugInput.trim().toLowerCase();
    if (!cleaned) return;
    onSelectTenantSlug?.(cleaned);
  };

  const tenantDisplayName = branding?.displayNameFa || effectiveSlug;

  return (
    <div
      data-testid="role-gateway-page"
      className="min-h-screen bg-[#0B0E14] text-[#F5F6F8] flex flex-col justify-between relative overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-48 left-1/2 -translate-x-1/2 w-[840px] h-[340px] rounded-full bg-[#3B82F6]/[0.08] blur-[120px]"
      />

      <header className="relative z-10 max-w-6xl w-full mx-auto px-6 py-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#171B24] border border-white/[0.12] flex items-center justify-center font-mono font-bold text-sm text-[#F5F6F8] shrink-0">
            R
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-[#F5F6F8] whitespace-nowrap">
              RADMUX AI
            </div>
            <div className="text-[11px] text-[#8B92A0]">{tenantDisplayName}</div>
          </div>
        </div>

        <form onSubmit={handleSlugSubmit} className="flex items-center gap-2 text-xs">
          <label htmlFor="gateway-tenant-slug" className="text-[#A2A7B2] whitespace-nowrap">
            انتخاب سازمان
          </label>
          <input
            id="gateway-tenant-slug"
            data-testid="gateway-tenant-slug-input"
            type="text"
            dir="ltr"
            value={slugInput}
            onChange={(e) => setSlugInput(e.target.value)}
            aria-label="شناسه سازمان"
            className="w-36 rounded-lg border border-white/[0.12] bg-[#12161F] px-2.5 py-1.5 text-xs font-mono text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg bg-[#1A202C] hover:bg-[#232B3A] border border-white/[0.12] text-xs font-medium text-[#F5F6F8] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            اعمال
          </button>
        </form>
      </header>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-8">
        <div className="max-w-5xl w-full mx-auto space-y-10">
          <div className="text-center space-y-3 max-w-2xl mx-auto">
            <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F5F6F8] leading-tight text-balance">
              پلتفرم یکپارچه پشتیبانی و فروش هوشمند {tenantDisplayName}
            </h1>

            <p className="text-sm sm:text-base text-[#A2A7B2] leading-relaxed">
              محیط اختصاصی تیم‌های کسب‌وکار و درگاه خدمات مشتریان به صورت مستقل و ایمن از یکدیگر جدا شده‌اند.
            </p>

            {brandingStatus ? (
              <div
                role="status"
                data-testid="gateway-branding-status"
                data-status-kind={brandingStatus.kind}
                data-error-code={brandingStatus.safeErrorCode ?? ''}
                data-api-origin={brandingStatus.apiOrigin}
                data-correlation-id={brandingStatus.correlationId}
                className={`inline-flex items-center justify-center rounded-xl border px-4 py-2 text-xs leading-relaxed ${
                  brandingStatus.kind === 'backend_unconfigured'
                    ? 'border-white/[0.12] bg-[#12161F] text-[#CBD5E1]'
                    : 'border-amber-500/25 bg-amber-500/10 text-amber-200'
                }`}
              >
                {brandingStatus.messageFa}
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {/* Application A — Business Admin & Operator Workspace (Dark Executive Card) */}
            <section
              data-testid="gateway-business-card"
              className="group bg-[#12161F] hover:bg-[#161B26] border border-white/[0.10] hover:border-[#3B82F6]/40 rounded-2xl p-7 sm:p-8 flex flex-col justify-between transition-all duration-200 shadow-lg"
            >
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-[#1C2333] border border-[#3B82F6]/30 flex items-center justify-center text-[#60A5FA]">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium text-[#8B92A0]">
                    محیط مدیریت و عملیات
                  </span>
                </div>

                <div className="space-y-2.5">
                  <h2 className="text-lg sm:text-xl font-bold text-[#F5F6F8]">
                    پنل مدیران و کارشناسان کسب‌وکار
                  </h2>
                  <p className="text-xs sm:text-sm text-[#A2A7B2] leading-relaxed">
                    مدیریت صندوق گفتگوها، پرونده مشتریان (CRM)، تیکت‌های پشتیبانی، پایگاه دانش، تنظیمات دستیار هوشمند و کانال‌های ارتباطی.
                  </p>
                </div>

                <div className="pt-3 border-t border-white/[0.08] grid grid-cols-2 gap-3 text-xs text-[#A2A7B2]">
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                    <span>پایگاه دانش و کنترل AI</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                    <span>صندوق گفتگو، CRM و تیکت</span>
                  </span>
                </div>
              </div>

              <div className="pt-8">
                <button
                  type="button"
                  data-testid="gateway-business-login-btn"
                  onClick={() => onNavigate('/admin/login')}
                  className="w-full min-h-[44px] inline-flex items-center justify-between px-5 py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>ورود به پنل کسب‌وکار</span>
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                </button>
              </div>
            </section>

            {/* Application B — Customer Portal (Warm Light Welcoming Card) */}
            <section
              data-testid="gateway-customer-card"
              className="group bg-[#F8FAFC] hover:bg-white text-[#0F172A] border border-slate-200 hover:border-teal-500/50 rounded-2xl p-7 sm:p-8 flex flex-col justify-between transition-all duration-200 shadow-lg"
            >
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium text-teal-700">
                    درگاه خدمات مشتریان
                  </span>
                </div>

                <div className="space-y-2.5">
                  <h2 className="text-lg sm:text-xl font-bold text-[#0F172A]">
                    پرتال اختصاصی مشتریان
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    پاسخگویی سریع و مستند با دستیار هوشمند، مکالمه صوتی، پیگیری لحظه‌ای درخواست‌های پشتیبانی و مدیریت سوابق شخصی.
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-3 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span>پشتیبانی هوشمند ۲۴ ساعته</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Mic className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span>تماس صوتی و پیگیری تیکت</span>
                  </span>
                </div>
              </div>

              <div className="pt-8">
                <button
                  type="button"
                  data-testid="gateway-customer-login-btn"
                  onClick={() => onNavigate(`/portal/${effectiveSlug}/login`)}
                  className="w-full min-h-[44px] inline-flex items-center justify-between px-5 py-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>ورود به پرتال مشتریان</span>
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>

      <footer className="relative z-10 max-w-6xl w-full mx-auto px-6 py-5 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#8B92A0]">
        <span>RADMUX AI — تفکیک کامل و ایمن محیط کارفرما و درگاه مشتریان</span>
        <div className="flex flex-wrap items-center gap-4">
          {branding?.supportPhone ? (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Phone className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span dir="ltr">{branding.supportPhone}</span>
            </span>
          ) : null}
          {branding?.workingHoursFa ? (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>{branding.workingHoursFa}</span>
            </span>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
