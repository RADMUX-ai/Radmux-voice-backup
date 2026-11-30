/**
 * RADMUX AI Support & Sales OS — Phase 0 Closure (Unit U0-2)
 * Automated Verification Suite for Server-Side Identity, Tenant Isolation, RBAC & Bootstrap/Me APIs
 *
 * Run with:
 *   ./node_modules/.bin/tsx server/auth/u0_2_identity_rbac.test.ts
 */

import {
  evaluateBootstrapRequest,
  type IdentityBootstrapSuccessPayload,
} from '../../api/v1/identity/bootstrap.ts';
import {
  evaluateIdentityMeRequest,
  type IdentityMeSuccessPayload,
} from '../../api/v1/identity/me.ts';
import {
  REDACTED_PLACEHOLDER,
  buildAuditLogRecord,
  containsSensitiveKeys,
  redactSensitiveMetadata,
} from '../audit/audit-logger.ts';
import {
  ARASB_DIESEL_TENANT_ID,
  ARASB_DIESEL_TENANT_SLUG,
  ARASB_SYSTEM_ROLE_IDS,
  InMemoryFoundationRepository,
} from '../supabase/admin-client.ts';
import { createUserScopedRestHeaders } from '../supabase/user-client.ts';
import {
  TenantAuthorizationError,
  assertMembershipGrantAllowed,
  requireTenantPermission,
  resolveTenantContext,
} from './authorize-tenant.ts';
import {
  type JsonWebKeyWithKid,
  StaticJwksProvider,
  assertSafeCustomClaims,
  buildSupabaseBridgeCustomClaims,
} from './firebase-admin.ts';
import {
  FirebaseTokenVerificationError,
  verifyFirebaseIdToken,
} from './verify-token.ts';

