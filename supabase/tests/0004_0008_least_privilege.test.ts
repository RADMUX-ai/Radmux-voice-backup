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
  '20261119000000_phase1_1_security_persistence_hardening.sql',
  '20261119010000_atomic_team_invitation_acceptance.sql',
  '20261119020000_customer_deletion_outbox.sql',
  '20261119030000_privacy_deletion_worker_rpcs.sql',
  '20261119040000_atomic_subscription_quota_reservations.sql',
  '20261119050000_webhook_event_outbox_dispatcher.sql',
  '20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql',
  '20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql',
  '20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql',
  '20261123000000_first_owner_operator_api.sql',
  '20261123010000_private_operational_tables_rls_hardening.sql',
  '20261125090000_pilot_registration_atomicity_and_rate_limits.sql',
  '20261127092359_require_verified_email_for_customer_claims.sql',
  '20261127135544_first_owner_json_jwt_role_guard.sql',
  '20261128090000_customer_memory_verification_and_approval.sql',
  '20261128140000_gemini_embedding_2_semantic_vectors.sql',
  '20261128183000_customer_memory_policy_index_advisor_cleanup.sql',
  '20261201170000_customer_memory_portal_confirmation.sql',
  '20261201183000_customer_memory_source_provenance_enforcement.sql',
  '20261202140000_customer_memory_review_invoker_rls.sql',
  '20261203120000_rag_chunk_publication_scope_guardrails.sql',
  '20261203161500_arasb_owner_approved_knowledge_persona.sql',
  '20261203183000_reconcile_arasb_v020_source_provenance.sql',
];

test('1. Local Supabase migration inventory matches the complete ordered schema history', () => {
  const actual = fs.readdirSync(MIGRATION_DIR).filter((file) => file.endsWith('.sql')).sort();
  assert.deepEqual(actual, EXPECTED_MIGRATIONS);
  for (const file of actual) {
    assert.match(file, /^\d{14}_[a-z0-9_]+\.sql$/);
    const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
    assert.match(sql.trim(), /^--[\s\S]*?\bBEGIN;/i);
    assert.match(sql.trim(), /COMMIT;\s*$/i);
  }
});

test('RAG publication migration applies the explicit owner authorization to the complete 482-chunk source pack', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261203120000_rag_chunk_publication_scope_guardrails.sql'),
    'utf8',
  );
  assert.match(migration, /tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'/);
  assert.match(migration, /v_kb_count <> 294[\s\S]*v_website_count <> 32[\s\S]*v_facts_count <> 139[\s\S]*v_register_count <> 17[\s\S]*v_total_count <> 482/);
  assert.match(migration, /v_source_document_count <> 4/);
  assert.match(migration, /explicit_owner_authorization_in_chat/);
  assert.match(migration, /'customer_facing_eligible', true/);
  assert.match(migration, /'publication_scope'[\s\S]*'historical_only'/);
  assert.match(migration, /ARASB-INITIAL-COMMERCIAL-FACTS[\s\S]*ARASB-UPLOADED-DOCS-REGISTER/);
  assert.match(migration, /source_fact_validation/);
  assert.match(migration, /knowledge\.publication\.owner_authorized_chat/);
  const auditSection = migration.split('INSERT INTO public.audit_logs')[1]?.split('-- All chunks from the explicitly authorized source pack')[0] ?? '';
  assert.match(auditSection, /'owner_approval_basis'/);
  assert.doesNotMatch(auditSection, /'authorization_basis'|'authorization_scope'|'authorized_by'/);
  assert.match(migration, /v_public <> 482[\s\S]*v_internal <> 0[\s\S]*v_pending <> 0/);
  assert.doesNotMatch(migration, /DROP\s+(TABLE|SCHEMA|FUNCTION|POLICY)/i);
  assert.match(migration.trim(), /COMMIT;\s*$/i);
});

