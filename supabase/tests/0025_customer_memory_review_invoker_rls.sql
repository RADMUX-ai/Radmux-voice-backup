-- Customer-memory review SECURITY INVOKER + INSERT-only RLS integration test.
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', json_build_object('role','service_role','iss','supabase')::text, true);

INSERT INTO public.tenants (id,name,slug)
VALUES ('55555555-5555-4555-8555-555555555501','Customer Memory Invoker RLS Test','customer-memory-invoker-rls-test');

INSERT INTO public.app_users (id,firebase_uid,email,display_name)
VALUES
 ('55555555-5555-4555-8555-555555555502','firebase-memory-review-owner','memory-owner@example.invalid','Memory Review Owner'),
 ('55555555-5555-4555-8555-555555555503','firebase-memory-review-viewer','memory-viewer@example.invalid','Memory Review Viewer');

DO $$
DECLARE
 v_tenant uuid := '55555555-5555-4555-8555-555555555501';
 v_owner uuid := '55555555-5555-4555-8555-555555555502';
 v_viewer uuid := '55555555-5555-4555-8555-555555555503';
 v_owner_role uuid;
 v_viewer_role uuid;
BEGIN
 SELECT id INTO v_owner_role FROM public.roles WHERE tenant_id=v_tenant AND name='tenant_owner';
 SELECT id INTO v_viewer_role FROM public.roles WHERE tenant_id=v_tenant AND name='viewer';
 IF v_owner_role IS NULL OR v_viewer_role IS NULL THEN
   RAISE EXCEPTION 'TEST_FIXTURE_TENANT_SYSTEM_ROLES_MISSING';
 END IF;
 INSERT INTO public.memberships (tenant_id,app_user_id,role_id,status)
 VALUES (v_tenant,v_owner,v_owner_role,'active'),(v_tenant,v_viewer,v_viewer_role,'active');
END;
$$;

INSERT INTO public.customers (id,tenant_id,full_name,phone)
VALUES ('55555555-5555-4555-8555-555555555504','55555555-5555-4555-8555-555555555501','Customer Memory Test','+10000005555');

INSERT INTO public.conversations (id,tenant_id,customer_id,customer_name,subject,channel,status,priority)
VALUES ('55555555-5555-4555-8555-555555555505','55555555-5555-4555-8555-555555555501',
'55555555-5555-4555-8555-555555555504','Customer Memory Test','Memory source fixture','web_chat','resolved','medium');

INSERT INTO public.messages (id,tenant_id,conversation_id,sender_type,sender_name,body,is_internal_note)
VALUES ('55555555-5555-4555-8555-555555555506','55555555-5555-4555-8555-555555555501',
'55555555-5555-4555-8555-555555555505','human_agent','Support Agent',
'The customer confirmed that afternoon phone follow-up is preferred.',false);

INSERT INTO public.customer_memories (
 id,tenant_id,customer_id,memory_type,content,confidence,
 source_conversation_id,source_message_id,source_type,sensitivity,created_by_user_id
)
VALUES ('55555555-5555-4555-8555-555555555507','55555555-5555-4555-8555-555555555501',
'55555555-5555-4555-8555-555555555504','preference','Customer prefers afternoon phone follow-up.',0.95,
'55555555-5555-4555-8555-555555555505','55555555-5555-4555-8555-555555555506',
'staff_entered','normal','55555555-5555-4555-8555-555555555502');

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',json_build_object(
 'role','authenticated',
 'aud',private.expected_firebase_project_id(),
 'iss','https://securetoken.google.com/'||private.expected_firebase_project_id(),
 'sub','firebase-memory-review-owner',
 'exp',extract(epoch FROM (now()+interval '1 hour'))::bigint
)::text,true);
SELECT set_config('request.jwt.claim.role','authenticated',true);

DO $$
DECLARE
 v_tenant uuid := '55555555-5555-4555-8555-555555555501';
 v_customer uuid := '55555555-5555-4555-8555-555555555504';
 v_memory uuid := '55555555-5555-4555-8555-555555555507';
 v_owner uuid := '55555555-5555-4555-8555-555555555502';
 v_viewer uuid := '55555555-5555-4555-8555-555555555503';
 v_result jsonb;
 v_count integer;
 v_error text;
BEGIN
 IF private.current_app_user_id() IS DISTINCT FROM v_owner THEN
   RAISE EXCEPTION 'TEST_FAILURE: Firebase JWT must resolve to the owner app_user';
 END IF;
 IF NOT private.has_tenant_permission(v_tenant,'tenant.settings.manage'::text)
    OR NOT private.has_tenant_permission(v_tenant,'conversations.read'::text) THEN
   RAISE EXCEPTION 'TEST_FAILURE: owner fixture lacks required permissions';
 END IF;

 v_result := public.radmux_review_customer_memory(
   v_tenant,v_customer,v_memory,'approved','staff_verified',NULL,
   'Source verified against the original customer conversation.'
 );
 IF v_result->>'review_state'<>'approved'
    OR v_result->>'verification_status'<>'staff_verified'
    OR v_result->>'reviewer_user_id'<>v_owner::text
    OR v_result->>'reviewer_portal_account_id' IS NOT NULL THEN
   RAISE EXCEPTION 'TEST_FAILURE: unexpected review result: %',v_result;
 END IF;

 SELECT count(*) INTO v_count FROM public.customer_memory_reviews
 WHERE tenant_id=v_tenant AND memory_id=v_memory AND reviewer_user_id=v_owner;
 IF v_count<>1 THEN
   RAISE EXCEPTION 'TEST_FAILURE: expected exactly one review row, got %',v_count;
 END IF;

 -- INSERT is allowed by RLS only for the exact authenticated actor.
 BEGIN
   INSERT INTO public.customer_memory_reviews (
    tenant_id,customer_id,memory_id,review_state,verification_status,
    reviewer_user_id,reviewer_portal_account_id,expires_at,decision_reason
   )
   VALUES (v_tenant,v_customer,v_memory,'rejected','unverified',v_viewer,NULL,NULL,
           'Spoofed actor must be denied.');
   RAISE EXCEPTION 'TEST_FAILURE: actor spoofing unexpectedly passed INSERT RLS';
 EXCEPTION WHEN insufficient_privilege THEN
   NULL;
 END;

 -- A viewer lacks tenant.settings.manage and must be denied by both the RPC
 -- permission check and the table INSERT policy.
 PERFORM set_config('request.jwt.claims',json_build_object(
  'role','authenticated',
  'aud',private.expected_firebase_project_id(),
  'iss','https://securetoken.google.com/'||private.expected_firebase_project_id(),
  'sub','firebase-memory-review-viewer',
  'exp',extract(epoch FROM (now()+interval '1 hour'))::bigint
 )::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 BEGIN
   PERFORM public.radmux_review_customer_memory(
    v_tenant,v_customer,v_memory,'rejected','unverified',NULL,
    'Viewer should not be able to review.'
   );
   RAISE EXCEPTION 'TEST_FAILURE: viewer unexpectedly reviewed memory';
 EXCEPTION WHEN raise_exception THEN
   GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
   IF v_error<>'CUSTOMER_MEMORY_REVIEW_FORBIDDEN' THEN RAISE; END IF;
 END;
END;
$$;
ROLLBACK;
