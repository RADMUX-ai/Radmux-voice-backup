-- Enforce owner-authorized, chunk-level customer publication for the Arasb pilot corpus.
-- Raw commercial facts and ingestion registers remain internal; dated offer data is historical-only.
BEGIN;

DO $$
DECLARE
  v_tenant_id uuid := 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';
  v_kb_count integer;
  v_website_count integer;
  v_facts_count integer;
  v_register_count integer;
  v_total_count integer;
  v_published_document_count integer;
BEGIN
  SELECT count(*) FILTER (WHERE document_code = 'ARASB-COMPLETE-WEBSITE-KB'),
         count(*) FILTER (WHERE document_code = 'ARASB-WEBSITE-SOURCE-2026-11-01'),
         count(*) FILTER (WHERE document_code = 'ARASB-INITIAL-COMMERCIAL-FACTS'),
         count(*) FILTER (WHERE document_code = 'ARASB-UPLOADED-DOCS-REGISTER'),
         count(*)
    INTO v_kb_count, v_website_count, v_facts_count, v_register_count, v_total_count
    FROM public.knowledge_chunks
   WHERE tenant_id = v_tenant_id;

  -- Fresh CI/test databases do not contain the production tenant corpus; this data migration is a no-op there.
  IF v_total_count = 0 THEN
    RAISE NOTICE 'No Arasb corpus is present; skipping tenant-specific publication metadata.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = v_tenant_id AND slug = 'arasb-diesel') THEN
    RAISE EXCEPTION 'RAG publication guardrail aborted: Arasb tenant identity mismatch';
  END IF;

  -- Propagate only an existing, explicitly published parent-document state; do not fabricate
  -- an owner-review event or convert an unapproved source into customer-facing evidence.
  SELECT count(*)
    INTO v_published_document_count
    FROM public.knowledge_documents
   WHERE tenant_id = v_tenant_id
     AND deleted_at IS NULL
     AND code IN (
       'ARASB-COMPLETE-WEBSITE-KB',
       'ARASB-WEBSITE-SOURCE-2026-11-01',
       'ARASB-INITIAL-COMMERCIAL-FACTS',
       'ARASB-UPLOADED-DOCS-REGISTER'
     )
     AND status = 'published'
     AND approval_state = 'published';

  IF v_published_document_count <> 4 THEN
    RAISE EXCEPTION
      'RAG publication guardrail aborted: expected four existing published/approved source documents, found %',
      v_published_document_count;
  END IF;

  IF v_kb_count <> 294 OR v_website_count <> 32 OR v_facts_count <> 139
     OR v_register_count <> 17 OR v_total_count <> 482 THEN
    RAISE EXCEPTION
      'RAG publication guardrail aborted: unexpected corpus counts (kb %, website %, facts %, register %, total %)',
      v_kb_count, v_website_count, v_facts_count, v_register_count, v_total_count;
  END IF;
END
$$;

-- The approved website/KB corpus may answer stable product/service facts.
-- Commercial values, campaigns, warranties, dated installment terms, and prices are restricted
-- to explicit historical questions; no current validity or inventory is inferred.
UPDATE public.knowledge_chunks
   SET metadata =
       metadata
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
            'source_captured_at',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '2026-11-03T00:00:00Z'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '2026-11-01T00:00:00Z'
              END,
            'source_version',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '0.1.0'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '1.0.0'
              END,
            'repository_latest_version',
              CASE document_code
                WHEN 'ARASB-COMPLETE-WEBSITE-KB' THEN '0.2.0'
                WHEN 'ARASB-WEBSITE-SOURCE-2026-11-01' THEN '1.0.0'
              END,
            'reingestion_required', document_code = 'ARASB-COMPLETE-WEBSITE-KB',
            'source_freshness_policy',
              CASE
                WHEN content ~* '(KAM-064|SHA-061|SAI-081)'
                  OR (
                    content ~* '(قیمت|مبلغ|پیش[[:space:]]*پرداخت|اقساط|چک|تسهیلات|فروش|گارانتی|ضمانت|موجودی|تحویل|اعتبار[[:space:]]*طرح)'
                    AND content ~* '[0-9۰-۹]'
                    AND content ~* '(ریال|تومان|ماه|سال|روز|کیلومتر|بخشنامه|طرح)'
                  )
                  THEN 'historical_snapshot_not_current'
                ELSE 'dated_reference_dynamic_facts_require_live_confirmation'
              END,
            'publication_metadata_reconciled_at', now()
          )
       || jsonb_build_object(
            'publication_authorization',
            coalesce(
              metadata -> 'publication_authorization',
              jsonb_build_object(
                'basis', 'existing_published_document_approval_state',
                'document_code', document_code,
                'recorded_at', now()
              )
            )
          )
 WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
   AND document_code IN ('ARASB-COMPLETE-WEBSITE-KB', 'ARASB-WEBSITE-SOURCE-2026-11-01');

-- Structured draft facts and the uploaded-document/OCR register are internal evidence only.
-- In particular, hidden/rejected OCR values must never become customer evidence.
UPDATE public.knowledge_chunks
   SET metadata =
       metadata
       || jsonb_build_object(
            'approval_status', 'internal_only',
            'customer_facing_eligible', false,
            'publication_scope', 'internal_only',
            'internal_exclusion_reason',
              CASE document_code
                WHEN 'ARASB-INITIAL-COMMERCIAL-FACTS'
                  THEN 'structured draft fact ledger; includes unresolved conflicts and rejected artifacts'
                WHEN 'ARASB-UPLOADED-DOCS-REGISTER'
                  THEN 'internal ingestion register; not a customer source'
                ELSE 'not authorized for customer retrieval'
              END,
            'owner_reviewed_at', now()
          )
 WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53'
   AND document_code IN ('ARASB-INITIAL-COMMERCIAL-FACTS', 'ARASB-UPLOADED-DOCS-REGISTER');

DO $$
DECLARE
  v_public integer;
  v_internal integer;
  v_historical integer;
  v_pending integer;
  v_total integer;
BEGIN
  SELECT
    count(*) FILTER (WHERE metadata->>'approval_status' = 'published'
                      AND metadata->>'customer_facing_eligible' = 'true'),
    count(*) FILTER (WHERE metadata->>'publication_scope' = 'internal_only'
                      AND metadata->>'customer_facing_eligible' = 'false'),
    count(*) FILTER (WHERE metadata->>'publication_scope' = 'historical_only'
                      AND metadata->>'approval_status' = 'published'
                      AND metadata->>'customer_facing_eligible' = 'true'),
    count(*) FILTER (WHERE metadata->>'approval_status' = 'pending_review'),
    count(*)
  INTO v_public, v_internal, v_historical, v_pending, v_total
  FROM public.knowledge_chunks
  WHERE tenant_id = 'ca5d4d66-318a-49b2-9270-5e2d5ac2df53';

  IF v_total = 0 THEN
    RAISE NOTICE 'No Arasb chunks are present; no post-migration data assertion is required.';
    RETURN;
  END IF;

  IF v_public <> 326 OR v_internal <> 156 OR v_historical < 1 OR v_pending <> 0 THEN
    RAISE EXCEPTION
      'RAG publication guardrail verification failed (public %, internal %, historical %, pending %)',
      v_public, v_internal, v_historical, v_pending;
  END IF;
END
$$;

COMMIT;
