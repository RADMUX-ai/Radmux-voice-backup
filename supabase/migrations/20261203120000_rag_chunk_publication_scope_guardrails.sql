-- Record the tenant owner's explicit authorization for the complete Arasb source pack.
-- All 482 source chunks become customer-retrievable; dated commercial facts retain their source scope.
-- This migration does not claim that a dated snapshot is a live/current price or offer.
BEGIN;

DO $$
DECLARE
  v_tenant_id uuid := 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';
  v_kb_count integer;
  v_website_count integer;
  v_facts_count integer;
  v_register_count integer;
  v_total_count integer;
  v_source_document_count integer;
BEGIN
  SELECT count(*) FILTER (WHERE document_code = 'ARASB-COMPLETE-WEBSITE-KB'),
         count(*) FILTER (WHERE document_code = 'ARASB-WEBSITE-SOURCE-2026-11-01'),
         count(*) FILTER (WHERE document_code = 'ARASB-INITIAL-COMMERCIAL-FACTS'),
         count(*) FILTER (WHERE document_code = 'ARASB-UPLOADED-DOCS-REGISTER'),
         count(*)
    INTO v_kb_count, v_website_count, v_facts_count, v_register_count, v_total_count
    FROM public.knowledge_chunks
   WHERE tenant_id = v_tenant_id;

  -- Fresh CI/test databases do not contain the Arasb production corpus.
  IF v_total_count = 0 THEN
    RAISE NOTICE 'No Arasb corpus is present; skipping tenant-specific publication metadata.';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenants
     WHERE id = v_tenant_id AND slug = 'arasb-diesel'
  ) THEN
    RAISE EXCEPTION 'RAG publication authorization aborted: tenant identity mismatch';
  END IF;

  SELECT count(DISTINCT code)
    INTO v_source_document_count
    FROM public.knowledge_documents
   WHERE tenant_id = v_tenant_id
     AND deleted_at IS NULL
     AND code IN (
       'ARASB-COMPLETE-WEBSITE-KB',
       'ARASB-WEBSITE-SOURCE-2026-11-01',
       'ARASB-INITIAL-COMMERCIAL-FACTS',
       'ARASB-UPLOADED-DOCS-REGISTER'
     );

  IF v_source_document_count <> 4 THEN
    RAISE EXCEPTION
      'RAG publication authorization aborted: expected four source documents, found %',
      v_source_document_count;
  END IF;

  IF v_kb_count <> 294 OR v_website_count <> 32 OR v_facts_count <> 139
     OR v_register_count <> 17 OR v_total_count <> 482 THEN
    RAISE EXCEPTION
      'RAG publication authorization aborted: unexpected corpus counts (kb %, website %, facts %, register %, total %)',
      v_kb_count, v_website_count, v_facts_count, v_register_count, v_total_count;
  END IF;
END
$$;

-- The explicit owner authorization applies to all four supplied source documents.
-- Keep the actual ingested source version distinct from the latest version in Git.
UPDATE public.knowledge_documents
   SET status = 'published',
       approval_state = 'published',
       updated_at = now()
 WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
   AND deleted_at IS NULL
   AND code IN (
     'ARASB-COMPLETE-WEBSITE-KB',
     'ARASB-WEBSITE-SOURCE-2026-11-01',
     'ARASB-INITIAL-COMMERCIAL-FACTS',
     'ARASB-UPLOADED-DOCS-REGISTER'
   );

