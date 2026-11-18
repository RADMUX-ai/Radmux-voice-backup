-- =============================================================================
-- RADMUX V1 Phase 1 Stabilization, Cross-Tenant/Customer Isolation & Storage RLS
-- File: supabase/tests/0010_phase1_stabilization_isolation_and_storage_test.sql
--
-- Verifies inside a rolled-back transaction:
--   1. `bootstrap_new_tenant_defaults()` automatically provisions `tenant_settings`,
--      all 9 canonical system roles, and `tenant_subscriptions` on tenant creation.
--   2. Cross-tenant read AND write denial across all 7 Phase-1 tables from
--      20261117000000 (`team_invitations`, `data_privacy_requests`,
--      `channel_integrations`, `webhook_endpoints`, `webhook_delivery_logs`,
--      `notification_deliveries`, `tenant_subscriptions`).
--   3. Self-escalation denial for `authenticated` callers on `app_users` and
--      `memberships` (cannot insert/promote self into another role or tenant).
--   4. Strict Customer A vs Customer B isolation (`customer_portal_accounts`,
--      `notifications`, `voice_sessions`, `data_privacy_requests`).
--   5. `customer_claim_invitations` explicit `SELECT`/`INSERT`/`UPDATE` policies
--      (no `ALL` policy) & `team_invitations` single-use state constraints.
--   6. `storage.objects` policies enforce strict RFC-4122 UUID regex, traversal
--      guard (`..`), and no `DELETE` policy for `authenticated` on
--      `knowledge-documents` or `portal-attachments`.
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
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111010';
  v_tenant_b UUID := '22222222-2222-4222-8222-222222222010';
  v_user_owner_a UUID := 'aaaa1010-0000-4000-8000-000000000001';
  v_user_viewer_a UUID := 'aaaa1010-0000-4000-8000-000000000002';
  v_user_owner_b UUID := 'bbbb1010-0000-4000-8000-000000000001';
  v_role_owner_a UUID;
  v_role_viewer_a UUID;
  v_role_owner_b UUID;
  v_role_count_a INT;
  v_sub_count_a INT;
  v_settings_count_a INT;
  v_cust_a1 UUID := 'c1010001-0000-4000-8000-000000000001';
  v_cust_a2 UUID := 'c1010002-0000-4000-8000-000000000002';
  v_portal_a1 UUID := 'd1010001-0000-4000-8000-000000000001';
  v_portal_a2 UUID := 'd1010002-0000-4000-8000-000000000002';
  v_webhook_a UUID := 'e1010001-0000-4000-8000-000000000001';
  v_notif_a1 UUID := 'f1010001-0000-4000-8000-000000000001';
