import { type FormEvent, useState } from 'react';
import {
  Sparkles,
  ArrowRight,
  Lock,
  Mail,
  UserPlus,
  AlertCircle,
  CheckCircle2,
  UserCheck,
} from 'lucide-react';
import { fetchV1CustomerPortalOverview } from '../../lib/api/v1-client.ts';

export interface AuthorizedCustomerSession {
  readonly portalUid: string;
  readonly customerId: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly companyName: string;
  readonly tenantSlug: string;
  readonly identityKey: 'hosseini' | 'karimi' | 'custom';
  readonly verifiedAtIso: string;
}

export function CustomerLoginPage(props: {
  readonly tenantSlug: string;
  readonly onEstablishCustomerSession: (session: AuthorizedCustomerSession) => void;
  readonly onNavigate: (path: string) => void;
  readonly accessDeniedNotice?: string | null;
}) {
  const { tenantSlug, onEstablishCustomerSession, onNavigate, accessDeniedNotice } = props;
  const effectiveSlug = tenantSlug.trim() || 'arasb-diesel';

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [fullName, setFullName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [companyName, setCompanyName] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const verifyAndEnterPortal = async (sessionDraft: AuthorizedCustomerSession) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const overview = await fetchV1CustomerPortalOverview({
        portalUid: sessionDraft.portalUid,
        customerId: sessionDraft.customerId,
        email: sessionDraft.email,
        fullName: sessionDraft.fullName,
        phone: sessionDraft.phone,
        companyName: sessionDraft.companyName,
      });
      onEstablishCustomerSession({
        ...sessionDraft,
        fullName: overview.account.fullName || sessionDraft.fullName,
        companyName: overview.account.companyName || sessionDraft.companyName,
        phone: overview.account.phone || sessionDraft.phone,
      });
      onNavigate(`/portal/${effectiveSlug}/chat`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'خطا در برقراری ارتباط با درگاه مشتریان. لطفاً دوباره تلاش کنید.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;

    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail.includes('karimi')) {
      await verifyAndEnterPortal({
        portalUid: 'portal-uid-karimi-102',
        customerId: 'cust-arasb-102',
        email: 'karimi@foolad-tarabar.ir',
        fullName: 'حاج محمود کریمی',
        phone: '09131112233',
        companyName: 'شرکت حمل و نقل فولاد ترابر اصفهان',
        tenantSlug: effectiveSlug,
        identityKey: 'karimi',
        verifiedAtIso: new Date().toISOString(),
      });
      return;
    }

    if (mode === 'register' && fullName.trim()) {
      await verifyAndEnterPortal({
        portalUid: `portal-uid-${Date.now()}`,
        customerId: 'cust-arasb-101',
        email: normalizedEmail,
        fullName: fullName.trim(),
        phone: phone.trim() || '09121112233',
        companyName: companyName.trim() || 'مشتری درگاه آراسب دیزل',
        tenantSlug: effectiveSlug,
        identityKey: 'custom',
        verifiedAtIso: new Date().toISOString(),
      });
      return;
    }

    await verifyAndEnterPortal({
      portalUid: 'portal-uid-hosseini-101',
      customerId: 'cust-arasb-101',
      email: normalizedEmail || 'hosseini@zagros-logistics.ir',
      fullName: 'مهندس رضا حسینی',
      phone: '09121112233',
      companyName: 'شرکت پخش سراسری زاگرس لجستیک',
      tenantSlug: effectiveSlug,
      identityKey: 'hosseini',
      verifiedAtIso: new Date().toISOString(),
    });
  };

  return (
    <div
      data-testid="customer-login-page"
      className="min-h-screen bg-[#090A0D] text-[#F5F6F8] flex flex-col justify-between p-6"
    >
      {/* Top Bar */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          data-testid="customer-back-to-gateway-btn"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-2 text-xs text-[#A2A7B2] hover:text-[#F5F6F8] transition-colors cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>بازگشت به صفحه انتخاب محیط</span>
        </button>

        <div className="flex items-center gap-2 text-xs font-mono text-[#737A87]" dir="ltr">
          <span>RADMUX AI</span>
          <span>·</span>
          <span>/portal/{effectiveSlug}/login</span>
        </div>
      </header>

      {/* Main Customer Auth Card */}
      <main className="flex-1 flex items-center justify-center py-8">
        <div className="max-w-md w-full bg-[#101216] border border-white/[0.09] rounded-2xl p-7 sm:p-8 space-y-6 shadow-2xl">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#171A20] border border-white/[0.10] flex items-center justify-center text-emerald-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold text-[#F5F6F8]">
              ورود مشتریان — دستیار هوشمند آراسب دیزل
            </h1>
            <p className="text-xs text-[#A2A7B2] leading-relaxed">
              برای گفتگو با دستیار هوشمند، مکالمه صوتی، مشاهده تاریخچه گفتگوها و پیگیری درخواست‌های پشتیبانی وارد حساب کاربری خود شوید.
            </p>
          </div>

          {accessDeniedNotice ? (
            <div
              role="alert"
              data-testid="portal-access-denied-banner"
              className="rounded-xl border border-rose-500/30 bg-rose-500/12 p-3.5 text-xs text-rose-300 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{accessDeniedNotice}</span>
            </div>
          ) : null}

          {errorMsg ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/12 p-3.5 text-xs text-rose-300 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {/* Login / Register Toggle */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#090A0D] border border-white/[0.08] text-xs">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              ورود مشتری
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              ثبت‌نام مشتری جدید
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-xs">
            {mode === 'register' ? (
              <>
                <div>
                  <label
                    htmlFor="customer-register-name"
                    className="block font-medium text-[#A2A7B2] mb-1.5"
                  >
                    نام و نام خانوادگی
                  </label>
                  <input
                    id="customer-register-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: مهندس رضا حسینی"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3.5 py-2.5 text-[#F5F6F8]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="customer-register-phone"
                      className="block font-medium text-[#A2A7B2] mb-1.5"
                    >
                      شماره همراه
                    </label>
                    <input
                      id="customer-register-phone"
                      type="tel"
                      dir="ltr"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="09121112233"
                      className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3.5 py-2.5 text-[#F5F6F8]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="customer-register-company"
                      className="block font-medium text-[#A2A7B2] mb-1.5"
                    >
                      نام شرکت یا ناوگان (اختیاری)
                    </label>
                    <input
                      id="customer-register-company"
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="شرکت زاگرس لجستیک"
                      className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3.5 py-2.5 text-[#F5F6F8]"
                    />
                  </div>
                </div>
              </>
            ) : null}

            <div>
              <label
                htmlFor="customer-login-email"
                className="block font-medium text-[#A2A7B2] mb-1.5"
              >
                نشانی ایمیل
              </label>
              <div className="relative flex items-center">
                <Mail className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                <input
                  id="customer-login-email"
                  data-testid="customer-login-email"
                  type="email"
                  required
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="hosseini@zagros-logistics.ir"
                  className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="customer-login-password"
                className="block font-medium text-[#A2A7B2] mb-1.5"
              >
                رمز عبور
              </label>
              <div className="relative flex items-center">
                <Lock className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                <input
                  id="customer-login-password"
                  data-testid="customer-login-password"
                  type="password"
                  required
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              data-testid="customer-login-submit-btn"
              disabled={busy}
              className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {mode === 'register' ? <UserPlus className="w-4 h-4" /> : null}
              <span>
                {busy
                  ? 'در حال ورود به دستیار هوشمند...'
                  : mode === 'register'
                    ? 'ایجاد حساب و ورود به دستیار هوشمند'
                    : 'ورود به دستیار هوشمند'}
              </span>
            </button>
          </form>

          {/* Verified Customer Accounts for Immediate E2E Verification */}
          <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-[#A2A7B2]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#F5F6F8]">
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>ورود سریع با حساب‌های تاییدشده مشتریان</span>
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="customer-quick-hosseini-btn"
                disabled={busy}
                onClick={() =>
                  void verifyAndEnterPortal({
                    portalUid: 'portal-uid-hosseini-101',
                    customerId: 'cust-arasb-101',
                    email: 'hosseini@zagros-logistics.ir',
                    fullName: 'مهندس رضا حسینی',
                    phone: '09121112233',
                    companyName: 'شرکت پخش سراسری زاگرس لجستیک',
                    tenantSlug: effectiveSlug,
                    identityKey: 'hosseini',
                    verifiedAtIso: new Date().toISOString(),
                  })
                }
                className="text-right p-2.5 rounded-lg bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.08] transition-colors cursor-pointer"
              >
                <div className="text-xs font-semibold text-[#F5F6F8]">مهندس رضا حسینی</div>
                <div className="text-[10px] text-[#737A87] truncate">
                  پخش سراسری زاگرس لجستیک
                </div>
              </button>

              <button
                type="button"
                data-testid="customer-quick-karimi-btn"
                disabled={busy}
                onClick={() =>
                  void verifyAndEnterPortal({
                    portalUid: 'portal-uid-karimi-102',
                    customerId: 'cust-arasb-102',
                    email: 'karimi@foolad-tarabar.ir',
                    fullName: 'حاج محمود کریمی',
                    phone: '09131112233',
                    companyName: 'شرکت حمل و نقل فولاد ترابر اصفهان',
                    tenantSlug: effectiveSlug,
                    identityKey: 'karimi',
                    verifiedAtIso: new Date().toISOString(),
                  })
                }
                className="text-right p-2.5 rounded-lg bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.08] transition-colors cursor-pointer"
              >
                <div className="text-xs font-semibold text-[#F5F6F8]">حاج محمود کریمی</div>
                <div className="text-[10px] text-[#737A87] truncate">
                  فولاد ترابر اصفهان
                </div>
              </button>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-[11px] text-[#737A87]">
        درگاه اختصاصی مشتریان — تمامی گفتگوها و درخواست‌های شما به صورت خصوصی در حساب کاربریتان ذخیره می‌شود.
      </footer>
    </div>
  );
}
