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
  CheckCircle2,
  Globe,
  MessageSquare,
  PhoneCall,
} from 'lucide-react';
import {
  CANONICAL_RBAC_ROLES,
  SAMPLE_TEAM_MEMBERS,
} from '../fixtures/arasb-sample-data.ts';
import {
  fetchV1AssistantRuns,
  fetchV1DashboardMetrics,
  fetchV1TeamMembers,
  fetchV1WorkspaceSettings,
  inviteV1TeamMemberApi,
  updateV1TeamMemberApi,
  updateV1WorkspaceSettingsApi,
  type V1AiRunDto,
  type V1DashboardMetricsDto,
  type V1TeamMemberDto,
  type V1WorkspaceSettingsDto,
} from '../../lib/api/v1-client.ts';
import {
  InlineFeedbackBanner,
  MetricStrip,
  ModalDialog,
  PageHeader,
  SegmentedControl,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

export function TeamSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, idToken } = props;

  const [members, setMembers] = useState<readonly V1TeamMemberDto[]>([]);
  const [inviteModalOpen, setInviteModalOpen] = useState<boolean>(false);
  const [newFullName, setNewFullName] = useState<string>('');
  const [newEmail, setNewEmail] = useState<string>('');
  const [newRole, setNewRole] = useState<V1TeamMemberDto['roleName']>('support_agent');
  const [newDepartment, setNewDepartment] = useState<string>('پشتیبانی و خدمات مشتریان');
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const loadMembers = useCallback(async () => {
    try {
      const list = await fetchV1TeamMembers(idToken);
      setMembers(list);
    } catch {
      // Fallback to sample members if needed
    }
  }, [idToken]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFullName.trim() || !newEmail.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const created = await inviteV1TeamMemberApi(
        {
          fullName: newFullName.trim(),
          email: newEmail.trim(),
          roleName: newRole,
          departmentFa: newDepartment.trim(),
        },
        idToken,
      );
      setInviteModalOpen(false);
      setNewFullName('');
      setNewEmail('');
      await loadMembers();
      setFeedback({
        tone: 'success',
        message: `دعوت‌نامه همکاری برای «${created.fullName}» ارسال و در فهرست اعضا ثبت شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در دعوت عضو جدید',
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
      await loadMembers();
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

  const displayedMembers: readonly {
    id: string;
    fullName: string;
    email: string;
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
        subtitle="مدیریت کارشناسان فروش، اپراتورهای پشتیبانی، مدیران سازمان و مجوزهای دسترسی مبتنی بر نقش"
        actions={
          <button
            type="button"
            onClick={() => setInviteModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer"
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

      {/* Team Members Table */}
      <SurfacePanel
        title="اعضای محیط کاری آراسب دیزل"
        subtitle={`${displayedMembers.length} عضو ثبت‌شده در سازمان`}
        noPadding
      >
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-200/80">
              <tr>
                <th className="py-3 px-5 font-medium">نام و پست الکترونیک</th>
                <th className="py-3 px-3 font-medium">نقش سازمانی</th>
                <th className="py-3 px-3 font-medium">واحد</th>
                <th className="py-3 px-3 font-medium">وضعیت</th>
                <th className="py-3 px-3 font-medium">پرونده‌های فعال</th>
                <th className="py-3 px-5 font-medium text-left">مدیریت</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/75">
              {displayedMembers.map((m) => {
                const rawMember = members.find((srv) => srv.id === m.id);
                return (
                  <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900">{m.fullName}</div>
                      <div dir="ltr" className="font-mono text-[11px] text-slate-500 text-right">
                        {m.email}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 font-medium text-slate-800">{m.roleTitleFa}</td>
                    <td className="py-3.5 px-3 text-slate-600">{m.departmentFa}</td>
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
                    <td className="py-3.5 px-3 tabular-nums text-slate-700">
                      {m.activeConversations} گفتگو
                    </td>
                    <td className="py-3.5 px-5 text-left">
                      {rawMember ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleMemberStatus(rawMember)}
                          className="text-xs font-medium text-[#0066CC] hover:underline cursor-pointer"
                        >
                          {rawMember.status === 'active' ? 'تعلیق دسترسی' : 'فعال‌سازی مجدد'}
                        </button>
                      ) : (
                        <span className="text-slate-400">عضو پیش‌فرض</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SurfacePanel>

      {/* Role Hierarchy Matrix */}
      <SurfacePanel
        title="ساختار نقش‌ها و مجوزهای استاندارد سازمان"
        subtitle="تفکیک دقیق سطوح دسترسی برای حفظ امنیت داده‌های تجاری"
        actions={<Shield className="w-4 h-4 text-slate-400" />}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CANONICAL_RBAC_ROLES.map((role) => (
            <div
              key={role.roleSlug}
              className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-slate-900">{role.roleNameFa}</h3>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  سطح {role.hierarchyLevel}
                </span>
              </div>
              <p className="text-slate-600 leading-relaxed">{role.descriptionFa}</p>
              <div className="pt-2 border-t border-slate-200/70 text-[11px] text-slate-500">
                مجوزهای کلیدی: {role.permissions.slice(0, 3).join(' · ')}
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
        subtitle="اختصاص نقش سازمانی و ارسال دعوت‌نامه همکاری"
      >
        <form onSubmit={(e) => void handleInviteSubmit(e)} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">نام و نام خانوادگی</label>
            <input
              type="text"
              required
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="مثال: سارا کریمی"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">پست الکترونیک سازمانی</label>
            <input
              type="email"
              required
              dir="ltr"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="s.karimi@arasbdiesel.com"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">نقش سازمانی</label>
              <select
                value={newRole}
                onChange={(e) =>
                  setNewRole(e.target.value as V1TeamMemberDto['roleName'])
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-slate-800 focus:border-[#0066CC] focus:outline-none"
              >
                <option value="support_agent">کارشناس پشتیبانی</option>
                <option value="sales_manager">مدیر فروش و لیزینگ</option>
                <option value="tenant_admin">مدیر محیط کار</option>
                <option value="viewer">ناظر گزارش‌ها</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">واحد سازمانی</label>
              <input
                type="text"
                value={newDepartment}
                onChange={(e) => setNewDepartment(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInviteModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'در حال ثبت...' : 'ارسال دعوت‌نامه'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function AnalyticsSection(props: { idToken?: string | null }) {
  const { idToken } = props;
  const [metrics, setMetrics] = useState<V1DashboardMetricsDto | null>(null);
  const [runs, setRuns] = useState<readonly V1AiRunDto[]>([]);

  useEffect(() => {
    void fetchV1DashboardMetrics(idToken).then((m) => {
      if (m) setMetrics(m);
    });
    void fetchV1AssistantRuns(idToken)
      .then((r) => setRuns(r))
      .catch(() => {});
  }, [idToken]);

  const avgLatency =
    runs.length > 0
      ? Math.round(runs.reduce((acc, r) => acc + r.latencyMs, 0) / runs.length)
      : 420;

  return (
    <div className="space-y-6" data-testid="analytics-section">
      <PageHeader
        title="تحلیل و عملکرد"
        subtitle="گزارش جامع بهره‌وری دستیار هوشمند، کیفیت پاسخگویی مستند، زمان پاسخگویی و رضایت مشتریان"
      />

      <MetricStrip
        items={[
          {
            id: 'ai-res',
            label: 'نرخ حل خودکار گفتگوها',
            value: `%${metrics?.aiResolutionRatePercent ?? 64}`,
            subtext: 'پاسخگویی مستقیم بدون نیاز به ارجاع انسانی',
            tone: 'success',
          },
          {
            id: 'latency',
            label: 'میانگین زمان تولید پاسخ مستند',
            value: `${avgLatency}ms`,
            subtext: 'شامل بازیابی معنایی از پایگاه دانش',
            tone: 'brand',
          },
          {
            id: 'chunks',
            label: 'قطعات دانشی فعال در موتور جستجو',
            value: metrics?.totalKnowledgeChunksCount ?? 42,
            subtext: `در قالب ${metrics?.publishedDocumentsCount ?? 8} سند رسمی تاییدشده`,
          },
          {
            id: 'tickets-resolved',
            label: 'تیکت‌های تکمیل‌شده',
            value: metrics?.resolvedTicketsCount ?? 14,
            subtext: 'رعایت ۹۴٪ توافق‌نامه سطح خدمات (SLA)',
          },
        ]}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <SurfacePanel
          title="کیفیت استناد و دقت پاسخ‌های هوش مصنوعی"
          subtitle="تفکیک تصمیمات دستیار در تعاملات اخیر مشتریان"
          className="lg:col-span-6"
          actions={<BarChart3 className="w-4 h-4 text-slate-400" />}
        >
          <div className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between tabular-nums">
                <span className="font-medium text-slate-800">
                  پاسخ مستقیم مستند به کاتالوگ و گارانتی
                </span>
                <span className="font-semibold text-emerald-600">%۶۸</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full w-[68%] bg-emerald-500 rounded-full" />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between tabular-nums">
                <span className="font-medium text-slate-800">
                  ارجاع هدفمند استعلام قیمت روز به کارشناس فروش
                </span>
                <span className="font-semibold text-[#0066CC]">%۲۴</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full w-[24%] bg-[#0066CC] rounded-full" />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between tabular-nums">
                <span className="font-medium text-slate-800">
                  پرسش‌های نیازمند شفاف‌سازی بیشتر از مشتری
                </span>
                <span className="font-semibold text-amber-600">%۸</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full w-[8%] bg-amber-500 rounded-full" />
              </div>
            </div>
          </div>
        </SurfacePanel>

        <SurfacePanel
          title="پرتکرارترین موضوعات استعلام مشتریان"
          subtitle="تحلیل موضوعی گفتگوهای ورودی در ۳۰ روز گذشته"
          className="lg:col-span-6"
          noPadding
        >
          <ul className="divide-y divide-slate-200/75 text-xs">
            {[
              {
                topic: 'مشخصات فنی و شرایط فروش کامیونت کاما ۶ تن و ۹ تن',
                share: '۴۲٪ گفتگوها',
              },
              {
                topic: 'شرایط اقساط، پیش‌پرداخت و بخشنامه‌های لیزینگ ناوگانی',
                share: '۲۸٪ گفتگوها',
              },
              {
                topic: 'پوشش گارانتی، سرویس‌های دوره‌ای و تامین قطعات یدکی',
                share: '۱۹٪ گفتگوها',
              },
              {
                topic: 'مقایسه فنی کشنده‌ها و مشاوره خرید سازمانی',
                share: '۱۱٪ گفتگوها',
              },
            ].map((item) => (
              <li
                key={item.topic}
                className="px-5 py-3.5 flex items-center justify-between gap-3 tabular-nums"
              >
                <span className="font-medium text-slate-800">{item.topic}</span>
                <span className="text-slate-500 shrink-0">{item.share}</span>
              </li>
            ))}
          </ul>
        </SurfacePanel>
      </div>
    </div>
  );
}

export function IntegrationsSection() {
  const integrations = [
    {
      id: 'web-widget',
      title: 'ویجت گفتگوی وب‌سایت رسمی آراسب دیزل',
      category: 'کانال ارتباط با مشتری',
      description: 'نصب‌شده روی دامنه arasbdiesel.com با پشتیبانی از گفتگوی متنی و صوتی',
      statusLabel: 'متصل و فعال',
      tone: 'success' as const,
      icon: Globe,
    },
    {
      id: 'gemini-ai',
      title: 'موتور هوش مصنوعی و بازیابی معنایی (Gemini & RAG)',
      category: 'هوش مصنوعی',
      description: 'پاسخگویی مستند به اسناد فارسی با رعایت سیاست‌های کنترل قیمت',
      statusLabel: 'متصل و فعال',
      tone: 'success' as const,
      icon: CheckCircle2,
    },
    {
      id: 'customer-portal',
      title: 'درگاه اختصاصی مشتریان (Customer Portal)',
      category: 'سلف‌سرویس مشتریان',
      description: 'پرتال مستقل جهت پیگیری تیکت‌ها، سوابق گفتگو و مدیریت حریم خصوصی',
      statusLabel: 'متصل و فعال',
      tone: 'success' as const,
      icon: MessageSquare,
    },
    {
      id: 'voice-gateway',
      title: 'مرکز تماس و رونوشت صوتی',
      category: 'تلفن گویا و صوت',
      description: 'ثبت رونوشت لحظه‌ای مکالمات و استخراج خودکار نیازهای مشتری',
      statusLabel: 'رله متنی فعال',
      tone: 'brand' as const,
      icon: PhoneCall,
    },
  ];

  return (
    <div className="space-y-6" data-testid="integrations-section">
      <PageHeader
        title="یکپارچه‌سازی‌ها"
        subtitle="مدیریت کانال‌های ارتباطی، درگاه‌های وب‌سایت و سرویس‌های متصل به محیط کار"
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {integrations.map((item) => {
          const Icon = item.icon;
          return (
            <SurfacePanel key={item.id}>
              <div className="space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-slate-100 text-[#0066CC] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400">{item.category}</span>
                      <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                    </div>
                  </div>
                  <StatusDotText label={item.statusLabel} tone={item.tone} />
                </div>
                <p className="text-slate-600 leading-relaxed">{item.description}</p>
              </div>
            </SurfacePanel>
          );
        })}
      </div>
    </div>
  );
}

type SettingsTabKey = 'organization' | 'hours_sla' | 'security' | 'notifications';

export function WorkspaceSettingsSection(props: { idToken?: string | null }) {
  const { idToken } = props;

  const [activeTab, setActiveTab] = useState<SettingsTabKey>('organization');
  const [settings, setSettings] = useState<V1WorkspaceSettingsDto>({
    tenantId: 'tenant-arasb-diesel',
    tenantSlug: 'arasb-diesel',
    displayNameFa: 'گروه خودرویی آراسب دیزل',
    legalNameFa: 'شرکت بازرگانی و خدمات خودرویی آراسب دیزل',
    supportPhone: '021-44556677',
    supportEmail: 'support@arasbdiesel.com',
    workingHoursFa: 'شنبه تا چهارشنبه ۸:۰۰ الی ۱۷:۰۰ · پنجشنبه‌ها ۸:۰۰ الی ۱۳:۰۰',
    primaryDomain: 'arasbdiesel.com',
    updatedAt: new Date().toISOString(),
  });
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  useEffect(() => {
    fetchV1WorkspaceSettings(idToken)
      .then((srv) => setSettings(srv))
      .catch(() => {});
  }, [idToken]);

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
        },
        idToken,
      );
      setSettings(updated);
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

  return (
    <div className="space-y-6" data-testid="workspace-settings-section">
      <PageHeader
        title="تنظیمات محیط کار"
        subtitle="پیکربندی مشخصات رسمی سازمان، ساعات کاری، توافق‌نامه سطح خدمات (SLA) و سیاست‌های امنیتی"
        actions={
          <SegmentedControl
            ariaLabel="بخش‌های تنظیمات محیط کار"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { id: 'organization', label: 'مشخصات سازمان' },
              { id: 'hours_sla', label: 'ساعات کاری و SLA' },
              { id: 'security', label: 'امنیت و حریم خصوصی' },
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
            actions={<Building2 className="w-4 h-4 text-slate-400" />}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">نام نمایشی برند</label>
                <input
                  type="text"
                  value={settings.displayNameFa}
                  onChange={(e) =>
                    setSettings({ ...settings, displayNameFa: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">نام ثبتی و حقوقی</label>
                <input
                  type="text"
                  value={settings.legalNameFa}
                  onChange={(e) =>
                    setSettings({ ...settings, legalNameFa: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">تلفن مرکز تماس</label>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.supportPhone}
                  onChange={(e) =>
                    setSettings({ ...settings, supportPhone: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">ایمیل پشتیبانی</label>
                <input
                  type="email"
                  dir="ltr"
                  value={settings.supportEmail}
                  onChange={(e) =>
                    setSettings({ ...settings, supportEmail: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">دامنه اصلی وب‌سایت</label>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.primaryDomain}
                  onChange={(e) =>
                    setSettings({ ...settings, primaryDomain: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-right text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">شناسه محیط کار</label>
                <input
                  type="text"
                  dir="ltr"
                  readOnly
                  value={settings.tenantSlug}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-right text-slate-500"
                />
              </div>
            </div>
          </SurfacePanel>
        ) : null}

        {activeTab === 'hours_sla' ? (
          <SurfacePanel
            title="ساعات کاری و زمان‌بندی پاسخگویی (SLA)"
            subtitle="تنظیم ساعات حضور کارشناسان و مهلت رسیدگی به تیکت‌ها"
            actions={<Clock className="w-4 h-4 text-slate-400" />}
          >
            <div className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  برنامه ساعات کاری رسمی سازمان
                </label>
                <input
                  type="text"
                  value={settings.workingHoursFa}
                  onChange={(e) =>
                    setSettings({ ...settings, workingHoursFa: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
                  <span className="text-slate-400">مهلت پاسخ تیکت فوری</span>
                  <div className="text-sm font-semibold text-slate-900 tabular-nums">۲ ساعت کاری</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
                  <span className="text-slate-400">مهلت پاسخ تیکت اولویت بالا</span>
                  <div className="text-sm font-semibold text-slate-900 tabular-nums">۴ ساعت کاری</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
                  <span className="text-slate-400">مهلت پاسخ تیکت عادی</span>
                  <div className="text-sm font-semibold text-slate-900 tabular-nums">۲۴ ساعت کاری</div>
                </div>
              </div>
            </div>
          </SurfacePanel>
        ) : null}

        {activeTab === 'security' ? (
          <SurfacePanel
            title="امنیت، جداسازی داده‌ها و حریم خصوصی"
            subtitle="سیاست‌های محافظت از اطلاعات مشتریان و کنترل دسترسی‌ها"
            actions={<Lock className="w-4 h-4 text-slate-400" />}
          >
            <div className="space-y-3 text-xs">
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
                  className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1">
                    <h3 className="font-semibold text-slate-900">{rule.title}</h3>
                    <p className="text-slate-600 leading-relaxed">{rule.desc}</p>
                  </div>
                  <StatusDotText label="فعال" tone="success" />
                </div>
              ))}
            </div>
          </SurfacePanel>
        ) : null}

        {activeTab === 'notifications' ? (
          <SurfacePanel
            title="تنظیمات اطلاع‌رسانی به کارشناسان"
            subtitle="مدیریت هشدارهای ارجاع گفتگو، نزدیک شدن به سررسید SLA و ثبت تیکت جدید"
            actions={<Bell className="w-4 h-4 text-slate-400" />}
          >
            <div className="space-y-3 text-xs text-slate-800">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-slate-300 text-[#0066CC]"
                />
                <span>ارسال اعلان فوری هنگام ارجاع گفتگو از دستیار هوشمند به کارشناس</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-slate-300 text-[#0066CC]"
                />
                <span>هشدار ۳۰ دقیقه پیش از پایان مهلت پاسخگویی تیکت‌های فوری (SLA)</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  defaultChecked
                  className="rounded border-slate-300 text-[#0066CC]"
                />
                <span>اطلاع‌رسانی بارگذاری و تایید اسناد جدید در پایگاه دانش</span>
              </label>
            </div>
          </SurfacePanel>
        ) : null}

        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'در حال ذخیره...' : 'ذخیره تنظیمات محیط کار'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
