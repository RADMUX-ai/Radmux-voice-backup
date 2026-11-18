import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_DIR = path.resolve(process.cwd(), 'supabase/migrations');
const CONFIG_PATH = path.resolve(process.cwd(), 'supabase/config.toml');
const SQL_TEST_PATH = path.resolve(process.cwd(), 'supabase/tests/0004_0008_least_privilege_test.sql');
const V1_RLS_SQL_TEST_PATH = path.resolve(process.cwd(), 'supabase/tests/0009_v1_domain_security_and_rls_test.sql');
const V1_PHASE1_SQL_TEST_PATH = path.resolve(
  process.cwd(),
  'supabase/tests/0010_phase1_stabilization_isolation_and_storage_test.sql',
);
const EXPECTED_MIGRATIONS = [
  '20261108222538_phase0_foundation_rbac_events.sql',
  '20261108225141_u0_2_identity_security_hardening.sql',
  '20261108225356_u0_2_service_role_rpc_lockdown.sql',
  '20261109012245_authenticated_table_acl_least_privilege.sql',
  '20261109012332_revoke_anonymous_public_function_execution.sql',
  '20261109074515_restrict_trigger_only_function_execution.sql',
  '20261109082213_authenticated_default_table_acl_least_privilege.sql',
  '20261109082544_u0_2_postgres_default_table_privilege_hardening.sql',
  '20261115000000_v1_domain_crm_conversations_tickets_rag_ai_widget_voice.sql',
  '20261115010000_v1_least_privilege_and_security_remediation.sql',
  '20261115020000_v1_customer_portal_notifications_and_readiness.sql',
  '20261116000000_v1_voice_ownership_and_customer_claim_security.sql',
  '20261117000000_v1_multitenancy_invitations_channels_billing_privacy.sql',
  '20261117010000_v1_phase1_stabilization_and_rls_hardening.sql',
  '20261118000000_phase1_1_security_integrity.sql',
  '20261118010000_membership_role_hierarchy_guard.sql',
];

test('1. Supabase migration files match the live migration version order (U0-1/U0-2 + V1)', () => {
  const actual = fs.readdirSync(MIGRATION_DIR).filter((file) => file.endsWith('.sql')).sort();
  assert.deepEqual(actual, EXPECTED_MIGRATIONS);
  for (const file of actual) {
    assert.match(file, /^\d{14}_[a-z0-9_]+\.sql$/);
    const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
    assert.match(sql.trim(), /^--[\s\S]*?\bBEGIN;/i);
    assert.match(sql.trim(), /COMMIT;\s*$/i);
  }
});

test('2. Local Supabase configuration pins the production PostgreSQL major version', () => {
  const config = fs.readFileSync(CONFIG_PATH, 'utf8');
  assert.match(config, /^project_id\s*=\s*"radmux_platform"\s*$/m);
  assert.match(config, /^\[db\]\s*\nmajor_version\s*=\s*17\s*$/m);
  assert.doesNotMatch(config, /^\[remotes\./m);
});

test('3. Migration 0004 removes elevated authenticated table privileges only', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[3]), 'utf8');
  assert.match(sql, /REVOKE\s+TRUNCATE\s*,\s*REFERENCES\s*,\s*TRIGGER\s*,\s*MAINTAIN\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+authenticated/i);
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|SCHEMA|FUNCTION|POLICY)\b/i);
});

test('4. Migration 0005 removes direct anon EXECUTE grants in public', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[4]), 'utf8');
  assert.match(sql, /REVOKE\s+EXECUTE\s+ON\s+ALL\s+FUNCTIONS\s+IN\s+SCHEMA\s+public\s+FROM\s+anon/i);
});

test('5. Migration 0006 removes PUBLIC and API-role EXECUTE on trigger-only functions', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[5]), 'utf8');
  for (const functionName of ['prevent_ledger_mutation', 'set_updated_at_timestamp']) {
    assert.match(
      sql,
      new RegExp(
        'REVOKE\\s+ALL\\s+PRIVILEGES\\s+ON\\s+FUNCTION\\s+public\.' +
          functionName +
          '\\(\\)\\s+FROM\\s+PUBLIC\\s*,\\s*anon\\s*,\\s*authenticated\\s*,\\s*service_role',
        'i'
      )
    );
  }
});

