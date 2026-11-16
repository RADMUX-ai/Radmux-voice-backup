import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  LayoutDashboard,
  MessageSquare,
  Users,
  TicketCheck,
  BookOpen,
  Sparkles,
  Globe,
  PhoneCall,
  UserCog,
  BarChart3,
  Plug,
  Settings,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Bell,
  Menu,
  X,
  Check,
  ShieldCheck,
  LogIn,
} from 'lucide-react';
import {
  completeIdentitySessionHandshake,
  fetchAuthenticatedIdentityMe,
  IdentityBootstrapHttpError,
  type CompleteIdentityHandshakeResult,
  type IdentityHandshakeStepRecord,
  type IdentityMeSuccessPayload,
} from './auth/identity-bootstrap.ts';
import {
  getFirebaseWebAuth,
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
import type { OperatorNavKey, WorkspaceSurfaceMode } from './types/workspace.ts';
import {
  SAMPLE_CONVERSATIONS,
  SAMPLE_KNOWLEDGE_DOCUMENTS,
  SAMPLE_TICKETS,
} from './features/fixtures/arasb-sample-data.ts';
import { OverviewSection } from './features/dashboard/OverviewSection.tsx';
import { ConversationsInboxSection } from './features/conversations/ConversationsInboxSection.tsx';
import { CustomersCrmSection } from './features/customers/CustomersCrmSection.tsx';
import { TicketsManagementSection } from './features/tickets/TicketsManagementSection.tsx';
import { KnowledgeBaseSection } from './features/knowledge/KnowledgeBaseSection.tsx';
import { AiAssistantSection } from './features/assistant/AiAssistantSection.tsx';
import { WebsiteWidgetSection } from './features/widget/WebsiteWidgetSection.tsx';
import { VoiceWorkspaceSection } from './features/voice/VoiceWorkspaceSection.tsx';
import {
  TeamSection,
  AnalyticsSection,
  IntegrationsSection,
  WorkspaceSettingsSection,
} from './features/team/TeamAndSettingsSection.tsx';
import { IdentityDiagnosticsSection } from './features/identity/IdentityDiagnosticsSection.tsx';
import { ProductHealthCenterSection } from './features/health/ProductHealthCenterSection.tsx';
import { CustomerPortalView } from './features/customer-portal/CustomerPortalView.tsx';
import {
  fetchV1OperatorNotifications,
  markV1OperatorNotificationReadApi,
  type V1NotificationDto,
} from './lib/api/v1-client.ts';
import {
  ModalDialog,
  PageTransition,
} from './design-system/components/Primitives.tsx';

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

const NAVIGATION_GROUPS: readonly {
  groupTitleFa: string;
  items: readonly {
    key: OperatorNavKey;
    labelFa: string;
    icon: typeof LayoutDashboard;
    badgeCount?: number;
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
        labelFa: 'گفتگوها',
        icon: MessageSquare,
        badgeCount: SAMPLE_CONVERSATIONS.length,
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
        badgeCount: SAMPLE_TICKETS.length,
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
        badgeCount: SAMPLE_KNOWLEDGE_DOCUMENTS.length,
      },
      {
        key: 'assistant',
        labelFa: 'دستیار هوشمند',
        icon: Sparkles,
      },
      {
        key: 'widget',
        labelFa: 'ویجت وب‌سایت',
        icon: Globe,
      },
      {
        key: 'voice',
        labelFa: 'پشتیبانی صوتی',
        icon: PhoneCall,
      },
    ],
  },
  {
    groupTitleFa: 'مدیریت',
    items: [
      {
        key: 'team',
        labelFa: 'تیم و دسترسی‌ها',
        icon: UserCog,
      },
      {
        key: 'analytics',
        labelFa: 'تحلیل و عملکرد',
        icon: BarChart3,
      },
      {
        key: 'integrations',
        labelFa: 'یکپارچه‌سازی‌ها',
        icon: Plug,
      },
      {
        key: 'settings',
        labelFa: 'تنظیمات محیط کار',
        icon: Settings,
      },
    ],
  },
];