test('Arasb owner-approved assistant persona migration exposes authorized historical facts without weakening safety guardrails', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261203161500_arasb_owner_approved_knowledge_persona.sql'),
    'utf8',
  );
  assert.match(migration, /assistant_configurations/);
  assert.match(migration, /tone = 'consultative_sales'/);
  assert.match(migration, /assistant_prompt_versions/);
  assert.match(migration, /ON CONFLICT \(tenant_id, version_number\) DO NOTHING/);
  assert.match(migration, /strict_grounding_only/);
  assert.match(migration, /price_disclosure_guardrail/);
  assert.match(migration, /prompt_injection_shield/);
  assert.match(migration, /customer_facing_eligible=true/);
  assert.match(migration, /historical_only/);
  assert.match(migration, /وضعیت زنده/);
  assert.doesNotMatch(migration, /اسناد تاریخی و پیش‌نویس‌ها را مبنای پاسخ عددی قرار نده/);
  const persona = migration.match(/SELECT \$\$([\s\S]*?)\$\$::text AS persona_instructions/);
  assert.ok(persona, 'persona must be a dollar-quoted SQL string, not an identifier');
  assert.ok(persona[1]!.length <= 1_200, 'tenant persona must stay within the runtime prompt budget');
  assert.match(migration.trim(), /COMMIT;\s*$/i);
});

test('Arasb v0.2.0 provenance reconciliation corrects stale metadata without reingesting content or vectors', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261203183000_reconcile_arasb_v020_source_provenance.sql'),
    'utf8',
  );
  assert.match(migration, /document_version = '0.2.0'/);
  assert.match(migration, /v_chunk_count <> 294[\s\S]*v_semantic_count <> 294[\s\S]*v_authorized_count <> 294/);
  assert.match(migration, /semantic_embedding_model = 'gemini-embedding-2'/);
  assert.match(migration, /vector_dims\(semantic_embedding\) = 1536/);
  assert.match(migration, /'source_version', '0.2.0'/);
  assert.match(migration, /'repository_latest_version', '0.2.0'/);
  assert.match(migration, /'reingestion_required', false/);
  assert.match(migration, /knowledge\.source_provenance\.reconciled/);
  assert.match(migration, /metadata_only_no_content_or_embedding_changes/);
  assert.match(migration, /No tenant corpus is expected in a clean schema replay/);
  assert.match(migration, /IF NOT FOUND THEN[\s\S]*RETURN;/);
  assert.doesNotMatch(migration, /INSERT INTO public\.knowledge_chunks|DELETE FROM public\.knowledge_chunks|UPDATE public\.knowledge_chunks\s+SET\s+content|UPDATE public\.knowledge_chunks\s+SET\s+semantic_embedding/);
  assert.match(migration.trim(), /COMMIT;\s*$/i);
});

