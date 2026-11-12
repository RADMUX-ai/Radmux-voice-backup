# U0-3 — Live Firebase and Supabase Preview Verification

This runbook verifies a deployed Preview API and a real Firebase ID token against the live Supabase Data API. It is separate from U0-2 CI contract, migration-replay, and build checks.

## Safety and ownership

- Firebase project: gen-lang-client-0822250250.
- Supabase project: elsnfkftiyxutdcsswee.
- Use a Vercel Preview deployment only, never Production.
- Use a dedicated Firebase Email/Password test account, not the primary owner account.
- Do not assign tenant_owner, a tenant membership, or production/customer data simply to make the test pass.
- Keep FIREBASE_PRIVATE_KEY and SUPABASE_SERVICE_ROLE_KEY only in Vercel Preview server environment variables. Never place them in Vite variables, browser code, GitHub files, or the local verifier environment.
- For the first deny-path test, the dedicated test identity should have no active tenant membership. An unfiltered query returning zero tenant rows is a successful isolation result, not a skipped test.
- A positive tenant-read test requires a separately approved test membership in a non-production tenant. This verifier does not create memberships or roles.

## Vercel Preview server variables

Configure these variables in Vercel Project Settings → Environment Variables, scoped to Preview:

- FIREBASE_PROJECT_ID = gen-lang-client-0822250250
- FIREBASE_CLIENT_EMAIL = dedicated Firebase service-account email
- FIREBASE_PRIVATE_KEY = matching PKCS#8 service-account private key
- SUPABASE_URL = https://elsnfkftiyxutdcsswee.supabase.co
- SUPABASE_SERVICE_ROLE_KEY = server-only Supabase secret/service-role key
- FIREBASE_APP_CHECK_ENFORCED = false for this Preview verification stage only

The Firebase service account needs only the Auth lookup and update permissions required by the claims bridge: firebaseauth.users.get and firebaseauth.users.update. Do not grant Owner or Editor.

Add the exact current Preview hostname to Firebase Authentication → Settings → Authorized domains. Re-check this whenever the Preview hostname changes.

In Supabase Dashboard → Authentication → Third-Party Auth, add and enable Firebase Auth with project ID gen-lang-client-0822250250.

## Local verifier environment

Run from the repository root using Bun. The verifier requires:

- RADMUX_PREVIEW_BASE_URL: exact HTTPS Vercel Preview URL.
- RADMUX_TEST_FIREBASE_EMAIL and RADMUX_TEST_FIREBASE_PASSWORD: dedicated Firebase test-account credentials.
- VITE_SUPABASE_URL = https://elsnfkftiyxutdcsswee.supabase.co.
- VITE_SUPABASE_PUBLISHABLE_KEY: Supabase publishable key (or legacy anon JWT).
- VITE_FIREBASE_API_KEY: optional when firebase-applet-config.json already contains the public API key.
- RADMUX_TEST_FORBIDDEN_TENANT_ID: optional UUID of an existing tenant not assigned to this test user; enables explicit cross-tenant denial.
- RADMUX_LIVE_VERIFY_REQUIRED=1: return a non-zero exit code when live prerequisites are missing.

Command:

    RADMUX_LIVE_VERIFY_REQUIRED=1 bun run scripts/verify-live-firebase-supabase.ts

Never paste the test password, Firebase ID token, private key, or service-role key into chat, source files, issues, or logs.

## Expected results

1. Preview /api/health returns healthy.
2. Firebase issues an ID token for the dedicated test identity.
3. The exact Preview hostname is authorized, and the configured Firebase sign-in providers are active.
4. POST /api/v1/identity/bootstrap succeeds with an empty JSON body.
5. If the first bootstrap returns exactly 409 AUTH_CLAIMS_REFRESH_REQUIRED, the server provisions the bridge claim and one retry with a newly issued token succeeds. Browser getIdToken(true) is separately covered by client contract tests.
6. GET /api/v1/identity/me returns the same Firebase UID and verified membership context.
7. An unfiltered Supabase Data API query uses the Firebase ID token and publishable key. Every visible tenant must match an active tenant.read membership. With no such membership, zero rows must be returned.
8. When RADMUX_TEST_FORBIDDEN_TENANT_ID is set, Supabase must return zero rows for that tenant and /identity/me must return HTTP 403.

A PASS for a user without membership proves only the deny path; it does not prove positive tenant reads. A positive read test needs separately approved non-production tenant membership. Missing credentials produce SKIPPED, never PASS. Any live failure or unexpected tenant row blocks progression to U1 or Production.