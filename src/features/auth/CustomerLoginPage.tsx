import { type FormEvent, useEffect, useState } from 'react';
import {
  Sparkles,
  ArrowRight,
  Lock,
  Mail,
  UserPlus,
  AlertCircle,
  KeyRound,
  ShieldCheck,
  Phone,
  Building2,
  User,
} from 'lucide-react';
import {
  associateV1CustomerPortalAccount,
  fetchPublicTenantBranding,
  fetchV1CustomerPortalOverview,
  updateV1CustomerPortalProfile,
  type V1PublicTenantBrandingDto,
} from '../../lib/api/v1-client.ts';
import {
  consumeGoogleRedirectResult,
  registerWithEmailPassword,
  sendPasswordReset,
  signInWithEmailPassword,
  signInWithGoogleWithRedirectFallback,
} from '../../lib/firebase/client.ts';

export interface AuthorizedCustomerSession {
  readonly idToken?: string | null;
  readonly portalUid: string;
  readonly customerId: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly companyName: string;
  readonly tenantSlug: string;
  readonly identityKey: 'firebase_google' | 'firebase_email' | 'sandbox_isolated' | 'custom';
  readonly verifiedAtIso: string;
}

async function computeIsolatedSandboxUid(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(`radmux-isolated-customer:${normalized}`);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(digest))
      .slice(0, 12)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `portal-user-${hex}`;
  }
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `portal-user-${(hash >>> 0).toString(16)}`;
}

