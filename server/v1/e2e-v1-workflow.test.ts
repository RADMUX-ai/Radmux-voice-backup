import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';

const SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

test('[In-Memory Sandbox Contract E2E] CRM -> Knowledge Ingestion -> AI Grounded Chat -> Website Widget -> Human Handoff -> Ticket Resolution -> Dashboard Metrics', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const ownerHeader = {
    authorization: 'Bearer test_token_tenant-arasb-001__tenant_owner__owner-1',
  };

  // Step 1: Create a new CRM customer
  const custRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers',
      headers: ownerHeader,
      body: {
        fullName: 'مهندس بهرام کیانی',
        companyName: 'حمل‌ونقل لجستیک زاگرس',
        phone: '09128887766',
        city: 'اصفهان',
        segment: 'fleet_enterprise',
        interestedProduct: 'کشنده شاکمن X5000',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(custRes.statusCode, 201);
  const createdCustomer = (custRes.body as any).customer;
  assert.equal(createdCustomer.fullName, 'مهندس بهرام کیانی');

  // Step 2: Upload & ingest a new official knowledge document
  const ingestRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/knowledge/ingest',
      headers: ownerHeader,
      body: {
        code: 'ARASB-DELIVERY-1405',
        title: 'ضوابط تحویل زمستانی کشنده‌های شاکمن در پایانه شهریار',
        category: 'warranty_terms',
        fileType: 'MD',
        content:
          '# تحویل زمستانی پایانه شهریار\nکلیه کشنده‌های تحویلی در فصل زمستان به ضدیخ استاندارد منفی ۳۵ درجه و باتری ۲۰۰ آمپر ساعت مجهز می‌شوند.',
        publishImmediately: true,
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(ingestRes.statusCode, 201);

  // Step 3: Run AI Assistant query grounded on the newly ingested document
  const aiRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/assistant/respond',
      headers: ownerHeader,
      body: {
        queryText: 'کشنده‌های تحویلی در فصل زمستان در پایانه شهریار به چه ضدیخ و باتری مجهز می‌شوند؟',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(aiRes.statusCode, 200);
  const aiOutcome = (aiRes.body as any).result;
  assert.equal(aiOutcome.abstained, false);
  assert.ok(
    aiOutcome.citations.some((c: any) => c.sourceCode === 'ARASB-DELIVERY-1405'),
  );

  // Step 4: Initialize a public Website Widget session & send customer messages
  const widgetSessionRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'http://localhost:3000' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        visitorName: 'مهندس بهرام کیانی',
        visitorPhone: '09128887766',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(widgetSessionRes.statusCode, 201);
  const sessionToken = (widgetSessionRes.body as any).session.sessionToken;

  // Send a message requesting human handoff for custom fleet discount
  const widgetMsgRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/messages',
      headers: { origin: 'http://localhost:3000' },
      body: {
        sessionToken,
        body: 'سلام، برای خرید ۱۰ دستگاه کشنده شاکمن درخواست تخفیف ویژه سازمانی و صحبت با کارشناس فروش انسانی دارم.',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(widgetMsgRes.statusCode, 200);
  const widgetConv = (widgetMsgRes.body as any).conversation;
  assert.equal(widgetConv.status, 'handoff_pending');
  assert.equal(widgetConv.handoffTriggered, true);
  assert.ok((widgetMsgRes.body as any).aiTurn.handoffTriggered);
  assert.ok((widgetMsgRes.body as any).aiTurn.aiRun.createdTicketId);

  const autoCreatedTicketId = (widgetMsgRes.body as any).aiTurn.aiRun.createdTicketId;

  // Step 5: Human agent resolves the auto-created ticket
  const resolveTicketRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/tickets',
      headers: ownerHeader,
      body: {
        id: autoCreatedTicketId,
        status: 'resolved',
        commentBody: 'پیش‌فاکتور فروش ناوگانی ۱۰ دستگاه با تایید مدیریت فروش صادر و ارسال شد.',
        resolutionSummary: 'صدور پیش‌فاکتور ناوگانی انجام شد.',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(resolveTicketRes.statusCode, 200);
  assert.equal((resolveTicketRes.body as any).ticket.status, 'resolved');

  // Step 6: Verify Dashboard Metrics reflect all live persisted state
  const metricsRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/dashboard/metrics',
      headers: ownerHeader,
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(metricsRes.statusCode, 200);
  const metrics = (metricsRes.body as any).metrics;
  assert.ok(metrics.totalCustomersCount >= 5);
  assert.ok(metrics.publishedDocumentsCount >= 5);
  assert.ok(metrics.resolvedTicketsCount >= 1);
  assert.ok(metrics.totalConversations >= 3);
});
