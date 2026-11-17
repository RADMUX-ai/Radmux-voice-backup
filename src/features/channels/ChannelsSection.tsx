import { useState } from 'react';
import { Globe, PhoneCall, Plug, Sparkles, Copy, Check, ExternalLink } from 'lucide-react';
import type { OperatorNavKey } from '../../types/workspace.ts';
import { WebsiteWidgetSection } from '../widget/WebsiteWidgetSection.tsx';
import { VoiceWorkspaceSection } from '../voice/VoiceWorkspaceSection.tsx';
import { IntegrationsSection } from '../team/TeamAndSettingsSection.tsx';
import {
  PageHeader,
  SegmentedControl,
  SurfacePanel,
  StatusDotText,
} from '../../design-system/components/Primitives.tsx';

type ChannelSubTab = 'widget' | 'voice' | 'customer_portal' | 'integrations';

export function ChannelsSection(props: {
  readonly demoFixturesEnabled: boolean;
  readonly isDevRuntime: boolean;
  readonly onEnableSampleFixtures: () => void;
  readonly onNavigate: (target: OperatorNavKey) => void;
  readonly idToken?: string | null;
  readonly initialTab?: ChannelSubTab;
  readonly tenantSlug?: string;
  readonly tenantDisplayNameFa?: string;
}) {
  const {
    demoFixturesEnabled,
    isDevRuntime,
    onEnableSampleFixtures,
    onNavigate,
    idToken,
    initialTab = 'widget',
    tenantSlug = 'arasb-diesel',
    tenantDisplayNameFa,
  } = props;

  const [activeTab, setActiveTab] = useState<ChannelSubTab>(initialTab);
  const [copiedPortalUrl, setCopiedPortalUrl] = useState<boolean>(false);

  const effectiveSlug = tenantSlug.trim() || 'arasb-diesel';
  const portalPath = `/portal/${effectiveSlug}/login`;
  const portalUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${portalPath}`
      : `https://radmux.app${portalPath}`;

  const handleCopyPortalLink = async () => {
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopiedPortalUrl(true);
      setTimeout(() => setCopiedPortalUrl(false), 2000);
    } catch {
      setCopiedPortalUrl(true);
    }
  };

  return (
    <div className="space-y-6" data-testid="channels-section">
      <PageHeader
        title="کانال‌های ارتباطی و نقاط تماس مشتری"
        subtitle={`مدیریت یکپارچه ویجت وب‌سایت، درگاه اختصاصی مشتریان و یکپارچه‌سازی‌های ${tenantDisplayNameFa || effectiveSlug}`}
        actions={
          <SegmentedControl
            ariaLabel="انتخاب کانال ارتباطی"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { id: 'widget', label: 'ویجت وب‌سایت' },
              { id: 'voice', label: 'پشتیبانی صوتی' },
              { id: 'customer_portal', label: 'درگاه مشتریان' },
              { id: 'integrations', label: 'یکپارچه‌سازی‌ها' },
            ]}
          />
        }
      />

      {/* Quick Channel Status Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {[
          {
            id: 'widget' as const,
            title: 'ویجت وب‌سایت',
            desc: 'اسکریپت نصب و دامنه‌های مجاز سرور',
            icon: Globe,
            status: 'فعال',
            tone: 'success' as const,
          },
          {
            id: 'voice' as const,
            title: 'تعامل صوتی هوشمند',
            desc: 'صدای زنده AudioWorklet / رله سرور',
            icon: PhoneCall,
            status: 'آماده بهره‌برداری',
            tone: 'brand' as const,
          },
          {
            id: 'customer_portal' as const,
            title: 'اپلیکیشن اختصاصی مشتری',
            desc: portalPath,
            icon: Sparkles,
            status: 'مستقل و فعال',
            tone: 'success' as const,
          },
          {
            id: 'integrations' as const,
            title: 'وب‌هوک‌ها و CRM',
            desc: 'اتصال امن API و رویدادها',
            icon: Plug,
            status: 'متصل',
            tone: 'brand' as const,
          },
        ].map((card) => {
          const Icon = card.icon;
          const selected = activeTab === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setActiveTab(card.id)}
              className={`text-right p-4 rounded-xl border transition-all cursor-pointer space-y-2 ${
                selected
                  ? 'bg-[#1D2128] border-[#3B82F6]/50'
                  : 'bg-[#171A20] border-white/[0.08] hover:bg-[#1D2128]/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <Icon className="w-4 h-4 text-[#60A5FA]" />
                <StatusDotText label={card.status} tone={card.tone} />
              </div>
              <div className="font-semibold text-[#F5F6F8]">{card.title}</div>
              <div className="text-[11px] text-[#737A87] truncate">{card.desc}</div>
            </button>
          );
        })}
      </div>

      {activeTab === 'widget' ? (
        <WebsiteWidgetSection
          demoFixturesEnabled={demoFixturesEnabled}
          isDevRuntime={isDevRuntime}
          idToken={idToken}
          tenantDisplayNameFa={tenantDisplayNameFa}
          tenantSlug={effectiveSlug}
        />
      ) : null}

      {activeTab === 'voice' ? (
        <VoiceWorkspaceSection
          demoFixturesEnabled={demoFixturesEnabled}
          isDevRuntime={isDevRuntime}
          onEnableSampleFixtures={onEnableSampleFixtures}
          onNavigate={onNavigate}
          idToken={idToken}
        />
      ) : null}

      {activeTab === 'customer_portal' ? (
        <SurfacePanel
          title="درگاه اختصاصی و دستیار هوشمند مشتریان (Customer Portal)"
          subtitle="آدرس ورود مستقل مشتریان جهت گفتگو با دستیار هوشمند، مکالمه صوتی و پیگیری تیکت‌ها"
        >
          <div className="space-y-4 text-xs">
            <p className="text-[#A2A7B2] leading-relaxed">
              مشتریان کسب‌وکار شما از طریق آدرس اختصاصی زیر وارد محیط مستقل دستیار هوشمند می‌شوند و بدون دسترسی به پنل مدیریت داخلی، با هوش مصنوعی مستند به اسناد شما گفتگو می‌کنند.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#101216] border border-white/[0.09]">
              <code dir="ltr" className="font-mono text-xs text-[#60A5FA]">
                {portalUrl}
              </code>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyPortalLink()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedPortalUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>کپی شد</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>کپی لینک ورود مشتریان</span>
                    </>
                  )}
                </button>
                <a
                  href={portalPath}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171A20] hover:bg-[#1D2128] border border-white/[0.10] text-[#F5F6F8] font-medium whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>مشاهده صفحه ورود مشتریان</span>
                </a>
              </div>
            </div>
          </div>
        </SurfacePanel>
      ) : null}

      {activeTab === 'integrations' ? <IntegrationsSection idToken={idToken} /> : null}
    </div>
  );
}