export function CustomerLoginPage(props: {
  readonly tenantSlug: string;
  readonly onEstablishCustomerSession: (session: AuthorizedCustomerSession) => void;
  readonly onNavigate: (path: string) => void;
  readonly accessDeniedNotice?: string | null;
}) {
  const { tenantSlug, onEstablishCustomerSession, onNavigate, accessDeniedNotice } = props;
  const effectiveSlug = tenantSlug.trim() || 'arasb-diesel';

  const [branding, setBranding] = useState<V1PublicTenantBrandingDto | null>(null);
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [fullName, setFullName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [companyName, setCompanyName] = useState<string>('');
  const [claimToken, setClaimToken] = useState<string>('');
  const [showClaimInput, setShowClaimInput] = useState<boolean>(false);

  // Explicit default-false consents (never pre-checked)
  const [privacyConsent, setPrivacyConsent] = useState<boolean>(false);
  const [recordingConsent, setRecordingConsent] = useState<boolean>(false);
  const [aiConversationStorage, setAiConversationStorage] = useState<boolean>(false);

  const [busy, setBusy] = useState<boolean>(false);
  const [googleBusy, setGoogleBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPublicTenantBranding({ slug: effectiveSlug })
      .then((res) => {
        if (!active) return;
        setBranding(res);
        if (res.customerPortalRegistrationEnabled === false) {
          setShowClaimInput(true);
        }
      })
      .catch(() => {
        if (active) setBranding(null);
      });
    return () => {
      active = false;
    };
  }, [effectiveSlug]);

  const finalizeVerifiedPortalSession = async (params: {
    idToken?: string | null;
    portalUid?: string;
    email: string;
    fullName?: string;
    phone?: string;
    companyName?: string;
    claimToken?: string;
    identityKey: AuthorizedCustomerSession['identityKey'];
    applyConsents?: boolean;
  }) => {
    const trimmedClaim = params.claimToken?.trim() || undefined;
    const overview =
      params.fullName || params.phone || params.companyName || trimmedClaim
        ? await associateV1CustomerPortalAccount(
            {
              claimToken: trimmedClaim,
              fullName: params.fullName?.trim() || undefined,
              phone: params.phone?.trim() || undefined,
              companyName: params.companyName?.trim() || undefined,
            },
            {
              idToken: params.idToken,
              portalUid: params.portalUid,
              tenantSlug: effectiveSlug,
              claimToken: trimmedClaim,
              email: params.email,
              fullName: params.fullName,
              phone: params.phone,
              companyName: params.companyName,
            },
          )
        : await fetchV1CustomerPortalOverview({
            idToken: params.idToken,
            portalUid: params.portalUid,
            tenantSlug: effectiveSlug,
            email: params.email,
          });

    if (params.applyConsents) {
      await updateV1CustomerPortalProfile(
        {
          privacyConsent,
          recordingConsent,
          consentPreferences: {
            aiConversationStorage,
            voiceTranscriptStorage: recordingConsent,
          },
        },
        {
          idToken: params.idToken,
          portalUid: params.portalUid ?? overview.account.firebaseUid,
          tenantSlug: effectiveSlug,
          email: params.email,
        },
      ).catch(() => null);
    }

    onEstablishCustomerSession({
      idToken: params.idToken ?? null,
      portalUid: overview.account.firebaseUid,
      customerId: overview.account.customerId,
      email: overview.account.email || params.email,
      fullName: overview.account.fullName || params.fullName || 'مشتری درگاه آنلاین',
      phone: overview.account.phone || params.phone || '',
      companyName: overview.account.companyName || params.companyName || '',
      tenantSlug: effectiveSlug,
      identityKey: params.identityKey,
      verifiedAtIso: new Date().toISOString(),
    });
    onNavigate(`/portal/${effectiveSlug}/chat`);
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const redirectResult = await consumeGoogleRedirectResult();
        if (!active || !redirectResult) return;
        if (redirectResult.status === 'AUTHENTICATED' && redirectResult.user) {
          setGoogleBusy(true);
          setErrorMsg(null);
          const idToken = await redirectResult.user.getIdToken(true);
          await finalizeVerifiedPortalSession({
            idToken,
            email: redirectResult.user.email ?? '',
            fullName: redirectResult.user.displayName ?? undefined,
            identityKey: 'firebase_google',
          });
        } else if (redirectResult.status === 'ERROR' || redirectResult.status === 'BLOCKED') {
          setErrorMsg(redirectResult.messageFa);
        }
      } catch {
        // Ignore when no redirect is pending
      } finally {
        if (active) setGoogleBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleAuth = async () => {
    setGoogleBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const res = await signInWithGoogleWithRedirectFallback();
      if (res.status === 'REDIRECT_INITIATED') {
        setStatusNotice(res.messageFa);
        return;
      }
      if (res.status === 'AUTHENTICATED' && res.user) {
        const idToken = await res.user.getIdToken(true);
        await finalizeVerifiedPortalSession({
          idToken,
          email: res.user.email ?? '',
          fullName: fullName.trim() || res.user.displayName || undefined,
          phone: phone.trim() || undefined,
          companyName: companyName.trim() || undefined,
          claimToken: claimToken.trim() || undefined,
          identityKey: 'firebase_google',
        });
        return;
      }
      setErrorMsg(res.messageFa);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'خطا در احراز هویت با حساب Google. لطفاً دوباره تلاش کنید.',
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;

    if (mode === 'reset') {
      setBusy(true);
      setErrorMsg(null);
      setStatusNotice(null);
      try {
        const res = await sendPasswordReset(normalizedEmail);
        if (res.ok) {
          setStatusNotice(res.messageFa);
        } else {
          setErrorMsg(res.messageFa);
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!password) return;
    if (mode === 'register' && !fullName.trim()) {
      setErrorMsg('لطفاً نام و نام خانوادگی خود را برای ایجاد حساب وارد کنید.');
      return;
    }
    if (mode === 'register' && password.length < 6) {
      setErrorMsg('رمز عبور باید حداقل ۶ کاراکتر باشد.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);

    try {
      const firebaseAttempt =
        mode === 'register'
          ? await registerWithEmailPassword(normalizedEmail, password, fullName.trim())
          : await signInWithEmailPassword(normalizedEmail, password);

      if (firebaseAttempt.status === 'AUTHENTICATED' && firebaseAttempt.user) {
        const idToken = await firebaseAttempt.user.getIdToken(true);
        await finalizeVerifiedPortalSession({
          idToken,
          email: firebaseAttempt.user.email ?? normalizedEmail,
          fullName:
            mode === 'register'
              ? fullName.trim()
              : firebaseAttempt.user.displayName || undefined,
          phone: mode === 'register' ? phone.trim() : undefined,
          companyName: mode === 'register' ? companyName.trim() : undefined,
          claimToken: claimToken.trim() || undefined,
          identityKey: 'firebase_email',
          applyConsents: mode === 'register',
        });
        return;
      }

      if (
        import.meta.env.DEV &&
        import.meta.env.VITE_ENABLE_SANDBOX_HEADER !== 'false' &&
        (firebaseAttempt.code === 'PASSWORD_LOGIN_DISABLED' ||
          firebaseAttempt.code === 'auth/unauthorized-domain' ||
          firebaseAttempt.code === 'auth/network-request-failed')
      ) {
        const isolatedUid = await computeIsolatedSandboxUid(normalizedEmail);
        await finalizeVerifiedPortalSession({
          portalUid: isolatedUid,
          email: normalizedEmail,
          fullName:
            mode === 'register'
              ? fullName.trim()
              : normalizedEmail.split('@')[0] || 'مشتری درگاه آنلاین',
          phone: mode === 'register' ? phone.trim() : undefined,
          companyName: mode === 'register' ? companyName.trim() : undefined,
          claimToken: claimToken.trim() || undefined,
          identityKey: 'sandbox_isolated',
          applyConsents: mode === 'register',
        });
        return;
      }

      setErrorMsg(firebaseAttempt.messageFa);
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

  const tenantTitle = branding?.displayNameFa || effectiveSlug;

  return (
    <div
      data-testid="customer-login-page"
      className="rmx-customer-portal min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-between p-4 sm:p-6"
    >
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-3">
        <button
          type="button"
          data-testid="customer-back-to-gateway-btn"
          onClick={() => onNavigate('/')}
          className="min-h-[40px] inline-flex items-center gap-2 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
        >
          <ArrowRight className="w-4 h-4 shrink-0" />
          <span>بازگشت به صفحه اصلی</span>
        </button>

        <div className="flex items-center gap-2 text-xs font-semibold text-teal-800 shrink-0">
          <span>{tenantTitle}</span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center py-8">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="space-y-2">
            <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
              <Sparkles className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              {mode === 'register'
                ? `ایجاد حساب مشتری — ${tenantTitle}`
                : mode === 'reset'
                  ? `بازیابی رمز عبور — ${tenantTitle}`
                  : `پرتال مشتریان ${tenantTitle}`}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              برای گفتگو با دستیار هوشمند، تماس صوتی و پیگیری درخواست‌های پشتیبانی وارد حساب اختصاصی خود شوید.
            </p>
          </div>

          {accessDeniedNotice ? (
            <div
              role="alert"
              data-testid="portal-access-denied-banner"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{accessDeniedNotice}</span>
            </div>
          ) : null}

          {errorMsg ? (
            <div
              role="alert"
              data-testid="customer-auth-error-banner"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {branding && branding.customerPortalRegistrationEnabled === false ? (
            <div
              role="note"
              data-testid="customer-self-registration-disabled-banner"
              className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5"
            >
              <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                ثبت‌نام آزاد مشتریان برای «{tenantTitle}» در حال حاضر غیرفعال است. مشتریان دارای حساب قبلی می‌توانند وارد شوند و مشتریان جدید باید «کد دعوت یک‌بارمصرف CRM (Claim Token)» را وارد کنند.
              </span>
            </div>
          ) : null}

          {statusNotice ? (
            <div
              role="status"
              className="rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-xs text-teal-900 flex items-start gap-2.5"
            >
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-teal-700" />
              <span>{statusNotice}</span>
            </div>
          ) : null}

          <div className="space-y-3">
            <button
              type="button"
              data-testid="customer-google-auth-btn"
              disabled={busy || googleBusy}
              onClick={() => void handleGoogleAuth()}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2.5 shadow-xs"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.13-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              <span>
                {googleBusy ? 'در حال اتصال به Google...' : 'ادامه با Google'}
              </span>
            </button>

            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <div className="h-px flex-1 bg-slate-200" />
              <span>یا با ایمیل و رمز عبور</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs">
            <button
              type="button"
              data-testid="customer-mode-login-btn"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
                setStatusNotice(null);
              }}
              className={`min-h-[38px] py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ورود با ایمیل
            </button>
            <button
              type="button"
              data-testid="customer-mode-register-btn"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
                setStatusNotice(null);
                if (branding?.customerPortalRegistrationEnabled === false) {
                  setShowClaimInput(true);
                }
              }}
              className={`min-h-[38px] py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ثبت‌نام جدید
            </button>
            <button
              type="button"
              data-testid="customer-mode-reset-btn"
              onClick={() => {
                setMode('reset');
                setErrorMsg(null);
                setStatusNotice(null);
              }}
              className={`min-h-[38px] py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'reset'
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              بازیابی رمز
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-xs">
            {mode === 'register' ? (
              <>
                <div>
                  <label
                    htmlFor="customer-register-name"
                    className="block font-medium text-slate-700 mb-1.5"
                  >
                    نام و نام خانوادگی
                  </label>
                  <div className="relative flex items-center">
                    <User className="w-4 h-4 text-slate-400 absolute right-3.5 pointer-events-none" />
                    <input
                      id="customer-register-name"
                      data-testid="customer-register-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="نام و نام خانوادگی خود را وارد کنید"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pr-10 pl-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="customer-register-phone"
                      className="block font-medium text-slate-700 mb-1.5"
                    >
                      شماره همراه (اختیاری)
                    </label>
                    <div className="relative flex items-center">
                      <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 pointer-events-none" />
                      <input
                        id="customer-register-phone"
                        data-testid="customer-register-phone"
                        type="tel"
                        dir="ltr"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="09120000000"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pr-10 pl-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="customer-register-company"
                      className="block font-medium text-slate-700 mb-1.5"
                    >
                      نام شرکت یا سازمان (اختیاری)
                    </label>
                    <div className="relative flex items-center">
                      <Building2 className="w-4 h-4 text-slate-400 absolute right-3.5 pointer-events-none" />
                      <input
                        id="customer-register-company"
                        data-testid="customer-register-company"
                        type="text"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="نام مجموعه"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pr-10 pl-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
                      />
                    </div>
                  </div>
                </div>
              </>
            ) : null}

            <div>
              <label
                htmlFor="customer-login-email"
                className="block font-medium text-slate-700 mb-1.5"
              >
                نشانی ایمیل
              </label>
              <div className="relative flex items-center">
                <Mail className="w-4 h-4 text-slate-400 absolute right-3.5 pointer-events-none" />
                <input
                  id="customer-login-email"
                  data-testid="customer-login-email"
                  type="email"
                  required
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pr-10 pl-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>

            {mode !== 'reset' ? (
              <div>
                <label
                  htmlFor="customer-login-password"
                  className="block font-medium text-slate-700 mb-1.5"
                >
                  رمز عبور
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 pointer-events-none" />
                  <input
                    id="customer-login-password"
                    data-testid="customer-login-password"
                    type="password"
                    required
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pr-10 pl-3.5 py-2.5 text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
            ) : null}

            {mode === 'register' ? (
              <div className="space-y-2.5 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="consent-privacy-checkbox"
                    checked={privacyConsent}
                    onChange={(e) => setPrivacyConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>با شرایط پردازش داده‌ها و حریم خصوصی برای ارائه خدمات پشتیبانی موافقم.</span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="consent-ai-storage-checkbox"
                    checked={aiConversationStorage}
                    onChange={(e) => setAiConversationStorage(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>اجازه ذخیره تاریخچه گفتگو با دستیار هوشمند را در حساب شخصی خود می‌دهم.</span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="consent-recording-checkbox"
                    checked={recordingConsent}
                    onChange={(e) => setRecordingConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>اجازه ذخیره رونوشت مکالمات صوتی را برای پیگیری بعدی می‌دهم.</span>
                </label>
              </div>
            ) : null}

            {mode !== 'reset' ? (
              <div className="pt-1">
                <button
                  type="button"
                  data-testid="toggle-claim-token-btn"
                  onClick={() => setShowClaimInput((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-700 hover:text-teal-900 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>
                    {showClaimInput
                      ? 'بستن بخش کد دعوت پرونده فروش'
                      : 'کد اتصال به پرونده فروش قبلی (Claim Token) دارید؟'}
                  </span>
                </button>

                {showClaimInput ? (
                  <div className="mt-2">
                    <input
                      id="customer-claim-token"
                      data-testid="customer-claim-token-input"
                      type="text"
                      dir="ltr"
                      value={claimToken}
                      onChange={(e) => setClaimToken(e.target.value)}
                      placeholder="claim_..."
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-slate-900 font-mono text-xs placeholder:text-slate-400"
                    />
                    <p className="mt-1 text-[10px] text-slate-500">
                      اتصال به پرونده‌های موجود در واحد فروش صرفاً با کد دعوت یک‌بارمصرف صادرشده توسط سازمان انجام می‌شود.
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}

            <button
              type="submit"
              data-testid="customer-login-submit-btn"
              disabled={busy || googleBusy}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {mode === 'register' ? <UserPlus className="w-4 h-4" /> : null}
              <span>
                {busy
                  ? 'در حال پردازش...'
                  : mode === 'register'
                    ? 'ایجاد حساب اختصاصی و ورود'
                    : mode === 'reset'
                      ? 'ارسال لینک بازیابی رمز عبور'
                      : 'ورود به پرتال مشتریان'}
              </span>
            </button>

            {import.meta.env.DEV && import.meta.env.VITE_ENABLE_SANDBOX_HEADER !== 'false' ? (
              <button
                type="button"
                data-testid="customer-dev-sandbox-btn"
                disabled={busy || googleBusy}
                onClick={async () => {
                  const targetEmail =
                    email.trim().toLowerCase() || 'm.rezaei@setarehtarabar.ir';
                  setBusy(true);
                  setErrorMsg(null);
                  setStatusNotice(null);
                  try {
                    const isolatedUid = await computeIsolatedSandboxUid(targetEmail);
                    await finalizeVerifiedPortalSession({
                      portalUid: isolatedUid,
                      email: targetEmail,
                      fullName:
                        fullName.trim() ||
                        targetEmail.split('@')[0] ||
                        'مشتری درگاه آنلاین',
                      phone: phone.trim() || undefined,
                      companyName: companyName.trim() || undefined,
                      claimToken: claimToken.trim() || undefined,
                      identityKey: 'sandbox_isolated',
                      applyConsents: mode === 'register',
                    });
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : 'خطا در ورود آزمایشی محیط توسعه.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                className="w-full min-h-[42px] py-2 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-900 transition-colors cursor-pointer disabled:opacity-50"
              >
                ورود سریع محیط توسعه (Dev Sandbox)
              </button>
            ) : null}
          </form>

          <div className="pt-3 border-t border-slate-100 flex items-start gap-2.5 text-[11px] text-slate-600">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <span>
              حریم خصوصی شما تضمین شده است؛ گفتگوها، تماس‌های صوتی و تیکت‌های شما کاملاً مستقل و محرمانه نگهداری می‌شوند.
            </span>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-[11px] text-slate-500">
        درگاه اختصاصی مشتریان — تمامی گفتگوها و درخواست‌های شما به صورت خصوصی در حساب کاربریتان ذخیره می‌شود.
      </footer>
    </div>
  );
}
