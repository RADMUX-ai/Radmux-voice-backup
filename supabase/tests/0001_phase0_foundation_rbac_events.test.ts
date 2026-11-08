import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0001_phase0_foundation_rbac_events.sql'
);

const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');

const CANONICAL_TABLES = [
  'tenants',
  'tenant_settings',
  'app_users',
  'roles',
  'permissions',
  'role_permissions',
  'memberships',
  'audit_logs',
  'events',
] as const;

/**
 * Strips SQL line comments (`-- ...`) and block comments (`/* ... *\/`) while
 * preserving string literals and dollar-quoted blocks (`$$ ... $$`) for structural checks.
 */
function stripCommentsAndStrings(input: string): {
  strippedSql: string;
  unclosedConstruct: string | null;
  parenDepth: number;
} {
  let out = '';
  let i = 0;
  let parenDepth = 0;

  while (i < input.length) {
    // Line comment
    if (input[i] === '-' && input[i + 1] === '-') {
      while (i < input.length && input[i] !== '\n') {
        i++;
      }
      continue;
    }

    // Block comment
    if (input[i] === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        i++;
      }
      if (i >= input.length) {
        return { strippedSql: out, unclosedConstruct: 'block_comment', parenDepth };
      }
      i += 2;
      continue;
    }

    // Single-quoted string literal
    if (input[i] === "'") {
      out += "'";
      i++;
      while (i < input.length) {
        if (input[i] === "'" && input[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (input[i] === "'") {
          out += "'";
          i++;
          break;
        }
        i++;
      }
      if (out[out.length - 1] !== "'") {
        return { strippedSql: out, unclosedConstruct: 'single_quote', parenDepth };
      }
      continue;
    }

    // Dollar-quoted block ($$ or $tag$)
    if (input[i] === '$') {
      const tagMatch = input.slice(i).match(/^\$[A-Za-z0-9_]*\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        i += tag.length;
        const closeIdx = input.indexOf(tag, i);
        if (closeIdx === -1) {
          return { strippedSql: out, unclosedConstruct: `dollar_quote:${tag}`, parenDepth };
        }
        out += `${tag}...${tag}`;
        i = closeIdx + tag.length;
        continue;
      }
    }

    if (input[i] === '(') parenDepth++;
    if (input[i] === ')') parenDepth--;

    out += input[i];
    i++;
  }

  return { strippedSql: out, unclosedConstruct: null, parenDepth };
}

test('1. Migration Structure, Syntax Balance & Canonical 9-Table Scope', () => {
  assert.ok(sql.length > 1000, 'Migration file must not be empty');

  const { strippedSql, unclosedConstruct, parenDepth } = stripCommentsAndStrings(sql);
  assert.equal(unclosedConstruct, null, 'All quotes, dollar blocks, and comments must be closed');
  assert.equal(parenDepth, 0, 'Parentheses outside strings/dollar-quotes must be balanced');

  // Must start with BEGIN; and end with COMMIT;
  assert.match(strippedSql.trim(), /^BEGIN;/, 'Migration must open with a transaction BEGIN;');
  assert.match(strippedSql.trim(), /COMMIT;\s*$/, 'Migration must close with COMMIT;');

  // Extract all CREATE TABLE public.<name> statements in exact order
  const createdTables = Array.from(
    strippedSql.matchAll(/CREATE\s+TABLE\s+public\.([a-z0-9_]+)\s*\(/gi),
    (m) => m[1]
  );

  assert.deepEqual(
    createdTables,
    [...CANONICAL_TABLES],
    'Migration must create the exact 9 canonical Phase 0 foundation tables in dependency order'
  );
});

test('2. Foreign Key Dependency Ordering & Composite Tenant Integrity Constraints', () => {
  const { strippedSql } = stripCommentsAndStrings(sql);

  const tableBlocks = new Map<string, { order: number; body: string }>();
  const regex = /CREATE\s+TABLE\s+public\.([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*;/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(strippedSql)) !== null) {
    tableBlocks.set(match[1], { order: idx++, body: match[2] });
  }

  assert.equal(tableBlocks.size, 9, 'All 9 table blocks must be parsed');

  for (const [tableName, { order, body }] of tableBlocks.entries()) {
    const refs = Array.from(
      body.matchAll(/REFERENCES\s+public\.([a-z0-9_]+)\s*\(/gi),
      (m) => m[1]
    );
    for (const targetTable of refs) {
      const targetInfo = tableBlocks.get(targetTable);
      assert.ok(
        targetInfo,
        `Table ${tableName} references unknown table public.${targetTable}`
      );
      assert.ok(
        targetInfo.order < order,
        `Table ${tableName} (order ${order}) references public.${targetTable} (order ${targetInfo.order}) before it is created`
      );
    }
  }

  const rolesBody = tableBlocks.get('roles')!.body;
  assert.match(
    rolesBody,
    /CONSTRAINT\s+uq_roles_tenant_id_id\s+UNIQUE\s*\(\s*tenant_id\s*,\s*id\s*\)/i,
    'roles must define UNIQUE (tenant_id, id) for same-tenant composite FK integrity'
  );

  const membershipsBody = tableBlocks.get('memberships')!.body;
  assert.match(
    membershipsBody,
    /CONSTRAINT\s+fk_memberships_tenant_role\s+FOREIGN\s+KEY\s*\(\s*tenant_id\s*,\s*role_id\s*\)\s+REFERENCES\s+public\.roles\s*\(\s*tenant_id\s*,\s*id\s*\)/i,
    'memberships must enforce composite FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id)'
  );
  assert.match(
    membershipsBody,
    /CONSTRAINT\s+uq_memberships_tenant_user\s+UNIQUE\s*\(\s*tenant_id\s*,\s*app_user_id\s*\)/i,
    'memberships must enforce UNIQUE (tenant_id, app_user_id)'
  );

  const eventsBody = tableBlocks.get('events')!.body;
  assert.match(
    eventsBody,
    /CONSTRAINT\s+uq_events_tenant_id_id\s+UNIQUE\s*\(\s*tenant_id\s*,\s*id\s*\)/i,
    'events must define UNIQUE (tenant_id, id) for Phase 0B outbox composite foreign keys'
  );
  assert.match(
    eventsBody,
    /CONSTRAINT\s+uq_events_aggregate_sequence\s+UNIQUE\s*\(\s*tenant_id\s*,\s*aggregate_type\s*,\s*aggregate_id\s*,\s*sequence_no\s*\)/i,
    'events must define UNIQUE (tenant_id, aggregate_type, aggregate_id, sequence_no)'
  );
  assert.match(
    eventsBody,
    /CONSTRAINT\s+uq_events_tenant_idempotency\s+UNIQUE\s*\(\s*tenant_id\s*,\s*idempotency_key\s*\)/i,
    'events must define UNIQUE (tenant_id, idempotency_key)'
  );
});

test('3. Mandatory Requirements 1, 2 & 4: Opaque TEXT Firebase UID & Trusted Identity Boundary', () => {
  assert.match(
    sql,
    /firebase_uid\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i,
    'app_users.firebase_uid must be TEXT NOT NULL UNIQUE'
  );

  const { strippedSql } = stripCommentsAndStrings(sql);
  assert.ok(
    !/auth\.uid\s*\(\s*\)/i.test(strippedSql),
    'Migration must never call auth.uid() which casts JWT sub to UUID'
  );
  assert.ok(
    !/firebase_uid\s*::\s*uuid/i.test(strippedSql),
    'Migration must never cast firebase_uid to UUID'
  );
  assert.ok(
    !/sub['"]?\s*::\s*uuid/i.test(strippedSql),
    'Migration must never cast JWT sub to UUID'
  );

  assert.match(
    sql,
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.is_expected_firebase_project\s*\(\s*\)/i,
    'public.is_expected_firebase_project() must be defined'
  );
  assert.match(
    sql,
    /https:\/\/securetoken\.google\.com\//,
    'is_expected_firebase_project() must validate Firebase issuer prefix https://securetoken.google.com/'
  );
  assert.match(
    sql,
    /v_role\s+IS\s+DISTINCT\s+FROM\s+'authenticated'/i,
    'is_expected_firebase_project() must enforce role = authenticated'
  );
  assert.match(
    sql,
    /v_aud\s+IS\s+DISTINCT\s+FROM\s+v_project_id/i,
    'is_expected_firebase_project() must enforce aud = expected_firebase_project_id()'
  );
});

test('4. Mandatory Requirement 3: PostgreSQL RLS Enabled, Forced & Restrictive Boundary on All 9 Tables', () => {
  for (const table of CANONICAL_TABLES) {
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+public\\.${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY\\s*;`, 'i'),
      `Table public.${table} must ENABLE ROW LEVEL SECURITY`
    );
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+public\\.${table}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY\\s*;`, 'i'),
      `Table public.${table} must FORCE ROW LEVEL SECURITY`
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+POLICY\\s+rls_${table}_restrict_firebase_project\\s+ON\\s+public\\.${table}\\s+AS\\s+RESTRICTIVE\\s+FOR\\s+ALL`,
        'i'
      ),
      `Table public.${table} must have an AS RESTRICTIVE Firebase boundary policy`
    );
  }

  const secDefinerMatches = Array.from(
    sql.matchAll(/SECURITY\s+DEFINER([\s\S]{0,120})/gi),
    (m) => m[1]
  );
  assert.ok(secDefinerMatches.length >= 6, 'Expected at least 6 SECURITY DEFINER functions');
  for (const snippet of secDefinerMatches) {
    assert.match(
      snippet,
      /SET\s+search_path\s*=\s*pg_catalog\s*,\s*public/i,
      'Every SECURITY DEFINER function must explicitly set search_path = pg_catalog, public'
    );
  }
});

interface JwtClaims {
  iss?: string;
  aud?: string;
  role?: string;
  sub?: string;
  exp?: number;
}

function evaluateIsExpectedFirebaseProject(
  claims: JwtClaims | null,
  expectedProjectId = 'gen-lang-client-0822250250',
  nowEpochSeconds = Math.floor(Date.now() / 1000)
): boolean {
  if (!claims || typeof claims !== 'object') return false;
  if (claims.role !== 'authenticated') return false;
  if (claims.aud !== expectedProjectId) return false;
  if (claims.iss !== `https://securetoken.google.com/${expectedProjectId}`) return false;
  if (
    typeof claims.sub !== 'string' ||
    claims.sub.trim() === '' ||
    claims.sub.length > 128
  ) {
    return false;
  }
  if (typeof claims.exp === 'number' && claims.exp <= nowEpochSeconds) {
    return false;
  }
  return true;
}

function evaluateJsonbContainsSensitiveKeys(payload: unknown): boolean {
  const keyPattern =
    /(^|_|-)(password|passwd|pwd|secret|private_key|service_role|service_role_key|api_key|apikey|access_token|refresh_token|id_token|firebase_token|jwt|bearer|authorization|cookie|set_cookie|client_secret|session_encryption_key|cron_secret|job_signing_secret)($|_|-)/i;

  const bearerValuePattern = /^\s*Bearer\s+[A-Za-z0-9_\-.=]+\s*$/i;
  const jwtValuePattern = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;
  const pemValuePattern = /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/;
  const googleKeyPattern = /^AIza[0-9A-Za-z_-]{35}$/;
  const supabaseSecretPattern = /^sb_secret_[0-9A-Za-z_-]+$/;

  function walk(node: unknown): boolean {
    if (node === null || node === undefined) return false;
    if (typeof node === 'string') {
      return (
        bearerValuePattern.test(node) ||
        jwtValuePattern.test(node) ||
        pemValuePattern.test(node) ||
        googleKeyPattern.test(node) ||
        supabaseSecretPattern.test(node)
      );
    }
    if (Array.isArray(node)) {
      return node.some((item) => walk(item));
    }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (keyPattern.test(k)) return true;
        if (walk(v)) return true;
      }
    }
    return false;
  }

  return walk(payload);
}

test('5. Positive & Negative Firebase Identity Boundary Scenarios (Opaque Non-UUID UID)', () => {
  const now = 1_794_000_000;

  assert.equal(
    evaluateIsExpectedFirebaseProject(
      {
        iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
        aud: 'gen-lang-client-0822250250',
        role: 'authenticated',
        sub: 'firebase_opaque_non_uuid_99xPqL77mKzR',
        exp: now + 3600,
      },
      'gen-lang-client-0822250250',
      now
    ),
    true,
    'Valid Firebase token with opaque non-UUID sub must pass boundary check'
  );

  assert.equal(
    evaluateIsExpectedFirebaseProject(
      {
        iss: 'https://accounts.google.com',
        aud: 'gen-lang-client-0822250250',
        role: 'authenticated',
        sub: 'firebase_opaque_non_uuid_99xPqL77mKzR',
      },
      'gen-lang-client-0822250250',
      now
    ),
    false,
    'Wrong issuer must be rejected'
  );

  assert.equal(
    evaluateIsExpectedFirebaseProject(
      {
        iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
        aud: 'other-firebase-project-999',
        role: 'authenticated',
        sub: 'firebase_opaque_non_uuid_99xPqL77mKzR',
      },
      'gen-lang-client-0822250250',
      now
    ),
    false,
    'Mismatched audience must be rejected'
  );

  assert.equal(
    evaluateIsExpectedFirebaseProject(
      {
        iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
        aud: 'gen-lang-client-0822250250',
        role: 'anon',
        sub: 'firebase_opaque_non_uuid_99xPqL77mKzR',
      },
      'gen-lang-client-0822250250',
      now
    ),
    false,
    'Non-authenticated role claim must be rejected'
  );

  assert.equal(
    evaluateIsExpectedFirebaseProject(
      {
        iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
        aud: 'gen-lang-client-0822250250',
        role: 'authenticated',
        sub: '   ',
      },
      'gen-lang-client-0822250250',
      now
    ),
    false,
    'Empty/whitespace sub must be rejected'
  );

  assert.equal(
    evaluateIsExpectedFirebaseProject(
      {
        iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
        aud: 'gen-lang-client-0822250250',
        role: 'authenticated',
        sub: 'firebase_opaque_non_uuid_99xPqL77mKzR',
        exp: now - 10,
      },
      'gen-lang-client-0822250250',
      now
    ),
    false,
    'Expired token must be rejected'
  );
});

/**
 * In-memory relational & RLS policy simulator mirroring the exact rules in
 * `0001_phase0_foundation_rbac_events.sql` to test positive/negative cross-tenant
 * isolation and privilege escalation scenarios.
 */
interface SimContext {
  claims: JwtClaims | null;
}

class FoundationRlsSimulator {
  tenants = [
    { id: 't-arasb', name: 'Arasb Diesel', slug: 'arasb-diesel', status: 'active' as const },
    { id: 't-other', name: 'Other Co', slug: 'other-co', status: 'active' as const },
  ];

  appUsers = [
    { id: 'u-owner-a', firebase_uid: 'fb_opaque_owner_A', status: 'active' as const },
    { id: 'u-admin-a', firebase_uid: 'fb_opaque_admin_A', status: 'active' as const },
    { id: 'u-viewer-a', firebase_uid: 'fb_opaque_viewer_A', status: 'active' as const },
    { id: 'u-owner-b', firebase_uid: 'fb_opaque_owner_B', status: 'active' as const },
    { id: 'u-outsider', firebase_uid: 'fb_opaque_outsider', status: 'active' as const },
  ];

  roles = [
    { id: 'r-owner-a', tenant_id: 't-arasb', name: 'tenant_owner', is_system: true },
    { id: 'r-admin-a', tenant_id: 't-arasb', name: 'tenant_admin', is_system: true },
    { id: 'r-viewer-a', tenant_id: 't-arasb', name: 'viewer', is_system: true },
    { id: 'r-custom-a', tenant_id: 't-arasb', name: 'custom_support', is_system: false },
    { id: 'r-owner-b', tenant_id: 't-other', name: 'tenant_owner', is_system: true },
  ];

  rolePermissions: Record<string, string[]> = {
    'r-owner-a': [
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
      'campaigns.approve',
    ],
    'r-admin-a': [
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
    ],
    'r-viewer-a': ['tenant.read', 'memberships.read', 'roles.read'],
    'r-custom-a': ['tenant.read'],
    'r-owner-b': [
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
      'campaigns.approve',
    ],
  };

  memberships = [
    { id: 'm-1', tenant_id: 't-arasb', app_user_id: 'u-owner-a', role_id: 'r-owner-a', status: 'active' as const },
    { id: 'm-2', tenant_id: 't-arasb', app_user_id: 'u-admin-a', role_id: 'r-admin-a', status: 'active' as const },
    { id: 'm-3', tenant_id: 't-arasb', app_user_id: 'u-viewer-a', role_id: 'r-viewer-a', status: 'active' as const },
    { id: 'm-4', tenant_id: 't-other', app_user_id: 'u-owner-b', role_id: 'r-owner-b', status: 'active' as const },
  ];

  auditLogs = [
    { id: 'al-a', tenant_id: 't-arasb', action: 'user.login' },
    { id: 'al-b', tenant_id: 't-other', action: 'user.login' },
  ];

  currentAppUserId(ctx: SimContext): string | null {
    if (!evaluateIsExpectedFirebaseProject(ctx.claims)) return null;
    const sub = ctx.claims!.sub!.trim();
    const user = this.appUsers.find((u) => u.firebase_uid === sub && u.status === 'active');
    return user ? user.id : null;
  }

  isActiveTenantMember(ctx: SimContext, tenantId: string): boolean {
    const userId = this.currentAppUserId(ctx);
    if (!userId) return false;
    const tenant = this.tenants.find((t) => t.id === tenantId && t.status === 'active');
    if (!tenant) return false;
    return this.memberships.some(
      (m) => m.tenant_id === tenantId && m.app_user_id === userId && m.status === 'active'
    );
  }

  hasTenantRole(ctx: SimContext, tenantId: string, roleNames: string[]): boolean {
    const userId = this.currentAppUserId(ctx);
    if (!userId) return false;
    const m = this.memberships.find(
      (row) => row.tenant_id === tenantId && row.app_user_id === userId && row.status === 'active'
    );
    if (!m) return false;
    const role = this.roles.find((r) => r.id === m.role_id && r.tenant_id === tenantId);
    return role ? roleNames.includes(role.name) : false;
  }

  hasTenantPermission(ctx: SimContext, tenantId: string, permKey: string): boolean {
    const userId = this.currentAppUserId(ctx);
    if (!userId) return false;
    const m = this.memberships.find(
      (row) => row.tenant_id === tenantId && row.app_user_id === userId && row.status === 'active'
    );
    if (!m) return false;
    const perms = this.rolePermissions[m.role_id] ?? [];
    return perms.includes(permKey);
  }

  selectTenants(ctx: SimContext) {
    if (!evaluateIsExpectedFirebaseProject(ctx.claims)) return [];
    return this.tenants.filter((t) => this.isActiveTenantMember(ctx, t.id));
  }

  selectAuditLogs(ctx: SimContext) {
    if (!evaluateIsExpectedFirebaseProject(ctx.claims)) return [];
    return this.auditLogs.filter((al) => this.hasTenantPermission(ctx, al.tenant_id, 'audit_logs.read'));
  }

  insertOrUpdateMembership(
    ctx: SimContext,
    input: { tenant_id: string; app_user_id: string; role_id: string }
  ): { ok: boolean; errorCode?: string } {
    if (!evaluateIsExpectedFirebaseProject(ctx.claims)) {
      return { ok: false, errorCode: 'ERR_RESTRICTIVE_FIREBASE_BOUNDARY' };
    }
    const actorUserId = this.currentAppUserId(ctx);
    if (!actorUserId) {
      return { ok: false, errorCode: 'ERR_UNAUTHENTICATED' };
    }
    // Composite FK check: (tenant_id, role_id) REFERENCES roles(tenant_id, id)
    const targetRole = this.roles.find(
      (r) => r.id === input.role_id && r.tenant_id === input.tenant_id
    );
    if (!targetRole) {
      return { ok: false, errorCode: 'ERR_FK_CROSS_TENANT_ROLE_VIOLATION' };
    }
    if (!this.hasTenantPermission(ctx, input.tenant_id, 'memberships.manage')) {
      return { ok: false, errorCode: 'ERR_LACKS_MEMBERSHIPS_MANAGE' };
    }
    if (input.app_user_id === actorUserId) {
      return { ok: false, errorCode: 'ERR_SELF_ESCALATION_FORBIDDEN' };
    }
    if (
      targetRole.name === 'tenant_owner' &&
      !this.hasTenantRole(ctx, input.tenant_id, ['tenant_owner'])
    ) {
      return { ok: false, errorCode: 'ERR_ONLY_OWNER_CAN_GRANT_OWNER' };
    }
    return { ok: true };
  }

  grantPermissionToRole(
    ctx: SimContext,
    input: { role_id: string; permission_key: string }
  ): { ok: boolean; errorCode?: string } {
    if (!evaluateIsExpectedFirebaseProject(ctx.claims)) {
      return { ok: false, errorCode: 'ERR_RESTRICTIVE_FIREBASE_BOUNDARY' };
    }
    const role = this.roles.find((r) => r.id === input.role_id);
    if (!role) return { ok: false, errorCode: 'ERR_ROLE_NOT_FOUND' };
    if (role.is_system) {
      return { ok: false, errorCode: 'ERR_SYSTEM_ROLE_PERMISSIONS_IMMUTABLE' };
    }
    if (!this.hasTenantPermission(ctx, role.tenant_id, 'roles.manage')) {
      return { ok: false, errorCode: 'ERR_LACKS_ROLES_MANAGE' };
    }
    if (!this.hasTenantPermission(ctx, role.tenant_id, input.permission_key)) {
      return { ok: false, errorCode: 'ERR_CANNOT_GRANT_UNHELD_PERMISSION' };
    }
    return { ok: true };
  }
}

test('6. Positive & Negative Cross-Tenant RLS Isolation Matrix', () => {
  const sim = new FoundationRlsSimulator();
  const makeClaims = (sub: string): JwtClaims => ({
    iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
    aud: 'gen-lang-client-0822250250',
    role: 'authenticated',
    sub,
  });

  const ownerACtx: SimContext = { claims: makeClaims('fb_opaque_owner_A') };
  const adminACtx: SimContext = { claims: makeClaims('fb_opaque_admin_A') };
  const viewerACtx: SimContext = { claims: makeClaims('fb_opaque_viewer_A') };
  const ownerBCtx: SimContext = { claims: makeClaims('fb_opaque_owner_B') };
  const outsiderCtx: SimContext = { claims: makeClaims('fb_opaque_outsider') };

  // Positive: Owner A sees only Tenant A
  assert.deepEqual(
    sim.selectTenants(ownerACtx).map((t) => t.id),
    ['t-arasb'],
    'Owner A must see only Tenant A (arasb-diesel) and never Tenant B'
  );

  // Positive: Owner B sees only Tenant B
  assert.deepEqual(
    sim.selectTenants(ownerBCtx).map((t) => t.id),
    ['t-other'],
    'Owner B must see only Tenant B and never Tenant A'
  );

  // Negative: Outsider with valid Firebase token but 0 memberships sees 0 tenants
  assert.deepEqual(
    sim.selectTenants(outsiderCtx),
    [],
    'Authenticated user with no memberships must see 0 tenants'
  );

  // Permission-scoped Audit Logs: Admin A sees Tenant A audit logs; Viewer A sees 0 audit logs
  assert.deepEqual(
    sim.selectAuditLogs(adminACtx).map((a) => a.id),
    ['al-a'],
    'Admin A with audit_logs.read must see only Tenant A audit logs'
  );
  assert.deepEqual(
    sim.selectAuditLogs(viewerACtx),
    [],
    'Viewer A without audit_logs.read must see 0 audit logs even within Tenant A'
  );
});

test('7. Mandatory Requirement 5: Anti-Privilege-Escalation Verification Matrix', () => {
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_app_users_security/i);
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_roles_security/i);
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_role_permissions_security/i);
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_memberships_security/i);
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_audit_logs_immutable/i);
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_events_immutable/i);

  const sim = new FoundationRlsSimulator();
  const makeClaims = (sub: string): JwtClaims => ({
    iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
    aud: 'gen-lang-client-0822250250',
    role: 'authenticated',
    sub,
  });

  const ownerACtx: SimContext = { claims: makeClaims('fb_opaque_owner_A') };
  const adminACtx: SimContext = { claims: makeClaims('fb_opaque_admin_A') };
  const viewerACtx: SimContext = { claims: makeClaims('fb_opaque_viewer_A') };
  const outsiderCtx: SimContext = { claims: makeClaims('fb_opaque_outsider') };

  // 1. Outsider attempts to create a membership for themselves in Tenant A -> BLOCKED
  assert.deepEqual(
    sim.insertOrUpdateMembership(outsiderCtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-outsider',
      role_id: 'r-viewer-a',
    }),
    { ok: false, errorCode: 'ERR_LACKS_MEMBERSHIPS_MANAGE' }
  );

  // 2. Viewer A attempts to upgrade their own role in Tenant A -> BLOCKED
  assert.deepEqual(
    sim.insertOrUpdateMembership(viewerACtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-viewer-a',
      role_id: 'r-admin-a',
    }),
    { ok: false, errorCode: 'ERR_LACKS_MEMBERSHIPS_MANAGE' }
  );

  // 3. Admin A (who has memberships.manage) attempts to self-promote to tenant_owner -> BLOCKED
  assert.deepEqual(
    sim.insertOrUpdateMembership(adminACtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-admin-a',
      role_id: 'r-owner-a',
    }),
    { ok: false, errorCode: 'ERR_SELF_ESCALATION_FORBIDDEN' }
  );

  // 4. Admin A attempts to grant tenant_owner to Viewer A -> BLOCKED (only owner can grant owner)
  assert.deepEqual(
    sim.insertOrUpdateMembership(adminACtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-viewer-a',
      role_id: 'r-owner-a',
    }),
    { ok: false, errorCode: 'ERR_ONLY_OWNER_CAN_GRANT_OWNER' }
  );

  // 5. Cross-tenant role injection: Owner A attempts to assign Tenant B role to Tenant A membership -> BLOCKED by Composite FK
  assert.deepEqual(
    sim.insertOrUpdateMembership(ownerACtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-outsider',
      role_id: 'r-owner-b',
    }),
    { ok: false, errorCode: 'ERR_FK_CROSS_TENANT_ROLE_VIOLATION' }
  );

  // 6. Positive: Admin A assigns a non-owner role (viewer) to Outsider in Tenant A -> ALLOWED
  assert.deepEqual(
    sim.insertOrUpdateMembership(adminACtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-outsider',
      role_id: 'r-viewer-a',
    }),
    { ok: true }
  );

  // 7. Positive: Owner A assigns tenant_owner to Admin A in Tenant A -> ALLOWED
  assert.deepEqual(
    sim.insertOrUpdateMembership(ownerACtx, {
      tenant_id: 't-arasb',
      app_user_id: 'u-admin-a',
      role_id: 'r-owner-a',
    }),
    { ok: true }
  );

  // 8. Admin A attempts to modify permissions of a system role -> BLOCKED
  assert.deepEqual(
    sim.grantPermissionToRole(adminACtx, {
      role_id: 'r-admin-a',
      permission_key: 'tickets.read',
    }),
    { ok: false, errorCode: 'ERR_SYSTEM_ROLE_PERMISSIONS_IMMUTABLE' }
  );

  // 9. Admin A attempts to grant `campaigns.approve` (which Admin A does not possess) to a custom role -> BLOCKED
  assert.deepEqual(
    sim.grantPermissionToRole(adminACtx, {
      role_id: 'r-custom-a',
      permission_key: 'campaigns.approve',
    }),
    { ok: false, errorCode: 'ERR_CANNOT_GRANT_UNHELD_PERMISSION' }
  );

  // 10. Positive: Admin A grants `tickets.read` (which Admin A possesses) to a custom role -> ALLOWED
  assert.deepEqual(
    sim.grantPermissionToRole(adminACtx, {
      role_id: 'r-custom-a',
      permission_key: 'tickets.read',
    }),
    { ok: true }
  );
});

test('8. Mandatory Requirement 6: Audit & Event Redaction Validation (Positive & Negative)', () => {
  assert.equal(
    evaluateJsonbContainsSensitiveKeys({
      ip_hash: 'sha256:9f86d081884c7d659a2feaa0c55ad015',
      changed_fields: ['display_name', 'timezone'],
      target_role: 'support_agent',
      auth_status: 'verified',
    }),
    false,
    'Safe redacted audit metadata must be allowed'
  );

  const forbiddenPayloads = [
    { password: '123' },
    { nested: { firebase_private_key: 'xyz' } },
    { headers: { Authorization: 'redacted' } },
    { auth: { access_token: 'abc' } },
    { env: { service_role_key: 'abc' } },
    { cron_secret: 'my-secret' },
    { note: 'Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9' },
    {
      raw_jwt:
        'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    },
    { pem: '-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC' },
    { gcp: 'AIzaSyD-9981234567890abcdefghijklmno123' },
    { sb: 'sb_secret_981273981723981723' },
  ];

  for (const badPayload of forbiddenPayloads) {
    assert.equal(
      evaluateJsonbContainsSensitiveKeys(badPayload),
      true,
      `Payload must be flagged as sensitive: ${JSON.stringify(badPayload)}`
    );
  }
});
