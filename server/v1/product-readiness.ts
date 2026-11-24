/**
 * RADMUX V1 Product Health & Engineering Readiness Center Evaluator
 *
 * Computes an honest, evidence-backed readiness matrix across:
 *   - Application A: Business Admin & Operator Workspace (`business_admin`)
 *   - Application B: Customer Portal (`customer_portal`)
 *   - Shared Multi-Tenant Core, RAG, AI & Security (`shared_platform`)
 */

import type { ServerEnvironmentMap } from '../auth/firebase-admin.ts';
import type {
  V1CapabilityLayerState,
  V1ConversationRecord,
  V1KnowledgeDocumentRecord,
  V1ProductCapabilityEvidence,
  V1ProductCapabilityStatus,
  V1ProductHealthCapabilityItem,
  V1ProductHealthReadinessMatrix,
  V1TicketRecord,
  V1WidgetInstallationRecord,
} from './types.ts';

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
  readonly evidence: V1ProductCapabilityEvidence;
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
    evidence: input.evidence,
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
  const isLiveDb = runtimeMode === 'live_supabase' && hasSupabaseConfig;
  const dbLayer: V1CapabilityLayerState = isLiveDb ? 'PARTIAL' : 'SANDBOX_ONLY';
  const authLayer: V1CapabilityLayerState =
    hasFirebaseAdminConfig && hasSupabaseConfig && hasPublishableKey
      ? 'PARTIAL'
      : 'BLOCKED';
  const deployLayer: V1CapabilityLayerState = 'BLOCKED';

  const capabilities: V1ProductHealthCapabilityItem[] = [
    makeCapabilityItem({
      id: 'mod-auth-tenancy',
      domain: 'auth_tenancy',
      domainLabelFa: 'احراز هویت، مستأجر و RBAC',
      nameFa: 'احراز هویت Firebase + جدول عضویت Supabase + سیاست‌های RLS',
      nameEn: 'Firebase Auth + Supabase Memberships + 41-Table RLS',
      application: 'shared_platform',
      status:
        hasFirebaseAdminConfig && hasSupabaseConfig && hasPublishableKey
          ? 'PARTIAL'
          : 'BLOCKED',
      completionPercent: 0,
      summaryFa:
        'قراردادهای احراز هویت، عضویت و RBAC در کد موجود است؛ LIVE فقط پس از آزمون زنده Firebase JWT، عضویت واقعی، RLS و اثبات عدم fallback ثبت می‌شود.',
      verificationEvidence:
        'server/v1/auth-and-membership.test.ts + supabase/tests/0004_0008_least_privilege_test.sql (41 canonical public RLS tables)',
      missingDependency:
        hasFirebaseAdminConfig && hasSupabaseConfig && hasPublishableKey
          ? null
          : 'FIREBASE_PRIVATE_KEY / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_PUBLISHABLE_KEY در محیط اجرایی',
      nextActionFa:
        'اجرای آزمون زنده Firebase JWT با حساب‌های واقعی و تایید سیاست‌های RLS روی پروژه Supabase',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: hasFirebaseAdminConfig ? 'PARTIAL' : 'BLOCKED',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest:
          'server/v1/auth-and-membership.test.ts + server/v1/v1-release-workflows-and-security.test.ts',
        knownLimitationsFa: [
          'در محیط سندباکس محلی، ورود بدون کلید Firebase Admin زنده تنها در حالت توسعه مجاز است.',
        ],
        blockersFa:
          hasFirebaseAdminConfig && hasSupabaseConfig && hasPublishableKey
            ? ['نیاز به اجرای تایید زنده JWT و عضویت روی پروژه Supabase']
            : [
                'نبود متغیرهای FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY و SUPABASE_* در این محیط',
              ],
        relatedFiles: [
          'server/auth/firebase-admin.ts',
          'server/tenancy/resolve-tenant-context.ts',
          'server/v1/api-router.ts',
        ],
        relatedTests: [
          'server/v1/auth-and-membership.test.ts',
          'supabase/tests/0004_0008_least_privilege.test.ts',
        ],
      },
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
      nextActionFa:
        'تست آپلود و بازیابی فایل باینری روی باکت خصوصی Supabase Storage در محیط Staging',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: isLiveDb ? 'PARTIAL' : 'BLOCKED',
        providerStatus: hasLiveGeminiKey ? 'PARTIAL' : 'SANDBOX_ONLY',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest: 'server/v1/rag-files-and-ai.test.ts',
        knownLimitationsFa: [
          'بدون کلید زنده Gemini Embedding، جستجوی برداری محلی از امبدینگ قطعی (Deterministic Hash) استفاده می‌کند.',
        ],
        blockersFa: isLiveDb
          ? ['تایید زنده باکت خصوصی knowledge-documents روی Storage']
          : ['عدم اتصال به باکت خصوصی Supabase Storage و نبود GEMINI_API_KEY زنده'],
        relatedFiles: [
          'server/v1/knowledge-ingestion.ts',
          'server/v1/domain-repository.ts',
          'src/features/knowledge/KnowledgeBaseSection.tsx',
        ],
        relatedTests: [
          'server/v1/rag-files-and-ai.test.ts',
          'server/v1/v1-release-workflows-and-security.test.ts',
        ],
      },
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
      nextActionFa: 'پیکربندی GEMINI_API_KEY زنده در سرور و راستی‌آزمایی پاسخ‌های مستند',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: hasLiveGeminiKey ? 'PARTIAL' : 'BLOCKED',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest:
          'server/v1/rag-files-and-ai.test.ts + server/v1/v1-release-workflows-and-security.test.ts',
        knownLimitationsFa: [
          'در غیاب GEMINI_API_KEY زنده، پاسخ‌دهی از موتور قطعی مستند به پایگاه دانش انجام می‌شود.',
        ],
        blockersFa: hasLiveGeminiKey
          ? ['تایید زنده نرخ خطا و تاخیر Gemini API در Staging']
          : ['متغیر GEMINI_API_KEY در محیط سرور تنظیم نشده است'],
        relatedFiles: ['server/v1/ai-orchestrator.ts', 'server/v1/api-router.ts'],
        relatedTests: ['server/v1/rag-files-and-ai.test.ts'],
      },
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
      nextActionFa: 'تایید پایداری گفتگو و همگام‌سازی زنده پس از اتصال به پایگاه داده Supabase',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: 'NOT_APPLICABLE',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest: 'server/v1/workflows-a-to-h.test.ts (Workflow C)',
        knownLimitationsFa: [
          'همگام‌سازی زنده بین چند نمونه سرور به پل Distributed Realtime در Staging وابسته است.',
        ],
        blockersFa: isLiveDb ? [] : ['در حالت حافظه سندباکس محلی اجرا می‌شود (بدون PostgreSQL زنده)'],
        relatedFiles: [
          'src/features/conversations/ConversationsInboxSection.tsx',
          'server/v1/api-router.ts',
        ],
        relatedTests: ['server/v1/workflows-a-to-h.test.ts'],
      },
    }),
    makeCapabilityItem({
      id: 'mod-admin-crm',
      domain: 'admin_workspace',
      domainLabelFa: 'محیط کار اپراتور (App A)',
      nameFa: 'پرونده مشتریان (CRM 360)، حافظه مشتری و ورود/خروج CSV',
      nameEn: 'Customer 360 CRM, Customer Memory & CSV Import/Export',
      application: 'business_admin',
      status: runtimeMode === 'live_supabase' ? 'PARTIAL' : 'DEMO',
      completionPercent: 0,
      summaryFa:
        'ثبت و ویرایش پرونده مشتریان ناوگانی و نمایشگاهی، تگ‌گذاری، مرحله سرنخ فروش، حافظه ماندگار مشتری، ورود دسته‌ای CSV با پیش‌نمایش و خروجی CSV.',
      verificationEvidence:
        'GET/POST/PATCH /api/v1/customers + CSV import/export + server/v1/e2e-v1-workflow.test.ts',
      missingDependency: null,
      nextActionFa: 'تایید ماندگاری پرونده مشتریان روی PostgreSQL زنده در محیط Staging',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: 'NOT_APPLICABLE',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest: 'server/v1/e2e-v1-workflow.test.ts',
        knownLimitationsFa: [
          'ورود CSV به صورت ردیف‌به‌ردیف از طریق POST /api/v1/customers ذخیره می‌شود و برای فایل‌های بسیار حجیم (بیش از ۱۰۰۰ ردیف) صف پس‌زمینه ندارد.',
        ],
        blockersFa: isLiveDb ? [] : ['اجرا در حالت Sandbox Memory بدون اتصال زنده به Supabase'],
        relatedFiles: [
          'src/features/customers/CustomersCrmSection.tsx',
          'server/v1/domain-repository.ts',
        ],
        relatedTests: ['server/v1/e2e-v1-workflow.test.ts'],
      },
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
      nextActionFa: 'تایید زنده ایزولاسیون کامنت داخلی در محیط Staging',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: 'NOT_APPLICABLE',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest: 'server/v1/workflows-a-to-h.test.ts (Workflow D)',
        knownLimitationsFa: [
          'اعلان ایمیل یا پیامک خارجی برای نقض SLA به ارائه‌دهنده پیام‌رسانی خارجی متصل نیست.',
        ],
        blockersFa: isLiveDb ? [] : ['عدم اتصال به پایگاه داده Supabase زنده'],
        relatedFiles: [
          'src/features/tickets/TicketsManagementSection.tsx',
          'server/v1/product-readiness.ts',
        ],
        relatedTests: ['server/v1/workflows-a-to-h.test.ts'],
      },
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
      nextActionFa: 'آزمون بازگشت نسخه پرامپت روی جدول assistant_prompt_versions در Supabase',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: hasLiveGeminiKey ? 'PARTIAL' : 'SANDBOX_ONLY',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest: 'server/v1/workflows-a-to-h.test.ts (Workflow G)',
        knownLimitationsFa: [
          'تست زنده Playground در نبود GEMINI_API_KEY از موتور مستند قطعی پاسخ می‌دهد.',
        ],
        blockersFa: isLiveDb ? [] : ['عدم اتصال به Supabase زنده'],
        relatedFiles: [
          'src/features/assistant/AiAssistantSection.tsx',
          'server/v1/api-router.ts',
        ],
        relatedTests: ['server/v1/workflows-a-to-h.test.ts'],
      },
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
        'public/widget/radmux-loader.js + tests/fixtures/widget-external-host.html (dev-only) + /api/v1/public/widget/* + Workflow E',
      missingDependency: null,
      nextActionFa: 'تایید embed زنده روی دامنه واقعی در محیط Staging با TLS معتبر',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: 'VERIFIED',
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: hasLiveGeminiKey ? 'PARTIAL' : 'SANDBOX_ONLY',
        workerStatus: 'NOT_APPLICABLE',
        deploymentStatus: deployLayer,
        lastVerificationTest:
          'server/v1/workflows-a-to-h.test.ts (Workflow E) + Chromium /__dev__/widget-external-test.html (dev-only fixture)',
        knownLimitationsFa: [
          'تایید مرورگری فعلی روی localhost انجام شده و تست روی دامنه خارجی واقعی منوط به استقرار Staging است.',
        ],
        blockersFa: isLiveDb ? ['نبود دامنه Staging فعال'] : ['اجرا در حالت Sandbox محلی'],
        relatedFiles: [
          'public/widget/radmux-loader.js',
          'tests/fixtures/widget-external-host.html',
          'src/features/channels/ChannelsSection.tsx',
        ],
        relatedTests: [
          'server/v1/workflows-a-to-h.test.ts',
          'server/v1/v1-release-workflows-and-security.test.ts',
        ],
      },
    }),
    makeCapabilityItem({
      id: 'mod-customer-portal',
      domain: 'customer_portal',
      domainLabelFa: 'پرتال مشتریان (App B)',
      nameFa: 'پرتال اختصاصی مشتریان (خانه، پشتیبانی هوشمند، گفتگوها، تیکت‌ها، اعلان‌ها و حریم خصوصی)',
      nameEn: 'Customer Portal (Home, AI Support, Conversations, Tickets, Notifications, Profile)',
      application: 'customer_portal',
      status:
        hasFirebaseAdminConfig && hasSupabaseConfig && runtimeMode === 'live_supabase'
          ? 'PARTIAL'
          : 'BLOCKED',
      completionPercent: 0,
      summaryFa:
        'درگاه مستقل مشتری با طراحی روشن و متمایز از پنل ادمین، ایزولاسیون کامل مالکیت، پشتیبانی هوشمند، پیگیری تیکت، حذف خودکار یادداشت داخلی اپراتور و مدیریت رضایت‌نامه و حذف داده.',
      verificationEvidence:
        '/api/v1/portal/* endpoints + server/v1/workflows-a-to-h.test.ts (Workflows C, D, H)',
      missingDependency:
        hasFirebaseAdminConfig && hasSupabaseConfig
          ? null
          : 'پیکربندی زنده Firebase Auth و Supabase برای ورود مشتریان واقعی',
      nextActionFa: 'اجرای آزمون ورود واقعی مشتری با Firebase و لینک دعوت (Claim Token) در Staging',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: isLiveDb ? 'PARTIAL' : 'BLOCKED',
        providerStatus: hasFirebaseAdminConfig ? 'PARTIAL' : 'BLOCKED',
        workerStatus: 'PARTIAL',
        deploymentStatus: deployLayer,
        lastVerificationTest:
          'server/v1/workflows-a-to-h.test.ts + server/v1/privacy-deletion-worker.test.ts',
        knownLimitationsFa: [
          'کارگر زمان‌بندی‌شده پاک‌سازی حریم خصوصی (privacy-deletion-worker) نیازمند Cron خارجی در محیط استقرار است.',
        ],
        blockersFa:
          hasFirebaseAdminConfig && hasSupabaseConfig
            ? ['نیاز به تایید زنده در محیط Staging']
            : ['عدم وجود متغیرهای Firebase و Supabase در این محیط'],
        relatedFiles: [
          'src/features/customer-portal/CustomerPortalView.tsx',
          'src/features/customer-portal/CustomerHomePanel.tsx',
          'src/features/customer-portal/CustomerNotificationsPanel.tsx',
          'src/features/auth/CustomerLoginPage.tsx',
        ],
        relatedTests: [
          'server/v1/workflows-a-to-h.test.ts',
          'server/v1/privacy-deletion-worker.test.ts',
        ],
      },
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
        'نشست صوتی تحت وب، ضبط صوت مرورگر (Web Audio) و پردازش نوبت‌های صوتی با کلید یکتایی (Idempotency) و سهمیه اتمی فعال است؛ استریم دوطرفه WebSocket Gemini Live نیازمند سرور رله پایدار خارج از Serverless کوتاه‌مدت است.',
      verificationEvidence:
        'POST /api/v1/voice/sessions + POST /api/v1/portal/voice/sessions + voice-turn-idempotency tests',
      missingDependency:
        'سرور WebSocket دائمی یا توکن Ephemeral برای استریم صوتی دوطرفه Gemini Live و گیت‌وی تلفنی SIP/PSTN',
      nextActionFa:
        'راه‌اندازی Worker اختصاصی WebSocket برای انتقال جریان PCM دوطرفه Gemini Live',
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: dbLayer,
        authRlsStatus: authLayer,
        storageStatus: 'NOT_APPLICABLE',
        providerStatus: hasLiveGeminiKey ? 'PARTIAL' : 'BLOCKED',
        workerStatus: 'BLOCKED',
        deploymentStatus: deployLayer,
        lastVerificationTest:
          'server/v1/voice-turn-idempotency.test.ts + server/v1/voice-quota-atomicity.test.ts',
        knownLimitationsFa: [
          'استریم دوطرفه بلادرنگ WebSocket Gemini Live و تلفن SIP/PSTN پیاده‌سازی نشده و به صورت صادقانه غیرفعال/نیمه‌کامل گزارش می‌شود.',
        ],
        blockersFa: [
          'نبود سرور WebSocket دائمی برای رله صوتی دوطرفه Gemini Live',
          ...(hasLiveGeminiKey ? [] : ['نبود GEMINI_API_KEY زنده']),
        ],
        relatedFiles: [
          'src/features/customer-portal/CustomerLiveVoicePage.tsx',
          'server/v1/domain-repository.ts',
        ],
        relatedTests: [
          'server/v1/voice-turn-idempotency.test.ts',
          'server/v1/voice-quota-atomicity.test.ts',
        ],
      },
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
        'پوشش ۴۱ جدول عمومی با RLS اجباری، ۶ مهاجرت در انتظار اعمال روی پروژه Supabase (`elsnfkftiyxutdcsswee`)، و جداسازی اسکیمای `private` با مالکیت `postgres` و عدم افشا در PostgREST.',
      verificationEvidence:
        'docs/operations/MIGRATION_RECONCILIATION_MATRIX.md + docs/operations/CLOUD_READINESS_REPORT.md + supabase/tests/0004_0008_least_privilege.test.ts',
      missingDependency:
        runtimeMode === 'live_supabase' && hasSupabaseConfig
          ? null
          : 'اعمال ۶ مهاجرت در انتظار و تطبیق تاریخچه روی پروژه Supabase (elsnfkftiyxutdcsswee)',
      nextActionFa:
        'اجرای پروتکل تطبیق تاریخچه و اعمال ۶ مهاجرت پس از تهیه بکاپ کامل از پروژه Supabase',
      evidence: {
        uiStatus: 'NOT_APPLICABLE',
        apiStatus: 'VERIFIED',
        databaseStatus: isLiveDb ? 'PARTIAL' : 'BLOCKED',
        authRlsStatus: isLiveDb ? 'PARTIAL' : 'BLOCKED',
        storageStatus: isLiveDb ? 'PARTIAL' : 'BLOCKED',
        providerStatus: isLiveDb ? 'PARTIAL' : 'BLOCKED',
        workerStatus: 'PARTIAL',
        deploymentStatus: deployLayer,
        lastVerificationTest:
          'supabase/tests/0004_0008_least_privilege.test.ts + server/v1/webhook-delivery-worker.test.ts',
        knownLimitationsFa: [
          'جدول private.privacy_deletion_jobs در اسکیمای غیرعمومی private است؛ فعال‌سازی RLS بدون FORCE به عنوان لایه دفاع مضاعف پیشنهاد شده است.',
        ],
        blockersFa: [
          '۶ مهاجرت محلی (20261119030000 تا 20261120000000) هنوز روی Supabase Cloud اعمال و راستی‌آزمایی نشده‌اند',
          'عدم دسترسی محیط فعلی به اعتبارنامه‌های Supabase Cloud و PostgreSQL',
        ],
        relatedFiles: [
          'docs/operations/MIGRATION_RECONCILIATION_MATRIX.md',
          'docs/operations/CLOUD_READINESS_REPORT.md',
          'server/v1/privacy-deletion-worker.ts',
          'server/v1/webhook-delivery-worker.ts',
        ],
        relatedTests: [
          'supabase/tests/0004_0008_least_privilege.test.ts',
          'server/v1/privacy-deletion-worker.test.ts',
          'server/v1/webhook-delivery-worker.test.ts',
        ],
      },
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
      evidence: {
        uiStatus: 'VERIFIED',
        apiStatus: 'VERIFIED',
        databaseStatus: 'NOT_APPLICABLE',
        authRlsStatus: 'VERIFIED',
        storageStatus: 'NOT_APPLICABLE',
        providerStatus:
          env.RADMUX_REALTIME_TRANSPORT === 'supabase_broadcast' && hasSupabaseConfig
            ? 'PARTIAL'
            : 'SANDBOX_ONLY',
        workerStatus: 'BLOCKED',
        deploymentStatus: deployLayer,
        lastVerificationTest: 'server/v1/realtime-distributed.test.ts',
        knownLimitationsFa: [
          'پخش رویداد تک‌فرآیندی در حالت Serverless چندنمونه‌ای همگام‌سازی بین دو نمونه مستقل را تضمین نمی‌کند.',
        ],
        blockersFa: [
          'عدم اجرای آزمون دو نمونه مستقل روی Supabase Realtime Broadcast در محیط Staging',
        ],
        relatedFiles: ['server/v1/realtime-bus.ts', 'api/v1/events/stream.ts'],
        relatedTests: ['server/v1/realtime-distributed.test.ts'],
      },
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