test('2. Local Supabase configuration pins the production PostgreSQL major version', () => {
  const config = fs.readFileSync(CONFIG_PATH, 'utf8');
  assert.match(config, /^project_id\s*=\s*"radmux_platform"\s*$/m);
  const dbSection = config.split(/^\[db\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
  assert.match(dbSection, /^major_version\s*=\s*17\s*$/m);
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
        'REVOKE\\s+ALL\\s+PRIVILEGES\\s+ON\\s+FUNCTION\\s+public\\.' +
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
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}`, 'i'));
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

test('15. Phase 1.1 security migration encrypts webhook secrets, restricts verified domains, aligns RBAC and adds privileged usage aggregation', () => {
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, EXPECTED_MIGRATIONS[14]), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS signing_secret_ciphertext/i);
  assert.match(sql, /secret_rotation_required/i);
  assert.match(sql, /tenants_verified_primary_domain_unique_idx/i);
  assert.match(sql, /radmux_get_tenant_usage/i);
  assert.ok(sql.includes('radmux_create_tenant_with_owner'));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.bootstrap_new_tenant_defaults'));
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.radmux_get_tenant_usage/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.radmux_get_tenant_usage[\s\S]*TO service_role/i);
  assert.match(sql, /sales_manager/);
  assert.match(sql, /tenant.settings.manage/);
  assert.match(sql, /knowledge.manage/);
  assert.match(sql, /operations_manager/);
});


test('16. Atomic team invitation acceptance migration uses a service-only transactional RPC', () => {
  const file = '20261119010000_atomic_team_invitation_acceptance.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_accept_team_invitation/i);
  assert.match(sql, /FOR UPDATE/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.radmux_accept_team_invitation/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.radmux_accept_team_invitation[\s\S]*TO service_role/i);
  assert.match(sql, /ON CONFLICT \(tenant_id, app_user_id\)/i);
  assert.match(sql, /team\.invitation\.accepted/i);
});


test('17. Customer deletion is queued and cannot be marked completed before external cleanup', () => {
  const file = '20261119020000_customer_deletion_outbox.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS private\.privacy_deletion_jobs/i);
  assert.match(sql, /radmux_queue_customer_deletion/i);
  assert.match(sql, /SET status = 'in_review'/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.radmux_queue_customer_deletion[\s\S]*TO service_role/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.radmux_queue_customer_deletion[\s\S]*PUBLIC, anon, authenticated/i);
  assert.doesNotMatch(sql, /SET status = 'completed'/i);
});

test('18. Privacy deletion worker RPC migration uses private schema, lease locking, cross-tenant Firebase guard, full PII redaction, and service_role-only execution', () => {
  const file = '20261119030000_privacy_deletion_worker_rpcs.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  assert.match(sql, /radmux_claim_privacy_deletion_job/i);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/i);
  assert.match(sql, /firebase_delete_allowed/i);
  assert.match(sql, /firebase_shared_reason/i);
  assert.match(sql, /radmux_record_privacy_deletion_stage/i);
  assert.match(sql, /radmux_complete_privacy_deletion_job/i);
  assert.match(sql, /firebase_deleted_at IS NULL OR v_job\.storage_cleaned_at IS NULL/i);
  assert.match(sql, /UPDATE public\.customer_portal_accounts/i);
  assert.match(sql, /UPDATE public\.conversation_notes/i);
  assert.match(sql, /UPDATE public\.widget_sessions/i);
  assert.match(sql, /UPDATE public\.ticket_events/i);
  assert.match(sql, /UPDATE public\.notifications/i);
  assert.match(sql, /UPDATE public\.data_privacy_requests/i);
  assert.match(sql, /radmux_fail_privacy_deletion_job/i);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS public\./i);
  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0014_privacy_deletion_worker_and_redaction.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /firebase_delete_allowed/i);
  assert.match(testSql, /widget_sessions/i);
  assert.match(testSql, /conversation_notes/i);
});

test('19. Atomic subscription quota reservation migration enforces private schema, FOR UPDATE serialization, voice extension, and strict idempotency conflicts', () => {
  const file = '20261119040000_atomic_subscription_quota_reservations.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS private\.quota_reservations/i);
  assert.match(sql, /REVOKE ALL ON TABLE private\.quota_reservations FROM PUBLIC, anon, authenticated, service_role/i);
  assert.match(sql, /request_hash/i);
  assert.match(sql, /resource_id/i);
  assert.match(sql, /extension_keys/i);
  assert.match(sql, /radmux_reserve_tenant_quota/i);
  assert.match(sql, /radmux_extend_tenant_quota/i);
  assert.match(sql, /radmux_find_active_quota_reservation/i);
  assert.match(sql, /radmux_settle_tenant_quota/i);
  assert.match(sql, /radmux_release_tenant_quota/i);
  assert.match(sql, /IDEMPOTENCY_CONFLICT/i);
  assert.match(sql, /RESERVATION_EXPIRED/i);
  assert.match(sql, /RESERVATION_INACTIVE/i);
  assert.match(sql, /FOR UPDATE/i);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS public\./i);
  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0015_atomic_quota_reservation.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /radmux_extend_tenant_quota/i);
  assert.match(testSql, /IDEMPOTENCY_CONFLICT/i);
});

test('20. Durable webhook event outbox migration enforces private queue, transactional triggers, internal-note suppression, and encrypted endpoints', () => {
  const file = '20261119050000_webhook_event_outbox_dispatcher.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS private\.webhook_outbox_deliveries/i);
  assert.match(sql, /REVOKE ALL ON TABLE private\.webhook_outbox_deliveries FROM PUBLIC, anon, authenticated, service_role/i);
  assert.match(sql, /private\.enqueue_webhook_outbox_internal/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION private\.enqueue_webhook_outbox_internal[\s\S]*FROM PUBLIC, anon, authenticated, service_role/i);
  assert.match(sql, /radmux_trg_webhook_outbox_customers/i);
  assert.match(sql, /radmux_trg_webhook_outbox_conversations/i);
  assert.match(sql, /radmux_trg_webhook_outbox_messages/i);
  assert.match(sql, /radmux_trg_webhook_outbox_tickets/i);
  assert.match(sql, /radmux_trg_webhook_outbox_privacy_requests/i);
  assert.match(sql, /is_internal_note/i);
  assert.match(sql, /privacy\.deletion_requested/i);
  assert.match(sql, /radmux_enqueue_webhook_event/i);
  assert.match(sql, /radmux_claim_webhook_delivery/i);
  assert.match(sql, /radmux_complete_webhook_delivery/i);
  assert.match(sql, /secret_rotation_required = false/i);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS public\./i);
  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0016_webhook_event_outbox.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /is_internal_note/i);
  assert.match(testSql, /privacy\.deletion_requested/i);
});

test('21. Phase 2.5 closure migration scrubs raw firebase_uid on completed jobs, restricts voice redaction to verified ownership, fixes app_user_id join, and adds atomic voice idempotency RPC', () => {
  const file = '20261119060000_phase2_5_closure_privacy_and_voice_idempotency.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  const sqlWithoutComments = sql.replace(/--[^\n]*/g, '');
  assert.match(sql, /ALTER TABLE private\.privacy_deletion_jobs[\s\S]*ALTER COLUMN firebase_uid DROP NOT NULL/i);
  assert.match(sql, /privacy_deletion_jobs_uid_lifecycle_check/i);
  assert.match(sql, /status = 'completed' AND firebase_uid IS NULL/i);
  assert.match(sql, /JOIN public\.memberships m ON m\.app_user_id = au\.id/i);
  assert.doesNotMatch(sqlWithoutComments, /JOIN public\.memberships m ON m\.user_id/i);
  assert.doesNotMatch(sqlWithoutComments, /OR firebase_uid = v_job\.firebase_uid/i);
  assert.match(sql, /UPDATE public\.conversation_assignments/i);
  assert.match(sql, /SET status = 'completed'[\s\S]*firebase_uid = NULL/i);
  assert.match(sql, /unowned_legacy_voice_sessions_flagged/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_start_voice_session_idempotent/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.radmux_start_voice_session_idempotent[\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.radmux_start_voice_session_idempotent[\s\S]*TO service_role/i);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS public\./i);

  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /radmux_start_voice_session_idempotent/i);
  assert.match(testSql, /IDEMPOTENCY_CONFLICT/i);
  assert.match(testSql, /RESERVATION_EXPIRED/i);
  assert.match(testSql, /RESERVATION_INACTIVE/i);
  assert.match(testSql, /unowned_legacy_voice_sessions_flagged/i);
});

test('22. Phase 2.5 portal voice conversation binding, durable voice-turn idempotency migration, and SQL CI schema/privilege hygiene', () => {
  const file = '20261119070000_phase2_5_portal_voice_conversation_and_turn_idempotency.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS private\.voice_turn_idempotency/i);
  assert.match(
    sql,
    /REVOKE ALL ON TABLE private\.voice_turn_idempotency FROM PUBLIC, anon, authenticated, service_role/i,
  );
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_start_portal_voice_session_idempotent/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_begin_voice_turn_idempotency/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_complete_voice_turn_idempotency/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_abort_voice_turn_idempotency/i);
  assert.match(sql, /DELETE FROM private\.voice_turn_idempotency/i);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS public\./i);

  // Verify 0014 uses canonical widget_installations columns (public_widget_key, allowed_domains)
  const test0014 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0014_privacy_deletion_worker_and_redaction.sql'),
    'utf8',
  );
  assert.match(test0014, /public_widget_key\s*,\s*allowed_domains/i);
  assert.doesNotMatch(test0014, /\bpublic_key\b|\ballowed_origins\b/i);

  // Verify 0015, 0016, 0017 reset role before direct private.* inspection (respecting service_role REVOKE USAGE ON SCHEMA private)
  for (const sqlFile of [
    'supabase/tests/0015_atomic_quota_reservation.sql',
    'supabase/tests/0016_webhook_event_outbox.sql',
    'supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql',
  ]) {
    const content = fs.readFileSync(path.resolve(process.cwd(), sqlFile), 'utf8');
    assert.match(content, /RESET ROLE;/i, `${sqlFile} must RESET ROLE before direct private.* access`);
  }
});

test('23. Post-CI atomic voice-turn finalization, crash-recovery checkpoints, lease renewal, operation-key uniqueness, and privacy compatibility', () => {
  const file = '20261120000000_phase2_5_atomic_voice_turn_finalization_and_crash_recovery.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');

  // Zero new public tables (preserves 41-public-table invariant)
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS public\./i);
  assert.doesNotMatch(sql, /CREATE TABLE public\./i);

  // Checkpoint state machine & fail-closed guards
  assert.match(sql, /needs_reconciliation/i);
  assert.match(sql, /irreversible_started/i);
  assert.match(sql, /UNCERTAIN_EXTERNAL_AI_OUTCOME/i);
  assert.match(sql, /VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS/i);
  assert.match(sql, /VOICE_TURN_INVALID_STAGE_TRANSITION/i);
  assert.match(sql, /VOICE_TURN_LEASE_LOST/i);

  // Operation-key partial unique indexes on existing domain tables
  assert.match(sql, /messages_tenant_operation_key_uniq_idx/i);
  assert.match(sql, /usage_records_tenant_operation_key_uniq_idx/i);
  assert.match(sql, /human_handoffs_tenant_operation_key_uniq_idx/i);
  assert.match(sql, /tickets_tenant_operation_key_uniq_idx/i);

  // New service_role-only SECURITY DEFINER RPCs
  for (const fn of [
    'radmux_renew_voice_turn_lease',
    'radmux_checkpoint_voice_turn',
    'radmux_finalize_voice_turn_atomic',
  ]) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}`, 'i'));
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}[\\s\\S]*FROM PUBLIC, anon, authenticated`, 'i'));
    assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}[\\s\\S]*TO service_role`, 'i'));
  }

  // Privacy deletion redacts ai_runs and purges all voice_turn_idempotency rows
  assert.match(sql, /UPDATE public\.ai_runs/i);
  assert.match(sql, /DELETE FROM private\.voice_turn_idempotency/i);

  // 0017 SQL regression test covers all new RPCs and guarantees
  const test0017 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0017_phase2_5_closure_privacy_and_voice_idempotency.sql'),
    'utf8',
  );
  assert.match(test0017, /radmux_renew_voice_turn_lease/i);
  assert.match(test0017, /radmux_checkpoint_voice_turn/i);
  assert.match(test0017, /radmux_finalize_voice_turn_atomic/i);
  assert.match(test0017, /VOICE_TURN_ABORT_FORBIDDEN_AFTER_SIDE_EFFECTS/i);
  assert.match(test0017, /UNCERTAIN_EXTERNAL_AI_OUTCOME/i);
});


