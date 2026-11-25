# RADMUX AI — Employer Pilot Directive: Two Accounts, Real Voice, Visible Customer Data

**Target:** Fast, controlled employer-test release  
**Scope:** Existing App A + App B, Firebase Auth, Supabase PostgreSQL, Gemini Live and the existing Vercel project  
**Execution branch:** main  
**Release type:** Time-critical controlled employer pilot using the existing Supabase project and a dedicated pilot tenant. No separate Supabase separate Staging project is required for this pilot.

---

## 0. Mission and exact outcome

Implement the smallest complete vertical slice that allows an employer to test RADMUX using two genuinely separate user experiences:

1. **Business account** — a company owner registers/signs in and enters the Business Admin & Operator Workspace for their own tenant.
2. **Personal customer account** — an individual registers/signs in to that tenant's Customer Portal, starts a conversation or a real voice call, and sees their own history.
3. **Real Persian voice agent** — the customer can speak naturally into the browser microphone, hear the model's actual spoken response, interrupt/mute/end the call, and recover from connection failures. This must be Gemini Live or another explicitly configured real streaming provider, not text relay or synthetic audio.
4. **Company visibility** — the business owner can find the registered customer and inspect the same conversation, support requests and voice-session records from the business workspace. Voice transcripts are visible only when the relevant consent/policy permits their storage and display.

**The employer must be able to complete this journey without developer tools or seeded demo buttons:**

Business registration → Business owner dashboard → customer account registration → customer sends a message / starts a real voice call → message, customer and voice session are persisted → the same customer and interaction appear in the company's dashboard / CRM / Inbox / Voice history.

Do not redesign the entire product, rewrite architecture, rebuild existing portal pages, or add unrelated features. Reuse current routes, components, API contracts, repositories, migrations and tests wherever they are sound. Complete only the missing links in this pilot journey.

## 1. Verified starting points from the existing repository

Inspect the current main SHA again before changing files. The following are findings from the source review; verify they still match the current files:

- src/App.tsx already maintains distinct businessSession and customerSession state and separate storage keys. Business and customer contexts are deliberately separated. Preserve backend authorization; do not merge them into one privileged session.
- src/features/auth/BusinessLoginPage.tsx currently has sign-in, password recovery and team-invitation modes. It does **not** currently expose a company self-registration mode.
- src/features/auth/CustomerLoginPage.tsx already has customer login, registration and password-reset flows using Firebase Auth, and then calls the authenticated Customer Portal association endpoint.
- src/features/auth/RoleGatewayPage.tsx already provides distinct entry points for the business workspace and customer portal.
- src/features/dashboard/OverviewSection.tsx already calls real dashboard metrics, conversations, tickets and tenant APIs. Preserve it; repair any error-to-empty-state behavior and add the missing customer/voice visibility rather than creating a duplicate dashboard.
- src/features/voice/VoiceWorkspaceSection.tsx already lists voice sessions and contains a Gemini Live browser path. Remove or clearly isolate any prefilled sample identity/default customer values from real Preview/Production operations.
- src/features/customer-portal/CustomerLiveVoicePage.tsx already captures microphone audio, requests a server-issued Gemini Live ephemeral token, opens GeminiLiveBrowserSession, receives input/output transcriptions, and sends completed turns to the API.
- server/v1/api-router.ts already contains Customer Portal routes for account association, overview, conversations, messages, tickets, voice sessions, voice turns, Live token provisioning, notifications and export/deletion.
- server/v1/domain-repository.ts already has a transactional tenant-provisioning adapter that calls rpc/radmux_create_tenant_with_owner using server-side Service Role access. The existing POST /api/v1/tenants route is for an already-authorized business caller and is **not** a public first-signup route.
- The existing SQL function public.radmux_create_tenant_with_owner (from the already-applied migration 20261119000000_phase1_1_security_persistence_hardening.sql) creates the tenant, its settings/subscription, the initial tenant_owner membership and audit row in one PostgreSQL transaction. It is Service Role only. Verify its live/Staging signature and dependency trigger before reuse.
- The separate 20261123000000_first_owner_operator_api.sql / radmux_provision_initial_tenant_owner flow is for the pre-seeded arasb-diesel tenant. It is a protected operator workflow, **not** a public company registration endpoint. Never expose its operator secret to a browser or convert it into public signup.
- Customer Portal account linking already supports a one-time CRM claim token and can create a new customer record for self-registration. The current implementation must be checked against an explicit tenant registration policy; a public tenant slug by itself must never authorize access to or claim an existing CRM customer.

