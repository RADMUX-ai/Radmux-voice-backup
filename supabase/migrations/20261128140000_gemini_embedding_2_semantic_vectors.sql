-- Add a real semantic vector space without destructively replacing the existing 64d index.
-- Existing vectors remain readable while documents are re-embedded in bounded batches.
ALTER TABLE public.knowledge_chunks
  ADD COLUMN IF NOT EXISTS semantic_embedding extensions.vector(1536),
  ADD COLUMN IF NOT EXISTS semantic_embedding_model text,
  ADD COLUMN IF NOT EXISTS semantic_embedding_dimension integer;

ALTER TABLE public.knowledge_documents
  ADD COLUMN IF NOT EXISTS semantic_embedding_model text,
  ADD COLUMN IF NOT EXISTS semantic_embedding_dimension integer,
  ADD COLUMN IF NOT EXISTS semantic_embedding_count integer NOT NULL DEFAULT 0;

DO $
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.knowledge_documents'::regclass
      AND conname = 'knowledge_documents_semantic_embedding_metadata_check'
  ) THEN
    ALTER TABLE public.knowledge_documents
      ADD CONSTRAINT knowledge_documents_semantic_embedding_metadata_check
      CHECK (
        semantic_embedding_count >= 0
        AND (
          (semantic_embedding_model IS NULL AND semantic_embedding_dimension IS NULL)
          OR (
            semantic_embedding_model = 'gemini-embedding-2'
            AND semantic_embedding_dimension = 1536
          )
        )
      );
  END IF;
END;
$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.knowledge_chunks'::regclass
      AND conname = 'knowledge_chunks_semantic_embedding_metadata_check'
  ) THEN
    ALTER TABLE public.knowledge_chunks
      ADD CONSTRAINT knowledge_chunks_semantic_embedding_metadata_check
      CHECK (
        (
          semantic_embedding IS NULL
          AND semantic_embedding_model IS NULL
          AND semantic_embedding_dimension IS NULL
        )
        OR (
          semantic_embedding IS NOT NULL
          AND semantic_embedding_model = 'gemini-embedding-2'
          AND semantic_embedding_dimension = 1536
        )
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS knowledge_chunks_semantic_embedding_present_idx
  ON public.knowledge_chunks (tenant_id, document_id, chunk_index)
  WHERE semantic_embedding IS NOT NULL;

COMMENT ON COLUMN public.knowledge_chunks.semantic_embedding IS
  '1536-dimensional Gemini Embedding 2 vector. Kept separate from the legacy 64d deterministic vector for safe rolling reindexing.';
COMMENT ON COLUMN public.knowledge_chunks.semantic_embedding_model IS
  'Semantic embedding model used for semantic_embedding; currently gemini-embedding-2 only.';
COMMENT ON COLUMN public.knowledge_chunks.semantic_embedding_dimension IS
  'Semantic vector dimension; currently fixed at 1536 for Gemini Embedding 2.';
