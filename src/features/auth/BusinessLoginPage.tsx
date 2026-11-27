import { type FormEvent, useEffect, useRef, useState } from 'react';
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
import {
  getFirebaseWebAuth,
  registerWithEmailPassword,
  sendPasswordReset,
  sendVerificationEmailToCurrentUser,
  signInWithGoogleWithRedirectFallback,
} from '../../lib/firebase/client.ts';
import type { FirebaseLiveProviderProbeResult } from '../../lib/firebase/client.ts';
import {
  completeIdentitySessionHandshake,
  IdentityBootstrapHttpError,
} from '../../auth/identity-bootstrap.ts';
import {
  acceptV1TeamInvitationApi,
  fetchV1TeamMembers,
  fetchV1WorkspaceSettings,
  isClientDevSandboxHeaderEnabled,
  registerV1BusinessAccountApi,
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
  readonly firebaseUserEmail?: string | null;
  readonly firebaseUserUid?: string | null;
  readonly firebaseUserEmailVerified?: boolean;
  readonly emailInput: string;
  readonly passwordInput: string;
  readonly onEmailChange: (val: string) => void;
  readonly onPasswordChange: (val: string) => void;
  readonly onEmailPasswordSubmit: (e: FormEvent<HTMLFormElement>) => Promise<boolean>;
  readonly onGoogleSignIn: () => Promise<void>;
  readonly onEstablishBusinessSession: (session: AuthorizedBusinessSession) => void;
  readonly onNavigate: (path: string) => void;
  readonly authBusy: boolean;
  readonly providerProbe?: FirebaseLiveProviderProbeResult | null;
  readonly providerProbeLoading?: boolean;
  readonly errorMessage: string | null;
  readonly accessDeniedNotice?: string | null;
}) {
  const {
    tenantSlug,
    firebaseUserEmail,
    firebaseUserUid,
    firebaseUserEmailVerified,
    emailInput,
    passwordInput,
    onEmailChange,
    onPasswordChange,
    onEmailPasswordSubmit,
    onGoogleSignIn,
    onEstablishBusinessSession,
    onNavigate,
    authBusy,
    providerProbe = null,
    providerProbeLoading = false,
    errorMessage,
    accessDeniedNotice,
  } = props;

  const emailLoginDisabled = providerProbe?.emailPasswordStatus !== 'ACTIVE';
  const emailLoginNotice = providerProbe?.emailPasswordStatus === 'BLOCKED'
    ? 'ورود با ایمیل و رمز عبور در Firebase این پروژه غیرفعال است. برای ورود مدیر از Google Workspace استفاده کنید.'
    : 'وضعیت ورود با ایمیل و رمز عبور در Firebase تأیید نشده است؛ این روش تا تأیید فعال‌بودن Provider مسدود می‌ماند. برای ورود از Google Workspace استفاده کنید.';

  const [mode, setMode] = useState<'signin' | 'register' | 'recovery' | 'invite'>('signin');
  const [recoveryEmail, setRecoveryEmail] = useState<string>('');
  const [inviteCode, setInviteCode] = useState<string>('');
  const [inviteEmail, setInviteEmail] = useState<string>('');
  const [inviteFullName, setInviteFullName] = useState<string>('');
  const [inviteBusy, setInviteBusy] = useState<boolean>(false);

  // Self-serve Business Registration state
  const [regOwnerName, setRegOwnerName] = useState<string>('');
  const [regEmail, setRegEmail] = useState<string>('');
  const [regPassword, setRegPassword] = useState<string>('');
  const [regConfirmPassword, setRegConfirmPassword] = useState<string>('');
  const [regCompanyName, setRegCompanyName] = useState<string>('');
  const [regTenantSlug, setRegTenantSlug] = useState<string>('');
  const [regSupportPhone, setRegSupportPhone] = useState<string>('');
  const [regSupportEmail, setRegSupportEmail] = useState<string>('');
  const [regTermsAccepted, setRegTermsAccepted] = useState<boolean>(false);
  const [regBusy, setRegBusy] = useState<boolean>(false);
  const [regAwaitingVerification, setRegAwaitingVerification] = useState<boolean>(false);
  const [regIdempotencyKey, setRegIdempotencyKey] = useState<string>(() =>
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `bizreg-${Date.now()}`,
  );

  const [localNotice, setLocalNotice] = useState<{
    tone: 'success' | 'danger' | 'info';
    text: string;
  } | null>(null);
  const [verifyingWorkspace, setVerifyingWorkspace] = useState<boolean>(false);
  const [needsOwnerActivation, setNeedsOwnerActivation] = useState<boolean>(false);
  const [ownerEmailVerified, setOwnerEmailVerified] = useState<boolean | null>(
    firebaseUserEmailVerified ?? null,
  );
  const [isExistingTenantOwnerClaim, setIsExistingTenantOwnerClaim] = useState<boolean>(false);
  const lastMembershipResolutionKeyRef = useRef<string | null>(null);

  const normalizeSlug = (raw: string): string =>
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);

  const normalizedRegSlug = normalizeSlug(regTenantSlug);

  const resolveServerVerifiedMembership = async (email: string): Promise<boolean> => {
    const normalizedEmail = email.trim().toLowerCase();
    const targetSlug = tenantSlug?.trim().toLowerCase() || undefined;
    setVerifyingWorkspace(true);
    try {
      const currentUser = getFirebaseWebAuth().currentUser;
      if (currentUser) {
        try {
          // Do not scope identity/me to a tenant before membership is known.
          // A first-time owner has no membership yet; /identity/me with a
          // tenant header correctly returns 403 for that identity.
          const handshake = await completeIdentitySessionHandshake(currentUser);
          const activeMemberships = handshake.me.memberships.filter(
            (membership) => membership.membership_status === 'active',
          );
          const membership = targetSlug
            ? activeMemberships.find(
                (candidate) => candidate.tenant_slug.trim().toLowerCase() === targetSlug,
              ) ?? null
            : handshake.me.activeTenant ?? activeMemberships[0] ?? null;

          setOwnerEmailVerified(handshake.me.user.emailVerified);
          if (membership) {
            setNeedsOwnerActivation(false);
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
              tenantSlug: membership.tenant_slug,
              tenantNameFa: membership.tenant_name || 'سازمان فعال',
              verifiedAtIso: new Date().toISOString(),
            });
            onNavigate('/admin/overview');
            return true;
          }

          // Successful identity lookup + no membership in the target tenant
          // is the expected first-owner activation state.
          setNeedsOwnerActivation(true);
          setLocalNotice({
            tone: 'info',
            text: handshake.me.user.emailVerified
              ? 'ورود Google موفق بود. این حساب هنوز عضو سازمان آراسب دیزل نیست؛ می‌توانید مالکیت همان سازمان موجود را تکمیل کنید. شرکت جدیدی ساخته نمی‌شود.'
              : 'ورود Google موفق بود، اما Firebase ایمیل این حساب را هنوز تأییدشده اعلام نمی‌کند. ابتدا ایمیل را تأیید کنید؛ سپس مالکیت سازمان آراسب دیزل را تکمیل کنید.',
          });
          return false;
        } catch (error) {
          // Legacy membership APIs are a development-only fallback. In
          // Production, surface the identity error instead of mislabelling it
          // as a missing membership.
          if (!import.meta.env.DEV && !isClientDevSandboxHeaderEnabled()) {
            setNeedsOwnerActivation(false);
            const detail =
              error instanceof IdentityBootstrapHttpError
                ? `کد ${error.apiCode} (HTTP ${error.httpStatus})`
                : 'خطای ارتباط با سرویس هویت';
            setLocalNotice({
              tone: 'danger',
              text: `راستی‌آزمایی هویت در سرور کامل نشد؛ عضویت هنوز بررسی نشده است (${detail}). لطفاً دوباره تلاش کنید.`,
            });
            return false;
          }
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
        (member) =>
          member.email.trim().toLowerCase() === normalizedEmail &&
          member.status === 'active',
      );
      if (!matchedMember) {
        setNeedsOwnerActivation(true);
        setLocalNotice({
          tone: 'danger',
          text: 'برای این حساب عضویت فعال کسب‌وکار پیدا نشد. در صورت مالک‌بودن سازمان آراسب دیزل، مسیر امن تکمیل مالکیت سازمان موجود را استفاده کنید.',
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

  useEffect(() => {
    setOwnerEmailVerified(firebaseUserEmailVerified ?? null);
  }, [firebaseUserEmailVerified]);

  // Reconcile the restored Firebase identity after popup or full-page Google
  // redirect. Resolve all memberships first; only then select the requested
  // tenant, so a user with zero memberships can reach the owner-claim path.
  useEffect(() => {
    const uid = firebaseUserUid?.trim() ?? '';
    const normalizedEmail = firebaseUserEmail?.trim().toLowerCase() ?? '';
    if (!uid) {
      lastMembershipResolutionKeyRef.current = null;
      setNeedsOwnerActivation(false);
      return;
    }
    if (!normalizedEmail) return;

    const currentUser = getFirebaseWebAuth().currentUser;
    if (!currentUser || currentUser.uid !== uid) return;

    const tenantKey = tenantSlug?.trim().toLowerCase() || 'arasb-diesel';
    const resolutionKey = `${uid}:${normalizedEmail}:${tenantKey}`;
    if (lastMembershipResolutionKeyRef.current === resolutionKey) return;

    lastMembershipResolutionKeyRef.current = resolutionKey;
    void resolveServerVerifiedMembership(normalizedEmail);
  }, [firebaseUserUid, firebaseUserEmail, firebaseUserEmailVerified, tenantSlug]);

  const handleFormSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLocalNotice(null);
    const normalizedEmail = emailInput.trim().toLowerCase();
    if (!normalizedEmail || !passwordInput) return;

    const ok = await onEmailPasswordSubmit(e);
    if (ok) return;

    if (isClientDevSandboxHeaderEnabled()) {
      await resolveServerVerifiedMembership(normalizedEmail);
    }
  };

  const handleGoogleWorkspaceSignIn = async () => {
    setLocalNotice(null);
    await onGoogleSignIn();
  };

  const completeBusinessProvisioningWithUser = async (
    firebaseUser: NonNullable<ReturnType<typeof getFirebaseWebAuth>['currentUser']>,
  ): Promise<boolean> => {
    try {
      await firebaseUser.reload();
    } catch {
      // Non-fatal in offline/test environments
    }

    setOwnerEmailVerified(firebaseUser.emailVerified);
    if (!firebaseUser.emailVerified) {
      setRegAwaitingVerification(true);
      setLocalNotice({
        tone: 'info',
        text: `حساب Firebase برای ${firebaseUser.email ?? regEmail} ایجاد شد، اما پیش از ساخت سازمان باید لینک تأیید ارسال‌شده به ایمیل خود را باز کنید و سپس روی «ایمیل را تأیید کردم — تکمیل ثبت شرکت» کلیک نمایید.`,
      });
      return false;
    }

    // Firebase sign-in alone is not a RADMUX identity. Bootstrap the verified
    // Firebase UID into app_users and ensure the Supabase bridge claim before
    // either creating a new tenant or claiming the pre-seeded tenant.
    await completeIdentitySessionHandshake(firebaseUser);

    const freshIdToken = await firebaseUser.getIdToken(true);
    const result = await registerV1BusinessAccountApi(
      {
        ownerFullName: regOwnerName.trim() || firebaseUser.displayName || 'مالک کسب‌وکار',
        companyName: regCompanyName.trim(),
        tenantSlug: normalizedRegSlug,
        supportPhone: regSupportPhone.trim() || undefined,
        supportEmail: regSupportEmail.trim() || undefined,
        termsAccepted: regTermsAccepted,
        customerPortalRegistrationEnabled: false,
        idempotencyKey: regIdempotencyKey,
      },
      freshIdToken,
    );

    // Do not establish an admin UI session until PostgreSQL confirms the owner
    // membership and identity/me returns the newly provisioned tenant context.
    await completeIdentitySessionHandshake(firebaseUser, {
      tenantSlug: result.tenant.slug,
    });

    setActiveV1TenantContext({
      tenantId: result.tenant.id,
      tenantSlug: result.tenant.slug,
    });
    onEstablishBusinessSession({
      email: result.ownerMembership.email || firebaseUser.email || regEmail.trim().toLowerCase(),
      displayNameFa: result.ownerMembership.fullName || regOwnerName.trim(),
      roleNameFa: mapRoleSlugToPersianTitle('tenant_owner'),
      roleSlug: 'tenant_owner',
      tenantId: result.tenant.id,
      tenantSlug: result.tenant.slug,
      tenantNameFa: result.tenant.displayNameFa || result.tenant.name,
      verifiedAtIso: new Date().toISOString(),
    });
    onNavigate('/admin/overview');
    return true;
  };

  const handleRegisterBusinessSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalNotice(null);

    const trimmedOwner = regOwnerName.trim();
    const trimmedCompany = regCompanyName.trim();
    const trimmedEmail = regEmail.trim().toLowerCase();
    const slug = normalizedRegSlug;

    if (trimmedOwner.length < 2) {
      setLocalNotice({ tone: 'danger', text: 'لطفاً نام و نام خانوادگی مالک کسب‌وکار را به صورت کامل وارد کنید.' });
      return;
    }
    if (trimmedCompany.length < 2) {
      setLocalNotice({ tone: 'danger', text: 'لطفاً نام شرکت یا سازمان را به صورت کامل وارد کنید.' });
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) {
      setLocalNotice({
        tone: 'danger',
        text: 'شناسه یکتا (Slug) باید ۳ تا ۴۸ کاراکتر شامل حروف کوچک انگلیسی، عدد و خط تیره باشد.',
      });
      return;
    }
    if (!regTermsAccepted) {
      setLocalNotice({
        tone: 'danger',
        text: 'برای ایجاد حساب کسب‌وکار، پذیرش قوانین و سیاست حریم خصوصی الزامی است.',
      });
      return;
    }

    const currentUser = getFirebaseWebAuth().currentUser;
    const reuseCurrentVerifiedUser =
      Boolean(currentUser?.email) &&
      (!trimmedEmail || currentUser!.email!.trim().toLowerCase() === trimmedEmail);

    if (!reuseCurrentVerifiedUser) {
      if (!trimmedEmail || !trimmedEmail.includes('@')) {
        setLocalNotice({ tone: 'danger', text: 'لطفاً نشانی ایمیل سازمانی معتبر وارد کنید.' });
        return;
      }
      if (regPassword.length < 8) {
        setLocalNotice({ tone: 'danger', text: 'رمز عبور باید حداقل ۸ کاراکتر باشد.' });
        return;
      }
      if (regPassword !== regConfirmPassword) {
        setLocalNotice({ tone: 'danger', text: 'رمز عبور و تکرار رمز عبور یکسان نیستند.' });
        return;
      }
    }

    setRegBusy(true);
    try {
      let targetUser = reuseCurrentVerifiedUser ? currentUser : null;
      if (!targetUser) {
        const regAttempt = await registerWithEmailPassword(trimmedEmail, regPassword, trimmedOwner);
        if (regAttempt.status !== 'AUTHENTICATED' || !regAttempt.user) {
          setLocalNotice({ tone: 'danger', text: regAttempt.messageFa });
          return;
        }
        targetUser = regAttempt.user;
      }
      await completeBusinessProvisioningWithUser(targetUser);
    } catch (err) {
      const apiError = err as Error & { code?: string; status?: number };
      const diagnosticSuffix = apiError.code
        ? ` [${apiError.code}${apiError.status ? ` / HTTP ${apiError.status}` : ''}]`
        : '';
      setLocalNotice({
        tone: 'danger',
        text: `${err instanceof Error ? err.message : 'خطا در ثبت کسب‌وکار و فعال‌سازی مالکیت'}${diagnosticSuffix}`,
      });
    } finally {
      setRegBusy(false);
    }
  };

  const handleRegisterWithGoogle = async () => {
    setLocalNotice(null);
    setRegBusy(true);
    try {
      const res = await signInWithGoogleWithRedirectFallback();
      if (res.status === 'REDIRECT_INITIATED') {
        setLocalNotice({ tone: 'info', text: res.messageFa });
        return;
      }
      if (res.status !== 'AUTHENTICATED' || !res.user) {
        setLocalNotice({ tone: 'danger', text: res.messageFa });
        return;
      }
      if (res.user.email) setRegEmail(res.user.email);
      if (res.user.displayName && !regOwnerName.trim()) {
        setRegOwnerName(res.user.displayName);
      }
      setLocalNotice({
        tone: 'success',
        text: `حساب Google (${res.user.email ?? ''}) احراز هویت شد. اکنون نام شرکت و شناسه یکتا را تکمیل و ثبت شرکت را تأیید کنید.`,
      });
    } catch (err) {
      setLocalNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'خطا در احراز هویت با Google.',
      });
    } finally {
      setRegBusy(false);
    }
  };

  const handleCheckVerificationAndComplete = async () => {
    const currentUser = getFirebaseWebAuth().currentUser;
    if (!currentUser) {
      setLocalNotice({
        tone: 'danger',
        text: 'نشست فعالی یافت نشد. لطفاً دوباره با حساب Google وارد شوید.',
      });
      return;
    }
    setRegBusy(true);
    setLocalNotice(null);
    try {
      // Refresh Firebase's authoritative emailVerified flag before deciding
      // whether to stop for email verification or submit the owner claim.
      await currentUser.reload();
      setOwnerEmailVerified(currentUser.emailVerified);
      if (!currentUser.emailVerified) {
        setRegAwaitingVerification(true);
        setLocalNotice({
          tone: 'info',
          text: 'Firebase هنوز ایمیل حساب را تأییدشده نمی‌داند. ابتدا لینک تأیید را از صندوق ایمیل باز کنید؛ سپس همین صفحه را بازبینی و ادامه دهید.',
        });
        return;
      }
      if (!regTermsAccepted) {
        setLocalNotice({
          tone: 'danger',
          text: 'برای فعال‌سازی مالکیت سازمان، ابتدا باید قوانین سرویس و حریم خصوصی را تأیید کنید.',
        });
        return;
      }
      await completeBusinessProvisioningWithUser(currentUser);
    } catch (err) {
      setLocalNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'تکمیل ثبت کسب‌وکار ناموفق بود.',
      });
    } finally {
      setRegBusy(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    setRegBusy(true);
    try {
      const res = await sendVerificationEmailToCurrentUser();
      setRegAwaitingVerification(res.sent);
      setLocalNotice({
        tone: res.sent ? 'success' : 'danger',
        text: res.messageFa,
      });
    } finally {
      setRegBusy(false);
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
        <div className="max-w-lg w-full bg-[#101216] border border-white/[0.09] rounded-2xl p-7 sm:p-8 space-y-6 shadow-2xl">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#171A20] border border-white/[0.10] flex items-center justify-center text-[#3B82F6]">
              <Building2 className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold text-[#F5F6F8]">
              {mode === 'register'
                ? isExistingTenantOwnerClaim
                  ? 'تکمیل مالکیت سازمان آراسب دیزل'
                  : 'ایجاد حساب و ثبت کسب‌وکار جدید'
                : 'ورود کارفرما و مدیران'}
            </h1>
            <p className="text-xs text-[#A2A7B2] leading-relaxed">
              {mode === 'register'
                ? isExistingTenantOwnerClaim
                  ? 'این عملیات شرکت جدید نمی‌سازد؛ فقط پس از تأیید ایمیل، تطبیق حساب مجاز و پذیرش قوانین، عضویت مالک را در سازمان موجود فعال می‌کند.'
                  : 'فضای کاری اختصاصی سازمان خود را با مالکیت مستقیم، پایگاه دانش مجزا و درگاه مشتریان مستقل ایجاد کنید.'
                : 'ورود به مرکز کنترل کسب‌وکار، تنظیمات دستیار هوشمند، پایگاه دانش و صندوق گفتگوها بر پایه عضویت و نقش سازمانی تأییدشده در سرور.'}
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
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#090A0D] border border-white/[0.08] text-xs">
            <button
              type="button"
              data-testid="admin-mode-signin-btn"
              onClick={() => {
                setMode('signin');
                setLocalNotice(null);
              }}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'signin'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              ورود به حساب
            </button>
            <button
              type="button"
              data-testid="admin-mode-register-btn"
              onClick={() => {
                setIsExistingTenantOwnerClaim(false);
                setRegAwaitingVerification(false);
                setMode('register');
                setLocalNotice(null);
              }}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              ثبت شرکت
            </button>
            <button
              type="button"
              data-testid="admin-mode-invite-btn"
              onClick={() => {
                setMode('invite');
                setLocalNotice(null);
              }}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'invite'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              دعوت تیم
            </button>
            <button
              type="button"
              data-testid="admin-mode-recovery-btn"
              onClick={() => {
                setMode('recovery');
                setLocalNotice(null);
              }}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'recovery'
                  ? 'bg-[#171A20] text-[#F5F6F8] border border-white/[0.08]'
                  : 'text-[#737A87] hover:text-[#A2A7B2]'
              }`}
            >
              بازیابی رمز
            </button>
          </div>

          {mode === 'signin' ? (
            <>
              {providerProbeLoading ? (
                <div role="status" data-testid="firebase-provider-probe-loading" className="rounded-xl border border-sky-500/20 bg-sky-500/10 p-3 text-[11px] text-sky-200">
                  در حال بررسی وضعیت واقعی روش‌های ورود در Firebase...
                </div>
              ) : null}
              {emailLoginDisabled ? (
                <div role="alert" data-testid="firebase-email-provider-disabled" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-6 text-amber-200">
                  {providerProbeLoading ? 'در حال بررسی Provider ایمیل؛ این روش تا تأیید فعال‌بودن غیرفعال است.' : emailLoginNotice}
                </div>
              ) : null}
              {providerProbe?.googleProviderStatus === 'BLOCKED' ? (
                <div role="alert" data-testid="firebase-google-provider-blocked" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-[11px] leading-6 text-rose-200">
                  سرویس Google Sign-In در تنظیمات Firebase پاسخ مجاز نمی‌دهد. تا رفع پیکربندی Provider، ورود مدیر در دسترس نیست.
                </div>
              ) : null}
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
                      disabled={providerProbeLoading || emailLoginDisabled}
                      dir="ltr"
                      value={emailInput}
                      onChange={(e) => onEmailChange(e.target.value)}
                      placeholder="name@company.ir"
                      className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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
                      disabled={providerProbeLoading || emailLoginDisabled}
                      dir="ltr"
                      value={passwordInput}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] pr-10 pl-3.5 py-2.5 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  data-testid="admin-login-submit-btn"
                  disabled={authBusy || verifyingWorkspace || providerProbeLoading || emailLoginDisabled}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {authBusy || verifyingWorkspace || providerProbeLoading
                    ? 'در حال بررسی وضعیت ورود...'
                     : emailLoginDisabled
                      ? 'ورود با ایمیل غیرفعال است'
                      : 'ورود به پنل مدیریت کسب‌وکار'}
                </button>
              </form>

              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  data-testid="admin-google-signin-btn"
                  onClick={() => void handleGoogleWorkspaceSignIn()}
                  disabled={authBusy || verifyingWorkspace || providerProbe?.googleProviderStatus === 'BLOCKED'}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.10] text-xs font-medium text-[#F5F6F8] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {providerProbe?.googleProviderStatus === 'BLOCKED'
                    ? 'ورود با Google در تنظیمات Firebase مسدود است'
                    : 'ورود با حساب سازمانی Google Workspace'}
                </button>

                {needsOwnerActivation ? (
                  <div
                    data-testid="admin-first-owner-activation-card"
                    className="rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3.5 py-3 space-y-2"
                  >
                    <p className="text-[11px] leading-5 text-amber-200">
                      {ownerEmailVerified === false
                        ? 'ورود Google انجام شده، اما Firebase ایمیل این حساب را تأییدشده اعلام نمی‌کند. قبل از ثبت مالکیت باید ایمیل تأیید شود؛ مسیر سازمان موجود آماده است و شرکت جدیدی ساخته نخواهد شد.'
                        : 'ورود Google انجام شده، اما این حساب هنوز عضویت فعالی در سازمان آراسب دیزل ندارد. می‌توانید مالکیت همان سازمان موجود را تکمیل کنید؛ شرکت جدیدی ساخته نمی‌شود.'}
                    </p>
                    <button
                      type="button"
                      data-testid="admin-activate-existing-owner-btn"
                      disabled={authBusy || verifyingWorkspace || regBusy}
                      onClick={() => {
                        const currentUser = getFirebaseWebAuth().currentUser;
                        if (!currentUser?.email) {
                          setLocalNotice({
                            tone: 'danger',
                            text: 'نشست Google فعال پیدا نشد. ابتدا دوباره با حساب مالک وارد شوید.',
                          });
                          return;
                        }
                        setIsExistingTenantOwnerClaim(true);
                        setOwnerEmailVerified(currentUser.emailVerified);
                        setRegEmail(currentUser.email.trim().toLowerCase());
                        setRegOwnerName(currentUser.displayName?.trim() || currentUser.email.split('@')[0] || '');
                        setRegCompanyName('آراسب دیزل (Arasb Diesel)');
                        setRegTenantSlug('arasb-diesel');
                        setRegSupportEmail(currentUser.email.trim().toLowerCase());
                        setRegAwaitingVerification(!currentUser.emailVerified);
                        setMode('register');
                        setLocalNotice({
                          tone: 'info',
                          text: currentUser.emailVerified
                            ? 'فرم تکمیل مالکیت سازمان موجود آماده است. اطلاعات را بررسی کنید، قوانین را بپذیرید و دکمه تکمیل مالکیت را بزنید.'
                            : 'Firebase ایمیل این حساب را هنوز تأییدشده اعلام نمی‌کند. ابتدا از فرم، ایمیل تأیید را ارسال کنید و پس از تأیید ادامه دهید.',
                        });
                      }}
                      className="w-full min-h-[40px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {ownerEmailVerified === false ? 'تأیید ایمیل و ادامه فعال‌سازی' : 'تکمیل مالکیت سازمان موجود (آراسب دیزل)'}
                    </button>
                  </div>
                ) : null}

                <div className="rounded-xl border border-sky-500/20 bg-sky-500/[0.06] px-3.5 py-3 text-center space-y-1.5">
                  <p className="text-[11px] text-[#A2A7B2]">
                    مشتری هستید و می‌خواهید حساب پشتیبانی خود را بسازید یا وارد شوید؟
                  </p>
                  <button
                    type="button"
                    data-testid="customer-portal-login-link"
                    onClick={() => onNavigate(`/portal/${tenantSlug?.trim() || 'arasb-diesel'}/login`)}
                    className="text-xs font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-4 cursor-pointer"
                  >
                    ورود و ثبت‌نام در پرتال مشتریان
                  </button>
                </div>

                {isClientDevSandboxHeaderEnabled() ? (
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

          {mode === 'register' ? (
            <form
              onSubmit={(e) => void handleRegisterBusinessSubmit(e)}
              data-testid="business-register-form"
              className="space-y-3.5 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="business-reg-owner-name"
                    className="block font-medium text-[#A2A7B2] mb-1"
                  >
                    نام و نام خانوادگی مالک <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="business-reg-owner-name"
                    data-testid="business-reg-owner-name"
                    type="text"
                    required
                    value={regOwnerName}
                    onChange={(e) => setRegOwnerName(e.target.value)}
                    placeholder="مثال: علی رضایی"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="business-reg-company-name"
                    className="block font-medium text-[#A2A7B2] mb-1"
                  >
                    نام شرکت یا کسب‌وکار <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="business-reg-company-name"
                    data-testid="business-reg-company-name"
                    type="text"
                    required
                    value={regCompanyName}
                    readOnly={isExistingTenantOwnerClaim}
                    onChange={(e) => setRegCompanyName(e.target.value)}
                    placeholder="مثال: گروه صنعتی پارس"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="business-reg-slug"
                  className="block font-medium text-[#A2A7B2] mb-1"
                >
                  شناسه یکتای سازمان (Slug انگلیسی) <span className="text-rose-400">*</span>
                </label>
                <input
                  id="business-reg-slug"
                  data-testid="business-reg-slug"
                  type="text"
                  dir="ltr"
                  required
                  value={regTenantSlug}
                  readOnly={isExistingTenantOwnerClaim}
                  onChange={(e) => {
                    setRegTenantSlug(e.target.value);
                    if (typeof globalThis.crypto?.randomUUID === 'function') {
                      setRegIdempotencyKey(globalThis.crypto.randomUUID());
                    }
                  }}
                  placeholder="pars-industrial"
                  className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-[#737A87]" dir="ltr">
                  آدرس درگاه مشتریان: /portal/{normalizedRegSlug || 'your-company'}/login
                </p>
              </div>

              <div>
                <label
                  htmlFor="business-reg-email"
                  className="block font-medium text-[#A2A7B2] mb-1"
                >
                  ایمیل سازمانی مالک <span className="text-rose-400">*</span>
                </label>
                <input
                  id="business-reg-email"
                  data-testid="business-reg-email"
                  type="email"
                  required
                  dir="ltr"
                  value={regEmail}
                  readOnly={isExistingTenantOwnerClaim}
                  onChange={(e) => {
                    setRegEmail(e.target.value);
                    setRegAwaitingVerification(false);
                  }}
                  placeholder="owner@company.ir"
                  className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="business-reg-password"
                    className="block font-medium text-[#A2A7B2] mb-1"
                  >
                    رمز عبور (حداقل ۸ کاراکتر)
                  </label>
                  <input
                    id="business-reg-password"
                    data-testid="business-reg-password"
                    type="password"
                    dir="ltr"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="business-reg-confirm-password"
                    className="block font-medium text-[#A2A7B2] mb-1"
                  >
                    تکرار رمز عبور
                  </label>
                  <input
                    id="business-reg-confirm-password"
                    data-testid="business-reg-confirm-password"
                    type="password"
                    dir="ltr"
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="business-reg-support-phone"
                    className="block font-medium text-[#A2A7B2] mb-1"
                  >
                    تلفن پشتیبانی (اختیاری)
                  </label>
                  <input
                    id="business-reg-support-phone"
                    type="tel"
                    dir="ltr"
                    value={regSupportPhone}
                    onChange={(e) => setRegSupportPhone(e.target.value)}
                    placeholder="021-88000000"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="business-reg-support-email"
                    className="block font-medium text-[#A2A7B2] mb-1"
                  >
                    ایمیل پشتیبانی (اختیاری)
                  </label>
                  <input
                    id="business-reg-support-email"
                    type="email"
                    dir="ltr"
                    value={regSupportEmail}
                    onChange={(e) => setRegSupportEmail(e.target.value)}
                    placeholder="support@company.ir"
                    className="w-full rounded-xl border border-white/[0.10] bg-[#171A20] px-3 py-2 font-mono text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2 pt-1 text-[11px] text-[#A2A7B2] cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="business-reg-terms-checkbox"
                  checked={regTermsAccepted}
                  onChange={(e) => setRegTermsAccepted(e.target.checked)}
                  className="mt-0.5 rounded border-white/20 bg-[#171A20]"
                />
                <span>
                  قوانین سرویس، سیاست جداسازی داده‌های سازمانی و الزامات تأیید ایمیل مالکیت را مطالعه کرده و می‌پذیرم.
                </span>
              </label>

              {regAwaitingVerification ? (
                <div
                  data-testid="business-reg-verification-panel"
                  className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 space-y-2.5 text-[11px] text-sky-200"
                >
                  <p className="leading-relaxed">
                    {ownerEmailVerified === false
                      ? 'Firebase هنوز ایمیل این حساب را تأییدشده نمی‌داند. لینک تأیید را ارسال کنید، آن را در صندوق ایمیل باز کنید و سپس دکمه بررسی و تکمیل را بزنید.'
                      : 'وضعیت ایمیل تأیید شده است. دکمه زیر نشست Firebase را تازه‌سازی می‌کند و در صورت تأیید سرور، مالکیت سازمان موجود را تکمیل می‌کند.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="business-reg-complete-verified-btn"
                      disabled={regBusy}
                      onClick={() => void handleCheckVerificationAndComplete()}
                      className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
                    >
                      {regBusy ? 'در حال بررسی...' : 'ایمیل را تأیید کردم — تکمیل ثبت شرکت'}
                    </button>
                    <button
                      type="button"
                      disabled={regBusy}
                      onClick={() => void handleResendVerificationEmail()}
                      className="px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#171A20] text-[#F5F6F8] hover:bg-[#1D2128] cursor-pointer disabled:opacity-50"
                    >
                      ارسال مجدد ایمیل تأیید
                    </button>
                  </div>
                </div>
              ) : null}

              <button
                type="submit"
                data-testid="business-reg-submit-btn"
                disabled={regBusy || authBusy}
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {regBusy ? 'در حال تکمیل و تأیید مالکیت سازمان...' : normalizedRegSlug === 'arasb-diesel' ? 'تکمیل راه‌اندازی و فعال‌سازی مالک سازمان موجود' : 'ایجاد حساب شرکت و فضای کاری اختصاصی'}
              </button>

              {!isExistingTenantOwnerClaim ? (
              <button
                type="button"
                data-testid="business-reg-google-btn"
                disabled={regBusy || authBusy}
                onClick={() => void handleRegisterWithGoogle()}
                className="w-full py-2 px-4 rounded-xl bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.10] text-xs font-medium text-[#F5F6F8] transition-colors cursor-pointer disabled:opacity-50"
              >
                احراز هویت سریع با Google برای ثبت شرکت
              </button>
              ) : null}

              {normalizedRegSlug === 'arasb-diesel' ? (
                <p className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-[11px] leading-relaxed text-emerald-200">
                  سازمان آراسب دیزل از قبل در سامانه وجود دارد. با این عملیات سازمان جدید ساخته نمی‌شود؛ ابتدا هویت Firebase شما به‌صورت امن با RADMUX همگام و سپس فقط در صورت تطبیق ایمیل مجاز، مالکیت اولیه همین سازمان فعال می‌شود.
                </p>
              ) : null}

              <p className="text-[11px] text-[#737A87] leading-relaxed">
                ثبت‌نام آزاد مشتریان در درگاه آنلاین به صورت پیش‌فرض غیرفعال است و پس از ورود می‌توانید آن را از تنظیمات امنیت سازمان فعال کنید.
              </p>
            </form>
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
