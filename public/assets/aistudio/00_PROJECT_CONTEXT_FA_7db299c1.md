# 00 — Project Context & Non-Negotiable Decisions

## 1. Product identity
**Working name:** RADMUX AI Support & Sales OS  
**Product type:** Multi-tenant B2B SaaS  
**Primary locale:** Persian (`fa-IR`) with complete RTL support  
**Deployment:** Vercel frontend + Vercel Node.js Serverless Functions  
**Identity provider:** Firebase Authentication  
**System of record:** Supabase PostgreSQL

## 2. Product mission
Provide each business with a private support/sales workspace. Its customers log in, start a real-time voice session or text conversation, create and track tickets, and review their own interaction history. Business staff manage customers, calls, tickets, knowledge, agents, analytics, team permissions, audit history and usage. The product does not depend on a phone number or WhatsApp number for the core voice experience.

## 3. Confirmed architecture decisions
| Concern | Decision |
|---|---|
| Tenant model | Multi-tenant SaaS; strict tenant isolation |
| Frontend | React + TypeScript using the actual Google AI Studio scaffold; Vercel deployment |
| Backend | Stateless Node.js Vercel Functions; no permanently running application server |
| Authentication | Firebase Authentication; no Firebase Phone Auth in MVP |
| Firebase services | Firebase Auth, optional App Check, optional FCM, optional Analytics only |
| Data | Supabase PostgreSQL is the single source of truth for all domain records |
| File storage | Supabase Storage, private buckets |
| Vector search | Supabase PostgreSQL + pgvector |
| Realtime updates | Supabase Realtime where justified and correctly scoped |
| Firebase database/storage | Do not use Firestore, Firebase Realtime Database or Cloud Storage as product persistence |
| Firebase compute/hosting | Do not use Firebase Cloud Functions, Firebase Hosting or Firebase App Hosting |
| AI | Gemini Live for voice; server-side Gemini APIs for RAG/orchestration |
| Knowledge | Tenant-scoped, versioned RAG; no fine-tuning in MVP |
| Memory | Tenant/customer-scoped facts and episodic summaries with provenance |
| Events | Append-only events + transactional outbox + graph projections |
| Background work | Vercel Serverless Functions triggered by Vercel Cron; optional Vercel Queues only after current availability/plan review |
| Architecture | Modular monolith in a serverless deployment; split services only after evidence and ADR |

## 4. Product boundaries
### In scope
- Tenant onboarding, workspace settings and tenant-aware domains.
- Customer and staff accounts.
- Firebase Auth identity, app-level RBAC and Supabase RLS.
- Voice calls, text chat, conversations, transcripts and summaries.
- Tickets, staff assignment and escalation.
- Tenant knowledge ingestion, document versions, extraction, embeddings and hybrid retrieval.
- Evidence-grounded Persian answers and out-of-scope refusal.
- Customer memory, event timeline and graph visualization.
- AI agent settings, policies, evaluations, audit, analytics and usage metering.
- Vercel deployment, preview/staging/production environments and serverless API routes.

### Explicitly excluded from MVP
- Outbound PSTN/telephone calling.
- WhatsApp/Instagram/Telegram integrations.
- Firebase Firestore, Firebase Realtime Database, Firebase Cloud Storage, Firebase Hosting, Firebase App Hosting and Firebase Cloud Functions.
- Firebase Phone Authentication / SMS OTP.
- Supabase Auth as the primary application identity provider. Firebase Auth is primary; Supabase accepts Firebase JWTs through its third-party Auth integration.
- Autonomous order changes, refunds, price changes or inventory changes without separately authorized backend tools.
- Fine-tuning, Neo4j, Kubernetes and microservice fleet.

## 5. Firebase usage policy
Use Firebase only where it provides a clear Google-native, no-cost or quota-based benefit:
- Firebase Authentication: email/password and Google sign-in; avoid phone/SMS authentication.
- Firebase App Check: optional defense-in-depth after the web attestation provider and quotas are verified.
- Firebase Cloud Messaging: optional web push notifications; not the source of truth for notifications.
- Google Analytics for Firebase: optional coarse product analytics; never send PII, transcripts, customer IDs, ticket content or business secrets.

All Firebase free/no-cost quotas and feature availability must be verified against the current plan. Do not enable a Firebase feature that requires paid billing without an ADR and explicit approval. If a Firebase capability becomes paid or exceeds its no-cost quota, use the corresponding Supabase capability or disable the optional feature. Never silently enable Blaze billing.

## 6. Core product principles
1. Tenant isolation first: server authorization + RLS + database constraints.
2. Evidence before answer: every factual business response must be supported by active tenant-authorized data or verified tool output.
3. No fabricated operations: never claim success until backend confirms success.
4. Human escalation: unsupported, conflicting or sensitive requests can be escalated.
5. One customer timeline across voice, chat, tickets and events.
6. Auditable AI: store model/provider, prompt version, source IDs, tool calls, validations, latency and reported usage; minimize raw sensitive content.
7. Persian-first accessible RTL UX.
8. Small verified increments: no phase progresses while its required gate fails.
9. Stateless backend: no correctness-critical state in Vercel function memory.
10. GitHub repository is the durable source of truth; AI Studio chat is not project memory.

## 7. Identity model
- Firebase UID is a string and is the external identity subject.
- Maintain an internal `app_users` UUID and map it uniquely to `firebase_uid`.
- Store tenant memberships and business roles in Supabase, not Firebase custom claims.
- The only required Supabase Postgres role custom claim for the Firebase JWT integration is `role: authenticated`, following current Supabase guidance.
- Do not use `auth.uid()` assuming Firebase UID is a UUID. RLS policies must compare the validated JWT `sub` claim to `app_users.firebase_uid`, or use a reviewed helper that does so.
- Never trust tenant_id or staff role sent by the browser.

## 8. Definition of done
A production claim is allowed only after the deployment-specific tests in `10_TESTING_QUALITY_GATES_FA.md` pass. A visual preview or successful build is not production readiness.