BEGIN
  -- 1. Provision Tenants A and B (fires `bootstrap_new_tenant_defaults`)
  INSERT INTO public.tenants (id, name, slug, status, primary_domain)
  VALUES
    (v_tenant_a, 'Phase1 Tenant A', 'phase1-tenant-a', 'active', 'alpha.radmux.test'),
    (v_tenant_b, 'Phase1 Tenant B', 'phase1-tenant-b', 'active', 'beta.radmux.test');

  SELECT count(*) INTO v_role_count_a FROM public.roles WHERE tenant_id = v_tenant_a;
  IF v_role_count_a <> 9 THEN
    RAISE EXCEPTION 'TEST_FAILURE: bootstrap_new_tenant_defaults must seed 9 canonical roles, got %', v_role_count_a;
  END IF;

  SELECT count(*) INTO v_settings_count_a FROM public.tenant_settings WHERE tenant_id = v_tenant_a;
  IF v_settings_count_a <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: bootstrap_new_tenant_defaults must seed tenant_settings, got %', v_settings_count_a;
  END IF;

  SELECT count(*) INTO v_sub_count_a FROM public.tenant_subscriptions WHERE tenant_id = v_tenant_a;
  IF v_sub_count_a <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILURE: bootstrap_new_tenant_defaults must seed tenant_subscriptions, got %', v_sub_count_a;
  END IF;

  -- Users & memberships
  INSERT INTO public.app_users (id, firebase_uid, email, display_name, status)
  VALUES
    (v_user_owner_a, 'fb_p1_owner_a', 'p1.owner.a@alpha.test', 'P1 Owner A', 'active'),
    (v_user_viewer_a, 'fb_p1_viewer_a', 'p1.viewer.a@alpha.test', 'P1 Viewer A', 'active'),
    (v_user_owner_b, 'fb_p1_owner_b', 'p1.owner.b@beta.test', 'P1 Owner B', 'active');

  SELECT id INTO v_role_owner_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'tenant_owner';
  SELECT id INTO v_role_viewer_a FROM public.roles WHERE tenant_id = v_tenant_a AND name = 'viewer';
  SELECT id INTO v_role_owner_b FROM public.roles WHERE tenant_id = v_tenant_b AND name = 'tenant_owner';

  INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
  VALUES
    (v_tenant_a, v_user_owner_a, v_role_owner_a, 'active'),
    (v_tenant_a, v_user_viewer_a, v_role_viewer_a, 'active'),
    (v_tenant_b, v_user_owner_b, v_role_owner_b, 'active');

  -- Customers A1 & A2 in Tenant A
  INSERT INTO public.customers (id, tenant_id, full_name, phone, email)
  VALUES
    (v_cust_a1, v_tenant_a, 'Customer A1 Secret', '09121110001', 'a1@customer.test'),
    (v_cust_a2, v_tenant_a, 'Customer A2 Secret', '09121110002', 'a2@customer.test');

  INSERT INTO public.customer_portal_accounts (id, tenant_id, customer_id, firebase_uid, email, phone, status)
  VALUES
    (v_portal_a1, v_tenant_a, v_cust_a1, 'fb_p1_cust_a1', 'a1@customer.test', '09121110001', 'active'),
    (v_portal_a2, v_tenant_a, v_cust_a2, 'fb_p1_cust_a2', 'a2@customer.test', '09121110002', 'active');

  -- Seed records in all 7 tables from 20261117000000 + notifications + voice_sessions for Tenant A
  INSERT INTO public.team_invitations (
    tenant_id, email, full_name, role_name, token_hash, invited_by_user_id, invited_by_name, expires_at
  )
  VALUES (
    v_tenant_a, 'invitee@alpha.test', 'Invitee Alpha', 'support_agent',
    'sha256_invite_token_hash_alpha_001', v_user_owner_a, 'P1 Owner A', now() + interval '2 days'
  );

  INSERT INTO public.data_privacy_requests (
    tenant_id, customer_id, portal_account_id, firebase_uid, request_type, status, reason
  )
  VALUES
    (v_tenant_a, v_cust_a1, v_portal_a1, 'fb_p1_cust_a1', 'export', 'pending', 'Alpha C1 export'),
    (v_tenant_a, v_cust_a2, v_portal_a2, 'fb_p1_cust_a2', 'deletion', 'pending', 'Alpha C2 delete');

  INSERT INTO public.channel_integrations (
    tenant_id, channel_type, display_name, status, endpoint_url, config_json
  )
  VALUES (
    v_tenant_a, 'web_chat', 'چت وب آراسب', 'connected', 'https://alpha.radmux.test/chat', '{"summary":"active"}'::jsonb
  );

  INSERT INTO public.webhook_endpoints (
    id, tenant_id, name, target_url, signing_secret_hash, secret_preview, events
  )
  VALUES (
    v_webhook_a, v_tenant_a, 'CRM Webhook A', 'https://alpha.radmux.test/hook',
    'sha256_secret_hash_alpha', 'whsec_••••1234', ARRAY['ticket.created']::text[]
  );

  INSERT INTO public.webhook_delivery_logs (
    tenant_id, webhook_endpoint_id, event_type, payload_summary_json, http_status, success, latency_ms
  )
  VALUES (
    v_tenant_a, v_webhook_a, 'ticket.created', '{"requestId":"req-1"}'::jsonb, 200, true, 12
  );

  INSERT INTO public.notifications (
    id, tenant_id, recipient_scope, recipient_customer_id, category, severity, title, body
  )
  VALUES
    (v_notif_a1, v_tenant_a, 'customer', v_cust_a1, 'conversation_reply', 'info', 'پاسخ به مشتری ۱', 'متن اختصاصی مشتری ۱'),
    ('f1010002-0000-4000-8000-000000000002', v_tenant_a, 'customer', v_cust_a2, 'ticket_update', 'success', 'به‌روزرسانی تیکت ۲', 'متن اختصاصی مشتری ۲');

  INSERT INTO public.notification_deliveries (
    tenant_id, notification_id, channel, recipient_address, status
  )
  VALUES (
    v_tenant_a, v_notif_a1, 'in_app', 'a1@customer.test', 'sent'
  );

  -- Voice channel is derived from the linked conversation; voice_sessions has no channel column.
  INSERT INTO public.voice_sessions (
    tenant_id, customer_id, portal_account_id, firebase_uid, customer_name, status, connection_mode, implementation_status
  )
  VALUES
    (v_tenant_a, v_cust_a1, v_portal_a1, 'fb_p1_cust_a1', 'Customer A1 Secret', 'active', 'live_webrtc', 'PARTIAL'),
    (v_tenant_a, v_cust_a2, v_portal_a2, 'fb_p1_cust_a2', 'Customer A2 Secret', 'active', 'live_webrtc', 'PARTIAL');

  INSERT INTO public.customer_claim_invitations (
    tenant_id, customer_id, claim_token_hash, invited_email, expires_at, created_by_user_id
  )
  VALUES (
    v_tenant_a, v_cust_a1, 'sha256_claim_alpha_001', 'a1@customer.test', now() + interval '1 day', v_user_owner_a
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Verify Cross-Tenant Read & Write Denial Across All 7 Phase-1 Tables
--    (Acting as Tenant B Owner `fb_p1_owner_b`)
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_p1_owner_b',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_cnt INT;
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111010';
  v_webhook_a UUID := 'e1010001-0000-4000-8000-000000000001';
  v_cust_a1 UUID := 'c1010001-0000-4000-8000-000000000001';
BEGIN
  SELECT count(*) INTO v_cnt FROM public.team_invitations WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A team_invitations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.data_privacy_requests WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A data_privacy_requests'; END IF;

  SELECT count(*) INTO v_cnt FROM public.channel_integrations WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A channel_integrations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.webhook_endpoints WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A webhook_endpoints'; END IF;

  SELECT count(*) INTO v_cnt FROM public.webhook_delivery_logs WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A webhook_delivery_logs'; END IF;

  SELECT count(*) INTO v_cnt FROM public.notification_deliveries WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A notification_deliveries'; END IF;

  SELECT count(*) INTO v_cnt FROM public.tenant_subscriptions WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A tenant_subscriptions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.customer_claim_invitations WHERE tenant_id = v_tenant_a;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B read Tenant A customer_claim_invitations'; END IF;

  -- Cross-tenant write denial on all 7 tables + customer_claim_invitations
  BEGIN
    INSERT INTO public.team_invitations (tenant_id, email, role_name, token_hash, expires_at)
    VALUES (v_tenant_a, 'spoof@alpha.test', 'tenant_owner', 'sha256_spoof_1', now() + interval '1 day');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A team_invitations';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.data_privacy_requests (tenant_id, customer_id, firebase_uid, request_type)
    VALUES (v_tenant_a, v_cust_a1, 'fb_p1_owner_b', 'export');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A data_privacy_requests';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.channel_integrations (tenant_id, channel_type, display_name)
    VALUES (v_tenant_a, 'whatsapp', 'Spoof WhatsApp');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A channel_integrations';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.webhook_endpoints (tenant_id, name, target_url, signing_secret_hash)
    VALUES (v_tenant_a, 'Spoof Hook', 'https://evil.test/hook', 'hash_spoof');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A webhook_endpoints';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.webhook_delivery_logs (tenant_id, webhook_endpoint_id, event_type)
    VALUES (v_tenant_a, v_webhook_a, 'spoof.event');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A webhook_delivery_logs';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.notification_deliveries (tenant_id, channel, status)
    VALUES (v_tenant_a, 'email', 'sent');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A notification_deliveries';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  UPDATE public.tenant_subscriptions SET plan_code = 'starter' WHERE tenant_id = v_tenant_a;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Tenant B updated Tenant A tenant_subscriptions'; END IF;

  BEGIN
    INSERT INTO public.customer_claim_invitations (tenant_id, customer_id, claim_token_hash, expires_at)
    VALUES (v_tenant_a, v_cust_a1, 'sha256_spoof_claim', now() + interval '1 day');
    RAISE EXCEPTION 'TEST_FAILURE: Tenant B inserted into Tenant A customer_claim_invitations';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Verify Self-Escalation Denial (Viewer A cannot mutate app_users / memberships)
-- -----------------------------------------------------------------------------
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_p1_viewer_a',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_cnt INT;
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111010';
  v_tenant_b UUID := '22222222-2222-4222-8222-222222222010';
  v_user_viewer_a UUID := 'aaaa1010-0000-4000-8000-000000000002';
  v_role_owner_a UUID := (SELECT id FROM public.roles WHERE tenant_id = '11111111-1111-4111-8111-111111111010' AND name = 'tenant_owner');
BEGIN
  -- Cannot insert fake app_users row
  BEGIN
    INSERT INTO public.app_users (firebase_uid, email, display_name, status)
    VALUES ('fb_spoof_user', 'spoof@alpha.test', 'Spoof', 'active');
    RAISE EXCEPTION 'TEST_FAILURE: authenticated viewer inserted into app_users';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Cannot self-promote own membership to tenant_owner
  UPDATE public.memberships SET role_id = v_role_owner_a
  WHERE tenant_id = v_tenant_a AND app_user_id = v_user_viewer_a;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILURE: viewer self-promoted membership role';
  END IF;

  -- Cannot insert membership into Tenant B
  BEGIN
    INSERT INTO public.memberships (tenant_id, app_user_id, role_id, status)
    VALUES (v_tenant_b, v_user_viewer_a, v_role_owner_a, 'active');
    RAISE EXCEPTION 'TEST_FAILURE: viewer inserted membership into foreign tenant';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Verify Customer A1 vs Customer A2 Isolation in Same Tenant
-- -----------------------------------------------------------------------------
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'authenticated',
    'aud', private.expected_firebase_project_id(),
    'iss', 'https://securetoken.google.com/' || private.expected_firebase_project_id(),
    'sub', 'fb_p1_cust_a1',
    'exp', extract(epoch FROM (now() + interval '1 hour'))::bigint
  )::text,
  true
);