const fakeRedactionJwt = [
  Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: 'synthetic-test-user' })).toString('base64url'),
  'synthetic-test-signature',
].join('.');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`ASSERTION_FAILED: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `ASSERTION_FAILED: ${message} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})`,
    );
  }
}

async function assertRejectsWithCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
  label: string,
): Promise<void> {
  let thrown: unknown = null;
  try {
    await fn();
  } catch (err) {
    thrown = err;
  }
  assert(thrown !== null, `${label}: expected promise to reject with ${expectedCode}`);
  const actualCode = (thrown as { code?: string })?.code;
  assertEqual(actualCode, expectedCode, `${label}: error code mismatch`);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function jsonToBase64Url(obj: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return bytesToBase64Url(bytes);
}

async function generateTestRsaKeyPair(kid: string): Promise<{
  privateKey: CryptoKey;
  publicJwk: JsonWebKeyWithKid;
}> {
  const pair = await globalThis.crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );

  const exportedPublicJwk = (await globalThis.crypto.subtle.exportKey(
    'jwk',
    pair.publicKey,
  )) as JsonWebKeyWithKid;

  exportedPublicJwk.kid = kid;
  exportedPublicJwk.alg = 'RS256';
  exportedPublicJwk.use = 'sig';

  return {
    privateKey: pair.privateKey,
    publicJwk: exportedPublicJwk,
  };
}

async function signTestJwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<string> {
  const headerB64 = jsonToBase64Url(header);
  const payloadB64 = jsonToBase64Url(payload);
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    signingInput as unknown as BufferSource,
  );
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

const EXPECTED_PROJECT_ID = 'gen-lang-client-0822250250';
const FIXED_NOW = new Date('2026-11-08T18:00:00.000Z');
const FIXED_NOW_SEC = Math.floor(FIXED_NOW.getTime() / 1000);

async function runAllTests(): Promise<void> {
  const trustedKey = await generateTestRsaKeyPair('kid-trusted-2026-11');
  const attackerKey = await generateTestRsaKeyPair('kid-trusted-2026-11');
  const jwksProvider = new StaticJwksProvider([trustedKey.publicJwk]);
  const testEnv = {
    FIREBASE_PROJECT_ID: EXPECTED_PROJECT_ID,
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key',
  };

  // =========================================================================
  // GROUP 1: Cryptographic RS256 Firebase Token Verification & Opaque TEXT UID
  // =========================================================================
  {
    const nonUuidFirebaseUid = 'firebase_uid_arasb_owner_non_uuid_01';
    const validToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        auth_time: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
        email: 'owner@arasbdiesel.ir',
        email_verified: true,
        name: 'مدیر ارشد آراسب دیزل',
        role: 'authenticated',
      },
    );

    const verified = await verifyFirebaseIdToken(validToken, {
      env: testEnv,
      jwksProvider,
      now: FIXED_NOW,
      requireAuthenticatedRoleClaim: true,
    });

    assertEqual(verified.sub, nonUuidFirebaseUid, 'Opaque TEXT sub preserved without UUID cast');
    assertEqual(verified.aud, EXPECTED_PROJECT_ID, 'Audience verified');
    assertEqual(verified.role, 'authenticated', 'Supabase bridge role verified');

    const missingBridgeRoleToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(missingBridgeRoleToken, {
        env: testEnv,
        jwksProvider,
        now: FIXED_NOW,
        requireAuthenticatedRoleClaim: true,
      }),
      'TOKEN_INVALID_ROLE_CLAIM',
      'Missing Supabase authenticated bridge claim rejected',
    );

    const wrongBridgeRoleToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
        role: 'admin',
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(wrongBridgeRoleToken, {
        env: testEnv,
        jwksProvider,
        now: FIXED_NOW,
        requireAuthenticatedRoleClaim: true,
      }),
      'TOKEN_INVALID_ROLE_CLAIM',
      'Wrong Supabase bridge role rejected',
    );

    const tenantClaimSpoofToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
        tenant_id: 'attacker-controlled-tenant',
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(tenantClaimSpoofToken, {
        env: testEnv,
        jwksProvider,
        now: FIXED_NOW,
      }),
      'TOKEN_INVALID_ROLE_CLAIM',
      'Nonstandard top-level tenant_id developer claim rejected',
    );

    // Forged signature with attacker RSA key using same kid
    const forgedSignatureToken = await signTestJwt(
      attackerKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(forgedSignatureToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_SIGNATURE_INVALID',
      'Forged RSA signature rejected',
    );

    // Wrong issuer
    const wrongIssuerToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: 'https://securetoken.google.com/wrong-project-id',
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(wrongIssuerToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_INVALID_ISSUER',
      'Wrong issuer rejected',
    );

    // Wrong audience
    const wrongAudToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: 'wrong-project-id',
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(wrongAudToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_INVALID_AUDIENCE',
      'Wrong audience rejected',
    );

    // Missing exp
    const missingExpToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(missingExpToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_MISSING_EXP',
      'Missing exp rejected',
    );

    // String exp (non-numeric)
    const stringExpToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 60,
        exp: '9999999999',
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(stringExpToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_MISSING_EXP',
      'Non-numeric string exp rejected',
    );

    // Expired token (exp <= now)
    const expiredToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: nonUuidFirebaseUid,
        iat: FIXED_NOW_SEC - 7200,
        exp: FIXED_NOW_SEC,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(expiredToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_EXPIRED',
      'Expired token rejected',
    );

    // Empty sub or non-string sub
    const numericSubToken = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: 123456,
        iat: FIXED_NOW_SEC - 60,
        exp: FIXED_NOW_SEC + 3600,
      },
    );
    await assertRejectsWithCode(
      () => verifyFirebaseIdToken(numericSubToken, { env: testEnv, jwksProvider, now: FIXED_NOW }),
      'TOKEN_INVALID_SUB',
      'Numeric sub claim rejected',
    );

    // Custom claim boundary guard
    assertEqual(
      buildSupabaseBridgeCustomClaims().role,
      'authenticated',
      'Bridge custom claim is strictly role=authenticated',
    );
    let customClaimError = false;
    try {
      assertSafeCustomClaims({ role: 'authenticated', tenant_id: ARASB_DIESEL_TENANT_ID });
    } catch {
      customClaimError = true;
    }
    assert(customClaimError, 'Forbidden tenant_id in Firebase custom claims rejected');
  }

  // =========================================================================
  // GROUP 2: Recursive Sensitive-Key & Secret-Value Redaction (U0-1 Parity)
  // =========================================================================
  {
    assertEqual(containsSensitiveKeys(null), false, 'null is safe');
    assertEqual(containsSensitiveKeys('normal_text'), false, 'normal string is safe');
    assertEqual(containsSensitiveKeys(42), false, 'number is safe');
    assertEqual(containsSensitiveKeys(['safe', 123, true, null]), false, 'scalar array is safe');
    assertEqual(
      containsSensitiveKeys({ event: 'user_login', tags: ['web', 'rtl'] }),
      false,
      'safe nested object is safe',
    );

    // Mixed array with nested sensitive key
    assertEqual(
      containsSensitiveKeys(['safe_scalar', { nested: [{ service_role_key: 'xyz' }] }]),
      true,
      'mixed array with nested forbidden key detected',
    );

    // Raw secret value inside safe key name
    assertEqual(
      containsSensitiveKeys({ note: `Bearer ${fakeRedactionJwt}` }),
      true,
      'raw Bearer token value detected',
    );

    const dirtyMetadata = {
      login_method: 'password_form',
      user_password: 'super-secret-password',
      nested: {
        authorization: 'Bearer secret-jwt',
        safe_count: 3,
        raw_token_in_safe_key: fakeRedactionJwt,
      },
    };
    const redacted = redactSensitiveMetadata(dirtyMetadata);
    assertEqual(
      containsSensitiveKeys(redacted),
      false,
      'Redacted metadata passes containsSensitiveKeys check',
    );
    assertEqual(
      (redacted.nested as Record<string, unknown>).raw_token_in_safe_key,
      REDACTED_PLACEHOLDER,
      'Raw JWT string in safe key is replaced with REDACTED_PLACEHOLDER',
    );

    const auditRecord = buildAuditLogRecord({
      tenantId: ARASB_DIESEL_TENANT_ID,
      actorType: 'user',
      action: 'identity.bootstrap',
      resourceType: 'app_users',
      metadata: dirtyMetadata,
      now: FIXED_NOW,
    });
    assertEqual(
      containsSensitiveKeys(auditRecord.metadata_redacted),
      false,
      'Built AuditLogRecord is guaranteed free of sensitive keys and values',
    );
  }

  // =========================================================================
  // GROUP 3: Multi-Tenant Isolation, RBAC & Anti-Privilege-Escalation
  // =========================================================================
  {
    const repo = new InMemoryFoundationRepository();
    const TENANT_B_ID = '00000000-0000-4000-8000-000000000002';
    const TENANT_B_OWNER_ROLE_ID = '00000000-0000-4000-8000-000000000201';

    repo.seedTenant({
      id: TENANT_B_ID,
      name: 'مستأجر دوم (تست ایزولاسیون)',
      slug: 'other-tenant-b',
      status: 'active',
      plan_id: null,
      created_at: FIXED_NOW.toISOString(),
      updated_at: FIXED_NOW.toISOString(),
    });
    repo.seedRole(
      {
        id: TENANT_B_OWNER_ROLE_ID,
        tenant_id: TENANT_B_ID,
        name: 'tenant_owner',
        description: 'Tenant B Owner',
        is_system: true,
        created_at: FIXED_NOW.toISOString(),
      },
      [
        'tenant.read', 'tenant.settings.manage', 'memberships.read', 'memberships.manage',
        'roles.read', 'roles.manage', 'audit_logs.read', 'audit_logs.write',
        'events.read', 'events.write', 'conversations.read', 'conversations.write',
        'tickets.read', 'tickets.write', 'knowledge.read', 'knowledge.manage', 'campaigns.approve',
      ],
    );

    // Seed Owner, Admin, and Agent in Tenant A (arasb-diesel), and User B in Tenant B
    const ownerA = (
      await repo.upsertAppUserOnBootstrap({
        firebaseUid: 'fb_uid_owner_a_non_uuid',
        email: 'owner@arasbdiesel.ir',
        now: FIXED_NOW,
      })
    ).user;
    const adminA = (
      await repo.upsertAppUserOnBootstrap({
        firebaseUid: 'fb_uid_admin_a_non_uuid',
        email: 'admin@arasbdiesel.ir',
        now: FIXED_NOW,
      })
    ).user;
    const agentA = (
      await repo.upsertAppUserOnBootstrap({
        firebaseUid: 'fb_uid_agent_a_non_uuid',
        email: 'agent@arasbdiesel.ir',
        now: FIXED_NOW,
      })
    ).user;
    const userB = (
      await repo.upsertAppUserOnBootstrap({
        firebaseUid: 'fb_uid_user_b_non_uuid',
        email: 'owner@tenantb.ir',
        now: FIXED_NOW,
      })
    ).user;

    repo.seedMembership({
      id: '00000000-0000-4000-8000-000000001001',
      tenant_id: ARASB_DIESEL_TENANT_ID,
      app_user_id: ownerA.id,
      role_id: ARASB_SYSTEM_ROLE_IDS.tenant_owner,
      status: 'active',
      created_at: FIXED_NOW.toISOString(),
      updated_at: FIXED_NOW.toISOString(),
    });
    repo.seedMembership({
      id: '00000000-0000-4000-8000-000000001002',
      tenant_id: ARASB_DIESEL_TENANT_ID,
      app_user_id: adminA.id,
      role_id: ARASB_SYSTEM_ROLE_IDS.tenant_admin,
      status: 'active',
      created_at: FIXED_NOW.toISOString(),
      updated_at: FIXED_NOW.toISOString(),
    });
    repo.seedMembership({
      id: '00000000-0000-4000-8000-000000001003',
      tenant_id: ARASB_DIESEL_TENANT_ID,
      app_user_id: agentA.id,
      role_id: ARASB_SYSTEM_ROLE_IDS.support_agent,
      status: 'active',
      created_at: FIXED_NOW.toISOString(),
      updated_at: FIXED_NOW.toISOString(),
    });
    repo.seedMembership({
      id: '00000000-0000-4000-8000-000000002001',
      tenant_id: TENANT_B_ID,
      app_user_id: userB.id,
      role_id: TENANT_B_OWNER_ROLE_ID,
      status: 'active',
      created_at: FIXED_NOW.toISOString(),
      updated_at: FIXED_NOW.toISOString(),
    });

    // Resolve Tenant A context for Support Agent A
    const agentContext = await resolveTenantContext({
      requestId: 'req-agent-1',
      tokenClaims: {
        sub: agentA.firebase_uid,
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        iat: FIXED_NOW_SEC - 10,
        exp: FIXED_NOW_SEC + 3600,
      },
      repository: repo,
      requestedTenantSlug: ARASB_DIESEL_TENANT_SLUG,
    });
    assertEqual(agentContext.activeMembership.role_slug, 'support_agent', 'Agent role resolved');
    requireTenantPermission(agentContext, 'tickets.read');
    requireTenantPermission(agentContext, 'conversations.write');

    // Support Agent lacks memberships.manage
    let agentManageError: unknown = null;
    try {
      requireTenantPermission(agentContext, 'memberships.manage');
    } catch (err) {
      agentManageError = err;
    }
    assert(
      agentManageError instanceof TenantAuthorizationError &&
        agentManageError.code === 'INSUFFICIENT_PERMISSION',
      'support_agent denied memberships.manage',
    );

    // Cross-tenant negative test: Agent A attempts to resolve Tenant B
    await assertRejectsWithCode(
      () =>
        resolveTenantContext({
          requestId: 'req-cross-tenant',
          tokenClaims: {
            sub: agentA.firebase_uid,
            iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
            aud: EXPECTED_PROJECT_ID,
            iat: FIXED_NOW_SEC - 10,
            exp: FIXED_NOW_SEC + 3600,
          },
          repository: repo,
          requestedTenantId: TENANT_B_ID,
        }),
      'TENANT_ACCESS_DENIED',
      'Agent A blocked from accessing Tenant B by ID',
    );

    // Anti-self-escalation tests for Tenant Admin A
    const adminContext = await resolveTenantContext({
      requestId: 'req-admin-1',
      tokenClaims: {
        sub: adminA.firebase_uid,
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        iat: FIXED_NOW_SEC - 10,
        exp: FIXED_NOW_SEC + 3600,
      },
      repository: repo,
    });
    requireTenantPermission(adminContext, 'memberships.manage');

    // Admin A can grant support_agent to another user
    await assertMembershipGrantAllowed({
      actorContext: adminContext,
      targetUserId: userB.id,
      targetRoleId: ARASB_SYSTEM_ROLE_IDS.support_agent,
      repository: repo,
    });

    // Admin A CANNOT modify/elevate their own membership
    await assertRejectsWithCode(
      () =>
        assertMembershipGrantAllowed({
          actorContext: adminContext,
          targetUserId: adminA.id,
          targetRoleId: ARASB_SYSTEM_ROLE_IDS.tenant_admin,
          repository: repo,
        }),
      'SELF_ESCALATION_FORBIDDEN',
      'Admin A blocked from mutating own membership',
    );

    // Admin A CANNOT grant tenant_owner
    await assertRejectsWithCode(
      () =>
        assertMembershipGrantAllowed({
          actorContext: adminContext,
          targetUserId: userB.id,
          targetRoleId: ARASB_SYSTEM_ROLE_IDS.tenant_owner,
          repository: repo,
        }),
      'OWNER_ROLE_REQUIRED',
      'Admin A blocked from granting tenant_owner',
    );

    // Admin A CANNOT grant a custom role containing the owner-only campaigns.approve permission.
    const customEscalatedRoleId = '00000000-0000-4000-8000-000000000199';
    repo.seedRole(
      {
        id: customEscalatedRoleId,
        tenant_id: ARASB_DIESEL_TENANT_ID,
        name: 'sneaky_campaign_approver',
        description: 'Custom role with an unheld permission',
        is_system: false,
        created_at: FIXED_NOW.toISOString(),
      },
      ['tenant.read', 'campaigns.approve'],
    );
    await assertRejectsWithCode(
      () =>
        assertMembershipGrantAllowed({
          actorContext: adminContext,
          targetUserId: userB.id,
          targetRoleId: customEscalatedRoleId,
          repository: repo,
        }),
      'PRIVILEGE_ESCALATION_FORBIDDEN',
      'Admin A blocked from granting role with unheld campaigns.approve permission',
    );
  }

  // =========================================================================
  // GROUP 4: Stateless Serverless Endpoints (/api/v1/identity/bootstrap & /me)
  // =========================================================================
  {
    const repo = new InMemoryFoundationRepository();
    const firebaseUid = 'arasb_sales_mgr_opaque_uid_777';
    const token = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: firebaseUid,
        iat: FIXED_NOW_SEC - 30,
        exp: FIXED_NOW_SEC + 3600,
        email: 'sales@arasbdiesel.ir',
        email_verified: true,
        name: 'مدیر فروش آراسب دیزل',
        role: 'authenticated',
      },
    );

    // 4.1 Method Not Allowed on GET /api/v1/identity/bootstrap
    const getBootstrapRes = await evaluateBootstrapRequest({
      method: 'GET',
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
    });
    assertEqual(getBootstrapRes.statusCode, 405, 'GET /api/v1/identity/bootstrap returns 405');
    assertEqual(getBootstrapRes.headers.Allow, 'POST', 'Allow: POST header set');

    // 4.2 Client spoofing attempt in POST /api/v1/identity/bootstrap body rejected (403)
    const spoofRes = await evaluateBootstrapRequest({
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: { tenant_id: ARASB_DIESEL_TENANT_ID, role: 'tenant_owner' },
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
    });
    assertEqual(spoofRes.statusCode, 403, 'Client spoofing tenant_id/role in body returns 403');
    if (!spoofRes.body.ok) {
      assertEqual(
        spoofRes.body.error.code,
        'CLIENT_IDENTITY_SPOOFING_REJECTED',
        'Spoofing error code matches',
      );
    }

    // 4.3 First login without the bridge claim provisions only the generic claim,
    // returns 409, and does not create a local user until the client refreshes its ID token.
    const tokenWithoutBridgeClaim = await signTestJwt(
      trustedKey.privateKey,
      { alg: 'RS256', typ: 'JWT', kid: 'kid-trusted-2026-11' },
      {
        iss: `https://securetoken.google.com/${EXPECTED_PROJECT_ID}`,
        aud: EXPECTED_PROJECT_ID,
        sub: firebaseUid,
        iat: FIXED_NOW_SEC - 30,
        exp: FIXED_NOW_SEC + 3600,
        email: 'sales@arasbdiesel.ir',
        email_verified: true,
        name: 'مدیر فروش آراسب دیزل',
      },
    );
    let provisionedUid: string | null = null;
    const claimBootstrap = await evaluateBootstrapRequest({
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenWithoutBridgeClaim}` },
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
      customClaimsProvisioner: {
        async ensureSupabaseBridgeClaim(uid: string): Promise<void> {
          provisionedUid = uid;
        },
      },
    });
    assertEqual(claimBootstrap.statusCode, 409, 'Missing bridge claim triggers token refresh requirement');
    if (!claimBootstrap.body.ok) {
      assertEqual(claimBootstrap.body.error.code, 'AUTH_CLAIMS_REFRESH_REQUIRED', 'Claim refresh error is explicit');
    }
    assertEqual(provisionedUid, firebaseUid, 'Only verified Firebase UID is passed to claim provisioner');
    assertEqual(
      await repo.findAppUserByFirebaseUid(firebaseUid),
      null,
      'First login does not persist an app user before bridge claim refresh',
    );

    // 4.4 Valid first-time bootstrap after role claim refresh (created: true)
    const firstBootstrap = await evaluateBootstrapRequest({
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: { displayName: 'مدیر فروش آراسب دیزل' },
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
    });
    assertEqual(firstBootstrap.statusCode, 200, 'Valid POST /api/v1/identity/bootstrap returns 200');
    assert(firstBootstrap.body.ok === true, 'Bootstrap body ok=true');
    const createdUser = (firstBootstrap.body as IdentityBootstrapSuccessPayload).user;
    assertEqual(
      (firstBootstrap.body as IdentityBootstrapSuccessPayload).created,
      true,
      'First bootstrap sets created=true',
    );
    assertEqual(createdUser.firebaseUid, firebaseUid, 'Bootstrapped firebaseUid matches token sub');

    // Grant sales_manager membership in arasb-diesel and re-run bootstrap
    repo.seedMembership({
      id: '00000000-0000-4000-8000-000000003001',
      tenant_id: ARASB_DIESEL_TENANT_ID,
      app_user_id: createdUser.id,
      role_id: ARASB_SYSTEM_ROLE_IDS.sales_manager,
      status: 'active',
      created_at: FIXED_NOW.toISOString(),
      updated_at: FIXED_NOW.toISOString(),
    });

    const secondBootstrap = await evaluateBootstrapRequest({
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
    });
    assertEqual(secondBootstrap.statusCode, 200, 'Second bootstrap returns 200');
    const secondPayload = secondBootstrap.body as IdentityBootstrapSuccessPayload;
    assertEqual(secondPayload.created, false, 'Second bootstrap sets created=false');
    assertEqual(secondPayload.memberships.length, 1, 'Active membership returned');
    assertEqual(
      secondPayload.memberships[0].role_slug,
      'sales_manager',
      'Role slug sales_manager returned',
    );
    assertEqual(
      repo.getAuditLogs().length,
      1,
      'Audit log recorded for active tenant membership on bootstrap',
    );
    assertEqual(
      repo.getAuditLogs()[0].action,
      'identity.bootstrap',
      'Audit log action is identity.bootstrap',
    );

    // 4.5 GET /api/v1/identity/me with tenant header
    const meSuccess = await evaluateIdentityMeRequest({
      method: 'GET',
      url: '/api/v1/identity/me',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-tenant-slug': ARASB_DIESEL_TENANT_SLUG,
      },
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
    });
    assertEqual(meSuccess.statusCode, 200, 'GET /api/v1/identity/me returns 200');
    const mePayload = meSuccess.body as IdentityMeSuccessPayload;
    assert(mePayload.activeTenant !== null, 'activeTenant populated');
    assertEqual(
      mePayload.activeTenant?.tenant_slug,
      ARASB_DIESEL_TENANT_SLUG,
      'activeTenant slug is arasb-diesel',
    );

    // 4.6 GET /api/v1/identity/me with unauthorized cross-tenant slug returns 403
    const meCrossTenant = await evaluateIdentityMeRequest({
      method: 'GET',
      url: '/api/v1/identity/me?tenantSlug=unauthorized-tenant',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      now: FIXED_NOW,
      env: testEnv,
      jwksProvider,
      repository: repo,
    });
    assertEqual(meCrossTenant.statusCode, 403, 'Cross-tenant /api/v1/identity/me returns 403');

    // 4.7 User-scoped Supabase header helper forwards Firebase JWT
    const userScoped = createUserScopedRestHeaders(token, testEnv);
    assertEqual(
      userScoped.headers.Authorization,
      `Bearer ${token}`,
      'User-scoped Supabase client forwards verified Firebase ID token for RLS',
    );
  }

  console.log(
    'PASS: U0-2 Server-Side Identity, Tenant Context, RBAC & Bootstrap/Me test suite (all 4 security & contract test groups passed).',
  );
}

void runAllTests();
