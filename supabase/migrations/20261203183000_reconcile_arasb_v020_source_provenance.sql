-- Reconcile the v0.2.0 corpus metadata with the source actually ingested and embedded.
-- This is a metadata-only correction: no chunk content or vector is re-created or changed.
BEGIN;

DO $$
DECLARE
  v_doc_id uuid;
  v_doc_version text;
  v_doc_status text;
  v_approval_state text;
  v_chunk_count integer;
  v_semantic_count integer;
  v_authorized_count integer;
BEGIN
  SELECT id, version, status, approval_state
    INTO v_doc_id, v_doc_version, v_doc_status, v_approval_state
    FROM public.knowledge_documents
   WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'::uuid
     AND code = 'ARASB-COMPLETE-WEBSITE-KB'
     AND deleted_at IS NULL;

  -- Clean local CI databases do not contain production tenant content. Keep replay
  -- idempotent there; when the production document exists, validate it strictly.
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_doc_version <> '0.2.0'
     OR v_doc_status <> 'published' OR v_approval_state <> 'published' THEN
    RAISE EXCEPTION 'Arasb v0.2.0 source reconciliation aborted: published document identity/version mismatch';
  END IF;

  SELECT
    count(*)::integer,
    count(*) FILTER (
      WHERE semantic_embedding IS NOT NULL
        AND semantic_embedding_model = 'gemini-embedding-2'
        AND vector_dims(semantic_embedding) = 1536
    )::integer,
    count(*) FILTER (
      WHERE metadata->>'approval_status' = 'published'
        AND metadata->>'customer_facing_eligible' = 'true'
        AND metadata->'publication_authorization'->>'basis' = 'explicit_owner_authorization_in_chat'
    )::integer
    INTO v_chunk_count, v_semantic_count, v_authorized_count
    FROM public.knowledge_chunks
   WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'::uuid
     AND document_code = 'ARASB-COMPLETE-WEBSITE-KB'
     AND document_version = '0.2.0';

  IF v_chunk_count <> 294 OR v_semantic_count <> 294 OR v_authorized_count <> 294 THEN
    RAISE EXCEPTION
      'Arasb v0.2.0 source reconciliation aborted: expected 294 published, owner-authorized 1536d semantic chunks; found chunks %, semantic %, authorized %',
      v_chunk_count, v_semantic_count, v_authorized_count;
  END IF;
END
$$;

UPDATE public.knowledge_chunks
   SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
     'source_version', '0.2.0',
     'repository_latest_version', '0.2.0',
     'reingestion_required', false,
     'source_fact_validation', 'owner_authorized_not_independently_fact_verified; preserve provenance and conflicts',
     'source_freshness_policy', 'v0.2.0 source is already ingested; reconfirm dynamic present-day facts against live operational systems',
     'source_provenance_reconciled_at', now()
   )
 WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'::uuid
   AND document_code = 'ARASB-COMPLETE-WEBSITE-KB'
   AND document_version = '0.2.0'
   AND metadata->'publication_authorization'->>'basis' = 'explicit_owner_authorization_in_chat';

INSERT INTO public.audit_logs (
  tenant_id, actor_type, actor_id, action, resource_type, resource_id,
  metadata_redacted, created_at
)
SELECT
  d.tenant_id,
  'service',
  NULL,
  'knowledge.source_provenance.reconciled',
  'knowledge_document',
  d.id::text,
  jsonb_build_object(
    'source_version', '0.2.0',
    'repository_latest_version', '0.2.0',
    'reingestion_required', false,
    'chunk_count', 294,
    'semantic_embedding_model', 'gemini-embedding-2',
    'semantic_embedding_dimension', 1536,
    'change_scope', 'metadata_only_no_content_or_embedding_changes',
    'reason', 'Repository source header, document record version, chunk document_version and persisted semantic vectors all identify 0.2.0; prior metadata incorrectly labelled source_version 0.1.0 and reingestion_required true.'
  ),
  now()
FROM public.knowledge_documents d
WHERE d.tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'::uuid
  AND d.code = 'ARASB-COMPLETE-WEBSITE-KB'
  AND d.version = '0.2.0'
  AND NOT EXISTS (
    SELECT 1
      FROM public.audit_logs a
     WHERE a.tenant_id = d.tenant_id
       AND a.action = 'knowledge.source_provenance.reconciled'
       AND a.resource_type = 'knowledge_document'
       AND a.resource_id = d.id::text
       AND a.metadata_redacted->>'source_version' = '0.2.0'
  );

DO $$
DECLARE
  v_total integer;
  v_correct integer;
  v_authorized integer;
BEGIN
  -- No tenant corpus is expected in a clean schema replay.
  IF NOT EXISTS (
    SELECT 1
      FROM public.knowledge_documents
     WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'::uuid
       AND code = 'ARASB-COMPLETE-WEBSITE-KB'
       AND version = '0.2.0'
       AND deleted_at IS NULL
  ) THEN
    RETURN;
  END IF;

  SELECT
    count(*)::integer,
    count(*) FILTER (
      WHERE metadata->>'source_version' = '0.2.0'
        AND metadata->>'repository_latest_version' = '0.2.0'
        AND metadata->>'reingestion_required' = 'false'
    )::integer,
    count(*) FILTER (
      WHERE metadata->>'customer_facing_eligible' = 'true'
        AND metadata->'publication_authorization'->>'basis' = 'explicit_owner_authorization_in_chat'
        AND semantic_embedding IS NOT NULL
        AND semantic_embedding_model = 'gemini-embedding-2'
        AND vector_dims(semantic_embedding) = 1536
    )::integer
    INTO v_total, v_correct, v_authorized
    FROM public.knowledge_chunks
   WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'::uuid
     AND document_code = 'ARASB-COMPLETE-WEBSITE-KB'
     AND document_version = '0.2.0';

  IF v_total <> 294 OR v_correct <> 294 OR v_authorized <> 294 THEN
    RAISE EXCEPTION
      'Arasb v0.2.0 provenance verification failed: total %, corrected %, authorized semantic %, expected 294 each',
      v_total, v_correct, v_authorized;
  END IF;
END
$$;

COMMIT;
