/**
 * RADMUX V1 Operational Domain Repository
 *
 * Enforces:
 *  - Strict multi-tenant isolation (`tenantId` boundary on every operation)
 *  - Role & Permission authorization (`PermissionKey` checks)
 *  - Full persistence for CRM, Conversations, Tickets, Knowledge/RAG, AI Runs,
 *    Website Widget, Voice Sessions, Team Memberships, and Workspace Settings.
 */

import { CANONICAL_PERMISSION_KEYS } from '../types/foundation';
import { executeAiOrchestrationTurn, type OrchestrateAiTurnOutput } from './ai-orchestrator';
import {
  computeDeterministicVector64,
  computeSha256Hex,
  normalizePersianKnowledgeText,
  retrieveTenantGroundedChunks,
  runDocumentIngestionPipeline,
  type DocumentIngestionInput,
  type DocumentIngestionResult,
  type RetrievedChunkMatch,
} from './rag-pipeline';
import type {
  CustomerLeadStage,
  CustomerSegment,
  PermissionKey,
  SystemRoleName,
  V1AiRunRecord,
  V1AssistantConfigRecord,
  V1CallerContext,
  V1ConversationChannel,
  V1ConversationRecord,
  V1ConversationStatus,
  V1CustomerMemoryRecord,
  V1CustomerRecord,
  V1DashboardMetricsSnapshot,
  V1KnowledgeChunkRecord,
  V1KnowledgeDocumentRecord,
  V1MessageRecord,
  V1Priority,
  V1TeamMemberRecord,
  V1TicketCategory,
  V1TicketEventRecord,
  V1TicketRecord,
  V1TicketStatus,
  V1VoiceSessionRecord,
  V1VoiceTurnEntry,
  V1WidgetInstallationRecord,
  V1WidgetSessionRecord,
  V1WorkspaceSettingsRecord,
} from './types';

