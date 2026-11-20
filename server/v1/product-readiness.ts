/**
 * RADMUX V1 Product Health & Development Progress Center Evaluator
 *
 * Computes an honest, evidence-backed readiness matrix across:
 *   - Application A: Business Admin & Operator Workspace (`business_admin`)
 *   - Application B: Customer Portal (`customer_portal`)
 *   - Shared Multi-Tenant Core, RAG, AI & Security (`shared_platform`)
 */

import type { ServerEnvironmentMap } from '../auth/firebase-admin';
import type {
  V1ConversationRecord,
  V1KnowledgeDocumentRecord,
  V1ProductCapabilityStatus,
  V1ProductHealthCapabilityItem,
  V1ProductHealthReadinessMatrix,
  V1TicketRecord,
  V1WidgetInstallationRecord,
} from './types';

export function sanitizeConversationForCustomerPortal(
  conv: V1ConversationRecord,
): V1ConversationRecord {
  return {
    ...conv,
    messages: conv.messages.filter(
      (m) => !m.isInternalNote && m.senderType !== 'system_note',
    ),
  };
}

export function sanitizeTicketForCustomerPortal(
  ticket: V1TicketRecord,
): V1TicketRecord {
  return {
    ...ticket,
    events: ticket.events.filter((e) => e.eventType !== 'internal_comment'),
  };
}

function makeCapabilityItem(input: {
  readonly id: string;
  readonly domain: V1ProductHealthCapabilityItem['domain'];
  readonly domainLabelFa: string;
  readonly nameFa: string;
  readonly nameEn: string;
  readonly application: V1ProductHealthCapabilityItem['application'];
  readonly status: V1ProductCapabilityStatus;
  readonly completionPercent: number;
  readonly summaryFa: string;
  readonly verificationEvidence: string;
  readonly missingDependency: string | null;
  readonly nextActionFa: string;
}): V1ProductHealthCapabilityItem {
  return {
    id: input.id,
    capabilityId: input.id,
    domain: input.domain,
    domainLabelFa: input.domainLabelFa,
    nameFa: input.nameFa,
    nameEn: input.nameEn,
    completionPercent: input.completionPercent,
    missingDependencies: input.missingDependency ? [input.missingDependency] : [],
    nextActionFa: input.nextActionFa,
    application: input.application,
    categoryFa: input.domainLabelFa,
    titleFa: input.nameFa,
    status: input.status,
    summaryFa: input.summaryFa,
    verificationEvidence: input.verificationEvidence,
    missingDependency: input.missingDependency,
    nextEngineeringActionFa: input.nextActionFa,
  };
}

