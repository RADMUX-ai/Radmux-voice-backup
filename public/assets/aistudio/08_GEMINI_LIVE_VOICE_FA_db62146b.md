# 08 — Gemini Live Voice Engineering on Vercel

## 0. Current API verification
At implementation time, inspect current official Gemini Live documentation for model availability, ephemeral token support, session limits, resumption, audio formats, supported tools, pricing and region/account restrictions. Record the exact verified model ID and verification date in an ADR. Do not hard-code an old preview model from this document.

## 1. Provider adapter
```ts
interface RealtimeVoiceProvider {
  createSession(input: AuthorizedSessionInput): Promise<SessionBootstrap>;
  resumeSession(input: ResumeInput): Promise<SessionBootstrap>;
  validateProviderEvent(event: unknown): ValidatedProviderEvent;
  closeSession(input: CloseSessionInput): Promise<void>;
}
```
Gemini SDK types stay inside `server/providers/gemini-live`.

## 2. Preferred topology
1. Browser authenticates through Firebase Auth.
2. Browser calls Vercel Function to create the call.
3. Vercel verifies Firebase ID token, tenant/customer relationship, quota and optional App Check.
4. Vercel persists `calls` and `call_sessions` in Supabase.
5. Vercel mints a short-lived Gemini Live credential/config only if current API supports it for the chosen model/account.
6. Browser connects directly to Gemini Live using that bounded credential.
7. Permanent Gemini API key remains only in Vercel environment secrets.
8. Browser sends final/interim transcript metadata and lifecycle hints; server verifies and persists authoritative records. Never trust client-reported provider usage or tool results.

## 3. Vercel WebSocket relay fallback
As of the current 2026 platform documentation, Vercel Functions support WebSockets. Use a relay only if direct ephemeral-token connection cannot safely support the required Live API features. Before enabling relay, verify the current Vercel plan's function duration, concurrency, WebSocket behavior, billing and maximum connection lifecycle. Persist session state in Supabase; never rely on function memory or reconnecting to the same function instance. Measure p50/p95 latency and test multi-user concurrency. Keep a documented switch back to direct connection.

## 4. Session lifecycle
Persist internal call ID and session state. Treat provider connection/resumption handles as sensitive and encrypt if stored. Handle permission denial, connecting/connected, listening/speaking, barge-in, network drop, provider shutdown, session resumption, context compression, tool-call pending/executed/failed, graceful finalization and partial transcript recovery.

## 5. Audio pipeline
- Request microphone only after explicit customer action.
- Show microphone/privacy notice before permission.
- Use MIME/sample rate/codec required by selected model.
- Resample only when required.
- Use bounded audio buffers and backpressure.
- Release media tracks/worklets after call end.
- Do not log audio bytes/base64.
- Test Persian speech in real browsers/devices.

## 6. Tool calling
Model function calls are requests, never authorization. Vercel server validates name, schema, tenant, customer and role; enforces allowlist, business rules and idempotency; executes the tool; validates result; returns only the minimum needed; records audit/event/usage.

## 7. State machine
`created -> authorizing -> connecting -> active -> reconnecting -> active -> finalizing -> completed`. Terminal alternatives: `failed`, `cancelled`, `abandoned`, `escalated`. State transitions are server-validated and persisted.

## 8. Release criteria
Real credentials; two browser/device profiles; Persian users; noisy audio; interruption; denied mic; dropped network; session resumption; provider/tool failure; long-call boundary for the selected plan; end call; transcript finalization; tenant isolation; no permanent API key in the browser.