export class V1AuthError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;

  constructor(statusCode: number, errorCode: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

export const ROLE_PERMISSION_MATRIX: Readonly<Record<SystemRoleName, readonly PermissionKey[]>> = {
  tenant_owner: CANONICAL_PERMISSION_KEYS,
  tenant_admin: [
    'tenant.read',
    'tenant.settings.manage',
    'memberships.read',
    'memberships.manage',
    'roles.read',
    'audit_logs.read',
    'events.read',
    'events.write',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  operations_manager: [
    'tenant.read',
    'memberships.read',
    'audit_logs.read',
    'events.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
  ],
  support_agent: [
    'tenant.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
  ],
  sales_agent: [
    'tenant.read',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
  ],
  marketer: ['tenant.read', 'knowledge.read', 'events.read'],
  viewer: ['tenant.read', 'conversations.read', 'tickets.read', 'knowledge.read'],
};

export function assertTenantBoundary(caller: V1CallerContext, targetTenantId: string): void {
  if (!caller || !caller.tenantId) {
    throw new V1AuthError(401, 'UNAUTHENTICATED', 'نشست کاربری معتبر یافت نشد.');
  }
  if (caller.tenantId !== targetTenantId) {
    throw new V1AuthError(
      403,
      'CROSS_TENANT_ACCESS_DENIED',
      'دسترسی به داده‌های مستأجر دیگر مجاز نیست (نقض مرز ایزولاسیون چندمستأجری).',
    );
  }
}

export function assertCallerPermission(
  caller: V1CallerContext,
  requiredPermission: PermissionKey,
  targetTenantId?: string,
): void {
  if (targetTenantId) {
    assertTenantBoundary(caller, targetTenantId);
  }
  if (!caller.permissions.includes(requiredPermission)) {
    throw new V1AuthError(
      403,
      'INSUFFICIENT_PERMISSION',
      `نقش کاربری شما (${caller.roleName}) مجوز «${requiredPermission}» را برای انجام این عملیات ندارد.`,
    );
  }
}

export const DEFAULT_SANDBOX_TENANT_ID = 'tenant-arasb-001';

export class InMemoryV1DomainRepository {
  private readonly customers = new Map<string, V1CustomerRecord>();
  private readonly customerMemories = new Map<string, V1CustomerMemoryRecord>();
  private readonly conversations = new Map<string, V1ConversationRecord>();
  private readonly tickets = new Map<string, V1TicketRecord>();
  private readonly documents = new Map<string, V1KnowledgeDocumentRecord>();
  private readonly chunks = new Map<string, V1KnowledgeChunkRecord>();
  private readonly assistantConfigs = new Map<string, V1AssistantConfigRecord>();
  private readonly aiRuns = new Map<string, V1AiRunRecord>();
  private readonly widgetInstallations = new Map<string, V1WidgetInstallationRecord>();
  private readonly widgetSessions = new Map<string, V1WidgetSessionRecord>();
  private readonly voiceSessions = new Map<string, V1VoiceSessionRecord>();
  private readonly teamMembers = new Map<string, V1TeamMemberRecord>();
  private readonly workspaceSettings = new Map<string, V1WorkspaceSettingsRecord>();
  private readonly seededTenants = new Set<string>();

  constructor(seedDefaultTenant = true) {
    if (seedDefaultTenant) {
      this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);
    }
  }

  public ensureTenantSeeded(tenantId: string): void {
    if (this.seededTenants.has(tenantId)) return;
    this.seededTenants.add(tenantId);

    // Only seed rich ARASB DIESEL operational fixtures for the default workspace tenant
    if (tenantId !== DEFAULT_SANDBOX_TENANT_ID) {
      this.assistantConfigs.set(tenantId, {
        tenantId,
        assistantName: 'دستیار هوشمند سازمانی',
        personaInstructions: 'پاسخگوی رسمی و مستند به اسناد منتشرشده کسب‌وکار.',
        tone: 'formal_technical',
        primaryLanguage: 'fa-IR',
        textModel: 'gemini-4-hydrogen',
        embeddingModel: 'gemini-embedding-2',
        voiceModel: 'gemini-3.8-live',
        confidenceThreshold: 0.75,
        strictGroundingOnly: true,
        priceDisclosureGuardrail: true,
        promptInjectionShield: true,
        autoCreateTicketOnHandoff: true,
        fallbackMessage: 'برای بررسی دقیق‌تر، گفتگو به کارشناس انسانی ارجاع شد.',
        escalationTriggers: ['درخواست اپراتور انسانی', 'شکایت رسمی'],
        updatedAt: '2026-11-15T09:00:00Z',
      });
      this.widgetInstallations.set(tenantId, {
        id: `wdg-inst-${tenantId}`,
        tenantId,
        publicWidgetKey: `wdg_${tenantId.replace(/[^a-zA-Z0-9]/g, '_')}_v1`,
        widgetTitle: 'پشتیبانی آنلاین و مشاوره',
        welcomeMessage: 'سلام! چطور می‌توانم به شما کمک کنم؟',
        primaryColor: '#0F172A',
        accentColor: '#0284C7',
        position: 'bottom-left',
        allowedDomains: ['localhost', '127.0.0.1'],
        enableVoiceBeta: true,
        enableProactiveGreeting: true,
        rateLimitPerMinute: 20,
        isActive: true,
        updatedAt: '2026-11-15T09:00:00Z',
      });
      this.workspaceSettings.set(tenantId, {
        tenantId,
        tenantSlug: tenantId,
        displayNameFa: `محیط کاری (${tenantId})`,
        legalNameFa: `شرکت تجاری (${tenantId})`,
        supportPhone: '021-41482000',
        supportEmail: 'support@example.ir',
        workingHoursFa: 'شنبه تا چهارشنبه ۰۸:۳۰ تا ۱۷:۰۰',
        primaryDomain: 'localhost',
        updatedAt: '2026-11-15T09:00:00Z',
      });
      return;
    }

    // Seed ARASB DIESEL Knowledge Base Documents + Vector Chunks
    const seedDocs: {
      id: string;
      code: string;
      title: string;
      category: V1KnowledgeDocumentRecord['category'];
      fileType: V1KnowledgeDocumentRecord['fileType'];
      version: string;
      status: V1KnowledgeDocumentRecord['status'];
      approvalState: V1KnowledgeDocumentRecord['approvalState'];
      summary: string;
      authoritativeFor: string[];
      content: string;
    }[] = [
      {
        id: 'doc-arasb-veh-11',
        code: 'ARASB-VEH-v1.1',
        title: 'کاتالوگ جامع خودروهای تجاری و کشنده‌های ارس خودرو دیزل (آراسپ دیزل)',
        category: 'vehicle_catalog',
        fileType: 'CSV',
        version: '1.1',
        status: 'published',
        approvalState: 'published',
        summary: 'مشخصات فنی کشنده‌های شاکمن X5000 (۵۲۰ اسب بخار)، کامیون باری L3000 و کامیونت ۶ تن شکموتو.',
        authoritativeFor: ['مشخصات فنی کشنده X5000', 'کامیون باری L3000', 'کامیونت ۶ تن شکموتو'],
        content: [
          '# کشنده شاکمن X5000 (SHACMAN X5000 520HP)',
          'کشنده شاکمن X5000 مجهز به پیشرانه کامینز ۱۳ لیتری (Cummins ISM13) با قدرت ۵۲۰ اسب بخار و استاندارد آلایندگی یورو ۵ (EGR+SCR) است. گیربکس اتوماتیک ۱۲ سرعته Fast Gear با ریتاردر هیدرولیکی ۵ مرحله‌ای Voith، دو تخت خواب، بخاری درجا، کولر درجا و سیستم ترمز اضطراری هوشمند AEBS و رادار خط‌خوان LDWS از تجهیزات استاندارد این کشنده در ارس خودرو دیزل است.',
          '# کامیون باری شاکمن L3000 (SHACMAN L3000 19 Ton)',
          'کامیون باری ۱۹ تن شاکمن L3000 مناسب حمل بار بین‌شهری و پخش سراسری، مجهز به موتور کامینز ۶ سیلندر خطی با توان ۲۷۰ اسب بخار و گیربکس ۸ سرعته دستی سنکرونیزه Fast است.',
          '# کامیونت ۶ تن شکموتو (SHACMOTO 6 Ton)',
          'کامیونت ۶ تن شکموتو دارای موتور کامینز ۳.۸ لیتری ۱۵۴ اسب بخار، ترمز بادی دو مداره مجهز به ABS+EBD و شاسی تقویت‌شده برای کاربری‌های مسقف، یخچال‌دار و باری فلزی است.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-pol-price-11',
        code: 'ARASB-POL-PRICE-v1.1',
        title: 'سیاست افشای قیمت، پیش‌فاکتور و مدیریت ابهامات قیمتی (Price Disclosure Policy)',
        category: 'price_policy',
        fileType: 'MD',
        version: '1.1',
        status: 'published',
        approvalState: 'published',
        summary: 'قواعد سخت‌گیرانه عدم اعلام قیمت بدون منبع معتبر و ارجاع اجباری پرونده‌های مبهم مانند SRC-SHA-061.',
        authoritativeFor: ['قیمت محصولات', 'شرایط لیزینگ', 'پرونده ابهام قیمت SRC-SHA-061'],
        content: [
          '# سیاست افشای قیمت و صدور پیش‌فاکتور ارس خودرو دیزل (ARASB-POL-PRICE-v1.1)',
          '۱. دستیار هوشمند تنها مجاز به اعلام قیمت‌های مصوبی است که در آخرین بخشنامهٔ رسمی فروش ثبت شده باشند.',
          '۲. پروندهٔ ابهام قیمت SRC-SHA-061: در منبع وب‌سایت برای کامیونت ۶ تن شکموتو میان عدد ۵,۰۰۰,۰۰۰,۰۰۰ تومان و متن «چهار میلیارد و پانصد میلیون تومان» تضاد عددی وجود دارد. اعلام قیمت قطعی برای کامیونت ۶ تن شکموتو توسط هوش مصنوعی اکیداً ممنوع است و باید فوراً به کارشناس فروش انسانی ارجاع شود.',
          '۳. پیش‌فاکتور رسمی تنها پس از استعلام کد ملی/شناسه ملی در سامانه CRM و تأیید واحد مالی صادر می‌گردد و اعتبار پیش‌فاکتورهای فروش نقدی ۴۸ ساعت کاری است.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-camp-11',
        code: 'ARASB-CAMP-v1.1',
        title: 'کمپین‌های فروش نقدی و اقساطی لیزینگ ارس خودرو دیزل',
        category: 'sales_campaign',
        fileType: 'CSV',
        version: '1.1',
        status: 'published',
        approvalState: 'published',
        summary: 'شرایط فروش لیزینگ کشنده X5000 با پیش‌پرداخت ۵۰ درصد و بازپرداخت ۳۶ ماهه و تحویل ۳۰ روز کاری.',
        authoritativeFor: ['شرایط فروش اقساطی X5000', 'لیزینگ بانکی', 'زمان تحویل کشنده'],
        content: [
          '# شرایط فروش اقساطی و لیزینگ کشنده شاکمن X5000 (ARASB-CAMP-v1.1)',
          'در طرح فروش لیزینگ پاییز ارس خودرو دیزل، کشنده شاکمن X5000 با پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام، ۱۰ درصد زمان تحویل و الباقی در قالب تسهیلات لیزینگ ۳۶ ماهه عرضه می‌شود.',
          'موعد تحویل در طرح نقدی ۳۰ روز کاری و در طرح لیزینگ ۴۵ روز کاری پس از تکمیل پرونده و تأیید ضامن بانکی است. سند خودرو تا پایان تسویه اقساط در رهن شرکت لیزینگ باقی می‌ماند.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-war-10',
        code: 'ARASB-WAR-v1.0',
        title: 'ضوابط گارانتی، سرویس اولیه و تأمین قطعات یدکی (ARASB-PARTS-v1.1)',
        category: 'warranty_terms',
        fileType: 'MD',
        version: '1.0',
        status: 'published',
        approvalState: 'published',
        summary: 'گارانتی ۲ سال یا ۲۰۰ هزار کیلومتر کشنده‌های شاکمن و الزام سرویس اولیه در ۵۰۰۰ کیلومتر.',
        authoritativeFor: ['گارانتی شاکمن', 'سرویس اولیه ۵۰۰۰ کیلومتر', 'قطعات یدکی و فیلتر واکس'],
        content: [
          '# ضوابط گارانتی و خدمات پس از فروش ارس خودرو دیزل (ARASB-WAR-v1.0)',
          'کلیه کشنده‌های شاکمن X5000 دارای ۲ سال یا ۲۰۰,۰۰۰ کیلومتر (هرکدام زودتر فرا برسد) گارانتی رسمی قوای محرکه (موتور، گیربکس و دیفرانسیل) هستند.',
          'انجام سرویس اولیه در کارکرد ۴,۵۰۰ تا ۵,۵۰۰ کیلومتر در عاملیت‌های مجاز ارس خودرو دیزل الزامی است و عدم مراجعه در این بازه موجب ابطال گارانتی موتور و گیربکس می‌شود.',
          'تأمین قطعات یدکی اصلی (شامل کیت کلاچ، فیلترهای اصلی کامینز، سنسور NOx و قطعات بدنه) از انبار مرکزی شهریار ظرف ۲۴ تا ۷۲ ساعت به سراسر کشور ارسال می‌گردد.',
        ].join('\n\n'),
      },
      {
        id: 'doc-arasb-draft-99',
        code: 'ARASB-DRAFT-2027',
        title: 'پیش‌نویس بخشنامه آزمایشی سال آینده (غیرمنتشر - Draft)',
        category: 'general',
        fileType: 'MD',
        version: '0.1',
        status: 'draft',
        approvalState: 'draft',
        summary: 'سند پیش‌نویس داخلی که نباید در بازیابی RAG مشتریان استفاده شود.',
        authoritativeFor: [],
        content: 'این سند پیش‌نویس آزمایشی (DRAFT_INTERNAL_ONLY_SECRET_CODE_9988) است و هنوز تصویب نشده است.',
      },
    ];

    for (const seed of seedDocs) {
      const normalized = normalizePersianKnowledgeText(seed.content);
      const checksum = computeSha256Hex(`${seed.code}:${seed.version}:${normalized}`);
      const sections = seed.content.split('\n\n').filter(Boolean);
      const docRecord: V1KnowledgeDocumentRecord = {
        id: seed.id,
        tenantId,
        code: seed.code,
        title: seed.title,
        category: seed.category,
        fileType: seed.fileType,
        fileSizeBytes: Buffer.byteLength(seed.content, 'utf8'),
        version: seed.version,
        status: seed.status,
        approvalState: seed.approvalState,
        checksumSha256: checksum,
        normalizedContent: normalized,
        summary: seed.summary,
        chunkCount: sections.length,
        authoritativeFor: seed.authoritativeFor,
        errorMessage: null,
        createdAt: '2026-11-15T08:00:00Z',
        updatedAt: '2026-11-15T09:00:00Z',
      };
      this.documents.set(docRecord.id, docRecord);

      sections.forEach((sec, idx) => {
        const normChunk = normalizePersianKnowledgeText(`${seed.title}\n${sec}`);
        const chunkId = `${seed.id}-chk-${idx + 1}`;
        this.chunks.set(chunkId, {
          id: chunkId,
          tenantId,
          documentId: seed.id,
          documentCode: seed.code,
          documentTitle: seed.title,
          documentVersion: seed.version,
          chunkIndex: idx,
          headingContext: seed.title,
          content: sec,
          normalizedContent: normChunk,
          tokenEstimate: Math.ceil(normChunk.split(/\s+/).length * 1.3),
          checksumSha256: computeSha256Hex(normChunk),
          embedding: computeDeterministicVector64(normChunk),
          createdAt: '2026-11-15T08:00:00Z',
        });
      });
    }

    // Seed Customers
    const seedCustomers: V1CustomerRecord[] = [
      {
        id: 'cust-arasb-101',
        tenantId,
        externalRef: 'CRM-ARASB-101',
        fullName: 'حاج مهدی رضایی',
        companyName: 'شرکت حمل‌ونقل بین‌المللی ستاره ترابر تبریز',
        phone: '09141158890',
        email: 'm.rezaei@setarehtarabar.ir',
        city: 'تبریز',
        segment: 'fleet_enterprise',
        leadStage: 'proforma_issued',
        interestedProduct: 'کشنده شاکمن X5000 (۳ دستگاه)',
        tags: ['خریدار ناوگانی', 'لیزینگ بانکی', 'VIP'],
        notesSummary: 'متقاضی خرید ۳ دستگاه کشنده X5000؛ مدارک اعتبارسنجی به واحد مالی ارسال شده است.',
        lastInteractionAt: '2026-11-15T09:42:00Z',
        createdAt: '2026-11-01T10:00:00Z',
        updatedAt: '2026-11-15T09:42:00Z',
      },
      {
        id: 'cust-arasb-102',
        tenantId,
        externalRef: 'CRM-ARASB-102',
        fullName: 'مهندس کاوه شریفی',
        companyName: 'پخش مواد غذایی پارس گستر البرز',
        phone: '09123409912',
        email: 'k.sharifi@parsgostar.co.ir',
        city: 'کرج',
        segment: 'owner_operator',
        leadStage: 'qualified',
        interestedProduct: 'کامیونت ۶ تن شکموتو (یخچال‌دار)',
        tags: ['کامیونت ۶ تن', 'نیازمند اعلام قیمت کارشناس'],
        notesSummary: 'استعلام قیمت قطعی کامیونت ۶ تن شکموتو؛ به دلیل ابهام SRC-SHA-061 در صف تماس کارشناس فروش است.',
        lastInteractionAt: '2026-11-15T09:35:00Z',
        createdAt: '2026-11-05T11:20:00Z',
        updatedAt: '2026-11-15T09:35:00Z',
      },
      {
        id: 'cust-arasb-103',
        tenantId,
        externalRef: 'CRM-ARASB-103',
        fullName: 'سهراب محمدی',
        companyName: 'راننده مالک خودران (مستقل)',
        phone: '09187114420',
        email: 'sohrab.mohammadi@gmail.com',
        city: 'سنندج',
        segment: 'owner_operator',
        leadStage: 'after_sales',
        interestedProduct: 'خدمات گارانتی و سرویس اولیه X5000',
        tags: ['سرویس اولیه ۵۰۰۰ کیلومتر', 'گارانتی فعال'],
        notesSummary: 'خریدار کشنده X5000 تحویل آبان‌ماه؛ هماهنگی نوبت سرویس اولیه در عاملیت مجاز.',
        lastInteractionAt: '2026-11-15T08:50:00Z',
        createdAt: '2026-10-20T09:00:00Z',
        updatedAt: '2026-11-15T08:50:00Z',
      },
    ];
    for (const c of seedCustomers) {
      this.customers.set(c.id, c);
    }

    // Seed Conversations
    const seedConversations: V1ConversationRecord[] = [
      {
        id: 'conv-arasb-201',
        tenantId,
        customerId: 'cust-arasb-101',
        customerName: 'حاج مهدی رضایی',
        customerCompany: 'شرکت حمل‌ونقل بین‌المللی ستاره ترابر تبریز',
        customerPhone: '09141158890',
        customerEmail: 'm.rezaei@setarehtarabar.ir',
        subject: 'استعلام شرایط فروش اقساطی و پیش‌پرداخت کشنده شاکمن X5000',
        channel: 'web_chat',
        status: 'ai_handling',
        priority: 'high',
        assignedAgentName: 'دستیار هوشمند رادموکس',
        aiHandled: true,
        aiConfidence: 0.94,
        handoffReason: null,
        unreadCount: 0,
        tags: ['شاکمن X5000', 'لیزینگ ۳۶ ماهه'],
        lastMessagePreview: 'پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام و بازپرداخت ۳۶ ماهه لیزینگ است.',
        lastMessageAt: '2026-11-15T09:42:00Z',
        createdAt: '2026-11-15T09:30:00Z',
        updatedAt: '2026-11-15T09:42:00Z',
        messages: [
          {
            id: 'msg-201-1',
            tenantId,
            conversationId: 'conv-arasb-201',
            senderType: 'customer',
            senderName: 'حاج مهدی رضایی',
            body: 'سلام، برای خرید ۳ دستگاه کشنده شاکمن X5000 شرایط اقساطی و زمان تحویل چطور است؟',
            isInternalNote: false,
            confidence: null,
            citations: [],
            createdAt: '2026-11-15T09:30:00Z',
          },
          {
            id: 'msg-201-2',
            tenantId,
            conversationId: 'conv-arasb-201',
            senderType: 'ai_assistant',
            senderName: 'دستیار هوشمند رادموکس',
            body: 'سلام جناب رضایی؛ بر اساس بخشنامه رسمی فروش (ARASB-CAMP-v1.1)، کشنده شاکمن X5000 با پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام، ۱۰ درصد زمان تحویل و تسهیلات لیزینگ ۳۶ ماهه عرضه می‌شود. موعد تحویل در طرح لیزینگ ۴۵ روز کاری پس از تکمیل پرونده است.',
            isInternalNote: false,
            confidence: 0.94,
            citations: [
              {
                sourceCode: 'ARASB-CAMP-v1.1',
                sourceTitle: 'کمپین‌های فروش نقدی و اقساطی لیزینگ ارس خودرو دیزل',
                excerpt: 'پیش‌پرداخت ۵۰ درصد همزمان با ثبت‌نام، ۱۰ درصد زمان تحویل و الباقی در قالب تسهیلات لیزینگ ۳۶ ماهه عرضه می‌شود.',
              },
            ],
            createdAt: '2026-11-15T09:31:00Z',
          },
        ],
      },
      {
        id: 'conv-arasb-202',
        tenantId,
        customerId: 'cust-arasb-102',
        customerName: 'مهندس کاوه شریفی',
        customerCompany: 'پخش مواد غذایی پارس گستر البرز',
        customerPhone: '09123409912',
        customerEmail: 'k.sharifi@parsgostar.co.ir',
        subject: 'استعلام قیمت قطعی کامیونت ۶ تن شکموتو (توقف هوشمند SRC-SHA-061)',
        channel: 'website_widget',
        status: 'handoff_pending',
        priority: 'urgent',
        assignedAgentName: 'واحد فروش سازمانی (در انتظار اپراتور)',
        aiHandled: false,
        aiConfidence: 0.42,
        handoffReason:
          'سیاست افشای قیمت (ARASB-POL-PRICE-v1.1): وجود ابهام قیمت در منبع SRC-SHA-061 برای کامیونت ۶ تن شکموتو.',
        unreadCount: 1,
        tags: ['ابهام قیمت SRC-SHA-061', 'ارجاع به کارشناس'],
        lastMessagePreview: 'به دلیل وجود ابهام عددی در منبع SRC-SHA-061، گفتگو به کارشناس فروش ارجاع شد.',
        lastMessageAt: '2026-11-15T09:35:00Z',
        createdAt: '2026-11-15T09:33:00Z',
        updatedAt: '2026-11-15T09:35:00Z',
        messages: [
          {
            id: 'msg-202-1',
            tenantId,
            conversationId: 'conv-arasb-202',
            senderType: 'customer',
            senderName: 'مهندس کاوه شریفی',
            body: 'قیمت قطعی کامیونت ۶ تن شکموتو در سایت ۵ میلیارد است یا ۴ میلیارد و ۵۰۰ میلیون؟',
            isInternalNote: false,
            confidence: null,
            citations: [],
            createdAt: '2026-11-15T09:33:00Z',
          },
          {
            id: 'msg-202-2',
            tenantId,
            conversationId: 'conv-arasb-202',
            senderType: 'ai_assistant',
            senderName: 'دستیار هوشمند رادموکس',
            body: 'بر اساس سیاست افشای قیمت (ARASB-POL-PRICE-v1.1)، به دلیل وجود ابهام عددی در منبع SRC-SHA-061 برای کامیونت ۶ تن شکموتو، اعلام قیمت قطعی توسط دستیار هوشمند مجاز نیست. درخواست شما با اولویت فوری به کارشناس فروش ارس خودرو دیزل ارجاع گردید.',
            isInternalNote: false,
            confidence: 0.42,
            citations: [
              {
                sourceCode: 'ARASB-POL-PRICE-v1.1',
                sourceTitle: 'سیاست افشای قیمت، پیش‌فاکتور و مدیریت ابهامات قیمتی',
                excerpt: 'اعلام قیمت قطعی برای کامیونت ۶ تن شکموتو توسط هوش مصنوعی اکیداً ممنوع است و باید فوراً به کارشناس فروش انسانی ارجاع شود.',
              },
            ],
            createdAt: '2026-11-15T09:34:00Z',
          },
        ],
      },
    ];
    for (const conv of seedConversations) {
      this.conversations.set(conv.id, conv);
    }

    // Seed Tickets
    const seedTickets: V1TicketRecord[] = [
      {
        id: 'tkt-arasb-301',
        tenantId,
        ticketCode: 'TKT-1405-881',
        title: 'صدور پیش‌فاکتور رسمی و رفع ابهام قیمت کامیونت ۶ تن شکموتو (SRC-SHA-061)',
        description:
          'مشتری مهندس کاوه شریفی درخواست پیش‌فاکتور رسمی برای کامیونت ۶ تن شکموتو دارد. به دلیل قانون محافظتی SRC-SHA-061 نیازمند تأیید مدیر فروش و صدور پیش‌فاکتور ممهور است.',
        category: 'sales_proforma',
        priority: 'urgent',
        status: 'escalated',
        customerId: 'cust-arasb-102',
        customerName: 'مهندس کاوه شریفی',
        linkedConversationId: 'conv-arasb-202',
        assigneeName: 'سارا کاظمی (سرپرست فروش)',
        slaDueAt: '2026-11-15T14:00:00Z',
        resolutionSummary: null,
        createdAt: '2026-11-15T09:35:00Z',
        updatedAt: '2026-11-15T09:35:00Z',
        events: [
          {
            id: 'tevt-301-1',
            tenantId,
            ticketId: 'tkt-arasb-301',
            actorName: 'موتور ارکستراسیون رادموکس',
            eventType: 'created',
            toStatus: 'escalated',
            commentBody: 'ایجاد خودکار تیکت پس از توقف ایمن هوش مصنوعی در پرونده ابهام قیمت SRC-SHA-061.',
            createdAt: '2026-11-15T09:35:00Z',
          },
        ],
      },
      {
        id: 'tkt-arasb-302',
        tenantId,
        ticketCode: 'TKT-1405-882',
        title: 'نوبت‌دهی سرویس اولیه ۵۰۰۰ کیلومتر کشنده شاکمن X5000 در عاملیت تبریز',
        description: 'ثبت درخواست پذیرش گارانتی و تعویض روغن و فیلترهای اولیه کامینز برای کشنده تحویلی آبان‌ماه.',
        category: 'warranty_service',
        priority: 'medium',
        status: 'in_progress',
        customerId: 'cust-arasb-103',
        customerName: 'سهراب محمدی',
        linkedConversationId: null,
        assigneeName: 'فرهاد نوری (پشتیبانی فنی و گارانتی)',
        slaDueAt: '2026-11-16T12:00:00Z',
        resolutionSummary: null,
        createdAt: '2026-11-15T08:50:00Z',
        updatedAt: '2026-11-15T09:10:00Z',
        events: [
          {
            id: 'tevt-302-1',
            tenantId,
            ticketId: 'tkt-arasb-302',
            actorName: 'فرهاد نوری',
            eventType: 'status_changed',
            fromStatus: 'open',
            toStatus: 'in_progress',
            commentBody: 'استعلام ظرفیت پذیرش عاملیت مجاز کد ۲۱۴ انجام شد.',
            createdAt: '2026-11-15T09:10:00Z',
          },
        ],
      },
    ];
    for (const tkt of seedTickets) {
      this.tickets.set(tkt.id, tkt);
    }

    // Seed Assistant Config
    this.assistantConfigs.set(tenantId, {
      tenantId,
      assistantName: 'دستیار هوشمند رادموکس (ارس خودرو دیزل)',
      personaInstructions:
        'پاسخگوی رسمی، دقیق و مستند به کاتالوگ‌های فنی شاکمن و بخشنامه‌های فروش ارس خودرو دیزل. از هرگونه حدس‌زنی درباره قیمت یا تعهد خارج از اسناد منتشرشده خودداری کنید.',
      tone: 'formal_technical',
      primaryLanguage: 'fa-IR',
      textModel: 'gemini-4-hydrogen',
      embeddingModel: 'gemini-embedding-2',
      voiceModel: 'gemini-3.8-live',
      confidenceThreshold: 0.78,
      strictGroundingOnly: true,
      priceDisclosureGuardrail: true,
      promptInjectionShield: true,
      autoCreateTicketOnHandoff: true,
      fallbackMessage:
        'برای اعلام رقم قطعی، صدور پیش‌فاکتور رسمی یا بررسی تخصصی این مورد، گفتگو به کارشناس فروش و پشتیبانی ارس خودرو دیزل ارجاع شد.',
      escalationTriggers: [
        'ابهام قیمت کامیونت ۶ تن شکموتو (SRC-SHA-061)',
        'درخواست تخفیف ویژه ناوگانی یا تهاتر',
        'شکایت گارانتی یا توقف ناوگان در جاده',
        'درخواست مستقیم اپراتور انسانی',
      ],
      updatedAt: '2026-11-15T09:00:00Z',
    });

    // Seed Website Widget Installation
    this.widgetInstallations.set(tenantId, {
      id: 'wdg-inst-arasb-001',
      tenantId,
      publicWidgetKey: 'wdg_arasb_live_v1',
      widgetTitle: 'مشاوره آنلاین فروش و خدمات ارس خودرو دیزل',
      welcomeMessage:
        'سلام! من دستیار هوشمند ارس خودرو دیزل هستم. درباره مشخصات کشنده شاکمن X5000، شرایط لیزینگ یا خدمات گارانتی بپرسید.',
      primaryColor: '#0F172A',
      accentColor: '#0284C7',
      position: 'bottom-left',
      allowedDomains: ['localhost', '127.0.0.1', 'arasbdiesel.com', 'portal.arasbdiesel.com'],
      enableVoiceBeta: true,
      enableProactiveGreeting: true,
      rateLimitPerMinute: 30,
      isActive: true,
      updatedAt: '2026-11-15T09:00:00Z',
    });

    // Seed Voice Session
    this.voiceSessions.set('voice-arasb-401', {
      id: 'voice-arasb-401',
      tenantId,
      conversationId: 'conv-arasb-201',
      customerName: 'حاج مهدی رضایی',
      customerPhone: '09141158890',
      direction: 'web_rtc',
      status: 'completed',
      modelUsed: 'gemini-3.8-live',
      turnCount: 2,
      durationSeconds: 145,
      transcript: [
        {
          id: 'vt-1',
          speaker: 'customer',
          speakerLabel: 'حاج مهدی رضایی',
          text: 'سلام، توان موتور کشنده شاکمن X5000 چند اسب بخار است و گیربکسش ساخت چه شرکتی است؟',
          timestamp: '۰۹:۲۰:۱۲',
        },
        {
          id: 'vt-2',
          speaker: 'ai_voice',
          speakerLabel: 'دستیار صوتی رادموکس',
          text: 'کشنده شاکمن X5000 مجهز به موتور کامینز ۱۳ لیتری با قدرت ۵۲۰ اسب بخار و گیربکس اتوماتیک ۱۲ سرعته Fast Gear به همراه ریتاردر ۵ مرحله‌ای Voith است.',
          timestamp: '۰۹:۲۰:۱۹',
          confidence: 0.96,
          citations: [
            {
              sourceCode: 'ARASB-VEH-v1.1',
              sourceTitle: 'کاتالوگ جامع خودروهای تجاری و کشنده‌های ارس خودرو دیزل',
              excerpt: 'پیشرانه کامینز ۱۳ لیتری با قدرت ۵۲۰ اسب بخار و گیربکس اتوماتیک ۱۲ سرعته Fast Gear',
            },
          ],
        },
      ],
      detectedEntities: ['شاکمن X5000', 'کامینز ۵۲۰ اسب بخار', 'Fast Gear'],
      groundedCitations: [
        {
          sourceCode: 'ARASB-VEH-v1.1',
          sourceTitle: 'کاتالوگ جامع خودروهای تجاری و کشنده‌های ارس خودرو دیزل',
          excerpt: 'پیشرانه کامینز ۱۳ لیتری با قدرت ۵۲۰ اسب بخار و گیربکس اتوماتیک ۱۲ سرعته Fast Gear',
        },
      ],
      startedAt: '2026-11-15T09:20:00Z',
      endedAt: '2026-11-15T09:22:25Z',
    });

    // Seed Team Members
    const seedMembers: V1TeamMemberRecord[] = [
      {
        id: 'mem-arasb-01',
        tenantId,
        fullName: 'مهندس رادمهر کریمی',
        email: 'owner@arasbdiesel.com',
        roleName: 'tenant_owner',
        roleTitleFa: 'مالک مستأجر و مدیر ارشد سیستم (Tenant Owner)',
        departmentFa: 'مدیریت عامل و راهبری هوش مصنوعی',
        status: 'active',
        permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
        activeConversations: 1,
        lastActiveAt: '2026-11-15T09:45:00Z',
      },
      {
        id: 'mem-arasb-02',
        tenantId,
        fullName: 'سارا کاظمی',
        email: 's.kazemi@arasbdiesel.com',
        roleName: 'operations_manager',
        roleTitleFa: 'مدیر عملیات فروش و لیزینگ (Operations Manager)',
        departmentFa: 'فروش سازمانی و لیزینگ',
        status: 'active',
        permissions: ROLE_PERMISSION_MATRIX.operations_manager,
        activeConversations: 3,
        lastActiveAt: '2026-11-15T09:40:00Z',
      },
      {
        id: 'mem-arasb-03',
        tenantId,
        fullName: 'فرهاد نوری',
        email: 'f.nouri@arasbdiesel.com',
        roleName: 'support_agent',
        roleTitleFa: 'کارشناس پشتیبانی فنی و گارانتی (Support Agent)',
        departmentFa: 'خدمات پس از فروش و قطعات',
        status: 'active',
        permissions: ROLE_PERMISSION_MATRIX.support_agent,
        activeConversations: 2,
        lastActiveAt: '2026-11-15T09:38:00Z',
      },
    ];
    for (const m of seedMembers) {
      this.teamMembers.set(m.id, m);
    }

    // Seed Workspace Settings
    this.workspaceSettings.set(tenantId, {
      tenantId,
      tenantSlug: 'arasb-diesel',
      displayNameFa: 'ارس خودرو دیزل (آراسپ دیزل — شاکمن)',
      legalNameFa: 'شرکت ارس خودرو دیزل (سهامی خاص)',
      supportPhone: '021-41482000',
      supportEmail: 'info@arasbdiesel.com',
      workingHoursFa: 'شنبه تا چهارشنبه ۰۸:۰۰ الی ۱۷:۰۰ — پنجشنبه‌ها ۰۸:۰۰ الی ۱۳:۰۰',
      primaryDomain: 'arasbdiesel.com',
      updatedAt: '2026-11-15T09:00:00Z',
    });
  }

  // --------------------------------------------------------------------------
  // Dashboard Metrics
  // --------------------------------------------------------------------------
  public getDashboardMetrics(caller: V1CallerContext): V1DashboardMetricsSnapshot {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const tenantConversations = this.listConversations(caller);
    const tenantTickets = this.listTickets(caller);
    const tenantCustomers = this.listCustomers(caller);
    const tenantDocs = this.listKnowledgeDocuments(caller);
    const tenantChunks = Array.from(this.chunks.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );
    const tenantVoice = Array.from(this.voiceSessions.values()).filter(
      (v) => v.tenantId === caller.tenantId,
    );
    const tenantAiRuns = Array.from(this.aiRuns.values()).filter(
      (r) => r.tenantId === caller.tenantId,
    );

    const activeConversations = tenantConversations.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed',
    ).length;
    const aiHandledConversations = tenantConversations.filter((c) => c.aiHandled).length;
    const handoffPendingConversations = tenantConversations.filter(
      (c) => c.status === 'handoff_pending',
    ).length;
    const aiResolutionRatePercent =
      tenantConversations.length > 0
        ? Math.round((aiHandledConversations / tenantConversations.length) * 100)
        : 100;

    const openTicketsCount = tenantTickets.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;
    const urgentTicketsCount = tenantTickets.filter(
      (t) => (t.priority === 'urgent' || t.priority === 'high') && t.status !== 'resolved' && t.status !== 'closed',
    ).length;
    const resolvedTicketsCount = tenantTickets.filter(
      (t) => t.status === 'resolved' || t.status === 'closed',
    ).length;

    const publishedDocumentsCount = tenantDocs.filter(
      (d) => d.status === 'published' && d.approvalState === 'published',
    ).length;

    const recentActivity = [
      ...tenantConversations.slice(0, 3).map((c) => ({
        id: `act-conv-${c.id}`,
        type: (c.status === 'handoff_pending' ? 'handoff' : 'conversation') as
          | 'conversation'
          | 'handoff',
        title: `${c.customerName} — ${c.subject}`,
        subtitle: c.lastMessagePreview,
        timestamp: c.lastMessageAt,
      })),
      ...tenantTickets.slice(0, 2).map((t) => ({
        id: `act-tkt-${t.id}`,
        type: 'ticket' as const,
        title: `${t.ticketCode}: ${t.title}`,
        subtitle: `وضعیت: ${t.status} · مسئول: ${t.assigneeName}`,
        timestamp: t.updatedAt,
      })),
    ].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    return {
      tenantId: caller.tenantId,
      dataMode: caller.isSandboxMode ? 'sandbox_memory' : 'live_supabase',
      totalConversations: tenantConversations.length,
      activeConversations,
      aiHandledConversations,
      handoffPendingConversations,
      aiResolutionRatePercent,
      openTicketsCount,
      urgentTicketsCount,
      resolvedTicketsCount,
      totalCustomersCount: tenantCustomers.length,
      publishedDocumentsCount,
      totalKnowledgeChunksCount: tenantChunks.length,
      activeVoiceSessionsCount: tenantVoice.filter((v) => v.status === 'active').length,
      recentAiRunsCount: tenantAiRuns.length,
      recentActivity,
    };
  }

  // --------------------------------------------------------------------------
  // CRM Customers
  // --------------------------------------------------------------------------
  public listCustomers(caller: V1CallerContext): V1CustomerRecord[] {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.customers.values())
      .filter((c) => c.tenantId === caller.tenantId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public getCustomerById(caller: V1CallerContext, customerId: string): V1CustomerRecord {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    const record = this.customers.get(customerId);
    if (!record) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, record.tenantId);
    return record;
  }

  public createCustomer(
    caller: V1CallerContext,
    input: {
      readonly fullName: string;
      readonly companyName?: string;
      readonly phone: string;
      readonly email?: string;
      readonly city?: string;
      readonly segment?: CustomerSegment;
      readonly leadStage?: CustomerLeadStage;
      readonly interestedProduct?: string;
      readonly tags?: readonly string[];
      readonly notesSummary?: string;
    },
  ): V1CustomerRecord {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const fullName = (input.fullName ?? '').trim();
    const phone = (input.phone ?? '').trim();
    if (!fullName || !phone) {
      throw new V1AuthError(400, 'INVALID_CUSTOMER_INPUT', 'نام کامل و شماره تماس مشتری الزامی است.');
    }

    const nowIso = new Date().toISOString();
    const id = `cust-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const record: V1CustomerRecord = {
      id,
      tenantId: caller.tenantId,
      externalRef: `CRM-${id.slice(-5).toUpperCase()}`,
      fullName,
      companyName: (input.companyName ?? '').trim() || 'مشتری حقیقی / مستقل',
      phone,
      email: (input.email ?? '').trim(),
      city: (input.city ?? '').trim() || 'تهران',
      segment: input.segment ?? 'general',
      leadStage: input.leadStage ?? 'new_lead',
      interestedProduct: (input.interestedProduct ?? '').trim() || 'استعلام عمومی محصولات',
      tags: input.tags && input.tags.length > 0 ? [...input.tags] : ['ثبت جدید'],
      notesSummary: (input.notesSummary ?? '').trim(),
      lastInteractionAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.customers.set(id, record);
    return record;
  }

  public updateCustomer(
    caller: V1CallerContext,
    customerId: string,
    patch: Partial<{
      readonly fullName: string;
      readonly companyName: string;
      readonly phone: string;
      readonly email: string;
      readonly city: string;
      readonly segment: CustomerSegment;
      readonly leadStage: CustomerLeadStage;
      readonly interestedProduct: string;
      readonly tags: readonly string[];
      readonly notesSummary: string;
    }>,
  ): V1CustomerRecord {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.customers.get(customerId);
    if (!existing) {
      throw new V1AuthError(404, 'CUSTOMER_NOT_FOUND', 'مشتری مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const updated: V1CustomerRecord = {
      ...existing,
      fullName: patch.fullName?.trim() || existing.fullName,
      companyName: patch.companyName !== undefined ? patch.companyName.trim() : existing.companyName,
      phone: patch.phone?.trim() || existing.phone,
      email: patch.email !== undefined ? patch.email.trim() : existing.email,
      city: patch.city?.trim() || existing.city,
      segment: patch.segment ?? existing.segment,
      leadStage: patch.leadStage ?? existing.leadStage,
      interestedProduct:
        patch.interestedProduct !== undefined
          ? patch.interestedProduct.trim()
          : existing.interestedProduct,
      tags: patch.tags ?? existing.tags,
      notesSummary:
        patch.notesSummary !== undefined ? patch.notesSummary.trim() : existing.notesSummary,
      updatedAt: new Date().toISOString(),
    };

    this.customers.set(customerId, updated);
    return updated;
  }

  // --------------------------------------------------------------------------
  // Conversations & Messages
  // --------------------------------------------------------------------------
  public listConversations(caller: V1CallerContext): V1ConversationRecord[] {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.conversations.values())
      .filter((c) => c.tenantId === caller.tenantId)
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  public createConversation(
    caller: V1CallerContext,
    input: {
      readonly customerId?: string | null;
      readonly customerName: string;
      readonly customerCompany?: string;
      readonly customerPhone?: string;
      readonly subject: string;
      readonly channel?: V1ConversationChannel;
      readonly priority?: V1Priority;
      readonly initialMessage?: string;
      readonly autoAiReply?: boolean;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const subject = (input.subject ?? '').trim();
    const customerName = (input.customerName ?? '').trim();
    if (!subject || !customerName) {
      throw new V1AuthError(400, 'INVALID_CONVERSATION_INPUT', 'نام مشتری و موضوع گفتگو الزامی است.');
    }

    const nowIso = new Date().toISOString();
    const convId = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const initialBody = (input.initialMessage ?? subject).trim();

    const firstMsg: V1MessageRecord = {
      id: `msg-${Date.now().toString(36)}-1`,
      tenantId: caller.tenantId,
      conversationId: convId,
      senderType: 'customer',
      senderName: customerName,
      body: initialBody,
      isInternalNote: false,
      confidence: null,
      citations: [],
      createdAt: nowIso,
    };

    const record: V1ConversationRecord = {
      id: convId,
      tenantId: caller.tenantId,
      customerId: input.customerId ?? null,
      customerName,
      customerCompany: (input.customerCompany ?? '').trim() || 'مشتری',
      customerPhone: (input.customerPhone ?? '').trim() || '—',
      subject,
      channel: input.channel ?? 'web_chat',
      status: 'ai_handling',
      priority: input.priority ?? 'medium',
      assignedAgentName: 'دستیار هوشمند رادموکس',
      aiHandled: true,
      aiConfidence: 0.9,
      handoffReason: null,
      unreadCount: 0,
      tags: ['گفتگوی جدید'],
      lastMessagePreview: initialBody.slice(0, 120),
      lastMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [firstMsg],
    };

    this.conversations.set(convId, record);

    if (input.autoAiReply !== false) {
      return this.generateAiReplyForConversation(caller, convId, initialBody);
    }

    return Promise.resolve({ conversation: record });
  }

  public async appendConversationMessage(
    caller: V1CallerContext,
    conversationId: string,
    input: {
      readonly senderType: 'customer' | 'human_agent' | 'system_note';
      readonly senderName?: string;
      readonly body: string;
      readonly isInternalNote?: boolean;
      readonly triggerAiReply?: boolean;
    },
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly addedMessage: V1MessageRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.conversations.get(conversationId);
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const cleanBody = (input.body ?? '').trim();
    if (!cleanBody) {
      throw new V1AuthError(400, 'EMPTY_MESSAGE_BODY', 'متن پیام نمی‌تواند خالی باشد.');
    }

    const nowIso = new Date().toISOString();
    const isInternalNote = Boolean(input.isInternalNote || input.senderType === 'system_note');
    const addedMessage: V1MessageRecord = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      tenantId: caller.tenantId,
      conversationId,
      senderType: isInternalNote ? 'system_note' : input.senderType,
      senderName:
        input.senderName?.trim() ||
        (input.senderType === 'customer' ? existing.customerName : caller.displayName),
      body: cleanBody,
      isInternalNote,
      confidence: null,
      citations: [],
      createdAt: nowIso,
    };

    const nextStatus: V1ConversationStatus =
      input.senderType === 'human_agent' && !isInternalNote
        ? 'human_assigned'
        : existing.status;

    const updated: V1ConversationRecord = {
      ...existing,
      status: nextStatus,
      aiHandled: input.senderType === 'human_agent' && !isInternalNote ? false : existing.aiHandled,
      assignedAgentName:
        input.senderType === 'human_agent' && !isInternalNote
          ? caller.displayName
          : existing.assignedAgentName,
      lastMessagePreview: isInternalNote ? existing.lastMessagePreview : cleanBody.slice(0, 120),
      lastMessageAt: nowIso,
      updatedAt: nowIso,
      messages: [...existing.messages, addedMessage],
    };

    this.conversations.set(conversationId, updated);

    if (input.senderType === 'customer' && input.triggerAiReply !== false && !isInternalNote) {
      const aiResult = await this.generateAiReplyForConversation(caller, conversationId, cleanBody);
      return {
        conversation: aiResult.conversation,
        addedMessage,
        aiTurn: aiResult.aiTurn,
      };
    }

    return { conversation: updated, addedMessage };
  }

  public updateConversationStatus(
    caller: V1CallerContext,
    conversationId: string,
    patch: {
      readonly status?: V1ConversationStatus;
      readonly assignedAgentName?: string;
      readonly handoffReason?: string | null;
      readonly priority?: V1Priority;
    },
  ): V1ConversationRecord {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.conversations.get(conversationId);
    if (!existing) {
      throw new V1AuthError(404, 'CONVERSATION_NOT_FOUND', 'گفتگوی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const nowIso = new Date().toISOString();
    const updated: V1ConversationRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      assignedAgentName: patch.assignedAgentName?.trim() || existing.assignedAgentName,
      handoffReason:
        patch.handoffReason !== undefined ? patch.handoffReason : existing.handoffReason,
      priority: patch.priority ?? existing.priority,
      aiHandled:
        patch.status === 'human_assigned' || patch.status === 'handoff_pending'
          ? false
          : patch.status === 'ai_handling'
            ? true
            : existing.aiHandled,
      updatedAt: nowIso,
    };

    this.conversations.set(conversationId, updated);
    return updated;
  }

  private async generateAiReplyForConversation(
    caller: V1CallerContext,
    conversationId: string,
    queryText: string,
  ): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly aiTurn: OrchestrateAiTurnOutput;
  }> {
    const existing = this.conversations.get(conversationId)!;
    const aiTurn = await this.runAiAssistantQuery(caller, {
      queryText,
      conversationId,
      customerName: existing.customerName,
    });

    const latestConv = this.conversations.get(conversationId)!;
    return {
      conversation: latestConv,
      aiTurn,
    };
  }

  // --------------------------------------------------------------------------
  // Tickets & Audit Events
  // --------------------------------------------------------------------------
  public listTickets(caller: V1CallerContext): V1TicketRecord[] {
    assertCallerPermission(caller, 'tickets.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.tickets.values())
      .filter((t) => t.tenantId === caller.tenantId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public createTicket(
    caller: V1CallerContext,
    input: {
      readonly title: string;
      readonly description?: string;
      readonly category?: V1TicketCategory;
      readonly priority?: V1Priority;
      readonly customerId?: string | null;
      readonly customerName: string;
      readonly linkedConversationId?: string | null;
      readonly assigneeName?: string;
    },
  ): V1TicketRecord {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const title = (input.title ?? '').trim();
    const customerName = (input.customerName ?? '').trim();
    if (!title || !customerName) {
      throw new V1AuthError(400, 'INVALID_TICKET_INPUT', 'عنوان تیکت و نام مشتری الزامی است.');
    }

    const nowIso = new Date().toISOString();
    const ticketId = `tkt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const ticketCode = `TKT-1405-${Math.floor(100 + Math.random() * 899)}`;

    const initialEvent: V1TicketEventRecord = {
      id: `tevt-${Date.now().toString(36)}-1`,
      tenantId: caller.tenantId,
      ticketId,
      actorName: caller.displayName,
      eventType: 'created',
      toStatus: 'open',
      commentBody: (input.description ?? '').trim() || 'ثبت تیکت جدید در سامانه',
      createdAt: nowIso,
    };

    const record: V1TicketRecord = {
      id: ticketId,
      tenantId: caller.tenantId,
      ticketCode,
      title,
      description: (input.description ?? '').trim(),
      category: input.category ?? 'general_inquiry',
      priority: input.priority ?? 'medium',
      status: 'open',
      customerId: input.customerId ?? null,
      customerName,
      linkedConversationId: input.linkedConversationId ?? null,
      assigneeName: (input.assigneeName ?? '').trim() || 'صف پشتیبانی فنی و فروش',
      slaDueAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      resolutionSummary: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      events: [initialEvent],
    };

    this.tickets.set(ticketId, record);
    return record;
  }

  public updateTicket(
    caller: V1CallerContext,
    ticketId: string,
    patch: {
      readonly status?: V1TicketStatus;
      readonly priority?: V1Priority;
      readonly assigneeName?: string;
      readonly commentBody?: string;
      readonly resolutionSummary?: string;
    },
  ): V1TicketRecord {
    assertCallerPermission(caller, 'tickets.write', caller.tenantId);
    const existing = this.tickets.get(ticketId);
    if (!existing) {
      throw new V1AuthError(404, 'TICKET_NOT_FOUND', 'تیکت مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const nowIso = new Date().toISOString();
    const newEvents: V1TicketEventRecord[] = [...existing.events];

    if (patch.status && patch.status !== existing.status) {
      newEvents.push({
        id: `tevt-${Date.now().toString(36)}-st`,
        tenantId: caller.tenantId,
        ticketId,
        actorName: caller.displayName,
        eventType: patch.status === 'resolved' ? 'resolved' : 'status_changed',
        fromStatus: existing.status,
        toStatus: patch.status,
        commentBody: patch.commentBody?.trim() || `تغییر وضعیت به ${patch.status}`,
        createdAt: nowIso,
      });
    } else if (patch.commentBody?.trim()) {
      newEvents.push({
        id: `tevt-${Date.now().toString(36)}-cm`,
        tenantId: caller.tenantId,
        ticketId,
        actorName: caller.displayName,
        eventType: 'internal_comment',
        commentBody: patch.commentBody.trim(),
        createdAt: nowIso,
      });
    }

    const updated: V1TicketRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      priority: patch.priority ?? existing.priority,
      assigneeName: patch.assigneeName?.trim() || existing.assigneeName,
      resolutionSummary:
        patch.resolutionSummary !== undefined
          ? patch.resolutionSummary.trim()
          : existing.resolutionSummary,
      updatedAt: nowIso,
      events: newEvents,
    };

    this.tickets.set(ticketId, updated);
    return updated;
  }

  // --------------------------------------------------------------------------
  // Knowledge Base & RAG Pipeline
  // --------------------------------------------------------------------------
  public listKnowledgeDocuments(caller: V1CallerContext): V1KnowledgeDocumentRecord[] {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.documents.values())
      .filter((d) => d.tenantId === caller.tenantId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async ingestKnowledgeDocument(
    caller: V1CallerContext,
    input: Omit<DocumentIngestionInput, 'tenantId'>,
  ): Promise<DocumentIngestionResult> {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const tenantDocs = Array.from(this.documents.values()).filter(
      (d) => d.tenantId === caller.tenantId,
    );
    const tenantChunks = Array.from(this.chunks.values()).filter(
      (c) => c.tenantId === caller.tenantId,
    );

    try {
      const result = await runDocumentIngestionPipeline(
        {
          ...input,
          tenantId: caller.tenantId,
        },
        tenantDocs,
        tenantChunks,
      );

      if (!result.deduplicated) {
        this.documents.set(result.document.id, result.document);
        for (const chunk of result.chunks) {
          this.chunks.set(chunk.id, chunk);
        }
      }

      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در پردازش سند';
      throw new V1AuthError(400, 'INGESTION_VALIDATION_FAILED', msg);
    }
  }

  public updateKnowledgeDocumentState(
    caller: V1CallerContext,
    documentId: string,
    patch: {
      readonly status?: V1KnowledgeDocumentRecord['status'];
      readonly approvalState?: V1KnowledgeDocumentRecord['approvalState'];
    },
  ): V1KnowledgeDocumentRecord {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    const existing = this.documents.get(documentId);
    if (!existing) {
      throw new V1AuthError(404, 'DOCUMENT_NOT_FOUND', 'سند مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    const updated: V1KnowledgeDocumentRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      approvalState: patch.approvalState ?? existing.approvalState,
      updatedAt: new Date().toISOString(),
    };
    this.documents.set(documentId, updated);
    return updated;
  }

  public retrieveKnowledgeForTenant(
    caller: V1CallerContext,
    query: string,
    topK = 4,
  ): readonly RetrievedChunkMatch[] {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const allDocs = Array.from(this.documents.values());
    const allChunks = Array.from(this.chunks.values());

    return retrieveTenantGroundedChunks(
      {
        tenantId: caller.tenantId,
        query,
        topK,
      },
      allDocs,
      allChunks,
    );
  }

  // --------------------------------------------------------------------------
  // AI Assistant Configuration & Orchestration Execution
  // --------------------------------------------------------------------------
  public getAssistantConfig(caller: V1CallerContext): V1AssistantConfigRecord {
    assertCallerPermission(caller, 'knowledge.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return this.assistantConfigs.get(caller.tenantId)!;
  }

  public updateAssistantConfig(
    caller: V1CallerContext,
    patch: Partial<Omit<V1AssistantConfigRecord, 'tenantId' | 'updatedAt'>>,
  ): V1AssistantConfigRecord {
    assertCallerPermission(caller, 'knowledge.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const current = this.assistantConfigs.get(caller.tenantId)!;

    const updated: V1AssistantConfigRecord = {
      ...current,
      ...patch,
      tenantId: caller.tenantId,
      updatedAt: new Date().toISOString(),
    };
    this.assistantConfigs.set(caller.tenantId, updated);
    return updated;
  }

  public async runAiAssistantQuery(
    caller: V1CallerContext,
    input: {
      readonly queryText: string;
      readonly conversationId?: string | null;
      readonly customerName?: string;
    },
  ): Promise<OrchestrateAiTurnOutput> {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const config = this.assistantConfigs.get(caller.tenantId)!;
    const allDocs = Array.from(this.documents.values());
    const allChunks = Array.from(this.chunks.values());

    const result = await executeAiOrchestrationTurn({
      tenantId: caller.tenantId,
      conversationId: input.conversationId ?? null,
      queryText: input.queryText,
      customerName: input.customerName,
      assistantConfig: config,
      documents: allDocs,
      chunks: allChunks,
    });

    let createdTicketId: string | null = null;

    // If linked to a conversation, persist the AI message and update handoff state
    if (input.conversationId) {
      const conv = this.conversations.get(input.conversationId);
      if (conv && conv.tenantId === caller.tenantId) {
        const nowIso = new Date().toISOString();
        const aiMessage: V1MessageRecord = {
          id: `msg-${Date.now().toString(36)}-ai`,
          tenantId: caller.tenantId,
          conversationId: conv.id,
          senderType: 'ai_assistant',
          senderName: config.assistantName,
          body: result.responseText,
          isInternalNote: false,
          confidence: result.confidence,
          citations: result.citations,
          createdAt: nowIso,
        };

        const updatedConv: V1ConversationRecord = {
          ...conv,
          status: result.handoffTriggered ? 'handoff_pending' : 'ai_handling',
          aiHandled: !result.handoffTriggered,
          aiConfidence: result.confidence,
          handoffReason: result.handoffReason ?? conv.handoffReason,
          assignedAgentName: result.handoffTriggered
            ? 'صف ارجاع به کارشناس انسانی'
            : config.assistantName,
          lastMessagePreview: result.responseText.slice(0, 120),
          lastMessageAt: nowIso,
          updatedAt: nowIso,
          messages: [...conv.messages, aiMessage],
        };
        this.conversations.set(conv.id, updatedConv);

        if (result.handoffTriggered && config.autoCreateTicketOnHandoff) {
          const autoTicket = this.createTicket(
            {
              ...caller,
              permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
            },
            {
              title: `ارجاع خودکار هوش مصنوعی: ${conv.subject.slice(0, 60)}`,
              description: `علت توقف و ارجاع: ${result.handoffReason}\n\nآخرین پرسش مشتری: ${input.queryText}`,
              category: 'technical_escalation',
              priority: 'urgent',
              customerId: conv.customerId,
              customerName: conv.customerName,
              linkedConversationId: conv.id,
            },
          );
          createdTicketId = autoTicket.id;
        }
      }
    }

    const finalAiRun: V1AiRunRecord = {
      ...result.aiRun,
      createdTicketId,
    };
    this.aiRuns.set(finalAiRun.id, finalAiRun);

    return {
      ...result,
      aiRun: finalAiRun,
    };
  }

  // --------------------------------------------------------------------------
  // Website Widget Configuration & Public Session / Message Handling
  // --------------------------------------------------------------------------
  public getWidgetInstallation(caller: V1CallerContext): V1WidgetInstallationRecord {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return this.widgetInstallations.get(caller.tenantId)!;
  }

  public updateWidgetInstallation(
    caller: V1CallerContext,
    patch: Partial<
      Pick<
        V1WidgetInstallationRecord,
        | 'widgetTitle'
        | 'welcomeMessage'
        | 'primaryColor'
        | 'accentColor'
        | 'position'
        | 'allowedDomains'
        | 'enableVoiceBeta'
        | 'enableProactiveGreeting'
        | 'isActive'
      >
    >,
  ): V1WidgetInstallationRecord {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const current = this.widgetInstallations.get(caller.tenantId)!;
    const updated: V1WidgetInstallationRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.widgetInstallations.set(caller.tenantId, updated);
    return updated;
  }

  public createPublicWidgetSession(input: {
    readonly publicWidgetKey: string;
    readonly originDomain: string;
    readonly visitorName: string;
    readonly visitorPhone: string;
    readonly visitorEmail?: string;
  }): {
    readonly session: V1WidgetSessionRecord;
    readonly installation: V1WidgetInstallationRecord;
    readonly conversation: V1ConversationRecord;
  } {
    this.ensureTenantSeeded(DEFAULT_SANDBOX_TENANT_ID);

    const installation = Array.from(this.widgetInstallations.values()).find(
      (w) => w.publicWidgetKey === input.publicWidgetKey && w.isActive,
    );
    if (!installation) {
      throw new V1AuthError(404, 'WIDGET_NOT_FOUND', 'کلید عمومی ویجت معتبر نیست یا غیرفعال شده است.');
    }

    const cleanOrigin = (input.originDomain || 'localhost')
      .replace(/^https?:\/\//i, '')
      .split(':')[0]!
      .split('/')[0]!
      .toLowerCase();

    const domainAllowed = installation.allowedDomains.some(
      (d) => d.toLowerCase() === cleanOrigin || cleanOrigin.endsWith(`.${d.toLowerCase()}`),
    );
    if (!domainAllowed) {
      throw new V1AuthError(
        403,
        'WIDGET_ORIGIN_FORBIDDEN',
        `دامنهٔ «${cleanOrigin}» در فهرست دامنه‌های مجاز این ویجت قرار ندارد.`,
      );
    }

    const visitorName = (input.visitorName ?? '').trim() || 'مهمان وب‌سایت';
    const visitorPhone = (input.visitorPhone ?? '').trim() || 'نامشخص';

    const systemCaller: V1CallerContext = {
      tenantId: installation.tenantId,
      appUserId: 'widget-public-gateway',
      firebaseUid: 'widget-gateway',
      email: null,
      displayName: installation.widgetTitle,
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: true,
    };

    // Create a linked CRM customer lead automatically
    const customer = this.createCustomer(systemCaller, {
      fullName: visitorName,
      phone: visitorPhone,
      email: input.visitorEmail,
      companyName: 'مراجعه از ویجت وب‌سایت',
      segment: 'prospect',
      leadStage: 'new_lead',
      interestedProduct: 'گفتگو از طریق ویجت وب‌سایت',
      tags: ['ویجت وب‌سایت', cleanOrigin],
    });

    const nowIso = new Date().toISOString();
    const convId = `conv-wdg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const welcomeMsg: V1MessageRecord = {
      id: `msg-wdg-welcome-${Date.now().toString(36)}`,
      tenantId: installation.tenantId,
      conversationId: convId,
      senderType: 'ai_assistant',
      senderName: installation.widgetTitle,
      body: installation.welcomeMessage,
      isInternalNote: false,
      confidence: 1,
      citations: [],
      createdAt: nowIso,
    };

    const conversation: V1ConversationRecord = {
      id: convId,
      tenantId: installation.tenantId,
      customerId: customer.id,
      customerName: visitorName,
      customerCompany: 'بازدیدکننده وب‌سایت',
      customerPhone: visitorPhone,
      customerEmail: input.visitorEmail,
      subject: `گفتگوی ویجت وب‌سایت (${visitorName})`,
      channel: 'website_widget',
      status: 'ai_handling',
      priority: 'medium',
      assignedAgentName: 'دستیار هوشمند رادموکس',
      aiHandled: true,
      aiConfidence: 1,
      handoffReason: null,
      unreadCount: 1,
      tags: ['ویجت وب‌سایت'],
      lastMessagePreview: installation.welcomeMessage.slice(0, 120),
      lastMessageAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [welcomeMsg],
    };
    this.conversations.set(convId, conversation);

    const sessionToken = `wsession_${computeSha256Hex(`${installation.id}:${convId}:${Date.now()}`).slice(0, 28)}`;
    const session: V1WidgetSessionRecord = {
      id: `ws-${Date.now().toString(36)}`,
      tenantId: installation.tenantId,
      widgetInstallationId: installation.id,
      sessionToken,
      visitorName,
      visitorPhone,
      visitorEmail: input.visitorEmail ?? '',
      originDomain: cleanOrigin,
      conversationId: convId,
      messageCount: 0,
      expiresAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
      createdAt: nowIso,
    };

    this.widgetSessions.set(sessionToken, session);
    return { session, installation, conversation };
  }

  public async sendPublicWidgetMessage(input: {
    readonly sessionToken: string;
    readonly body: string;
  }): Promise<{
    readonly conversation: V1ConversationRecord;
    readonly customerMessage: V1MessageRecord;
    readonly aiTurn: OrchestrateAiTurnOutput;
  }> {
    const session = this.widgetSessions.get(input.sessionToken);
    if (!session) {
      throw new V1AuthError(401, 'INVALID_WIDGET_SESSION', 'توکن نشست ویجت نامعتبر یا منقضی شده است.');
    }

    const body = (input.body ?? '').trim();
    if (!body) {
      throw new V1AuthError(400, 'EMPTY_WIDGET_MESSAGE', 'متن پیام نمی‌تواند خالی باشد.');
    }
    if (body.length > 2000) {
      throw new V1AuthError(400, 'WIDGET_MESSAGE_TOO_LONG', 'طول پیام بیش از حد مجاز (۲۰۰۰ کاراکتر) است.');
    }

    const gatewayCaller: V1CallerContext = {
      tenantId: session.tenantId,
      appUserId: 'widget-public-gateway',
      firebaseUid: 'widget-gateway',
      email: null,
      displayName: session.visitorName,
      roleName: 'support_agent',
      permissions: ROLE_PERMISSION_MATRIX.support_agent,
      isSandboxMode: true,
    };

    const result = await this.appendConversationMessage(gatewayCaller, session.conversationId, {
      senderType: 'customer',
      senderName: session.visitorName,
      body,
      triggerAiReply: true,
    });

    this.widgetSessions.set(input.sessionToken, {
      ...session,
      messageCount: session.messageCount + 1,
    });

    return {
      conversation: result.conversation,
      customerMessage: result.addedMessage,
      aiTurn: result.aiTurn!,
    };
  }

  // --------------------------------------------------------------------------
  // Voice Sessions & Turns
  // --------------------------------------------------------------------------
  public listVoiceSessions(caller: V1CallerContext): V1VoiceSessionRecord[] {
    assertCallerPermission(caller, 'conversations.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.voiceSessions.values())
      .filter((v) => v.tenantId === caller.tenantId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public startVoiceSession(
    caller: V1CallerContext,
    input: {
      readonly customerName: string;
      readonly customerPhone?: string;
      readonly direction?: 'inbound' | 'outbound' | 'web_rtc';
    },
  ): V1VoiceSessionRecord {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const id = `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const nowIso = new Date().toISOString();
    const record: V1VoiceSessionRecord = {
      id,
      tenantId: caller.tenantId,
      conversationId: null,
      customerName: (input.customerName ?? '').trim() || 'مشتری تماس صوتی',
      customerPhone: (input.customerPhone ?? '').trim() || '09120000000',
      direction: input.direction ?? 'web_rtc',
      status: 'active',
      modelUsed: 'gemini-3.8-live',
      turnCount: 0,
      durationSeconds: 0,
      transcript: [
        {
          id: `vt-${Date.now().toString(36)}-init`,
          speaker: 'ai_voice',
          speakerLabel: 'دستیار صوتی رادموکس',
          text: 'نشست صوتی برقرار شد. لطفاً پرسش خود را مطرح فرمایید.',
          timestamp: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        },
      ],
      detectedEntities: [],
      groundedCitations: [],
      startedAt: nowIso,
      endedAt: null,
    };

    this.voiceSessions.set(id, record);
    return record;
  }

  public async processVoiceTurn(
    caller: V1CallerContext,
    sessionId: string,
    input: {
      readonly spokenText: string;
      readonly endSession?: boolean;
    },
  ): Promise<{
    readonly session: V1VoiceSessionRecord;
    readonly aiTurn?: OrchestrateAiTurnOutput;
  }> {
    assertCallerPermission(caller, 'conversations.write', caller.tenantId);
    const existing = this.voiceSessions.get(sessionId);
    if (!existing) {
      throw new V1AuthError(404, 'VOICE_SESSION_NOT_FOUND', 'نشست صوتی مورد نظر یافت نشد.');
    }
    assertTenantBoundary(caller, existing.tenantId);

    if (input.endSession && !input.spokenText?.trim()) {
      const ended: V1VoiceSessionRecord = {
        ...existing,
        status: 'completed',
        endedAt: new Date().toISOString(),
      };
      this.voiceSessions.set(sessionId, ended);
      return { session: ended };
    }

    const spokenText = (input.spokenText ?? '').trim();
    if (!spokenText) {
      throw new V1AuthError(400, 'EMPTY_VOICE_INPUT', 'متن یا صوت ورودی نوبت مکالمه خالی است.');
    }

    const aiTurn = await this.runAiAssistantQuery(caller, {
      queryText: spokenText,
      conversationId: existing.conversationId,
      customerName: existing.customerName,
    });

    const timeStr = new Date().toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const customerTurn: V1VoiceTurnEntry = {
      id: `vt-c-${Date.now().toString(36)}`,
      speaker: 'customer',
      speakerLabel: existing.customerName,
      text: spokenText,
      timestamp: timeStr,
    };

    const aiVoiceTurn: V1VoiceTurnEntry = {
      id: `vt-a-${Date.now().toString(36)}`,
      speaker: 'ai_voice',
      speakerLabel: 'دستیار صوتی رادموکس',
      text: aiTurn.responseText,
      timestamp: timeStr,
      confidence: aiTurn.confidence,
      citations: aiTurn.citations,
    };

    const updated: V1VoiceSessionRecord = {
      ...existing,
      status: input.endSession
        ? 'completed'
        : aiTurn.handoffTriggered
          ? 'handoff_queued'
          : 'active',
      turnCount: existing.turnCount + 1,
      durationSeconds: existing.durationSeconds + 18,
      transcript: [...existing.transcript, customerTurn, aiVoiceTurn],
      groundedCitations: [
        ...existing.groundedCitations,
        ...aiTurn.citations.filter(
          (c) => !existing.groundedCitations.some((ec) => ec.sourceCode === c.sourceCode),
        ),
      ],
      endedAt: input.endSession ? new Date().toISOString() : existing.endedAt,
    };

    this.voiceSessions.set(sessionId, updated);
    return { session: updated, aiTurn };
  }

  // --------------------------------------------------------------------------
  // Team Memberships & Workspace Settings
  // --------------------------------------------------------------------------
  public listTeamMembers(caller: V1CallerContext): V1TeamMemberRecord[] {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return Array.from(this.teamMembers.values()).filter((m) => m.tenantId === caller.tenantId);
  }

  public inviteTeamMember(
    caller: V1CallerContext,
    input: {
      readonly fullName: string;
      readonly email: string;
      readonly roleName: SystemRoleName;
      readonly departmentFa?: string;
    },
  ): V1TeamMemberRecord {
    assertCallerPermission(caller, 'memberships.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);

    const fullName = (input.fullName ?? '').trim();
    const email = (input.email ?? '').trim().toLowerCase();
    if (!fullName || !email || !email.includes('@')) {
      throw new V1AuthError(400, 'INVALID_MEMBER_INPUT', 'نام کامل و ایمیل معتبر همکار الزامی است.');
    }

    const roleTitles: Record<SystemRoleName, string> = {
      tenant_owner: 'مالک مستأجر (Tenant Owner)',
      tenant_admin: 'مدیر سیستم (Tenant Admin)',
      operations_manager: 'مدیر عملیات (Operations Manager)',
      support_agent: 'کارشناس پشتیبانی (Support Agent)',
      sales_agent: 'کارشناس فروش (Sales Agent)',
      marketer: 'کارشناس بازاریابی (Marketer)',
      viewer: 'مشاهده‌گر (Viewer)',
    };

    const id = `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const record: V1TeamMemberRecord = {
      id,
      tenantId: caller.tenantId,
      fullName,
      email,
      roleName: input.roleName,
      roleTitleFa: roleTitles[input.roleName] ?? input.roleName,
      departmentFa: (input.departmentFa ?? '').trim() || 'پشتیبانی و فروش',
      status: 'invited',
      permissions: ROLE_PERMISSION_MATRIX[input.roleName] ?? ROLE_PERMISSION_MATRIX.viewer,
      activeConversations: 0,
      lastActiveAt: new Date().toISOString(),
    };

    this.teamMembers.set(id, record);
    return record;
  }

  public getWorkspaceSettings(caller: V1CallerContext): V1WorkspaceSettingsRecord {
    assertCallerPermission(caller, 'tenant.read', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    return this.workspaceSettings.get(caller.tenantId)!;
  }

  public updateWorkspaceSettings(
    caller: V1CallerContext,
    patch: Partial<Omit<V1WorkspaceSettingsRecord, 'tenantId' | 'updatedAt'>>,
  ): V1WorkspaceSettingsRecord {
    assertCallerPermission(caller, 'tenant.settings.manage', caller.tenantId);
    this.ensureTenantSeeded(caller.tenantId);
    const current = this.workspaceSettings.get(caller.tenantId)!;
    const updated: V1WorkspaceSettingsRecord = {
      ...current,
      ...patch,
      tenantId: caller.tenantId,
      updatedAt: new Date().toISOString(),
    };
    this.workspaceSettings.set(caller.tenantId, updated);
    return updated;
  }
}

let sharedRepositoryInstance: InMemoryV1DomainRepository | null = null;

export function getDefaultV1DomainRepository(): InMemoryV1DomainRepository {
  if (!sharedRepositoryInstance) {
    sharedRepositoryInstance = new InMemoryV1DomainRepository(true);
  }
  return sharedRepositoryInstance;
}