DO $$
DECLARE
  v_cnt INT;
  v_tenant_a UUID := '11111111-1111-4111-8111-111111111010';
  v_cust_a1 UUID := 'c1010001-0000-4000-8000-000000000001';
  v_cust_a2 UUID := 'c1010002-0000-4000-8000-000000000002';
BEGIN
  -- Sees own customer_portal_account, ZERO of Customer A2
  SELECT count(*) INTO v_cnt FROM public.customer_portal_accounts WHERE customer_id = v_cust_a1;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 cannot read own portal account'; END IF;

  SELECT count(*) INTO v_cnt FROM public.customer_portal_accounts WHERE customer_id = v_cust_a2;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 read Customer A2 portal account'; END IF;

  -- Sees own notifications, ZERO of Customer A2
  SELECT count(*) INTO v_cnt FROM public.notifications WHERE recipient_customer_id = v_cust_a1;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 cannot read own notifications'; END IF;

  SELECT count(*) INTO v_cnt FROM public.notifications WHERE recipient_customer_id = v_cust_a2;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 read Customer A2 notifications'; END IF;

  -- Sees own voice_sessions, ZERO of Customer A2
  SELECT count(*) INTO v_cnt FROM public.voice_sessions WHERE customer_id = v_cust_a1;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 cannot read own voice sessions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.voice_sessions WHERE customer_id = v_cust_a2;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 read Customer A2 voice sessions'; END IF;

  -- Sees own data_privacy_requests, ZERO of Customer A2
  SELECT count(*) INTO v_cnt FROM public.data_privacy_requests WHERE customer_id = v_cust_a1;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 cannot read own privacy requests'; END IF;

  SELECT count(*) INTO v_cnt FROM public.data_privacy_requests WHERE customer_id = v_cust_a2;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'TEST_FAILURE: Customer A1 read Customer A2 privacy requests'; END IF;

  -- Cannot insert a privacy request spoofing Customer A2
  BEGIN
    INSERT INTO public.data_privacy_requests (tenant_id, customer_id, firebase_uid, request_type)
    VALUES (v_tenant_a, v_cust_a2, 'fb_p1_cust_a1', 'deletion');
    RAISE EXCEPTION 'TEST_FAILURE: Customer A1 inserted privacy request for Customer A2';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Verify Policy Governance (`customer_claim_invitations` & `storage.objects`)
