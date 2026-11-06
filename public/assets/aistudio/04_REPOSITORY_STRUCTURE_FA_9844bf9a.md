# 04 — Repository Structure and Engineering Conventions

## 1. Scaffold-first, Vercel-compatible rule
Inspect the actual Google AI Studio generated project before changing it. Preserve a working React/TypeScript scaffold and package manager. The target deployment is Vercel. For a React/Vite scaffold, use Vercel static frontend output plus root `/api` Node.js Serverless Functions. If the scaffold is framework-based, use that framework's Vercel-native serverless route mechanism. Do not introduce a permanent Express listener or assume AI Studio's preview server is the production backend.

## 2. Target structure (adapt to scaffold)
```text
radmux-support-os/
├── api/                              # Vercel Node.js Serverless Functions
│   ├── v1/
│   │   ├── identity/bootstrap.ts
│   │   ├── tenants/index.ts
│   │   ├── customers/index.ts
│   │   ├── conversations/index.ts
│   │   ├── voice/sessions.ts
│   │   ├── tickets/index.ts
│   │   ├── knowledge/documents.ts
│   │   └── events/index.ts
│   └── internal/
│       └── cron/dispatch.ts
├── src/
│   ├── app/                           # app shell/router
│   ├── components/
│   ├── features/
│   │   ├── auth/                      # Firebase client Auth
│   │   ├── tenants/
│   │   ├── customers/
│   │   ├── conversations/
│   │   ├── voice/
│   │   ├── chat/
│   │   ├── tickets/
│   │   ├── knowledge/
│   │   ├── agents/
│   │   ├── events/
│   │   ├── graph/
│   │   └── analytics/
│   ├── lib/
│   │   ├── firebase/client.ts
│   │   ├── supabase/client.ts
│   │   └── api-client.ts
│   ├── shared/
│   │   ├── schemas/
│   │   ├── types/
│   │   └── utils/
│   └── styles/
├── server/                            # shared server-only application code
│   ├── auth/firebase-admin.ts
│   ├── auth/verify-firebase-token.ts
│   ├── auth/app-check.ts
│   ├── supabase/user-client.ts
│   ├── supabase/admin-client.ts
│   ├── modules/
│   ├── providers/gemini/
│   ├── jobs/
│   ├── security/
│   └── observability/
├── supabase/
│   ├── migrations/
│   ├── seed.sql
│   └── tests/
├── docs/
│   ├── architecture/
│   ├── adr/
│   ├── api/
│   ├── runbooks/
│   └── ai/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── security/
│   ├── e2e/
│   └── ai-evals/
├── scripts/
├── public/
├── .env.example
├── vercel.json
├── README.md
├── PROJECT_STATE.md
├── DECISIONS.md
└── package.json
```

## 3. Module conventions
Each module should separate domain rules, application use cases, infrastructure adapters, schemas and tests. Route handlers in `api/` should only parse/validate request, authenticate, resolve authorization context, invoke a use case and serialize the response. Business logic must not be embedded in route files or React components.

## 4. Serverless-specific conventions
- No `app.listen()`, persistent Express server, in-memory job queue or correctness-critical global mutable state.
- A Vercel Function invocation must be independently executable from persisted state.
- Every background job must have idempotency key, lease/lock, bounded batch, retry count, next-attempt timestamp and terminal failure handling.
- No unawaited background promises after returning an HTTP response.
- Use Vercel Cron/optional Queues to invoke bounded serverless handlers.
- Never assume a later WebSocket reconnect reaches the same function instance.
- Use database/managed shared storage for session state, locks and coordination.
- Match function regions to Supabase data region where possible.

## 5. Firebase conventions
- Firebase client config is public configuration, not a secret; restrict its API key in Google Cloud Console and configure authorized domains.
- Firebase Admin SDK is server-only and may only be imported by Vercel Function/server modules.
- Keep Firebase Auth UID as `string`; never assume it is a UUID.
- Use Firebase Auth for login; do not add Firebase Firestore, Storage, Cloud Functions or Hosting SDKs.
- Never send PII, transcript or message body to Firebase Analytics.

## 6. Supabase conventions
- Supabase Postgres is the single source of truth.
- Browser Supabase client uses Firebase ID token through official third-party Auth integration and RLS.
- Server user-scoped client forwards the verified user's Firebase JWT when RLS should apply.
- `SUPABASE_SERVICE_ROLE_KEY` is server-only and bypasses RLS; use only after explicit backend authorization.
- All migrations and RLS tests are committed to Git.

## 7. Naming and code quality
- TypeScript strict mode; avoid unexplained `any`.
- Explicit types for public service interfaces.
- Zod/shared schemas at boundaries.
- No direct DB/provider calls from presentational components.
- No cross-module access to another module's private implementation.
- Structured logs and stable error codes.

## 8. Git conventions
- GitHub is source of truth; AI Studio chat is not.
- Small commits per verified vertical slice.
- Commit pattern: `feat(scope): ...`, `fix(scope): ...`, `test(scope): ...`, `docs(scope): ...`.
- Never commit `.env`, tokens, Firebase service account, Supabase service role, audio or customer data.
- Maintain `PROJECT_STATE.md`, `DECISIONS.md` and `docs/BUILD_LOG.md`.
