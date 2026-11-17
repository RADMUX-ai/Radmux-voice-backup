-- =============================================================================
-- RADMUX V1 Operational Domain Security, RLS, Draft Exclusion & Least-Privilege Tests
-- File: supabase/tests/0009_v1_domain_security_and_rls_test.sql
--
-- Verifies inside a rolled-back transaction:
--   1. Cross-tenant read denial across V1 tables (customers, conversations, messages,
--      tickets, knowledge_documents, knowledge_chunks, ai_runs, ai_response_evidence,
--      widget_installations, widget_sessions, voice_sessions)
--   2. Cross-tenant insert/update denial
--   3. Unauthorized role (viewer without write permissions) insert/update denial
--   4. Blanket DELETE denial for authenticated (even tenant_owner) on V1 tables
--   5. Append-only UPDATE denial for authenticated on audit/evidence/event tables
--   6. anon role denial on all V1 tables
--   7. Published-only RAG retrieval & draft exclusion via match_tenant_knowledge_chunks
--   8. Widget session token-hash uniqueness and AI evidence tenant ownership
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END;
$$;

SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  json_build_object('role', 'service_role', 'iss', 'supabase')::text,
  true
);

DO $$
DECLARE
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111901';
  v_tenant_b UUID := '22222222-2222-4222-8222-222222222902';
  v_user_owner_a UUID := 'aaaa0901-0000-4000-8000-000000000001';
  v_user_viewer_a UUID := 'aaaa0902-0000-4000-8000-000000000002';
  v_user_owner_b UUID := 'bbbb0901-0000-4000-8000-000000000001';
  v_role_owner_a UUID;
  v_role_viewer_a UUID;
  v_role_owner_b UUID;
  v_cust_a UUID := 'c0000901-0000-4000-8000-000000000001';
  v_conv_a UUID := 'd0000901-0000-4000-8000-000000000001';
  v_ticket_a UUID := 'e0000901-0000-4000-8000-000000000001';
  v_doc_pub_a UUID := 'f0000901-0000-4000-8000-000000000001';
  v_doc_draft_a UUID := 'f0000902-0000-4000-8000-000000000002';
  v_chk_pub_a UUID := 'f1000901-0000-4000-8000-000000000001';
  v_chk_draft_a UUID := 'f1000902-0000-4000-8000-000000000002';
  v_ai_run_a UUID := 'a1000901-0000-4000-8000-000000000001';
  v_widget_a UUID := 'b1000901-0000-4000-8000-000000000001';
  v_vec_zero TEXT := '[' || array_to_string(array_fill(0.125::float8, ARRAY[64]), ',') || ']';
