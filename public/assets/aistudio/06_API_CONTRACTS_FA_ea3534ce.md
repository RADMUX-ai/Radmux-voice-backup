# 06 — API Contracts (Vercel Serverless, v1)

## 1. General rules
- Prefix: `/api/v1`.
- Runtime: Node.js Vercel Function; no persistent server.
- Validate inputs/outputs with shared Zod schemas.
- Authenticate using Firebase ID token; verify with Firebase Admin SDK in the Vercel Function.
- If App Check is enabled, verify its token on sensitive/mutation routes.
- Resolve internal `app_users` and tenant membership from Supabase. Never trust browser-provided tenant ID, Firebase custom claims for business role, or user ID.
- Use Supabase third-party Firebase JWT integration for RLS-scoped user access.
- Use server-only service role only for explicitly privileged operations after authorization.
- Use `Idempotency-Key` for retriable side effects.
- Return stable error code and request ID.

## 2. Error shape
```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "اجازه دسترسی به این مورد را ندارید.",
    "request_id": "uuid",
    "details": null
  }
}
```

## 3. Identity (Firebase Auth is client-side identity provider)
Firebase SDK handles sign-up/sign-in/sign-out and password reset. Do not create duplicate password endpoints in the application API.
- `POST /api/v1/identity/bootstrap` — verify Firebase token, ensure/preserve `role: authenticated` custom claim, sync internal app_users row; client refreshes ID token after claim change.
- `GET /api/v1/identity/me` — verified identity and internal profile.
- `GET /api/v1/tenants` — memberships accessible to current user.
- `POST /api/v1/tenants` — create workspace and owner membership transactionally.
- `POST /api/v1/tenants/:tenantId/invitations` — invite staff.
- `POST /api/v1/invitations/accept` — accept invitation after identity verification.
- `PATCH /api/v1/tenants/:tenantId/members/:membershipId` — change role/status with permission check.

## 4. Customers/CRM
- `GET /api/v1/customers?cursor=&q=&tag=&status=`
- `POST /api/v1/customers`
- `GET /api/v1/customers/:customerId`
- `PATCH /api/v1/customers/:customerId`
- `GET /api/v1/customers/:customerId/timeline`
- `GET /api/v1/customers/:customerId/conversations`
- `GET /api/v1/customers/:customerId/tickets`
- `GET /api/v1/customers/:customerId/memories`
- `POST /api/v1/customers/:customerId/notes`

## 5. Conversations and chat
- `POST /api/v1/conversations`
- `GET /api/v1/conversations`
- `GET /api/v1/conversations/:conversationId`
- `GET /api/v1/conversations/:conversationId/messages`
- `POST /api/v1/conversations/:conversationId/messages`
- `POST /api/v1/conversations/:conversationId/close`
- `POST /api/v1/conversations/:conversationId/handoff`

## 6. Voice
- `POST /api/v1/voice/sessions` — authorize customer/tenant/quota, persist conversation/call/session.
- `POST /api/v1/voice/sessions/:sessionId/credentials` — mint supported short-lived Live credential/config; never return permanent Gemini key.
- `GET /api/v1/voice/sessions/:sessionId`
- `POST /api/v1/voice/sessions/:sessionId/resume`
- `POST /api/v1/voice/sessions/:sessionId/finalize` — idempotent server-side finalization.
- `GET /api/v1/calls`
- `GET /api/v1/calls/:callId`
- `GET /api/v1/calls/:callId/transcript`
- `GET /api/v1/calls/:callId/summary`

Client events are untrusted hints. Server verifies ownership and legal state transitions. A browser cannot declare authoritative usage, model result, tool result or successful completion.

## 7. Tickets
- `GET /api/v1/tickets?status=&assignee=&priority=`
- `POST /api/v1/tickets`
- `GET /api/v1/tickets/:ticketId`
- `PATCH /api/v1/tickets/:ticketId`
- `POST /api/v1/tickets/:ticketId/messages`
- `POST /api/v1/tickets/:ticketId/assign`
- `POST /api/v1/tickets/:ticketId/resolve`
- `GET /api/v1/tickets/:ticketId/history`

Customer-visible replies and internal notes must be separate. Never return internal notes to customers.

## 8. Knowledge and AI
- `POST /api/v1/knowledge/documents` — create upload intent and validate tenant/quota.
- `GET /api/v1/knowledge/documents`
- `GET /api/v1/knowledge/documents/:documentId`
- `POST /api/v1/knowledge/documents/:documentId/process`
- `POST /api/v1/knowledge/documents/:documentId/publish`
- `POST /api/v1/knowledge/documents/:documentId/archive`
- `POST /api/v1/knowledge/search` — staff-only retrieval test.
- `POST /api/v1/knowledge/evaluate-question` — answer + sources + evidence status for staff review.
- `GET /api/v1/knowledge/gaps`
- `GET /api/v1/agents`
- `POST /api/v1/agents`
- `PATCH /api/v1/agents/:agentId`
- `POST /api/v1/agents/:agentId/publish-version`
- `GET /api/v1/agents/:agentId/versions`
- `GET /api/v1/ai/runs/:runId`
- `GET /api/v1/ai/usage`

## 9. Events and analytics
- `GET /api/v1/events?aggregateType=&aggregateId=&from=&to=`
- `GET /api/v1/graph/customers/:customerId`
- `GET /api/v1/graph/conversations/:conversationId`
- `GET /api/v1/analytics/overview`
- `GET /api/v1/analytics/calls`
- `GET /api/v1/analytics/tickets`
- `GET /api/v1/analytics/quality`
- `GET /api/v1/analytics/usage`

## 10. Internal serverless jobs
- `POST /api/internal/cron/dispatch` — Vercel Cron protected by secret; claims bounded due jobs.
- `POST /api/internal/jobs/document-ingestion` — internal signed invocation or queue consumer.
- `POST /api/internal/jobs/summarize-conversation`.
- `POST /api/internal/jobs/project-events`.

Never expose internal handlers as unauthenticated public operations. Verify `CRON_SECRET`/signed job claims and re-check tenant scope before side effects.

## 11. API tests
Every route: no token, invalid/expired Firebase token, wrong Firebase project `aud`/`iss`, wrong tenant, wrong role, invalid App Check where enforced, malformed input, duplicate idempotency key, deleted/expired object and provider/database failure.
