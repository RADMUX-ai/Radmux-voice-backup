/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  AccessPendingBanner,
  SampleDataModeControlBar,
} from './components/feedback/WorkspaceStates.tsx';
import { AiAssistantSection } from './features/assistant/AiAssistantSection.tsx';
import { ConversationsInboxSection } from './features/conversations/ConversationsInboxSection.tsx';
import { CustomerPortalView } from './features/customer-portal/CustomerPortalView.tsx';
import { CustomersCrmSection } from './features/customers/CustomersCrmSection.tsx';
import { OverviewSection } from './features/dashboard/OverviewSection.tsx';
import {
  CANONICAL_RBAC_ROLES,
  SAMPLE_CONVERSATIONS,
  SAMPLE_KNOWLEDGE_DOCUMENTS,
  SAMPLE_TEAM_MEMBERS,
  SAMPLE_TICKETS,
  SAMPLE_VOICE_TRANSCRIPT_FIXTURE,
} from './features/fixtures/arasb-sample-data.ts';
import { IdentityDiagnosticsSection } from './features/identity/IdentityDiagnosticsSection.tsx';
import { KnowledgeBaseSection } from './features/knowledge/KnowledgeBaseSection.tsx';
import {
  SettingsSection,
  TeamSection,
} from './features/team/TeamAndSettingsSection.tsx';
import { TicketsManagementSection } from './features/tickets/TicketsManagementSection.tsx';
import { VoiceWorkspaceSection } from './features/voice/VoiceWorkspaceSection.tsx';
import { WebsiteWidgetSection } from './features/widget/WebsiteWidgetSection.tsx';
import { ProductHealthCenterSection } from './features/health/ProductHealthCenterSection.tsx';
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
import type {
  OperatorNavKey,
  WorkspaceSurfaceMode,
} from './types/workspace.ts';
import {
  hasVerifiedActiveTenantMembership,
  resolveEffectiveDemoFixturesEnabled,
} from './utils/workspace-domain.ts';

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

interface NavItemConfig {
  key: OperatorNavKey;
  labelFa: string;
  subtitleFa: string;
  groupLabelFa: string;
  badgeCount?: number;
}

