import { useState } from 'react';
import type { IdentityMeSuccessPayload } from '../../auth/identity-bootstrap.ts';
import { ApiContractPendingBanner } from '../../components/feedback/WorkspaceStates.tsx';
import type {
  OperatorNavKey,
  TeamMemberSampleRecord,
  TeamRoleDefinition,
} from '../../types/workspace.ts';

interface TeamSectionProps {
  roles: readonly TeamRoleDefinition[];
  sampleMembers: readonly TeamMemberSampleRecord[];
  meSnapshot: IdentityMeSuccessPayload | null;
  isSampleDataActive: boolean;
  isDevelopmentBuild: boolean;
  onEnableSampleData: () => void;
  onNavigate: (target: OperatorNavKey) => void;
}

export function TeamSection({
  roles,
  sampleMembers,
  meSnapshot,
  isSampleDataActive,
  isDevelopmentBuild,
  onEnableSampleData,
  onNavigate,
}: TeamSectionProps) {
  const [selectedRoleSlug, setSelectedRoleSlug] = useState<TeamRoleDefinition['roleSlug']>(
    'tenant_owner',
  );
  const [showInviteBanner, setShowInviteBanner] = useState<boolean>(false);

  const selectedRole =
    roles.find((r) => r.roleSlug === selectedRoleSlug) ?? roles[0];

  const verifiedMemberships = meSnapshot?.memberships ?? [];

  return (
    <div className="space-y-5" data-testid="team-section">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              اعضای تیم، نقش‌ها و کنترل دسترسی (<bdi dir="ltr">RBAC &amp; Team Memberships</bdi>)
            </h2>
            <span
              dir="ltr"
              className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-300"
            >
              ADR-0005 Server-Enforced RBAC
            </span>
          </div>
          <p className="text-xs text-slate-600">
            مدیریت تفکیک وظایف اپراتورها، ۶ نقش استاندارد سیستم و مجوزهای تاییدشده در جدول{' '}
            <code dir="ltr">tenant_memberships</code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowInviteBanner((prev) => !prev)}
            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
          >
            + دعوت عضو جدید به مستأجر
          </button>
        </div>
      </div>

      {showInviteBanner ? (
        <ApiContractPendingBanner
          endpoint="POST /api/v1/tenants/:tenantId/memberships"
          actionLabelFa="ارسال دعوت‌نامه سازمانی و انتساب نقش جدید"
        />
      ) : null}

      {/* Current User Verified Membership Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            وضعیت عضویت تاییدشده نشست فعلی (<bdi dir="ltr">GET /api/v1/identity/me</bdi>)
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('identity')}
            className="text-xs font-semibold text-slate-700 underline hover:text-slate-900 cursor-pointer"
          >
            مشاهده جزئیات کامل هندشیک هویت
          </button>
        </div>

        {verifiedMemberships.length === 0 ? (
          <div className="p-4 rounded-md border border-amber-200 bg-amber-50/70 text-xs text-amber-950 space-y-1">
            <p className="font-semibold">
              هیچ عضویت فعالی در جدول <code dir="ltr">tenant_memberships</code> برای نشست فعلی ثبت نشده است (۰ عضویت).
            </p>
            <p className="text-amber-900">
              مطابق پروتکل امنیتی <code dir="ltr">FIRST_TENANT_OWNER_PROVISIONING_FA.md</code>، انتساب اولین{' '}
              <code dir="ltr">tenant_owner</code> نیازمند ثبت کاربر در <code dir="ltr">app_users</code> و اجرای اسکریپت/تایید صریح مالک است.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {verifiedMemberships.map((m) => (
              <div
                key={m.membership_id}
                className="p-3.5 rounded-md border border-emerald-200 bg-emerald-50/40 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{m.tenant_name}</span>
                  <code
                    dir="ltr"
                    className="font-mono text-[11px] bg-emerald-100 text-emerald-900 px-1.5 py-0.5 rounded"
                  >
                    {m.role_slug}
                  </code>
                </div>
                <p dir="ltr" className="font-mono text-[11px] text-slate-600 text-right">
                  slug: {m.tenant_slug} · hierarchy: {m.hierarchy_level}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Team Directory (Live or DEV Sample) & 6 Canonical RBAC Roles */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">فهرست اپراتورها و اعضای تیم</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                توزیع مسئولیت در واحدهای فروش، قطعات و پشتیبانی آراسب دیزل
              </p>
            </div>
            {isSampleDataActive ? (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-violet-100 text-violet-900 border border-violet-300">
                داده نمونه توسعه (DEV)
              </span>
            ) : null}
          </div>

          {sampleMembers.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-800">
                فهرست اعضای مستأجر از سرور بارگذاری نشده است
              </p>
              <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                برای مشاهده فهرست واقعی اعضای تیم، کاربر باید دارای مجوز{' '}
                <code dir="ltr">memberships.read</code> در مستأجر فعال باشد.
              </p>
              {isDevelopmentBuild && !isSampleDataActive ? (
                <button
                  type="button"
                  onClick={onEnableSampleData}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md border border-violet-300 bg-violet-50 text-violet-950 hover:bg-violet-100 cursor-pointer"
                >
                  مشاهده چارت نمونه اپراتورهای آراسب دیزل (DEV)
                </button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">نام و واحد سازمانی</th>
                    <th className="py-3 px-4 font-semibold">نقش (Role)</th>
                    <th className="py-3 px-4 font-semibold">وضعیت</th>
                    <th className="py-3 px-4 font-semibold">گفتگوهای فعال</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {sampleMembers.map((member) => (
                    <tr key={member.id} className="hover:bg-slate-50/80">
                      <td className="py-3.5 px-4 space-y-0.5">
                        <p className="font-bold text-slate-900">{member.fullNameFa}</p>
                        <p className="text-[11px] text-slate-500">{member.departmentFa}</p>
                        <p dir="ltr" className="font-mono text-[11px] text-slate-500 text-right">
                          {member.email}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-800 block">
                          {member.roleNameFa}
                        </span>
                        <code dir="ltr" className="font-mono text-[10px] text-slate-500">
                          {member.roleSlug}
                        </code>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium border ${
                            member.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : member.status === 'invited'
                                ? 'bg-amber-50 text-amber-900 border-amber-200'
                                : 'bg-slate-100 text-slate-600 border-slate-300'
                          }`}
                        >
                          {member.status === 'active'
                            ? 'فعال'
                            : member.status === 'invited'
                              ? 'دعوت‌شده'
                              : 'معلق'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-900 tabular-nums">
                        {member.assignedConversations}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 6 Canonical RBAC Roles Inspector */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              ماتریس ۶ نقش استاندارد سیستم (<bdi dir="ltr">U0-1 / U0-2 Canonical Roles</bdi>)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              تمامی مجوزها در سمت سرور و سیاست‌های RLS دیتابیس اعمال می‌شوند
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {roles.map((role) => (
              <button
                key={role.roleSlug}
                type="button"
                onClick={() => setSelectedRoleSlug(role.roleSlug)}
                dir="ltr"
                className={`px-2.5 py-1 text-xs font-mono rounded border cursor-pointer ${
                  selectedRole.roleSlug === role.roleSlug
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {role.roleSlug}
              </button>
            ))}
          </div>

          {selectedRole ? (
            <div className="p-4 rounded-md border border-slate-200 bg-slate-50 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">{selectedRole.roleNameFa}</span>
                <code
                  dir="ltr"
                  className="font-mono text-[11px] bg-white border border-slate-200 px-2 py-0.5 rounded"
                >
                  level: {selectedRole.hierarchyLevel}
                </code>
              </div>
              <p className="text-slate-700 leading-relaxed">{selectedRole.descriptionFa}</p>
              <div>
                <span className="text-slate-500 block mb-1.5">
                  مجوزهای متصل در جدول <code dir="ltr">role_permissions</code>:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {selectedRole.permissions.map((perm) => (
                    <code
                      key={perm}
                      dir="ltr"
                      className="font-mono text-[11px] bg-white border border-slate-200 text-slate-800 px-2 py-0.5 rounded"
                    >
                      {perm}
                    </code>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface SettingsSectionItem {
  id: string;
  numberLabelFa: string;
  titleFa: string;
  subtitleEn: string;
  summaryFa: string;
  items: readonly { labelFa: string; valueFa: string; isCode?: boolean }[];
}

const TEN_SETTINGS_SECTIONS: readonly SettingsSectionItem[] = [
  {
    id: 'business-profile',
    numberLabelFa: '۰۱',
    titleFa: 'پروفایل کسب‌وکار (Business Profile)',
    subtitleEn: 'Tenant Identity & Brand Profile',
    summaryFa: 'مشخصات رسمی ثبت‌شده برای مستأجر اول (گروه خودرویی آراسب دیزل)',
    items: [
      { labelFa: 'نام تجاری مستأجر', valueFa: 'گروه خودرویی آراسب دیزل (ARASB DIESEL)' },
      { labelFa: 'شناسه یکتا (tenant_slug)', valueFa: 'arasb-diesel', isCode: true },
      { labelFa: 'سال تأسیس و سابقه فعالیت', valueFa: '۱۳۸۸ (فروش، قطعات، خدمات پس از فروش و لیزینگ)' },
      { labelFa: 'دامنه وب‌سایت رسمی', valueFa: 'https://arasbdiesel.com', isCode: true },
    ],
  },
  {
    id: 'workspace-settings',
    numberLabelFa: '۰۲',
    titleFa: 'تنظیمات فضای کاری (Workspace Settings)',
    subtitleEn: 'Locale, RTL & Regional Standards',
    summaryFa: 'پیکربندی زبان، تقویم، جهت نمایش و استانداردهای منطقه‌ای',
    items: [
      { labelFa: 'زبان و جهت پیش‌فرض', valueFa: 'فارسی (fa-IR) · راست‌به‌چپ (RTL)' },
      { labelFa: 'منطقه زمانی سرور و گزارش‌ها', valueFa: 'Asia/Tehran (IRST)', isCode: true },
      { labelFa: 'قالب نمایش ارقام در جداول مالی', valueFa: 'tabular-nums (تراز ستونی ارقام)', isCode: true },
    ],
  },
  {
    id: 'support-config',
    numberLabelFa: '۰۳',
    titleFa: 'پیکربندی پشتیبانی و تیکتینگ (Support Configuration)',
    subtitleEn: 'Ticket Lifecycle & SLA Targets',
    summaryFa: 'قوانین چرخه حیات ۷ مرحله‌ای تیکت‌ها و اهداف زمانی پاسخگویی',
    items: [
      { labelFa: 'وضعیت‌های فعال تیکت', valueFa: 'new, open, in_progress, waiting_customer, escalated, resolved, closed', isCode: true },
      { labelFa: 'هدف پاسخ اولیه (First Response SLA)', valueFa: 'کمتر از ۱۵ دقیقه در ساعات کاری' },
      { labelFa: 'ثبت خودکار تیکت در ابهام قیمتی', valueFa: 'فعال (ایجاد پیش‌نویس تیکت با اولویت بالا)' },
    ],
  },
  {
    id: 'business-hours',
    numberLabelFa: '۰۴',
    titleFa: 'ساعات کاری و شیفت‌ها (Business Hours)',
    subtitleEn: 'Operating Schedule & After-Hours Routing',
    summaryFa: 'برنامه کاری واحد فروش و خدمات پس از فروش جهت ارجاع تماس‌ها',
    items: [
      { labelFa: 'روزهای شنبه تا چهارشنبه', valueFa: '۰۸:۳۰ الی ۱۷:۰۰ (پاسخگویی زنده کارشناسان)' },
      { labelFa: 'روزهای پنجشنبه', valueFa: '۰۸:۳۰ الی ۱۳:۳۰' },
      { labelFa: 'خارج از ساعات کاری و تعطیلات', valueFa: 'پاسخگویی اولیه دستیار هوشمند + ثبت تیکت پیگیری صبح روز کاری بعد' },
    ],
  },
  {
    id: 'customer-channels',
    numberLabelFa: '۰۵',
    titleFa: 'کانال‌های ارتباط با مشتری (Customer Channels)',
    subtitleEn: 'Omnichannel Support Entrypoints',
    summaryFa: 'وضعیت کانال‌های ورودی گفتگو و تماس مشتریان',
    items: [
      { labelFa: 'پرتال پشتیبانی وب و چت متنی', valueFa: 'طراحی‌شده (در انتظار اتصال مسیر سرورلس گفتگو)' },
      { labelFa: 'تماس صوتی تحت وب (Gemini Live)', valueFa: 'پوسته ۸ حالته آماده (در انتظار /api/v1/voice/sessions)' },
      { labelFa: 'پیگیری وضعیت تیکت توسط مشتری', valueFa: 'ایزوله از یادداشت‌های داخلی اپراتور' },
    ],
  },
  {
    id: 'ai-behavior',
    numberLabelFa: '۰۶',
    titleFa: 'رفتار و لحن دستیار هوشمند (AI Behavior)',
    subtitleEn: 'Persona, Scope & Decision Contract',
    summaryFa: 'تنظیمات لحن رسمی، محدوده مجاز پاسخگویی و قرارداد تصمیم‌گیری',
    items: [
      { labelFa: 'شخصیت و لحن پاسخگویی', valueFa: 'مشاور رسمی، دقیق، محترمانه و بدون بزرگ‌نمایی تبلیغاتی' },
      { labelFa: 'محدوده مجاز موضوعات', valueFa: 'صرفاً خودروهای تجاری، بخشنامه‌ها، قطعات و خدمات آراسب دیزل' },
      { labelFa: 'مدل تصمیم‌گیری خروجی', valueFa: 'answer | clarify | abstain | handoff', isCode: true },
    ],
  },
  {
    id: 'knowledge-policies',
    numberLabelFa: '۰۷',
    titleFa: 'سیاست‌های پایگاه دانش و قیمت (Knowledge Policies)',
    subtitleEn: 'Price Disclosure & No-Inference Rules',
    summaryFa: 'قوانین سخت‌گیرانه افشای قیمت و شرایط اقساط مطابق سند ممیزی آراسب دیزل',
    items: [
      { labelFa: 'قانون عدم حدس (no_inference_rule)', valueFa: 'فعال — ممنوعیت مطلق تخمین یا سرجمع کردن ارقام مبهم جداول' },
      { labelFa: 'شرط افشای قیمت به مشتری', valueFa: 'approval_state=published + customer_eligible=true + validity_end معتبر', isCode: true },
      { labelFa: 'وضعیت فعلی بخشنامه‌های KAM-064 / SHA-061 / SAI-081', valueFa: 'مسدود برای اعلام خودکار قیمت؛ ارجاع اجباری به کارشناس فروش' },
    ],
  },
  {
    id: 'escalation-settings',
    numberLabelFa: '۰۸',
    titleFa: 'قوانین ارجاع به انسان (Escalation Settings)',
    subtitleEn: 'Human-in-the-Loop Triggers',
    summaryFa: 'شرایط انتقال خودکار گفتگو از هوش مصنوعی به کارشناس انسانی',
    items: [
      { labelFa: 'درخواست مستقیم مشتری برای صحبت با کارشناس', valueFa: 'ارجاع فوری بدون مقاومت (Immediate Handoff)' },
      { labelFa: 'سوال درباره قیمت قطعی، تخفیف ناوگان یا شرایط چک', valueFa: 'ارجاع به واحد فروش تجاری به همراه خلاصه گفتگو' },
      { labelFa: 'امتیاز اطمینان بازیابی پایین (Low Retrieval Confidence)', valueFa: 'توقف تولید پاسخ حدسی و ثبت تیکت پیگیری' },
    ],
  },
  {
    id: 'team-preferences',
    numberLabelFa: '۰۹',
    titleFa: 'ترجیحات تیم و تفکیک محیط (Team Preferences)',
    subtitleEn: 'Operator Note Isolation & Assignment',
    summaryFa: 'قوانین حریم خصوصی یادداشت‌های داخلی و نحوه توزیع پرونده‌ها',
    items: [
      { labelFa: 'ایزولاسیون یادداشت‌های داخلی (Internal Notes)', valueFa: 'هرگز برای مشتری یا پرامپت عمومی مشتری ارسال نمی‌شود' },
      { labelFa: 'حافظه مشتری (Customer Memory Policy)', valueFa: 'تفکیک اجباری رکوردهای verified از ادعاهای unverified' },
    ],
  },
  {
    id: 'notification-preferences',
    numberLabelFa: '۱۰',
    titleFa: 'تنظیمات اعلان‌ها و هشدارها (Notification Preferences)',
    subtitleEn: 'Operational Alerts & Audit Triggers',
    summaryFa: 'پیکربندی هشدارهای عملیاتی برای تیکت‌های فوری و تعارضات دانش',
    items: [
      { labelFa: 'هشدار ارجاع تیکت فوری (Urgent Escalation)', valueFa: 'نمایش در نوار اعلان بالای فضای کاری اپراتور' },
      { labelFa: 'هشدار شناسایی سند نیازمند بازبینی (needs_review)', valueFa: 'اطلاع‌رسانی به نقش‌های tenant_owner و tenant_admin' },
      { labelFa: 'ثبت وقایع امنیتی در جدول audit_logs', valueFa: 'فعال در سطح دیتابیس PostgreSQL' },
    ],
  },
];

export function SettingsSection() {
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    TEN_SETTINGS_SECTIONS[0].id,
  );

  const activeCategory =
    TEN_SETTINGS_SECTIONS.find((c) => c.id === activeCategoryId) ??
    TEN_SETTINGS_SECTIONS[0];

  return (
    <div className="space-y-5" data-testid="settings-section">
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              تنظیمات کسب‌وکار، سیاست‌های هوش مصنوعی و پیکربندی فضا (<bdi dir="ltr">Workspace Settings</bdi>)
            </h2>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-300">
              حالت نمایش سیاست‌های پایه (Read-Only Governance)
            </span>
          </div>
          <p className="text-xs text-slate-600">
            پوشش کامل ۱۰ بخش تنظیمات عملیاتی مستأجر آراسب دیزل (ویرایش پایدار نیازمند مسیر سرورلس و نقش{' '}
            <code dir="ltr">tenant_owner</code> است)
          </p>
        </div>
      </div>

      <ApiContractPendingBanner
        endpoint="PATCH /api/v1/tenants/:tenantId/settings"
        actionLabelFa="ذخیره تغییرات پیکربندی مستأجر در دیتابیس"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 10 Settings Categories Navigation */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 text-xs font-bold text-slate-800">
            بخش‌های ده‌گانه تنظیمات (۱۰ بخش)
          </div>
          <nav aria-label="بخش‌های تنظیمات" className="divide-y divide-slate-200">
            {TEN_SETTINGS_SECTIONS.map((sec) => {
              const isSelected = activeCategory.id === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveCategoryId(sec.id)}
                  className={`w-full text-right px-4 py-3 text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-slate-900 text-white font-bold'
                      : 'text-slate-800 hover:bg-slate-50 font-medium'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono tabular-nums ${
                        isSelected ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {sec.numberLabelFa}.
                    </span>
                    <span>{sec.titleFa}</span>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Selected Settings Section Detail + Full Summary Grid */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-mono text-slate-400">
                  بخش {activeCategory.numberLabelFa} از ۱۰ ·{' '}
                  <bdi dir="ltr">{activeCategory.subtitleEn}</bdi>
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  {activeCategory.titleFa}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">{activeCategory.summaryFa}</p>
              </div>
              <span className="text-[11px] font-mono bg-slate-100 text-slate-700 border border-slate-300 px-2 py-0.5 rounded">
                READ_ONLY_VERIFIED
              </span>
            </div>

            <dl className="divide-y divide-slate-200 text-xs">
              {activeCategory.items.map((item) => (
                <div
                  key={item.labelFa}
                  className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <dt className="text-slate-600 font-medium">{item.labelFa}</dt>
                  <dd
                    dir={item.isCode ? 'ltr' : 'rtl'}
                    className={`${
                      item.isCode
                        ? 'font-mono bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-slate-900 text-right'
                        : 'font-semibold text-slate-900'
                    }`}
                  >
                    {item.valueFa}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* All 10 Sections Overview Cards for Quick Audit */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h4 className="text-xs sm:text-sm font-bold text-slate-900">
              نمای کلی تمام ۱۰ حوزه پیکربندی مستأجر
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {TEN_SETTINGS_SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveCategoryId(sec.id)}
                  className={`p-3 rounded-md border text-right transition-colors cursor-pointer space-y-1 ${
                    activeCategory.id === sec.id
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900">
                      {sec.numberLabelFa}. {sec.titleFa}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">{sec.summaryFa}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
