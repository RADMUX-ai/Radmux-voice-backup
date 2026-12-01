import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateV1ApiRequest } from './api-router';
import { InMemoryV1DomainRepository } from './domain-repository';

const SANDBOX_ENV = {
  NODE_ENV: 'test',
  RADMUX_ENABLE_V1_SANDBOX: 'true',
};

test('Cross-Tenant Security Suite: Tenant A can read/write its own records while Tenant B is strictly isolated', async () => {
  const repo = new InMemoryV1DomainRepository(false);

  const tokenTenantA = 'Bearer test_token_tenant-alpha__tenant_owner__user-alpha-1';
  const tokenTenantB = 'Bearer test_token_tenant-beta__tenant_owner__user-beta-1';

  // 1. Tenant A creates a customer
  const createCustRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: tokenTenantA },
      body: {
        fullName: 'مشتری اختصاصی مستأجر آلفا',
        phone: '09121112233',
        companyName: 'شرکت آلفا ترابر',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(createCustRes.statusCode, 201);
  const createdCustomer = (createCustRes.body as any).customer;
  assert.equal(createdCustomer.tenantId, 'tenant-alpha');

  // 2. Tenant A can read its own customer
  const getCustARes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: `/api/v1/customers?id=${createdCustomer.id}`,
      headers: { authorization: tokenTenantA },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(getCustARes.statusCode, 200);

  // 3. Tenant B cannot read Tenant A's customer by ID (403 CROSS_TENANT_ACCESS_DENIED)
  const getCustBRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: `/api/v1/customers?id=${createdCustomer.id}`,
      headers: { authorization: tokenTenantB },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(getCustBRes.statusCode, 403);
  assert.equal((getCustBRes.body as any).error.code, 'CROSS_TENANT_ACCESS_DENIED');

  // 4. Tenant B's customer list does not include Tenant A's customer
  const listCustBRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: { authorization: tokenTenantB },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(listCustBRes.statusCode, 200);
  assert.equal(((listCustBRes.body as any).customers as unknown[]).length, 0);

  // 5. Tenant B cannot modify Tenant A's customer (403 CROSS_TENANT_ACCESS_DENIED)
  const patchCustBRes = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/customers',
      headers: { authorization: tokenTenantB },
      body: {
        id: createdCustomer.id,
        fullName: 'تلاش نفوذ مستأجر بتا',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(patchCustBRes.statusCode, 403);
  assert.equal((patchCustBRes.body as any).error.code, 'CROSS_TENANT_ACCESS_DENIED');
});

test('Cross-Tenant Security Suite: Unauthenticated requests are rejected with 401', async () => {
  const repo = new InMemoryV1DomainRepository(false);

  const res = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: {},
    },
    { repo, env: SANDBOX_ENV },
  );

  assert.equal(res.statusCode, 401);
  assert.equal((res.body as any).error.code, 'UNAUTHENTICATED');
});

test('Cross-Tenant Security Suite: Public Website Widget session tokens cannot access internal admin endpoints (403)', async () => {
  const repo = new InMemoryV1DomainRepository(true);

  // Create a public widget session
  const sessionRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/public/widget/session',
      headers: { origin: 'http://localhost:3000' },
      body: {
        publicWidgetKey: 'fixture-public-widget-key',
        visitorName: 'مهمان تست',
        visitorPhone: '09120001122',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(sessionRes.statusCode, 201);
  const widgetToken = (sessionRes.body as any).session.sessionToken;
  assert.ok(widgetToken.startsWith('wsession_'));

  // Attempt to use widget token on internal /api/v1/customers endpoint
  const internalAttempt = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${widgetToken}` },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(internalAttempt.statusCode, 403);
  assert.equal(
    (internalAttempt.body as any).error.code,
    'WIDGET_TOKEN_FORBIDDEN_ON_INTERNAL_API',
  );
});

test('Cross-Tenant Security Suite: RBAC enforces support_agent vs tenant_owner privileges (403)', async () => {
  const repo = new InMemoryV1DomainRepository(true);
  const supportAgentToken =
    'Bearer test_token_tenant-arasb-001__support_agent__user-agent-01';

  // support_agent CAN read conversations and create tickets
  const readConvRes = await evaluateV1ApiRequest(
    {
      method: 'GET',
      url: '/api/v1/conversations',
      headers: { authorization: supportAgentToken },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(readConvRes.statusCode, 200);

  // support_agent CANNOT modify workspace settings (requires tenant.settings.manage)
  const updateSettingsRes = await evaluateV1ApiRequest(
    {
      method: 'PUT',
      url: '/api/v1/settings/workspace',
      headers: { authorization: supportAgentToken },
      body: { displayNameFa: 'تغییر غیرمجاز نام شرکت' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(updateSettingsRes.statusCode, 403);
  assert.equal((updateSettingsRes.body as any).error.code, 'INSUFFICIENT_PERMISSION');

  // support_agent CANNOT invite new team members (requires memberships.manage)
  const inviteRes = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/memberships',
      headers: { authorization: supportAgentToken },
      body: {
        fullName: 'کاربر غیرمجاز',
        email: 'unauth@arasbdiesel.com',
        roleName: 'tenant_admin',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(inviteRes.statusCode, 403);
  assert.equal((inviteRes.body as any).error.code, 'INSUFFICIENT_PERMISSION');
});

test('RBAC hierarchy: legacy membership endpoints cannot create or promote an administrator beyond the inviter ceiling', async () => {
  const repo = new InMemoryV1DomainRepository(false);
  const tenantAdminToken = 'Bearer test_token_tenant-alpha__tenant_admin__user-admin-1';
  const tenantOwnerToken = 'Bearer test_token_tenant-alpha__tenant_owner__user-owner-1';

  const adminPromotesAdmin = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/memberships',
      headers: { authorization: tenantAdminToken },
      body: {
        fullName: 'مدیر غیرمجاز',
        email: 'admin-escalation@example.test',
        roleName: 'tenant_admin',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(adminPromotesAdmin.statusCode, 403);
  assert.equal((adminPromotesAdmin.body as any).error.code, 'ROLE_ASSIGNMENT_FORBIDDEN');

  const ownerCreatesSecondOwner = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/memberships',
      headers: { authorization: tenantOwnerToken },
      body: {
        fullName: 'مالک دوم',
        email: 'second-owner@example.test',
        roleName: 'tenant_owner',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(ownerCreatesSecondOwner.statusCode, 403);
  assert.equal((ownerCreatesSecondOwner.body as any).error.code, 'ROLE_ASSIGNMENT_FORBIDDEN');

  const validInvite = await evaluateV1ApiRequest(
    {
      method: 'POST',
      url: '/api/v1/team/memberships',
      headers: { authorization: tenantAdminToken },
      body: {
        fullName: 'کارشناس پشتیبانی',
        email: 'support-agent@example.test',
        roleName: 'support_agent',
      },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(validInvite.statusCode, 201);
  const member = (validInvite.body as any).member;
  assert.ok(member?.id);

  const adminPromotesAgent = await evaluateV1ApiRequest(
    {
      method: 'PATCH',
      url: '/api/v1/team/memberships',
      headers: { authorization: tenantAdminToken },
      body: { id: member.id, roleName: 'tenant_admin' },
    },
    { repo, env: SANDBOX_ENV },
  );
  assert.equal(adminPromotesAgent.statusCode, 403);
  assert.equal((adminPromotesAgent.body as any).error.code, 'ROLE_ASSIGNMENT_FORBIDDEN');
});