test('24. First-owner provisioning migration is service-role-only, tenant-serialized, non-elevating, and audited atomically', () => {
  const file = '20261123000000_first_owner_operator_api.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');

  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.radmux_provision_initial_tenant_owner/i);
  assert.match(sql, /request\.jwt\.claim\.role/i);
  assert.match(sql, /<> 'service_role'/i);
  assert.match(sql, /SELECT t\.id[\s\S]*FROM public\.tenants[\s\S]*FOR UPDATE/i);
  assert.match(sql, /u\.firebase_uid = p_firebase_uid/i);
  assert.match(sql, /lower\(btrim\(COALESCE\(u\.email,[\s\S]*p_verified_email/i);
  assert.match(sql, /r\.name = 'tenant_owner'[\s\S]*r\.is_system = true/i);
  assert.match(sql, /EXISTING_NON_OWNER_MEMBERSHIP/i);
  assert.match(sql, /TENANT_ALREADY_HAS_ACTIVE_OWNER/i);
  assert.match(sql, /EXISTING_MEMBERSHIP_REQUIRES_MANUAL_REVIEW/i);
  assert.match(sql, /tenant\.owner\.initial_provision/i);
  assert.match(sql, /INSERT INTO public\.audit_logs/i);
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.radmux_provision_initial_tenant_owner[\s\S]*FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.radmux_provision_initial_tenant_owner[\s\S]*TO service_role/i,
  );
  assert.doesNotMatch(sql, /CREATE TABLE(?: IF NOT EXISTS)? public\./i);
});


