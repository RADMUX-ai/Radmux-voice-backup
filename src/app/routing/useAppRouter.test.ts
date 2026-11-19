import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAdminPathForNav,
  getPortalPathForNav,
  parseAppRoute,
} from './useAppRouter.ts';

test('parseAppRoute parses root gateway route /', () => {
  const r = parseAppRoute('/');
  assert.deepEqual(r, { kind: 'gateway', pathname: '/' });
});

test('parseAppRoute parses business login route /admin/login', () => {
  const r = parseAppRoute('/admin/login');
  assert.deepEqual(r, { kind: 'admin_login', pathname: '/admin/login' });
});

test('parseAppRoute parses business workspace routes and consolidates channel routes', () => {
  assert.deepEqual(parseAppRoute('/admin/overview'), {
    kind: 'admin_workspace',
    pathname: '/admin/overview',
    navKey: 'overview',
  });
  assert.deepEqual(parseAppRoute('/admin/knowledge'), {
    kind: 'admin_workspace',
    pathname: '/admin/knowledge',
    navKey: 'knowledge',
  });
  assert.deepEqual(parseAppRoute('/admin/channels'), {
    kind: 'admin_workspace',
    pathname: '/admin/channels',
    navKey: 'channels',
  });
  assert.deepEqual(parseAppRoute('/admin/widget'), {
    kind: 'admin_workspace',
    pathname: '/admin/channels',
    navKey: 'channels',
  });
});

test('parseAppRoute parses customer portal login and conversation-first subroutes', () => {
  assert.deepEqual(parseAppRoute('/portal/arasb-diesel/login'), {
    kind: 'portal_login',
    pathname: '/portal/arasb-diesel/login',
    tenantSlug: 'arasb-diesel',
  });
  assert.deepEqual(parseAppRoute('/portal/arasb-diesel/chat'), {
    kind: 'portal_app',
    pathname: '/portal/arasb-diesel/chat',
    tenantSlug: 'arasb-diesel',
    subRoute: 'chat',
  });
  assert.deepEqual(parseAppRoute('/portal/arasb-diesel/conversations'), {
    kind: 'portal_app',
    pathname: '/portal/arasb-diesel/conversations',
    tenantSlug: 'arasb-diesel',
    subRoute: 'conversations',
  });
  assert.deepEqual(parseAppRoute('/portal/arasb-diesel/tickets'), {
    kind: 'portal_app',
    pathname: '/portal/arasb-diesel/tickets',
    tenantSlug: 'arasb-diesel',
    subRoute: 'tickets',
  });
  assert.deepEqual(parseAppRoute('/portal/arasb-diesel/profile'), {
    kind: 'portal_app',
    pathname: '/portal/arasb-diesel/profile',
    tenantSlug: 'arasb-diesel',
    subRoute: 'profile',
  });
  assert.deepEqual(parseAppRoute('/portal/arasb-diesel/voice'), {
    kind: 'portal_app',
    pathname: '/portal/arasb-diesel/voice',
    tenantSlug: 'arasb-diesel',
    subRoute: 'voice',
  });
  assert.deepEqual(parseAppRoute('/portal/login'), {
    kind: 'portal_login',
    pathname: '/portal/arasb-diesel/login',
    tenantSlug: 'arasb-diesel',
  });
  assert.deepEqual(parseAppRoute('/portal/chat'), {
    kind: 'portal_app',
    pathname: '/portal/arasb-diesel/chat',
    tenantSlug: 'arasb-diesel',
    subRoute: 'chat',
  });
});

test('getAdminPathForNav and getPortalPathForNav format paths accurately', () => {
  assert.equal(getAdminPathForNav('overview'), '/admin/overview');
  assert.equal(getAdminPathForNav('widget'), '/admin/channels');
  assert.equal(
    getPortalPathForNav('arasb-diesel', 'chat'),
    '/portal/arasb-diesel/chat',
  );
  assert.equal(
    getPortalPathForNav('arasb-diesel', 'voice'),
    '/portal/arasb-diesel/voice',
  );
});
