/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  completeIdentitySessionHandshake,
  fetchAuthenticatedIdentityMe,
  IdentityBootstrapHttpError,
  type CompleteIdentityHandshakeResult,
  type IdentityHandshakeStepRecord,
  type IdentityMeSuccessPayload,
} from './auth/identity-bootstrap.ts';
import {
  consumeGoogleRedirectResult,
  probeFirebaseProvidersLive,
  resolvePublicFirebaseWebConfig,
  signInWithEmailPassword,
  signInWithGoogleWithRedirectFallback,
  signOutFirebaseUser,
  subscribeToFirebaseAuthState,
  type FirebaseLiveProviderProbeResult,
  type FirebaseSignInAttemptResult,
} from './lib/firebase/client.ts';
import {
  probeAuthenticatedSupabaseTenantRls,
  resolvePublicSupabaseBrowserConfig,
  type SupabaseRlsProbeResult,
} from './lib/supabase/client.ts';

interface HealthApiResponse {
  ok: boolean;
  service?: string;
  status?: string;
  phase?: string;
  scope?: string;
  version?: string;
  timestamp?: string;
  error?: {
    code?: string;
    message?: string;
  };
}

interface HealthCheckState {
  loading: boolean;
  httpStatus: number | null;
  payload: HealthApiResponse | null;
  errorMessage: string | null;
  checkedAtIso: string | null;
}

interface ArchitectureBoundaryItem {
  index: string;
  layer: string;
  target: string;
  phase0StatusPrefix: string;
  phase0CodeToken?: string;
  phase0StatusSuffix: string;
  nextPhase: string;
}

const ARCHITECTURE_BOUNDARIES: readonly ArchitectureBoundaryItem[] = [
  {
    index: '۰۱',
    layer: 'میزبان فرانت‌اند و توابع سرورلس',
    target: 'Vercel Static Build (Vite) + Node.js Serverless Functions (/api/**)',
    phase0StatusPrefix: 'پیکربندی پایه، مسیر ',
    phase0CodeToken: 'GET /api/health',
    phase0StatusSuffix: ' و مسیرهای هویت سرورلس فعال هستند',
    nextPhase: 'فاز ۱ (آماده استقرار Preview روی Vercel)',
  },
  {
    index: '۰۲',
    layer: 'احراز هویت و هویت کاربر (ADR-0002 / ADR-0005)',
    target: 'Firebase Authentication (Google OAuth & Email/Password) -> /api/v1/identity/*',
    phase0StatusPrefix: 'آداپتور کلاینت ',
    phase0CodeToken: 'Firebase Auth (Zero-Firestore)',
    phase0StatusSuffix:
      '، هندشیک ۵ مرحله‌ای Bootstrap (با تازه‌سازی توکن در 409) و واکشی /api/v1/identity/me متصل شدند',
    nextPhase: 'فعال‌سازی Email/Password در Firebase Console و تنظیم کلیدهای سرور',
  },
  {
    index: '۰۳',
    layer: 'منبع حقیقت داده‌های دامنه و ایزولاسیون چندمستأجری',
    target: 'Supabase PostgreSQL 17 + RLS + Third-Party Auth (Firebase JWT)',
    phase0StatusPrefix: '۸ مایگریشن پایه ',
    phase0CodeToken: 'U0-1 / U0-2',
    phase0StatusSuffix:
      '، سیاست‌های RLS، حداقل دسترسی (Least-Privilege) و آداپتور Third-Party Auth تکمیل شده‌اند',
    nextPhase: 'انتساب کنترل‌شده اولین tenant_owner پس از ثبت کاربر واقعی در app_users',
  },
  {
    index: '۰۴',
    layer: 'هوش مصنوعی، بازیابی دانش (RAG) و تماس صوتی',
    target: 'Server-side Gemini API + Gemini Live',
    phase0StatusPrefix: 'در این مرحله غیرفعال است (فراخوانی صرفاً از طریق ',
    phase0CodeToken: 'Server-Only API',
    phase0StatusSuffix: '؛ هیچ کلیدی در مرورگر قرار نمی‌گیرد)',
    nextPhase: 'فاز ۵ تا ۷ (پس از تکمیل زیرساخت داده و هویت)',
  },
];

