import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SANDBOX_TENANT_ID, InMemoryV1DomainRepository } from './domain-repository';
import type { V1CallerContext, V1CustomerPortalCallerContext } from './types';
import { evaluateV1ApiRequest } from './api-router';

const staffCaller: V1CallerContext = {
  tenantId: DEFAULT_SANDBOX_TENANT_ID,
  appUserId: 'staff-memory-test-user',
  firebaseUid: 'staff-memory-test-firebase-uid',
  email: 'owner@arasbdiesel.test',
  displayName: 'اپراتور آزمون',
  roleName: 'tenant_owner',
  permissions: ['conversations.read', 'conversations.write', 'tenant.settings.manage'],
  isSandboxMode: true,
};

const firstCustomer: V1CustomerPortalCallerContext = {
  tenantId: DEFAULT_SANDBOX_TENANT_ID,
  customerId: 'cust-arasb-101',
  portalAccountId: 'cpa-arasb-101',
  firebaseUid: 'portal-customer-arasb-101',
  email: 'm.rezaei@setarehtarabar.ir',
  phone: '09141158890',
  fullName: 'مشتری آزمون',
  emailVerified: true,
  isSandboxMode: true,
};

const secondCustomer: V1CustomerPortalCallerContext = {
  tenantId: DEFAULT_SANDBOX_TENANT_ID,
  customerId: 'cust-arasb-102',
  portalAccountId: 'cpa-arasb-102',
  firebaseUid: 'portal-customer-arasb-202',
  email: 'kazemi@alborzdist.ir',
  phone: '09123409911',
  fullName: 'مشتری دوم',
  emailVerified: true,
  isSandboxMode: true,
};

async function seededRepository() {
  const repository = new InMemoryV1DomainRepository(true);
  await repository.listCustomers(staffCaller);
  return repository;
}


test('memory creation rejects missing, cross-customer, AI, and internal message provenance', async () => {
  const repository = await seededRepository();
  const base = {
    memoryType: 'fact' as const,
    content: 'مشتری ترجیح می‌دهد پیگیری سفارش تلفنی انجام شود.',
  };

  await assert.rejects(
    repository.createCustomerMemory(staffCaller, firstCustomer.customerId, base as any),
    (error: any) => error?.errorCode === 'CUSTOMER_MEMORY_SOURCE_REQUIRED',
  );
  await assert.rejects(
    repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
      ...base,
      sourceConversationId: 'conv-arasb-201',
      sourceMessageId: 'msg-201-2',
    }),
    (error: any) => error?.errorCode === 'CUSTOMER_MEMORY_SOURCE_MESSAGE_INVALID',
  );
  await assert.rejects(
    repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
      ...base,
      sourceConversationId: 'conv-arasb-202',
      sourceMessageId: 'msg-202-1',
    }),
    (error: any) => error?.errorCode === 'CUSTOMER_MEMORY_SOURCE_OWNERSHIP_MISMATCH',
  );
});

test('customer portal memory flow is scoped to the verified portal account and its customer', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'fact',
    content: 'مشتری ترجیح می‌دهد پیگیری سفارش از طریق تماس تلفنی انجام شود.',
    sourceConversationId: 'conv-arasb-201',
    sourceMessageId: 'msg-201-1',
    confidence: 0.9,
  });

  const hiddenBeforeStaffReview = await repository.listCustomerPortalMemories(firstCustomer);
  assert.equal(hiddenBeforeStaffReview.length, 0);
  await assert.rejects(
    repository.reviewCustomerPortalMemory(firstCustomer, memory.id, { action: 'confirm' }),
    (error: any) =>
      error?.statusCode === 409 &&
      error?.errorCode === 'CUSTOMER_MEMORY_REVIEW_STATE_NOT_CONFIRMABLE',
  );

  await repository.reviewCustomerMemory(staffCaller, firstCustomer.customerId, memory.id, {
    reviewState: 'approved',
    verificationStatus: 'staff_verified',
    decisionReason: 'منبع پیام مشتری با درخواست تماس تلفنی تطبیق داده شد.',
  });
  const visible = await repository.listCustomerPortalMemories(firstCustomer);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].id, memory.id);
  assert.equal(visible[0].approvalState, 'approved');

  const otherCustomerVisible = await repository.listCustomerPortalMemories(secondCustomer);
  assert.equal(otherCustomerVisible.some((item) => item.id === memory.id), false);

  await assert.rejects(
    repository.reviewCustomerPortalMemory(secondCustomer, memory.id, { action: 'confirm' }),
    (error: any) => error?.statusCode === 404 && error?.errorCode === 'CUSTOMER_MEMORY_NOT_FOUND',
  );
});

