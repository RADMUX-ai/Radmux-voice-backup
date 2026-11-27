import { type FormEvent, useEffect, useRef, useState } from 'react';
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
  classifyCustomerAuthFailure,
  classifyPublicTenantBrandingFailure,
  createSafeCorrelationId,
  fetchPublicTenantBranding,
  isClientDevSandboxHeaderEnabled,
  PublicTenantBrandingError,
  type ClassifiedCustomerAuthError,
  type CustomerAuthDiagnosticTrace,
  type PublicTenantBrandingErrorKind,
  type V1PublicTenantBrandingDto,
} from '../../lib/api/v1-client.ts';
import {
  consumeGoogleRedirectResult,
  sendPasswordReset,
  sendVerificationEmailToCurrentUser,
  signInWithGoogleWithRedirectFallback,
} from '../../lib/firebase/client.ts';
import {
  CustomerAuthFlightGuard,
  executeCustomerEmailPasswordFlow,
  executeVerifiedPortalSessionFlow,
  type CustomerSessionCandidate,
} from './customer-registration-flow.ts';

export type AuthorizedCustomerSession = CustomerSessionCandidate;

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

  const flightGuardRef = useRef<CustomerAuthFlightGuard>(new CustomerAuthFlightGuard());
  const redirectEffectStartedRef = useRef<boolean>(false);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const [branding, setBranding] = useState<V1PublicTenantBrandingDto | null>(null);
  const [brandingStatus, setBrandingStatus] = useState<{
    readonly kind: PublicTenantBrandingErrorKind;
    readonly messageFa: string;
    readonly safeErrorCode: string | null;
    readonly correlationId: string;
  } | null>(null);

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
  const [verificationResendBusy, setVerificationResendBusy] = useState<boolean>(false);
  const [validationErrorMsg, setValidationErrorMsg] = useState<string | null>(null);
  const [classifiedError, setClassifiedError] = useState<ClassifiedCustomerAuthError | null>(null);
  const [lastDiagnosticTrace, setLastDiagnosticTrace] =
    useState<CustomerAuthDiagnosticTrace | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const clearFeedback = () => {
    setValidationErrorMsg(null);
    setClassifiedError(null);
    setStatusNotice(null);
  };

  useEffect(() => {
    let active = true;
    void fetchPublicTenantBranding({ slug: effectiveSlug })
      .then((res) => {
        if (!active) return;
        setBranding(res);
        setBrandingStatus(null);
        if (res.customerPortalRegistrationEnabled === false) {
          setShowClaimInput(true);
        }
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
          correlationId: classified.correlationId,
        });
      });
    return () => {
      active = false;
    };
  }, [effectiveSlug]);

  const applyFlowResult = (
    result: Awaited<ReturnType<typeof executeVerifiedPortalSessionFlow>>,
  ) => {
    setLastDiagnosticTrace(result.trace);
    if (result.ok) {
      setClassifiedError(null);
      setValidationErrorMsg(null);
      onEstablishCustomerSession(result.session);
      onNavigate(`/portal/${effectiveSlug}/chat`);
      return;
    }
    setClassifiedError(result.error);
  };

  useEffect(() => {
    if (redirectEffectStartedRef.current) return;
    redirectEffectStartedRef.current = true;

    let active = true;
    const correlationId = createSafeCorrelationId('rmx');

    void (async () => {
      try {
        const redirectResult = await consumeGoogleRedirectResult();
        if (!active || !redirectResult) return;

        if (redirectResult.status === 'AUTHENTICATED' && redirectResult.user) {
          const redirectKey = `google-redirect:${effectiveSlug}:${redirectResult.user.email ? 'present' : 'anon'}`;
          if (!flightGuardRef.current.claimRedirectKeyOnce(redirectKey)) {
            return;
          }
          setGoogleBusy(true);
          clearFeedback();
          const flowResult = await flightGuardRef.current.runExclusive(() =>
            executeVerifiedPortalSessionFlow({
              flow: 'redirect_recovery',
              tenantSlug: effectiveSlug,
              firebaseUser: redirectResult.user,
              email: redirectResult.user?.email ?? '',
              fullName: redirectResult.user?.displayName ?? undefined,
              identityKey: 'firebase_google',
              correlationId,
            }),
          );
          if (!active) return;
          applyFlowResult(flowResult);
        } else if (redirectResult.status === 'ERROR' || redirectResult.status === 'BLOCKED') {
          if (!active) return;
          setClassifiedError(
            classifyCustomerAuthFailure({
              error: new Error(redirectResult.code),
              stage: 'FIREBASE_REDIRECT_RECOVERY',
              operation: 'consumeGoogleRedirectResult',
              correlationId,
              firebaseCode: redirectResult.code,
              firebaseMessageFa: redirectResult.messageFa,
            }),
          );
        }
      } catch (err) {
        if (!active) return;
        setClassifiedError(
          classifyCustomerAuthFailure({
            error: err,
            stage: 'FIREBASE_REDIRECT_RECOVERY',
            operation: 'consumeGoogleRedirectResult',
            correlationId,
          }),
        );
      } finally {
        if (active) setGoogleBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [effectiveSlug]);

  const handleGoogleAuth = async () => {
    if (flightGuardRef.current.isRunning() || busy || googleBusy) return;
    const correlationId = createSafeCorrelationId('rmx');
    setGoogleBusy(true);
    clearFeedback();
    try {
      const res = await signInWithGoogleWithRedirectFallback();
      if (res.status === 'REDIRECT_INITIATED') {
        setStatusNotice(res.messageFa);
        return;
      }
      if (res.status === 'AUTHENTICATED' && res.user) {
        const flowResult = await flightGuardRef.current.runExclusive(() =>
          executeVerifiedPortalSessionFlow({
            flow: 'google',
            tenantSlug: effectiveSlug,
            firebaseUser: res.user,
            email: res.user?.email ?? '',
            fullName: fullName.trim() || res.user?.displayName || undefined,
            phone: phone.trim() || undefined,
            companyName: companyName.trim() || undefined,
            claimToken: claimToken.trim() || undefined,
            identityKey: 'firebase_google',
            applyConsents: mode === 'register',
            consents: {
              privacyConsent,
              recordingConsent,
              aiConversationStorage,
            },
            correlationId,
          }),
        );
        applyFlowResult(flowResult);
        return;
      }
      setClassifiedError(
        classifyCustomerAuthFailure({
          error: new Error(res.code),
          stage: 'FIREBASE_GOOGLE_AUTH',
          operation: 'signInWithGoogleWithRedirectFallback',
          correlationId,
          firebaseCode: res.code,
          firebaseMessageFa: res.messageFa,
        }),
      );
    } catch (err) {
      setClassifiedError(
        classifyCustomerAuthFailure({
          error: err,
          stage: 'FIREBASE_GOOGLE_AUTH',
          operation: 'signInWithGoogleWithRedirectFallback',
          correlationId,
        }),
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (flightGuardRef.current.isRunning() || busy || googleBusy) return;

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;

    if (mode === 'reset') {
      const correlationId = createSafeCorrelationId('rmx');
      setBusy(true);
      clearFeedback();
      try {
        const res = await sendPasswordReset(normalizedEmail);
        if (res.ok) {
          setStatusNotice(res.messageFa);
        } else {
          setClassifiedError(
            classifyCustomerAuthFailure({
              error: new Error(res.code),
              stage: 'FIREBASE_SIGN_IN',
              operation: 'sendPasswordReset',
              correlationId,
              firebaseCode: res.code,
              firebaseMessageFa: res.messageFa,
            }),
          );
        }
      } catch (err) {
        setClassifiedError(
          classifyCustomerAuthFailure({
            error: err,
            stage: 'FIREBASE_SIGN_IN',
            operation: 'sendPasswordReset',
            correlationId,
          }),
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!password) return;
    if (mode === 'register' && !fullName.trim()) {
      setClassifiedError(null);
      setValidationErrorMsg('لطفاً نام و نام خانوادگی خود را برای ایجاد حساب وارد کنید.');
      return;
    }
    if (mode === 'register' && password.length < 6) {
      setClassifiedError(null);
      setValidationErrorMsg('رمز عبور باید حداقل ۶ کاراکتر باشد.');
      return;
    }

    const correlationId = createSafeCorrelationId('rmx');
    setBusy(true);
    clearFeedback();

    try {
      const flowResult = await flightGuardRef.current.runExclusive(() =>
        executeCustomerEmailPasswordFlow({
          mode,
          tenantSlug: effectiveSlug,
          email: normalizedEmail,
          password,
          fullName: fullName.trim() || undefined,
          phone: phone.trim() || undefined,
          companyName: companyName.trim() || undefined,
          claimToken: claimToken.trim() || undefined,
          consents: {
            privacyConsent,
            recordingConsent,
            aiConversationStorage,
          },
          correlationId,
        }),
      );

      if (
        !flowResult.ok &&
        !flowResult.firebaseUserAuthenticated &&
        isClientDevSandboxHeaderEnabled() &&
        (flowResult.error.safeErrorCode === 'PASSWORD_LOGIN_DISABLED' ||
          flowResult.error.safeErrorCode === 'auth/unauthorized-domain' ||
          flowResult.error.safeErrorCode === 'auth/network-request-failed')
      ) {
        const isolatedUid = await computeIsolatedSandboxUid(normalizedEmail);
        const sandboxResult = await flightGuardRef.current.runExclusive(() =>
          executeVerifiedPortalSessionFlow({
            flow: mode,
            tenantSlug: effectiveSlug,
            presetPortalUid: isolatedUid,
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
            consents: {
              privacyConsent,
              recordingConsent,
              aiConversationStorage,
            },
            correlationId,
          }),
        );
        applyFlowResult(sandboxResult);
        return;
      }

      applyFlowResult(flowResult);
    } catch (err) {
      setClassifiedError(
        classifyCustomerAuthFailure({
          error: err,
          stage:
            mode === 'register' ? 'FIREBASE_CREATE_ACCOUNT' : 'FIREBASE_SIGN_IN',
          operation: 'handleSubmit',
          correlationId,
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    if (verificationResendBusy) return;
    setVerificationResendBusy(true);
    try {
      const result = await sendVerificationEmailToCurrentUser();
      setStatusNotice(result.messageFa);
    } catch {
      setStatusNotice('ارسال دوباره لینک تأیید ایمیل انجام نشد. لطفاً از بازیابی حساب یا پشتیبانی کمک بگیرید.');
    } finally {
      setVerificationResendBusy(false);
    }
  };

  const tenantTitle = branding?.displayNameFa || effectiveSlug;
  const displayedErrorFa = classifiedError?.userMessageFa ?? validationErrorMsg;

  useEffect(() => {
    if (!displayedErrorFa) return;
    const banner = errorBannerRef.current;
    if (!banner) return;
    try {
      banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      // Fallback for older WebKit implementations without options object
      banner.scrollIntoView();
    }
  }, [displayedErrorFa, classifiedError?.correlationId]);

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

          {brandingStatus ? (
            <div
              role="status"
              data-testid="customer-login-branding-status"
              data-status-kind={brandingStatus.kind}
              data-error-code={brandingStatus.safeErrorCode ?? ''}
              data-correlation-id={brandingStatus.correlationId}
              className={`rounded-xl border p-3 text-[11px] leading-relaxed ${
                brandingStatus.kind === 'backend_unconfigured'
                  ? 'border-slate-200 bg-slate-50 text-slate-700'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {brandingStatus.messageFa}
            </div>
          ) : null}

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

          {displayedErrorFa ? (
            <div
              ref={errorBannerRef}
              tabIndex={-1}
              role="alert"
              data-testid="customer-auth-error-banner"
              data-error-category={classifiedError?.category ?? 'validation_error'}
              data-error-stage={classifiedError?.stage ?? 'CUSTOMER_AUTH_INITIALIZATION'}
              data-error-code={classifiedError?.safeErrorCode ?? 'VALIDATION_ERROR'}
              data-http-status={classifiedError?.httpStatus ?? ''}
              data-correlation-id={classifiedError?.correlationId ?? ''}
              data-trace-stages={
                lastDiagnosticTrace
                  ? lastDiagnosticTrace.stages.map((s) => `${s.stage}:${s.status}`).join(',')
                  : ''
              }
              className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 space-y-1.5"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span className="leading-relaxed">{displayedErrorFa}</span>
              </div>
              {classifiedError ? (
                <div
                  dir="ltr"
                  data-testid="customer-auth-error-diagnostic-meta"
                  className="pt-1 border-t border-rose-200/70 font-mono text-[10px] text-rose-700/80 flex flex-wrap gap-x-2 gap-y-0.5"
                >
                  <span>stage={classifiedError.stage}</span>
                  <span>code={classifiedError.safeErrorCode}</span>
                  {classifiedError.httpStatus !== null ? (
                    <span>http={classifiedError.httpStatus}</span>
                  ) : null}
                  <span>ref={classifiedError.correlationId}</span>
                </div>
              ) : null}
              {classifiedError?.safeErrorCode === 'EMAIL_VERIFICATION_REQUIRED' ? (
                <div className="pt-2">
                  <p className="text-[11px] leading-5 text-rose-700">
                    پس از دریافت لینک و تأیید ایمیل، به همین صفحه برگردید، وارد حالت «ورود» شوید و با همان ایمیل و رمز عبور وارد شوید. کد Claim Token واردشده برای اتصال به پرونده قبلی حفظ می‌شود.
                  </p>
                  <button
                    type="button"
                    data-testid="customer-resend-verification-btn"
                    disabled={verificationResendBusy}
                    onClick={() => void handleResendVerificationEmail()}
                    className="mt-2 min-h-[38px] rounded-lg border border-rose-300 bg-white px-3 py-2 text-[11px] font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50"
                  >
                    {verificationResendBusy ? 'در حال ارسال...' : 'ارسال دوباره لینک تأیید ایمیل'}
                  </button>
                </div>
              ) : null}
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
                clearFeedback();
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
                clearFeedback();
                // Make the existing-CRM claim path discoverable during sign-up.
                // The token remains optional for genuinely new customers.
                setShowClaimInput(true);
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
                clearFeedback();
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

            {isClientDevSandboxHeaderEnabled() ? (
              <button
                type="button"
                data-testid="customer-dev-sandbox-btn"
                disabled={busy || googleBusy}
                onClick={async () => {
                  if (flightGuardRef.current.isRunning() || busy || googleBusy) return;
                  const targetEmail =
                    email.trim().toLowerCase() || 'm.rezaei@setarehtarabar.ir';
                  const correlationId = createSafeCorrelationId('rmx');
                  setBusy(true);
                  clearFeedback();
                  try {
                    const isolatedUid = await computeIsolatedSandboxUid(targetEmail);
                    const flowResult = await flightGuardRef.current.runExclusive(() =>
                      executeVerifiedPortalSessionFlow({
                        flow: mode === 'register' ? 'register' : 'login',
                        tenantSlug: effectiveSlug,
                        presetPortalUid: isolatedUid,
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
                        consents: {
                          privacyConsent,
                          recordingConsent,
                          aiConversationStorage,
                        },
                        correlationId,
                      }),
                    );
                    applyFlowResult(flowResult);
                  } catch (err) {
                    setClassifiedError(
                      classifyCustomerAuthFailure({
                        error: err,
                        stage: 'CUSTOMER_PORTAL_ASSOCIATE',
                        operation: 'devSandboxLogin',
                        correlationId,
                      }),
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