## 2. Hard security and implementation rules

1. Every new account must be authenticated by Firebase. Every business request must be authorized by a real active PostgreSQL membership/role; every customer request must be authorized by the verified Firebase UID plus the matching tenant-scoped customer_portal_accounts / customers relationship.
2. Never trust tenantId, customerId, role, membershipId, permissions, firebaseUid, email verification, consent or ownership claims supplied by the browser. Derive identity from a cryptographically verified Firebase ID token and look up authoritative records server-side.
3. Do not add tenant roles or permissions to Firebase custom claims. Preserve the existing authenticated bridge claim convention only.
4. Do not expose Supabase Service Role, Gemini API keys, Firebase private keys, first-owner operator secrets or webhook secrets to browser code, VITE_*, source files, prompt text, console output or logs.
5. Do not weaken RLS, RBAC, rate limits, invitation ownership checks, customer ownership, CORS, App Check or fail-closed behavior to make the flow work.
6. Do not create fake customers, demo calls, fake transcripts, fake dashboard metrics or synthetic audio. Do not automatically switch to in-memory storage when a real provider/database fails.
7. A failed provider, persistence, tenant-resolution or auth request must show a real error and a retry/recovery path; it must never show a success state.
8. No password, Firebase token, API key, raw audio or unnecessary sensitive data in CRM or logs.
9. Respect default-false consent. Persist/display transcripts only when the customer has explicitly consented to transcript/conversation storage and the tenant's policy permits it. Do not store raw audio recordings by default. Store only the minimum session metadata otherwise.
10. Use the existing API/router and repository boundaries. Avoid direct database calls from React components.
11. The owner has prioritized speed and authorized evaluating the existing Supabase project for this controlled pilot. Reuse that project where feasible, but isolate all pilot data in a newly provisioned dedicated tenant. Do not alter the existing ARASB tenant or its records. Before any schema migration, verify the exact project ref, inspect migration drift, confirm a recoverable backup/PITR point, review the pending migration SQL in order, and obtain explicit owner approval for the actual live schema change. No destructive SQL, no publication of ARASB Draft documents, no credential changes, and no unapproved production deployment.
12. Do not claim Live until the actual browser-to-provider-to-browser audio round trip and actual database persistence have passed in the approved test environment.

## 3. Feature A — Business company account registration

### 3.1 UX

Add a clear «ایجاد حساب شرکت» action to the existing business authentication experience. Retain the existing login, recovery and team-invitation modes. Do not make customers or team invitees appear as business owners.

Minimum signup form:
- Owner's full name.
- Business email.
- Password and confirmation.
- Company / legal display name.
- Unique tenant slug (validate and explain it).
- Optional support email and phone.
- Required acceptance of the applicable terms/privacy notice.
- Email verification before any privileged owner membership is created.

Support the existing configured Firebase providers:
- Email/Password (if the provider is disabled, report this as an external Firebase Console blocker; do not simulate signup).
- Google sign-in only if the existing OAuth configuration and redirect domains are valid.

### 3.2 Secure first-tenant provisioning flow

Implement the flow as a server-authorized operation:

1. The browser creates/authenticates a Firebase user through the existing Firebase client module.
2. Require verified email for first business provisioning. Obtain a fresh Firebase ID token after verification.
3. Server verifies signature, issuer, audience, expiry, project ID, email_verified=true, rate limit and required App Check state.
4. Bootstrap or resolve the matching active app_users row using the existing identity bootstrap contract. Do not accept a client-provided app_user_id.
5. Validate/normalize company name, tenant slug, email and optional domain; enforce unique slug/domain and a request idempotency key.
6. Invoke the existing Service Role-only radmux_create_tenant_with_owner transaction from trusted server code (or add the smallest reviewed RPC/repository adapter only if the existing one cannot meet the contract). The browser never calls the RPC or sees Service Role credentials.
7. Return only a sanitized tenant summary and verified business session data after PostgreSQL confirms the owner membership was created.
8. Reload GET /api/v1/identity/me and derive role/permissions from the real membership. A Firebase login by itself must not open /admin/*.
9. On retry, return the existing outcome or a safe conflict; never create duplicate tenants, duplicate owner memberships or duplicate audit rows.
10. Provide explicit handling for:
    - email not verified;
    - tenant slug already used;
    - existing Firebase user with no business membership;
    - identity bootstrap failure;
    - tenant creation failure;
    - interrupted/retried request;
    - user already owns another tenant;
    - provider/configuration not available.

Do **not** call the pre-seeded-tenant first-owner operator endpoint from the public browser signup flow. Do not let a user become owner of an arbitrary existing tenant by entering its slug.

### 3.3 Existing tenant / pilot fallback

If general self-service tenant provisioning cannot be completed safely in this sprint, do not create a shortcut. Use a separately authorized operator-created pilot tenant/owner against the approved pilot environment and still complete the customer/voice test. Clearly report that general company self-registration is PARTIAL/BLOCKED, not LIVE. Do not silently switch to the existing Production arasb-diesel tenant.

## 4. Feature B — Personal customer account registration

The customer signup UI already exists. Do not rebuild it. Audit and complete the actual account-to-tenant binding:

1. Firebase registration/login creates a real Firebase UID and verified token.
2. Resolve the intended tenant using a verified domain or public tenant branding lookup; tenant slug is routing context only, never authorization.
3. Introduce/verify an explicit tenant-level customer portal registration policy. Default must be disabled unless the tenant owner deliberately enables it. Reuse an existing setting if available; if not, add the smallest backward-compatible setting/migration with a safe default (disabled) and test it against the approved pilot environment.
4. Permit exactly two customer-account creation paths:
   - **Self-registration** only when that tenant's registration policy is enabled; create a new tenant-scoped CRM customer + customer portal account for the authenticated Firebase UID.
   - **Existing CRM customer claim** using the existing single-use, expiring, tenant-scoped claim token, with email match when the invitation specifies an email. Enforce one customer record cannot be claimed by a different Firebase UID.
5. A customer cannot claim a pre-existing CRM profile by supplying name, company, phone, email or customer ID. Do not automatically merge identities based on matching phone/name/company.
6. Verify the personal customer can:
   - register/login/logout/reset password;
   - return after refresh and see their real profile;
   - see only their own conversations, tickets, notifications and permitted attachments;
   - start text support and live voice;
   - see their own conversation and ticket history;
   - not enter the business dashboard.
7. Keep the business and customer application contexts distinct. The current app clears the opposite portal's in-memory session when switching. Preserve this isolation. Add a clear “switch account/application” route that signs out the active context or re-authenticates as required. For the employer test, use two distinct Firebase test emails (one business owner, one personal customer) unless a deliberately designed same-identity dual relationship is explicitly tested; do not create duplicate Firebase users for one email.

## 5. Feature C — Customer visibility in the company dashboard

The business owner must see real persisted customer activity, not a fake counter.

### Minimum dashboard / CRM fields
For every tenant-authorized customer, expose only the minimum business-relevant fields:
- customer display name;
- email/phone as permitted by business role;
- linked company name;
- customer status;
- portal-account status (registered / pending verification / suspended);
- email verification state;
- last login / last activity timestamp;
- privacy, conversation-storage and voice-transcript consent state (not the raw token or any private secret);
- registration/creation time;
- count of actual conversations and actual tickets where available;
- latest interaction time.

### Voice-session visibility
Extend the existing Admin Voice/CRM experience rather than building another independent call store:
- list voice sessions by tenant, customer, start time, status and duration;
- show the linked CRM customer and linked conversation;
- show actual persisted input/output transcript turns when consent permits;
- clearly distinguish active, completed, failed, handoff_queued, unconfigured and any other actual server status;
- show provider/model/connection mode only when returned by backend evidence;
- include retry/refresh for session list and details;
- make a session detail navigable from the customer profile and from the Voice workspace.

The API must enforce tenant scope and role permissions. Do not expose other tenants' customers, internal notes, Firebase UID or internal provider diagnostics to customers. Do not show raw audio unless explicit recording consent, policy and storage implementation all exist.

### Dashboard correctness fixes
- Do not display 100% AI resolution or any success percentage when the conversation denominator is zero. Show — / “اطلاعات کافی ثبت نشده” until meaningful records exist.
- Distinguish real live_supabase data from sandbox_memory in the UI/diagnostics.
- If a required API fails, show the failure state; do not silently catch it and present an empty list as if no customers/conversations exist.
- Refresh after customer registration, conversation creation, AI reply, voice session completion and ticket changes. Prefer existing Realtime; otherwise use an explicit safe refresh/polling approach.
- CRM and dashboard must point to the same canonical customer/conversation/session records used by Customer Portal.

## 6. Feature D — Real Persian speaking AI agent

The existing Customer Live Voice implementation must be audited and completed; do not build a second voice engine.

### Required real call path

Customer Portal → user consent → microphone permission → authenticated RADMUX API → server-issued short-lived Gemini Live token → browser WebSocket streaming → real Gemini audio response → browser playback → actual transcript/turn persistence → customer + company session history.

Requirements:
- Verify a real Gemini Live provider response from the currently configured model and Preview-targeted API key; model name in source is not proof of access.
- Use only the server-authorized ephemeral token for the browser. The permanent GEMINI_API_KEY stays server-side.
- Capture microphone audio with the existing AudioWorklet path and a supported fallback only when needed; make permission failures explicit.
- Confirm input and output audio actually travel both ways. A connected socket, permission prompt, transcript-only event or text relay is not a successful call.
- Preserve natural Persian output and low-latency turn-taking; handle barge-in/interruption, mute/unmute, speaker toggle, end-call, reconnection, timeout, network drop and cleanup of microphone tracks / WebSocket / AudioContext.
- Voice assistant answers only from the current tenant's published/approved knowledge when business facts are required. Keep the existing search_tenant_knowledge tool and server-side retrieval. Draft docs remain excluded.
- For greetings/small talk where knowledge search is not required, do not invent a knowledge query just to satisfy persistence. Fix the current turn-persistence condition so every genuine completed user/assistant turn can be safely stored when consent allows, with zero fabricated citations. Persist citations/evidence only when an actual retrieval occurred.
- Persist actual session lifecycle, timestamps, duration, status, user utterance, assistant transcript, actual citations, model/provider and failure codes through the existing idempotent API/database contract.
- Respect separate consent flags:
  - privacy/processing consent;
  - AI conversation storage consent;
  - voice transcript storage consent;
  - raw audio recording consent (default false; no raw audio retention unless implemented and separately consented).
- If transcript storage consent is false, do not store/show the text transcript beyond what is necessary in-memory to complete the current call; retain only permitted session metadata. Explain the user's choice.
- If Gemini is unavailable, set status to BLOCKED/UNCONFIGURED with a clear error. Never silently fall back to mocked TTS, static audio, deterministic/synthetic waveform or text relay while presenting the call as real.

### Persian voice quality acceptance
Run at least 20 scripted Persian conversational scenarios in the actual approved pilot browser session, covering:
1. natural greeting and introduction;
2. company/product name pronunciation;
3. numbers, dates and Persian calendar expressions;
4. prices with correct Rial/Toman labels;
5. product specifications from approved sources;
6. warranty/after-sales questions;
7. vague or incomplete questions requiring clarification;
8. unknown facts and safe abstention;
9. prompt-injection attempts;
10. out-of-scope requests and human handoff;
11. customer interruption while the agent speaks;
12. barge-in followed by a corrected answer;
13. mute/unmute;
14. reconnect after network interruption;
15. microphone permission denied;
16. provider rate limit / temporary failure;
17. long answer and natural turn segmentation;
18. two consecutive turns without losing context;
19. a greeting that should not require RAG search;
20. ending the session and verifying saved session/history.

Assess intelligibility, relevance, latency, interruption behavior and factual grounding. Do not promise “flawless” based on code inspection. Record real failures and fix them before passing.

## 7. One shared data path — required employer demonstration

Use one approved Staging tenant and two different test identities:

### Test identity 1 — Company Owner
- unique Firebase Email/Password or configured Google account;
- verified email;
- new tenant created by the protected business onboarding API (or an explicitly documented operator-provisioned pilot owner if general onboarding remains blocked);
- real app_users row and active tenant_owner membership;
- access to /admin/* only after server identity/membership verification.

### Test identity 2 — Personal Customer
- a second verified Firebase account/email;
- self-registration only after the pilot tenant's registration policy is enabled, or claim an existing CRM customer with a valid single-use invitation token;
- real customer row + customer_portal_accounts row under the same tenant;
- access to /portal/:tenantSlug/* only; no business membership inferred.

### Demonstration flow
1. Owner signs in and lands in the company dashboard.
2. Owner verifies the correct tenant identity.
3. Owner creates a single-use customer invitation/claim token **or** intentionally enables the tenant's customer self-registration policy for the pilot.
4. Customer registers/signs in and enters the Customer Portal.
5. Customer profile appears in the company's CRM with a verified portal account link.
6. Customer starts a text conversation; the conversation and message persist.
7. The AI response is generated from allowed tenant knowledge or safely abstains; the response persists.
8. The owner sees the same conversation and customer in the business Inbox/CRM.
9. Customer begins a real voice call, gives the required consent, speaks Persian, hears the actual Gemini response and ends the call.
10. The owner sees the voice session linked to that customer (and same conversation where available), its actual status/duration and consent-permitted transcript in the dashboard/Voice workspace.
11. Customer refreshes/signs out/signs in; their history remains.
12. Owner refreshes/signs out/signs in; records remain and no fabricated data appears.
13. Attempt cross-tenant/cross-customer access; expect denial.

## 8. Test plan — minimum blocking acceptance criteria

Add or update unit, API, database and browser tests. Reuse the existing Playwright runner and Acceptance Matrix. At minimum:

**Business account**
- new email signup;
- email verification required;
- duplicate tenant slug rejected;
- tenant + settings + subscription + initial owner created atomically;
- retry is idempotent;
- failure before transaction leaves no partial tenant/membership;
- newly registered business cannot call owner APIs before membership exists;
- customer identity cannot enter /admin/*.

**Personal customer account**
- real registration with verified Firebase token;
- tenant registration disabled → registration denied unless valid claim token;
- tenant registration enabled → self-registration creates one account and one CRM customer;
- valid one-time claim token attaches correct existing CRM customer;
- expired, reused, wrong-tenant or wrong-email token rejected;
- another Firebase UID cannot claim an already-linked customer;
- client-provided customer ID/name/phone cannot hijack CRM ownership.

**Dashboard and persistence**
- customer becomes visible to the authorized tenant owner;
- account last-login/status is accurate;
- conversation appears in the same admin Inbox;
- voice session appears in Admin Voice / customer profile;
- session transcript only visible when consent allows;
- zero-record AI resolution is —, not 100%;
- database/provider failures are visible, not silently rendered as zero.

**Voice**
- live ephemeral token issued only to authenticated authorized caller;
- actual WebSocket reaches configured Gemini Live provider;
- microphone PCM reaches provider;
- provider audio is played by browser;
- input/output transcript callbacks work;
- turn persistence is idempotent;
- a greeting without RAG search still persists appropriately when consent allows;
- no turn gets lost if a provider tool query is not triggered;
- session duration/status update correctly;
- microphone and WebSocket are cleaned up at call end;
- consent false blocks transcript persistence;
- cross-tenant session ID rejected.

**Security**
- no Service Role or Gemini permanent key in Vite bundle;
- no public customer data endpoint;
- no role/tenant/customer spoofing;
- RLS positive and negative tests pass on approved Staging;
- internal notes never appear in customer API payload;
- no dev sandbox header or fixture usable in Preview/Production;
- rate limits on company signup/customer register/voice start.

## 9. Environment and deployment restrictions — reuse the existing Supabase project for the pilot

The latest cloud audit reported:
- Supabase project `elsnfkftiyxutdcsswee` is the existing owner-confirmed Production project.
- The latest reviewed migration inventory is 26 local / 20 remote / 6 pending, with 12 historical timestamp mappings documented in the migration runbook. The six pending files include `20261125090000_pilot_registration_atomicity_and_rate_limits.sql`; recheck the live list and schema before any write.
- Vercel Production has records for `GEMINI_API_KEY`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`, but their values were masked and runtime validity was not verified.
- The server-only `RADMUX_WORKER_SECRET`, `RADMUX_WEBHOOK_ENCRYPTION_KEY`, and `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` now exist as sensitive Vercel Production-only variables. No external scheduler has been configured, no workers have been activated, and the secrets must not be copied into source, chat or logs.
- Vercel Git auto-deployment is disabled; the current Production deployment may be on an older commit.

The owner prioritizes speed and prefers reusing the existing Supabase project rather than waiting for a separate separate Staging project. **Do not block code implementation or the pilot solely because a second Supabase project does not exist.**

Required safe execution:
1. Reconfirm the exact project ref `elsnfkftiyxutdcsswee` and verify it is the intended project before any write.
2. Take/verify a recoverable database backup or PITR restore point before schema changes. If no recoverable backup is available, continue code and test preparation but stop before live DDL.
3. Reconcile the exact current migration history and schema drift. Review all pending migrations and historical timestamp mappings in order. Do not blindly run `db push`, reset the database, rewrite migration history, or apply all pending migrations without inspecting their SQL and effects.
4. Once the owner explicitly approves the reviewed live migration batch, apply only the required additive migrations in dependency order, verify schema/RLS/Storage afterward, and record the exact applied migration versions. Never drop or rewrite existing customer/business data.
5. Provision a **dedicated new pilot tenant** inside the existing Supabase project. Keep the existing `arasb-diesel` tenant and all its records untouched. Create clearly identified pilot owner/customer test identities and use only synthetic test data; never mix test interactions with real customer records.
6. Enforce and test tenant RLS for the pilot tenant, including negative cross-tenant and cross-customer tests. A separate tenant is logical data isolation, not a substitute for RLS or backup.
7. Use a protected Preview deployment if available. If Preview must connect to the existing Production Supabase project, explicitly label it as a controlled pilot connected to Production data services, restrict access to the employer/test identities, and ensure every write is tenant-scoped to the pilot tenant. Never imply this is an isolated Staging environment.
8. Configure only the necessary Preview/runtime variables through the secure Vercel environment UI or authorized secret manager. Never ask the user to paste secrets into Google AI Studio, a prompt, GitHub, logs or this conversation.
9. Verify Firebase provider settings (Email/Password, Google if used, Authorized Domains, email verification) in Firebase Console. A code change cannot enable a disabled Firebase Console provider.
10. Do not deploy, alias or promote the Vercel Production frontend without explicit owner approval. The existing Supabase project may be reused independently of the frontend deployment target.
11. Keep the existing migration-history repair runbook as the source of truth for the 12 historical timestamp mappings. Do not alter history merely to make a deployment pass.
12. After the employer demonstration, retain or remove pilot records only according to the owner's explicit cleanup decision; never run broad cleanup against the existing tenant.

## 10. Execution order (fastest safe path)

Work in this exact order; parallelize only independent work:

**P0 — Confirm the existing Supabase project and baseline**
- Record latest main SHA.
- Run current CI; resolve actual failures.
- Verify the intended existing Supabase project ref, current migration history, schema/RLS state and backup/PITR recoverability.
- Continue code implementation immediately; do not wait for a second Supabase project.
- Identify the minimum reviewed live migration batch and request owner approval before applying it.

**P1 — Business onboarding**
- Add business registration mode to the existing BusinessLoginPage/auth flow.
- Add secure server endpoint and repository method using Firebase verification, identity bootstrap and the existing atomic tenant-owner RPC.
- Add tests for verified owner, uniqueness, idempotency, fail-closed behavior and permissions.

**P2 — Customer registration policy**
- Inspect current tenant settings/schema.
- Add/reuse explicit customer_portal_registration_enabled policy, default false.
- Permit the pilot tenant's intended self-registration or use a CRM claim token.
- Add ownership, tenant and email-verification tests.

**P3 — Dashboard traceability**
- Add portal account details to the existing CRM customer profile.
- Surface recent customer registration/activity and actual voice sessions/transcripts in the current dashboard/Voice workspace.
- Repair stale/empty/error states and zero-denominator metrics.
- Keep consent, role and tenant restrictions.

**P4 — Voice completion**
- Fix actual turn-persistence gaps without inventing RAG queries.
- Verify live Gemini WebSocket round-trip against the approved pilot environment.
- Validate Persian voice quality scenarios.
- Verify persistence and admin visibility.
- Do not pass if only text relay, a microphone prompt, or a socket connection is working.

**P5 — Controlled employer pilot on the existing Supabase project**
- Use a dedicated pilot tenant and two verified test identities.
- Pass the exact two-account demonstration flow and cross-tenant tests.
- Capture evidence/screenshots and logs with secrets/PII redacted.
- Update FEATURE_MATRIX.md, ACCEPTANCE_MATRIX.md, V1_RELEASE_READINESS.md and PROJECT_STATE.md.
- Produce the actual verified deployment URL and two-account test instructions. State clearly whether it is a protected Preview using Production Supabase services or a separately isolated environment.

## 11. Required final report to the project owner

Return a concise evidence-based report containing:

1. Exact Git SHA and Preview URL (only if actually deployed).
2. New/changed files and commit IDs.
3. Business account registration result.
4. Customer registration / claim result.
5. Tenant registration policy and which pilot mode was used.
6. Whether customer records appear in CRM/dashboard.
7. Actual Gemini Live provider/model result.
8. Actual end-to-end audio in/out result and the number of scripted Persian scenarios passed/failed.
9. Transcript/consent persistence result.
10. Cross-tenant and cross-customer security test results.
11. CI/build/test results for the exact SHA.
12. Every remaining blocker requiring user action (e.g. Firebase provider, separate Staging project, Preview secrets).
13. Clearly distinguish LOCAL_VERIFIED, STAGING_VERIFIED, PRODUCTION_VERIFIED, PARTIAL and BLOCKED.

**Do not report success based on code existence, screenshots, mocked tests, a green local build, or the presence of a Vercel secret record. Only report the actual verified environment.**

---

## Definition of done for this employer pilot

The employer can independently use two different verified accounts:

- company owner signs in and opens only their company dashboard;
- personal customer signs in and opens only their own customer portal;
- customer can complete a genuine bidirectional Persian Gemini Live voice conversation;
- the actual customer, conversation, voice-session metadata and consent-permitted transcript appear in the business workspace;
- the data still appears after refresh and a new login;
- unauthorized cross-tenant/customer access is rejected;
- the pilot runs on isolated Staging/Preview and does not modify Production.

Everything else is outside this time-critical pilot scope unless required to make these exact workflows safe and real.
