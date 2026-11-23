import {
  InMemoryFoundationRepository,
  SupabaseAdminRestRepository,
} from './admin-client.ts';
import { buildAuditLogRecord } from '../audit/audit-logger.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`SUPABASE_REPOSITORY_TEST_FAILED: ${message}`);
}

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function run(): Promise<void> {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: URL; method: string; body: unknown; headers: Headers }> = [];
  const userRow = {
    id: 'aaaa0001-0000-4000-8000-000000000001',
    firebase_uid: 'opaque_firebase_uid_01',
    email: 'owner@example.invalid',
    display_name: 'Tenant Owner',
    avatar_path: null,
    status: 'active',
    created_at: '2026-11-09T00:00:00.000Z',
    updated_at: '2026-11-09T00:00:00.000Z',
    last_seen_at: '2026-11-09T00:00:00.000Z',
  };
  const permissionKeys = [
    'tenant.read',
    'tenant.settings.manage',
    'memberships.read',
    'memberships.manage',
    'roles.read',
    'roles.manage',
    'audit_logs.read',
    'audit_logs.write',
    'events.read',
    'events.write',
    'conversations.read',
    'conversations.write',
    'tickets.read',
    'tickets.write',
    'knowledge.read',
    'knowledge.manage',
    'campaigns.approve',
  ];
  let upsertMode: 'new' | 'existing' = 'new';
  let ownerRpcMode: 'success' | 'second-owner-conflict' = 'success';

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: unknown = undefined;
    if (typeof init?.body === 'string') {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    const headers = new Headers(init?.headers);
    calls.push({ url, method, body, headers });

    if (url.pathname.endsWith('/app_users') && method === 'GET') {
      return response(upsertMode === 'existing' ? [userRow] : []);
    }
    if (url.pathname.endsWith('/app_users') && method === 'POST') {
      return response([{ ...userRow, ...(body as Record<string, unknown>) }]);
    }
    if (url.pathname.endsWith('/app_users') && method === 'PATCH') {
      return response([{ ...userRow, ...(body as Record<string, unknown>) }]);
    }
    if (url.pathname.endsWith('/memberships')) {
      return response([{
        id: 'bbbb0001-0000-4000-8000-000000000001',
        tenant_id: 'cccc0001-0000-4000-8000-000000000001',
        app_user_id: userRow.id,
        role_id: 'dddd0001-0000-4000-8000-000000000001',
        status: 'active',
        created_at: '2026-11-08T00:00:00.000Z',
        updated_at: '2026-11-08T00:00:00.000Z',
        tenants: {
          id: 'cccc0001-0000-4000-8000-000000000001',
          name: 'آراسب دیزل',
          slug: 'arasb-diesel',
          status: 'active',
        },
        roles: {
          id: 'dddd0001-0000-4000-8000-000000000001',
          name: 'tenant_owner',
          description: 'مالک مستأجر',
          is_system: true,
          role_permissions: permissionKeys.map((key) => ({ permissions: { key } })),
        },
      }]);
    }
    if (url.pathname.endsWith('/roles')) {
      return response([{
        id: 'dddd0001-0000-4000-8000-000000000001',
        tenant_id: 'cccc0001-0000-4000-8000-000000000001',
        name: 'tenant_owner',
        description: 'مالک مستأجر',
        is_system: true,
        created_at: '2026-11-08T00:00:00.000Z',
        role_permissions: permissionKeys.map((key) => ({ permissions: { key } })),
      }]);
    }
    if (url.pathname.endsWith('/tenants') && method === 'GET') {
      return response([{
        id: 'cccc0001-0000-4000-8000-000000000001',
        name: 'آراسب دیزل',
        slug: 'arasb-diesel',
        status: 'active',
        plan_id: null,
        created_at: '2026-11-08T00:00:00.000Z',
        updated_at: '2026-11-08T00:00:00.000Z',
      }]);
    }
    if (url.pathname.endsWith('/rpc/radmux_provision_initial_tenant_owner') && method === 'POST') {
      if (ownerRpcMode === 'second-owner-conflict') {
        return response({
          code: 'P0001',
          message: 'TENANT_ALREADY_HAS_ACTIVE_OWNER',
          details: null,
          hint: null,
        }, 409);
      }
      return response([{
        id: 'eeee0001-0000-4000-8000-000000000001',
        tenant_id: 'cccc0001-0000-4000-8000-000000000001',
        app_user_id: userRow.id,
        role_id: 'dddd0001-0000-4000-8000-000000000001',
        status: 'active',
        created_at: '2026-11-09T00:03:00.000Z',
        updated_at: '2026-11-09T00:03:00.000Z',
      }]);
    }
    if (url.pathname.endsWith('/audit_logs') && method === 'GET') {
      return response([{ id: 'ffff0001-0000-4000-8000-000000000001' }]);
    }
    if (url.pathname.endsWith('/audit_logs') && method === 'POST') {
      return response([body]);
    }
    return response({ error: 'unhandled test route', path: url.pathname, method }, 500);
  };

  try {
    const repository = new SupabaseAdminRestRepository({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-secret',
    });

    // New bootstrap insert: only real app_users columns may be sent.
    const created = await repository.upsertAppUserOnBootstrap({
      firebaseUid: 'opaque_firebase_uid_01',
      email: 'owner@example.invalid',
      displayName: 'Tenant Owner',
      now: new Date('2026-11-09T00:00:00.000Z'),
    });
    assert(created.created, 'first bootstrap reports created=true');
    const insertCall = calls.find((call) => call.method === 'POST' && call.url.pathname.endsWith('/app_users'));
    assert(Boolean(insertCall), 'first bootstrap inserts app_users');
    const insertBody = insertCall!.body as Record<string, unknown>;
    for (const key of ['firebase_uid', 'email', 'display_name', 'status', 'last_seen_at']) {
      assert(key in insertBody, `app_users insert contains ${key}`);
    }
    for (const forbidden of ['email_verified', 'avatar_url', 'locale', 'avatarPath']) {
      assert(!(forbidden in insertBody), `app_users insert excludes nonexistent column ${forbidden}`);
    }
    assert(insertCall!.headers.get('authorization') === 'Bearer server-only-test-secret', 'service key stays on server adapter request');

    // Existing bootstrap PATCH must use the same actual row contract.
    upsertMode = 'existing';
    const updated = await repository.upsertAppUserOnBootstrap({
      firebaseUid: userRow.firebase_uid,
      email: 'owner+updated@example.invalid',
      now: new Date('2026-11-09T00:01:00.000Z'),
    });
    assert(!updated.created, 'existing bootstrap reports created=false');
    const patch = calls.find((call) => call.method === 'PATCH' && call.url.pathname.endsWith('/app_users'));
    assert(Boolean(patch), 'existing bootstrap patches app_users');
    const patchBody = patch!.body as Record<string, unknown>;
    assert('last_seen_at' in patchBody && 'email' in patchBody, 'patch updates known columns');
    for (const forbidden of ['email_verified', 'avatar_url', 'locale']) {
      assert(!(forbidden in patchBody), `app_users patch excludes nonexistent column ${forbidden}`);
    }

    // Membership resolver: real app_user_id plus relation through role_permissions.permission_id.
    const memberships = await repository.listActiveMembershipsForUser(userRow.id);
    assert(memberships.length === 1, 'active tenant membership mapped');
    assert(memberships[0].tenant_slug === 'arasb-diesel', 'tenant slug derived from tenants row');
    assert(memberships[0].role_slug === 'tenant_owner', 'role slug derived from roles.name');
    assert(memberships[0].permissions.length === 17, 'all 17 canonical permission keys mapped');
    const membershipCall = calls.find((call) => call.url.pathname.endsWith('/memberships'))!;
    assert(membershipCall.url.searchParams.get('app_user_id') === `eq.${userRow.id}`, 'membership filter uses app_user_id');
    const membershipSelect = membershipCall.url.searchParams.get('select') ?? '';
    assert(membershipSelect.includes('role_permissions(permissions(key))'), 'membership join resolves permission_id via permissions.key');
    assert(!membershipSelect.includes('permission_key') && !membershipSelect.includes('is_default'), 'membership query excludes legacy columns');

    // Role resolver must return actual role row shape and actual permission relation.
    const role = await repository.getRoleWithPermissions(
      'cccc0001-0000-4000-8000-000000000001',
      'dddd0001-0000-4000-8000-000000000001',
    );
    assert(role?.role.name === 'tenant_owner', 'role row maps real roles.name');
    assert(role.permissions.length === 17, 'role permissions use permission catalog');
    const roleCall = calls.find((call) => call.url.pathname.endsWith('/roles'))!;
    const roleSelect = roleCall.url.searchParams.get('select') ?? '';
    assert(roleSelect.includes('role_permissions(permissions(key))'), 'role query joins permissions table');
    assert(!roleSelect.includes('hierarchy_level') && !roleSelect.includes('slug,'), 'role query excludes absent columns');

    // Real first-owner adapter reads the active tenant and exact verified app user.
    const activeTenant = await repository.findActiveTenantBySlug(' ARASB-DIESEL ');
    assert(activeTenant?.id === 'cccc0001-0000-4000-8000-000000000001', 'first-owner tenant resolver normalizes and scopes the active slug');
    const activeOwnerUser = await repository.findActiveAppUserByUidAndEmail(
      userRow.firebase_uid,
      'OWNER@EXAMPLE.INVALID',
    );
    assert(activeOwnerUser?.id === userRow.id, 'first-owner identity requires exact Firebase UID, active user and normalized email');
    const canonicalOwnerRole = await repository.findCanonicalSystemRoleForTenant(
      activeTenant!.id,
      'tenant_owner',
    );
    assert(canonicalOwnerRole?.is_system === true, 'first-owner role resolver requires canonical system owner role');

    const tenantMemberships = await repository.listTenantMembershipsWithRoles(activeTenant!.id);
    assert(tenantMemberships.length === 1, 'first-owner adapter lists tenant membership rows');
    assert(tenantMemberships[0].membership.app_user_id === userRow.id, 'first-owner membership includes app_user_id');
    assert(tenantMemberships[0].roleName === 'tenant_owner', 'first-owner membership resolves roles.name');

    const firstOwnerMembership = await repository.insertInitialOwnerMembership({
      tenantId: activeTenant!.id,
      appUserId: userRow.id,
      roleId: canonicalOwnerRole!.id,
      firebaseUid: userRow.firebase_uid,
      normalizedEmail: 'owner@example.invalid',
      operatorId: 'operator-unit-test',
      reason: 'unit test for the atomic service-role RPC adapter',
      nowIso: '2026-11-09T00:03:00.000Z',
    });
    assert(firstOwnerMembership.id === 'eeee0001-0000-4000-8000-000000000001', 'owner RPC returns the persisted membership');
    const ownerRpcCall = calls.find((call) => call.url.pathname.endsWith('/rpc/radmux_provision_initial_tenant_owner'))!;
    const ownerRpcBody = ownerRpcCall.body as Record<string, unknown>;
    assert(ownerRpcBody.p_firebase_uid === userRow.firebase_uid, 'owner RPC receives verified Firebase UID');
    assert(ownerRpcBody.p_verified_email === 'owner@example.invalid', 'owner RPC receives normalized verified email');
    assert(ownerRpcBody.p_operator_id === 'operator-unit-test' && ownerRpcBody.p_reason, 'owner RPC is operator-attributed');
    assert(ownerRpcCall.headers.get('authorization') === 'Bearer server-only-test-secret', 'owner RPC is server-role only');
    assert(await repository.hasInitialOwnerProvisionAuditLog(activeTenant!.id, firstOwnerMembership.id), 'atomic owner RPC audit record is visible after commit');

    // A concurrent second-owner attempt must remain a typed conflict, not an opaque 500.
    ownerRpcMode = 'second-owner-conflict';
    let secondOwnerConflict = '';
    try {
      await repository.insertInitialOwnerMembership({
        tenantId: activeTenant!.id,
        appUserId: userRow.id,
        roleId: canonicalOwnerRole!.id,
        firebaseUid: userRow.firebase_uid,
        normalizedEmail: 'owner@example.invalid',
        operatorId: 'operator-unit-test',
        reason: 'verify the atomic second-owner race mapping',
        nowIso: '2026-11-09T00:04:00.000Z',
      });
    } catch (error) {
      secondOwnerConflict = error instanceof Error ? error.message : String(error);
    }
    assert(secondOwnerConflict.includes('TENANT_ALREADY_HAS_ACTIVE_OWNER'), 'SQL second-owner conflict remains a typed, safe application error');

    // Audit writer maps to exact append-only ledger column names.
    const audit = buildAuditLogRecord({
      tenantId: 'cccc0001-0000-4000-8000-000000000001',
      actorId: userRow.id,
      actorType: 'user',
      action: 'identity.bootstrap',
      resourceType: 'app_users',
      resourceId: userRow.id,
      requestId: 'req-u0-2-test',
      metadata: { sign_in_provider: 'password', role_name: 'tenant_owner' },
      now: new Date('2026-11-09T00:02:00.000Z'),
    });
    const persisted = await repository.appendAuditLog(audit);
    assert(persisted.resource_type === 'app_users', 'audit resource_type matches SQL');
    assert('metadata_redacted' in persisted, 'audit uses metadata_redacted');
    const auditCall = calls.find((call) => call.url.pathname.endsWith('/audit_logs') && call.method === 'POST')!;
    const auditBody = auditCall.body as Record<string, unknown>;
    for (const required of ['tenant_id','actor_type','actor_id','action','resource_type','resource_id','request_id','metadata_redacted','created_at']) {
      assert(required in auditBody, `audit insert contains ${required}`);
    }
    for (const forbidden of ['actor_user_id','actor_firebase_uid','target_type','target_id','metadata_json','ip_hash','user_agent_summary']) {
      assert(!(forbidden in auditBody), `audit insert excludes legacy column ${forbidden}`);
    }

    // In-memory adapter also uses actual schema row names and no default-membership flag.
    const memory = new InMemoryFoundationRepository();
    const memoryUser = (await memory.upsertAppUserOnBootstrap({
      firebaseUid: 'in_memory_uid_01',
      email: 'member@example.invalid',
    })).user;
    assert(Boolean(memoryUser.display_name) && memoryUser.avatar_path === null, 'memory adapter supplies required display_name and nullable avatar_path');

    console.log('PASS: Supabase REST repository schema contract (bootstrap, membership joins, role permissions, audit ledger).');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void run();
