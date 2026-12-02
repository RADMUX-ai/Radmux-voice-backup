import { lazy, Suspense, type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  LayoutDashboard,
  MessageSquare,
  Users,
  TicketCheck,
  BookOpen,
  Sparkles,
  Radio,
  UserCog,
  BarChart3,
  Settings,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Bell,
  Menu,
  X,
  Check,
  ShieldCheck,
  LogOut,
} from 'lucide-react';
import {
  completeIdentitySessionHandshake,
  fetchAuthenticatedIdentityMe,
  IdentityBootstrapHttpError,
  IdentityHandshakeEpoch,
  type CompleteIdentityHandshakeResult,
  type IdentityHandshakeStepRecord,
  type IdentityMeSuccessPayload,
} from './auth/identity-bootstrap.ts';
import {
  getFirebaseAppCheckToken,
  getFirebaseWebAuth,
  isLikelyWebKitPopupRestricted,
  probeFirebaseProvidersLive,
  resolvePublicFirebaseWebConfig,
  signInWithEmailPassword,
  consumeGoogleRedirectResult,
  signInWithGoogleWithRedirectFallback,
  signOutFirebaseUser,
  subscribeToFirebaseAuthState,
  type FirebaseLiveProviderProbeResult,
  type FirebaseSignInAttemptResult,
} from './lib/firebase/client.ts';
import { resolvePublicSupabaseBrowserConfig } from './lib/supabase/public-config.ts';
import type { SupabaseRlsProbeResult } from './lib/supabase/client.ts';
import type { OperatorNavKey } from './types/workspace.ts';
// Route-level code splitting: keep login/authentication eager, load operational workspaces on demand.
const OverviewSection = lazy(() =>
  import('./features/dashboard/OverviewSection.tsx').then((module) => ({ default: module.OverviewSection })),
);
const ConversationsInboxSection = lazy(() =>
  import('./features/conversations/ConversationsInboxSection.tsx').then((module) => ({ default: module.ConversationsInboxSection })),
);
const CustomersCrmSection = lazy(() =>
  import('./features/customers/CustomersCrmSection.tsx').then((module) => ({ default: module.CustomersCrmSection })),
);
const TicketsManagementSection = lazy(() =>
  import('./features/tickets/TicketsManagementSection.tsx').then((module) => ({ default: module.TicketsManagementSection })),
);
const KnowledgeBaseSection = lazy(() =>
  import('./features/knowledge/KnowledgeBaseSection.tsx').then((module) => ({ default: module.KnowledgeBaseSection })),
);
const AiAssistantSection = lazy(() =>
  import('./features/assistant/AiAssistantSection.tsx').then((module) => ({ default: module.AiAssistantSection })),
);
const ChannelsSection = lazy(() =>
  import('./features/channels/ChannelsSection.tsx').then((module) => ({ default: module.ChannelsSection })),
);
const TeamSection = lazy(() =>
  import('./features/team/TeamAndSettingsSection.tsx').then((module) => ({ default: module.TeamSection })),
);
const AnalyticsSection = lazy(() =>
  import('./features/team/TeamAndSettingsSection.tsx').then((module) => ({ default: module.AnalyticsSection })),
);
const WorkspaceSettingsSection = lazy(() =>
  import('./features/team/TeamAndSettingsSection.tsx').then((module) => ({ default: module.WorkspaceSettingsSection })),
);
const IdentityDiagnosticsSection = lazy(() =>
  import('./features/identity/IdentityDiagnosticsSection.tsx').then((module) => ({ default: module.IdentityDiagnosticsSection })),
);
const ProductHealthCenterSection = lazy(() =>
  import('./features/health/ProductHealthCenterSection.tsx').then((module) => ({ default: module.ProductHealthCenterSection })),
);
const CustomerPortalView = lazy(() =>
  import('./features/customer-portal/CustomerPortalView.tsx').then((module) => ({ default: module.CustomerPortalView })),
);
import { RoleGatewayPage } from './features/auth/RoleGatewayPage.tsx';
import {
  BusinessLoginPage,
  type AuthorizedBusinessSession,
} from './features/auth/BusinessLoginPage.tsx';
import {
  CustomerLoginPage,
  type AuthorizedCustomerSession,
} from './features/auth/CustomerLoginPage.tsx';
import {
  getAdminPathForNav,
  useAppRouter,
} from './app/routing/useAppRouter.ts';
import {
  fetchV1Conversations,
  fetchV1Customers,
  fetchV1KnowledgeDocuments,
  fetchV1OperatorNotifications,
  fetchV1Tickets,
  markV1OperatorNotificationReadApi,
  setActiveV1TenantContext,
  subscribeV1RealtimeStream,
  type V1NotificationDto,
} from './lib/api/v1-client.ts';
import { PageTransition } from './design-system/components/Primitives.tsx';
import {
  getInitialDemoFixturesEnabled,
  resolveEffectiveDemoFixturesEnabled,
} from './utils/workspace-domain.ts';

interface HealthCheckPayload {
  ok: boolean;
  service?: string;
  status?: string;
  phase?: string;
  scope?: string;
  version?: string;
  timestamp?: string;
}

interface HealthCheckState {
  loading: boolean;
  httpStatus: number | null;
  payload: HealthCheckPayload | null;
  errorMessage: string | null;
  checkedAtIso: string | null;
}

const BUSINESS_SESSION_STORAGE_KEY = 'radmux.v1.business_session';
const CUSTOMER_SESSION_STORAGE_KEY = 'radmux.v1.customer_session';

function readStoredSession<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStoredSession<T>(key: string, value: T | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore storage errors
  }
}

const DEFAULT_HANDSHAKE_STEPS: readonly IdentityHandshakeStepRecord[] = [
  {
    stepNumber: 1,
    stepKey: 'firebase_auth_token',
    titleFa: '۱. احراز هویت Firebase و دریافت ID Token اولیه',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'در انتظار ورود کاربر در کلاینت Firebase.',
  },
  {
    stepNumber: 2,
    stepKey: 'bootstrap_initial_post',
    titleFa: '۲. فراخوانی اولیه POST /api/v1/identity/bootstrap',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'در انتظار دریافت توکن احراز هویت.',
  },
  {
    stepNumber: 3,
    stepKey: 'claim_refresh_on_409',
    titleFa: '۳. تازه‌سازی اجباری توکن (getIdToken(true)) در صورت 409',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'فقط در صورت دریافت 409 اجرا می‌شود.',
  },
  {
    stepNumber: 4,
    stepKey: 'bootstrap_single_retry',
    titleFa: '۴. تکرار یک‌باره POST /api/v1/identity/bootstrap',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'حداکثر یک بار پس از تازه‌سازی توکن اجرا می‌شود.',
  },
  {
    stepNumber: 5,
    stepKey: 'identity_me_get',
    titleFa: '۵. دریافت پروفایل و بافت مستأجر از GET /api/v1/identity/me',
    status: 'SKIPPED_NOT_NEEDED',
    detail: 'در انتظار تکمیل مراحل Bootstrap.',
  },
];