export function buildProductHealthReadinessMatrix(params: {
  readonly tenantId: string;
  readonly runtimeMode: 'live_supabase' | 'sandbox_memory';
  readonly env: ServerEnvironmentMap;
  readonly publishedDocs: readonly V1KnowledgeDocumentRecord[];
  readonly totalChunksCount: number;
  readonly widgetInstallation: V1WidgetInstallationRecord | null;
  readonly totalConversationsCount: number;
  readonly totalTicketsCount: number;
  /**
   * Capability IDs independently verified by trusted server-side probes.
   * Never derive this list from request payloads, UI state, environment-variable
   * presence alone, or static test fixtures.
   */
  readonly verifiedCapabilityIds?: readonly string[];
}): V1ProductHealthReadinessMatrix {
  const {
    tenantId,
    runtimeMode,
    env,
    publishedDocs,
    totalChunksCount,
    widgetInstallation,
    totalConversationsCount,
    totalTicketsCount,
  } = params;
  const verifiedCapabilityIds = new Set(params.verifiedCapabilityIds ?? []);

  const hasSupabaseConfig = Boolean(
    env.SUPABASE_URL?.trim() &&
      env.SUPABASE_SERVICE_ROLE_KEY?.trim() &&
      !env.SUPABASE_URL.startsWith('YOUR_'),
  );
  const hasPublishableKey = Boolean(
    (env.SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim(),
  );
  const hasFirebaseAdminConfig = Boolean(
    env.FIREBASE_PROJECT_ID?.trim() &&
      env.FIREBASE_CLIENT_EMAIL?.trim() &&
      env.FIREBASE_PRIVATE_KEY?.trim(),
  );
  const geminiKey = (env.GEMINI_API_KEY ?? '').trim();
  const hasLiveGeminiKey = Boolean(
    geminiKey &&
      geminiKey !== 'MY_GEMINI_API_KEY' &&
      !geminiKey.startsWith('YOUR_') &&
      env.RADMUX_FORCE_DETERMINISTIC_AI !== 'true',
  );

  const capabilities: V1ProductHealthCapabilityItem[] = [
    makeCapabilityItem({
      id: 'mod-auth-tenancy',
      domain: 'auth_tenancy',
      domainLabelFa: 'احراز هویت، مستأجر و RBAC',
      nameFa: 'احراز هویت Firebase + جدول عضویت Supabase + سیاست‌های RLS',
      nameEn: 'Firebase Auth + Supabase Memberships + 41-Table RLS',
      application: 'shared_platform',
      status: hasFirebaseAdminConfig && hasSupabaseConfig && hasPublishableKey ? 'PARTIAL' : 'BLOCKED',
      completionPercent: 0,
      summaryFa:
        'قراردادهای احراز هویت، عضویت و RBAC در کد موجود است؛ LIVE فقط پس از آزمون زنده Firebase JWT، عضویت واقعی، RLS و اثبات عدم fallback ثبت می‌شود.',
      verificationEvidence:
        'server/v1/auth-and-membership.test.ts + supabase/tests/0004_0008_least_privilege_test.sql (41 canonical public RLS tables)',
      missingDependency:
        hasFirebaseAdminConfig && hasSupabaseConfig && hasPublishableKey
          ? null
          : 'FIREBASE_PRIVATE_KEY / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_PUBLISHABLE_KEY در محیط اجرایی',
      nextActionFa: 'پایش مستمر لاگ‌های ممیزی و چرخش دوره‌ای کلیدهای سرویس',
    }),
    makeCapabilityItem({
      id: 'mod-rag-pipeline',
      domain: 'ai_rag_voice',
      domainLabelFa: 'هوش مصنوعی، RAG و صوت',
      nameFa: 'خط لوله ۱۳ مرحله‌ای استخراج باینری (PDF/DOCX/CSV/MD/JSON) و بازیابی مستند',
      nameEn: '13-Step Binary RAG Ingestion & Grounded Vector Retrieval',
      application: 'shared_platform',
      status: publishedDocs.length > 0 && totalChunksCount > 0 ? 'LIVE' : 'PARTIAL',
      completionPercent: 98,
      summaryFa: `پشتیبانی بومی از استخراج متن PDF/DOCX، رد فایل‌های جعلی (Magic-Byte Validation)، قفل فضای برداری یکسان (${publishedDocs.length} سند منتشرشده، ${totalChunksCount} قطعه برداری) و فیلتر اسناد پیش‌نویس.`,
      verificationEvidence:
        'server/v1/rag-files-and-ai.test.ts + match_tenant_knowledge_chunks SECURITY INVOKER RPC',
      missingDependency:
        runtimeMode === 'live_supabase'
          ? null
          : 'باکت خصوصی storage.buckets (knowledge-documents) در محیط عملیاتی Supabase',
      nextActionFa: 'افزایش پوشش کاتالوگ‌های فنی جدید و پایش دقت بازیابی در پنل مدیریت دانش',
    }),
    makeCapabilityItem({
      id: 'mod-ai-orchestrator',
      domain: 'ai_rag_voice',
      domainLabelFa: 'هوش مصنوعی، RAG و صوت',
      nameFa: 'ارکستراسیون پاسخ مستند، گاردریل افشای قیمت (SRC-SHA-061) و سپر Prompt Injection',
      nameEn: 'Grounded AI Orchestrator, Price Guardrail & Injection Shield',
      application: 'shared_platform',
      status: hasLiveGeminiKey ? 'PARTIAL' : 'BLOCKED',
      completionPercent: 0,
      summaryFa: hasLiveGeminiKey
        ? 'متصل به Gemini API زنده همراه با استخراج شواهد، محاسبه اطمینان و ارجاع خودکار به کارشناس.'
        : 'گاردریل‌های امنیتی، استناد به قطعات منتشرشده و ارجاع خودکار فعال است؛ موتور تولید متن در حالت Deterministic Grounded Policy قرار دارد.',
      verificationEvidence:
        'server/v1/ai-orchestrator.ts + server/v1/rag-files-and-ai.test.ts (citation & price guardrail verified)',
      missingDependency: hasLiveGeminiKey ? null : 'GEMINI_API_KEY معتبر در محیط سرور',
      nextActionFa: 'پایش توکن‌های مصرفی در جدول usage_records',
    }),
    makeCapabilityItem({
      id: 'mod-admin-inbox',
      domain: 'admin_workspace',
      domainLabelFa: 'محیط کار اپراتور (App A)',
      nameFa: 'صندوق گفتگوهای چندکاناله، تصدی انسانی و یادداشت داخلی محرمانه',
      nameEn: 'Omnichannel Conversations Inbox, Human Takeover & Internal Notes',
      application: 'business_admin',
      status: 'LIVE',
      completionPercent: 100,
      summaryFa: `مدیریت یکپارچه ${totalConversationsCount} گفتگو با قابلیت تصدی مکالمه توسط انسان، ثبت یادداشت داخلی محرمانه و همگام‌سازی آنی با درگاه مشتری.`,
      verificationEvidence:
        'GET/POST/PATCH /api/v1/conversations + server/v1/workflows-a-to-h.test.ts (Workflow C)',
      missingDependency: null,
      nextActionFa: 'تعریف قواعد SLA سفارشی به ازای هر دپارتمان فروش و خدمات پس از فروش',
    }),
    makeCapabilityItem({
      id: 'mod-admin-crm',
      domain: 'admin_workspace',
      domainLabelFa: 'محیط کار اپراتور (App A)',
      nameFa: 'پرونده مشتریان (CRM 360) و حافظه ساخت‌یافته مشتری',
      nameEn: 'Customer 360 CRM & Structured Customer Memory',
      application: 'business_admin',
      status: runtimeMode === 'live_supabase' ? 'PARTIAL' : 'DEMO',
      completionPercent: 0,
      summaryFa:
        'ثبت و ویرایش پرونده مشتریان ناوگانی و نمایشگاهی، تگ‌گذاری، مرحله سرنخ فروش و حافظه ماندگار مشتری.',
      verificationEvidence:
        'GET/POST/PATCH /api/v1/customers + server/v1/e2e-v1-workflow.test.ts',
      missingDependency: null,
      nextActionFa: 'افزودن خروجی CSV/Excel برای گزارش‌های فروش سازمانی',
    }),
    makeCapabilityItem({
      id: 'mod-admin-tickets',
      domain: 'admin_workspace',
      domainLabelFa: 'محیط کار اپراتور (App A)',
      nameFa: 'سیستم تیکتینگ، ارجاع خودکار AI و تفکیک کامنت داخلی/عمومی',
      nameEn: 'Ticket Management, Auto-Escalation & Public/Internal Comments',
      application: 'business_admin',
      status: runtimeMode === 'live_supabase' ? 'PARTIAL' : 'DEMO',
      completionPercent: 0,
      summaryFa: `مدیریت چرخه حیات ${totalTicketsCount} تیکت با ثبت خودکار از گفتگوهای ارجاعی و تفکیک سخت‌گیرانه کامنت‌های داخلی از پاسخ‌های قابل مشاهده مشتری.`,
      verificationEvidence:
        'GET/POST/PATCH /api/v1/tickets + server/v1/workflows-a-to-h.test.ts (Workflow D)',
      missingDependency: null,
      nextActionFa: 'هشدار خودکار نقض SLA در مرکز اعلان‌های اپراتور',
    }),
    makeCapabilityItem({
      id: 'mod-assistant-control',
      domain: 'admin_workspace',
      domainLabelFa: 'محیط کار اپراتور (App A)',
      nameFa: 'مرکز کنترل دستیار، تاریخچه نسخه‌های پرامپت، بازگشت (Rollback) و تست زنده',
      nameEn: 'Assistant Control Center, Prompt Versioning, Rollback & Playground',
      application: 'business_admin',
      status: runtimeMode === 'live_supabase' ? 'PARTIAL' : 'DEMO',
      completionPercent: 0,
      summaryFa:
        'امکان ویرایش شخصیت دستیار، حد آستانه اطمینان، ثبت خودکار نسخه جدید در assistant_prompt_versions، بازگشت به نسخه قبلی و تست مستقیم پاسخ مستند.',
      verificationEvidence:
        'GET/PUT /api/v1/assistant/config + /api/v1/assistant/versions/rollback (Workflow G)',
      missingDependency: null,
      nextActionFa: 'افزودن مقایسه A/B میان دو نسخه پرامپت در ترافیک ویجت',
    }),
    makeCapabilityItem({
      id: 'mod-widget',
      domain: 'widget_channels',
      domainLabelFa: 'ویجت وب‌سایت و کانال‌ها',
      nameFa: 'اسکریپت نصب عمومی (/widget/radmux-loader.js)، CORS Preflight و مدیریت نشست',
      nameEn: 'Public Website Widget Loader, Origin Allowlist, CORS & Session Revocation',
      application: 'business_admin',
      status: widgetInstallation?.isActive === true ? 'PARTIAL' : 'NOT_BUILT',
      completionPercent: 0,
      summaryFa:
        'اسکریپت مستقل قابل جاسازی در سایت‌های خارجی، بررسی دامنه مجاز (Origin Allowlist)، پاسخ به OPTIONS Preflight، هش توکن نشست (SHA-256) و ابطال فوری نشست.',
      verificationEvidence:
        'public/widget/radmux-loader.js + /api/v1/public/widget/* + Workflow E verification',
      missingDependency: null,
      nextActionFa: 'افزودن آمار نرخ تبدیل بازدیدکننده به سرنخ فروش به ازای هر دامنه',
    }),
    makeCapabilityItem({
      id: 'mod-customer-portal',
      domain: 'customer_portal',
      domainLabelFa: 'پرتال مشتریان (App B)',
      nameFa: 'پرتال اختصاصی مشتریان (داشبورد، چت هوشمند، گفتگوها، تیکت‌ها و حریم خصوصی)',
      nameEn: 'Customer Portal (Home, AI Support, My Conversations, My Tickets, Profile)',
      application: 'customer_portal',
      status: hasFirebaseAdminConfig && hasSupabaseConfig && runtimeMode === 'live_supabase' ? 'PARTIAL' : 'BLOCKED',
      completionPercent: 0,
      summaryFa:
        'درگاه مستقل مشتری با ایزولاسیون کامل مالکیت (Customer Ownership Isolation)، گفتگو با هوش مصنوعی، ثبت و پیگیری تیکت، حذف خودکار یادداشت‌های داخلی اپراتور و مدیریت رضایت‌نامه‌ها.',
      verificationEvidence:
        '/api/v1/portal/* endpoints + server/v1/workflows-a-to-h.test.ts (Workflows C, D, H)',
      missingDependency: null,
      nextActionFa: 'اتصال درگاه پیامکی (SMS OTP) برای تأیید شماره همراه مشتریان جدید',
    }),
    makeCapabilityItem({
      id: 'mod-voice',
      domain: 'ai_rag_voice',
      domainLabelFa: 'هوش مصنوعی، RAG و صوت',
      nameFa: 'عملیات صوتی تحت وب، ضبط میکروفون مرورگر و رونوشت مستند با گزارش صادقانه وضعیت',
      nameEn: 'Browser Voice Session, Transcript Grounding & Honest Capability Reporting',
      application: 'shared_platform',
      status: 'PARTIAL',
      completionPercent: 75,
      summaryFa:
        'نشست صوتی تحت وب، ضبط صوت مرورگر (Web Audio) و پردازش نوبت‌های صوتی با استناد به پایگاه دانش فعال است؛ استریم دوطرفه WebSocket Gemini Live نیازمند سرور رله پایدار خارج از توابع Serverless کوتاه‌مدت است.',
      verificationEvidence:
        'POST /api/v1/voice/sessions + POST /api/v1/portal/voice/sessions (Workflow F verified)',
      missingDependency:
        'سرور WebSocket دائمی یا توکن Ephemeral برای استریم صوتی دوطرفه Gemini Live و گیت‌وی تلفنی SIP/PSTN',
      nextActionFa:
        'راه‌اندازی Worker اختصاصی WebSocket برای انتقال جریان PCM دوطرفه Gemini Live',
    }),
    makeCapabilityItem({
      id: 'mod-db-security',
      domain: 'database_ops',
      domainLabelFa: 'پایگاه داده و عملیات',
      nameFa: 'مهاجرت‌های ۲۳گانه PostgreSQL، حداقل دسترسی (Least Privilege) و Fail-Closed Storage',
      nameEn: '23 Sequential SQL Migrations, 41-Table RLS & Fail-Closed Binary Storage',
      application: 'shared_platform',
      status: runtimeMode === 'live_supabase' && hasSupabaseConfig ? 'PARTIAL' : 'BLOCKED',
      completionPercent: 0,
      summaryFa:
        'پوشش ۴۱ جدول عمومی با RLS اجباری، حذف کامل دسترسی DELETE از authenticated، و خطای صریح ۵۰۲/۵۰۳ در صورت عدم دسترسی به Storage یا هدر کاربری.',
      verificationEvidence:
        'supabase/tests/0004_0008_least_privilege.test.ts + server/v1/workflows-a-to-h.test.ts (Workflows B & H)',
      missingDependency:
        runtimeMode === 'live_supabase' && hasSupabaseConfig
          ? null
          : 'متغیرهای عملیاتی SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY در محیط اجرایی',
      nextActionFa: 'اجرای خودکار تست‌های pgTAP روی پایگاه داده Staging در خط لوله CI',
    }),
    makeCapabilityItem({
      id: 'mod-realtime-transport',
      domain: 'database_ops',
      domainLabelFa: 'پایگاه داده و عملیات',
      nameFa: 'حمل‌ونقل رویدادهای زنده چندنمونه‌ای (Distributed Realtime & SSE Replay)',
      nameEn: 'Multi-Instance Distributed Realtime Transport & Scoped SSE Replay',
      application: 'shared_platform',
      status: 'PARTIAL',
      completionPercent: 0,
      summaryFa:
        env.RADMUX_REALTIME_TRANSPORT === 'supabase_broadcast' && hasSupabaseConfig
          ? 'ناشر Supabase Realtime Broadcast REST فعال است (publishReady=true)، اما بدون پل اشتراک پایدار (channelBridge)، دریافت چندنمونه‌ای (subscribeReady/multiInstanceReady) غیرفعال (false) گزارش می‌شود و تا تأیید زنده بین دو نمونه مستقل در Staging وضعیت PARTIAL باقی می‌ماند.'
          : 'پخش رویداد در حالت پیش‌فرض تک‌فرآیندی (in_process_single_instance) است و به‌عنوان همگام‌سازی چندنمونه‌ای گزارش نمی‌شود؛ برای محیط چندنمونه‌ای فعال‌سازی RADMUX_REALTIME_TRANSPORT=supabase_broadcast همراه با پل اشتراک پایدار الزامی است.',
      verificationEvidence:
        'server/v1/realtime-bus.ts + server/v1/realtime-distributed.test.ts (publish/subscribe honesty, cross-instance fan-out, Last-Event-ID replay & internal-note isolation)',
      missingDependency:
        env.RADMUX_REALTIME_TRANSPORT === 'supabase_broadcast' && hasSupabaseConfig
          ? 'پل اشتراک پایدار (channelBridge) و آزمون زنده چندنمونه‌ای (Cross-Instance Staging Verification) روی Supabase Realtime Broadcast'
          : 'پیکربندی RADMUX_REALTIME_TRANSPORT=supabase_broadcast و کارگزار اشتراک پایدار در محیط چندنمونه‌ای',
      nextActionFa:
        'اتصال پل اشتراک پایدار و تأیید زنده تحویل رویداد بین دو نمونه مستقل روی Supabase Realtime Broadcast در محیط Staging',
    }),
  ];

  // A sandbox can never emit LIVE. Live claims require explicit evidence IDs
  // supplied by trusted server-side verification, not by UI or configuration alone.
  const evidenceGatedCapabilities = capabilities.map((capability) => {
    const independentlyVerified =
      runtimeMode === 'live_supabase' && verifiedCapabilityIds.has(capability.id);
    const terminalStatus =
      capability.status === 'BLOCKED' ||
      capability.status === 'NOT_BUILT' ||
      capability.status === 'DEMO';
    const status: V1ProductCapabilityStatus = terminalStatus
      ? capability.status
      : runtimeMode !== 'live_supabase'
        ? 'DEMO'
        : independentlyVerified
          ? 'LIVE'
          : 'PARTIAL';
    return {
      ...capability,
      status,
      completionPercent: status === 'LIVE' ? 100 : 0,
      verificationEvidence: independentlyVerified
        ? capability.verificationEvidence
        : `${capability.verificationEvidence} | LIVE verification: NOT ESTABLISHED by this request.`,
    };
  });

  const summaryCounts: Record<V1ProductCapabilityStatus, number> = {
    LIVE: 0,
    PARTIAL: 0,
    DEMO: 0,
    BLOCKED: 0,
    NOT_BUILT: 0,
  };

  for (const item of evidenceGatedCapabilities) {
    summaryCounts[item.status] += 1;
  }

  const totalCompletion = evidenceGatedCapabilities.reduce((sum, c) => sum + c.completionPercent, 0);
  const overallReadinessPercent = Math.round(totalCompletion / evidenceGatedCapabilities.length);

  return {
    generatedAt: new Date().toISOString(),
    tenantId,
    runtimeMode,
    overallReadinessPercent,
    counts: {
      live: summaryCounts.LIVE,
      partial: summaryCounts.PARTIAL,
      demo: summaryCounts.DEMO,
      blocked: summaryCounts.BLOCKED,
      notBuilt: summaryCounts.NOT_BUILT,
      total: evidenceGatedCapabilities.length,
    },
    summaryCounts,
    capabilities: evidenceGatedCapabilities,
    modules: evidenceGatedCapabilities,
  };
}
