import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateV1ApiRequest } from './api-router';
import {
  InMemoryV1DomainRepository,
  ROLE_PERMISSION_MATRIX,
  SupabaseV1DomainRepository,
} from './domain-repository';
import type { V1CallerContext } from './types';

const SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

const OWNER_HEADERS = {
  authorization: 'Bearer test_token_tenant-arasb-001__tenant_owner__owner-1',
};

const CUSTOMER_101_HEADERS = {
  authorization:
    'Bearer portal_test_token_tenant-arasb-001__cust-arasb-101__portal-acc-arasb-101',
};

const CUSTOMER_102_HEADERS = {
  authorization:
    'Bearer portal_test_token_tenant-arasb-001__cust-arasb-102__portal-acc-arasb-102',
};

test('Workflow A: Admin Auth, Tenant Boundary, RBAC Membership Update & Product Health Readiness Matrix', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Product Health Readiness Matrix
  const healthRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/health/product-readiness',
      headers: OWNER_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(healthRes.statusCode, 200);
  const matrix = (healthRes.body as any).matrix;
  assert.equal(matrix.tenantId, 'tenant-arasb-001');
  assert.ok(Array.isArray(matrix.modules));
  assert.ok(matrix.modules.length >= 10);
  const voiceMod = matrix.modules.find((m: any) => m.id === 'mod-voice');
  assert.ok(voiceMod);
  assert.equal(voiceMod.status, 'DEMO');
  assert.equal(matrix.counts.live, 0);

  // 2. Team RBAC membership update (role & status)
  const teamRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/team/memberships',
      headers: OWNER_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(teamRes.statusCode, 200);
  const memberships = (teamRes.body as any).memberships;
  assert.ok(memberships.length >= 2);
  const targetMember = memberships.find((m: any) => m.roleName !== 'tenant_owner') ?? memberships[1];

  const patchTeamRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/team/memberships',
      headers: OWNER_HEADERS,
      body: {
        membershipId: targetMember.id,
        roleName: 'tenant_admin',
        status: 'active',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(patchTeamRes.statusCode, 200);
  assert.equal((patchTeamRes.body as any).membership.roleName, 'tenant_admin');
});

test('Workflow B: Knowledge Ingestion, SHA-256 Deduplication & Fail-Closed Binary Storage Upload', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const firstIngest = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/knowledge/ingest',
      headers: OWNER_HEADERS,
      body: {
        code: 'ARASB-WARRANTY-2026',
        title: 'ضوابط گارانتی شاکمن X5000 در سال ۱۴۰۵',
        category: 'warranty_terms',
        fileType: 'MD',
        content:
          '# گارانتی شاکمن X5000\nدوره گارانتی موتور و گیربکس ۲ سال یا ۲۰۰ هزار کیلومتر است.',
        publishImmediately: true,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(firstIngest.statusCode, 201);
  assert.equal((firstIngest.body as any).deduplicated, false);

  // Duplicate checksum returns 200 + deduplicated: true
  const duplicateIngest = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/knowledge/ingest',
      headers: OWNER_HEADERS,
      body: {
        code: 'ARASB-WARRANTY-2026',
        title: 'ضوابط گارانتی شاکمن X5000 در سال ۱۴۰۵',
        category: 'warranty_terms',
        fileType: 'MD',
        content:
          '# گارانتی شاکمن X5000\nدوره گارانتی موتور و گیربکس ۲ سال یا ۲۰۰ هزار کیلومتر است.',
        publishImmediately: true,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(duplicateIngest.statusCode, 201);
  assert.equal((duplicateIngest.body as any).deduplicated, true);

  // Fail-closed binary storage upload test on SupabaseV1DomainRepository when storage fails
  let quotaReleased = false;
  const failingStorageFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/rpc/radmux_reserve_tenant_quota')) {
      return new Response(
        JSON.stringify([{ reservation_json: { reservation_id: 'qres-storage-test', idempotent_replay: false } }]),
        { status: 200 },
      );
    }
    if (url.includes('/rpc/radmux_release_tenant_quota')) {
      quotaReleased = true;
      return new Response(JSON.stringify([{ released: true }]), { status: 200 });
    }
    if (url.includes('/storage/v1/object/knowledge-documents/')) {
      return new Response('Storage Service Down', { status: 503 });
    }
    return new Response('[]', { status: 200 });
  };

  const supaRepo = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role',
      SUPABASE_PUBLISHABLE_KEY: 'mock-pub-key',
    },
    fetchImpl: failingStorageFetch,
  });

  const storageFailRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/knowledge/ingest',
      headers: OWNER_HEADERS,
      body: {
        code: 'ARASB-BINARY-FAIL',
        title: 'تست خطای ذخیره‌سازی باینری',
        category: 'vehicle_catalog',
        fileType: 'TXT',
        fileName: 'test.txt',
        base64Data: Buffer.from('محتوای تستی شاکمن X5000 برای بررسی خطای Storage', 'utf8').toString(
          'base64',
        ),
      },
    },
    { repo: supaRepo, env: SANDBOX_ENV },
  );
  assert.equal(storageFailRes.statusCode, 502);
  assert.equal((storageFailRes.body as any).code, 'STORAGE_UPLOAD_FAILED');
  assert.equal(quotaReleased, true);
});

