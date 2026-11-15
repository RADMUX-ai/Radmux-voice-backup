# RADMUX AI — Production Runbook & Deployment Guide

## 1. Required Environment Variables

### Server-Only Variables (Vercel Serverless / Node.js Runtime)
Never expose these variables with a `VITE_` prefix:
- `FIREBASE_PROJECT_ID`: Firebase project ID (`gen-lang-client-0822250250`)
- `FIREBASE_CLIENT_EMAIL`: Service account email with `firebaseauth.users.get` and `firebaseauth.users.update`
- `FIREBASE_PRIVATE_KEY`: Service account RSA private key (PEM format)
- `SUPABASE_URL`: Supabase project URL (`https://elsnfkftiyxutdcsswee.supabase.co`)
- `SUPABASE_PUBLISHABLE_KEY`: Supabase anon/publishable key (used by `createUserScopedRestHeaders` to forward user JWTs so PostgreSQL RLS policies execute)
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase service-role key (used strictly for identity bootstrap, public widget gateway, and storage bucket operations)
- `GEMINI_API_KEY`: Google Gemini API key for live RAG embeddings (`gemini-embedding-001`) and grounded generation (`gemini-2.5-flash`)
- `RADMUX_ENABLE_V1_SANDBOX`: Set to `false` in Production (`NODE_ENV=production`). May only be set to `true` in local development/CI sandbox testing.

### Public Browser Variables (`VITE_*`)
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

---

## 2. Database Migration & RLS Verification Procedure

1. Apply all 10 sequential migrations in `/supabase/migrations/` in chronological order:
   - `20261108222538_u0_1_foundation_schema.sql` through `20261114231000_u0_2_revoke_anon_and_public_execute.sql`
   - `20261115000000_v1_complete_domain_and_rag_schema.sql`
   - `20261115020000_v1_customer_portal_notifications_and_readiness.sql`
2. Run the SQL & TypeScript security test suites:
   ```bash
   bun test supabase/tests/0004_0008_least_privilege.test.ts
   ```
3. Verify live Firebase-to-Supabase third-party auth & RLS isolation:
   ```bash
   bun run scripts/verify-live-firebase-supabase.ts
   ```

---

## 3. Website Widget Installation on Host Domains

1. In Operator Workspace → `ویجت وب‌سایت` (`widget`), add the target host domain (e.g. `arasbdiesel.com`) to `allowedDomains`.
2. Embed the loader script before `</body>` on the host website:
   ```html
   <script
     src="https://your-radmux-domain.com/widget/radmux-loader.js"
     data-radmux-key="wkey_arasb_prod_9f8e7d6c5b4a"
     defer
   ></script>
   ```
3. Verify that `OPTIONS /api/v1/public/widget/config` returns `204` with `Access-Control-Allow-Origin` matching the host origin.

---

## 4. Pre-Release Verification Commands

```bash
# 1. TypeScript & static analysis
npm run lint

# 2. Full unit, integration, RLS & Workflows A-H test suite
bun test

# 3. Production bundle build
npm run build
```