test('6. Migration 0007 removes elevated postgres future-table defaults for authenticated', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[6]), 'utf8');
  assert.match(
    sql,
    /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+IN\s+SCHEMA\s+public\s+REVOKE\s+TRUNCATE\s*,\s*REFERENCES\s*,\s*TRIGGER\s*,\s*MAINTAIN\s+ON\s+TABLES\s+FROM\s+authenticated/i
  );
  assert.doesNotMatch(sql, /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+supabase_admin/i);
});

test('7. Migration 0008 is the recorded idempotent postgres default-table ACL hardening', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[7]), 'utf8');
  assert.match(
    sql,
    /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+postgres\s+IN\s+SCHEMA\s+public\s+REVOKE\s+TRUNCATE\s*,\s*REFERENCES\s*,\s*TRIGGER\s*,\s*MAINTAIN\s+ON\s+TABLES\s+FROM\s+authenticated/i
  );
  assert.doesNotMatch(sql, /ALTER\s+DEFAULT\s+PRIVILEGES\s+FOR\s+ROLE\s+supabase_admin/i);
});

test('8. PostgreSQL least-privilege regression SQL is transaction-bounded, covers 42 tables, and performs no mutations', () => {
  const sql = fs.readFileSync(SQL_TEST_PATH, 'utf8');
  const withoutComments = sql.replace(/--[^\n]*/g, '');
  const withoutStringLiterals = withoutComments.replace(/'(?:''|[^'])*'/g, "''");
  assert.match(sql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(sql.trim(), /ROLLBACK;\s*$/i);
  assert.match(sql, /v_table_count\s*<>\s*42/);
  assert.match(sql, /'webhook_endpoint_secrets'/);
  assert.match(sql, /v_v1_server_only_tables TEXT\[\]/);
  assert.match(sql, /server-only table % must not grant any DML to authenticated/i);
  assert.doesNotMatch(
    withoutStringLiterals,
    /^\s*(INSERT\s+INTO|UPDATE\b|DELETE\s+FROM|DROP\b|ALTER\b|CREATE\b)/im
  );
});

test('9. V1 remediation migration revokes blanket DELETE from authenticated and defines embedding-consistent RPC', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[9]), 'utf8');
  assert.match(sql, /REVOKE DELETE ON TABLE public\.%I FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /REVOKE UPDATE ON TABLE public\.%I FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.match_tenant_knowledge_chunks/i);
  assert.match(sql, /SECURITY INVOKER/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.match_tenant_knowledge_chunks/i);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/i);
});

test('10. V1 domain security and RLS SQL test suite is transaction-bounded and tests cross-tenant, draft, widget, and delete denial', () => {
  const sql = fs.readFileSync(V1_RLS_SQL_TEST_PATH, 'utf8');
  assert.match(sql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(sql.trim(), /ROLLBACK;\s*$/i);
  assert.match(sql, /match_tenant_knowledge_chunks/);
  assert.match(sql, /widget_sessions/);
  assert.match(sql, /ai_response_evidence/);
  assert.match(sql, /customer_portal_accounts/);
  assert.match(sql, /notifications/);
});

test('11. V1 customer portal, notifications, and prompt versions migration enforces RLS and least privilege', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[10]), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.customer_portal_accounts/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.notifications/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.assistant_prompt_versions/i);
  assert.match(sql, /ALTER TABLE public\.customer_portal_accounts FORCE ROW LEVEL SECURITY/i);
  assert.match(sql, /REVOKE UPDATE, DELETE ON TABLE public\.assistant_prompt_versions FROM PUBLIC, anon, authenticated/i);
  assert.doesNotMatch(sql, /private\.current_firebase_uid\(\)/i);
});