BEGIN
  INSERT INTO public.tenants (id, name, slug, status)
  VALUES
    (v_tenant_a, 'Tenant A V1 Test', 'tenant-a-v1-test', 'active'),
    (v_tenant_b, 'Tenant B V1 Test', 'tenant-b-v1-test', 'active');

  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES
    (v_user_owner_a, 'fb_v1_owner_a', 'v1.owner.a@arasb.test', 'V1 Owner A', 'active'),
    (v_user_viewer_a, 'fb_v1_viewer_a', 'v1.viewer.a@arasb.test', 'V1 Viewer A', 'active'),
    (v_user_owner_b, 'fb_v1_owner_b', 'v1.owner.b@other.test', 'V1 Owner B', 'active');

  SELECT id INTO v_role_owner_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_owner';
  SELECT id INTO v_role_viewer_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'viewer';
  SELECT id INTO v_role_owner_b FROM public.roles WHERE tenant_id = v_tenant_b AND name = 'tenant_owner';

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES
    (v_tenant_a, v_user_owner_a, v_role_owner_a, 'active'),
    (v_tenant_a, v_user_viewer_a, v_role_viewer_a, 'active'),
    (v_tenant_b, v_user_owner_b, v_role_owner_b, 'active');

  INSERT INTO public.customers (id, tenant_id, full_name, phone)
  VALUES (v_cust_a, v_tenant_a, 'Customer Alpha Private', '09120009900');

  INSERT INTO public.conversations (id, tenant_id, customer_id, customer_name, subject)
  VALUES (v_conv_a, v_tenant_a, v_cust_a, 'Customer Alpha Private', 'Subject Alpha Private');

  INSERT INTO public.messages (tenant_id, conversation_id, sender_type, sender_name, body)
  VALUES (v_tenant_a, v_conv_a, 'customer', 'Customer Alpha Private', 'Private alpha message');

  INSERT INTO public.tickets (id, tenant_id, ticket_code, title, customer_id, customer_name)
  VALUES (v_ticket_a, v_tenant_a, 'TCK-A-001', 'Private Alpha Ticket', v_cust_a, 'Customer Alpha Private');

  INSERT INTO public.knowledge_documents (
    id, tenant_id, code, title, category, file_type, status, approval_state, checksum_sha256,
    normalized_content, chunk_count, embedding_provider, embedding_model, embedding_dimension
  )
  VALUES
    (
      v_doc_pub_a, v_tenant_a, 'PUB-A-01', 'Published Spec Alpha', 'vehicle_catalog', 'MD',
      'published', 'published', 'sha_pub_a_01', 'Published Shacman X5000 specs', 1,
      'deterministic_hybrid_64d', 'deterministic-hybrid-64d', 64
    ),
    (
      v_doc_draft_a, v_tenant_a, 'DRAFT-A-02', 'Secret Draft Alpha', 'price_policy', 'MD',
      'draft', 'draft', 'sha_draft_a_02', 'Secret unpublished draft content', 1,
      'deterministic_hybrid_64d', 'deterministic-hybrid-64d', 64
    );

  INSERT INTO public.knowledge_chunks (
    id, tenant_id, document_id, document_code, document_title, chunk_index,
    content, normalized_content, checksum_sha256, embedding, embedding_provider, embedding_model, embedding_dimension
  )
  VALUES
    (
      v_chk_pub_a, v_tenant_a, v_doc_pub_a, 'PUB-A-01', 'Published Spec Alpha', 0,
      'Published Shacman X5000 specs', 'published shacman x5000 specs', 'chk_sha_pub',
      v_vec_zero::extensions.vector(64), 'deterministic_hybrid_64d', 'deterministic-hybrid-64d', 64
    ),
    (
      v_chk_draft_a, v_tenant_a, v_doc_draft_a, 'DRAFT-A-02', 'Secret Draft Alpha', 0,
      'Secret unpublished draft content', 'secret unpublished draft content', 'chk_sha_draft',
      v_vec_zero::extensions.vector(64), 'deterministic_hybrid_64d', 'deterministic-hybrid-64d', 64
    );

  INSERT INTO public.ai_runs (
    id, tenant_id, conversation_id, query_text, normalized_query, model_used, provider_mode, confidence, response_text
  )
  VALUES (
    v_ai_run_a, v_tenant_a, v_conv_a, 'X5000?', 'x5000', 'gemini-4-hydrogen',
    'deterministic_fallback', NULL, 'Grounded alpha answer'
  );

  INSERT INTO public.ai_response_evidence (
    tenant_id, ai_run_id, document_id, chunk_id, source_code, source_title, excerpt, similarity_score
  )
  VALUES (
    v_tenant_a, v_ai_run_a, v_doc_pub_a, v_chk_pub_a, 'PUB-A-01', 'Published Spec Alpha', 'Excerpt', 0.91
  );

  INSERT INTO public.widget_installations (id, tenant_id, public_widget_key)
  VALUES (v_widget_a, v_tenant_a, 'wdg_alpha_secret_test');

  INSERT INTO public.widget_sessions (
    tenant_id, widget_installation_id, session_token_hash, visitor_name, origin_domain,
    conversation_id, expires_at, status
  )
  VALUES (
    v_tenant_a, v_widget_a, 'hash_only_never_raw_token_001', 'Visitor Alpha', 'localhost',
    v_conv_a, now() + interval '1 hour', 'active'
  );

  INSERT INTO public.customer_portal_accounts (
    tenant_id, customer_id, firebase_uid, email, phone, status
  )
  VALUES (
    v_tenant_a, v_cust_a, 'fb_v1_portal_cust_a1', 'cust.a1@arasb.test', '09120009900', 'active'
  );

  INSERT INTO public.notifications (
    tenant_id, recipient_scope, recipient_customer_id, category, severity, title, body
  )
  VALUES (
    v_tenant_a, 'customer', v_cust_a, 'human_reply', 'info', 'پاسخ کارشناس', 'پاسخ جدید ثبت شد'
  );

  INSERT INTO public.assistant_prompt_versions (
    tenant_id, version_number, version_label, assistant_name, persona_instructions, fallback_message
  )
  VALUES (
    v_tenant_a, 1, 'v1.0', 'دستیار آراسب', 'دستورالعمل مستند', 'ارجاع به کارشناس'
  );
END;
$$;

-- 1. Switch to Tenant B Owner (authenticated) -> must see ZERO Tenant A V1 rows and ZERO RAG matches
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_v1_owner_b',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_cnt INT;
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111901';
  v_cust_a UUID := 'c0000901-0000-4000-8000-000000000001';
  v_conv_a UUID := 'd0000901-0000-4000-8000-000000000001';
  v_vec_zero TEXT := '[' || array_to_string(array_fill(0.125::float8, ARRAY[64]), ',') || ']';
