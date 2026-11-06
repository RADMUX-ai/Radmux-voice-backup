# 09 — Security, Privacy and Threat Model: Firebase + Supabase + Vercel

## 1. Security objectives
Confidentiality, integrity, availability, tenant isolation, least privilege, auditability, safe tool execution and controlled retention.

## 2. Threats and mitigations
| Threat | Required mitigation |
|---|---|
| Cross-tenant IDOR | Vercel authorization + Supabase RLS + composite FK + negative tests |
| Forged Firebase token | Firebase Admin SDK `verifyIdToken`; verify project/audience/issuer |
| Wrong Firebase project JWT reaching Supabase | Supabase third-party integration for exact project; restrictive `iss`/`aud` RLS checks |
| Firebase UID cast error | Treat UID as opaque string; use `auth.jwt()->>'sub'`; never assume UUID |
| Forged tenant/role from browser | Load active membership/role from Supabase every privileged request |
| Missing Supabase role claim | Ensure Firebase custom claim `role: authenticated`; preserve existing claims and refresh ID token |
| Service-role key leak | Server-only Vercel secret; never public environment prefix; secret scanning |
| Firebase Admin service account leak | Server-only Vercel secret; rotate and audit |
| App Check bypass | Optional App Check verification on sensitive routes; never replace Auth/RLS |
| Prompt injection in document | Treat retrieved content as untrusted; strict policy and tool allowlist |
| Tool misuse | Server-side schema, authorization, idempotency and audit |
| Malicious upload | MIME/signature checks, size limits, parser isolation, optional scanning |
| XSS/CSRF | Sanitization, CSP, secure session practices and origin checks |
| Abuse/DoS | Vercel route rate limits, per-tenant quotas, payload size caps |
| Private recording exposure | Private Supabase bucket, signed URLs, consent and retention checks |
| Sensitive analytics leakage | Firebase Analytics never receives PII/transcripts/customer IDs |
| Job replay/duplicate | Outbox idempotency, lease and deduplication key |
| Serverless cold start/ephemeral state | Persist all state in Supabase; functions stateless |

## 3. Authentication and authorization controls
- Firebase Auth handles login methods; no phone/SMS Auth in MVP.
- Vercel verifies Firebase ID token with Admin SDK before protected operations.
- Firebase UID is string; internal `app_users.id` is UUID linked by unique `firebase_uid`.
- Supabase third-party Auth integration accepts Firebase JWTs; configure `role: authenticated` claim per official instructions.
- RLS reads JWT `sub` string and maps it to `app_users.firebase_uid`; do not assume `auth.uid()` works for non-UUID Firebase UID.
- Application roles and tenant membership live in Supabase; do not put roles/tenant IDs in Firebase custom claims.
- Service-role functions must independently resolve caller, membership, permission and target ownership before privileged write.

## 4. Provider use restrictions
Allowed Firebase services: Authentication, optional App Check, optional FCM and optional non-PII Analytics. Prohibited in MVP: Firestore, Realtime Database, Cloud Storage, Hosting/App Hosting, Cloud Functions and Phone Auth. This avoids hidden Blaze requirements/overages and duplicate systems of record. Verify current Firebase plan quotas before enabling optional products.

## 5. Vercel serverless controls
- Store server-only secrets in Vercel Environment Variables separately for Preview/Staging/Production.
- Use Node.js Functions for Firebase Admin SDK and privileged integrations.
- No persistent process/global state for authorization, queue or user context.
- Protect Cron/internal job routes with a high-entropy secret and/or signed job claim.
- Bound function duration, body size and concurrency; check plan-specific limits.
- Restrict CORS to approved origins.
- Place functions near Supabase region where possible.
- Do not expose `/api/internal/*` as unauthenticated endpoints.

## 6. Privacy and consent
- Explain microphone use before permission.
- Recording disabled until tenant policy, notice, lawful basis/consent and retention are configured.
- Transcript and audio retention are separate settings.
- Provide export/correction/deletion workflow.
- Minimize PII sent to Gemini; redact identifiers where possible.
- Do not send PII or message content to Firebase Analytics.
- Establish incident response and jurisdiction-specific privacy obligations before public commercial launch.

## 7. Security gate
Test Firebase JWT forgery/project mismatch, expired token, missing role claim, cross-tenant access via API/RLS/Storage/Realtime/vector search, App Check where enforced, service-role abuse, secrets in bundles, Cron route abuse, file upload, prompt injection, tool permissions, log redaction and deletion/retention.
