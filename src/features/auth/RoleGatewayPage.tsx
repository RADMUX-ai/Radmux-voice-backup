import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Building2,
  Sparkles,
  ShieldCheck,
  MessageSquare,
  Mic,
  BookOpen,
} from 'lucide-react';
import {
  fetchPublicTenantBranding,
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
  const [brandingError, setBrandingError] = useState<string | null>(null);

  useEffect(() => {
    setSlugInput(effectiveSlug);
    let active = true;
    void fetchPublicTenantBranding({ slug: effectiveSlug })
      .then((res) => {
        if (!active) return;
        setBranding(res);
        setBrandingError(null);
      })
      .catch((err) => {
        if (!active) return;
        setBranding(null);
        setBrandingError(err instanceof Error ? err.message : 'سازمان یافت نشد');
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
      className="min-h-screen bg-[#090A0D] text-[#F5F6F8] flex flex-col justify-between relative overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[780px] h-[340px] rounded-full bg-[#3B82F6]/[0.07] blur-[110px]"
      />

      <header className="relative z-10 max-w-6xl w-full mx-auto px-6 py-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#171A20] border border-white/[0.12] flex items-center justify-center font-mono font-bold text-sm text-[#F5F6F8] shrink-0">
            R
          </div>
          <span className="text-sm font-semibold tracking-tight text-[#F5F6F8] whitespace-nowrap shrink-0">
            RADMUX AI
          </span>
        </div>

        <form onSubmit={handleSlugSubmit} className="flex items-center gap-2 text-xs">
          <label htmlFor="gateway-tenant-slug" className="text-[#A2A7B2] whitespace-nowrap">
            سازمان فعال: {tenantDisplayName}
          </label>
          <span aria-hidden="true" className="text-[#737A87]">
            ·
          </span>
          <input
            id="gateway-tenant-slug"
            data-testid="gateway-tenant-slug-input"
            type="text"
            dir="ltr"
            value={slugInput}
            onChange={(e) => setSlugInput(e.target.value)}
            aria-label="شناسه سازمان (Tenant Slug)"
            className="w-32 rounded-lg border border-white/[0.10] bg-[#101216] px-2.5 py-1 text-xs font-mono text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded-lg bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.10] text-xs text-[#F5F6F8] whitespace-nowrap shrink-0 cursor-pointer"
          >
            تغییر
          </button>
        </form>
      </header>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-10">
        <div className="max-w-4xl w-full mx-auto space-y-10">
          <div className="text-center space-y-3 max-w-2xl mx-auto">
            <div className="flex items-center justify-center gap-2 text-xs text-[#A2A7B2]">
              <span>RADMUX AI</span>
              <span aria-hidden="true">·</span>
              <span>سیستم عامل پشتیبانی و فروش</span>
              <span aria-hidden="true">·</span>
              <span>{tenantDisplayName}</span>
            </div>

            <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-[#F5F6F8] leading-tight text-balance">
              هوش مصنوعی، ارتباط بهتر با مشتریان
            </h1>

            <p className="text-sm sm:text-base text-[#A2A7B2] leading-relaxed">
              به محیط مناسب خود وارد شوید.
            </p>

            {brandingError ? (
              <p role="alert" className="text-xs text-amber-300">
                {brandingError}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            <section
              data-testid="gateway-business-card"
              className="group bg-[#101216] hover:bg-[#171A20] border border-white/[0.09] hover:border-white/[0.18] rounded-2xl p-7 sm:p-8 flex flex-col justify-between transition-colors duration-200"
            >
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-[#171A20] group-hover:bg-[#1D2128] border border-white/[0.09] flex items-center justify-center text-[#3B82F6] transition-colors">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-mono text-[#737A87]" dir="ltr">
                    /admin/login
                  </span>
                </div>

                <div className="space-y-2.5">
                  <h2 className="text-lg sm:text-xl font-semibold text-[#F5F6F8]">
                    ورود کارفرما و مدیران
                  </h2>
                  <p className="text-xs sm:text-sm text-[#A2A7B2] leading-relaxed">
                    مدیریت کسب‌وکار، تنظیم دستیار هوشمند، پایگاه دانش، مشتریان، گفتگوها و درخواست‌های پشتیبانی.
                  </p>
                </div>

                <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-2.5 text-[11px] text-[#737A87]">
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#A2A7B2]" />
                    <span>پایگاه دانش و اسناد</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#A2A7B2]" />
                    <span>صندوق گفتگو و تیکت‌ها</span>
                  </span>
                </div>
              </div>

              <div className="pt-7">
                <button
                  type="button"
                  data-testid="gateway-business-login-btn"
                  onClick={() => onNavigate('/admin/login')}
                  className="w-full inline-flex items-center justify-between px-5 py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>ورود به پنل مدیریت</span>
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                </button>
              </div>
            </section>

            <section
              data-testid="gateway-customer-card"
              className="group bg-[#101216] hover:bg-[#171A20] border border-white/[0.09] hover:border-white/[0.18] rounded-2xl p-7 sm:p-8 flex flex-col justify-between transition-colors duration-200"
            >
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-[#171A20] group-hover:bg-[#1D2128] border border-white/[0.09] flex items-center justify-center text-emerald-400 transition-colors">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-mono text-[#737A87]" dir="ltr">
                    /portal/{effectiveSlug}/login
                  </span>
                </div>

                <div className="space-y-2.5">
                  <h2 className="text-lg sm:text-xl font-semibold text-[#F5F6F8]">
                    ورود مشتریان
                  </h2>
                  <p className="text-xs sm:text-sm text-[#A2A7B2] leading-relaxed">
                    گفتگو با دستیار هوشمند، مکالمه صوتی، مشاهده تاریخچه و پیگیری درخواست‌های پشتیبانی.
                  </p>
                </div>

                <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-2.5 text-[11px] text-[#737A87]">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-[#A2A7B2]" />
                    <span>پاسخگویی مستند ۲۴ ساعته</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Mic className="w-3.5 h-3.5 text-[#A2A7B2]" />
                    <span>مکالمه صوتی و ارجاع به کارشناس</span>
                  </span>
                </div>
              </div>

              <div className="pt-7">
                <button
                  type="button"
                  data-testid="gateway-customer-login-btn"
                  onClick={() => onNavigate(`/portal/${effectiveSlug}/login`)}
                  className="w-full inline-flex items-center justify-between px-5 py-3 rounded-xl bg-[#1D2128] hover:bg-[#262B35] border border-white/[0.12] text-[#F5F6F8] text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>ورود به دستیار هوشمند</span>
                  <ArrowLeft className="w-4 h-4 text-[#A2A7B2] shrink-0" />
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>

      <footer className="relative z-10 max-w-6xl w-full mx-auto px-6 py-5 border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#737A87]">
        <span>RADMUX AI — معماری چندمستأجری ایمن با تفکیک کامل محیط کارفرما و مشتری</span>
        <span dir="ltr" className="font-mono text-[11px]">
          Tenant: {effectiveSlug}
        </span>
      </footer>
    </div>
  );
}
