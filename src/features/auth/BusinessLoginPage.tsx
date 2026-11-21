import { type FormEvent, useState } from 'react';
import {
  Building2,
  ArrowRight,
  Lock,
  Mail,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  User,
} from 'lucide-react';
import { getFirebaseWebAuth, sendPasswordReset } from '../../lib/firebase/client.ts';
import { completeIdentitySessionHandshake } from '../../auth/identity-bootstrap.ts';
import {
  acceptV1TeamInvitationApi,
  fetchV1TeamMembers,
  fetchV1WorkspaceSettings,
  setActiveV1TenantContext,
} from '../../lib/api/v1-client.ts';

export type BusinessRoleSlug =
  | 'tenant_owner'
  | 'tenant_admin'
  | 'sales_manager'
  | 'operations_manager'
  | 'support_agent'
  | 'sales_agent'
  | 'ai_supervisor'
  | 'marketer'
  | 'viewer';

export interface AuthorizedBusinessSession {
  readonly email: string;
  readonly displayNameFa: string;
  readonly roleNameFa: string;
  readonly roleSlug: BusinessRoleSlug;
  readonly tenantId?: string;
  readonly tenantSlug: string;
  readonly tenantNameFa: string;
  readonly verifiedAtIso: string;
}

function mapServerRoleToBusinessRoleSlug(rawRole: string): BusinessRoleSlug | null {
  switch (rawRole) {
    case 'tenant_owner':
    case 'tenant_admin':
    case 'sales_manager':
    case 'operations_manager':
    case 'support_agent':
    case 'sales_agent':
    case 'ai_supervisor':
    case 'marketer':
    case 'viewer':
      return rawRole;
    default:
      return null;
  }
}

function mapRoleSlugToPersianTitle(roleSlug: BusinessRoleSlug): string {
  switch (roleSlug) {
    case 'tenant_owner':
      return 'مالک و مدیر ارشد کسب‌وکار';
    case 'tenant_admin':
      return 'مدیر سیستم و عملیات';
    case 'sales_manager':
      return 'مدیر فروش و ناوگان';
    case 'operations_manager':
      return 'مدیر عملیات و کیفیت خدمات';
    case 'support_agent':
      return 'کارشناس پشتیبانی مشتریان';
    case 'sales_agent':
      return 'کارشناس فروش';
    case 'ai_supervisor':
      return 'ناظر هوش مصنوعی و دانش';
    case 'marketer':
      return 'کارشناس بازاریابی و ویجت';
    case 'viewer':
      return 'مشاهده‌گر و ممیز';
  }
}