test('25. Private operational tables enable RLS without policies or FORCE while retaining postgres ownership', () => {
  const file = '20261123010000_private_operational_tables_rls_hardening.sql';
  const sql = fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8');
  const executableSql = sql.replace(/--[^\n]*/g, '');

  for (const tableName of [
    'privacy_deletion_jobs',
    'quota_reservations',
    'webhook_outbox_deliveries',
    'voice_turn_idempotency',
  ]) {
    assert.ok(executableSql.includes(`'${tableName}'`), `Migration must include private.${tableName}`);
  }
  assert.match(executableSql, /ALTER\s+TABLE\s+%s\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(executableSql, /REVOKE\s+ALL\s+ON\s+TABLE\s+%s[\s\S]*FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*service_role/i);

  assert.match(executableSql, /pg_policy/i);
  assert.match(executableSql, /pg_get_userbyid/i);
  assert.match(executableSql, /REVOKE\s+ALL\s+ON\s+TABLE[\s\S]*FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*service_role/i);
  assert.doesNotMatch(executableSql, /FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.doesNotMatch(executableSql, /CREATE\s+POLICY/i);

  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0018_private_operational_tables_rls_hardening.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /has_table_privilege\('anon'/i);
  assert.match(testSql, /has_table_privilege\('authenticated'/i);
  assert.match(testSql, /has_table_privilege\('service_role'/i);
  assert.match(testSql, /relforcerowsecurity/i);
  assert.match(testSql, /pg_policy/i);
});

test('26. Customer CRM claim RPC requires verified Firebase email and remains service-role-only', () => {
  const sql = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261127092359_require_verified_email_for_customer_claims.sql'),
    'utf8',
  );
  assert.match(sql, /p_email_verified\s+IS\s+DISTINCT\s+FROM\s+TRUE/i);
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.radmux_claim_customer_portal_account/i);
  assert.match(sql, /FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i);
  assert.match(sql, /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.radmux_claim_customer_portal_account[\s\S]*?TO\s+service_role/i);
});



test('27. First-owner corrective migration reads the PostgREST JSON JWT role and preserves service-role-only execution', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261127135544_first_owner_json_jwt_role_guard.sql'),
    'utf8',
  );
  assert.match(migration, /NULLIF\(current_setting\('request\.jwt\.claim\.role', true\), ''\)/i);
  assert.match(
    migration,
    /NULLIF\(current_setting\('request\.jwt\.claims', true\), ''\)::jsonb\s*->>\s*'role'/i,
  );
  assert.match(migration, /IF\s+v_request_role\s+IS\s+DISTINCT\s+FROM\s+'service_role'/i);
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.radmux_provision_initial_tenant_owner[\s\S]*FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.radmux_provision_initial_tenant_owner[\s\S]*TO service_role/i,
  );
  assert.doesNotMatch(migration, /CREATE TABLE(?: IF NOT EXISTS)? public\./i);
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.radmux_provision_initial_tenant_owner[\s\S]*TO authenticated/i);

  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0020_first_owner_json_jwt_role_guard.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /'\{"role":"authenticated"\}'/);
  assert.match(testSql, /'\{"role":"service_role"\}'/);
  assert.match(testSql, /request\.jwt\.claim\.role/);
  assert.match(testSql, /has_function_privilege\(\s*'service_role'/i);
});