test('12. V1 multi-tenancy, channels, webhooks, privacy, billing, and storage RLS migration enforces least privilege', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[12]), 'utf8');
  for (const tbl of [
    'team_invitations',
    'data_privacy_requests',
    'channel_integrations',
    'webhook_endpoints',
    'webhook_delivery_logs',
    'notification_deliveries',
    'tenant_subscriptions',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\.${tbl}`, 'i'));
  }
  assert.match(sql, /'live_webrtc'/i);
  assert.match(sql, /ALTER COLUMN recording_consent SET DEFAULT false/i);
  assert.match(sql, /portal-attachments/i);
});

test('13. Phase 1 stabilization migration hardens storage regex, traversal, subscription trigger, and customer claim RLS', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[13]), 'utf8');
  assert.match(sql, /INSERT INTO public\.tenant_subscriptions/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS invited_by_name/i);
  assert.match(sql, /'conversation_reply'/i);
  assert.match(sql, /DROP POLICY IF EXISTS customer_claim_invitations_operator_policy ON public\.customer_claim_invitations/i);
  assert.match(sql, /CREATE POLICY customer_claim_invitations_select_policy/i);
  assert.match(sql, /CREATE POLICY customer_claim_invitations_insert_policy/i);
  assert.match(sql, /CREATE POLICY customer_claim_invitations_update_policy/i);
  assert.match(sql, /\^\[0-9a-fA-F\]\{8\}-\[0-9a-fA-F\]\{4\}-\[0-9a-fA-F\]\{4\}-\[0-9a-fA-F\]\{4\}-\[0-9a-fA-F\]\{12\}\$/);
  assert.match(sql, /name\s*!~\s*'\(\^\|\/\)\\\.\\\.\(\/\|\$\)'/i);
  assert.match(sql, /DROP POLICY IF EXISTS radmux_knowledge_docs_delete_policy ON storage\.objects/i);
  assert.match(sql, /DROP POLICY IF EXISTS radmux_portal_attachments_delete_policy ON storage\.objects/i);
  assert.doesNotMatch(sql, /voice-recordings/i);
});

test('14. Phase 1 isolation and storage SQL regression test suite is transaction-bounded and covers all critical guarantees', () => {
  const sql = fs.readFileSync(V1_PHASE1_SQL_TEST_PATH, 'utf8');
  assert.match(sql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(sql.trim(), /ROLLBACK;\s*$/i);
  assert.match(sql, /tenant_subscriptions/);
  assert.match(sql, /team_invitations/);
  assert.match(sql, /data_privacy_requests/);
  assert.match(sql, /channel_integrations/);
  assert.match(sql, /webhook_endpoints/);
  assert.match(sql, /webhook_delivery_logs/);
  assert.match(sql, /notification_deliveries/);
  assert.match(sql, /customer_claim_invitations/);
  assert.match(sql, /storage\.objects|pg_policies/);
});


test('15. Phase 1.1 migration isolates encrypted webhook secrets, verifies domains, and reconciles canonical RBAC', () => {
  const sql = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261118000000_phase1_1_security_integrity.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.webhook_endpoint_secrets/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.webhook_endpoint_secrets FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.store_webhook_endpoint_secret/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_webhook_endpoint_secret/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_webhook_endpoint_secret\(UUID, UUID\) TO service_role/i);
  assert.match(sql, /uq_tenants_active_verified_primary_domain/i);
  assert.match(sql, /private\.reconcile_tenant_system_role_permissions/i);
  assert.match(sql, /trg_tenants_role_permissions_reconcile/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.enforce_team_invitation_role_assignment/i);
  assert.match(sql, /trg_team_invitation_role_assignment/i);
  assert.match(sql, /TEAM_INVITE_ROLE_ASSIGNMENT_FORBIDDEN/i);


  const sqlTest = fs.readFileSync(
    path.join(process.cwd(), 'supabase/tests/0011_phase1_1_webhook_secret_domain_and_rbac_test.sql'),
    'utf8',
  );
  assert.match(sqlTest.trim(), /ROLLBACK;\s*$/i);
  assert.match(sqlTest, /has_table_privilege/);
  assert.match(sqlTest, /has_function_privilege/);
  assert.match(sqlTest, /permission matrix differ/i);
});


test('16. Phase 1.1 membership role hierarchy is enforced at the PostgreSQL table boundary', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[15]), 'utf8');
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\\.enforce_membership_role_hierarchy/i);
  assert.match(sql, /trg_membership_role_hierarchy_guard/i);
  assert.match(sql, /private\\.current_app_user_id\\(\\)/i);
  assert.match(sql, /MEMBERSHIP_ROLE_ASSIGNMENT_FORBIDDEN/i);
  assert.match(sql, /v_jwt_role = 'service_role'/i);
  assert.match(sql.trim(), /COMMIT;\\s*$/i);
});

test('17. Membership role hierarchy SQL test covers direct INSERT, UPDATE escalation, and owner delegation', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/tests/0012_membership_role_hierarchy_rls_test.sql'),
    'utf8',
  );
  assert.match(sql.trim(), /^--[\\s\\S]*?\\bBEGIN;/i);
  assert.match(sql.trim(), /ROLLBACK;\\s*$/i);
  assert.match(sql, /direct membership INSERT/i);
  assert.match(sql, /direct membership UPDATE/i);
  assert.match(sql, /tenant_owner could not assign tenant_admin/i);
});