/**
 * Consolidated Business Workspace Navigation (Section 6.1)
 * 10 focused destinations across 3 groups:
 * - فضای کاری (WORKSPACE)
 * - هوش مصنوعی و دانش (AI & KNOWLEDGE)
 * - مدیریت (MANAGEMENT)
 */
const NAVIGATION_GROUPS: readonly {
  groupTitleFa: string;
  items: readonly {
    key: OperatorNavKey;
    labelFa: string;
    icon: typeof LayoutDashboard;
  }[];
}[] = [
  {
    groupTitleFa: 'فضای کاری',
    items: [
      {
        key: 'overview',
        labelFa: 'نمای کلی',
        icon: LayoutDashboard,
      },
      {
        key: 'conversations',
        labelFa: 'صندوق گفتگوها',
        icon: MessageSquare,
      },
      {
        key: 'customers',
        labelFa: 'مشتریان',
        icon: Users,
      },
      {
        key: 'tickets',
        labelFa: 'تیکت‌ها',
        icon: TicketCheck,
      },
    ],
  },
  {
    groupTitleFa: 'هوش مصنوعی و دانش',
    items: [
      {
        key: 'knowledge',
        labelFa: 'پایگاه دانش',
        icon: BookOpen,
      },
      {
        key: 'assistant',
        labelFa: 'دستیار هوشمند',
        icon: Sparkles,
      },
      {
        key: 'channels',
        labelFa: 'کانال‌های ارتباطی',
        icon: Radio,
      },
    ],
  },
  {
    groupTitleFa: 'مدیریت',
    items: [
      {
        key: 'team',
        labelFa: 'تیم و کاربران',
        icon: UserCog,
      },
      {
        key: 'analytics',
        labelFa: 'گزارش‌ها',
        icon: BarChart3,
      },
      {
        key: 'settings',
        labelFa: 'تنظیمات کسب‌وکار',
        icon: Settings,
      },
    ],
  },
];