test('28. Gemini Embedding 2 migration is atomic from its first DDL statement', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261128140000_gemini_embedding_2_semantic_vectors.sql'),
    'utf8',
  );
  const executableSql = migration.replace(/^(?:\s*--[^\n]*(?:\r?\n|$)\s*)+/, '').trimStart();
  assert.match(executableSql, /^BEGIN\s*;/i);
  assert.match(migration.trim(), /COMMIT;\s*$/i);
  assert.equal((migration.match(/\bBEGIN\s*;/gi) ?? []).length, 1);
  assert.equal((migration.match(/\bCOMMIT\s*;/gi) ?? []).length, 1);
});



test('29. Customer-memory advisor cleanup preserves SELECT authorization and RLS while removing duplicate index', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261128183000_customer_memory_policy_index_advisor_cleanup.sql'),
    'utf8',
  );
  assert.match(migration.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(migration, /DROP INDEX IF EXISTS public\.idx_customer_memories_tenant_customer/i);
  assert.match(migration, /conversations\.read[\s\S]*OR[\s\S]*tenant\.settings\.manage/i);
  assert.match(migration.trim(), /COMMIT;\s*$/i);
  assert.doesNotMatch(migration, /\b(DROP TABLE|TRUNCATE|DELETE FROM|UPDATE public\.customer_memories)\b/i);

  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0021_customer_memory_policy_index_advisor_cleanup.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /EXPECTED_ONE_CUSTOMER_MEMORY_SELECT_POLICY/);
  assert.match(testSql, /CUSTOMER_MEMORY_SELECT_POLICY_SEMANTICS_NOT_PRESERVED/);
  assert.match(testSql, /CUSTOMER_MEMORY_INDEX_DEDUPLICATION_FAILED/);
  assert.match(testSql, /relforcerowsecurity/i);
});