test('customer confirmation is independent, idempotent and revocable', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'preference',
    content: 'مشتری ترجیح می‌دهد پیش از ارسال پیش‌فاکتور با او هماهنگ شود.',
    sourceConversationId: 'conv-arasb-201',
    sourceMessageId: 'msg-201-1',
  });

  await repository.reviewCustomerMemory(staffCaller, firstCustomer.customerId, memory.id, {
    reviewState: 'approved',
    verificationStatus: 'staff_verified',
    decisionReason: 'منبع پیام مشتری با درخواست تماس تلفنی تطبیق داده شد.',
  });
  const hiddenBeforeCustomerConsent = await repository.listCustomerPortalMemories(firstCustomer);
  assert.equal(hiddenBeforeCustomerConsent.length, 1);
  assert.equal(hiddenBeforeCustomerConsent[0].verificationStatus, 'staff_verified');
  assert.equal(hiddenBeforeCustomerConsent[0].isActive, true);

  const confirmed = await repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
    action: 'confirm',
  });
  assert.equal(confirmed.approvalState, 'approved');
  assert.equal(confirmed.verificationStatus, 'customer_confirmed');
  assert.equal(confirmed.approvedByUserId, null);
  assert.equal(confirmed.reviewedByPortalAccountId, firstCustomer.portalAccountId);
  assert.equal(confirmed.isActive, true);

  const repeatedConfirmation = await repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
    action: 'confirm',
  });
  assert.equal(repeatedConfirmation.updatedAt, confirmed.updatedAt);

  const revoked = await repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
    action: 'revoke',
  });
  assert.equal(revoked.approvalState, 'revoked');
  assert.equal(revoked.isActive, false);
  assert.equal(revoked.reviewedByPortalAccountId, firstCustomer.portalAccountId);

  const repeatedRevocation = await repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
    action: 'revoke',
  });
  assert.equal(repeatedRevocation.updatedAt, revoked.updatedAt);

  const visibleAfterRevocation = await repository.listCustomerPortalMemories(firstCustomer);
  assert.equal(
    visibleAfterRevocation.some((item) => item.id === memory.id && item.approvalState === 'revoked'),
    true,
  );

  const reconfirmed = await repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
    action: 'confirm',
  });
  assert.equal(reconfirmed.approvalState, 'approved');
  assert.equal(reconfirmed.verificationStatus, 'customer_confirmed');
});

test('customer portal memory confirmation rejects an unverified or mismatched portal identity', async () => {
  const repository = await seededRepository();
  const unverified = { ...firstCustomer, emailVerified: false };
  await assert.rejects(
    repository.listCustomerPortalMemories(unverified),
    (error: any) =>
      error?.statusCode === 403 &&
      error?.errorCode === 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
  );

  const mismatchedUid = { ...firstCustomer, firebaseUid: 'different-firebase-uid' };
  await assert.rejects(
    repository.listCustomerPortalMemories(mismatchedUid),
    (error: any) =>
      error?.statusCode === 403 &&
      error?.errorCode === 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
  );
});

test('customer portal memory confirmation rejects invalid expiration timestamps', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'intent',
    content: 'مشتری می‌خواهد وضعیت ارسال سفارش را پیگیری کند.',
    sourceConversationId: 'conv-arasb-201',
    sourceMessageId: 'msg-201-1',
  });
  await assert.rejects(
    repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
      action: 'confirm',
      expiresAt: '2020-01-01T00:00:00.000Z',
    }),
    (error: any) =>
      error?.statusCode === 400 &&
      error?.errorCode === 'CUSTOMER_MEMORY_EXPIRY_INVALID',
  );
});

test('customer cannot confirm a memory belonging to another tenant or an ineligible memory', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'fact',
    content: 'مورد آزمایشی برای بررسی مرز دسترسی.',
    sourceConversationId: 'conv-arasb-201',
    sourceMessageId: 'msg-201-1',
  });
  const unrelatedTenantCaller = { ...firstCustomer, tenantId: '33333333-3333-4333-8333-333333333303' };
  await assert.rejects(
    repository.reviewCustomerPortalMemory(unrelatedTenantCaller, memory.id, { action: 'confirm' }),
    (error: any) =>
      error?.statusCode === 403 &&
      error?.errorCode === 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
  );
});