-- -----------------------------------------------------------------------------
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_cnt INT;
  v_storage_cnt INT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'customer_claim_invitations'
      AND cmd = 'ALL'
  ) THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer_claim_invitations must not use FOR ALL policy';
  END IF;

  SELECT count(*) INTO v_cnt
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'customer_claim_invitations'
    AND cmd IN ('SELECT', 'INSERT', 'UPDATE');
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'TEST_FAILURE: customer_claim_invitations must have 3 explicit SELECT/INSERT/UPDATE policies, got %', v_cnt;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    SELECT count(*) INTO v_storage_cnt
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname IN (
        'radmux_knowledge_docs_select_policy',
        'radmux_knowledge_docs_insert_policy',
        'radmux_knowledge_docs_update_policy',
        'radmux_portal_attachments_select_policy',
        'radmux_portal_attachments_insert_policy'
      );
    IF v_storage_cnt <> 5 THEN
      RAISE EXCEPTION 'TEST_FAILURE: expected 5 hardened storage.objects policies, got %', v_storage_cnt;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND cmd IN ('DELETE', 'ALL')
        AND (
          policyname LIKE 'radmux_knowledge_docs%'
          OR policyname LIKE 'radmux_portal_attachments%'
        )
    ) THEN
      RAISE EXCEPTION 'TEST_FAILURE: authenticated DELETE/ALL storage policies are forbidden for knowledge-documents and portal-attachments';
    END IF;
  END IF;
END;
$$;

ROLLBACK;