export default function App() {
  const isDevRuntime = Boolean(import.meta.env.DEV);

  const [surfaceMode, setSurfaceMode] =
    useState<WorkspaceSurfaceMode>('operator_workspace');
  const [activeOperatorNav, setActiveOperatorNav] =
    useState<OperatorNavKey>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [demoFixturesEnabled, setDemoFixturesEnabled] = useState<boolean>(isDevRuntime);
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [accountModalOpen, setAccountModalOpen] = useState<boolean>(false);
  const [operatorNotifications, setOperatorNotifications] = useState<
    readonly V1NotificationDto[]
  >([]);

  const firebasePublicConfig = useMemo(() => resolvePublicFirebaseWebConfig(), []);
  const supabasePublicResolution = useMemo(() => resolvePublicSupabaseBrowserConfig(), []);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [activeIdToken, setActiveIdToken] = useState<string | null>(null);
  const [authInitialized, setAuthInitialized] = useState<boolean>(false);
  const [authActionBusy, setAuthActionBusy] = useState<boolean>(false);
  const [lastSignInAttempt, setLastSignInAttempt] =
    useState<FirebaseSignInAttemptResult | null>(null);

  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [tenantSlugFilter, setTenantSlugFilter] = useState<string>('arasb-diesel');
  const tenantSlugFilterRef = useRef<string>('arasb-diesel');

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

  useEffect(() => {
    tenantSlugFilterRef.current = tenantSlugFilter;
  }, [tenantSlugFilter]);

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
    try {
      const probe = await probeFirebaseProvidersLive();
      setProviderProbe(probe);
    } finally {
      setProviderProbeLoading(false);
    }
  }, []);

  const runServerHandshakeForUser = useCallback(
    async (user: User, explicitTenantSlug?: string) => {
      setHandshakeLoading(true);
      setHandshakeError(null);

      try {
        const targetSlug = (explicitTenantSlug ?? tenantSlugFilterRef.current).trim();
        const result = await completeIdentitySessionHandshake(user, {
          tenantSlug: targetSlug || undefined,
        });
        setHandshakeResult(result);
        setMeSnapshot(result.me);
        setHandshakeError(null);
      } catch (err) {
        setHandshakeResult(null);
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
      } finally {
        setHandshakeLoading(false);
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
      // Keep fallback
    }
  }, []);

  useEffect(() => {
    void checkHealthEndpoint();
    void loadOperatorNotifications(null);

    const unsubscribe = subscribeToFirebaseAuthState((nextUser) => {
      setFirebaseUser(nextUser);
      setAuthInitialized(true);

      if (nextUser) {
        void nextUser.getIdToken(false).then((tok) => {
          setActiveIdToken(tok);
          void loadOperatorNotifications(tok);
        });
        void runServerHandshakeForUser(nextUser);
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
  }, [checkHealthEndpoint, runServerHandshakeForUser, loadOperatorNotifications]);

  const handleGoogleSignIn = async (preferRedirect: boolean) => {
    setAuthActionBusy(true);
    setLastSignInAttempt(null);
    try {
      const attempt = await signInWithGoogleWithRedirectFallback({ preferRedirect });
      setLastSignInAttempt(attempt);
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleEmailPasswordSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthActionBusy(true);
    setLastSignInAttempt(null);
    try {
      const attempt = await signInWithEmailPassword(emailInput, passwordInput);
      setLastSignInAttempt(attempt);
      if (attempt.status === 'AUTHENTICATED') {
        setPasswordInput('');
        setAccountModalOpen(false);
      }
    } finally {
      setAuthActionBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthActionBusy(true);
    try {
      await signOutFirebaseUser();
      setLastSignInAttempt(null);
      setHandshakeResult(null);
      setMeSnapshot(null);
      setHandshakeError(null);
      setSupabaseRlsResult(null);
    } finally {
      setAuthActionBusy(false);
    }
  };

  const displayedSteps: readonly IdentityHandshakeStepRecord[] =
    handshakeResult?.steps ?? DEFAULT_HANDSHAKE_STEPS;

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

  const quickSearchResults = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const convMatches = SAMPLE_CONVERSATIONS.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.customerNameFa.toLowerCase().includes(q) ||
        c.subjectFa.toLowerCase().includes(q),
    ).map((c) => ({
      id: `conv-${c.id}`,
      code: c.code,
      labelFa: `${c.customerNameFa} — ${c.subjectFa}`,
      targetNav: 'conversations' as OperatorNavKey,
      categoryFa: 'گفتگو',
    }));

    const ticketMatches = SAMPLE_TICKETS.filter(
      (t) =>
        t.code.toLowerCase().includes(q) ||
        t.titleFa.toLowerCase().includes(q) ||
        t.customerNameFa.toLowerCase().includes(q),
    ).map((t) => ({
      id: `tck-${t.id}`,
      code: t.code,
      labelFa: t.titleFa,
      targetNav: 'tickets' as OperatorNavKey,
      categoryFa: 'تیکت',
    }));

    const docMatches = SAMPLE_KNOWLEDGE_DOCUMENTS.filter(
      (d) =>
        d.sourceId.toLowerCase().includes(q) || d.titleFa.toLowerCase().includes(q),
    ).map((d) => ({
      id: `doc-${d.id}`,
      code: d.sourceId,
      labelFa: d.titleFa,
      targetNav: 'knowledge' as OperatorNavKey,
      categoryFa: 'سند دانش',
    }));

    return [...convMatches, ...ticketMatches, ...docMatches].slice(0, 6);
  }, [globalSearchQuery]);

  const unreadNotificationsCount = useMemo(
    () => operatorNotifications.filter((n) => !n.isRead).length,
    [operatorNotifications],
  );

  // Application B — Independent Customer Portal
  if (surfaceMode === 'customer_portal') {
    return (
      <div className="min-h-screen flex flex-col">
        <div className="bg-slate-900 text-slate-200 px-4 py-1.5 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>درگاه اختصاصی مشتریان آراسب دیزل</span>
          </div>
          <button
            type="button"
            data-testid="surface-operator-btn"
            onClick={() => setSurfaceMode('operator_workspace')}
            className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white font-medium transition-colors cursor-pointer"
          >
            بازگشت به محیط کاری اپراتور
          </button>
        </div>

        <CustomerPortalView
          idToken={activeIdToken}
          firebaseUserEmail={firebaseUser?.email ?? null}
          firebaseUserUid={firebaseUser?.uid ?? null}
          onSwitchToOperatorWorkspace={() => setSurfaceMode('operator_workspace')}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-slate-900 flex">
      {/* Desktop Right-Hand RTL Collapsible Sidebar */}
      <aside
        aria-label="منوی اصلی فضای کاری"
        className={`hidden lg:flex flex-col bg-white border-l border-slate-200/80 shrink-0 transition-all duration-200 ease-out sticky top-0 h-screen z-30 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {/* Sidebar Brand & Workspace Header */}
        <div className="h-14 px-3.5 border-b border-slate-200/80 flex items-center justify-between gap-2">
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#0066CC] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-xs">
                R
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  آراسب دیزل
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  RADMUX Support OS
                </div>
              </div>
            </div>
          ) : (
            <div className="w-8 h-8 rounded-xl bg-[#0066CC] text-white flex items-center justify-center font-bold text-sm mx-auto">
              R
            </div>
          )}

          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'باز کردن منوی کناری' : 'جمع کردن منوی کناری'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelRightOpen className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Navigation Groups */}
        <div className="flex-1 overflow-y-auto py-4 px-2.5 space-y-5">
          {NAVIGATION_GROUPS.map((group) => (
            <div key={group.groupTitleFa} className="space-y-1">
              {!sidebarCollapsed ? (
                <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400">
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
                        onClick={() => setActiveOperatorNav(item.key)}
                        className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#0066CC]/[0.09] text-[#0066CC]'
                            : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                        }`}
                      >
                        <div
                          className={`flex items-center gap-2.5 min-w-0 ${
                            sidebarCollapsed ? 'mx-auto' : ''
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-[#0066CC]' : 'text-slate-400'
                            }`}
                          />
                          {!sidebarCollapsed ? (
                            <span className="truncate">{item.labelFa}</span>
                          ) : null}
                        </div>

                        {!sidebarCollapsed && typeof item.badgeCount === 'number' ? (
                          <span
                            className={`text-[11px] tabular-nums ${
                              isActive
                                ? 'text-[#0066CC] font-semibold'
                                : 'text-slate-400'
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
          ))}
        </div>

        {/* Sidebar Profile Footer */}
        <div className="p-3 border-t border-slate-200/80">
          <button
            type="button"
            onClick={() => setAccountModalOpen(true)}
            className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-slate-100/80 transition-colors text-right cursor-pointer"
          >
            <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center text-xs font-semibold shrink-0">
              {firebaseUser?.email ? firebaseUser.email[0].toUpperCase() : 'ک'}
            </div>
            {!sidebarCollapsed ? (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  {firebaseUser?.email ?? 'کارشناس ارشد فروش'}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {meSnapshot?.activeTenant?.role_name_fa ?? 'واحد فروش و پشتیبانی'}
                </div>
              </div>
            ) : null}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileSidebarOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={() => setMobileSidebarOpen(false)}
            className="fixed inset-0 bg-slate-950/35 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 w-64 bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#0066CC] text-white flex items-center justify-center font-bold text-xs">
                  R
                </div>
                <span className="text-xs font-semibold text-slate-900">
                  گروه خودرویی آراسب دیزل
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {NAVIGATION_GROUPS.map((group) => (
                <div key={group.groupTitleFa} className="space-y-1">
                  <div className="px-2 text-[11px] font-medium text-slate-400">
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
                              setActiveOperatorNav(item.key);
                              setMobileSidebarOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium ${
                              isActive
                                ? 'bg-[#0066CC]/[0.09] text-[#0066CC]'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <Icon className="w-4 h-4" />
                              <span>{item.labelFa}</span>
                            </span>
                            {typeof item.badgeCount === 'number' ? (
                              <span className="text-[11px] tabular-nums">
                                {item.badgeCount}
                              </span>
                            ) : null}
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
        {/* Top Glass Header */}
        <header className="h-14 rmx-glass-header sticky top-0 z-20 px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Right: Mobile Menu Button + Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="باز کردن منوی موبایل"
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav
              aria-label="مسیر صفحه"
              className="flex items-center gap-1.5 text-xs text-slate-500 truncate"
            >
              <span className="hidden sm:inline">آراسب دیزل</span>
              <span aria-hidden="true" className="hidden sm:inline text-slate-300">
                /
              </span>
              <span className="hidden md:inline">{activeNavMeta.groupTitleFa}</span>
              <span aria-hidden="true" className="hidden md:inline text-slate-300">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {activeNavMeta.labelFa}
              </span>
            </nav>
          </div>

          {/* Center: Global Command Search */}
          <div className="relative flex-1 max-w-md hidden sm:block">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 pointer-events-none" />
              <input
                id="workspace-global-search"
                type="search"
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="جستجوی سریع گفتگو، مشتری، تیکت یا سند..."
                className="w-full rounded-lg border border-slate-200/90 bg-white/90 pr-8 pl-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#0066CC] focus:outline-none transition-all"
              />
            </div>

            {quickSearchResults.length > 0 ? (
              <div
                role="listbox"
                aria-label="نتایج جستجوی سریع"
                className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200/90 rounded-xl shadow-xl z-40 divide-y divide-slate-100 max-h-64 overflow-y-auto"
              >
                {quickSearchResults.map((res) => (
                  <button
                    key={res.id}
                    type="button"
                    onClick={() => {
                      setSurfaceMode('operator_workspace');
                      setActiveOperatorNav(res.targetNav);
                      setGlobalSearchQuery('');
                    }}
                    className="w-full text-right px-3.5 py-2.5 text-xs hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-medium text-slate-900 truncate">
                      {res.labelFa}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0 font-mono">
                      {res.categoryFa} · {res.code}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Left: Surface Switcher, Notifications & Account */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Surface Switcher */}
            <div
              role="group"
              aria-label="تغییر محیط کاربری"
              className="inline-flex items-center p-0.5 bg-slate-200/70 border border-slate-200/80 rounded-lg"
            >
              <button
                type="button"
                data-testid="surface-operator-btn"
                onClick={() => setSurfaceMode('operator_workspace')}
                className="px-2.5 py-1 text-xs font-medium rounded-md bg-white text-slate-900 shadow-2xs cursor-pointer whitespace-nowrap"
              >
                فضای اپراتور
              </button>
              <button
                type="button"
                data-testid="surface-customer-portal-btn"
                onClick={() => setSurfaceMode('customer_portal')}
                className="px-2.5 py-1 text-xs font-medium rounded-md text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
              >
                درگاه مشتری
              </button>
            </div>

            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                aria-label="اعلان‌های عملیاتی"
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((v) => !v)}
                className="relative p-2 rounded-lg border border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadNotificationsCount > 0 ? (
                  <span className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-[#0066CC] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                ) : null}
              </button>

              {notificationsOpen ? (
                <div
                  role="dialog"
                  aria-label="فهرست اعلان‌ها"
                  className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:top-auto sm:left-0 sm:mt-2 sm:w-80 bg-white border border-slate-200/90 rounded-2xl shadow-xl z-40 overflow-hidden text-xs"
                >
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
                    <span className="font-semibold text-slate-900">اعلان‌های محیط کار</span>
                    <div className="flex items-center gap-2">
                      {unreadNotificationsCount > 0 ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await markV1OperatorNotificationReadApi('all', activeIdToken);
                            await loadOperatorNotifications(activeIdToken);
                          }}
                          className="text-[11px] font-medium text-[#0066CC] hover:underline cursor-pointer"
                        >
                          خواندن همه
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setNotificationsOpen(false)}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {operatorNotifications.length === 0 ? (
                      <li className="p-5 text-center text-slate-400">
                        اعلان جدیدی وجود ندارد.
                      </li>
                    ) : (
                      operatorNotifications.map((notif) => (
                        <li
                          key={notif.id}
                          className={`p-3.5 space-y-1 ${
                            notif.isRead ? 'bg-white' : 'bg-[#0066CC]/[0.04]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-slate-900">{notif.title}</p>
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
                                className="text-[11px] text-[#0066CC] hover:underline shrink-0 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                          </div>
                          <p className="text-slate-600 leading-relaxed">{notif.body}</p>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              ) : null}
            </div>

            {/* Account & Sign-in Trigger */}
            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200/90 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden md:inline">
                {firebaseUser ? firebaseUser.email : 'حساب کاربری'}
              </span>
            </button>
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <PageTransition idKey={activeOperatorNav}>
            {activeOperatorNav === 'overview' ? (
              <OverviewSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'conversations' ? (
              <ConversationsInboxSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'customers' ? (
              <CustomersCrmSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'tickets' ? (
              <TicketsManagementSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'knowledge' ? (
              <KnowledgeBaseSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'assistant' ? (
              <AiAssistantSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'widget' ? (
              <WebsiteWidgetSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'voice' ? (
              <VoiceWorkspaceSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                onNavigate={setActiveOperatorNav}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'team' ? (
              <TeamSection
                demoFixturesEnabled={demoFixturesEnabled}
                isDevRuntime={isDevRuntime}
                onEnableSampleFixtures={() => setDemoFixturesEnabled(true)}
                idToken={activeIdToken}
              />
            ) : null}

            {activeOperatorNav === 'analytics' ? (
              <AnalyticsSection idToken={activeIdToken} />
            ) : null}

            {activeOperatorNav === 'integrations' ? <IntegrationsSection /> : null}

            {activeOperatorNav === 'settings' ? (
              <WorkspaceSettingsSection idToken={activeIdToken} />
            ) : null}

            {activeOperatorNav === 'health' ? (
              <ProductHealthCenterSection idToken={activeIdToken} />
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
                onSignOut={() => void handleSignOut()}
                tenantSlugFilter={tenantSlugFilter}
                onTenantSlugFilterChange={setTenantSlugFilter}
                handshakeLoading={handshakeLoading}
                handshakeResult={handshakeResult}
                handshakeError={handshakeError}
                displayedSteps={displayedSteps}
                meSnapshot={meSnapshot}
                onRetryFullHandshake={() => {
                  if (firebaseUser) {
                    void runServerHandshakeForUser(firebaseUser, tenantSlugFilter);
                  }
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
        </main>
      </div>

      {/* Account & Sign-in Modal */}
      <ModalDialog
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title="حساب کاربری و دسترسی سازمان"
        subtitle="ورود کارشناس فروش و پشتیبانی به محیط کاری آراسب دیزل"
      >
        <div className="space-y-4 text-xs">
          {firebaseUser ? (
            <div className="space-y-3">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-emerald-950">
                <div className="font-semibold">نشست کاربری فعال</div>
                <div dir="ltr" className="font-mono text-right mt-0.5">
                  {firebaseUser.email}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 font-medium cursor-pointer"
                >
                  خروج از حساب کاربری
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleEmailPasswordSignIn(e)} className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  پست الکترونیک سازمانی
                </label>
                <input
                  type="email"
                  required
                  dir="ltr"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="operator@arasbdiesel.com"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">گذرواژه</label>
                <input
                  type="password"
                  required
                  dir="ltr"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn(false)}
                  disabled={authActionBusy}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer"
                >
                  ورود با حساب گوگل
                </button>
                <button
                  type="submit"
                  disabled={authActionBusy}
                  className="px-4 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer"
                >
                  {authActionBusy ? 'در حال بررسی...' : 'ورود به سیستم'}
                </button>
              </div>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
            <span>ابزارهای پیشرفته مدیر سیستم:</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setAccountModalOpen(false);
                  setActiveOperatorNav('health');
                }}
                className="hover:text-slate-700 cursor-pointer"
              >
                وضعیت سرویس‌ها
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountModalOpen(false);
                  setActiveOperatorNav('identity');
                }}
                className="hover:text-slate-700 cursor-pointer"
              >
                ممیزی نشست
              </button>
            </div>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