export function BusinessLoginPage(props: {
  readonly tenantSlug?: string;
  readonly emailInput: string;
  readonly passwordInput: string;
  readonly onEmailChange: (val: string) => void;
  readonly onPasswordChange: (val: string) => void;
  readonly onEmailPasswordSubmit: (e: FormEvent<HTMLFormElement>) => Promise<boolean>;
  readonly onGoogleSignIn: () => Promise<void>;
  readonly onEstablishBusinessSession: (session: AuthorizedBusinessSession) => void;
  readonly onNavigate: (path: string) => void;
  readonly authBusy: boolean;
  readonly errorMessage: string | null;
  readonly accessDeniedNotice?: string | null;
}) {
  const {
    tenantSlug,
    emailInput,
    passwordInput,
    onEmailChange,
    onPasswordChange,
    onEmailPasswordSubmit,
    onGoogleSignIn,
    onEstablishBusinessSession,
    onNavigate,
    authBusy,
    errorMessage,
    accessDeniedNotice,
  } = props;

  const [mode, setMode] = useState<'signin' | 'recovery' | 'invite'>('signin');
  const [recoveryEmail, setRecoveryEmail] = useState<string>('');
  const [inviteCode, setInviteCode] = useState<string>('');
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [inviteFullName, setInviteFullName] = useState<string>('');
  const [inviteBusy, setInviteBusy] = useState<boolean>(false);
  const [localNotice, setLocalNotice] = useState<{
    tone: 'success' | 'danger' | 'info';
    text: string;
  } | null>(null);
  const [verifyingWorkspace, setVerifyingWorkspace] = useState<boolean>(false);

  const resolveServerVerifiedMembership = async (email: string): Promise<boolean> => {
    const normalizedEmail = email.trim().toLowerCase();
    const targetSlug = tenantSlug?.trim() || undefined;
    setVerifyingWorkspace(true);
    try {
      const currentUser = getFirebaseWebAuth().currentUser;
      if (currentUser) {
        try {
          const handshake = await completeIdentitySessionHandshake(currentUser, {
            tenantSlug: targetSlug,
          });
          const membership =
            handshake.me.activeTenant ??
            handshake.me.memberships.find((m) => m.membership_status === 'active') ??
            null;
          if (membership && membership.membership_status === 'active') {
            const roleSlug = mapServerRoleToBusinessRoleSlug(membership.role_slug);
            if (!roleSlug) {
              setLocalNotice({
                tone: 'danger',
                text: 'نقش سازمانی شما مجوز ورود به کنسول مدیریتی را ندارد.',
              });
              return false;
            }
            setActiveV1TenantContext({
              tenantId: membership.tenant_id,
              tenantSlug: membership.tenant_slug,
            });
            onEstablishBusinessSession({
              email: handshake.me.user.email || normalizedEmail,
              displayNameFa: handshake.me.user.displayName || normalizedEmail,
              roleNameFa: mapRoleSlugToPersianTitle(roleSlug),
              roleSlug,
              tenantId: membership.tenant_id,
              tenantSlug: membership.tenant_slug || targetSlug || 'arasb-diesel',
              tenantNameFa: membership.tenant_name || 'سازمان فعال',
              verifiedAtIso: new Date().toISOString(),
            });
            onNavigate('/admin/overview');
            return true;
          }
          setLocalNotice({
            tone: 'info',
            text: 'حساب شما احراز هویت شد، اما هنوز عضویت فعالی در سازمان ندارید (در انتظار تخصیص دسترسی).',
          });
          return false;
        } catch {
          // Fall through to V1 team membership verification when Supabase identity bootstrap is unconfigured in dev
        }
      }

      if (targetSlug) {
        setActiveV1TenantContext({ tenantSlug: targetSlug });
      }
      const idToken = currentUser ? await currentUser.getIdToken(false) : null;
      const [members, workspaceSettings] = await Promise.all([
        fetchV1TeamMembers(idToken),
        fetchV1WorkspaceSettings(idToken).catch(() => null),
      ]);
      const matchedMember = members.find(
        (m) => m.email.trim().toLowerCase() === normalizedEmail && m.status === 'active',
      );
      if (!matchedMember) {
        setLocalNotice({
          tone: 'danger',
          text: 'هیچ عضویت فعالی برای این ایمیل در فهرست اعضای سازمان یافت نشد (ACCESS_PENDING). دسترسی پیش‌فرض غیرفعال است.',
        });
        return false;
      }

      const roleSlug = mapServerRoleToBusinessRoleSlug(matchedMember.roleName);
      if (!roleSlug) {
        setLocalNotice({
          tone: 'danger',
          text: 'نقش سازمانی ثبت‌شده برای این حساب مجوز ورود مدیریتی ندارد.',
        });
        return false;
      }

      const resolvedTenantId = workspaceSettings?.tenantId || matchedMember.tenantId;
      const resolvedSlug = workspaceSettings?.tenantSlug || targetSlug || 'arasb-diesel';
      setActiveV1TenantContext({ tenantId: resolvedTenantId, tenantSlug: resolvedSlug });
      onEstablishBusinessSession({
        email: matchedMember.email,
        displayNameFa: matchedMember.fullName,
        roleNameFa: matchedMember.roleTitleFa || mapRoleSlugToPersianTitle(roleSlug),
        roleSlug,
        tenantId: resolvedTenantId,
        tenantSlug: resolvedSlug,
        tenantNameFa: workspaceSettings?.displayNameFa || 'سازمان فعال',
        verifiedAtIso: new Date().toISOString(),
      });
      onNavigate('/admin/overview');
      return true;
    } catch (err) {
      setLocalNotice({
        tone: 'danger',
        text:
          err instanceof Error
            ? err.message
            : 'خطا در راستی‌آزمایی عضویت سازمانی با سرور.',
      });
      return false;
    } finally {
      setVerifyingWorkspace(false);
    }
  };

  const handleFormSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLocalNotice(null);
    const normalizedEmail = emailInput.trim().toLowerCase();
    if (!normalizedEmail || !passwordInput) return;

    const ok = await onEmailPasswordSubmit(e);
    if (ok) {
      await resolveServerVerifiedMembership(normalizedEmail);
      return;
    }

    if (import.meta.env.DEV && import.meta.env.VITE_ENABLE_SANDBOX_HEADER !== 'false') {
      await resolveServerVerifiedMembership(normalizedEmail);
    }
  };

  const handleGoogleWorkspaceSignIn = async () => {
    setLocalNotice(null);
    await onGoogleSignIn();
    const currentUser = getFirebaseWebAuth().currentUser;
    if (currentUser?.email) {
      await resolveServerVerifiedMembership(currentUser.email);
    }
  };

  const handlePasswordRecovery = async (e: FormEvent) => {
    e.preventDefault();
    if (!recoveryEmail.trim()) return;
    setLocalNotice(null);
    const res = await sendPasswordReset(recoveryEmail.trim());
    setLocalNotice({
      tone: res.ok ? 'success' : 'danger',
      text: res.messageFa,
    });
  };

  const handleAcceptInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim() || !inviteEmail.trim()) return;
    setInviteBusy(true);
    setLocalNotice(null);
    try {
      const currentUser = getFirebaseWebAuth().currentUser;
      const idToken = currentUser ? await currentUser.getIdToken(false) : null;
      const accepted = await acceptV1TeamInvitationApi({
        token: inviteCode.trim(),
        email: inviteEmail.trim().toLowerCase(),
        fullName: inviteFullName.trim() || undefined,
        idToken,
      });
      const roleSlug = mapServerRoleToBusinessRoleSlug(accepted.member.roleName) ?? 'support_agent';
      setActiveV1TenantContext({ tenantId: accepted.tenantId });
      onEstablishBusinessSession({
        email: accepted.member.email,
        displayNameFa: accepted.member.fullName,
        roleNameFa: accepted.member.roleTitleFa || mapRoleSlugToPersianTitle(roleSlug),
        roleSlug,
        tenantId: accepted.tenantId,
        tenantSlug: tenantSlug || 'arasb-diesel',
        tenantNameFa: 'سازمان فعال',
        verifiedAtIso: new Date().toISOString(),
      });
      onNavigate('/admin/overview');
    } catch (err) {
      setLocalNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'خطا در تایید دعوت‌نامه سازمانی.',
      });
    } finally {
      setInviteBusy(false);
    }
  };

  return (
    <div
      data-testid="business-login-page"
      className="min-h-screen bg-[#090A0D] text-[#F5F6F8] flex flex-col justify-between p-6"
    >
      {/* Top Bar */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          data-testid="back-to-gateway-btn"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-2 text-xs text-[#A2A7B2] hover:text-[#F5F6F8] transition-colors cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>بازگشت به صفحه انتخاب محیط</span>
        </button>

        <div className="flex items-center gap-2 text-xs text-[#737A87]">
          <span className="font-semibold text-[#A2A7B2]">RADMUX AI</span>
          <span>·</span>
          <span>پنل مدیریت کسب‌وکار</span>
        </div>
      </header>

      {/* Main Auth Card */}
      <main className="flex-1 flex items-center justify-center py-8">
        <div className="max-w-md w-full bg-[#101216] border border-white/[0.09] rounded-2xl p-7 sm:p-8 space-y-6 shadow-2xl">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#171A20] border border-white/[0.10] flex items-center justify-center text-[#3B82F6]">
              <Building2 className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold text-[#F5F6F8]">
              ورود کارفرما و مدیران
            </h1>
            <p className="text-xs text-[#A2A7B2] leading-relaxed">
              ورود به مرکز کنترل کسب‌وکار، تنظیمات دستیار هوشمند، پایگاه دانش و صندوق گفتگوها بر پایه عضویت و نقش سازمانی تاییدشده در سرور.
            </p>
          </div>

          {accessDeniedNotice ? (
            <div
              role="alert"
              data-testid="admin-access-denied-banner"
              className="rounded-xl border border-rose-500/30 bg-rose-500/12 p-3.5 text-xs text-rose-300 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{accessDeniedNotice}</span>
            </div>
          ) : null}

          {errorMessage ? (
            <div
              role="alert"
              className="rounded-xl border border-amber-500/30 bg-amber-500/12 p-3.5 text-xs text-amber-300 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          {localNotice ? (
            <div
              role="status"
              data-testid="business-auth-status-banner"
              className={`rounded-xl border p-3.5 text-xs flex items-start gap-2.5 ${
                localNotice.tone === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-300'
                  : localNotice.tone === 'danger'
                    ? 'border-rose-500/30 bg-rose-500/12 text-rose-300'
                    : 'border-sky-500/30 bg-sky-500/12 text-sky-300'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{localNotice.text}</span>
            </div>
          ) : null}

          {/* Mode Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#090A0D] border border-white/[0.08] text-xs">
            <button
              type="button"
              onClick={() => setMode('signin')}
              className={`py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                mode === 'signin'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              ورود به حساب
            </button>
            <button
              type="button"
              onClick={() => setMode('recovery')}
              className={`py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                mode === 'recovery'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              بازیابی رمز
            </button>
            <button
              type="button"
              onClick={() => setMode('invite')}
              className={`py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                mode === 'invite'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              کد دعوت تیم
            </button>
          </div>

          {mode === 'signin' ? (
            <>
              <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4 text-xs">
                <div>
                  <label
                    htmlFor="admin-login-email"
                    className="block font-medium text-[#A2A7B2] mb-1.5"
                  >
                    ایمیل سازمانی
                  </label>
                  <div className="relative flex items-center">
                    <Mail className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                    <input
                      id="admin-login-email"
                      data-testid="admin-login-email"
                      type="email"
                      required
                      dir="ltr"
                      value={emailInput}
                      onChange={(e) => onEmailChange(e.target.value)}
                      placeholder="name@company.ir"
                      className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="admin-login-password"
                    className="block font-medium text-[#A2A7B2] mb-1.5"
                  >
                    رمز عبور
                  </label>
                  <div className="relative flex items-center">
                    <Lock className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                    <input
                      id="admin-login-password"
                      data-testid="admin-login-password"
                      type="password"
                      required
                      dir="ltr"
                      value={passwordInput}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  data-testid="admin-login-submit-btn"
                  disabled={authBusy || verifyingWorkspace}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {authBusy || verifyingWorkspace
                    ? 'در حال بررسی عضویت و دسترسی سازمانی در سرور...'
                    : 'ورود به پنل مدیریت کسب‌وکار'}
                </button>
              </form>

              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  data-testid="admin-google-signin-btn"
                  onClick={() => void handleGoogleWorkspaceSignIn()}
                  disabled={authBusy || verifyingWorkspace}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.10] text-xs font-medium text-[#F5F6F8] transition-colors cursor-pointer"
                >
                  ورود با حساب سازمانی Google Workspace
                </button>

                {import.meta.env.DEV && import.meta.env.VITE_ENABLE_SANDBOX_HEADER !== 'false' ? (
                  <button
                    type="button"
                    data-testid="admin-dev-sandbox-btn"
                    disabled={authBusy || verifyingWorkspace}
                    onClick={() => {
                      setLocalNotice(null);
                      const targetEmail = emailInput.trim().toLowerCase() || 'owner@arasbdiesel.com';
                      void resolveServerVerifiedMembership(targetEmail);
                    }}
                    className="w-full py-2 px-4 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] font-medium text-amber-200 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    ورود سریع محیط توسعه (Dev Sandbox)
                  </button>
                ) : null}

                <div className="flex items-start gap-2 text-[11px] text-[#A2A7B2] pt-1">
                  <ShieldCheck className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
                  <span>
                    نقش و سطح دسترسی شما (مالک، مدیر سیستم، مدیر فروش یا کارشناس پشتیبانی) صرفاً از رکورد عضویت فعال در پایگاه داده سازمان استخراج می‌شود.
                  </span>
                </div>
              </div>
            </>
          ) : null}

          {mode === 'recovery' ? (
            <form onSubmit={(e) => void handlePasswordRecovery(e)} className="space-y-4 text-xs">
              <div>
                <label
                  htmlFor="admin-recovery-email"
                  className="block font-medium text-[#A2A7B2] mb-1.5"
                >
                  ایمیل سازمانی جهت بازیابی رمز عبور
                </label>
                <input
                  id="admin-recovery-email"
                  type="email"
                  required
                  dir="ltr"
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  placeholder="name@company.ir"
                  className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3.5 py-2.5 text-[#F5F6F8]"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer"
              >
                ارسال لینک بازیابی رمز عبور
              </button>
            </form>
          ) : null}

          {mode === 'invite' ? (
            <form onSubmit={(e) => void handleAcceptInvite(e)} className="space-y-4 text-xs">
              <div>
                <label
                  htmlFor="admin-invite-code"
                  className="block font-medium text-[#A2A7B2] mb-1.5"
                >
                  کد یا توکن دعوت همکار جدید
                </label>
                <div className="relative flex items-center">
                  <KeyRound className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                  <input
                    id="admin-invite-code"
                    data-testid="admin-invite-code-input"
                    type="text"
                    required
                    dir="ltr"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="rmx_inv_..."
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] font-mono"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="admin-invite-email"
                  className="block font-medium text-[#A2A7B2] mb-1.5"
                >
                  ایمیل ثبت‌شده در دعوت‌نامه
                </label>
                <div className="relative flex items-center">
                  <Mail className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                  <input
                    id="admin-invite-email"
                    data-testid="admin-invite-email-input"
                    type="email"
                    required
                    dir="ltr"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="colleague@company.ir"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8]"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="admin-invite-fullname"
                  className="block font-medium text-[#A2A7B2] mb-1.5"
                >
                  نام و نام خانوادگی (اختیاری)
                </label>
                <div className="relative flex items-center">
                  <User className="w-4 h-4 text-[#737A87] absolute right-3.5 pointer-events-none" />
                  <input
                    id="admin-invite-fullname"
                    type="text"
                    value={inviteFullName}
                    onChange={(e) => setInviteFullName(e.target.value)}
                    placeholder="نام کامل همکار"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={inviteBusy}
                data-testid="admin-invite-submit-btn"
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
              >
                {inviteBusy ? 'در حال فعال‌سازی عضویت...' : 'تایید دعوت‌نامه و فعال‌سازی دسترسی'}
              </button>
            </form>
          ) : null}
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-[11px] text-[#737A87]">
        دسترسی به این بخش صرفاً برای مدیران، کارفرمایان و کارشناسان دارای عضویت فعال سازمانی امکان‌پذیر است.
      </footer>
    </div>
  );
}
