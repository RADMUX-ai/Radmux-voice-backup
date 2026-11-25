import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  Shield,
  Save,
  Building2,
  Clock,
  Lock,
  Bell,
  BarChart3,
  Plug,
  Globe,
  MessageSquare,
  PhoneCall,
  Download,
  Copy,
  Check,
  KeyRound,
  Trash2,
  Send,
  CreditCard,
  ShieldCheck,
  XCircle,
  Webhook,
  Mail,
} from 'lucide-react';
import {
  CANONICAL_RBAC_ROLES,
  SAMPLE_TEAM_MEMBERS,
} from '../fixtures/arasb-sample-data.ts';
import {
  createV1TeamInvitationApi,
  createV1WebhookEndpointApi,
  deleteV1WebhookEndpointApi,
  fetchV1AnalyticsOverview,
  fetchV1ChannelIntegrations,
  fetchV1PrivacyRequests,
  fetchV1TeamInvitations,
  fetchV1TeamMembers,
  fetchV1TenantSubscription,
  fetchV1WebhookEndpoints,
  fetchV1WebhookLogs,
  fetchV1WorkspaceSettings,
  inviteV1TeamMemberApi,
  reviewV1PrivacyRequestApi,
  revokeV1TeamInvitationApi,
  rotateV1WebhookSecretApi,
  testV1WebhookEndpointApi,
  updateV1TeamMemberApi,
  updateV1TenantSubscriptionApi,
  updateV1WebhookEndpointApi,
  updateV1WorkspaceSettingsApi,
  upsertV1ChannelIntegrationApi,
  type V1AnalyticsOverviewDto,
  type V1ChannelIntegrationDto,
  type V1ChannelIntegrationType,
  type V1DataPrivacyRequestDto,
  type V1TeamInvitationDto,
  type V1TeamMemberDto,
  type V1TenantSubscriptionDto,
  type V1WebhookDeliveryLogDto,
  type V1WebhookEndpointDto,
  type V1WorkspaceSettingsDto,
} from '../../lib/api/v1-client.ts';
import {
  CleanEmptyState,
  InlineFeedbackBanner,
  MetricStrip,
  ModalDialog,
  PageHeader,
  SegmentedControl,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

const ALL_SYSTEM_ROLE_OPTIONS: readonly {
  readonly value: V1TeamMemberDto['roleName'];
  readonly labelFa: string;
}[] = [
  { value: 'tenant_owner', labelFa: 'مالک مستأجر (Tenant Owner)' },
  { value: 'tenant_admin', labelFa: 'مدیر سیستم مستأجر (Tenant Admin)' },
  { value: 'sales_manager', labelFa: 'مدیر فروش و ناوگان (Sales Manager)' },
  { value: 'operations_manager', labelFa: 'مدیر عملیات و پشتیبانی (Operations Manager)' },
  { value: 'support_agent', labelFa: 'کارشناس پشتیبانی (Support Agent)' },
  { value: 'sales_agent', labelFa: 'کارشناس فروش (Sales Agent)' },
  { value: 'ai_supervisor', labelFa: 'ناظر کیفیت هوش مصنوعی (AI Supervisor)' },
  { value: 'marketer', labelFa: 'بازاریاب و کمپین (Marketer)' },
  { value: 'viewer', labelFa: 'ناظر گزارش‌ها (Viewer)' },
];

export function TeamSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  idToken?: string | null;
  tenantDisplayNameFa?: string;
}) {
  const { demoFixturesEnabled, idToken, tenantDisplayNameFa } = props;

  const [members, setMembers] = useState<readonly V1TeamMemberDto[]>([]);
  const [invitations, setInvitations] = useState<readonly V1TeamInvitationDto[]>([]);
  const [inviteModalOpen, setInviteModalOpen] = useState<boolean>(false);
  const [newFullName, setNewFullName] = useState<string>('');
  const [newEmail, setNewEmail] = useState<string>('');
  const [newRole, setNewRole] = useState<V1TeamMemberDto['roleName']>('support_agent');
  const [newDepartment, setNewDepartment] = useState<string>('پشتیبانی و خدمات مشتریان');
  const [issueSecureToken, setIssueSecureToken] = useState<boolean>(true);
  const [oneTimeInviteToken, setOneTimeInviteToken] = useState<{
    readonly email: string;
    readonly token: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const loadTeamData = useCallback(async () => {
    try {
      const [memberList, inviteList] = await Promise.all([
        fetchV1TeamMembers(idToken),
        fetchV1TeamInvitations(idToken).catch(() => []),
      ]);
      setMembers(memberList);
      setInvitations(inviteList);
    } catch {
      // Keep fallback state if server unavailable
    }
  }, [idToken]);

  useEffect(() => {
    void loadTeamData();
  }, [loadTeamData]);

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFullName.trim() || !newEmail.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    setOneTimeInviteToken(null);
    try {
      if (issueSecureToken) {
        const res = await createV1TeamInvitationApi(
          {
            fullName: newFullName.trim(),
            email: newEmail.trim(),
            roleName: newRole,
            departmentFa: newDepartment.trim(),
            expiresInHours: 72,
          },
          idToken,
        );
        setOneTimeInviteToken({
          email: res.invitation.email,
          token: res.rawInviteToken,
        });
        setFeedback({
          tone: 'success',
          message: `دعوت‌نامه امن برای «${res.invitation.fullName}» صادر شد. توکن دعوت فقط همین یک بار قابل مشاهده است.`,
        });
      } else {
        const created = await inviteV1TeamMemberApi(
          {
            fullName: newFullName.trim(),
            email: newEmail.trim(),
            roleName: newRole,
            departmentFa: newDepartment.trim(),
          },
          idToken,
        );
        setFeedback({
          tone: 'success',
          message: `دعوت‌نامه همکاری برای «${created.fullName}» در فهرست اعضا ثبت شد.`,
        });
      }
      setInviteModalOpen(false);
      setNewFullName('');
      setNewEmail('');
      await loadTeamData();
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در صدور دعوت‌نامه عضو جدید',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMemberStatus = async (member: V1TeamMemberDto) => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    const nextStatus: V1TeamMemberDto['status'] =
      member.status === 'active' ? 'suspended' : 'active';
    try {
      await updateV1TeamMemberApi(
        {
          id: member.id,
          status: nextStatus,
        },
        idToken,
      );
      await loadTeamData();
      setFeedback({
        tone: 'success',
        message: `وضعیت دسترسی «${member.fullName}» بروزرسانی شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در تغییر وضعیت عضو',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleChangeMemberRole = async (
    member: V1TeamMemberDto,
    nextRole: V1TeamMemberDto['roleName'],
  ) => {
    if (busy || member.roleName === nextRole) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateV1TeamMemberApi(
        {
          id: member.id,
          roleName: nextRole,
        },
        idToken,
      );
      await loadTeamData();
      setFeedback({
        tone: 'success',
        message: `نقش سازمانی «${member.fullName}» تغییر یافت.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در تغییر نقش سازمانی',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvitation = async (inv: V1TeamInvitationDto) => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await revokeV1TeamInvitationApi(inv.id, idToken);
      await loadTeamData();
      setFeedback({
        tone: 'info',
        message: `دعوت‌نامه ارسالی به «${inv.email}» لغو شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در لغو دعوت‌نامه',
      });
    } finally {
      setBusy(false);
    }
  };

  const displayedMembers: readonly {
    id: string;
    fullName: string;
    email: string;
    roleName: V1TeamMemberDto['roleName'];
    roleTitleFa: string;
    departmentFa: string;
    status: 'active' | 'invited' | 'suspended';
    activeConversations: number;
  }[] =
    members.length > 0
      ? members
      : demoFixturesEnabled
        ? SAMPLE_TEAM_MEMBERS.map((m) => ({
            id: m.id,
            fullName: m.fullNameFa,
            email: m.email,
            roleName: m.roleSlug as V1TeamMemberDto['roleName'],
            roleTitleFa: m.roleNameFa,
            departmentFa: m.departmentFa,
            status: m.status,
            activeConversations: m.assignedConversations,
          }))
        : [];

  return (
    <div className="space-y-6" data-testid="team-section">
      <PageHeader
        title="تیم و سطوح دسترسی"
        subtitle="مدیریت کارشناسان فروش، اپراتورهای پشتیبانی، دعوت‌نامه‌های امن و مجوزهای ۹گانه مبتنی بر نقش"
        actions={
          <button
            type="button"
            data-testid="team-open-invite-modal-btn"
            onClick={() => setInviteModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>دعوت عضو جدید</span>
          </button>
        }
      />

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {oneTimeInviteToken ? (
        <div
          data-testid="team-onetime-invite-token-banner"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-amber-200">
              <KeyRound className="w-4 h-4 text-amber-400" />
              <span>توکن یک‌بارمصرف دعوت همکار ({oneTimeInviteToken.email})</span>
            </div>
            <button
              type="button"
              onClick={() => setOneTimeInviteToken(null)}
              className="text-[11px] text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
            >
              بستن
            </button>
          </div>
          <p className="text-amber-100/80">
            این توکن امنیتی فقط یک‌بار نمایش داده می‌شود و در سرور به‌صورت هش نگهداری می‌گردد. آن را در اختیار همکار قرار دهید:
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#101216] border border-white/[0.10] px-3 py-2">
            <code dir="ltr" className="font-mono text-xs text-emerald-300 break-all">
              {oneTimeInviteToken.token}
            </code>
            <button
              type="button"
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                  void navigator.clipboard.writeText(oneTimeInviteToken.token);
                }
                setCopiedToken(true);
                setTimeout(() => setCopiedToken(false), 2000);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1D2128] hover:bg-[#262B35] text-[#F5F6F8] cursor-pointer shrink-0"
            >
              {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedToken ? 'کپی شد' : 'کپی توکن'}</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Team Members Table */}
      <SurfacePanel
        title={`اعضای محیط کاری ${tenantDisplayNameFa || 'سازمان'}`}
        subtitle={`${displayedMembers.length} عضو ثبت‌شده در سازمان`}
        noPadding
      >
        {displayedMembers.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#737A87]">
            هنوز عضوی در این محیط کاری ثبت نشده است.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#101216] text-[#A2A7B2] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-5 font-medium">نام و پست الکترونیک</th>
                  <th className="py-3 px-3 font-medium">نقش سازمانی</th>
                  <th className="py-3 px-3 font-medium">واحد</th>
                  <th className="py-3 px-3 font-medium">وضعیت</th>
                  <th className="py-3 px-3 font-medium">پرونده‌های فعال</th>
                  <th className="py-3 px-5 font-medium text-left">مدیریت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {displayedMembers.map((m) => {
                  const rawMember = members.find((srv) => srv.id === m.id);
                  return (
                    <tr key={m.id} className="hover:bg-[#1D2128]/60 transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-[#F5F6F8]">{m.fullName}</div>
                        <div dir="ltr" className="font-mono text-[11px] text-[#737A87] text-right">
                          {m.email}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        {rawMember ? (
                          <select
                            aria-label={`تغییر نقش ${m.fullName}`}
                            disabled={busy}
                            value={rawMember.roleName}
                            onChange={(e) =>
                              void handleChangeMemberRole(
                                rawMember,
                                e.target.value as V1TeamMemberDto['roleName'],
                              )
                            }
                            className="rounded-lg border border-white/[0.10] bg-[#101216] px-2.5 py-1.5 text-[11px] text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                          >
                            {ALL_SYSTEM_ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.labelFa}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-[#F5F6F8]">{m.roleTitleFa}</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-[#A2A7B2]">{m.departmentFa}</td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <StatusDotText
                          label={
                            m.status === 'active'
                              ? 'فعال'
                              : m.status === 'invited'
                                ? 'دعوت‌شده'
                                : 'معلق'
                          }
                          tone={
                            m.status === 'active'
                              ? 'success'
                              : m.status === 'invited'
                                ? 'warning'
                                : 'danger'
                          }
                        />
                      </td>
                      <td className="py-3.5 px-3 tabular-nums text-[#A2A7B2]">
                        {m.activeConversations} گفتگو
                      </td>
                      <td className="py-3.5 px-5 text-left whitespace-nowrap">
                        {rawMember ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleMemberStatus(rawMember)}
                            className="text-xs font-medium text-[#60A5FA] hover:underline cursor-pointer"
                          >
                            {rawMember.status === 'active' ? 'تعلیق دسترسی' : 'فعال‌سازی مجدد'}
                          </button>
                        ) : (
                          <span className="text-[#737A87]">عضو پیش‌فرض</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SurfacePanel>

      {/* Team Invitations Queue */}
      <SurfacePanel
        title="دعوت‌نامه‌های همکاری صادرشده"
        subtitle="پیگیری وضعیت دعوت‌نامه‌های عضویت و لغو توکن‌های در انتظار"
        actions={<KeyRound className="w-4 h-4 text-[#737A87]" />}
        noPadding
      >
        {invitations.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#737A87]">
            هیچ دعوت‌نامه فعالی برای این محیط کاری ثبت نشده است.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#101216] text-[#A2A7B2] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-5 font-medium">نام و ایمیل دعوت‌شده</th>
                  <th className="py-3 px-3 font-medium">نقش</th>
                  <th className="py-3 px-3 font-medium">وضعیت</th>
                  <th className="py-3 px-3 font-medium">انقضا</th>
                  <th className="py-3 px-5 font-medium text-left">اقدام</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {invitations.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#1D2128]/50">
                    <td className="py-3 px-5">
                      <div className="font-semibold text-[#F5F6F8]">{inv.fullName}</div>
                      <div dir="ltr" className="font-mono text-[11px] text-[#737A87] text-right">
                        {inv.email}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-[#A2A7B2]">{inv.roleName}</td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <StatusDotText
                        label={
                          inv.status === 'pending'
                            ? 'در انتظار پذیرش'
                            : inv.status === 'accepted'
                              ? 'پذیرفته‌شده'
                              : inv.status === 'revoked'
                                ? 'لغوشده'
                                : 'منقضی'
                        }
                        tone={
                          inv.status === 'accepted'
                            ? 'success'
                            : inv.status === 'pending'
                              ? 'warning'
                              : 'danger'
                        }
                      />
                    </td>
                    <td className="py-3 px-3 tabular-nums text-[#737A87]">
                      {new Date(inv.expiresAt).toLocaleDateString('fa-IR')}
                    </td>
                    <td className="py-3 px-5 text-left">
                      {inv.status === 'pending' ? (
                        <button
                          type="button"
                          data-testid={`revoke-invite-${inv.id}`}
                          disabled={busy}
                          onClick={() => void handleRevokeInvitation(inv)}
                          className="text-rose-400 hover:underline font-medium cursor-pointer"
                        >
                          لغو دعوت‌نامه
                        </button>
                      ) : (
                        <span className="text-[#737A87]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfacePanel>

      {/* Role Hierarchy Matrix */}
      <SurfacePanel
        title="ساختار نقش‌ها و مجوزهای استاندارد سازمان (۹ نقش رسمی)"
        subtitle="تفکیک دقیق سطوح دسترسی برای حفظ امنیت داده‌های تجاری"
        actions={<Shield className="w-4 h-4 text-[#737A87]" />}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CANONICAL_RBAC_ROLES.map((role) => (
            <div
              key={role.roleSlug}
              className="rounded-xl border border-white/[0.08] bg-[#101216] p-4 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-[#F5F6F8]">{role.roleNameFa}</h3>
                <span className="text-[11px] text-[#737A87] tabular-nums">
                  سطح {role.hierarchyLevel}
                </span>
              </div>
              <p className="text-[#A2A7B2] leading-relaxed">{role.descriptionFa}</p>
              <div className="pt-2 border-t border-white/[0.07] text-[11px] text-[#737A87] font-mono">
                {role.permissions.slice(0, 3).join(' · ')}
              </div>
            </div>
          ))}
        </div>
      </SurfacePanel>

      {/* Invite Member Modal */}
      <ModalDialog
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        title="دعوت عضو جدید به تیم"
        subtitle="اختصاص نقش سازمانی (از بین ۹ نقش سیستم) و صدور توکن دعوت یک‌بارمصرف"
      >
        <form onSubmit={(e) => void handleInviteSubmit(e)} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">نام و نام خانوادگی</label>
            <input
              type="text"
              data-testid="team-invite-fullname-input"
              required
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="مثال: سارا کریمی"
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">پست الکترونیک سازمانی</label>
            <input
              type="email"
              data-testid="team-invite-email-input"
              required
              dir="ltr"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="colleague@organization.com"
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-right text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">نقش سازمانی</label>
              <select
                data-testid="team-invite-role-select"
                value={newRole}
                onChange={(e) =>
                  setNewRole(e.target.value as V1TeamMemberDto['roleName'])
                }
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-2.5 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              >
                {ALL_SYSTEM_ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.labelFa}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">واحد سازمانی</label>
              <input
                type="text"
                value={newDepartment}
                onChange={(e) => setNewDepartment(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-[#A2A7B2] cursor-pointer">
            <input
              type="checkbox"
              checked={issueSecureToken}
              onChange={(e) => setIssueSecureToken(e.target.checked)}
              className="rounded border-white/20 text-[#2563EB]"
            />
            <span>صدور لینک و توکن امن یک‌بارمصرف جهت پذیرش توسط همکار</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInviteModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-white/[0.12] bg-[#1D2128] text-[#F5F6F8] hover:bg-[#262B35] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              data-testid="team-invite-submit-btn"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'در حال ثبت...' : 'ارسال دعوت‌نامه'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function AnalyticsSection(props: {
  idToken?: string | null;
  tenantDisplayNameFa?: string;
}) {
  const { idToken, tenantDisplayNameFa } = props;
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(30);
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [analytics, setAnalytics] = useState<V1AnalyticsOverviewDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchV1AnalyticsOverview(
        {
          rangeDays,
          channel: channelFilter === 'all' ? undefined : channelFilter,
        },
        idToken,
      );
      setAnalytics(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در دریافت گزارش‌های تحلیلی');
    } finally {
      setLoading(false);
    }
  }, [rangeDays, channelFilter, idToken]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleExportCsv = () => {
    if (!analytics) return;
    const escapeCsv = (val: string | number) => {
      const s = String(val);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const rows: string[] = [
      ['Date', 'Conversations', 'AI_Runs', 'Handoffs', 'Tickets'].join(','),
      ...analytics.dailySeries.map((d) =>
        [
          escapeCsv(d.date),
          d.conversations,
          d.aiRuns,
          d.handoffs,
          d.tickets,
        ].join(','),
      ),
      '',
      ['Channel', 'Label_Fa', 'Total_Count', 'AI_Resolved'].join(','),
      ...analytics.channelBreakdown.map((ch) =>
        [
          escapeCsv(ch.channel),
          escapeCsv(ch.labelFa),
          ch.count,
          ch.aiResolvedCount,
        ].join(','),
      ),
    ];
    const csvContent = `\uFEFF${rows.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `radmux-analytics-${rangeDays}d-${analytics.tenantId}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const totals = analytics?.totals;
  const maxChannelCount = Math.max(
    1,
    ...(analytics?.channelBreakdown.map((c) => c.count) ?? [1]),
  );

  return (
    <div className="space-y-6" data-testid="analytics-section">
      <PageHeader
        title={`تحلیل و عملکرد ${tenantDisplayNameFa ? `· ${tenantDisplayNameFa}` : ''}`}
        subtitle="گزارش واقعی بهره‌وری دستیار هوشمند، تفکیک کانال‌ها، نرخ استناد مستند و تاخیر پاسخگویی"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="بازه زمانی گزارش"
              data-testid="analytics-range-select"
              value={rangeDays}
              onChange={(e) => setRangeDays(Number(e.target.value) as 7 | 14 | 30)}
              className="rounded-lg border border-white/[0.12] bg-[#101216] px-2.5 py-1.5 text-xs text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
            >
              <option value={7}>۷ روز اخیر</option>
              <option value={14}>۱۴ روز اخیر</option>
              <option value={30}>۳۰ روز اخیر</option>
            </select>
            <select
              aria-label="فیلتر کانال ارتباطی"
              data-testid="analytics-channel-select"
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="rounded-lg border border-white/[0.12] bg-[#101216] px-2.5 py-1.5 text-xs text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
            >
              <option value="all">همه کانال‌ها</option>
              <option value="portal">درگاه مشتریان</option>
              <option value="web_widget">ویجت وب‌سایت</option>
              <option value="web_chat">چت وب</option>
              <option value="voice">تماس صوتی زنده</option>
            </select>
            <button
              type="button"
              data-testid="analytics-export-csv-btn"
              disabled={!analytics}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#1D2128] hover:bg-[#262B35] text-xs font-medium text-[#F5F6F8] cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>خروجی CSV</span>
            </button>
          </div>
        }
      />

      {errorMsg ? (
        <InlineFeedbackBanner
          message={errorMsg}
          tone="danger"
          onDismiss={() => setErrorMsg(null)}
        />
      ) : null}

      {loading && !analytics ? (
        <SurfacePanel title="در حال دریافت آمار...">
          <div className="py-10 text-center text-xs text-[#737A87]">
            در حال محاسبه شاخص‌های عملکرد از داده‌های واقعی مستأجر...
          </div>
        </SurfacePanel>
      ) : !analytics ? (
        <CleanEmptyState
          title="گزارش تحلیلی در دسترس نیست"
          description="داده‌ای برای بازه یا فیلتر انتخاب‌شده یافت نشد."
          actionLabel="بارگذاری مجدد"
          onAction={() => void loadAnalytics()}
        />
      ) : (
        <>
          <MetricStrip
            items={[
              {
                id: 'ai-res',
                label: 'نرخ حل خودکار گفتگوها',
                value: `${totals?.aiResolutionRatePercent ?? 0}%`,
                subtext: `${totals?.aiHandledConversations ?? 0} از ${totals?.totalConversations ?? 0} گفتگو`,
                tone: 'success',
              },
              {
                id: 'latency',
                label: 'میانگین تاخیر پاسخ هوش مصنوعی',
                value: `${totals?.averageAiLatencyMs ?? 0}ms`,
                subtext: `در مجموع ${totals?.totalAiRuns ?? 0} اجرای مدل و بازیابی`,
                tone: 'brand',
              },
              {
                id: 'citation-coverage',
                label: 'پوشش استناد به منابع رسمی',
                value: `${totals?.citationCoveragePercent ?? 0}%`,
                subtext: `نرخ امتناع ایمن (Abstention): ${totals?.abstentionRatePercent ?? 0}%`,
              },
              {
                id: 'tickets-voice',
                label: 'تیکت‌های حل‌شده و تماس صوتی',
                value: totals?.resolvedTickets ?? 0,
                subtext: `${totals?.openTickets ?? 0} تیکت باز · ${totals?.voiceSessionsCount ?? 0} تماس صوتی`,
              },
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <SurfacePanel
              title="تفکیک حجم تعاملات به تفکیک کانال"
              subtitle={`داده‌های واقعی ${rangeDays} روز گذشته`}
              className="lg:col-span-6"
              actions={<BarChart3 className="w-4 h-4 text-[#737A87]" />}
            >
              {analytics.channelBreakdown.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#737A87]">
                  هیچ تعاملی در این بازه ثبت نشده است.
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  {analytics.channelBreakdown.map((ch) => {
                    const widthPercent = Math.max(
                      4,
                      Math.round((ch.count / maxChannelCount) * 100),
                    );
                    const aiPercent =
                      ch.count > 0 ? Math.round((ch.aiResolvedCount / ch.count) * 100) : 0;
                    return (
                      <div key={ch.channel} className="space-y-1.5">
                        <div className="flex justify-between tabular-nums">
                          <span className="font-medium text-[#F5F6F8]">{ch.labelFa}</span>
                          <span className="text-[#A2A7B2]">
                            {ch.count} گفتگو (حل با AI: {aiPercent}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#101216] overflow-hidden">
                          <div
                            style={{ width: `${widthPercent}%` }}
                            className="h-full bg-[#2563EB] rounded-full transition-all"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SurfacePanel>

            <SurfacePanel
              title="پراستنادترین منابع پایگاه دانش"
              subtitle="اسنادی که بیشترین ارجاع را در پاسخ‌های واقعی دستیار داشته‌اند"
              className="lg:col-span-6"
              noPadding
            >
              {analytics.topCitations.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#737A87]">
                  هنوز استناد ثبت‌شده‌ای برای این مستأجر وجود ندارد.
                </div>
              ) : (
                <ul className="divide-y divide-white/[0.07] text-xs">
                  {analytics.topCitations.map((item) => (
                    <li
                      key={item.sourceCode}
                      className="px-5 py-3.5 flex items-center justify-between gap-3 tabular-nums"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#F5F6F8] truncate">
                          {item.sourceTitle}
                        </div>
                        <code dir="ltr" className="font-mono text-[11px] text-[#737A87]">
                          {item.sourceCode}
                        </code>
                      </div>
                      <span className="text-emerald-400 font-semibold shrink-0">
                        {item.hits} استناد
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </SurfacePanel>
          </div>

          <SurfacePanel
            title="روند روزانه گفتگوها، اجراهای هوش مصنوعی و تیکت‌ها"
            subtitle={`جدول عملکرد روزانه (${analytics.dailySeries.length} روز)`}
            noPadding
          >
            {analytics.dailySeries.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#737A87]">
                داده روزانه‌ای برای نمایش وجود ندارد.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#101216] text-[#A2A7B2] border-b border-white/[0.08] sticky top-0">
                    <tr>
                      <th className="py-2.5 px-5 font-medium">تاریخ</th>
                      <th className="py-2.5 px-3 font-medium">گفتگوها</th>
                      <th className="py-2.5 px-3 font-medium">اجراهای AI</th>
                      <th className="py-2.5 px-3 font-medium">ارجاع انسانی</th>
                      <th className="py-2.5 px-5 font-medium">تیکت‌ها</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] tabular-nums">
                    {analytics.dailySeries.map((day) => (
                      <tr key={day.date} className="hover:bg-[#1D2128]/50">
                        <td dir="ltr" className="py-2.5 px-5 font-mono text-[#F5F6F8] text-right">
                          {day.date}
                        </td>
                        <td className="py-2.5 px-3 text-[#A2A7B2]">{day.conversations}</td>
                        <td className="py-2.5 px-3 text-[#60A5FA]">{day.aiRuns}</td>
                        <td className="py-2.5 px-3 text-amber-300">{day.handoffs}</td>
                        <td className="py-2.5 px-5 text-emerald-300">{day.tickets}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SurfacePanel>
        </>
      )}
    </div>
  );
}

const CHANNEL_ICON_MAP: Record<V1ChannelIntegrationType, typeof Globe> = {
  website_widget: Globe,
  web_chat: MessageSquare,
  customer_portal: ShieldCheck,
  voice_live: PhoneCall,
  whatsapp: MessageSquare,
  telegram: Send,
  phone_inbound: PhoneCall,
  email: Mail,
};

export function IntegrationsSection(props: { readonly idToken?: string | null }) {
  const { idToken } = props;

  const [channels, setChannels] = useState<readonly V1ChannelIntegrationDto[]>([]);
  const [webhooks, setWebhooks] = useState<readonly V1WebhookEndpointDto[]>([]);
  const [logs, setLogs] = useState<readonly V1WebhookDeliveryLogDto[]>([]);
  const [editingChannel, setEditingChannel] = useState<V1ChannelIntegrationDto | null>(null);
  const [chEndpointUrl, setChEndpointUrl] = useState<string>('');
  const [chConfigSummary, setChConfigSummary] = useState<string>('');
  const [chStatus, setChStatus] = useState<V1ChannelIntegrationDto['status']>('connected');

  const [newWebhookName, setNewWebhookName] = useState<string>('');
  const [newWebhookUrl, setNewWebhookUrl] = useState<string>('');
  const [newWebhookEvents, setNewWebhookEvents] = useState<string>(
    'conversation.handoff, ticket.created, privacy.deletion_requested',
  );
  const [oneTimeSigningSecret, setOneTimeSigningSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const loadIntegrationsData = useCallback(async () => {
    try {
      const [chList, whList, logList] = await Promise.all([
        fetchV1ChannelIntegrations(idToken),
        fetchV1WebhookEndpoints(idToken),
        fetchV1WebhookLogs(undefined, idToken),
      ]);
      setChannels(chList);
      setWebhooks(whList);
      setLogs(logList);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در دریافت اطلاعات یکپارچه‌سازی',
      });
    }
  }, [idToken]);

  useEffect(() => {
    void loadIntegrationsData();
  }, [loadIntegrationsData]);

  const handleSaveChannel = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingChannel || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await upsertV1ChannelIntegrationApi(
        {
          channelType: editingChannel.channelType,
          displayNameFa: editingChannel.displayNameFa,
          status: chStatus,
          endpointUrl: chEndpointUrl.trim(),
          configSummary: chConfigSummary.trim(),
        },
        idToken,
      );
      setEditingChannel(null);
      await loadIntegrationsData();
      setFeedback({
        tone: 'success',
        message: `تنظیمات کانال «${editingChannel.displayNameFa}» ذخیره شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره پیکربندی کانال',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWebhook = async (e: FormEvent) => {
    e.preventDefault();
    if (!newWebhookName.trim() || !newWebhookUrl.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    setOneTimeSigningSecret(null);
    try {
      const events = newWebhookEvents
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await createV1WebhookEndpointApi(
        {
          name: newWebhookName.trim(),
          targetUrl: newWebhookUrl.trim(),
          subscribedEvents: events,
        },
        idToken,
      );
      setOneTimeSigningSecret(res.signingSecret);
      setNewWebhookName('');
      setNewWebhookUrl('');
      await loadIntegrationsData();
      setFeedback({
        tone: 'success',
        message: `نقطه انتهایی وب‌هوک «${res.webhook.name}» ثبت شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ثبت وب‌هوک جدید',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestWebhook = async (endpointId: string) => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const log = await testV1WebhookEndpointApi(endpointId, 'conversation.handoff', idToken);
      await loadIntegrationsData();
      setFeedback({
        tone: log.success ? 'success' : 'warning',
        message: `تست وب‌هوک با کد وضعیت ${log.statusCode} در ${log.latencyMs}ms ثبت شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در تست وب‌هوک',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWebhookActive = async (wh: V1WebhookEndpointDto) => {
    if (busy) return;
    setBusy(true);
    try {
      await updateV1WebhookEndpointApi({ id: wh.id, isActive: !wh.isActive }, idToken);
      await loadIntegrationsData();
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در تغییر وضعیت وب‌هوک',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRotateWebhookSecret = async (wh: V1WebhookEndpointDto) => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    setOneTimeSigningSecret(null);
    setCopiedSecret(false);
    try {
      const rotated = await rotateV1WebhookSecretApi(wh.id, idToken);
      setOneTimeSigningSecret(rotated.signingSecret);
      await loadIntegrationsData();
      setFeedback({
        tone: 'success',
        message: `کلید امضای وب‌هوک «${wh.name}» با موفقیت چرخش یافت و با AES-256-GCM رمزنگاری شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در چرخش کلید امضای وب‌هوک',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteV1WebhookEndpointApi(id, idToken);
      await loadIntegrationsData();
      setFeedback({
        tone: 'info',
        message: 'نقطه انتهایی وب‌هوک حذف شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در حذف وب‌هوک',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="integrations-section">
      <PageHeader
        title="یکپارچه‌سازی‌ها و وب‌هوک‌های برون‌رو"
        subtitle="پیکربندی واقعی کانال‌های ارتباطی مستأجر و مدیریت وب‌هوک‌های امضاشده (HMAC-SHA256)"
      />

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {/* Tenant Channel Integrations */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {channels.map((ch) => {
          const Icon = CHANNEL_ICON_MAP[ch.channelType] ?? Plug;
          const tone =
            ch.status === 'connected'
              ? 'success'
              : ch.status === 'configured'
                ? 'brand'
                : ch.status === 'error'
                  ? 'danger'
                  : 'neutral';
          return (
            <SurfacePanel key={ch.id}>
              <div className="space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#101216] border border-white/[0.08] text-[#60A5FA] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span dir="ltr" className="text-[11px] font-mono text-[#737A87]">
                        {ch.channelType}
                      </span>
                      <h3 className="text-sm font-semibold text-[#F5F6F8] truncate">
                        {ch.displayNameFa}
                      </h3>
                    </div>
                  </div>
                  <StatusDotText
                    label={
                      ch.status === 'connected'
                        ? 'متصل و فعال'
                        : ch.status === 'configured'
                          ? 'پیکربندی‌شده'
                          : ch.status === 'error'
                            ? 'خطا'
                            : 'غیرفعال'
                    }
                    tone={tone}
                  />
                </div>
                <p className="text-[#A2A7B2] leading-relaxed">
                  {ch.configSummary || 'پیکربندی آماده اتصال به کانال سازمان'}
                </p>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
                  <code dir="ltr" className="text-[11px] font-mono text-[#737A87] truncate">
                    {ch.endpointUrl || 'بدون آدرس سفارشی'}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingChannel(ch);
                      setChStatus(ch.status);
                      setChEndpointUrl(ch.endpointUrl);
                      setChConfigSummary(ch.configSummary);
                    }}
                    className="text-[#60A5FA] hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    تنظیم اتصال
                  </button>
                </div>
              </div>
            </SurfacePanel>
          );
        })}
      </div>

      {/* Outbound Webhooks Manager */}
      <SurfacePanel
        title="وب‌هوک‌های برون‌رو (Signed Webhooks)"
        subtitle="ارسال رویدادهای لحظه‌ای تیکت‌ها، ارجاع گفتگوها و درخواست‌های حریم خصوصی به سیستم CRM/ERP شما"
        actions={<Webhook className="w-4 h-4 text-[#737A87]" />}
      >
        <div className="space-y-5 text-xs">
          {oneTimeSigningSecret ? (
            <div
              data-testid="webhook-onetime-secret-banner"
              className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-amber-200">
                  کلید امضای HMAC وب‌هوک (فقط یک‌بار نمایش داده می‌شود)
                </span>
                <button
                  type="button"
                  onClick={() => setOneTimeSigningSecret(null)}
                  className="text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
                >
                  بستن
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-[#101216] border border-white/[0.10] px-3 py-2">
                <code dir="ltr" className="font-mono text-emerald-300 break-all">
                  {oneTimeSigningSecret}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof navigator !== 'undefined' && navigator.clipboard) {
                      void navigator.clipboard.writeText(oneTimeSigningSecret);
                    }
                    setCopiedSecret(true);
                    setTimeout(() => setCopiedSecret(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D2128] text-[#F5F6F8] cursor-pointer shrink-0"
                >
                  {copiedSecret ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSecret ? 'کپی شد' : 'کپی کلید'}</span>
                </button>
              </div>
            </div>
          ) : null}

          <form
            onSubmit={(e) => void handleCreateWebhook(e)}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 rounded-xl bg-[#101216] border border-white/[0.08] p-4"
          >
            <div className="md:col-span-3">
              <label className="block text-[#A2A7B2] mb-1">نام وب‌هوک</label>
              <input
                type="text"
                required
                value={newWebhookName}
                onChange={(e) => setNewWebhookName(e.target.value)}
                placeholder="مثال: اتصال CRM داخلی"
                className="w-full rounded-lg border border-white/[0.12] bg-[#171A20] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-[#A2A7B2] mb-1">آدرس مقصد (HTTPS URL)</label>
              <input
                type="url"
                dir="ltr"
                required
                value={newWebhookUrl}
                onChange={(e) => setNewWebhookUrl(e.target.value)}
                placeholder="https://hooks.company.example/radmux"
                className="w-full rounded-lg border border-white/[0.12] bg-[#171A20] px-3 py-2 font-mono text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[#A2A7B2] mb-1">رویدادهای مشترک</label>
              <input
                type="text"
                dir="ltr"
                value={newWebhookEvents}
                onChange={(e) => setNewWebhookEvents(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#171A20] px-3 py-2 font-mono text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={busy}
                data-testid="webhook-create-btn"
                className="w-full py-2 px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
              >
                ثبت وب‌هوک
              </button>
            </div>
          </form>

          {webhooks.length === 0 ? (
            <div className="py-6 text-center text-[#737A87]">
              هنوز نقطه انتهایی وب‌هوک برای این مستأجر ثبت نشده است.
            </div>
          ) : (
            <div className="space-y-2.5">
              {webhooks.map((wh) => (
                <div
                  key={wh.id}
                  className="rounded-xl border border-white/[0.08] bg-[#101216] p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#F5F6F8]">{wh.name}</span>
                      <StatusDotText
                        label={wh.isActive ? 'فعال' : 'متوقف'}
                        tone={wh.isActive ? 'success' : 'neutral'}
                      />
                      <code dir="ltr" className="text-[11px] font-mono text-[#737A87]">
                        {wh.signingSecretPreview}
                      </code>
                    </div>
                    <div dir="ltr" className="font-mono text-[11px] text-[#60A5FA] truncate">
                      {wh.targetUrl}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      data-testid={`webhook-rotate-${wh.id}`}
                      onClick={() => void handleRotateWebhookSecret(wh)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D2128] hover:bg-[#262B35] border border-white/[0.10] text-[#F5F6F8] cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3 text-amber-400" />
                      <span>چرخش کلید</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTestWebhook(wh.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D2128] hover:bg-[#262B35] border border-white/[0.10] text-[#F5F6F8] cursor-pointer"
                    >
                      <Send className="w-3 h-3 text-[#60A5FA]" />
                      <span>ارسال تست</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleWebhookActive(wh)}
                      className="px-2.5 py-1.5 rounded-lg border border-white/[0.10] text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
                    >
                      {wh.isActive ? 'توقف' : 'فعال‌سازی'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`حذف وب‌هوک ${wh.name}`}
                      onClick={() => void handleDeleteWebhook(wh.id)}
                      className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Delivery Logs */}
          {logs.length > 0 ? (
            <div className="pt-3 border-t border-white/[0.08] space-y-2">
              <h4 className="font-semibold text-[#A2A7B2]">تاریخچه اخیر ارسال وب‌هوک</h4>
              <div className="overflow-x-auto max-h-48">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-[#101216] text-[#737A87]">
                    <tr>
                      <th className="py-2 px-3">وب‌هوک / رویداد</th>
                      <th className="py-2 px-3">وضعیت HTTP</th>
                      <th className="py-2 px-3">امضای دیجیتال</th>
                      <th className="py-2 px-3">زمان</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] tabular-nums">
                    {logs.slice(0, 8).map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 px-3 text-[#F5F6F8]">
                          {log.endpointName} · <code dir="ltr">{log.eventType}</code>
                        </td>
                        <td dir="ltr" className="py-2 px-3 font-mono text-right">
                          <span className={log.success ? 'text-emerald-400' : 'text-rose-400'}>
                            {log.statusCode} ({log.latencyMs}ms)
                          </span>
                        </td>
                        <td dir="ltr" className="py-2 px-3 font-mono text-[#737A87] truncate max-w-[180px]">
                          {log.signatureHeader}
                        </td>
                        <td className="py-2 px-3 text-[#737A87]">
                          {new Date(log.deliveredAt).toLocaleTimeString('fa-IR')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </SurfacePanel>

      {/* Configure Channel Modal */}
      <ModalDialog
        open={Boolean(editingChannel)}
        onClose={() => setEditingChannel(null)}
        title={`پیکربندی کانال: ${editingChannel?.displayNameFa ?? ''}`}
        subtitle="بروزرسانی وضعیت اتصال و آدرس سرویس کانال ارتباطی"
      >
        <form onSubmit={(e) => void handleSaveChannel(e)} className="space-y-4 text-xs">
          <div>
            <label className="block text-[#A2A7B2] mb-1">وضعیت کانال</label>
            <select
              value={chStatus}
              onChange={(e) =>
                setChStatus(e.target.value as V1ChannelIntegrationDto['status'])
              }
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
            >
              <option value="connected">متصل و فعال (Connected)</option>
              <option value="configured">پیکربندی‌شده (Configured)</option>
              <option value="disconnected">غیرفعال (Disconnected)</option>
            </select>
          </div>
          <div>
            <label className="block text-[#A2A7B2] mb-1">آدرس Endpoint یا Webhook کانال</label>
            <input
              type="text"
              dir="ltr"
              value={chEndpointUrl}
              onChange={(e) => setChEndpointUrl(e.target.value)}
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#A2A7B2] mb-1">توضیحات پیکربندی</label>
            <input
              type="text"
              value={chConfigSummary}
              onChange={(e) => setChConfigSummary(e.target.value)}
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingChannel(null)}
              className="px-4 py-2 rounded-lg border border-white/[0.12] bg-[#1D2128] text-[#F5F6F8] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              ذخیره اتصال کانال
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

type SettingsTabKey = 'organization' | 'hours_sla' | 'security' | 'billing' | 'notifications';

export function WorkspaceSettingsSection(props: {
  idToken?: string | null;
  tenantDisplayNameFa?: string;
  onTenantNameUpdated?: (name: string) => void;
}) {
  const { idToken, tenantDisplayNameFa, onTenantNameUpdated } = props;

  const [activeTab, setActiveTab] = useState<SettingsTabKey>('organization');
  const [settings, setSettings] = useState<V1WorkspaceSettingsDto>({
    tenantId: '',
    tenantSlug: '',
    displayNameFa: tenantDisplayNameFa || '',
    legalNameFa: '',
    supportPhone: '',
    supportEmail: '',
    workingHoursFa: '',
    primaryDomain: '',
    customerPortalRegistrationEnabled: false,
    updatedAt: new Date().toISOString(),
  });
  const [privacyRequests, setPrivacyRequests] = useState<readonly V1DataPrivacyRequestDto[]>([]);
  const [subscription, setSubscription] = useState<V1TenantSubscriptionDto | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const loadSettingsAndGovernance = useCallback(async () => {
    try {
      const [srv, privacyResult, subResult] = await Promise.allSettled([
        fetchV1WorkspaceSettings(idToken),
        fetchV1PrivacyRequests(idToken),
        fetchV1TenantSubscription(idToken),
      ]);
      if (srv.status === 'fulfilled') {
        setSettings(srv.value);
      } else {
        setFeedback({
          tone: 'danger',
          message:
            srv.reason instanceof Error
              ? srv.reason.message
              : 'خطا در دریافت تنظیمات محیط کار از سرور.',
        });
      }
      if (privacyResult.status === 'fulfilled') {
        setPrivacyRequests(privacyResult.value);
      }
      if (subResult.status === 'fulfilled') {
        setSubscription(subResult.value);
      }
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بارگذاری تنظیمات محیط کار.',
      });
    }
  }, [idToken]);

  useEffect(() => {
    void loadSettingsAndGovernance();
  }, [loadSettingsAndGovernance]);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await updateV1WorkspaceSettingsApi(
        {
          displayNameFa: settings.displayNameFa,
          legalNameFa: settings.legalNameFa,
          supportPhone: settings.supportPhone,
          supportEmail: settings.supportEmail,
          workingHoursFa: settings.workingHoursFa,
          primaryDomain: settings.primaryDomain,
          customerPortalRegistrationEnabled: Boolean(settings.customerPortalRegistrationEnabled),
        },
        idToken,
      );
      setSettings(updated);
      const nextDisplayName = updated.displayNameFa.trim();
      if (nextDisplayName && nextDisplayName !== (tenantDisplayNameFa || '').trim()) {
        onTenantNameUpdated?.(nextDisplayName);
      }
      setFeedback({
        tone: 'success',
        message: 'تنظیمات محیط کاری با موفقیت ذخیره شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReviewPrivacyRequest = async (
    req: V1DataPrivacyRequestDto,
    nextStatus: 'completed' | 'rejected',
  ) => {
    if (actionBusy) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      await reviewV1PrivacyRequestApi(
        {
          id: req.id,
          status: nextStatus,
          notes:
            nextStatus === 'completed'
              ? 'درخواست مشتری تایید و با پاکسازی ایمن PII پردازش شد.'
              : 'درخواست توسط مدیر سیستم رد شد.',
        },
        idToken,
      );
      await loadSettingsAndGovernance();
      setFeedback({
        tone: nextStatus === 'completed' ? 'success' : 'info',
        message:
          nextStatus === 'completed'
            ? `درخواست ${req.customerName} تایید و تکمیل شد.`
            : `درخواست ${req.customerName} رد شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بررسی درخواست حریم خصوصی',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSwitchSubscriptionPlan = async (
    planCode: 'starter' | 'growth' | 'enterprise',
  ) => {
    if (actionBusy) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      const updatedSub = await updateV1TenantSubscriptionApi(planCode, idToken);
      setSubscription(updatedSub);
      setFeedback({
        tone: 'success',
        message: `طرح اشتراک سازمان به «${updatedSub.planNameFa}» تغییر یافت و سهمیه‌ها بروزرسانی شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در تغییر طرح اشتراک یا محدودیت سهمیه (۴۰۲)',
      });
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="workspace-settings-section">
      <PageHeader
        title="تنظیمات محیط کار"
        subtitle="پیکربندی مشخصات سازمان، ساعات کاری، حریم خصوصی (GDPR)، سهمیه اشتراک و اعلان‌ها"
        actions={
          <SegmentedControl
            ariaLabel="بخش‌های تنظیمات محیط کار"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { id: 'organization', label: 'مشخصات سازمان' },
              { id: 'hours_sla', label: 'ساعات کاری و SLA' },
              { id: 'security', label: 'امنیت و حریم خصوصی' },
              { id: 'billing', label: 'اشتراک و سهمیه‌ها' },
              { id: 'notifications', label: 'اعلان‌ها' },
            ]}
            size="sm"
          />
        }
      />

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-5">
        {activeTab === 'organization' ? (
          <SurfacePanel
            title="هویت و اطلاعات تماس سازمان"
            subtitle="این مشخصات در درگاه مشتریان، ویجت وب‌سایت و مکاتبات رسمی نمایش داده می‌شود"
            actions={<Building2 className="w-4 h-4 text-[#737A87]" />}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">نام نمایشی برند</label>
                <input
                  type="text"
                  data-testid="settings-display-name-input"
                  value={settings.displayNameFa}
                  onChange={(e) =>
                    setSettings({ ...settings, displayNameFa: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">نام ثبتی و حقوقی</label>
                <input
                  type="text"
                  value={settings.legalNameFa}
                  onChange={(e) =>
                    setSettings({ ...settings, legalNameFa: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">تلفن مرکز تماس</label>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.supportPhone}
                  onChange={(e) =>
                    setSettings({ ...settings, supportPhone: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-right text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">ایمیل پشتیبانی</label>
                <input
                  type="email"
                  dir="ltr"
                  value={settings.supportEmail}
                  onChange={(e) =>
                    setSettings({ ...settings, supportEmail: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-right text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">دامنه اصلی وب‌سایت</label>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.primaryDomain}
                  onChange={(e) =>
                    setSettings({ ...settings, primaryDomain: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-right text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">شناسه محیط کار (Slug)</label>
                <input
                  type="text"
                  dir="ltr"
                  readOnly
                  value={settings.tenantSlug}
                  className="w-full rounded-lg border border-white/[0.08] bg-[#090A0D] px-3 py-2 font-mono text-right text-[#737A87]"
                />
              </div>
            </div>
          </SurfacePanel>
        ) : null}

        {activeTab === 'hours_sla' ? (
          <SurfacePanel
            title="ساعات کاری و زمان‌بندی پاسخگویی (SLA)"
            subtitle="تنظیم ساعات حضور کارشناسان و مهلت رسیدگی به تیکت‌ها"
            actions={<Clock className="w-4 h-4 text-[#737A87]" />}
          >
            <div className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-[#A2A7B2] mb-1">
                  برنامه ساعات کاری رسمی سازمان
                </label>
                <input
                  type="text"
                  value={settings.workingHoursFa}
                  onChange={(e) =>
                    setSettings({ ...settings, workingHoursFa: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="rounded-xl border border-white/[0.08] bg-[#101216] p-3.5 space-y-1">
                  <span className="text-[#737A87]">مهلت پاسخ تیکت فوری</span>
                  <div className="text-sm font-semibold text-[#F5F6F8] tabular-nums">۲ ساعت کاری</div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#101216] p-3.5 space-y-1">
                  <span className="text-[#737A87]">مهلت پاسخ تیکت اولویت بالا</span>
                  <div className="text-sm font-semibold text-[#F5F6F8] tabular-nums">۴ ساعت کاری</div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#101216] p-3.5 space-y-1">
                  <span className="text-[#737A87]">مهلت پاسخ تیکت عادی</span>
                  <div className="text-sm font-semibold text-[#F5F6F8] tabular-nums">۲۴ ساعت کاری</div>
                </div>
              </div>
            </div>
          </SurfacePanel>
        ) : null}

        {activeTab === 'security' ? (
          <div className="space-y-5">
            <SurfacePanel
              title="امنیت، جداسازی داده‌ها و حریم خصوصی"
              subtitle="سیاست‌های محافظت از اطلاعات مشتریان و کنترل دسترسی‌ها"
              actions={<Lock className="w-4 h-4 text-[#737A87]" />}
            >
              <div className="space-y-3 text-xs">
                <div className="rounded-xl border border-[#3B82F6]/30 bg-[#101216] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="font-semibold text-[#F5F6F8]">
                      اجازه ثبت‌نام آزاد مشتریان در درگاه آنلاین
                    </h3>
                    <p className="text-[#A2A7B2] leading-relaxed">
                      در حالت غیرفعال (پیش‌فرض ایمن)، مشتریان جدید فقط با «کد دعوت یک‌بارمصرف CRM (Claim Token)» می‌توانند حساب بسازند. با فعال‌سازی این گزینه، مشتریان جدید در آدرس{' '}
                      <code dir="ltr" className="font-mono text-[#60A5FA]">
                        /portal/{settings.tenantSlug || 'slug'}/login
                      </code>{' '}
                      ثبت‌نام می‌کنند (پرونده‌های CRM قبلی هرگز به‌طور خودکار ادغام نمی‌شوند).
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2.5 shrink-0 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="settings-customer-portal-registration-toggle"
                      checked={Boolean(settings.customerPortalRegistrationEnabled)}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          customerPortalRegistrationEnabled: e.target.checked,
                        })
                      }
                      className="w-4 h-4 rounded border-white/25 bg-[#171A20] accent-[#2563EB]"
                    />
                    <span className="font-medium text-[#F5F6F8]">
                      {settings.customerPortalRegistrationEnabled ? 'فعال' : 'غیرفعال (فقط کد دعوت)'}
                    </span>
                  </label>
                </div>
                {[
                  {
                    title: 'جداسازی کامل یادداشت‌های داخلی کارشناسان',
                    desc: 'یادداشت‌های محرمانه اپراتورها در گفتگوها و تیکت‌ها هرگز در درگاه مشتریان یا ویجت وب‌سایت ارسال نمی‌شوند.',
                  },
                  {
                    title: 'ممیزی و ثبت تغییرات حساس',
                    desc: 'تمامی تغییرات پیکربندی دستیار هوشمند، انتشار اسناد پایگاه دانش و تغییر نقش اعضا با نام کاربر و زمان دقیق ثبت می‌گردد.',
                  },
                  {
                    title: 'سیاست محافظت از قیمت‌های تجاری',
                    desc: 'اعلام قیمت قطعی یا تعهد مالی خارج از بخشنامه‌های معتبر به‌صورت خودکار مسدود و به واحد فروش ارجاع می‌شود.',
                  },
                ].map((rule) => (
                  <div
                    key={rule.title}
                    className="rounded-xl border border-white/[0.08] bg-[#101216] p-4 flex items-start justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <h3 className="font-semibold text-[#F5F6F8]">{rule.title}</h3>
                      <p className="text-[#A2A7B2] leading-relaxed">{rule.desc}</p>
                    </div>
                    <StatusDotText label="فعال" tone="success" />
                  </div>
                ))}
              </div>
            </SurfacePanel>

            <SurfacePanel
              title="صف بررسی درخواست‌های حذف و خروجی داده مشتری"
              subtitle="مدیریت و تایید درخواست‌های GDPR و ناشناس‌سازی پرونده مشتریان"
              actions={<ShieldCheck className="w-4 h-4 text-[#737A87]" />}
              noPadding
            >
              {privacyRequests.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#737A87]">
                  هیچ درخواست حریم خصوصی یا حذف حسابی در صف انتظار نیست.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-[#101216] text-[#A2A7B2] border-b border-white/[0.08]">
                      <tr>
                        <th className="py-3 px-5 font-medium">مشتری</th>
                        <th className="py-3 px-3 font-medium">نوع و دلیل درخواست</th>
                        <th className="py-3 px-3 font-medium">وضعیت</th>
                        <th className="py-3 px-5 font-medium text-left">تصمیم</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {privacyRequests.map((req) => (
                        <tr key={req.id}>
                          <td className="py-3 px-5">
                            <div className="font-semibold text-[#F5F6F8]">{req.customerName}</div>
                            <div dir="ltr" className="font-mono text-[11px] text-[#737A87] text-right">
                              {req.customerEmail}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[#A2A7B2]">
                            <span className="font-medium text-[#F5F6F8]">
                              {req.requestType === 'deletion' ? 'حذف / ناشناس‌سازی داده' : 'خروجی داده'}
                            </span>
                            {req.reason ? ` · ${req.reason}` : ''}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <StatusDotText
                              label={
                                req.status === 'completed'
                                  ? 'تکمیل‌شده'
                                  : req.status === 'rejected'
                                    ? 'ردشده'
                                    : req.status === 'in_review'
                                      ? 'در صف پاک‌سازی (Firebase + Storage)'
                                      : 'در انتظار بررسی'
                              }
                              tone={
                                req.status === 'completed'
                                  ? 'success'
                                  : req.status === 'rejected'
                                    ? 'danger'
                                    : req.status === 'in_review'
                                      ? 'brand'
                                      : 'warning'
                              }
                            />
                          </td>
                          <td className="py-3 px-5 text-left whitespace-nowrap">
                            {req.status === 'pending' ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  data-testid={`privacy-approve-${req.id}`}
                                  disabled={actionBusy}
                                  onClick={() => void handleReviewPrivacyRequest(req, 'completed')}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                                >
                                  ارسال به صف پاک‌سازی
                                </button>
                                <button
                                  type="button"
                                  data-testid={`privacy-reject-${req.id}`}
                                  disabled={actionBusy}
                                  onClick={() => void handleReviewPrivacyRequest(req, 'rejected')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 cursor-pointer"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>رد</span>
                                </button>
                              </div>
                            ) : req.status === 'in_review' ? (
                              <span className="text-[11px] text-sky-300">
                                در انتظار تکمیل پاک‌سازی توسط Worker
                              </span>
                            ) : (
                              <span className="text-[#737A87]">
                                {req.reviewedByName || 'بررسی‌شده'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfacePanel>
          </div>
        ) : null}

        {activeTab === 'billing' ? (
          <SurfacePanel
            title="وضعیت اشتراک، پلن سازمانی و سهمیه مصرف (Quotas)"
            subtitle="پایش لحظه‌ای سقف پیام‌ها، دقایق مکالمه صوتی، اسناد پایگاه دانش و صندلی‌های تیم"
            actions={<CreditCard className="w-4 h-4 text-[#737A87]" />}
          >
            {!subscription ? (
              <div className="py-6 text-center text-xs text-[#737A87]">
                اطلاعات اشتراک و سهمیه این مستأجر در حال بارگذاری است.
              </div>
            ) : (
              <div className="space-y-5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#101216] border border-white/[0.08] p-4">
                  <div>
                    <div className="text-[#737A87]">طرح فعلی سازمان</div>
                    <div className="text-base font-semibold text-[#F5F6F8] mt-0.5">
                      {subscription.planNameFa} ({subscription.planCode})
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        { id: 'starter', label: 'طرح پایه (Starter)' },
                        { id: 'growth', label: 'طرح رشد (Growth)' },
                        { id: 'enterprise', label: 'طرح سازمانی (Enterprise)' },
                      ] as const
                    ).map((plan) => (
                      <button
                        key={plan.id}
                        type="button"
                        data-testid={`billing-plan-${plan.id}`}
                        disabled={actionBusy || subscription.planCode === plan.id}
                        onClick={() => void handleSwitchSubscriptionPlan(plan.id)}
                        className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                          subscription.planCode === plan.id
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#171A20] border border-white/[0.12] text-[#A2A7B2] hover:text-[#F5F6F8]'
                        }`}
                      >
                        {plan.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 tabular-nums">
                  {[
                    {
                      label: 'پیام‌های ماهانه هوش مصنوعی',
                      used: subscription.monthlyMessagesUsed,
                      quota: subscription.monthlyMessagesQuota,
                      unit: 'پیام',
                    },
                    {
                      label: 'دقایق مکالمه صوتی زنده',
                      used: subscription.voiceMinutesUsed,
                      quota: subscription.voiceMinutesQuota,
                      unit: 'دقیقه',
                    },
                    {
                      label: 'اسناد نمایه‌سازی‌شده پایگاه دانش',
                      used: subscription.knowledgeDocsUsed,
                      quota: subscription.knowledgeDocsQuota,
                      unit: 'سند',
                    },
                    {
                      label: 'صندلی‌های کارشناس و مدیر تیم',
                      used: subscription.seatsUsed,
                      quota: subscription.seatsQuota,
                      unit: 'کاربر',
                    },
                  ].map((meter) => {
                    const pct = Math.min(
                      100,
                      Math.round((meter.used / Math.max(1, meter.quota)) * 100),
                    );
                    return (
                      <div
                        key={meter.label}
                        className="rounded-xl border border-white/[0.08] bg-[#101216] p-4 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#F5F6F8]">{meter.label}</span>
                          <span className="text-[#A2A7B2]">
                            {meter.used} / {meter.quota} {meter.unit} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#171A20] overflow-hidden">
                          <div
                            style={{ width: `${pct}%` }}
                            className={`h-full rounded-full ${
                              pct >= 90
                                ? 'bg-rose-500'
                                : pct >= 75
                                  ? 'bg-amber-500'
                                  : 'bg-[#2563EB]'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </SurfacePanel>
        ) : null}

        {activeTab === 'notifications' ? (
          <SurfacePanel
            title="تنظیمات اطلاع‌رسانی به کارشناسان"
            subtitle="مدیریت هشدارهای ارجاع گفتگو، نزدیک شدن به سررسید SLA و ثبت تیکت جدید"
            actions={<Bell className="w-4 h-4 text-[#737A87]" />}
          >
            <div className="space-y-3 text-xs text-[#F5F6F8]">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-white/20 text-[#2563EB]"
                />
                <span>ارسال اعلان فوری هنگام ارجاع گفتگو از دستیار هوشمند به کارشناس</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-white/20 text-[#2563EB]"
                />
                <span>هشدار ۳۰ دقیقه پیش از پایان مهلت پاسخگویی تیکت‌های فوری (SLA)</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-white/20 text-[#2563EB]"
                />
                <span>اطلاع‌رسانی بارگذاری و تایید اسناد جدید در پایگاه دانش</span>
              </label>
            </div>
          </SurfacePanel>
        ) : null}

        {activeTab === 'organization' ||
        activeTab === 'hours_sla' ||
        activeTab === 'security' ||
        activeTab === 'notifications' ? (
          <div className="flex items-center justify-end">
            <button
              type="submit"
              data-testid="settings-save-btn"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'در حال ذخیره...' : 'ذخیره تنظیمات محیط کار'}</span>
            </button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