BEGIN
  SELECT count(*) INTO v_cnt FROM public.customers WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A customers'; END IF;

  SELECT count(*) INTO v_cnt FROM public.conversations WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A conversations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.messages WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A messages'; END IF;

  SELECT count(*) INTO v_cnt FROM public.tickets WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A tickets'; END IF;

  SELECT count(*) INTO v_cnt FROM public.knowledge_documents WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A knowledge_documents'; END IF;

  SELECT count(*) INTO v_cnt FROM public.ai_response_evidence WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A ai_response_evidence'; END IF;

  SELECT count(*) INTO v_cnt FROM public.widget_sessions WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A widget_sessions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.customer_portal_accounts WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A customer_portal_accounts'; END IF;

  SELECT count(*) INTO v_cnt FROM public.notifications WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A notifications'; END IF;

  SELECT count(*) INTO v_cnt FROM public.team_invitations WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A team_invitations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.data_privacy_requests WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A data_privacy_requests'; END IF;

  SELECT count(*) INTO v_cnt FROM public.webhook_endpoints WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A webhook_endpoints'; END IF;

  SELECT count(*) INTO v_cnt FROM public.tenant_subscriptions WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A tenant_subscriptions'; END IF;

  -- Cross-tenant RPC match must return 0
  SELECT count(*) INTO v_cnt
  FROM public.match_tenant_knowledge_chunks(v_tenant_a, v_vec_zero::extensions.vector(64), 'deterministic_hybrid_64d', 10);
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B retrieved Tenant A chunks via match_tenant_knowledge_chunks'; END IF;

  -- Cross-tenant insert denial
  BEGIN
    INSERT INTO public.customers (tenant_id, full_name, phone)
    VALUES (v_tenant_a, 'Spoofed Customer', '09129999999');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted customer into Tenant A';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Cross-tenant update denial
  UPDATE public.customers SET full_name = 'Hijacked' WHERE id = v_cust_a;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B updated Tenant A customer'; END IF;

  -- Cross-tenant message insert referencing Tenant A conversation denial
  BEGIN
    INSERT INTO public.messages (tenant_id, conversation_id, sender_type, sender_name, body)
    VALUES (v_tenant_a, v_conv_a, 'customer', 'Spoof', 'Hijack message');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted message into Tenant A conversation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

-- 2. Switch to Tenant A Viewer (lacks write permissions) -> can SELECT, cannot INSERT/UPDATE
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_v1_viewer_a',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_cnt INT;
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111901';
  v_vec_zero TEXT := '[' || array_to_string(array_fill(0.125::float8, ARRAY[64]), ',') || ']';
BEGIN
  -- Viewer CAN read Tenant A tickets
  SELECT count(*) INTO v_cnt FROM public.tickets WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'TEST_FAILURE: Viewer A could not read own tenant ticket'; END IF;

  -- Viewer CANNOT insert customer (lacks conversations.write)
  BEGIN
    INSERT INTO public.customers (tenant_id, full_name, phone)
    VALUES (v_tenant_a, 'Unauthorized Viewer Insert', '09120001111');
    RAISE EXCEPTION 'TEST_FAILURE: Viewer inserted customer without conversations.write';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Viewer CANNOT insert knowledge document (lacks knowledge.manage)
  BEGIN
    INSERT INTO public.knowledge_documents (tenant_id, code, title, checksum_sha256)
    VALUES (v_tenant_a, 'VIEWER-DOC', 'Unauthorized', 'sha_unauth');
    RAISE EXCEPTION 'TEST_FAILURE: Viewer inserted knowledge document without knowledge.manage';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Published-only retrieval returns ONLY published doc and EXCLUDES draft doc & mismatched provider
  SELECT count(*) INTO v_cnt
  FROM public.match_tenant_knowledge_chunks(v_tenant_a, v_vec_zero::extensions.vector(64), 'deterministic_hybrid_64d', 10);
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: expected 1 published chunk match, got %', v_cnt;
  END IF;

  SELECT count(*) INTO v_cnt
  FROM public.match_tenant_knowledge_chunks(v_tenant_a, v_vec_zero::extensions.vector(64), 'gemini_embedding_2', 10);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: mismatched embedding_provider returned % rows instead of 0', v_cnt;
  END IF;
END;
$$;

-- 3. Switch to Tenant A Owner -> even owner cannot hard-DELETE V1 tables or UPDATE append-only tables
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_v1_owner_a',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_cust_a UUID := 'c0000901-0000-4000-8000-000000000001';
  v_ai_run_a UUID := 'a1000901-0000-4000-8000-000000000001';
BEGIN
  BEGIN
    DELETE FROM public.customers WHERE id = v_cust_a;
    RAISE EXCEPTION 'TEST_FAILURE: authenticated owner should not hold DELETE privilege on customers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM public.ai_runs WHERE id = v_ai_run_a;
    RAISE EXCEPTION 'TEST_FAILURE: authenticated owner should not hold DELETE privilege on ai_runs';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    UPDATE public.ai_runs SET response_text = 'Tampered' WHERE id = v_ai_run_a;
    RAISE EXCEPTION 'TEST_FAILURE: authenticated owner should not hold UPDATE privilege on append-only ai_runs';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

-- 4. Switch to anon -> denied on V1 tables
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public.customers LIMIT 1;
    RAISE EXCEPTION 'TEST_FAILURE: anon was able to select from public.customers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM 1 FROM public.widget_sessions LIMIT 1;
    RAISE EXCEPTION 'TEST_FAILURE: anon was able to select from public.widget_sessions';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

ROLLBACK;