test('Workflow C: Customer Portal AI Conversation -> Handoff -> Admin Internal Note & Public Reply -> Sanitized Customer Portal View', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Customer 101 starts a new AI conversation from Customer Portal
  const createConvRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations',
      headers: CUSTOMER_101_HEADERS,
      body: {
        subject: 'استعلام قدرت موتور و گیربکس کشنده شاکمن X5000',
        initialMessage: 'قدرت موتور کشنده شاکمن X5000 چند اسب بخار است؟',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createConvRes.statusCode, 201);
  const convId = (createConvRes.body as any).conversation.id;
  assert.equal((createConvRes.body as any).conversation.customerId, 'cust-arasb-101');
  assert.ok((createConvRes.body as any).aiTurn);

  // 2. Customer 101 requests human handoff
  const handoffRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations/messages',
      headers: CUSTOMER_101_HEADERS,
      body: {
        conversationId: convId,
        body: 'لطفاً مرا به کارشناس فروش انسانی وصل کنید تا پیش‌فاکتور سازمانی صادر شود.',
        requestHumanHandoff: true,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(handoffRes.statusCode, 200);
  assert.equal((handoffRes.body as any).conversation.status, 'handoff_pending');

  // 3. Admin posts an INTERNAL operator note (must NEVER leak to Customer Portal)
  const internalNoteRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/conversations',
      headers: OWNER_HEADERS,
      body: {
        conversationId: convId,
        senderType: 'internal_note',
        senderName: 'سارا احمدی (اپراتور)',
        body: 'یادداشت محرمانه داخلی: سقف اعتبار این مشتری در کمیته فروش ۸ میلیارد تومان است.',
        isInternalNote: true,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(internalNoteRes.statusCode, 200);

  // 4. Admin posts a PUBLIC human operator reply
  const publicReplyRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/conversations',
      headers: OWNER_HEADERS,
      body: {
        conversationId: convId,
        senderType: 'human_agent',
        senderName: 'سارا احمدی (پشتیبانی آراسب دیزل)',
        body: 'جناب مرادی عزیز، پیش‌فاکتور رسمی شما آماده و در بخش تیکت‌ها بارگذاری شد.',
        isInternalNote: false,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(publicReplyRes.statusCode, 200);

  // 5. Verify Admin Inbox sees both internal note and public reply
  const adminListRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/conversations',
      headers: OWNER_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  const adminConv = (adminListRes.body as any).conversations.find((c: any) => c.id === convId);
  assert.ok(adminConv);
  assert.ok(adminConv.messages.some((m: any) => m.body.includes('یادداشت محرمانه داخلی')));

  // 6. Verify Customer Portal sees the public reply and ZERO internal notes
  const portalListRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/conversations',
      headers: CUSTOMER_101_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(portalListRes.statusCode, 200);
  const portalConv = (portalListRes.body as any).conversations.find((c: any) => c.id === convId);
  assert.ok(portalConv);
  assert.ok(
    portalConv.messages.some((m: any) =>
      m.body.includes('پیش‌فاکتور رسمی شما آماده و در بخش تیکت‌ها بارگذاری شد'),
    ),
  );
  assert.equal(
    portalConv.messages.some(
      (m: any) =>
        m.isInternalNote === true ||
        m.senderType === 'internal_note' ||
        m.body.includes('یادداشت محرمانه داخلی'),
    ),
    false,
  );
});

test('Workflow D: Customer Portal Ticket Creation -> Admin Internal & Public Update -> Sanitized Portal Ticket -> Customer Reopen Reply', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Customer 101 creates a ticket from Customer Portal
  const createTicketRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/tickets',
      headers: CUSTOMER_101_HEADERS,
      body: {
        title: 'درخواست سرویس اولیه کشنده شاکمن X5000 در نمایندگی تبریز',
        category: 'warranty_claim',
        priority: 'high',
        description: 'کشنده به کارکرد ۵۰۰۰ کیلومتر رسیده و نیازمند نوبت سرویس اولیه گارانتی است.',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createTicketRes.statusCode, 201);
  const ticketId = (createTicketRes.body as any).ticket.id;

  // 2. Admin adds an internal_comment (must be stripped from Customer Portal)
  const adminInternalRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/tickets',
      headers: OWNER_HEADERS,
      body: {
        id: ticketId,
        status: 'in_progress',
        commentBody: 'یادداشت داخلی فنی: موجودی فیلتر اصلی در انبار تبریز چک شود.',
        commentVisibility: 'internal_comment',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(adminInternalRes.statusCode, 200);

  // 3. Admin adds a public comment and marks waiting_customer
  const adminPublicRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/tickets',
      headers: OWNER_HEADERS,
      body: {
        id: ticketId,
        status: 'waiting_customer',
        commentBody: 'نوبت سرویس شما برای روز دوشنبه ساعت ۹ صبح در تعمیرگاه مرکزی تبریز ثبت شد.',
        commentVisibility: 'public',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(adminPublicRes.statusCode, 200);

  // 4. Customer Portal fetches tickets -> sees public comment, NEVER sees internal_comment
  const portalTicketsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/tickets',
      headers: CUSTOMER_101_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(portalTicketsRes.statusCode, 200);
  const portalTicket = (portalTicketsRes.body as any).tickets.find((t: any) => t.id === ticketId);
  assert.ok(portalTicket);
  assert.equal(portalTicket.status, 'waiting_customer');
  assert.ok(
    portalTicket.comments.some((c: any) =>
      c.body.includes('نوبت سرویس شما برای روز دوشنبه ساعت ۹ صبح'),
    ),
  );
  assert.equal(
    portalTicket.comments.some(
      (c: any) =>
        c.visibility === 'internal_comment' || c.body.includes('یادداشت داخلی فنی'),
    ),
    false,
  );

  // 5. Customer replies to ticket -> status transitions back to in_progress
  const customerReplyRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/tickets/reply',
      headers: CUSTOMER_101_HEADERS,
      body: {
        ticketId,
        body: 'سپاسگزارم، دوشنبه ساعت ۹ صبح خودرو در تعمیرگاه تبریز حاضر خواهد بود.',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(customerReplyRes.statusCode, 200);
  assert.equal((customerReplyRes.body as any).ticket.status, 'in_progress');
});

test('Workflow E: Public Website Widget CORS Preflight, Public Config, Session, AI Message & Revocation', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. OPTIONS CORS preflight
  const optionsRes = await evaluateV1ApiRequest(
    {
      method: 'OPTIONS',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'https://arasbdiesel.com' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(optionsRes.statusCode, 204);
  assert.equal(optionsRes.headers?.['Access-Control-Allow-Origin'], 'https://arasbdiesel.com');

  // 2. Public widget config
  const configRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/public/widget/config?publicWidgetKey=fixture-public-widget-key',
      headers: { origin: 'https://arasbdiesel.com' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(configRes.statusCode, 200);
  assert.equal((configRes.body as any).widget.publicWidgetKey, 'fixture-public-widget-key');

  // 3. Unauthorized origin rejected (403)
  const badOriginRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'https://malicious-attacker.example.com' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        visitorName: 'مهاجم',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(badOriginRes.statusCode, 403);

  // 4. Valid widget session + message + revocation
  const sessionRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'https://arasbdiesel.com' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        visitorName: 'حسین رضایی',
        visitorPhone: '09120009988',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(sessionRes.statusCode, 201);
  const sessionToken = (sessionRes.body as any).session.sessionToken;

  const revokeRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/revoke',
      headers: { origin: 'https://arasbdiesel.com' },
      body: { sessionToken },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(revokeRes.statusCode, 200);

  const postRevokeMsg = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/messages',
      headers: { origin: 'https://arasbdiesel.com' },
      body: { sessionToken, body: 'پیام بعد از ابطال نشست' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(postRevokeMsg.statusCode, 401);
});

test('Workflow F: Customer Portal Voice Session & Grounded Voice Turn Lifecycle', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  const createVoiceRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/sessions',
      headers: CUSTOMER_101_HEADERS,
      body: {
        direction: 'inbound_web',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createVoiceRes.statusCode, 201);
  const sessionId = (createVoiceRes.body as any).session.id;

  const turnRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/voice/turns',
      headers: CUSTOMER_101_HEADERS,
      body: {
        sessionId,
        callerTranscript: 'قدرت موتور کشنده شاکمن X5000 چند اسب بخار است؟',
        endSession: true,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(turnRes.statusCode, 200);
  assert.equal((turnRes.body as any).session.status, 'completed');
  assert.ok((turnRes.body as any).session.transcript.length >= 2);
});

test('Workflow G: Assistant Config Update, Prompt Version Snapshots, Rollback & AI Runs Log', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Update assistant config (creates a new version snapshot)
  const updateRes = await evaluateV1ApiRequest(
    {
      method: 'PUT',
      url: '/api/v1/assistant/config',
      headers: OWNER_HEADERS,
      body: {
        assistantName: 'دستیار هوشمند آراسب نسخه ۲',
        confidenceThreshold: 0.78,
        changeSummary: 'افزایش آستانه اطمینان به ۷۸ درصد',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(updateRes.statusCode, 200);
  assert.equal((updateRes.body as any).config.confidenceThreshold, 0.78);

  // 2. List prompt versions
  const versionsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/assistant/versions',
      headers: OWNER_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(versionsRes.statusCode, 200);
  const versions = (versionsRes.body as any).versions;
  assert.ok(versions.length >= 2);

  // 3. Rollback to version 1
  const v1 = versions.find((v: any) => v.versionNumber === 1) ?? versions[versions.length - 1];
  const rollbackRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/assistant/versions/rollback',
      headers: OWNER_HEADERS,
      body: {
        versionId: v1.id,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(rollbackRes.statusCode, 200);
  assert.equal(
    (rollbackRes.body as any).config.confidenceThreshold,
    v1.confidenceThreshold,
  );

  // 4. List AI runs
  const runsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/assistant/runs',
      headers: OWNER_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(runsRes.statusCode, 200);
  assert.ok(Array.isArray((runsRes.body as any).runs));
});

test('Workflow H: Cross-Customer Isolation, Token Scope Rejection & Fail-Closed PostgREST User Scope', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // 1. Customer 101 creates a conversation and a ticket
  const c101Conv = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations',
      headers: CUSTOMER_101_HEADERS,
      body: {
        subject: 'گفتگوی اختصاصی مشتری ۱۰۱',
        initialMessage: 'سلام، شرایط فروش کشنده شاکمن چیست؟',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  const convId101 = (c101Conv.body as any).conversation.id;

  const c101Ticket = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/tickets',
      headers: CUSTOMER_101_HEADERS,
      body: {
        title: 'تیکت اختصاصی مشتری ۱۰۱',
        category: 'parts_order',
        priority: 'medium',
        description: 'سفارش قطعه اصلی شاکمن',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  const ticketId101 = (c101Ticket.body as any).ticket.id;

  // 2. Customer 102 attempts to post a message to Customer 101's conversation -> 403 CUSTOMER_OWNERSHIP_VIOLATION
  const crossConvAttack = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/conversations/messages',
      headers: CUSTOMER_102_HEADERS,
      body: {
        conversationId: convId101,
        body: 'تلاش نفوذ به گفتگوی مشتری دیگر',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(crossConvAttack.statusCode, 403);
  assert.equal((crossConvAttack.body as any).code, 'CUSTOMER_OWNERSHIP_VIOLATION');

  // 3. Customer 102 attempts to reply to Customer 101's ticket -> 403 CUSTOMER_OWNERSHIP_VIOLATION
  const crossTicketAttack = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/portal/tickets/reply',
      headers: CUSTOMER_102_HEADERS,
      body: {
        ticketId: ticketId101,
        body: 'تلاش نفوذ به تیکت مشتری دیگر',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(crossTicketAttack.statusCode, 403);
  assert.equal((crossTicketAttack.body as any).code, 'CUSTOMER_OWNERSHIP_VIOLATION');

  // 4. Customer 102 lists conversations & tickets -> never sees Customer 101's records
  const c102Convs = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/conversations',
      headers: CUSTOMER_102_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(
    (c102Convs.body as any).conversations.some((c: any) => c.id === convId101),
    false,
  );

  // 5. Portal token rejected on Admin API -> 403 PORTAL_TOKEN_FORBIDDEN_ON_ADMIN_API
  const portalOnAdminRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: CUSTOMER_101_HEADERS,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(portalOnAdminRes.statusCode, 403);
  assert.equal((portalOnAdminRes.body as any).code, 'PORTAL_TOKEN_FORBIDDEN_ON_ADMIN_API');

  // 6. Widget token rejected on Customer Portal API -> 403 WIDGET_TOKEN_FORBIDDEN_ON_PORTAL_API
  const widgetOnPortalRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/portal/overview',
      headers: {
        authorization: 'Bearer wdg_tok_live_session_12345',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(widgetOnPortalRes.statusCode, 403);
  assert.equal((widgetOnPortalRes.body as any).code, 'WIDGET_TOKEN_FORBIDDEN_ON_PORTAL_API');

  // 7. SupabaseV1DomainRepository fail-closed check when user-scoped JWT or publishable key is missing
  const supaMissingPubKey = new SupabaseV1DomainRepository({
    overrideEnv: {
      SUPABASE_URL: 'https://mock-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role',
      SUPABASE_PUBLISHABLE_KEY: '',
    },
  });
  const callerWithoutPubKey: V1CallerContext = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    appUserId: '00000000-0000-4000-8000-000000000201',
    firebaseUid: 'fb-uid-live-01',
    firebaseIdToken: 'firebase.user.jwt',
    email: 'owner@arasbdiesel.com',
    displayName: 'مدیر تست',
    roleName: 'tenant_owner',
    permissions: ROLE_PERMISSION_MATRIX.tenant_owner,
    isSandboxMode: false,
  };

  await assert.rejects(
    async () => {
      await supaMissingPubKey.listCustomers(callerWithoutPubKey);
    },
    (err: Error) => err.message.includes('SUPABASE_USER_SCOPE_UNAVAILABLE'),
  );
});