export default function App() {
  const isDevRuntime = Boolean(import.meta.env.DEV);
  const { route, navigate } = useAppRouter();

  const [businessSession, setBusinessSession] =
    useState<AuthorizedBusinessSession | null>(() =>
      readStoredSession<AuthorizedBusinessSession>(BUSINESS_SESSION_STORAGE_KEY),
    );
  const [customerSession, setCustomerSession] =
    useState<AuthorizedCustomerSession | null>(() =>
      readStoredSession<AuthorizedCustomerSession>(CUSTOMER_SESSION_STORAGE_KEY),
    );

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [demoFixturesEnabled, setDemoFixturesEnabled] = useState<boolean>(() =>
    getInitialDemoFixturesEnabled(isDevRuntime),
  );
  const handleEnableSampleFixtures = useCallback(() => {
    setDemoFixturesEnabled(resolveEffectiveDemoFixturesEnabled(isDevRuntime, true));
  }, [isDevRuntime]);
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [operatorNotifications, setOperatorNotifications] = useState<
    readonly V1NotificationDto[]
  >([]);
  const [liveSearchIndex, setLiveSearchIndex] = useState<
    readonly {
      readonly id: string;
      readonly code: string;
      readonly labelFa: string;
      readonly targetNav: OperatorNavKey;
      readonly categoryFa: string;
    }[]
  >([]);

  const firebasePublicConfig = useMemo(() => resolvePublicFirebaseWebConfig(), []);
  const supabasePublicResolution = useMemo(() => resolvePublicSupabaseBrowserConfig(), []);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const firebaseAuthUidRef = useRef<string | null>(null);
  const identityHandshakeEpochRef = useRef(new IdentityHandshakeEpoch());
  const [activeIdToken, setActiveIdToken] = useState<string | null>(null);
  const [authInitialized, setAuthInitialized] = useState<boolean>(false);
  const [authActionBusy, setAuthActionBusy] = useState<boolean>(false);
  const [lastSignInAttempt, setLastSignInAttempt] =
    useState<FirebaseSignInAttemptResult | null>(null);

  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [tenantSlugFilter, setTenantSlugFilter] = useState<string>(() => {
    const stored = readStoredSession<AuthorizedBusinessSession>(BUSINESS_SESSION_STORAGE_KEY);
    if (stored?.tenantSlug) {
      setActiveV1TenantContext({ tenantId: stored.tenantId, tenantSlug: stored.tenantSlug });
      return stored.tenantSlug;
    }
    return 'arasb-diesel';
  });
  const [tenantEpoch, setTenantEpoch] = useState<number>(0);
  const tenantSlugFilterRef = useRef<string>(tenantSlugFilter);
  const googleRedirectResultConsumeStartedRef = useRef(false);

  const [providerProbe, setProviderProbe] =
    useState<FirebaseLiveProviderProbeResult | null>(null);
  const [providerProbeLoading, setProviderProbeLoading] = useState<boolean>(false);

  const [handshakeLoading, setHandshakeLoading] = useState<boolean>(false);
  const [handshakeResult, setHandshakeResult] =
    useState<CompleteIdentityHandshakeResult | null>(null);
  const [handshakeError, setHandshakeError] = useState<{
    httpStatus: number | null;
    apiCode: string;
    message: string;
  } | null>(null);
  const [meSnapshot, setMeSnapshot] = useState<IdentityMeSuccessPayload | null>(null);

  const [supabaseRlsResult, setSupabaseRlsResult] =
    useState<SupabaseRlsProbeResult | null>(null);
  const [supabaseRlsLoading, setSupabaseRlsLoading] = useState<boolean>(false);

  const [healthState, setHealthState] = useState<HealthCheckState>({
    loading: false,
    httpStatus: null,
    payload: null,
    errorMessage: null,
    checkedAtIso: null,
  });

  // Firebase redirect flows survive a full-page navigation. Consume the
  // provider result on the return visit, then let the auth-state subscription
  // and BusinessLoginPage membership resolver complete the same login flow.
  useEffect(() => {
    if (googleRedirectResultConsumeStartedRef.current) return;
    googleRedirectResultConsumeStartedRef.current = true;

    void consumeGoogleRedirectResult()
      .then((result) => {
        if (!result) return;
        setLastSignInAttempt(result);
        if (result.status === 'AUTHENTICATED' && result.user) {
          // Keep the active identity ref synchronized before the workspace effect runs.
          firebaseAuthUidRef.current = result.user.uid;
          setFirebaseUser(result.user);
        }
      })
      .catch(() => {
        setLastSignInAttempt({
          status: 'ERROR',
          method: 'google-redirect',
          user: null,
          code: 'GOOGLE_REDIRECT_RESULT_FAILED',
          messageFa: 'تکمیل بازگشت از Google ناموفق بود. لطفاً دوباره وارد شوید.',
          technicalDetail: 'Unexpected Google redirect result processing failure.',
        });
      });
  }, []);

  useEffect(() => {
    tenantSlugFilterRef.current = tenantSlugFilter;
    setActiveV1TenantContext({
      tenantId: businessSession?.tenantId,
      tenantSlug: tenantSlugFilter,
    });
  }, [tenantSlugFilter, businessSession?.tenantId]);

  const establishBusinessSession = useCallback((sess: AuthorizedBusinessSession) => {
    // Clear any customer session to maintain strict dual-application separation
    setCustomerSession(null);
    writeStoredSession(CUSTOMER_SESSION_STORAGE_KEY, null);
    setBusinessSession(sess);
    writeStoredSession(BUSINESS_SESSION_STORAGE_KEY, sess);
    setTenantSlugFilter(sess.tenantSlug || 'arasb-diesel');
    setActiveV1TenantContext({
      tenantId: sess.tenantId,
      tenantSlug: sess.tenantSlug || 'arasb-diesel',
    });
    setTenantEpoch((prev) => prev + 1);
  }, []);

  const establishCustomerSession = useCallback((sess: AuthorizedCustomerSession) => {
    // Clear any business session to maintain strict dual-application separation
    setBusinessSession(null);
    writeStoredSession(BUSINESS_SESSION_STORAGE_KEY, null);
    setCustomerSession(sess);
    writeStoredSession(CUSTOMER_SESSION_STORAGE_KEY, sess);
  }, []);

  const handleWorkspaceTenantChanged = useCallback(
    (nextTenant: { id: string; slug: string; name: string }) => {
      identityHandshakeEpochRef.current.invalidate();
      tenantSlugFilterRef.current = nextTenant.slug;
      setHandshakeLoading(false);
      setActiveIdToken(null);
      setHandshakeResult(null);
      setMeSnapshot(null);
      setHandshakeError(null);
      setSupabaseRlsResult(null);
      setTenantSlugFilter(nextTenant.slug);
      setActiveV1TenantContext({
        tenantId: nextTenant.id,
        tenantSlug: nextTenant.slug,
      });
      setBusinessSession((prev) => {
        if (!prev) return prev;
        const updated: AuthorizedBusinessSession = {
          ...prev,
          tenantId: nextTenant.id,
          tenantSlug: nextTenant.slug,
          tenantNameFa: nextTenant.name,
        };
        writeStoredSession(BUSINESS_SESSION_STORAGE_KEY, updated);
        return updated;
      });
      setTenantEpoch((prev) => prev + 1);
      void loadOperatorNotifications(activeIdToken);
    },
    [activeIdToken],
  );

  const checkHealthEndpoint = useCallback(async () => {
    setHealthState((prev) => ({
      ...prev,
      loading: true,
      errorMessage: null,
    }));

    try {
      const response = await fetch('/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        setHealthState({
          loading: false,
          httpStatus: response.status,
          payload: null,
          errorMessage: 'پاسخ غیر JSON از سرور دریافت شد.',
          checkedAtIso: new Date().toISOString(),
        });
        return;
      }

      const data = (await response.json()) as HealthCheckPayload;
      setHealthState({
        loading: false,
        httpStatus: response.status,
        payload: data,
        errorMessage: response.ok ? null : `کد وضعیت غیرموفق: HTTP ${response.status}`,
        checkedAtIso: new Date().toISOString(),
      });
    } catch (error) {
      setHealthState({
        loading: false,
        httpStatus: null,
        payload: null,
        errorMessage:
          error instanceof Error ? error.message : 'خطای شبکه در ارتباط با سرور',
        checkedAtIso: new Date().toISOString(),
      });
    }
  }, []);

  const runLiveProviderProbe = useCallback(async () => {
    setProviderProbeLoading(true);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), 7_000);
      });
      const probe = await Promise.race([probeFirebaseProvidersLive(), timeout]);
      setProviderProbe(probe);
      return probe;
    } catch {
      setProviderProbe(null);
      return null;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setProviderProbeLoading(false);
    }
  }, []);

  // Verify Firebase providers whenever the Admin login surface is opened.
  // The form must not offer Email/Password when the Firebase project has it disabled.
  useEffect(() => {
    if (route.kind !== 'admin_login') return;
    void runLiveProviderProbe();
  }, [route.kind, runLiveProviderProbe]);

  const runServerHandshakeForUser = useCallback(
    async (user: User, explicitTenantSlug?: string): Promise<string | null> => {
      const targetSlug = (explicitTenantSlug ?? tenantSlugFilterRef.current).trim();
      const attempt = identityHandshakeEpochRef.current.begin(user.uid, targetSlug);
      const isCurrentAttempt = () =>
        identityHandshakeEpochRef.current.isCurrent(
          attempt,
          firebaseAuthUidRef.current,
          tenantSlugFilterRef.current,
        );

      setHandshakeLoading(true);
      setHandshakeError(null);
      setActiveIdToken(null);
      let verifiedFirebaseIdToken: string | null = null;

      try {
        const result = await completeIdentitySessionHandshake(user, {
          tenantSlug: targetSlug || undefined,
          appCheckTokenProvider: getFirebaseAppCheckToken,
          onFirebaseIdToken: (idToken) => {
            verifiedFirebaseIdToken = idToken;
          },
        });

        // Never install a result produced for a previous Firebase account or tenant.
        if (!isCurrentAttempt()) return null;
        if (!verifiedFirebaseIdToken) {
          throw new Error('Identity handshake completed without a verified Firebase ID token.');
        }

        setActiveIdToken(verifiedFirebaseIdToken);
        setHandshakeResult(result);
        setMeSnapshot(result.me);
        setHandshakeError(null);
        return verifiedFirebaseIdToken;
      } catch (err) {
        if (!isCurrentAttempt()) return null;

        setHandshakeResult(null);
        setActiveIdToken(null);
        if (err instanceof IdentityBootstrapHttpError) {
          setHandshakeError({
            httpStatus: err.httpStatus,
            apiCode: err.apiCode,
            message: err.message,
          });
        } else {
          setHandshakeError({
            httpStatus: null,
            apiCode: 'HANDSHAKE_ERROR',
            message: err instanceof Error ? err.message : 'خطا در نشست احراز هویت',
          });
        }
        return null;
      } finally {
        // A stale attempt must not clear the loading state of a newer attempt.
        if (isCurrentAttempt()) setHandshakeLoading(false);
      }
    },
    [],
  );

  const refreshMeSnapshotOnly = useCallback(async () => {
    const currentUser = getFirebaseWebAuth().currentUser;
    if (!currentUser) return;

    setHandshakeLoading(true);
    setHandshakeError(null);

    try {
      const targetSlug = tenantSlugFilterRef.current.trim();
      const me = await fetchAuthenticatedIdentityMe(currentUser, {
        tenantSlug: targetSlug || undefined,
      });
      setMeSnapshot(me);
    } catch (err) {
      if (err instanceof IdentityBootstrapHttpError) {
        setHandshakeError({
          httpStatus: err.httpStatus,
          apiCode: err.apiCode,
          message: err.message,
        });
      }
    } finally {
      setHandshakeLoading(false);
    }
  }, []);

  const handleRunSupabaseRlsProbe = useCallback(async () => {
    setSupabaseRlsLoading(true);
    try {
      const currentUser = getFirebaseWebAuth().currentUser;
      const { probeAuthenticatedSupabaseTenantRls } = await import('./lib/supabase/client.ts');
      const probe = await probeAuthenticatedSupabaseTenantRls(currentUser, {
        memberships: meSnapshot?.memberships,
      });
      setSupabaseRlsResult(probe);
    } finally {
      setSupabaseRlsLoading(false);
    }
  }, [meSnapshot]);

  const loadOperatorNotifications = useCallback(async (token?: string | null) => {
    try {
      const list = await fetchV1OperatorNotifications(token);
      setOperatorNotifications(list);
    } catch {
      // ignore
    }
  }, []);

  const routeKindRef = useRef(route.kind);
  const businessSessionRef = useRef(businessSession);
  useEffect(() => {
    routeKindRef.current = route.kind;
  }, [route.kind]);
  useEffect(() => {
    businessSessionRef.current = businessSession;
  }, [businessSession]);

  const loadLiveSearchIndex = useCallback(async (token?: string | null) => {
    try {
      const [convs, custs, tickets, docs] = await Promise.all([
        fetchV1Conversations(token).catch(() => []),
        fetchV1Customers(token).catch(() => []),
        fetchV1Tickets(token).catch(() => []),
        fetchV1KnowledgeDocuments(token).catch(() => []),
      ]);
      const items = [
        ...convs.map((c) => ({
          id: `conv-${c.id}`,
          code: String(c.code ?? ''),
          labelFa: `${c.customerName ?? ''} — ${c.subject ?? ''}`.trim(),
          targetNav: 'conversations' as OperatorNavKey,
          categoryFa: 'گفتگو',
        })),
        ...custs.map((cu) => ({
          id: `cust-${cu.id}`,
          code: String(cu.phone ?? ''),
          labelFa: `${cu.fullName ?? ''}${cu.companyName ? ` (${cu.companyName})` : ''}`.trim(),
          targetNav: 'customers' as OperatorNavKey,
          categoryFa: 'مشتری',
        })),
        ...tickets.map((t) => ({
          id: `tck-${t.id}`,
          code: String(t.ticketCode ?? ''),
          labelFa: `${t.title ?? ''} — ${t.customerName ?? ''}`.trim(),
          targetNav: 'tickets' as OperatorNavKey,
          categoryFa: 'تیکت',
        })),
        ...docs.map((d) => ({
          id: `doc-${d.id}`,
          code: String(d.code ?? ''),
          labelFa: String(d.title ?? ''),
          targetNav: 'knowledge' as OperatorNavKey,
          categoryFa: 'سند دانش',
        })),
      ];
      setLiveSearchIndex(items);
    } catch {
      // ignore search index fetch failures
    }
  }, []);

  useEffect(() => {
    if (route.kind === 'admin_workspace') {
      void checkHealthEndpoint();
      if (handshakeResult && activeIdToken) {
        void loadOperatorNotifications(activeIdToken);
        void loadLiveSearchIndex(activeIdToken);
      }
      if (firebaseUser && !handshakeResult && !handshakeLoading && !handshakeError) {
        void runServerHandshakeForUser(firebaseUser);
      }
    }
  }, [
    route.kind,
    activeIdToken,
    businessSession,
    tenantEpoch,
    firebaseUser,
    handshakeResult,
    handshakeLoading,
    handshakeError,
    checkHealthEndpoint,
    loadOperatorNotifications,
    loadLiveSearchIndex,
    runServerHandshakeForUser,
  ]);

  useEffect(() => {
    if (route.kind !== 'admin_workspace' || !handshakeResult || !activeIdToken) {
      return;
    }
    return subscribeV1RealtimeStream({
      scope: 'operator',
      idToken: activeIdToken,
      onEvent: (ev) => {
        if (ev.event === 'connected') {
          window.dispatchEvent(new Event('radmux:realtime-resync'));
          void loadLiveSearchIndex(activeIdToken);
          void loadOperatorNotifications(activeIdToken);
          return;
        }
        if (
          ev.event === 'notification.created' ||
          ev.event.startsWith('conversation.') ||
          ev.event.startsWith('ticket.')
        ) {
          void loadOperatorNotifications(activeIdToken);
        }
      },
    });
  }, [
    route.kind,
    activeIdToken,
    handshakeResult,
    tenantSlugFilter,
    loadOperatorNotifications,
    loadLiveSearchIndex,
  ]);

  useEffect(() => {
    const unsubscribe = subscribeToFirebaseAuthState((nextUser) => {
      const nextFirebaseUid = nextUser?.uid ?? null;
      if (firebaseAuthUidRef.current !== nextFirebaseUid) {
        identityHandshakeEpochRef.current.invalidate();
        setHandshakeLoading(false);
      }
      firebaseAuthUidRef.current = nextFirebaseUid;
      setFirebaseUser(nextUser);
      setAuthInitialized(true);

      if (nextUser) {
        // A different Firebase account must never inherit the previous user's
        // tenant profile, bridge token, or authorization result.
        setActiveIdToken(null);
        setHandshakeResult(null);
        setMeSnapshot(null);
        setHandshakeError(null);
        setSupabaseRlsResult(null);
        setOperatorNotifications([]);
        setLiveSearchIndex([]);

        // Do not install a pre-bridge token while a workspace route is active.
        // The workspace effect obtains the token only after the server handshake.
        if (routeKindRef.current !== 'admin_workspace' && !businessSessionRef.current) {
          void nextUser.getIdToken(false).then((token) => {
            if (routeKindRef.current !== 'admin_workspace' && !businessSessionRef.current) {
              setActiveIdToken(token);
            }
          }).catch(() => setActiveIdToken(null));
        }
      } else {
        setActiveIdToken(null);
        setHandshakeResult(null);
        setMeSnapshot(null);
        setHandshakeError(null);
        setSupabaseRlsResult(null);
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const handleGoogleSignIn = async (preferRedirect: boolean) => {
    setAuthActionBusy(true);
    setLastSignInAttempt(null);
    try {
      // iOS/iPadOS browsers (including Chrome, which still uses WebKit on iOS)
      // must use full-page redirect. Passing an explicit false from legacy callers
      // previously overrode the adapter's platform detection and forced a popup.
      const useRedirect = preferRedirect || isLikelyWebKitPopupRestricted();
      const attempt = await signInWithGoogleWithRedirectFallback({ preferRedirect: useRedirect });
      setLastSignInAttempt(attempt);
      if (attempt.status === 'AUTHENTICATED' && attempt.user) {
        firebaseAuthUidRef.current = attempt.user.uid;
        setFirebaseUser(attempt.user);
      }
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleEmailPasswordSignIn = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<boolean> => {
    event.preventDefault();
    setAuthActionBusy(true);
    setLastSignInAttempt(null);
    try {
      const attempt = await signInWithEmailPassword(emailInput, passwordInput);
      setLastSignInAttempt(attempt);
      if (attempt.status === 'AUTHENTICATED') {
        setPasswordInput('');
        return true;
      }
      return false;
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleSignOutAll = async () => {
    setAuthActionBusy(true);
    identityHandshakeEpochRef.current.invalidate();
    firebaseAuthUidRef.current = null;
    setHandshakeLoading(false);
    setActiveIdToken(null);
    try {
      await signOutFirebaseUser();
      setBusinessSession(null);
      setCustomerSession(null);
      writeStoredSession(BUSINESS_SESSION_STORAGE_KEY, null);
      writeStoredSession(CUSTOMER_SESSION_STORAGE_KEY, null);
      setLastSignInAttempt(null);
      setHandshakeResult(null);
      setMeSnapshot(null);
      setHandshakeError(null);
      setSupabaseRlsResult(null);
      navigate('/');
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleAdminNavSelect = useCallback(
    (navKey: OperatorNavKey) => {
      navigate(getAdminPathForNav(navKey));
    },
    [navigate],
  );

  const displayedSteps: readonly IdentityHandshakeStepRecord[] =
    handshakeResult?.steps ?? DEFAULT_HANDSHAKE_STEPS;

  const activeOperatorNav: OperatorNavKey =
    route.kind === 'admin_workspace' ? route.navKey : 'overview';

  const activeNavMeta = useMemo(() => {
    for (const group of NAVIGATION_GROUPS) {
      for (const item of group.items) {
        if (item.key === activeOperatorNav) {
          return { ...item, groupTitleFa: group.groupTitleFa };
        }
      }
    }
    if (activeOperatorNav === 'health') {
      return {
        key: 'health' as const,
        labelFa: 'پایش سلامت سرویس‌ها',
        icon: ShieldCheck,
        groupTitleFa: 'مدیریت سیستم',
      };
    }
    return {
      key: 'identity' as const,
      labelFa: 'حساب کاربری و امنیت',
      icon: ShieldCheck,
      groupTitleFa: 'مدیریت سیستم',
    };
  }, [activeOperatorNav]);

  const resolvedRoleSlug: string =
    meSnapshot?.activeTenant?.role_slug ??
    businessSession?.roleSlug ??
    'viewer';

  const canAccessProductHealth =
    resolvedRoleSlug === 'super_admin' ||
    resolvedRoleSlug === 'tenant_owner' ||
    resolvedRoleSlug === 'tenant_admin' ||
    resolvedRoleSlug === 'operations_manager';

  const visibleNavigationGroups = useMemo(() => {
    if (!canAccessProductHealth) return NAVIGATION_GROUPS;
    return NAVIGATION_GROUPS.map((group) =>
      group.groupTitleFa === 'مدیریت'
        ? {
            ...group,
            items: [
              ...group.items,
              {
                key: 'health' as OperatorNavKey,
                labelFa: 'سلامت محصول',
                icon: ShieldCheck,
              },
            ],
          }
        : group,
    );
  }, [canAccessProductHealth]);

  const quickSearchResults = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return liveSearchIndex
      .filter(
        (item) =>
          String(item.labelFa ?? '').toLowerCase().includes(q) ||
          String(item.code ?? '').toLowerCase().includes(q) ||
          String(item.categoryFa ?? '').toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [globalSearchQuery, liveSearchIndex]);

  const unreadNotificationsCount = useMemo(
    () => operatorNotifications.filter((n) => !n.isRead).length,
    [operatorNotifications],
  );

  // ---------------------------------------------------------------------------
  // ROUTE 1: PUBLIC ROLE-SELECTION GATEWAY (/)
  // ---------------------------------------------------------------------------
  if (route.kind === 'gateway') {
    return (
      <RoleGatewayPage
        tenantSlug={tenantSlugFilter}
        onSelectTenantSlug={setTenantSlugFilter}
        onNavigate={navigate}
      />
    );
  }

  // ---------------------------------------------------------------------------
  // ROUTE 2: BUSINESS LOGIN (/admin/login)
  // ---------------------------------------------------------------------------
  if (route.kind === 'admin_login') {
    return (
      <BusinessLoginPage
        tenantSlug={tenantSlugFilter}
        firebaseUserEmail={firebaseUser?.email ?? null}
        firebaseUserUid={firebaseUser?.uid ?? null}
        firebaseUserEmailVerified={firebaseUser?.emailVerified ?? false}
        emailInput={emailInput}
        passwordInput={passwordInput}
        onEmailChange={setEmailInput}
        onPasswordChange={setPasswordInput}
        onEmailPasswordSubmit={handleEmailPasswordSignIn}
        onGoogleSignIn={() => handleGoogleSignIn(false)}
        onEstablishBusinessSession={establishBusinessSession}
        onNavigate={navigate}
        authBusy={authActionBusy}
        providerProbe={providerProbe}
        providerProbeLoading={providerProbeLoading}
        errorMessage={
          lastSignInAttempt && lastSignInAttempt.status !== 'AUTHENTICATED'
            ? lastSignInAttempt.messageFa
            : null
        }
        accessDeniedNotice={
          customerSession && !businessSession
            ? `نشست فعلی متعلق به مشتری (${customerSession.fullName}) است. برای ورود به پنل مدیریت کسب‌وکار، لطفاً با حساب کارفرما یا مدیر وارد شوید.`
            : null
        }
      />
    );
  }

  // ---------------------------------------------------------------------------
  // ROUTE 3: CUSTOMER LOGIN (/portal/:tenantSlug/login)
  // ---------------------------------------------------------------------------
  if (route.kind === 'portal_login') {
    return (
      <CustomerLoginPage
        tenantSlug={route.tenantSlug}
        onEstablishCustomerSession={establishCustomerSession}
        onNavigate={navigate}
        accessDeniedNotice={
          businessSession && !customerSession
            ? `نشست فعلی متعلق به مدیر کسب‌وکار (${businessSession.displayNameFa}) است. برای ورود به دستیار هوشمند مشتری، لطفاً با حساب کاربری مشتری وارد شوید.`
            : null
        }
      />
    );
  }

  // ---------------------------------------------------------------------------
  // ROUTE 4: APPLICATION B — CUSTOMER AI ASSISTANT (/portal/:tenantSlug/*)
  // Strict Authorization Guard: Unauthenticated visitors or Business sessions cannot enter
  // ---------------------------------------------------------------------------
  if (route.kind === 'portal_app') {
    if (businessSession && !customerSession) {
      return (
        <CustomerLoginPage
          tenantSlug={route.tenantSlug}
          onEstablishCustomerSession={establishCustomerSession}
          onNavigate={navigate}
          accessDeniedNotice="دسترسی تفکیک‌شده: نشست فعلی متعلق به «مدیر/کارشناس کسب‌وکار» است و مجاز به ورود مستقیم به محیط مشتری بدون احراز هویت مشتری نیست."
        />
      );
    }

    if (!customerSession && !firebaseUser) {
      return (
        <CustomerLoginPage
          tenantSlug={route.tenantSlug}
          onEstablishCustomerSession={establishCustomerSession}
          onNavigate={navigate}
          accessDeniedNotice="برای دسترسی به دستیار هوشمند، مکالمه صوتی زنده و پرونده‌های پشتیبانی، لطفاً ابتدا وارد حساب کاربری خود شوید."
        />
      );
    }

    return (
      <Suspense
        fallback={
          <div role="status" className="min-h-screen grid place-items-center bg-[#0B0D11] text-sm text-[#A2A7B2]">
            در حال بارگذاری محیط مشتری...
          </div>
        }
      >
      <CustomerPortalView
        tenantSlug={route.tenantSlug}
        subRoute={route.subRoute}
        onNavigate={navigate}
        customerSession={customerSession}
        idToken={activeIdToken}
        firebaseUserEmail={firebaseUser?.email ?? null}
        firebaseUserUid={firebaseUser?.uid ?? null}
        firebaseEmailVerified={firebaseUser ? firebaseUser.emailVerified : true}
        onSignOutCustomer={() => void handleSignOutAll()}
      />
      </Suspense>
    );
  }

  // ---------------------------------------------------------------------------
  // ROUTE 5: APPLICATION A — BUSINESS WORKSPACE (/admin/*)
  // Strict Authorization Guard: Customer session or unauthenticated visitor cannot access /admin/*
  // ---------------------------------------------------------------------------
  if (customerSession && !businessSession) {
    return (
      <BusinessLoginPage
        tenantSlug={tenantSlugFilter}
        firebaseUserEmail={firebaseUser?.email ?? null}
        firebaseUserUid={firebaseUser?.uid ?? null}
        firebaseUserEmailVerified={firebaseUser?.emailVerified ?? false}
        emailInput={emailInput}
        passwordInput={passwordInput}
        onEmailChange={setEmailInput}
        onPasswordChange={setPasswordInput}
        onEmailPasswordSubmit={handleEmailPasswordSignIn}
        onGoogleSignIn={() => handleGoogleSignIn(false)}
        onEstablishBusinessSession={establishBusinessSession}
        onNavigate={navigate}
        authBusy={authActionBusy}
        providerProbe={providerProbe}
        providerProbeLoading={providerProbeLoading}
        errorMessage={null}
        accessDeniedNotice="دسترسی غیرمجاز (HTTP 403): حساب کاربری مشتریان مجوز دسترسی به پنل مدیریت کسب‌وکار (/admin) را ندارد."
      />
    );
  }

  if (!businessSession && !firebaseUser) {
    return (
      <BusinessLoginPage
        tenantSlug={tenantSlugFilter}
        emailInput={emailInput}
        passwordInput={passwordInput}
        onEmailChange={setEmailInput}
        onPasswordChange={setPasswordInput}
        onEmailPasswordSubmit={handleEmailPasswordSignIn}
        onGoogleSignIn={() => handleGoogleSignIn(false)}
        onEstablishBusinessSession={establishBusinessSession}
        onNavigate={navigate}
        authBusy={authActionBusy}
        providerProbe={providerProbe}
        providerProbeLoading={providerProbeLoading}
        errorMessage={null}
        accessDeniedNotice="برای ورود به مرکز کنترل کسب‌وکار، لطفاً با حساب سازمانی دارای عضویت فعال وارد شوید."
      />
    );
  }

  const activeTenantDisplayNameFa =
    businessSession?.tenantNameFa ||
    meSnapshot?.activeTenant?.tenant_name ||
    tenantSlugFilter ||
    'سازمان فعال';

  return (
    <div
      data-testid="business-workspace-application"
      className="rmx-dark-workspace min-h-screen bg-[#090A0D] text-[#F5F6F8] flex"
    >
      {/* Desktop Right-Hand RTL Collapsible Sidebar */}
      <aside
        aria-label="منوی اصلی پنل مدیریت کسب‌وکار"
        className={`hidden lg:flex flex-col bg-[#101216] border-l border-white/[0.08] shrink-0 transition-all duration-200 ease-out sticky top-0 h-screen z-30 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {/* Sidebar Brand & Workspace Header */}
        <div className="h-14 px-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#2563EB] text-white flex items-center justify-center font-bold text-sm shrink-0">
                R
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F5F6F8] truncate">
                  {activeTenantDisplayNameFa}
                </div>
                <div className="text-[11px] text-[#737A87] truncate">
                  RADMUX Business OS
                </div>
              </div>
            </div>
          ) : (
            <div className="w-8 h-8 rounded-xl bg-[#2563EB] text-white flex items-center justify-center font-bold text-sm mx-auto">
              R
            </div>
          )}

          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'باز کردن منوی کناری' : 'جمع کردن منوی کناری'}
            className="p-1.5 rounded-lg text-[#737A87] hover:text-[#F5F6F8] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelRightOpen className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Consolidated Navigation Groups */}
        <div className="flex-1 overflow-y-auto py-4 px-2.5 space-y-5">
          {visibleNavigationGroups.map((group) => (
            <div key={group.groupTitleFa} className="space-y-1">
              {!sidebarCollapsed ? (
                <div className="px-2.5 pb-1 text-[11px] font-medium text-[#737A87]">
                  {group.groupTitleFa}
                </div>
              ) : null}

              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeOperatorNav === item.key;
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        data-testid={`nav-${item.key}`}
                        title={sidebarCollapsed ? item.labelFa : undefined}
                        onClick={() => handleAdminNavSelect(item.key)}
                        className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#1D2128] text-[#F5F6F8] border border-white/[0.08]'
                            : 'text-[#A2A7B2] hover:bg-[#171A20] hover:text-[#F5F6F8]'
                        }`}
                      >
                        <div
                          className={`flex items-center gap-2.5 min-w-0 ${
                            sidebarCollapsed ? 'mx-auto' : ''
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-[#60A5FA]' : 'text-[#737A87]'
                            }`}
                          />
                          {!sidebarCollapsed ? (
                            <span className="truncate">{item.labelFa}</span>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        {/* Sidebar Profile & Sign-Out Footer */}
        <div className="p-3 border-t border-white/[0.08] space-y-1.5">
          <div className="flex items-center gap-2.5 p-2 rounded-xl bg-[#171A20]/70">
            <div className="w-8 h-8 rounded-full bg-[#1D2128] border border-white/[0.10] text-[#60A5FA] flex items-center justify-center text-xs font-semibold shrink-0">
              {firebaseUser?.email
                ? firebaseUser.email[0].toUpperCase()
                : businessSession?.displayNameFa?.[0] ?? 'م'}
            </div>
            {!sidebarCollapsed ? (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#F5F6F8] truncate">
                  {firebaseUser?.email ??
                    businessSession?.displayNameFa ??
                    'کاربر احراز هویت‌شده'}
                </div>
                <div className="text-[11px] text-[#737A87] truncate">
                  {meSnapshot?.activeTenant?.role_name_fa ??
                    businessSession?.roleNameFa ??
                    'عضو فعال تیم'}
                </div>
              </div>
            ) : null}
          </div>

          {!sidebarCollapsed ? (
            <button
              type="button"
              data-testid="admin-signout-btn"
              onClick={() => void handleSignOutAll()}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] text-[#737A87] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>خروج از پنل مدیریت</span>
            </button>
          ) : null}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileSidebarOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={() => setMobileSidebarOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 w-64 bg-[#101216] h-full shadow-2xl border-l border-white/[0.09] flex flex-col">
            <div className="h-14 px-4 border-b border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#2563EB] text-white flex items-center justify-center font-bold text-xs">
                  R
                </div>
                <span className="text-xs font-semibold text-[#F5F6F8]">
                  {activeTenantDisplayNameFa}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                className="p-1.5 rounded-lg text-[#737A87] hover:text-[#F5F6F8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {visibleNavigationGroups.map((group) => (
                <div key={group.groupTitleFa} className="space-y-1">
                  <div className="px-2 text-[11px] font-medium text-[#737A87]">
                    {group.groupTitleFa}
                  </div>
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeOperatorNav === item.key;
                      return (
                        <li key={item.key}>
                          <button
                            type="button"
                            onClick={() => {
                              handleAdminNavSelect(item.key);
                              setMobileSidebarOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium ${
                              isActive
                                ? 'bg-[#1D2128] text-[#F5F6F8]'
                                : 'text-[#A2A7B2] hover:bg-[#171A20]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <Icon className="w-4 h-4" />
                              <span>{item.labelFa}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </aside>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Dark Glass Header — NO Operator/Customer Mode Switcher */}
        <header className="h-14 rmx-glass-header sticky top-0 z-20 px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Right: Mobile Menu Button + Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="باز کردن منوی موبایل"
              className="lg:hidden p-1.5 rounded-lg border border-white/[0.10] bg-[#171A20] text-[#F5F6F8] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav
              aria-label="مسیر صفحه"
              className="flex items-center gap-1.5 text-xs text-[#A2A7B2] truncate"
            >
              <span className="hidden sm:inline">{activeTenantDisplayNameFa}</span>
              <span aria-hidden="true" className="hidden sm:inline text-[#737A87]">
                /
              </span>
              <span className="hidden md:inline">{activeNavMeta.groupTitleFa}</span>
              <span aria-hidden="true" className="hidden md:inline text-[#737A87]">
                /
              </span>
              <span className="font-semibold text-[#F5F6F8] truncate">
                {activeNavMeta.labelFa}
              </span>
            </nav>
          </div>

          {/* Center: Global Command Search */}
          <div className="relative flex-1 max-w-md hidden sm:block">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[#737A87] absolute right-3 pointer-events-none" />
              <input
                id="workspace-global-search"
                type="search"
                value={globalSearchQuery}
                onFocus={() => {
                  if (handshakeResult && activeIdToken) {
                    void loadLiveSearchIndex(activeIdToken);
                  }
                }}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="جستجوی سریع گفتگو، مشتری، تیکت یا سند..."
                className="w-full rounded-xl border border-white/[0.09] bg-[#171A20] pr-8 pl-3 py-1.5 text-xs text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none transition-all"
              />
            </div>

            {quickSearchResults.length > 0 ? (
              <div
                role="listbox"
                aria-label="نتایج جستجوی سریع"
                className="absolute left-0 right-0 mt-1.5 bg-[#171A20] border border-white/[0.12] rounded-xl shadow-2xl z-40 divide-y divide-white/[0.08] max-h-64 overflow-y-auto"
              >
                {quickSearchResults.map((res) => (
                  <button
                    key={res.id}
                    type="button"
                    onClick={() => {
                      handleAdminNavSelect(res.targetNav);
                      setGlobalSearchQuery('');
                    }}
                    className="w-full text-right px-3.5 py-2.5 text-xs hover:bg-[#1D2128] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-medium text-[#F5F6F8] truncate">
                      {res.labelFa}
                    </span>
                    <span className="text-[11px] text-[#737A87] shrink-0 font-mono">
                      {res.categoryFa} · {res.code}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Left: Notifications & Sign-Out */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                aria-label="اعلان‌های عملیاتی"
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((v) => !v)}
                className="relative p-2 rounded-xl border border-white/[0.09] bg-[#171A20] text-[#A2A7B2] hover:text-[#F5F6F8] hover:bg-[#1D2128] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadNotificationsCount > 0 ? (
                  <span className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                ) : null}
              </button>

              {notificationsOpen ? (
                <div
                  role="dialog"
                  aria-label="فهرست اعلان‌ها"
                  className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:top-auto sm:left-0 sm:mt-2 sm:w-80 bg-[#171A20] border border-white/[0.12] rounded-2xl shadow-2xl z-40 overflow-hidden text-xs"
                >
                  <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between bg-[#101216]">
                    <span className="font-semibold text-[#F5F6F8]">اعلان‌های محیط کار</span>
                    <div className="flex items-center gap-2">
                      {unreadNotificationsCount > 0 ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await markV1OperatorNotificationReadApi('all', activeIdToken);
                            await loadOperatorNotifications(activeIdToken);
                          }}
                          className="text-[11px] font-medium text-[#60A5FA] hover:underline cursor-pointer"
                        >
                          خواندن همه
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setNotificationsOpen(false)}
                        className="text-[#737A87] hover:text-[#F5F6F8] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <ul className="divide-y divide-white/[0.08] max-h-72 overflow-y-auto">
                    {operatorNotifications.length === 0 ? (
                      <li className="p-5 text-center text-[#737A87]">
                        اعلان جدیدی وجود ندارد.
                      </li>
                    ) : (
                      operatorNotifications.map((notif) => (
                        <li
                          key={notif.id}
                          className={`p-3.5 space-y-1 ${
                            notif.isRead ? '' : 'bg-[#2563EB]/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-[#F5F6F8]">{notif.title}</p>
                            {!notif.isRead ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  await markV1OperatorNotificationReadApi(
                                    notif.id,
                                    activeIdToken,
                                  );
                                  await loadOperatorNotifications(activeIdToken);
                                }}
                                className="text-[11px] text-[#60A5FA] hover:underline shrink-0 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                          </div>
                          <p className="text-[#A2A7B2] leading-relaxed">{notif.body}</p>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              ) : null}
            </div>

            {/* Sign-out / Switch Account back to Gateway */}
            <button
              type="button"
              data-testid="header-signout-btn"
              onClick={() => void handleSignOutAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/[0.09] bg-[#171A20] hover:bg-[#1D2128] text-xs font-medium text-[#A2A7B2] hover:text-[#F5F6F8] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 text-[#737A87]" />
              <span className="hidden md:inline">خروج</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {!handshakeResult || !activeIdToken ? (
            <section
              role={handshakeError ? 'alert' : 'status'}
              aria-live="polite"
              className="min-h-[320px] rounded-2xl border border-white/[0.09] bg-[#171A20] p-6 flex flex-col items-center justify-center gap-4 text-center"
            >
              <ShieldCheck className="w-8 h-8 text-[#60A5FA]" />
              <h2 className="text-sm font-semibold text-[#F5F6F8]">
                {handshakeError ? 'احراز هویت محیط کاری کامل نشد' : 'در حال آماده‌سازی نشست امن'}
              </h2>
              <p className="max-w-xl text-xs leading-6 text-[#A2A7B2]">
                {handshakeError?.message ??
                  (handshakeLoading
                    ? 'در حال تأیید نشست Firebase و دسترسی امن به داده‌های سازمان هستیم.'
                    : 'تا پیش از تأیید کامل هویت و دسترسی، داده‌های گفتگوها، تیکت‌ها و تنظیمات بارگذاری نمی‌شوند.')}
              </p>
              {handshakeError && firebaseUser ? (
                <button
                  type="button"
                  onClick={() => void runServerHandshakeForUser(firebaseUser)}
                  disabled={handshakeLoading}
                  className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  تلاش مجدد برای اتصال امن
                </button>
              ) : null}
            </section>
          ) : (
          <Suspense
            fallback={
              <div role="status" className="min-h-[320px] grid place-items-center text-sm text-[#A2A7B2]">
                در حال بارگذاری بخش...
              </div>
            }
          >
          <PageTransition idKey={`${activeOperatorNav}-${tenantEpoch}`}>
            {activeOperatorNav === 'overview' ? (
              <OverviewSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
                activeTenantSlug={tenantSlugFilter}
                activeTenantNameFa={activeTenantDisplayNameFa}
                onTenantChanged={handleWorkspaceTenantChanged}
              />
            ) : null}

            {activeOperatorNav === 'conversations' ? (
              <ConversationsInboxSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'customers' ? (
              <CustomersCrmSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'tickets' ? (
              <TicketsManagementSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'knowledge' ? (
              <KnowledgeBaseSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'assistant' ? (
              <AiAssistantSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'channels' ||
            activeOperatorNav === 'widget' ||
            activeOperatorNav === 'voice' ||
            activeOperatorNav === 'integrations' ? (
              <ChannelsSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                onNavigate={handleAdminNavSelect}
                idToken={activeIdToken}
                tenantSlug={tenantSlugFilter}
                tenantDisplayNameFa={activeTenantDisplayNameFa}
              />
            ) : null}

            {activeOperatorNav === 'team' ? (
              <TeamSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={handleEnableSampleFixtures}
                idToken={activeIdToken}
                tenantDisplayNameFa={activeTenantDisplayNameFa}
              />
            ) : null}

            {activeOperatorNav === 'analytics' ? (
              <AnalyticsSection
                idToken={activeIdToken}
                tenantDisplayNameFa={activeTenantDisplayNameFa}
              />
            ) : null}

            {activeOperatorNav === 'settings' ? (
              <WorkspaceSettingsSection
                idToken={activeIdToken}
                tenantDisplayNameFa={activeTenantDisplayNameFa}
                onTenantNameUpdated={(name) =>
                  handleWorkspaceTenantChanged({
                    id: businessSession?.tenantId || '',
                    slug: tenantSlugFilter,
                    name,
                  })
                }
              />
            ) : null}

            {activeOperatorNav === 'health' ? (
              canAccessProductHealth ? (
                <ProductHealthCenterSection
                  idToken={activeIdToken}
                  demoFixturesEnabled={demoFixturesEnabled}
                  isDevRuntime={isDevRuntime}
                />
              ) : (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-xs text-rose-200"
                >
                  دسترسی غیرمجاز (HTTP 403): مشاهده مرکز سلامت محصول فقط برای نقش‌های مالک، مدیر
                  سازمان یا مدیر عملیات مجاز است.
                </div>
              )
            ) : null}

            {activeOperatorNav === 'identity' ? (
              <IdentityDiagnosticsSection
                firebasePublicConfig={firebasePublicConfig}
                supabasePublicResolution={supabasePublicResolution}
                providerProbe={providerProbe}
                providerProbeLoading={providerProbeLoading}
                onRefreshProviderProbe={() => void runLiveProviderProbe()}
                authInitialized={authInitialized}
                firebaseUserEmail={firebaseUser?.email ?? null}
                firebaseUserUid={firebaseUser?.uid ?? null}
                authActionBusy={authActionBusy}
                lastSignInAttempt={lastSignInAttempt}
                emailInput={emailInput}
                passwordInput={passwordInput}
                onEmailChange={setEmailInput}
                onPasswordChange={setPasswordInput}
                onGoogleSignIn={(preferRedirect) => void handleGoogleSignIn(preferRedirect)}
                onEmailPasswordSubmit={(e) => void handleEmailPasswordSignIn(e)}
                onSignOut={() => void handleSignOutAll()}
                tenantSlugFilter={tenantSlugFilter}
                onTenantSlugFilterChange={setTenantSlugFilter}
                handshakeLoading={handshakeLoading}
                handshakeResult={handshakeResult}
                handshakeError={handshakeError}
                displayedSteps={displayedSteps}
                meSnapshot={meSnapshot}
                onRetryFullHandshake={() => {
                  if (firebaseUser) void runServerHandshakeForUser(firebaseUser);
                }}
                onRefreshMeOnly={() => void refreshMeSnapshotOnly()}
                supabaseRlsResult={supabaseRlsResult}
                supabaseRlsLoading={supabaseRlsLoading}
                onProbeSupabaseRls={() => void handleRunSupabaseRlsProbe()}
                healthState={healthState}
                onCheckHealth={() => void checkHealthEndpoint()}
              />
            ) : null}
          </PageTransition>
          </Suspense>
          )}
        </main>
      </div>
    </div>
  );
}
