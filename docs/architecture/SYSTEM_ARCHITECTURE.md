# RADMUX AI — System Architecture

## 1. High-Level Topology

```
+-----------------------------------------------------------------------------------+
|                                CLIENT SURFACES                                    |
|                                                                                   |
|  1. Application A: Operator Workspace (React 19 + Vite 8 + Tailwind v4 RTL)       |
|  2. Application B: Customer Portal (/portal, customer-scoped React surface)       |
|  3. Website Widget: /widget/radmux-loader.js (External Host DOM + CORS)           |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS / JSON
                                          v
+-----------------------------------------------------------------------------------+
|                     VERCEL NODE.JS SERVERLESS API LAYER                           |
|                                                                                   |
|  - /api/health                     (Liveness & version probe)                     |
|  - /api/v1/identity/bootstrap      (Firebase ID token verification + claim sync)  |
|  - /api/v1/identity/me             (App user + tenant membership resolution)      |
|  - /api/v1/*                       (Unified V1 Router -> server/v1/api-router.ts) |
|      ├── /api/v1/public/widget/*   (Origin-validated CORS + wsession_* tokens)    |
|      ├── /api/v1/portal/*          (Customer Portal boundary + sanitization)      |
|      └── /api/v1/*                 (Operator Workspace RBAC-protected routes)     |
+-----------------------------------------+-----------------------------------------+
                                          |
            +-----------------------------+-----------------------------+
            |                                                           |
            v                                                           v
+---------------------------------------+   +---------------------------------------+
|     SUPABASE POSTGRESQL 17 + RLS      |   |       GOOGLE GEMINI AI PLATFORM       |
|                                       |   |                                       |
|  - 33 public tables with FORCE RLS    |   |  - gemini-2.5-flash / pro             |
|  - pgvector (768-d embeddings)        |   |  - gemini-embedding-001 (768-d)       |
|  - Private Storage:                   |   |  - Grounded RAG + Citation Enforcer   |
|    knowledge-documents bucket         |   |  - Price Disclosure Policy Guardrail  |
+---------------------------------------+   +---------------------------------------+
```

## 2. Strict Architectural Boundaries

1. **Zero Firestore (`ADR-0002`):** Firebase is used strictly for Authentication (`firebase/auth` on client, Firebase Admin JWKS verification on server). All relational, vector, and audit state resides in Supabase PostgreSQL.
2. **Client/Server Separation:** Frontend code under `src/*` never imports `server/*` modules or service-role secrets.
3. **Fail-Closed User-Scoped PostgREST (`SupabaseV1DomainRepository`):**
   - When an authenticated operator's `firebaseIdToken` is present and `preferServiceRole` is `false`, `SupabaseV1DomainRepository.getHeaders()` requires `createUserScopedRestHeaders()` to succeed so PostgreSQL RLS policies execute under the caller's JWT.
   - If user-scoped header construction fails, the repository throws `503 SUPABASE_USER_SCOPE_UNAVAILABLE` rather than silently falling back to `SUPABASE_SERVICE_ROLE_KEY`.
4. **Fail-Closed Binary Storage Ingestion (`server/v1/rag-pipeline.ts`):**
   - When `storageUploader` is configured during knowledge document ingestion, if binary upload to the private `knowledge-documents` bucket returns `null` or fails, `runDocumentIngestionPipeline` throws `ERR_STORAGE_UPLOAD_FAILED` (`502 STORAGE_UPLOAD_FAILED`), preventing any document from being marked `published` without its underlying binary object when storage is active.