const INITIAL_HANDSHAKE_STEPS: readonly IdentityHandshakeStepRecord[] = [
  {
    stepNumber: 1,
    stepKey: 'firebase_auth_token',
    titleFa: '۱. احراز هویت Firebase و دریافت ID Token اولیه',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'در انتظار ورود کاربر در کلاینت Firebase Auth',
  },
  {
    stepNumber: 2,
    stepKey: 'bootstrap_initial_post',
    titleFa: '۲. فراخوانی اولیه POST /api/v1/identity/bootstrap (با بدنه خالی {})',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'در انتظار دریافت توکن Firebase',
  },
  {
    stepNumber: 3,
    stepKey: 'claim_refresh_on_409',
    titleFa: '۳. بررسی کد 409 AUTH_CLAIMS_REFRESH_REQUIRED و فراخوانی getIdToken(true)',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'صرفاً در اولین ورود و نبود claim نقش authenticated اجرا می‌شود',
  },
  {
    stepNumber: 4,
    stepKey: 'bootstrap_single_retry',
    titleFa: '۴. تکرار دقیقاً یک‌باره POST /api/v1/identity/bootstrap با توکن تازه',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'حداکثر یک تلاش مجدد پس از تازه‌سازی توکن',
  },
  {
    stepNumber: 5,
    stepKey: 'identity_me_get',
    titleFa: '۵. دریافت پروفایل و بافت مستأجر از GET /api/v1/identity/me',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'واکشی رکورد app_users، عضویت‌های فعال و مجوزها',
  },
];