export default function App() {
  const isDevRuntime = Boolean(import.meta.env.DEV);

  // Workspace shell navigation & surface state
  const [surfaceMode, setSurfaceMode] = useState<WorkspaceSurfaceMode>(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname;
      const params = new URLSearchParams(window.location.search);
      if (
        path.startsWith('/portal') ||
        params.get('surface') === 'customer_portal' ||
        params.get('portal') === '1'
      ) {
        return 'customer_portal';
      }
    }
    return 'operator_workspace';
  });
  const [activeNav, setActiveNav] = useState<OperatorNavKey>('overview');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [devFixturesRequested, setDevFixturesRequested] = useState<boolean>(true);
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [widgetToastMessage, setWidgetToastMessage] = useState<string | null>(null);

  const demoFixturesEnabled = resolveEffectiveDemoFixturesEnabled(
    isDevRuntime,
    devFixturesRequested,
  );

  // Preserved U0-2 / U0-3 Health, Firebase Auth, 5-Step Bootstrap & Supabase RLS State
  const [healthState, setHealthState] = useState<HealthCheckState>({
    loading: true,
    httpStatus: null,
    payload: null,
    errorMessage: null,
    checkedAtIso: null,
  });

  const firebasePublicConfig = resolvePublicFirebaseWebConfig();
  const supabasePublicResolution = resolvePublicSupabaseBrowserConfig();

  const [providerProbe, setProviderProbe] =
    useState<FirebaseLiveProviderProbeResult | null>(null);
  const [providerProbeLoading, setProviderProbeLoading] = useState<boolean>(true);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [firebaseIdToken, setFirebaseIdToken] = useState<string | null>(null);
  const [authInitialized, setAuthInitialized] = useState<boolean>(false);
  const [authActionBusy, setAuthActionBusy] = useState<boolean>(false);
  const [lastSignInAttempt, setLastSignInAttempt] =
    useState<FirebaseSignInAttemptResult | null>(null);

  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [tenantSlugFilter, setTenantSlugFilter] = useState<string>('arasb-diesel');

  const [handshakeLoading, setHandshakeLoading] = useState<boolean>(false);
  const [handshakeResult, setHandshakeResult] =
    useState<CompleteIdentityHandshakeResult | null>(null);
  const [handshakeError, setHandshakeError] = useState<{
    httpStatus: number | null;
    apiCode: string;
    message: string;
  } | null>(null);
  const [meSnapshot, setMeSnapshot] = useState<IdentityMeSuccessPayload | null>(
    null,
  );

  const [supabaseRlsResult, setSupabaseRlsResult] =
    useState<SupabaseRlsProbeResult | null>(null);
  const [supabaseRlsLoading, setSupabaseRlsLoading] = useState<boolean>(false);

  // Keep Auth subscription stable and deduplicate the identity handshake per Firebase UID (ADR-P0-012).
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
        status: 'SKIPPED',
        code: 'SKIPPED_IDENTITY_HANDSHAKE_PENDING',
        messageFa:
          'ابتدا باید Bootstrap و GET /me با موفقیت تکمیل شوند؛ سپس آزمون RLS اجرا می‌شود.',
        tenantsVisibleCount: null,
        tenantsSample: [],
        technicalDetail:
          'Waiting for a refreshed Firebase ID token and verified membership context.',
      });

      try {
        const cleanSlug =
          (targetTenantSlug ?? tenantSlugFilterRef.current).trim() || undefined;
        const outcome = await completeIdentitySessionHandshake(activeUser, {
          tenantSlug: cleanSlug,
        });
        if (activeAuthUidRef.current !== uid) return;

        setHandshakeResult(outcome);
        setMeSnapshot(outcome.me);
        const refreshedToken = await activeUser.getIdToken();
        if (activeAuthUidRef.current === uid) setFirebaseIdToken(refreshedToken);

        // RLS is strictly sequenced after bootstrap, possible forced token refresh,
        // the single retry, and GET /me.
        setSupabaseRlsLoading(true);
        try {
          const rls = await probeAuthenticatedSupabaseTenantRls(activeUser, {
            memberships: outcome.me.memberships,
          });
          if (activeAuthUidRef.current === uid) setSupabaseRlsResult(rls);
        } finally {
          if (activeAuthUidRef.current === uid) setSupabaseRlsLoading(false);
        }
      } catch (err) {
        if (activeAuthUidRef.current !== uid) return;
        if (err instanceof IdentityBootstrapHttpError) {
          setHandshakeError({
            httpStatus: err.httpStatus,
            apiCode: err.apiCode,
            message: err.message,
          });
        } else {
          setHandshakeError({
            httpStatus: null,
            apiCode: 'HANDSHAKE_RUNTIME_ERROR',
            message: err instanceof Error ? err.message : String(err),
          });
        }
        setSupabaseRlsResult({
          status: 'SKIPPED',
          code: 'SKIPPED_IDENTITY_HANDSHAKE_FAILED',
          messageFa:
            'به دلیل تکمیل نشدن هندشیک هویت، آزمون Supabase RLS اجرا نشد.',
          tenantsVisibleCount: null,
          tenantsSample: [],
          technicalDetail:
            'Identity bootstrap or GET /me did not complete successfully.',
        });
      } finally {
        inFlightHandshakeUidsRef.current.delete(uid);
        if (activeAuthUidRef.current === uid) setHandshakeLoading(false);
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
        if (activeAuthUidRef.current === firebaseUser.uid) {
          setSupabaseRlsResult(rls);
        }
      } finally {
        if (activeAuthUidRef.current === firebaseUser.uid) {
          setSupabaseRlsLoading(false);
        }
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
        status: 'SKIPPED',
        code: 'SKIPPED_NO_FIREBASE_USER',
        messageFa: 'کاربر Firebase وارد نشده است؛ آزمون RLS اجرا نشد.',
        tenantsVisibleCount: null,
        tenantsSample: [],
        technicalDetail: 'No active Firebase user.',
      });
      return;
    }
    if (!meSnapshot) {
      setSupabaseRlsResult({
        status: 'SKIPPED',
        code: 'SKIPPED_IDENTITY_CONTEXT_REQUIRED',
        messageFa:
          'ابتدا باید هندشیک هویت و دریافت عضویت‌های تأییدشده تکمیل شود.',
        tenantsVisibleCount: null,
        tenantsSample: [],
        technicalDetail: 'Verified GET /me membership context is not available.',
      });
      return;
    }
    setSupabaseRlsLoading(true);
    try {
      const result = await probeAuthenticatedSupabaseTenantRls(firebaseUser, {
        memberships: meSnapshot.memberships,
      });
      if (activeAuthUidRef.current === firebaseUser.uid) {
        setSupabaseRlsResult(result);
      }
    } finally {
      if (activeAuthUidRef.current === firebaseUser.uid) {
        setSupabaseRlsLoading(false);
      }
    }
  }, [firebaseUser, meSnapshot]);

  useEffect(() => {
    void checkHealthEndpoint();
    void refreshProviderProbe();
  }, [checkHealthEndpoint, refreshProviderProbe]);

  useEffect(() => {
    let active = true;
    void consumeGoogleRedirectResult().then((redirectAttempt) => {
      if (active && redirectAttempt) setLastSignInAttempt(redirectAttempt);
    });

    const unsubscribe = subscribeToFirebaseAuthState((currentUser) => {
      if (!active) return;
      activeAuthUidRef.current = currentUser?.uid ?? null;
      setFirebaseUser(currentUser);
      setAuthInitialized(true);
      setHandshakeLoading(false);
      setSupabaseRlsLoading(false);

      if (currentUser) {
        void currentUser
          .getIdToken()
          .then((token) => {
            if (active && activeAuthUidRef.current === currentUser.uid) {
              setFirebaseIdToken(token);
            }
          })
          .catch(() => {
            if (active && activeAuthUidRef.current === currentUser.uid) {
              setFirebaseIdToken(null);
            }
          });
        if (processedAuthUidRef.current === currentUser.uid) return;
        processedAuthUidRef.current = currentUser.uid;
        void executeIdentityHandshakeForUser(currentUser);
      } else {
        processedAuthUidRef.current = null;
        setFirebaseIdToken(null);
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
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [executeIdentityHandshakeForUser]);

  const handleGoogleSignIn = async (preferRedirect: boolean) => {
    setAuthActionBusy(true);
    setHandshakeError(null);
    try {
      const attempt = await signInWithGoogleWithRedirectFallback({
        preferRedirect,
      });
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
      setFirebaseIdToken(null);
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

  const hasVerifiedMembership = hasVerifiedActiveTenantMembership(meSnapshot);

  const navItems: readonly NavItemConfig[] = useMemo(
    () => [
      {
        key: 'overview',
        labelFa: 'نمای کلی عملیات',
        subtitleFa: 'شاخص‌های پشتیبانی و فروش',
        groupLabelFa: 'عملیات روزانه',
      },
      {
        key: 'conversations',
        labelFa: 'صندوق گفتگوها',
        subtitleFa: 'اینباکس ۳ ستونی چت و صوت',
        groupLabelFa: 'عملیات روزانه',
        badgeCount: demoFixturesEnabled ? SAMPLE_CONVERSATIONS.length : undefined,
      },
      {
        key: 'customers',
        labelFa: 'پرونده مشتریان (CRM)',
        subtitleFa: 'مشتریان ناوگانی و حافظه',
        groupLabelFa: 'عملیات روزانه',
      },
      {
        key: 'tickets',
        labelFa: 'مدیریت تیکت‌ها',
        subtitleFa: 'چرخه ۷ وضعیتی پیگیری',
        groupLabelFa: 'عملیات روزانه',
        badgeCount: demoFixturesEnabled ? SAMPLE_TICKETS.length : undefined,
      },
      {
        key: 'knowledge',
        labelFa: 'پایگاه دانش (RAG)',
        subtitleFa: 'اسناد، بخشنامه‌ها و قیمت',
        groupLabelFa: 'هوش مصنوعی و دانش',
        badgeCount: demoFixturesEnabled
          ? SAMPLE_KNOWLEDGE_DOCUMENTS.length
          : undefined,
      },
      {
        key: 'assistant',
        labelFa: 'عملیات دستیار هوشمند',
        subtitleFa: 'سیاست‌ها، ابزارها و استنادات',
        groupLabelFa: 'هوش مصنوعی و دانش',
      },
      {
        key: 'widget',
        labelFa: 'ویجت وب‌سایت',
        subtitleFa: 'اسکریپت نصب و شبیه‌ساز زنده',
        groupLabelFa: 'هوش مصنوعی و دانش',
      },
      {
        key: 'voice',
        labelFa: 'تماس صوتی (Gemini Live)',
        subtitleFa: 'کنسول ۸ حالته صوتی و رونوشت',
        groupLabelFa: 'هوش مصنوعی و دانش',
      },
      {
        key: 'team',
        labelFa: 'تیم و سطوح دسترسی',
        subtitleFa: '۶ نقش استاندارد RBAC',
        groupLabelFa: 'سازمان و زیرساخت',
      },
      {
        key: 'settings',
        labelFa: 'تنظیمات مستأجر',
        subtitleFa: '۱۰ بخش پیکربندی آراسب دیزل',
        groupLabelFa: 'سازمان و زیرساخت',
      },
      {
        key: 'health',
        labelFa: 'سلامت و پیشرفت محصول',
        subtitleFa: 'ماتریس LIVE / PARTIAL / DEMO',
        groupLabelFa: 'سازمان و زیرساخت',
      },
      {
        key: 'identity',
        labelFa: 'احراز هویت و ممیزی سیستم',
        subtitleFa: 'Firebase Auth + U0-2 + RLS',
        groupLabelFa: 'سازمان و زیرساخت',
      },
    ],
    [demoFixturesEnabled],
  );

  const currentNavMeta =
    navItems.find((item) => item.key === activeNav) ?? navItems[0];

  const handleSelectNav = (target: OperatorNavKey) => {
    setSurfaceMode('operator_workspace');
    setActiveNav(target);
    setMobileDrawerOpen(false);
  };

  const handleGlobalSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = globalSearchQuery.trim();
    if (!q) return;
    if (q.toUpperCase().startsWith('SRC-')) {
      handleSelectNav('knowledge');
    } else if (q.toUpperCase().startsWith('TCK-')) {
      handleSelectNav('tickets');
    } else if (q.toUpperCase().startsWith('CONV-')) {
      handleSelectNav('conversations');
    } else {
      handleSelectNav('conversations');
    }
  };

  return (
    <div
      dir="rtl"
      lang="fa"
      className="min-h-screen bg-slate-50 text-slate-900 flex flex-col overflow-x-hidden"
    >
      {/* Top Global Workspace Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          {/* Right: Mobile menu button + Brand & Tenant Context */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {surfaceMode === 'operator_workspace' ? (
              <button
                type="button"
                data-testid="mobile-nav-trigger"
                aria-label="باز کردن منوی ناوبری"
                aria-expanded={mobileDrawerOpen}
                onClick={() => setMobileDrawerOpen((prev) => !prev)}
                className="lg:hidden px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                منو
              </button>
            ) : null}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xs sm:text-base font-bold text-slate-900 truncate">
                  <bdi dir="ltr">RADMUX AI Support &amp; Sales OS</bdi>
                </h1>
                <span className="hidden md:inline-block text-slate-300" aria-hidden="true">
                  ×
                </span>
                <span className="hidden md:inline-block text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded truncate">
                  گروه خودرویی آراسب دیزل (<bdi dir="ltr">arasb-diesel</bdi>)
                </span>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block truncate">
                سیستم‌عامل چندمستأجری فروش و پشتیبانی هوشمند · نسخه{' '}
                <bdi dir="ltr">0.2.0-ui.a1</bdi>
              </p>
            </div>
          </div>

          {/* Middle: Quick Search Entry Point (Desktop) */}
          {surfaceMode === 'operator_workspace' ? (
            <form
              onSubmit={handleGlobalSearchSubmit}
              className="hidden xl:flex items-center gap-2 w-80"
            >
              <label htmlFor="workspace-global-search" className="sr-only">
                جستجوی سریع در فضای کاری
              </label>
              <input
                id="workspace-global-search"
                type="search"
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="جستجوی کد گفتگو (CONV)، تیکت (TCK) یا سند (SRC)..."
                className="w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:bg-white focus:border-slate-900 focus:outline-none"
              />
            </form>
          ) : null}

          {/* Left: Surface Mode Switcher, Notifications & Session Status */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="تغییر محیط کاربری"
              className="flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200"
            >
              <button
                type="button"
                data-testid="switch-operator-workspace-btn"
                onClick={() => setSurfaceMode('operator_workspace')}
                className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  surfaceMode === 'operator_workspace'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                فضای اپراتور
              </button>
              <button
                type="button"
                data-testid="switch-customer-portal-btn"
                onClick={() => setSurfaceMode('customer_portal')}
                className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  surfaceMode === 'customer_portal'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                درگاه مشتری
              </button>
            </div>

            {/* Notification Area */}
            <div className="relative">
              <button
                type="button"
                aria-label="اعلان‌های عملیاتی"
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((prev) => !prev)}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer flex items-center gap-1.5"
              >
                <span>اعلان‌ها</span>
                <span className="font-mono text-[11px] bg-slate-100 text-slate-800 px-1.5 py-0.2 rounded tabular-nums">
                  {demoFixturesEnabled ? '۲' : '۰'}
                </span>
              </button>

              {notificationsOpen ? (
                <div className="absolute left-0 mt-2 w-80 bg-white border border-slate-200 rounded-lg shadow-lg p-3.5 z-40 text-xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-bold text-slate-900">مرکز اعلان‌های عملیاتی</span>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      بستن
                    </button>
                  </div>
                  {demoFixturesEnabled ? (
                    <ul className="space-y-2">
                      <li className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-950">
                        <p className="font-semibold">
                          ارجاع فوری تیکت TCK-1405-880 (نمونه توسعه)
                        </p>
                        <p className="text-[11px] mt-0.5">
                          ابهام در ستون مبلغ چک‌های بخشنامه SHA-061 نیازمند بررسی سرپرست فروش است.
                        </p>
                      </li>
                      <li className="p-2 rounded bg-slate-50 border border-slate-200 text-slate-800">
                        <p className="font-semibold">
                          سند SRC-SAI-081 در انتظار تعیین تاریخ پایان اعتبار
                        </p>
                      </li>
                    </ul>
                  ) : (
                    <p className="text-slate-600 py-2">
                      در حالت داده واقعی، هیچ اعلان خوانده‌نشده‌ای برای این نشست ثبت نشده است.
                    </p>
                  )}
                </div>
              ) : null}
            </div>

            {/* User Session / Profile Status Button */}
            <button
              type="button"
              data-testid="header-identity-status-btn"
              onClick={() => handleSelectNav('identity')}
              className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                firebaseUser && hasVerifiedMembership
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : firebaseUser
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  firebaseUser && hasVerifiedMembership
                    ? 'bg-emerald-500'
                    : firebaseUser
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              <span>
                {!authInitialized
                  ? 'در حال بررسی...'
                  : firebaseUser
                    ? hasVerifiedMembership
                      ? 'عضویت فعال'
                      : 'واردشده (بدون عضویت)'
                    : 'ورود اپراتور'}
              </span>
            </button>
          </div>
        </div>

        {/* Mobile Drawer Navigation */}
        {surfaceMode === 'operator_workspace' && mobileDrawerOpen ? (
          <nav
            aria-label="ناوبری موبایل"
            data-testid="mobile-navigation-drawer"
            className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-2"
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {navItems.map((item) => {
                const isSelected = activeNav === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelectNav(item.key)}
                    className={`text-right px-3 py-2 rounded-md text-xs font-semibold border transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{item.labelFa}</span>
                    {item.badgeCount !== undefined ? (
                      <span
                        className={`font-mono text-[10px] px-1.5 py-0.2 rounded tabular-nums ${
                          isSelected
                            ? 'bg-slate-700 text-white'
                            : 'bg-slate-200 text-slate-800'
                        }`}
                      >
                        {item.badgeCount}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : null}
      </header>

      {/* Main Body: Customer Portal vs Operator Workspace Shell */}
      {surfaceMode === 'customer_portal' ? (
        <main className="flex-1">
          <CustomerPortalView
            idToken={firebaseIdToken}
            onSwitchToOperatorWorkspace={() =>
              setSurfaceMode('operator_workspace')
            }
          />
        </main>
      ) : (
        <div className="max-w-[1600px] w-full mx-auto flex-1 flex items-start">
          {/* Desktop Right-Hand RTL Sidebar */}
          <aside
            aria-label="منوی اصلی فضای کاری اپراتور"
            className="hidden lg:flex lg:flex-col w-64 shrink-0 border-l border-slate-200 bg-white min-h-[calc(100vh-57px)] p-4 justify-between"
          >
            <div className="space-y-5">
              {/* Workspace Identity Summary Box */}
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/80 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">مستأجر هدف:</span>
                  <code dir="ltr" className="font-mono font-bold text-slate-900">
                    arasb-diesel
                  </code>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">وضعیت دسترسی:</span>
                  <span className="font-semibold text-slate-800">
                    {hasVerifiedMembership
                      ? meSnapshot?.activeTenant?.role_slug ?? 'عضو فعال'
                      : 'در انتظار تخصیص (۰ عضویت)'}
                  </span>
                </div>
              </div>

              {/* Grouped Primary Navigation */}
              {(['عملیات روزانه', 'هوش مصنوعی و دانش', 'سازمان و زیرساخت'] as const).map(
                (groupName) => (
                  <div key={groupName} className="space-y-1">
                    <p className="px-2.5 text-[11px] font-bold text-slate-400">
                      {groupName}
                    </p>
                    <ul className="space-y-1">
                      {navItems
                        .filter((item) => item.groupLabelFa === groupName)
                        .map((item) => {
                          const isSelected = activeNav === item.key;
                          return (
                            <li key={item.key}>
                              <button
                                type="button"
                                data-testid={`nav-item-${item.key}`}
                                onClick={() => handleSelectNav(item.key)}
                                className={`w-full text-right px-3 py-2 rounded-md transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                                  isSelected
                                    ? 'bg-slate-900 text-white'
                                    : 'text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold truncate">
                                    {item.labelFa}
                                  </p>
                                  <p
                                    className={`text-[10px] truncate ${
                                      isSelected ? 'text-slate-300' : 'text-slate-500'
                                    }`}
                                  >
                                    {item.subtitleFa}
                                  </p>
                                </div>
                                {item.badgeCount !== undefined ? (
                                  <span
                                    className={`font-mono text-[11px] px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                                      isSelected
                                        ? 'bg-slate-700 text-white'
                                        : 'bg-slate-200/80 text-slate-800'
                                    }`}
                                  >
                                    {item.badgeCount}
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                    </ul>
                  </div>
                ),
              )}
            </div>

            {/* Sidebar Footer Metadata */}
            <div className="pt-4 border-t border-slate-200 text-[11px] text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">معماری امنیتی فعال:</p>
              <p dir="ltr" className="font-mono text-[10px] text-right">
                Firebase Auth + Supabase PG17 RLS
              </p>
              <p dir="ltr" className="font-mono text-[10px] text-right">
                Zero-Firestore (ADR-0002)
              </p>
            </div>
          </aside>

          {/* Main Content Workspace Area */}
          <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 space-y-5">
            {/* Breadcrumb & Page Context Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-200 pb-3">
              <nav aria-label="مسیر صفحه" className="text-xs text-slate-500 flex items-center gap-1.5">
                <span>فضای کاری آراسب دیزل</span>
                <span aria-hidden="true">/</span>
                <span>{currentNavMeta.groupLabelFa}</span>
                <span aria-hidden="true">/</span>
                <span className="font-bold text-slate-900">{currentNavMeta.labelFa}</span>
              </nav>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500">منبع داده فعلی:</span>
                <span
                  className={`font-semibold px-2 py-0.5 rounded border ${
                    demoFixturesEnabled
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  {demoFixturesEnabled
                    ? 'پیش‌نمایش نمونه توسعه (DEV Sample Fixtures)'
                    : 'حالت واقعی سرور (Live Verified)'}
                </span>
              </div>
            </div>

            {/* DEV-Only Sample Fixture Toggle Control Bar */}
            <SampleDataModeControlBar
              isDevRuntime={isDevRuntime}
              demoFixturesEnabled={demoFixturesEnabled}
              onToggleDemoFixtures={setDevFixturesRequested}
            />

            {/* Access Pending / Unassigned Membership Banner (When no active tenant membership exists) */}
            {activeNav !== 'identity' ? (
              <AccessPendingBanner
                authInitialized={authInitialized}
                firebaseUserEmail={firebaseUser?.email ?? null}
                firebaseUserUid={firebaseUser?.uid ?? null}
                meSnapshot={meSnapshot}
                handshakeLoading={handshakeLoading}
                onNavigateToIdentity={() => handleSelectNav('identity')}
                onSignOut={() => void handleSignOut()}
              />
            ) : null}

            {/* Active Workspace View */}
            {activeNav === 'overview' ? (
              <OverviewSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
              />
            ) : null}

            {activeNav === 'conversations' ? (
              <ConversationsInboxSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
                idToken={firebaseIdToken}
              />
            ) : null}

            {activeNav === 'customers' ? (
              <CustomersCrmSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
              />
            ) : null}

            {activeNav === 'tickets' ? (
              <TicketsManagementSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
                idToken={firebaseIdToken}
              />
            ) : null}

            {activeNav === 'knowledge' ? (
              <KnowledgeBaseSection
                documents={demoFixturesEnabled ? SAMPLE_KNOWLEDGE_DOCUMENTS : []}
                idToken={firebaseIdToken}
                isSampleDataActive={demoFixturesEnabled}
                isDevelopmentBuild={isDevRuntime}
                onEnableSampleData={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
              />
            ) : null}

            {activeNav === 'assistant' ? (
              <AiAssistantSection
                documents={demoFixturesEnabled ? SAMPLE_KNOWLEDGE_DOCUMENTS : []}
                idToken={firebaseIdToken}
                isSampleDataActive={demoFixturesEnabled}
                onNavigate={handleSelectNav}
              />
            ) : null}

            {activeNav === 'widget' ? (
              <div className="space-y-3" data-testid="website-widget-section">
                {widgetToastMessage ? (
                  <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-medium text-sky-900">
                    {widgetToastMessage}
                  </div>
                ) : null}
                <WebsiteWidgetSection
                  idToken={firebaseIdToken}
                  onNotify={(msg) => setWidgetToastMessage(msg)}
                />
              </div>
            ) : null}

            {activeNav === 'voice' ? (
              <VoiceWorkspaceSection
                sampleTranscript={
                  demoFixturesEnabled ? SAMPLE_VOICE_TRANSCRIPT_FIXTURE : []
                }
                idToken={firebaseIdToken}
                isSampleDataActive={demoFixturesEnabled}
                isDevelopmentBuild={isDevRuntime}
                onEnableSampleData={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
              />
            ) : null}

            {activeNav === 'team' ? (
              <TeamSection
                roles={CANONICAL_RBAC_ROLES}
                sampleMembers={demoFixturesEnabled ? SAMPLE_TEAM_MEMBERS : []}
                meSnapshot={meSnapshot}
                isSampleDataActive={demoFixturesEnabled}
                isDevelopmentBuild={isDevRuntime}
                onEnableSampleData={() => setDevFixturesRequested(true)}
                onNavigate={handleSelectNav}
              />
            ) : null}

            {activeNav === 'settings' ? <SettingsSection /> : null}

            {activeNav === 'health' ? (
              <ProductHealthCenterSection idToken={firebaseIdToken} />
            ) : null}

            {activeNav === 'identity' ? (
              <IdentityDiagnosticsSection
                firebasePublicConfig={firebasePublicConfig}
                supabasePublicResolution={supabasePublicResolution}
                providerProbe={providerProbe}
                providerProbeLoading={providerProbeLoading}
                onRefreshProviderProbe={() => void refreshProviderProbe()}
                authInitialized={authInitialized}
                firebaseUserEmail={firebaseUser?.email ?? null}
                firebaseUserUid={firebaseUser?.uid ?? null}
                authActionBusy={authActionBusy}
                lastSignInAttempt={lastSignInAttempt}
                emailInput={emailInput}
                passwordInput={passwordInput}
                onEmailChange={setEmailInput}
                onPasswordChange={setPasswordInput}
                onGoogleSignIn={(preferRedirect) =>
                  void handleGoogleSignIn(preferRedirect)
                }
                onEmailPasswordSubmit={(e) => void handleEmailPasswordSubmit(e)}
                onSignOut={() => void handleSignOut()}
                tenantSlugFilter={tenantSlugFilter}
                onTenantSlugFilterChange={setTenantSlugFilter}
                handshakeLoading={handshakeLoading}
                handshakeResult={handshakeResult}
                handshakeError={handshakeError}
                displayedSteps={displayedSteps}
                meSnapshot={meSnapshot}
                onRetryFullHandshake={() =>
                  firebaseUser
                    ? void executeIdentityHandshakeForUser(
                        firebaseUser,
                        tenantSlugFilter,
                      )
                    : undefined
                }
                onRefreshMeOnly={() => void handleRefreshIdentityMeOnly()}
                supabaseRlsResult={supabaseRlsResult}
                supabaseRlsLoading={supabaseRlsLoading}
                onProbeSupabaseRls={() => void handleProbeSupabaseRls()}
                healthState={healthState}
                onCheckHealth={() => void checkHealthEndpoint()}
              />
            ) : null}
          </main>
        </div>
      )}

      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>
            <bdi dir="ltr">RADMUX AI Support &amp; Sales OS × ARASB DIESEL</bdi> — معماری فرانت‌اند{' '}
            <bdi dir="ltr">UI-A1</bdi> و یکپارچه‌سازی هویت <bdi dir="ltr">U0-2 / U0-3</bdi>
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