-- Persist a concise, non-sensitive audit event for each document. The actor is recorded as
-- the service performing this migration; authorization provenance is explicitly the owner's
-- written instruction in the current conversation, not a fabricated application user ID.
INSERT INTO public.audit_logs (
  tenant_id,
  actor_type,
  actor_id,
  action,
  resource_type,
  resource_id,
  metadata_redacted,
  created_at
)
SELECT
  d.tenant_id,
  'service',
  NULL,
  'knowledge.publication.owner_authorized_chat',
  'knowledge_document',
  d.id::text,
  jsonb_build_object(
    'owner_approval_basis', 'explicit_owner_authorization_in_chat',
    'owner_approval_scope', 'entire_arasb_source_pack_all_482_chunks',
    'owner_approved_content', 'product_specs_prices_sales_terms_warranty_uploaded_docs_and_ocr',
    'source_document_code', d.code,
    'document_record_version', d.version,
    'indexed_source_version',
      CASE d.code
        WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '0.1.0'
        WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '1.0.0'
        WHEN 'ARASB-INITIAL-COMMERCIAL-FACTS' THEN '1.0.0-draft'
        WHEN 'ARASB-UPLOADED-DOCS-REGISTER' THEN '1.0.0'
        ELSE NULL
      END,
    'customer_retrieval_enabled', true,
    'commercial_snapshot_must_keep_source_date', true
  ),
  now()
FROM public.knowledge_documents d
WHERE d.tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
  AND d.deleted_at IS NULL
  AND d.code IN (
    'ARASB-COMPLETE-WEBSITE-KB',
    'ARASB-WEBSITE-SOURCE-2026-11-01',
    'ARASB-INITIAL-COMMERCIAL-FACTS',
    'ARASB-UPLOADED-DOCS-REGISTER'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.audit_logs a
    WHERE a.tenant_id = d.tenant_id
      AND a.action = 'knowledge.publication.owner_authorized_chat'
      AND a.resource_type = 'knowledge_document'
      AND a.resource_id = d.id::text
      AND a.metadata_redacted->>'owner_approval_basis' = 'explicit_owner_authorization_in_chat'
  );

-- All chunks from the explicitly authorized source pack are customer-retrievable.
-- Commercial dates, OCR/source lineage, and conflicts remain explicit metadata so the AI
-- can answer from the pack without presenting a historical snapshot as a live quote.
UPDATE public.knowledge_chunks
   SET metadata =
       (COALESCE(metadata, '{}'::jsonb) - 'internal_exclusion_reason' - 'owner_reviewed_at')
       || jsonb_build_object(
            'approval_status', 'published',
            'customer_facing_eligible', true,
            'publication_scope',
              CASE
                WHEN content ~* '(KAM-064|SHA-061|SAI-081)'
                  THEN 'historical_only'
                WHEN content ~* '(قیمت|مبلغ|پیش[[:space:]]*پرداخت|اقساط|چک|تسهیلات|فروش|گارانتی|ضمانت|موجودی|تحویل|اعتبار[[:space:]]*طرح)'
                 AND content ~* '[0-9۰-۹]'
                 AND content ~* '(ریال|تومان|ماه|سال|روز|کیلومتر|بخشنامه|طرح)'
                  THEN 'historical_only'
                WHEN content ~* '(قیمت[[:space:]]*تاریخی|قیمت[[:space:]]*قدیمی|snapshot[[:space:]]*قیمت|طرح[[:space:]]*منقضی)'
                  THEN 'historical_only'
                ELSE 'customer_facing_reference'
              END,
            'source_kind',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN 'owner_authorized_website_knowledge_base'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN 'owner_authorized_website_snapshot'
                WHEN 'ARASB-INITIAL-COMMERCIAL-FACTS' THEN 'owner_authorized_commercial_fact_ledger'
                WHEN 'ARASB-UPLOADED-DOCS-REGISTER' THEN 'owner_authorized_uploaded_document_and_ocr_register'
                ELSE 'owner_authorized_source_pack'
              END,
            'source_captured_at',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '2026-11-03T00:00:00Z'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '2026-11-01T00:00:00Z'
                ELSE NULL
              END,
            'source_version',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '0.1.0'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '1.0.0'
                WHEN 'ARASB-INITIAL-COMMERCIAL-FACTS' THEN '1.0.0-draft'
                WHEN 'ARASB-UPLOADED-DOCS-REGISTER' THEN '1.0.0'
                ELSE NULL
              END,
            'repository_latest_version',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '0.2.0'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '1.0.0'
                ELSE NULL
              END,
            'reingestion_required', document_code = 'ARASB-COMPLETE-WEBSITE-KB',
            'source_fact_validation', 'owner_authorized_not_independently_fact_verified; preserve provenance and conflicts',
            'source_freshness_policy',
              CASE
                WHEN content ~* '(KAM-064|SHA-061|SAI-081)'
                  OR (
                    content ~* '(قیمت|مبلغ|پیش[[:space:]]*پرداخت|اقساط|چک|تسهیلات|فروش|گارانتی|ضمانت|موجودی|تحویل|اعتبار[[:space:]]*طرح)'
                    AND content ~* '[0-9۰-۹]'
                    AND content ~* '(ریال|تومان|ماه|سال|روز|کیلومتر|بخشنامه|طرح)'
                  )
                  THEN 'dated_snapshot_not_live_current; cite source date and disclose conflicts'
                ELSE 'owner_authorized_source_pack; reconfirm dynamic present-day facts'
              END,
            'publication_authorization',
              jsonb_build_object(
                'basis', 'explicit_owner_authorization_in_chat',
                'authorized_at', now(),
                'authorization_scope', 'entire_arasb_source_pack_all_482_chunks',
                'authorized_by', 'tenant_owner_chat_instruction'
              ),
            'publication_metadata_reconciled_at', now()
          )
 WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
   AND document_code IN (
     'ARASB-COMPLETE-WEBSITE-KB',
     'ARASB-WEBSITE-SOURCE-2026-11-01',
     'ARASB-INITIAL-COMMERCIAL-FACTS',
     'ARASB-UPLOADED-DOCS-REGISTER'
   );