export default function App() {
  const [healthState, setHealthState] = useState<HealthCheckState>({
    loading: true,
    httpStatus: null,
    payload: null,
    errorMessage: null,
    checkedAtIso: null,
  });

  const firebasePublicConfig = resolvePublicFirebaseWebConfig();
  const supabasePublicResolution = resolvePublicSupabaseBrowserConfig();

  const [providerProbe, setProviderProbe] = useState<FirebaseLiveProviderProbeResult | null>(null);
  const [providerProbeLoading, setProviderProbeLoading] = useState<boolean>(true);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authInitialized, setAuthInitialized] = useState<boolean>(false);
  const [authActionBusy, setAuthActionBusy] = useState<boolean>(false);
  const [lastSignInAttempt, setLastSignInAttempt] = useState<FirebaseSignInAttemptResult | null>(
    null,
  );

  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [tenantSlugFilter, setTenantSlugFilter] = useState<string>('arasb-diesel');

  const [handshakeLoading, setHandshakeLoading] = useState<boolean>(false);
  const [handshakeResult, setHandshakeResult] = useState<CompleteIdentityHandshakeResult | null>(
    null,
  );
  const [handshakeError, setHandshakeError] = useState<{
    httpStatus: number | null;
    apiCode: string;
    message: string;
  } | null>(null);
  const [meSnapshot, setMeSnapshot] = useState<IdentityMeSuccessPayload | null>(null);

  const [supabaseRlsResult, setSupabaseRlsResult] = useState<SupabaseRlsProbeResult | null>(null);
  const [supabaseRlsLoading, setSupabaseRlsLoading] = useState<boolean>(false);

  // Keep Auth subscription stable and deduplicate the identity handshake per Firebase UID.
  const tenantSlugFilterRef = useRef<string>(tenantSlugFilter);
  tenantSlugFilterRef.current = tenantSlugFilter;
  const processedAuthUidRef = useRef<string | null>(null);
  const activeAuthUidRef = useRef<string | null>(null);
  const inFlightHandshakeUidsRef = useRef<Set<string>>(new Set());

  const checkHealthEndpoint = useCallback(async () => {
    setHealthState((prev) => ({
      ...prev,
      loading: true,
      errorMessage: null,
    }));

    try {
      const response = await fetch('/api/health', {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        cache: 'no-store',
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          `پاسخ دریافتی از نوع JSON نیست (Content-Type: ${contentType || 'نامشخص'}).`,
        );
      }

      const data = (await response.json()) as HealthApiResponse;
      setHealthState({
        loading: false,
        httpStatus: response.status,
        payload: data,
        errorMessage: null,
        checkedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'خطا در فراخوانی مسیر /api/health';
      setHealthState({
        loading: false,
        httpStatus: null,
        payload: null,
        errorMessage: message,
        checkedAtIso: new Date().toISOString(),
      });
    }
  }, []);

  const refreshProviderProbe = useCallback(async () => {
    setProviderProbeLoading(true);
    try {
      const result = await probeFirebaseProvidersLive();
      setProviderProbe(result);
    } finally {
      setProviderProbeLoading(false);
    }
  }, []);

  const executeIdentityHandshakeForUser = useCallback(
    async (activeUser: User, targetTenantSlug?: string) => {
      const uid = activeUser.uid;
      if (inFlightHandshakeUidsRef.current.has(uid)) return;
      inFlightHandshakeUidsRef.current.add(uid);
      setHandshakeLoading(true);
      setHandshakeError(null);
      setHandshakeResult(null);
      setMeSnapshot(null);
      setSupabaseRlsResult({
        status:'SKIPPED',
        code:'SKIPPED_IDENTITY_HANDSHAKE_PENDING',
        messageFa:'ابتدا باید Bootstrap و GET /me با موفقیت تکمیل شوند؛ سپس آزمون RLS اجرا می‌شود.',
        tenantsVisibleCount:null,tenantsSample:[],
        technicalDetail:'Waiting for a refreshed Firebase ID token and verified membership context.',
      });

      try {
        const cleanSlug=(targetTenantSlug??tenantSlugFilterRef.current).trim()||undefined;
        const outcome=await completeIdentitySessionHandshake(activeUser,{tenantSlug:cleanSlug});
        if(activeAuthUidRef.current!==uid) return;

        setHandshakeResult(outcome);
        setMeSnapshot(outcome.me);

        // RLS is strictly sequenced after bootstrap, possible forced token refresh,
        // the single retry, and GET /me.
        setSupabaseRlsLoading(true);
        try {
          const rls=await probeAuthenticatedSupabaseTenantRls(activeUser,{memberships:outcome.me.memberships});
          if(activeAuthUidRef.current===uid) setSupabaseRlsResult(rls);
        } finally {
          if(activeAuthUidRef.current===uid) setSupabaseRlsLoading(false);
        }
      } catch(err) {
        if(activeAuthUidRef.current!==uid) return;
        if(err instanceof IdentityBootstrapHttpError) {
          setHandshakeError({httpStatus:err.httpStatus,apiCode:err.apiCode,message:err.message});
        } else {
          setHandshakeError({
            httpStatus:null,apiCode:'HANDSHAKE_RUNTIME_ERROR',
            message:err instanceof Error?err.message:String(err),
          });
        }
        setSupabaseRlsResult({
          status:'SKIPPED',code:'SKIPPED_IDENTITY_HANDSHAKE_FAILED',
          messageFa:'به دلیل تکمیل نشدن هندشیک هویت، آزمون Supabase RLS اجرا نشد.',
          tenantsVisibleCount:null,tenantsSample:[],
          technicalDetail:'Identity bootstrap or GET /me did not complete successfully.',
        });
      } finally {
        inFlightHandshakeUidsRef.current.delete(uid);
        if(activeAuthUidRef.current===uid) setHandshakeLoading(false);
      }
    },
    [],
  );

  const handleRefreshIdentityMeOnly = useCallback(async () => {
    if (!firebaseUser) {
      return;
    }
    setHandshakeLoading(true);
    setHandshakeError(null);
    try {
      const cleanSlug = tenantSlugFilter.trim() || undefined;
      const me = await fetchAuthenticatedIdentityMe(firebaseUser, {
        tenantSlug: cleanSlug,
      });
      if (activeAuthUidRef.current !== firebaseUser.uid) return;
      setMeSnapshot(me);
      setSupabaseRlsLoading(true);
      try {
        const rls = await probeAuthenticatedSupabaseTenantRls(firebaseUser, {
          memberships: me.memberships,
        });
        if (activeAuthUidRef.current === firebaseUser.uid) setSupabaseRlsResult(rls);
      } finally {
        if (activeAuthUidRef.current === firebaseUser.uid) setSupabaseRlsLoading(false);
      }
    } catch (err) {
      if (activeAuthUidRef.current !== firebaseUser.uid) {
        return;
      }
      if (err instanceof IdentityBootstrapHttpError) {
        setHandshakeError({
          httpStatus: err.httpStatus,
          apiCode: err.apiCode,
          message: err.message,
        });
      } else {
        setHandshakeError({
          httpStatus: null,
          apiCode: 'IDENTITY_ME_RUNTIME_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (activeAuthUidRef.current === firebaseUser.uid) {
        setHandshakeLoading(false);
      }
    }
  }, [firebaseUser, tenantSlugFilter]);

  const handleProbeSupabaseRls = useCallback(async () => {
    if (!firebaseUser) {
      setSupabaseRlsResult({
        status:'SKIPPED',code:'SKIPPED_NO_FIREBASE_USER',
        messageFa:'کاربر Firebase وارد نشده است؛ آزمون RLS اجرا نشد.',
        tenantsVisibleCount:null,tenantsSample:[],technicalDetail:'No active Firebase user.',
      });
      return;
    }
    if (!meSnapshot) {
      setSupabaseRlsResult({
        status:'SKIPPED',code:'SKIPPED_IDENTITY_CONTEXT_REQUIRED',
        messageFa:'ابتدا باید هندشیک هویت و دریافت عضویت‌های تأییدشده تکمیل شود.',
        tenantsVisibleCount:null,tenantsSample:[],technicalDetail:'Verified GET /me membership context is not available.',
      });
      return;
    }
    setSupabaseRlsLoading(true);
    try {
      const result=await probeAuthenticatedSupabaseTenantRls(firebaseUser,{memberships:meSnapshot.memberships});
      if(activeAuthUidRef.current===firebaseUser.uid) setSupabaseRlsResult(result);
    } finally {
      if(activeAuthUidRef.current===firebaseUser.uid) setSupabaseRlsLoading(false);
    }
  },[firebaseUser,meSnapshot]);

  useEffect(() => {
    void checkHealthEndpoint();
    void refreshProviderProbe();
  }, [checkHealthEndpoint, refreshProviderProbe]);

  useEffect(() => {
    let active = true;
    void consumeGoogleRedirectResult().then((redirectAttempt) => {
      if(active&&redirectAttempt) setLastSignInAttempt(redirectAttempt);
    });

    const unsubscribe=subscribeToFirebaseAuthState((currentUser)=>{
      if(!active) return;
      activeAuthUidRef.current=currentUser?.uid??null;
      setFirebaseUser(currentUser);
      setAuthInitialized(true);
      setHandshakeLoading(false);
      setSupabaseRlsLoading(false);

      if(currentUser) {
        if(processedAuthUidRef.current===currentUser.uid) return;
        processedAuthUidRef.current=currentUser.uid;
        void executeIdentityHandshakeForUser(currentUser);
      } else {
        processedAuthUidRef.current=null;
        setHandshakeResult(null);
        setMeSnapshot(null);
        setHandshakeError(null);
        setSupabaseRlsResult({
          status:'SKIPPED',code:'SKIPPED_NO_FIREBASE_USER',
          messageFa:'کاربر Firebase وارد نشده است؛ آزمون RLS اجرا نشد.',
          tenantsVisibleCount:null,tenantsSample:[],technicalDetail:'No active Firebase user.',
        });
      }
    });
    return ()=>{active=false;unsubscribe();};
  },[executeIdentityHandshakeForUser]);

  const handleGoogleSignIn = async (preferRedirect: boolean) => {
    setAuthActionBusy(true);
    setHandshakeError(null);
    try {
      const attempt = await signInWithGoogleWithRedirectFallback({ preferRedirect });
      setLastSignInAttempt(attempt);
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleEmailPasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthActionBusy(true);
    setHandshakeError(null);
    try {
      const attempt = await signInWithEmailPassword(emailInput, passwordInput);
      setLastSignInAttempt(attempt);
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthActionBusy(true);
    try {
      await signOutFirebaseUser();
      activeAuthUidRef.current = null;
      processedAuthUidRef.current = null;
      setFirebaseUser(null);
      setHandshakeLoading(false);
      setSupabaseRlsLoading(false);
      setLastSignInAttempt(null);
      setHandshakeResult(null);
      setMeSnapshot(null);
      setHandshakeError(null);
      setSupabaseRlsResult({
        status: 'SKIPPED',
        code: 'SKIPPED_NO_FIREBASE_USER',
        messageFa: 'کاربر Firebase وارد نشده است؛ آزمون RLS اجرا نشد.',
        tenantsVisibleCount: null,
        tenantsSample: [],
        technicalDetail: 'No active Firebase user.',
      });
    } finally {
      setAuthActionBusy(false);
    }
  };

  const displayedSteps: readonly IdentityHandshakeStepRecord[] =
    handshakeResult?.steps ?? INITIAL_HANDSHAKE_STEPS;

  return (
    <div
      dir="rtl"
      lang="fa"
      className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between"
    >
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">
              محیط توسعه و ممیزی پایه · معماری چندمستأجری فارسی (RTL)
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight mt-0.5">
              <bdi dir="ltr">RADMUX AI Support &amp; Sales OS</bdi>
            </h1>
          </div>
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 tabular-nums">
            <span>
              مرحله فعلی: یکپارچه‌سازی هویت (<bdi dir="ltr">U0-2 / Post-Merge Firebase Auth</bdi>)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              نسخه: <bdi dir="ltr">0.1.0-u0.2</bdi>
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8 flex-1">
        <section aria-labelledby="foundation-overview-heading" className="space-y-2.5">
          <h2
            id="foundation-overview-heading"
            className="text-lg sm:text-xl font-semibold text-slate-900"
          >
            پوسته پایه فارسی و درگاه احراز هویت چندمستأجری (
            <bdi dir="ltr">Phase 0 / U0-2 Identity Foundation</bdi>)
          </h2>
          <p className="text-sm sm:text-base text-slate-700 max-w-3xl leading-relaxed">
            این رابط، پوسته راست‌به‌چپ (RTL) فاز ۰ را حفظ کرده و احراز هویت واقعی{' '}
            <bdi dir="ltr">Firebase Authentication</bdi> (بدون هیچ‌گونه وابستگی به{' '}
            <bdi dir="ltr">Firestore</bdi> مطابق <bdi dir="ltr">ADR-0002</bdi>)، هندشیک ۵ مرحله‌ای{' '}
            <code
              dir="ltr"
              className="font-mono text-xs sm:text-sm text-slate-900 bg-slate-200/60 px-1.5 py-0.5 rounded"
            >
              POST /api/v1/identity/bootstrap
            </code>{' '}
            و واکشی بافت مستأجر از{' '}
            <code
              dir="ltr"
              className="font-mono text-xs sm:text-sm text-slate-900 bg-slate-200/60 px-1.5 py-0.5 rounded"
            >
              GET /api/v1/identity/me
            </code>{' '}
            را به صورت زنده و شفاف متصل می‌کند.
          </p>
        </section>

        {/* Live Firebase & Supabase Third-Party Auth Readiness Diagnostics */}
        <section
          aria-labelledby="auth-diagnostics-heading"
          className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2
                id="auth-diagnostics-heading"
                className="text-base sm:text-lg font-semibold text-slate-900"
              >
                وضعیت زنده ارائه‌دهندگان هویت (<bdi dir="ltr">Live Provider Telemetry</bdi>)
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                بررسی مستقیم پیکربندی پروژه{' '}
                <code dir="ltr" className="font-mono text-slate-800">
                  {firebasePublicConfig.projectId}
                </code>{' '}
                در <bdi dir="ltr">Google Identity Toolkit</bdi> و وضعیت کلاینت{' '}
                <bdi dir="ltr">Supabase Third-Party Auth</bdi>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshProviderProbe()}
              disabled={providerProbeLoading}
              className="px-4 py-2 text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer shrink-0"
            >
              {providerProbeLoading ? 'در حال استعلام...' : 'استعلام مجدد وضعیت کنسول'}
            </button>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-4 border-t border-slate-200 text-sm">
            <div className="space-y-1">
              <dt className="text-xs text-slate-500">پروژه Firebase و منبع کانفیگ</dt>
              <dd dir="ltr" className="font-mono text-xs font-semibold text-slate-900 text-right">
                {firebasePublicConfig.projectId} ({firebasePublicConfig.source})
              </dd>
              <p className="text-xs text-slate-500">
                دامنه فعلی:{' '}
                <code dir="ltr" className="font-mono text-slate-700">
                  {providerProbe?.currentHostname ?? '—'}
                </code>{' '}
                (
                {providerProbe
                  ? providerProbe.currentHostnameAuthorized
                    ? 'مجاز در Authorized Domains'
                    : 'نیازمند افزودن به Authorized Domains'
                  : '...'}
                )
              </p>
            </div>

            <div className="space-y-1">
              <dt className="text-xs text-slate-500">ورود با Google (google.com)</dt>
              <dd
                dir="ltr"
                className={`font-mono text-xs font-semibold text-right ${
                  providerProbe?.googleProviderStatus === 'ACTIVE'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {providerProbeLoading
                  ? 'PROBING...'
                  : providerProbe?.googleProviderStatus ?? 'UNVERIFIED'}
              </dd>
              <p className="text-xs text-slate-600">
                {providerProbe?.googleProviderDetail ?? 'در حال بررسی OAuth 2.0 authUri...'}
              </p>
            </div>

            <div className="space-y-1">
              <dt className="text-xs text-slate-500">ورود با ایمیل و رمز عبور (password)</dt>
              <dd
                dir="ltr"
                className={`font-mono text-xs font-semibold text-right ${
                  providerProbe?.emailPasswordStatus === 'ACTIVE'
                    ? 'text-emerald-700'
                    : 'text-red-700'
                }`}
              >
                {providerProbeLoading
                  ? 'PROBING...'
                  : providerProbe?.emailPasswordStatus ?? 'UNVERIFIED'}
              </dd>
              <p className="text-xs text-slate-600">
                {providerProbe?.emailPasswordDetail ?? 'در حال بررسی وضعیت Email/Password...'}
              </p>
            </div>

            <div className="space-y-1">
              <dt className="text-xs text-slate-500">کلاینت مرورگر Supabase (RLS)</dt>
              <dd
                dir="ltr"
                className={`font-mono text-xs font-semibold text-right ${
                  supabasePublicResolution.configured ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {supabasePublicResolution.configured
                  ? 'CONFIGURED (accessToken JWT)'
                  : supabasePublicResolution.code === 'BLOCKED_INVALID_PUBLIC_KEY'
                    ? 'BLOCKED (Unsafe browser key)'
                    : 'SKIPPED (Missing VITE_SUPABASE_*)'}
              </dd>
              <p className="text-xs text-slate-600">
                {supabasePublicResolution.configured
                  ? 'ارسال خودکار توکن Firebase به PostgREST'
                  : supabasePublicResolution.reasonFa}
              </p>
            </div>
          </dl>
        </section>

        {/* Interactive Firebase Sign-In & Session Control */}
        <section
          aria-labelledby="firebase-auth-heading"
          className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2
                id="firebase-auth-heading"
                className="text-base sm:text-lg font-semibold text-slate-900"
              >
                احراز هویت کاربر و هندشیک هویت (<bdi dir="ltr">Firebase Auth &amp; U0-2 Handshake</bdi>)
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                ورود واقعی از طریق <bdi dir="ltr">Google Sign-In</bdi> (پاپ‌آپ با پشتیبان خودکار{' '}
                <bdi dir="ltr">Redirect</bdi>) و <bdi dir="ltr">Email/Password</bdi>
              </p>
            </div>
            <div className="text-xs font-mono text-slate-700" dir="ltr">
              {!authInitialized
                ? 'AUTH_STATE: INITIALIZING...'
                : firebaseUser
                  ? `SESSION: ACTIVE (UID: ${firebaseUser.uid})`
                  : 'SESSION: SIGNED_OUT'}
            </div>
          </div>

          {lastSignInAttempt ? (
            <div
              role="status"
              data-testid="auth-attempt-banner"
              className={`p-4 rounded-md border text-sm space-y-1.5 ${
                lastSignInAttempt.status === 'AUTHENTICATED'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : lastSignInAttempt.status === 'BLOCKED'
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : lastSignInAttempt.status === 'REDIRECT_INITIATED'
                      ? 'bg-sky-50 border-sky-200 text-sky-950'
                      : 'bg-red-50 border-red-200 text-red-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{lastSignInAttempt.messageFa}</span>
                <code dir="ltr" className="font-mono text-xs px-2 py-0.5 rounded bg-white/80">
                  {lastSignInAttempt.status} · {lastSignInAttempt.code}
                </code>
              </div>
              <p dir="ltr" className="text-xs font-mono opacity-80 text-right">
                {lastSignInAttempt.technicalDetail}
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Google Sign-In Panel */}
            <div className="border border-slate-200 rounded-md p-4 sm:p-5 space-y-4 bg-slate-50/50">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                  روش اول: ورود با حساب Google (<bdi dir="ltr">Google OAuth 2.0</bdi>)
                </h3>
                <span
                  dir="ltr"
                  className="text-xs font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded"
                >
                  ACTIVE
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                در محیط‌های استاندارد از <code dir="ltr">signInWithPopup</code> استفاده می‌شود و در
                صورت مسدود بودن پاپ‌آپ در <bdi dir="ltr">iframe</bdi>، به صورت خودکار به{' '}
                <code dir="ltr">signInWithRedirect</code> منتقل می‌گردد.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  data-testid="google-popup-signin-btn"
                  onClick={() => void handleGoogleSignIn(false)}
                  disabled={authActionBusy}
                  className="px-4 py-2 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  ورود با Google (Popup + پشتیبان خودکار)
                </button>
                <button
                  type="button"
                  data-testid="google-redirect-signin-btn"
                  onClick={() => void handleGoogleSignIn(true)}
                  disabled={authActionBusy}
                  className="px-3.5 py-2 text-xs sm:text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  ورود با تغییر مسیر مستقیم (Redirect)
                </button>
              </div>
            </div>

            {/* Email/Password Sign-In Panel */}
            <form
              onSubmit={(e) => void handleEmailPasswordSubmit(e)}
              className="border border-slate-200 rounded-md p-4 sm:p-5 space-y-4 bg-slate-50/50"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                  روش دوم: ورود با ایمیل و رمز عبور (<bdi dir="ltr">Email / Password</bdi>)
                </h3>
                <span
                  dir="ltr"
                  className={`text-xs font-mono font-semibold px-2 py-0.5 rounded border ${
                    providerProbe?.emailPasswordStatus === 'ACTIVE'
                      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                      : 'text-amber-800 bg-amber-50 border-amber-300'
                  }`}
                >
                  {providerProbe?.emailPasswordStatus === 'ACTIVE'
                    ? 'ACTIVE'
                    : 'BLOCKED (PASSWORD_LOGIN_DISABLED)'}
                </span>
              </div>

              {providerProbe?.emailPasswordStatus === 'BLOCKED' ? (
                <p className="text-xs text-amber-900 bg-amber-50/90 border border-amber-200 rounded p-2.5 leading-relaxed">
                  توجه: استعلام زنده نشان می‌دهد ارائه‌دهنده{' '}
                  <bdi dir="ltr">Email/Password</bdi> در کنسول Firebase پروژه{' '}
                  <code dir="ltr">{firebasePublicConfig.projectId}</code> هنوز فعال نشده است (
                  <code dir="ltr">PASSWORD_LOGIN_DISABLED</code>). ارسال فرم زیر پاسخ واقعی سرور
                  Firebase را دریافت کرده و وضعیت را به صورت صریح{' '}
                  <strong dir="ltr">BLOCKED</strong> گزارش می‌کند.
                </p>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="radmux-auth-email"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    ایمیل سازمانی
                  </label>
                  <input
                    id="radmux-auth-email"
                    data-testid="email-input"
                    type="email"
                    dir="ltr"
                     autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="operator@arasb.ir"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="radmux-auth-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    رمز عبور
                  </label>
                  <input
                    id="radmux-auth-password"
                    data-testid="password-input"
                    type="password"
                    dir="ltr"
                    autoComplete="current-password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  data-testid="email-password-submit-btn"
                  disabled={authActionBusy}
                  className="px-4 py-2 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  ورود با ایمیل و رمز عبور
                </button>
                {firebaseUser ? (
                  <button
                    type="button"
                    data-testid="signout-btn"
                    onClick={() => void handleSignOut()}
                    disabled={authActionBusy}
                    className="px-3.5 py-2 text-xs sm:text-sm font-medium rounded-md border border-red-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    خروج از نشست (Sign Out)
                  </button>
                ) : null}
              </div>
            </form>
          </div>

          {/* 5-Step Identity Bootstrap & /me Handshake Telemetry */}
          <div className="border-t border-slate-200 pt-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                  زنجیره ۵ مرحله‌ای همگام‌سازی هویت و مستأجر (
                  <bdi dir="ltr">5-Step Bootstrap &amp; /me Handshake</bdi>)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  تضمین عدم ارسال نقش یا <code dir="ltr">firebase_uid</code> از سمت کلاینت (
                  <bdi dir="ltr">ADR-0005</bdi>) و مدیریت دقیق کد{' '}
                  <code dir="ltr">409 AUTH_CLAIMS_REFRESH_REQUIRED</code>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="tenant-slug-input" className="text-xs text-slate-600">
                  شناسه مستأجر (<bdi dir="ltr">x-tenant-slug</bdi>):
                </label>
                <input
                  id="tenant-slug-input"
                  dir="ltr"
                  type="text"
                  value={tenantSlugFilter}
                  onChange={(e) => setTenantSlugFilter(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono text-slate-900 w-36"
                />
                <button
                  type="button"
                  disabled={!firebaseUser || handshakeLoading}
                  onClick={() =>
                    firebaseUser
                      ? void executeIdentityHandshakeForUser(firebaseUser, tenantSlugFilter)
                      : undefined
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  {handshakeLoading ? 'در حال اجرا...' : 'اجرای مجدد هندشیک ۵ مرحله‌ای'}
                </button>
                <button
                  type="button"
                  disabled={!firebaseUser || handshakeLoading}
                  onClick={() => void handleRefreshIdentityMeOnly()}
                  className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  واکشی مستقیم GET /api/v1/identity/me
                </button>
              </div>
            </div>

            {handshakeError ? (
              <div
                role="alert"
                className="p-4 rounded-md border border-red-200 bg-red-50 text-red-950 text-xs sm:text-sm space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span>خطا در پاسخ سرور هویت (/api/v1/identity/*)</span>
                  <code dir="ltr" className="font-mono bg-white px-2 py-0.5 rounded">
                    HTTP {handshakeError.httpStatus ?? 'ERR'} · {handshakeError.apiCode}
                  </code>
                </div>
                <p dir="ltr" className="font-mono text-xs text-right">
                  {handshakeError.message}
                </p>
              </div>
            ) : null}

            <ol className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
              {displayedSteps.map((step) => (
                <li
                  key={step.stepKey}
                  className="border border-slate-200 rounded-md p-3 bg-slate-50/70 flex flex-col justify-between gap-2"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-slate-900">{step.titleFa}</span>
                    </div>
                    <p dir="ltr" className="text-[11px] font-mono text-slate-600 text-right">
                      {step.detail}
                    </p>
                  </div>
                  <div className="pt-1 border-t border-slate-200/80 flex items-center justify-between">
                    <span className="text-slate-500">وضعیت:</span>
                    <code
                      dir="ltr"
                      className={`font-mono font-semibold ${
                        step.status === 'PASS'
                          ? 'text-emerald-700'
                          : step.status === 'FAILED'
                            ? 'text-red-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {step.status}
                    </code>
                  </div>
                </li>
              ))}
            </ol>

            {/* Authenticated Identity & Tenant Context Output */}
            {meSnapshot ? (
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-md p-4 space-y-3 text-xs sm:text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold text-slate-900">
                    پروفایل کاربر و بافت مستأجر تاییدشده از{' '}
                    <code dir="ltr">GET /api/v1/identity/me</code>
                  </h4>
                  <code dir="ltr" className="font-mono text-xs text-emerald-800">
                    requestId: {meSnapshot.requestId}
                  </code>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-emerald-200/70">
                  <div>
                    <dt className="text-xs text-slate-500">شناسه داخلی (app_users.id)</dt>
                    <dd dir="ltr" className="font-mono text-xs font-semibold text-right break-all">
                      {meSnapshot.user.id}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">شناسه اوپک Firebase UID</dt>
                    <dd dir="ltr" className="font-mono text-xs font-semibold text-right break-all">
                      {meSnapshot.user.firebaseUid}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">مستأجر فعال (Active Tenant)</dt>
                    <dd dir="ltr" className="font-mono text-xs font-semibold text-right">
                      {meSnapshot.activeTenant
                        ? `${meSnapshot.activeTenant.tenant_slug} (${meSnapshot.activeTenant.role_slug})`
                        : 'بدون عضویت فعال (۰ مستأجر)'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">تعداد کل عضویت‌های فعال</dt>
                    <dd dir="ltr" className="font-mono text-xs font-semibold text-right">
                      {meSnapshot.memberships.length} membership(s)
                    </dd>
                  </div>
                </dl>
              </div>
            ) : null}

            {/* Supabase Third-Party Auth Direct Data API RLS Probe */}
            {supabaseRlsResult ? (
              <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      تست مستقیم RLS کلاینت Supabase (<bdi dir="ltr">Third-Party Auth JWT</bdi>):
                    </span>
                    <code
                      dir="ltr"
                      className={`font-mono font-semibold px-1.5 py-0.5 rounded ${
                        supabaseRlsResult.status === 'PASS'
                          ? 'bg-emerald-100 text-emerald-800'
                          : supabaseRlsResult.status === 'SKIPPED'
                            ? 'bg-slate-200 text-slate-700'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {supabaseRlsResult.status} · {supabaseRlsResult.code}
                    </code>
                  </div>
                  <p className="text-slate-600">{supabaseRlsResult.messageFa}</p>
                </div>
                <button
                  type="button"
                  disabled={!firebaseUser || !meSnapshot || supabaseRlsLoading}
                  onClick={() => void handleProbeSupabaseRls()}
                  className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {supabaseRlsLoading ? 'در حال بررسی...' : 'تست مجدد RLS کلاینت'}
                </button>
              </div>
            ) : null}
          </div>
        </section>

        <section
          aria-labelledby="liveness-heading"
          className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2
                id="liveness-heading"
                className="text-base sm:text-lg font-semibold text-slate-900"
              >
                بررسی زنده بودن تابع سرورلس (<bdi dir="ltr">Process Liveness Check</bdi>)
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                فراخوانی مستقیم مسیر{' '}
                <code dir="ltr" className="font-mono text-slate-800">
                  GET /api/health
                </code>{' '}
                (بررسی پایه بدون وابستگی به دیتابیس یا کلیدهای خارجی)
              </p>
            </div>
            <button
              type="button"
              onClick={() => void checkHealthEndpoint()}
              disabled={healthState.loading}
              className="px-4 py-2 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 cursor-pointer shrink-0"
            >
              {healthState.loading ? (
                'در حال بررسی...'
              ) : (
                <span>
                  بررسی مجدد <bdi dir="ltr">/api/health</bdi>
                </span>
              )}
            </button>
          </div>

          {healthState.errorMessage ? (
            <div
              role="alert"
              className="pt-4 border-t border-red-200 text-red-800 text-sm space-y-1"
            >
              <p className="font-semibold">خطا در دریافت پاسخ سلامت سرویس</p>
              <p>{healthState.errorMessage}</p>
            </div>
          ) : (
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-5 border-t border-slate-200 text-sm">
              <div>
                <dt className="text-xs text-slate-500">وضعیت پاسخ HTTP</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono font-semibold text-slate-900 tabular-nums text-right"
                >
                  {healthState.loading && healthState.httpStatus === null
                    ? '...'
                    : `${healthState.httpStatus ?? '—'} (${
                        healthState.payload?.ok ? 'ok: true' : 'ok: false'
                      })`}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">شناسه سرویس (Service)</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono font-semibold text-slate-900 tabular-nums text-right"
                >
                  {healthState.payload?.service ?? '—'}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">دامنه بررسی (Scope &amp; Phase)</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono font-semibold text-slate-900 tabular-nums text-right whitespace-nowrap"
                >
                  {healthState.payload
                    ? `${healthState.payload.phase ?? '—'} · ${
                        healthState.payload.scope ?? '—'
                      }`
                    : '—'}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">زمان سرور (ISO-8601 Timestamp)</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums text-right break-all"
                >
                  {healthState.payload?.timestamp ?? '—'}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section aria-labelledby="boundaries-heading" className="space-y-4">
          <div className="space-y-1">
            <h2
              id="boundaries-heading"
              className="text-base sm:text-lg font-semibold text-slate-900"
            >
              مرزبندی معماری و وضعیت واقعی مولفه‌ها
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              وضعیت صادقانه زیرساخت‌ها پس از ادغام <bdi dir="ltr">PR #1 (U0-2)</bdi> و اتصال کلاینت{' '}
              <bdi dir="ltr">Firebase Auth</bdi>
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {ARCHITECTURE_BOUNDARIES.map((item) => (
              <div
                key={item.index}
                className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span className="text-slate-400 tabular-nums">{item.index}.</span>
                    <span>{item.layer}</span>
                  </div>
                  <p dir="ltr" className="text-xs font-mono text-slate-600 text-right">
                    {item.target}
                  </p>
                </div>

                <div className="text-xs text-slate-600 md:text-left space-y-1 shrink-0">
                  <p className="font-medium text-slate-800">
                    {item.phase0StatusPrefix}
                    {item.phase0CodeToken ? (
                      <code dir="ltr" className="font-mono text-slate-900">
                        {item.phase0CodeToken}
                      </code>
                    ) : null}
                    {item.phase0StatusSuffix}
                  </p>
                  <p className="text-slate-500">برنامه بعدی: {item.nextPhase}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>
            <bdi dir="ltr">RADMUX AI Support &amp; Sales OS</bdi> — یکپارچه‌سازی احراز هویت{' '}
            <bdi dir="ltr">U0-2</bdi>
          </span>
          <span>
            انتساب <bdi dir="ltr">tenant_owner</bdi>: نیازمند ثبت اولین کاربر در{' '}
            <code dir="ltr">app_users</code> و مجوز صریح مالک
          </span>
        </div>
      </footer>
    </div>
  );
}