test('30. Customer-memory provenance migration enforces SECURITY INVOKER and tenant/actor/source-scoped INSERT RLS', () => {
  const migration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261201183000_customer_memory_source_provenance_enforcement.sql'),
    'utf8',
  );
  assert.match(migration.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(migration, /source_message_id[\s\S]*is_internal_note = false[\s\S]*customer_stated[\s\S]*staff_entered/i);
  assert.match(migration, /decision_reason[\s\S]*p_decision_reason[\s\S]*BETWEEN 8 AND 500/i);
  assert.match(migration.trim(), /COMMIT;\s*$/i);

  const reviewMigration = fs.readFileSync(
    path.join(MIGRATION_DIR, '20261202140000_customer_memory_review_invoker_rls.sql'),
    'utf8',
  );
  assert.match(reviewMigration, /SECURITY INVOKER[\s\S]*SET search_path = ''/i);
  assert.match(reviewMigration, /REVOKE ALL ON FUNCTION public\.radmux_review_customer_memory[\s\S]*FROM PUBLIC, anon, service_role/i);
  assert.match(reviewMigration, /GRANT EXECUTE ON FUNCTION public\.radmux_review_customer_memory[\s\S]*TO authenticated/i);
  assert.match(reviewMigration, /GRANT SELECT, INSERT ON TABLE public\.customer_memory_reviews TO authenticated/i);
  assert.match(reviewMigration, /CREATE POLICY customer_memory_reviews_insert_policy[\s\S]*FOR INSERT[\s\S]*TO authenticated[\s\S]*WITH CHECK/i);
  assert.match(reviewMigration, /private\.has_tenant_permission[\s\S]*private\.current_app_user_id[\s\S]*reviewer_portal_account_id[\s\S]*source_message/i);
  assert.doesNotMatch(reviewMigration, /GRANT\s+UPDATE\s+ON\s+TABLE\s+public\.customer_memory_reviews\s+TO\s+authenticated/i);
  assert.match(reviewMigration.trim(), /COMMIT;\s*$/i);

  const testSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/0024_customer_memory_source_provenance_enforcement.sql'),
    'utf8',
  );
  assert.match(testSql.trim(), /^--[\s\S]*?\bBEGIN;/i);
  assert.match(testSql.trim(), /ROLLBACK;\s*$/i);
  assert.match(testSql, /CUSTOMER_MEMORY_REVIEW_RPC_MUST_BE_SECURITY_INVOKER_WITH_EMPTY_SEARCH_PATH/);
  assert.match(testSql, /CUSTOMER_MEMORY_SOURCE_TRIGGER_MISSING/);
});