DO $$
DECLARE
  v_public integer;
  v_internal integer;
  v_pending integer;
  v_authorized integer;
  v_total integer;
  v_audit integer;
BEGIN
  SELECT
    count(*) FILTER (WHERE metadata->>'approval_status' = 'published'
                      AND metadata->>'customer_facing_eligible' = 'true'
                      AND metadata->'publication_authorization'->>'basis' = 'explicit_owner_authorization_in_chat'),
    count(*) FILTER (WHERE metadata->>'publication_scope' = 'internal_only'
                      OR metadata->>'customer_facing_eligible' = 'false'),
    count(*) FILTER (WHERE metadata->>'approval_status' = 'pending_review'),
    count(*) FILTER (WHERE metadata->'publication_authorization'->>'basis' = 'explicit_owner_authorization_in_chat'),
    count(*)
  INTO v_public, v_internal, v_pending, v_authorized, v_total
  FROM public.knowledge_chunks
  WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
    AND document_code IN (
      'ARASB-COMPLETE-WEBSITE-KB',
      'ARASB-WEBSITE-SOURCE-2026-11-01',
      'ARASB-INITIAL-COMMERCIAL-FACTS',
      'ARASB-UPLOADED-DOCS-REGISTER'
    );

  SELECT count(*)
    INTO v_audit
    FROM public.audit_logs
   WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
     AND action = 'knowledge.publication.owner_authorized_chat'
     AND resource_type = 'knowledge_document'
     AND metadata_redacted->>'owner_approval_basis' = 'explicit_owner_authorization_in_chat';

  IF v_total = 0 THEN
    RAISE NOTICE 'No Arasb chunks are present; no post-migration data assertion is required.';
    RETURN;
  END IF;

  IF v_total <> 482 OR v_public <> 482 OR v_authorized <> 482
     OR v_internal <> 0 OR v_pending <> 0 OR v_audit <> 4 THEN
    RAISE EXCEPTION
      'RAG owner authorization verification failed (total %, public %, authorized %, internal %, pending %, audit docs %)',
      v_total, v_public, v_authorized, v_internal, v_pending, v_audit;
  END IF;
END
$$;

COMMIT;
