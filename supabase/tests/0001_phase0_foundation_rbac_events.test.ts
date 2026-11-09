import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * NOTE ON TEST CLASSIFICATION:
 * This suite performs:
 *   (A) Exact SQL Source & AST/Pattern Verification on `20261108222538_phase0_foundation_rbac_events.sql`
 *       and `0001_phase0_foundation_rls_isolation_test.sql`.
 *   (B) Deterministic Reference Logic Simulation of the SQL functions, triggers, and RLS policies.
 * It is NOT a live PostgreSQL database engine execution. Live PostgreSQL execution
 * requires a running `postgres`/`psql` instance and is tracked separately.
 */

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/20261108222538_phase0_foundation_rbac_events.sql'
);

const SQL_TEST_PATH = path.resolve(
  process.cwd(),
  'supabase/tests/0001_phase0_foundation_rls_isolation_test.sql'
);

const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
const sqlIntegrationTest = fs.readFileSync(SQL_TEST_PATH, 'utf8');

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

function stripCommentsAndStrings(input: string): {
  strippedSql: string;
  unclosedConstruct: string | null;
  parenDepth: number;
} {
  let out = '';
  let i = 0;
  let parenDepth = 0;

  while (i < input.length) {
    if (input[i] === '-' && input[i + 1] === '-') {
      while (i < input.length && input[i] !== '\n') {
        i++;
      }
      continue;
    }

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

function extractSqlFunctionBody(fullSql: string, functionName: string): string {
  const escaped = functionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${escaped}\\s*\\([\\s\\S]*?AS\\s*\\$\\$([\\s\\S]*?)\\$\\$\\s*;`,
    'i'
  );
  const match = fullSql.match(re);
  assert.ok(match, `Function public.${functionName} must exist in migration SQL`);
  return match[1];
}

test('1. Migration & SQL Integration Test Structure, Syntax Balance & Canonical 9-Table Scope', () => {
  assert.ok(sql.length > 1000, 'Migration file must not be empty');
  assert.ok(sqlIntegrationTest.length > 1000, 'SQL integration test file must not be empty');

  const migCheck = stripCommentsAndStrings(sql);
  assert.equal(migCheck.unclosedConstruct, null, 'Migration SQL quotes/dollar-blocks/comments must be closed');
  assert.equal(migCheck.parenDepth, 0, 'Migration SQL parentheses must be balanced');
  assert.match(migCheck.strippedSql.trim(), /^BEGIN;/, 'Migration must open with BEGIN;');
  assert.match(migCheck.strippedSql.trim(), /COMMIT;\s*$/, 'Migration must close with COMMIT;');

  const testCheck = stripCommentsAndStrings(sqlIntegrationTest);
  assert.equal(testCheck.unclosedConstruct, null, 'SQL integration test quotes/dollar-blocks/comments must be closed');
  assert.equal(testCheck.parenDepth, 0, 'SQL integration test parentheses must be balanced');
  assert.match(testCheck.strippedSql.trim(), /^BEGIN;/, 'SQL integration test must open with BEGIN;');
  assert.match(testCheck.strippedSql.trim(), /ROLLBACK;\s*$/, 'SQL integration test must close with ROLLBACK;');

  const createdTables = Array.from(
    migCheck.strippedSql.matchAll(/CREATE\s+TABLE\s+public\.([a-z0-9_]+)\s*\(/gi),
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
      assert.ok(targetInfo, `Table ${tableName} references unknown table public.${targetTable}`);
      assert.ok(
        targetInfo.order < order,
        `Table ${tableName} (order ${order}) references public.${targetTable} (order ${targetInfo.order}) before it is created`
      );
    }
  }

  const rolesBody = tableBlocks.get('roles')!.body;
  assert.match(
    rolesBody,
    /CONSTRAINT\s+uq_roles_tenant_id_id\s+UNIQUE\s*\(\s*tenant_id\s*,\s*id\s*\)/i
  );

  const membershipsBody = tableBlocks.get('memberships')!.body;
  assert.match(
    membershipsBody,
    /CONSTRAINT\s+fk_memberships_tenant_role\s+FOREIGN\s+KEY\s*\(\s*tenant_id\s*,\s*role_id\s*\)\s+REFERENCES\s+public\.roles\s*\(\s*tenant_id\s*,\s*id\s*\)/i
  );
  assert.match(
    membershipsBody,
    /CONSTRAINT\s+uq_memberships_tenant_user\s+UNIQUE\s*\(\s*tenant_id\s*,\s*app_user_id\s*\)/i
  );

  const eventsBody = tableBlocks.get('events')!.body;
  assert.match(eventsBody, /CONSTRAINT\s+uq_events_tenant_id_id\s+UNIQUE\s*\(\s*tenant_id\s*,\s*id\s*\)/i);
  assert.match(
    eventsBody,
    /CONSTRAINT\s+uq_events_aggregate_sequence\s+UNIQUE\s*\(\s*tenant_id\s*,\s*aggregate_type\s*,\s*aggregate_id\s*,\s*sequence_no\s*\)/i
  );
  assert.match(
    eventsBody,
    /CONSTRAINT\s+uq_events_tenant_idempotency\s+UNIQUE\s*\(\s*tenant_id\s*,\s*idempotency_key\s*\)/i
  );
});

test('3. Remediation Finding A: Type-Guarded jsonb_contains_sensitive_keys(JSONB) SQL & Traversal', () => {
  const fnBody = extractSqlFunctionBody(sql, 'jsonb_contains_sensitive_keys');

  // Verify SQL source guards jsonb_each and jsonb_array_elements inputs by jsonb_typeof BEFORE invocation
  assert.match(
    fnBody,
    /FROM\s+jsonb_each\s*\(\s*CASE\s+WHEN\s+jsonb_typeof\s*\(\s*jt\.val\s*\)\s*=\s*'object'\s+THEN\s+jt\.val\s+ELSE\s+'\{\}'::jsonb\s+END\s*\)/i,
    'jsonb_each input must be guarded with CASE WHEN jsonb_typeof(jt.val) = object THEN jt.val ELSE {}::jsonb END'
  );
  assert.match(
    fnBody,
    /FROM\s+jsonb_array_elements\s*\(\s*CASE\s+WHEN\s+jsonb_typeof\s*\(\s*jt\.val\s*\)\s*=\s*'array'\s+THEN\s+jt\.val\s+ELSE\s+'\[]'::jsonb\s+END\s*\)/i,
    'jsonb_array_elements input must be guarded with CASE WHEN jsonb_typeof(jt.val) = array THEN jt.val ELSE []::jsonb END'
  );

  // Reference evaluator matching the exact guarded recursive SQL query
  function evaluateGuardedJsonbContainsSensitiveKeys(payload: unknown): boolean {
    const keyPattern =
      /(^|_|-)(password|passwd|pwd|secret|private_key|service_role|service_role_key|api_key|apikey|access_token|refresh_token|id_token|firebase_token|jwt|bearer|authorization|cookie|set_cookie|client_secret|session_encryption_key|cron_secret|job_signing_secret)($|_|-)/i;
    const bearerValuePattern = /^\s*Bearer\s+[A-Za-z0-9_\-.=]+\s*$/i;
    const jwtValuePattern = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;
    const pemValuePattern = /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/;
    const googleKeyPattern = /^AIza[0-9A-Za-z_-]{35}$/;
    const supabaseSecretPattern = /^sb_secret_[0-9A-Za-z_-]+$/;

    if (payload === undefined || payload === null) return false;

    interface TreeNode {
      keyName: string | null;
      val: unknown;
    }

    const queue: TreeNode[] = [{ keyName: null, val: payload }];
    const visited: TreeNode[] = [];

    while (queue.length > 0) {
      const jt = queue.shift()!;
      visited.push(jt);

      const isObject =
        typeof jt.val === 'object' && jt.val !== null && !Array.isArray(jt.val);
      const isArray = Array.isArray(jt.val);

      // Mirrors guarded jsonb_each(CASE WHEN jsonb_typeof = 'object' ...)
      const safeObj = isObject ? (jt.val as Record<string, unknown>) : {};
      if (isObject) {
        for (const [k, v] of Object.entries(safeObj)) {
          queue.push({ keyName: k, val: v });
        }
      }

      // Mirrors guarded jsonb_array_elements(CASE WHEN jsonb_typeof = 'array' ...)
      const safeArr = isArray ? (jt.val as unknown[]) : [];
      if (isArray) {
        for (const elem of safeArr) {
          queue.push({ keyName: null, val: elem });
        }
      }
    }

    return visited.some(({ keyName, val }) => {
      if (keyName !== null && keyPattern.test(keyName)) {
        return true;
      }
      if (typeof val === 'string') {
        return (
          bearerValuePattern.test(val) ||
          jwtValuePattern.test(val) ||
          pemValuePattern.test(val) ||
          googleKeyPattern.test(val) ||
          supabaseSecretPattern.test(val)
        );
      }
      return false;
    });
  }

  // Test empty objects, empty arrays, scalar values, nested objects, nested arrays, and mixed arrays
  assert.equal(evaluateGuardedJsonbContainsSensitiveKeys(null), false, 'null must return false');
  assert.equal(evaluateGuardedJsonbContainsSensitiveKeys({}), false, 'empty object must return false');
  assert.equal(evaluateGuardedJsonbContainsSensitiveKeys([]), false, 'empty array must return false');
  assert.equal(evaluateGuardedJsonbContainsSensitiveKeys('plain_scalar_string'), false, 'scalar string must return false');
  assert.equal(evaluateGuardedJsonbContainsSensitiveKeys(12345), false, 'scalar number must return false');
  assert.equal(evaluateGuardedJsonbContainsSensitiveKeys(true), false, 'scalar boolean must return false');
  assert.equal(
    evaluateGuardedJsonbContainsSensitiveKeys({
      level1: {
        level2: {
          locale: 'fa-IR',
          counts: [1, 2, 3],
          nestedArrays: [
            ['a', 'b'],
            [10, true, null, { ok: 'yes', tags: ['rtl', 99] }],
          ],
        },
      },
    }),
    false,
    'safe nested objects, nested arrays, and mixed arrays must return false without errors'
  );

  // Sensitive keys and values inside deep mixed arrays/objects must be caught
  assert.equal(
    evaluateGuardedJsonbContainsSensitiveKeys({
      mixed: [1, 'two', [false, null, { deep: { service_role_key: 'redacted' } }]],
    }),
    true,
    'sensitive key nested inside mixed array must be rejected'
  );
  assert.equal(
    evaluateGuardedJsonbContainsSensitiveKeys({
      mixed: ['safe', ['Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.sig']],
    }),
    true,
    'Bearer token nested inside array must be rejected'
  );
  assert.equal(
    evaluateGuardedJsonbContainsSensitiveKeys({
      raw_jwt:
        'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    }),
    true,
    'raw JWT value must be rejected'
  );
  assert.equal(
    evaluateGuardedJsonbContainsSensitiveKeys({
      pem: '-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC',
    }),
    true,
    'PEM private key must be rejected'
  );
});

test('4. Remediation Finding B & F: Mandatory Numeric Firebase exp, Strict String sub & Non-Overridable Project ID', () => {
  const boundaryBody = extractSqlFunctionBody(sql, 'is_expected_firebase_project');
  const projectFnBody = extractSqlFunctionBody(sql, 'expected_firebase_project_id');

  // Verify SQL source enforces JSON type checks on role, aud, iss, sub, and mandatory numeric exp
  assert.match(
    boundaryBody,
    /jsonb_typeof\s*\(\s*v_claims\s*->\s*'role'\s*\)\s+IS\s+DISTINCT\s+FROM\s+'string'/i,
    'SQL must require role to be a JSON string'
  );
  assert.match(
    boundaryBody,
    /jsonb_typeof\s*\(\s*v_claims\s*->\s*'aud'\s*\)\s+IS\s+DISTINCT\s+FROM\s+'string'/i,
    'SQL must require aud to be a JSON string'
  );
  assert.match(
    boundaryBody,
    /jsonb_typeof\s*\(\s*v_claims\s*->\s*'iss'\s*\)\s+IS\s+DISTINCT\s+FROM\s+'string'/i,
    'SQL must require iss to be a JSON string'
  );
  assert.match(
    boundaryBody,
    /NOT\s*\(\s*v_claims\s*\?\s*'sub'\s*\)\s+OR\s+jsonb_typeof\s*\(\s*v_claims\s*->\s*'sub'\s*\)\s+IS\s+DISTINCT\s+FROM\s+'string'/i,
    'SQL must require sub to exist and be a JSON string'
  );
  assert.match(
    boundaryBody,
    /NOT\s*\(\s*v_claims\s*\?\s*'exp'\s*\)\s+OR\s+jsonb_typeof\s*\(\s*v_claims\s*->\s*'exp'\s*\)\s+IS\s+DISTINCT\s+FROM\s+'number'/i,
    'SQL must require exp to exist and be a JSON number'
  );
  assert.match(
    boundaryBody,
    /to_timestamp\s*\(\s*v_exp_epoch\s*\)\s*<=\s*now\s*\(\s*\)/i,
    'SQL must reject expired tokens where to_timestamp(v_exp_epoch) <= now()'
  );

  // Verify Finding F: expected_firebase_project_id() reads pg_catalog.pg_db_role_setting and NEVER calls current_setting()
  assert.match(
    projectFnBody,
    /FROM\s+pg_catalog\.pg_db_role_setting/i,
    'expected_firebase_project_id() must read database-level pg_catalog.pg_db_role_setting'
  );
  assert.ok(
    !/current_setting\s*\(/i.test(projectFnBody),
    'expected_firebase_project_id() must NOT call session-overridable current_setting()'
  );

  // Reference evaluator matching the exact remediated SQL logic in is_expected_firebase_project()
  function evaluateStrictFirebaseBoundary(
    claims: unknown,
    expectedProjectId = 'gen-lang-client-0822250250',
    nowEpochSeconds = 1_794_000_000
  ): boolean {
    if (claims === null || typeof claims !== 'object' || Array.isArray(claims)) {
      return false;
    }
    const obj = claims as Record<string, unknown>;

    if (typeof obj.role !== 'string' || obj.role !== 'authenticated') return false;
    if (typeof obj.aud !== 'string' || obj.aud !== expectedProjectId) return false;
    if (typeof obj.iss !== 'string' || obj.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
      return false;
    }

    if (!('sub' in obj) || typeof obj.sub !== 'string') return false;
    if (obj.sub.trim() === '' || obj.sub.length > 128) return false;

    if (!('exp' in obj) || typeof obj.exp !== 'number' || !Number.isFinite(obj.exp)) {
      return false;
    }
    const expStr = String(obj.exp);
    if (!/^[0-9]+(\.[0-9]+)?$/.test(expStr)) return false;
    if (obj.exp <= 0 || obj.exp <= nowEpochSeconds) return false;

    return true;
  }

  const now = 1_794_000_000;
  const validClaims = {
    iss: 'https://securetoken.google.com/gen-lang-client-0822250250',
    aud: 'gen-lang-client-0822250250',
    role: 'authenticated',
    sub: 'fb_uid_opaque_non_uuid_99xPqL77mKzR',
    exp: now + 3600,
  };

  // Positive: valid claims with mandatory numeric exp and opaque non-UUID sub
  assert.equal(evaluateStrictFirebaseBoundary(validClaims, 'gen-lang-client-0822250250', now), true);

  // Negative exp cases: missing, undefined, null, numeric string, non-numeric string, boolean, object, array, negative, 0, expired
  const { exp: _omitted, ...claimsWithoutExp } = validClaims;
  assert.equal(evaluateStrictFirebaseBoundary(claimsWithoutExp, 'gen-lang-client-0822250250', now), false, 'missing exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: null }, 'gen-lang-client-0822250250', now), false, 'null exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: String(now + 3600) }, 'gen-lang-client-0822250250', now), false, 'string exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: 'not-a-number' }, 'gen-lang-client-0822250250', now), false, 'malformed exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: true }, 'gen-lang-client-0822250250', now), false, 'boolean exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: {} }, 'gen-lang-client-0822250250', now), false, 'object exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: [now + 3600] }, 'gen-lang-client-0822250250', now), false, 'array exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: -100 }, 'gen-lang-client-0822250250', now), false, 'negative exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: 0 }, 'gen-lang-client-0822250250', now), false, 'zero exp must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: now }, 'gen-lang-client-0822250250', now), false, 'exp == now must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, exp: now - 1 }, 'gen-lang-client-0822250250', now), false, 'expired exp must be rejected');

  // Negative sub cases: missing, null, number, boolean, array, object, empty, whitespace, >128 chars
  const { sub: _subOmitted, ...claimsWithoutSub } = validClaims;
  assert.equal(evaluateStrictFirebaseBoundary(claimsWithoutSub, 'gen-lang-client-0822250250', now), false, 'missing sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: null }, 'gen-lang-client-0822250250', now), false, 'null sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: 987654321 }, 'gen-lang-client-0822250250', now), false, 'numeric sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: true }, 'gen-lang-client-0822250250', now), false, 'boolean sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: ['uid'] }, 'gen-lang-client-0822250250', now), false, 'array sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: { id: 'uid' } }, 'gen-lang-client-0822250250', now), false, 'object sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: '' }, 'gen-lang-client-0822250250', now), false, 'empty sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: '    ' }, 'gen-lang-client-0822250250', now), false, 'whitespace sub must be rejected');
  assert.equal(evaluateStrictFirebaseBoundary({ ...validClaims, sub: 'x'.repeat(129) }, 'gen-lang-client-0822250250', now), false, '>128 char sub must be rejected');
});

test('5. Remediation Finding C, D & E: Service-Role Context, app_users Delete Semantics & Policy Consistency', () => {
  // Finding C: Verify is_jwt_authenticated_context() SQL distinguishes service_role from authenticated/anon
  const ctxBody = extractSqlFunctionBody(sql, 'is_jwt_authenticated_context');
  assert.match(
    ctxBody,
    /current_user\s+IN\s*\(\s*'authenticated'\s*,\s*'anon'\s*\)/i,
    'is_jwt_authenticated_context() must always return true when current_user is authenticated or anon'
  );
  assert.match(
    ctxBody,
    /\(\s*public\.current_jwt_claims\s*\(\s*\)\s*->>\s*'role'\s*\)\s+IS\s+DISTINCT\s+FROM\s+'service_role'/i,
    'is_jwt_authenticated_context() must exempt verified service_role JWT claims when not running as authenticated/anon'
  );

  function evaluateIsJwtAuthenticatedContext(
    pgCurrentUser: string,
    rawJwtClaims: Record<string, unknown> | null
  ): boolean {
    if (pgCurrentUser === 'authenticated' || pgCurrentUser === 'anon') {
      return true;
    }
    if (rawJwtClaims !== null) {
      if (typeof rawJwtClaims.role !== 'string' || rawJwtClaims.role !== 'service_role') {
        return true;
      }
    }
    return false;
  }

  assert.equal(evaluateIsJwtAuthenticatedContext('authenticated', { role: 'authenticated' }), true);
  assert.equal(evaluateIsJwtAuthenticatedContext('anon', { role: 'anon' }), true);
  assert.equal(
    evaluateIsJwtAuthenticatedContext('authenticated', { role: 'service_role' }),
    true,
    'authenticated PG role spoofing service_role in GUC must still be classified as untrusted client context'
  );
  assert.equal(
    evaluateIsJwtAuthenticatedContext('service_role', { role: 'service_role', iss: 'supabase' }),
    false,
    'PostgREST service_role execution must be classified as privileged server context (false)'
  );
  assert.equal(
    evaluateIsJwtAuthenticatedContext('postgres', null),
    false,
    'Direct postgres migration context must be classified as privileged server context (false)'
  );

  // Finding D: Verify enforce_app_users_security() returns OLD on DELETE and prevent_audit_logs_mutation() reconciles FK SET NULL
  const appUsersTriggerBody = extractSqlFunctionBody(sql, 'enforce_app_users_security');
  assert.match(
    appUsersTriggerBody,
    /IF\s+TG_OP\s*=\s*'DELETE'\s+THEN\s+RETURN\s+OLD\s*;\s+END\s+IF\s*;/i,
    'enforce_app_users_security() must return OLD on permitted server-side DELETE'
  );

  const auditLogsTriggerBody = extractSqlFunctionBody(sql, 'prevent_audit_logs_mutation');
  assert.match(
    auditLogsTriggerBody,
    /NOT\s+public\.is_jwt_authenticated_context\s*\(\s*\)/i,
    'prevent_audit_logs_mutation() must require privileged server context for FK ON DELETE SET NULL'
  );
  assert.match(
    auditLogsTriggerBody,
    /OLD\.actor_id\s+IS\s+NOT\s+NULL\s+AND\s+NEW\.actor_id\s+IS\s+NULL/i,
    'prevent_audit_logs_mutation() must only allow actor_id transition from non-null to NULL'
  );
  assert.match(
    auditLogsTriggerBody,
    /NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+public\.app_users\s+u\s+WHERE\s+u\.id\s*=\s*OLD\.actor_id\s*\)/i,
    'prevent_audit_logs_mutation() must verify the parent app_users row was deleted'
  );

  // Finding E: Verify policy expressions for tenants, tenant_settings, roles, and role_permissions use least-privilege permissions
  assert.match(
    sql,
    /CREATE\s+POLICY\s+rls_tenants_select_member[\s\S]*?USING\s*\(\s*public\.has_tenant_permission\s*\(\s*id\s*,\s*'tenant\.read'\s*\)\s*\)/i,
    'rls_tenants_select_member must enforce public.has_tenant_permission(id, tenant.read)'
  );
  assert.match(
    sql,
    /CREATE\s+POLICY\s+rls_tenant_settings_select_member[\s\S]*?USING\s*\(\s*public\.has_tenant_permission\s*\(\s*tenant_id\s*,\s*'tenant\.read'\s*\)\s*\)/i,
    'rls_tenant_settings_select_member must enforce public.has_tenant_permission(tenant_id, tenant.read)'
  );
  assert.match(
    sql,
    /CREATE\s+POLICY\s+rls_roles_select_member[\s\S]*?USING\s*\(\s*public\.has_tenant_permission\s*\(\s*tenant_id\s*,\s*'roles\.read'\s*\)\s*\)/i,
    'rls_roles_select_member must enforce public.has_tenant_permission(tenant_id, roles.read)'
  );
  assert.match(
    sql,
    /CREATE\s+POLICY\s+rls_role_permissions_select_member[\s\S]*?public\.has_tenant_permission\s*\(\s*r\.tenant_id\s*,\s*'roles\.read'\s*\)/i,
    'rls_role_permissions_select_member must enforce public.has_tenant_permission(r.tenant_id, roles.read)'
  );
});

test('6. SQL Integration Test Coverage Verification (All 12 Required Scenarios Present)', () => {
  // Verify the SQL integration script covers all 12 required scenarios from Section 3 of the remediation prompt
  assert.match(sqlIntegrationTest, /jsonb_contains_sensitive_keys\s*\(\s*'\{\s*"items":/i);
  assert.match(sqlIntegrationTest, /SET\s+LOCAL\s+ROLE\s+service_role/i);
  assert.match(sqlIntegrationTest, /DELETE\s+FROM\s+public\.app_users\s+WHERE\s+id\s*=\s*v_user_temp_delete/i);
  assert.match(sqlIntegrationTest, /missing exp claim must be rejected/i);
  assert.match(sqlIntegrationTest, /non-numeric string exp claim must be rejected/i);
  assert.match(sqlIntegrationTest, /expired exp claim must be rejected/i);
  assert.match(sqlIntegrationTest, /numeric sub claim must be rejected/i);
  assert.match(sqlIntegrationTest, /wrong issuer claim must be rejected/i);
  assert.match(sqlIntegrationTest, /wrong audience claim must be rejected/i);
  assert.match(sqlIntegrationTest, /session-level set_config must not override expected_firebase_project_id/i);
  assert.match(sqlIntegrationTest, /member without tenant\.read should see 0 tenants/i);
  assert.match(sqlIntegrationTest, /member without roles\.read should see 0 roles/i);
  assert.match(sqlIntegrationTest, /Admin A must not be able to self-promote to tenant_owner/i);
  assert.match(sqlIntegrationTest, /non-owner Admin A must not be able to grant tenant_owner/i);
  assert.match(sqlIntegrationTest, /Admin A must not be able to grant unheld permission campaigns\.approve/i);
});
