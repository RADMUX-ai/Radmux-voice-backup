import assert from 'node:assert/strict';
import test from 'node:test';
import { ARASB_DIESEL_TENANT_ID } from '../supabase/admin-client';
import type { V1CallerContext, V1CustomerPortalCallerContext } from './types';
import { InMemoryV1DomainRepository } from './domain-repository';

const staffCaller: V1CallerContext = {
  tenantId: ARASB_DIESEL_TENANT_ID,
  appUserId: 'staff-memory-test-user',
  firebaseUid: 'staff-memory-test-firebase-uid',
  email: 'owner@arasbdiesel.test',
  displayName: 'اپراتور آزمون',
  roleName: 'tenant_owner',
  permissions: ['conversations.read', 'conversations.write', 'tenant.settings.manage'],
  isSandboxMode: true,
};

const firstCustomer: V1CustomerPortalCallerContext = {
  tenantId: ARASB_DIESEL_TENANT_ID,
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
  tenantId: ARASB_DIESEL_TENANT_ID,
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

test('customer portal memory flow is scoped to the verified portal account and its customer', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'fact',
    content: 'مشتری ترجیح می‌دهد پیگیری سفارش از طریق تماس تلفنی انجام شود.',
    confidence: 0.9,
  });

  const visible = await repository.listCustomerPortalMemories(firstCustomer);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].id, memory.id);
  assert.equal(visible[0].approvalState, 'pending_review');

  const otherCustomerVisible = await repository.listCustomerPortalMemories(secondCustomer);
  assert.equal(otherCustomerVisible.some((item) => item.id === memory.id), false);

  await assert.rejects(
    repository.reviewCustomerPortalMemory(secondCustomer, memory.id, { action: 'confirm' }),
    (error: any) => error?.statusCode === 404 && error?.code === 'CUSTOMER_MEMORY_NOT_FOUND',
  );
});

test('customer confirmation is independent, idempotent and revocable', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'preference',
    content: 'مشتری ترجیح می‌دهد پیش از ارسال پیش‌فاکتور با او هماهنگ شود.',
  });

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
  assert.equal(visibleAfterRevocation.some((item) => item.id === memory.id), false);
});

test('customer portal memory confirmation rejects an unverified or mismatched portal identity', async () => {
  const repository = await seededRepository();
  const unverified = { ...firstCustomer, emailVerified: false };
  await assert.rejects(
    repository.listCustomerPortalMemories(unverified),
    (error: any) =>
      error?.statusCode === 403 &&
      error?.code === 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
  );

  const mismatchedUid = { ...firstCustomer, firebaseUid: 'different-firebase-uid' };
  await assert.rejects(
    repository.listCustomerPortalMemories(mismatchedUid),
    (error: any) =>
      error?.statusCode === 403 &&
      error?.code === 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
  );
});

test('customer portal memory confirmation rejects invalid expiration timestamps', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'intent',
    content: 'مشتری می‌خواهد وضعیت ارسال سفارش را پیگیری کند.',
  });
  await assert.rejects(
    repository.reviewCustomerPortalMemory(firstCustomer, memory.id, {
      action: 'confirm',
      expiresAt: '2020-01-01T00:00:00.000Z',
    }),
    (error: any) =>
      error?.statusCode === 400 &&
      error?.code === 'CUSTOMER_MEMORY_EXPIRY_INVALID',
  );
});

test('customer cannot confirm a memory belonging to another tenant or an ineligible memory', async () => {
  const repository = await seededRepository();
  const memory = await repository.createCustomerMemory(staffCaller, firstCustomer.customerId, {
    memoryType: 'fact',
    content: 'مورد آزمایشی برای بررسی مرز دسترسی.',
  });
  const unrelatedTenantCaller = { ...firstCustomer, tenantId: '33333333-3333-4333-8333-333333333303' };
  await assert.rejects(
    repository.reviewCustomerPortalMemory(unrelatedTenantCaller, memory.id, { action: 'confirm' }),
    (error: any) =>
      error?.statusCode === 403 &&
      error?.code === 'CUSTOMER_MEMORY_PORTAL_ACCOUNT_NOT_AUTHORIZED',
  );
});