const PORTAL_SANDBOX_ENV = {
  NODE_ENV: 'development',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

function portalTestToken(
  customerId: string,
  firebaseUid: string,
  email: string,
): string {
  return `test_portal_token_${DEFAULT_SANDBOX_TENANT_ID}__${firebaseUid}__${customerId}__${email}__مشتری آزمون`;
}

async function callPortal(
  repository: InMemoryV1DomainRepository,
  customerId: string,
  firebaseUid: string,
  email: string,
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>,
) {
  return evaluateV1ApiRequest(
    {
      method,
      url: `${path}?tenantId=${encodeURIComponent(DEFAULT_SANDBOX_TENANT_ID)}`,
      headers: {
        authorization: `Bearer ${portalTestToken(customerId, firebaseUid, email)}`,
      },
      body,
    },
    { repo: repository, env: PORTAL_SANDBOX_ENV },
  );
}

test('customer portal memory endpoints derive ownership from verified portal context, not request body', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'fact',
    content: 'مشتری خواسته است نتیجه بررسی سفارش از طریق تماس اطلاع داده شود.',
    sourceConversationId: 'conv-arasb-201',
    sourceMessageId: 'msg-201-1',
  });

  await repository.reviewCustomerMemory(staffCaller, firstCustomer.customerId, memory.id, {
    reviewState: 'approved',
    verificationStatus: 'staff_verified',
    decisionReason: 'منبع پیام مشتری با درخواست تماس تلفنی تطبیق داده شد.',
  });

  const list = await callPortal(
    repository,
    firstCustomer.customerId,
    firstCustomer.firebaseUid,
    firstCustomer.email,
    '/api/v1/portal/customer-memories',
    'GET',
  );
  assert.equal(list.statusCode, 200);
  assert.equal((list.body as any).memories.some((item: any) => item.id === memory.id), true);

  const malformedExpiry = await callPortal(
    repository,
    firstCustomer.customerId,
    firstCustomer.firebaseUid,
    firstCustomer.email,
    '/api/v1/portal/customer-memories/confirm',
    'POST',
    { memoryId: memory.id, expiresAt: 123 },
  );
  assert.equal(malformedExpiry.statusCode, 400);
  assert.equal((malformedExpiry.body as any).error.code, 'CUSTOMER_MEMORY_EXPIRY_INVALID');

  const otherAccountAttempt = await callPortal(
    repository,
    secondCustomer.customerId,
    secondCustomer.firebaseUid,
    secondCustomer.email,
    '/api/v1/portal/customer-memories/confirm',
    'POST',
    { memoryId: memory.id, customerId: firstCustomer.customerId },
  );
  assert.equal(otherAccountAttempt.statusCode, 404);
  assert.equal((otherAccountAttempt.body as any).error.code, 'CUSTOMER_MEMORY_NOT_FOUND');

  const ownAccountConfirmation = await callPortal(
    repository,
    firstCustomer.customerId,
    firstCustomer.firebaseUid,
    firstCustomer.email,
    '/api/v1/portal/customer-memories/confirm',
    'POST',
    { memoryId: memory.id, customerId: secondCustomer.customerId },
  );
  assert.equal(ownAccountConfirmation.statusCode, 200);
  assert.equal((ownAccountConfirmation.body as any).memory.verificationStatus, 'customer_confirmed');
  assert.equal('customerId' in (ownAccountConfirmation.body as any).memory, false);
  assert.equal('tenantId' in (ownAccountConfirmation.body as any).memory, false);
  assert.equal('sourceMessageId' in (ownAccountConfirmation.body as any).memory, false);
});

test('customer portal memory confirmation routes reject widget tokens and invalid portal credentials', async () => {
  const repository = await seededRepository();
  const widgetToken = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: `/api/v1/portal/customer-memories?tenantId=${encodeURIComponent(DEFAULT_SANDBOX_TENANT_ID)}`,
      headers: { authorization: 'Bearer wsession_not-a-portal-token' },
    },
    { repo: repository, env: PORTAL_SANDBOX_ENV },
  );
  assert.equal(widgetToken.statusCode, 403);
  assert.equal((widgetToken.body as any).error.code, 'WIDGET_TOKEN_FORBIDDEN_ON_PORTAL_API');

  const noToken = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: `/api/v1/portal/customer-memories?tenantId=${encodeURIComponent(DEFAULT_SANDBOX_TENANT_ID)}`,
      headers: {},
    },
    { repo: repository, env: { NODE_ENV: 'production', RADMUX_ENABLE_V1_SANDBOX: 'false' } },
  );
  assert.equal(noToken.statusCode, 401);
});


test('customer portal memory mutation rejects malformed UUIDs before repository access', async () => {
  const repository = await seededRepository();
  const invalid = await callPortal(
    repository,
    firstCustomer.customerId,
    firstCustomer.firebaseUid,
    firstCustomer.email,
    '/api/v1/portal/customer-memories/confirm',
    'POST',
    { memoryId: 'not-a-uuid' },
  );
  assert.equal(invalid.statusCode, 400);
  assert.equal((invalid.body as any).error.code, 'CUSTOMER_MEMORY_ID_INVALID');
});
