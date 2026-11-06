# 19 — Canonical Provider Decisions: Firebase + Supabase + Vercel

This document supersedes earlier generic provider statements wherever they conflict.

## A. Firebase: Google-native identity and optional no-cost services
### Use
1. **Firebase Authentication** as the sole primary identity provider in MVP.
   - Email/password and Google sign-in.
   - Do not use phone/SMS authentication.
   - Do not enable Identity Platform multi-tenancy as the app already has application-level SaaS tenants.
2. **Firebase App Check** as optional defense-in-depth after verifying a supported web attestation provider, quota, deployment origins and enforcement mode.
3. **Firebase Cloud Messaging** optionally for web push notifications later; Supabase remains source of truth for notification records.
4. **Google Analytics for Firebase** optionally for coarse product analytics. Never send PII, transcript text, customer/ticket IDs, business content or secrets.

### Do not use in MVP
- Firestore: excluded as product database even though a limited no-cost quota exists; avoid a second source of truth and usage-triggered billing.
- Firebase Realtime Database: use Supabase Realtime where appropriate.
- Firebase Cloud Storage: use Supabase Storage.
- Firebase Cloud Functions: use Vercel Serverless Functions.
- Firebase Hosting / App Hosting: use Vercel.
- Firebase Phone Auth: SMS is billed; phone number connection is not a product requirement.
- Firebase Extensions unless separately reviewed and approved.

## B. Firebase Authentication to Supabase RLS
Use Supabase's official Third-Party Auth integration for Firebase Auth. Implementation requirements:
1. Create/register the exact Firebase project as a third-party provider in Supabase Auth settings.
2. Configure Firebase ID token custom claim `role: "authenticated"` as required by Supabase; set it server-side with Firebase Admin SDK from a Vercel Function, preserving any approved existing custom claims.
3. Refresh the client ID token after claim changes.
4. Use Supabase client `accessToken` callback to provide the current Firebase ID token.
5. Treat Firebase `sub`/UID as opaque string, not UUID.
6. RLS policy helper reads `auth.jwt()->>'sub'` and matches `app_users.firebase_uid`.
7. Validate `iss` and `aud` for the expected Firebase project in restrictive policies. Follow current Supabase docs for the exact integration syntax.
8. Store tenant membership and business roles in Supabase. Do not store tenant roles or tenant ID in custom claims.
9. Keep Supabase service-role key only in Vercel server environment; it bypasses RLS.

Example browser Supabase client pattern (adapt SDK version):
```ts
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  accessToken: async () => auth.currentUser
    ? await auth.currentUser.getIdToken()
    : null,
});
```
The Firebase `role` claim must be present in the ID token for Supabase authenticated role mapping. Do not assume a normal Firebase token automatically includes it.

## C. Supabase owns all durable product data
- PostgreSQL: tenants, users mapping, memberships, customers, conversations, messages, calls, transcripts, tickets, agent configs, documents, events, audit, usage.
- Storage: documents, audio recordings and attachments; private buckets.
- pgvector: embeddings and retrieval index.
- Realtime: scoped UI updates; not the event source of truth.
- SQL migrations and RLS tests are versioned in GitHub.

## D. Vercel owns application hosting and server-side execution
- Host frontend on Vercel.
- Host all application APIs on Vercel Node.js Serverless Functions.
- Use root `/api/**` route files for Vite scaffold, or framework-native Vercel route handlers where appropriate.
- Do not run a permanent Node/Express server.
- Use Firebase Admin SDK in Vercel for token verification and custom-claim bootstrap.
- Use server-only Supabase service role only for privileged tasks after server-side authorization.
- Use Vercel Cron + Supabase outbox/job table for durable background processing. Optional Vercel Queues requires separate plan/status/pricing verification.
- Keep function state externalized in Supabase; no correctness-critical in-memory locks or queues.
- Align Vercel function region with Supabase region.

## E. Voice and serverless
Preferred browser-to-Gemini Live connection uses short-lived/ephemeral credential issued by a Vercel Function if supported by current Live API/model/account. The permanent Gemini API key is never exposed. If relay is required, Vercel WebSocket Functions may be considered after validating current plan duration/concurrency/cost. Persist session state in Supabase; reconnect must not depend on the same function instance.

## F. Billing and no-surprise rule
The system must not silently enable Firebase Blaze, paid Firebase Storage, Firestore overages, Cloud Functions, or other paid products. Optional free products can still have quotas or require configuration. Add budget alerts where available. All cost-bearing capabilities must be recorded in an ADR and approved before enabling.

## G. Source docs to re-check during implementation
- Firebase pricing: https://firebase.google.com/pricing
- Firebase Auth: https://firebase.google.com/docs/auth
- Supabase Firebase third-party Auth: https://supabase.com/docs/guides/auth/third-party/firebase-auth
- Supabase RLS: https://supabase.com/docs/guides/database/postgres/row-level-security
- Vercel Functions: https://vercel.com/docs/functions
- Vercel Cron: https://vercel.com/docs/cron-jobs
- Vercel WebSockets: https://vercel.com/docs/functions/websockets

Pricing, plan quotas and product availability must be checked on the date of deployment, not copied from this design document.
