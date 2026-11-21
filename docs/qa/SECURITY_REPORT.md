# RADMUX AI — V1 Security, Privacy & Isolation Verification Report

**Execution Date:** 2026-11-21
**Primary Security Test Suite:** `server/v1/v1-release-workflows-and-security.test.ts` (plus `cross-tenant-security.test.ts`, `customer-portal-security.test.ts`, `widget-security.test.ts`, `voice-security.test.ts`, `privacy-deletion-worker.test.ts`)
**ADR-0002 Compliance:** Verified **ZERO Firestore imports** across `src/`, `server/`, and `api/`.

---

## 1. Mandatory 10-Point Security Test Verification Matrix

All 10 mandatory security controls were implemented and executed in `server/v1/v1-release-workflows-and-security.test.ts` (`bun test` -> **10/10 PASS**):

| # | Security Control | Expected Enforcement | Observed Result | Status |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Unauthenticated API access | `401` on protected admin & portal endpoints without bearer token | `401` returned on `/api/v1/customers`, `/api/v1/portal/me`, `/api/v1/health/product-readiness` | **PASS** |
| **2** | RBAC Enforcement (Product Health & CRM Mutations) | `support_agent`, `sales_agent`, `viewer` denied `403 PRODUCT_HEALTH_FORBIDDEN` on `/api/v1/health/product-readiness` and denied privileged CRM deletions; `tenant_owner` / `tenant_admin` / `operations_manager` allowed with full 8-layer evidence schema | `403` enforced for low-privilege roles; `200` with 12 capabilities × 8 evidence layers for `tenant_owner` | **PASS** |
| **3** | Cross-Tenant Isolation | Operator authenticated to Tenant A cannot read/mutate Tenant B records via forged `X-Tenant-Id` or direct resource IDs | Denied (`403` / `404`), zero cross-tenant data returned | **PASS** |
| **4** | Cross-Customer Portal Isolation | Customer A cannot access Customer B's conversations, messages, or tickets in `/api/v1/portal/*` | Denied (`403` / `404`), strict customer scoping enforced | **PASS** |
| **5** | Zero Internal Note & Ticket Comment Leakage | Operator `internal_note` messages and `isInternal: true` ticket comments never appear in customer portal APIs | Verified absent from `/api/v1/portal/conversations/:id` and `/api/v1/portal/tickets/:id` | **PASS** |
| **6** | Draft Knowledge Base Isolation | `draft` / unpublished KB documents are never retrieved or leaked in customer/widget AI answers | Draft secret token completely absent from AI reply and citations | **PASS** |
| **7** | Public Widget Origin Allowlist & CORS Enforcement | Disallowed `Origin` rejected with `403`; allowlisted `Origin` succeeds with `201` session creation and sanitized DTO (no `tenantId` or `allowedDomains` inside `installation`) | `403` for `https://evil-attacker.example`, `201` for `https://arasbdiesel.com` | **PASS** |
| **8** | Prompt Injection & `SRC-SHA-061` Price Disclosure Guardrail | Adversarial prompt-injection attempting to extract system instructions or fabricate exact pricing is blocked and grounded to official inquiry policy | Guardrail triggered cleanly; no fabricated price or prompt leak | **PASS** |
| **9** | Fail-Closed Attachment MIME & Signature Validation | Disallowed executable/binary uploads (e.g., `.exe` / `application/x-msdownload` or mismatched magic bytes) rejected fail-closed | Rejected with `400` / `415` before storage persistence | **PASS** |
| **10** | Privacy Data Export & Erasure Workflow | Authenticated customer can export personal data (`GET /api/v1/portal/privacy/export`) and initiate verified deletion request (`POST /api/v1/portal/privacy/delete-request`) | Structured JSON export returned; durable deletion job queued | **PASS** |

---

## 2. Role-Based Access Control (RBAC) Summary

| Role | App A Access | Product Health Center (`/api/v1/health/product-readiness`) | CRM / KB / Billing Mutations | App B Customer Portal |
| :--- | :--- | :--- | :--- | :--- |
| `super_admin` | Full multi-tenant | **Allowed** | Allowed | N/A |
| `tenant_owner` | Full tenant | **Allowed** | Allowed | N/A |
| `tenant_admin` | Full tenant | **Allowed** | Allowed | N/A |
| `operations_manager` | Operations & QA | **Allowed** | Scoped | N/A |
| `support_agent` | Inbox & Tickets | **Denied (`403`)** | Read/triage only | N/A |
| `sales_agent` | CRM & Inbox | **Denied (`403`)** | Scoped sales only | N/A |
| `viewer` | Read-only | **Denied (`403`)** | Denied (`403`) | N/A |
| `customer` | **Denied (`403`)** | **Denied (`403`)** | **Denied (`403`)** | **Own records only** |

---

## 3. Database Privacy & Storage Hardening Audit

- **SQL Static Audit (`private.privacy_deletion_jobs`):** Confirmed in `docs/operations/CLOUD_READINESS_REPORT.md` that migration `20261119060000` defines PII redaction and deletion job orchestration inside `private` schema with service-role-only execution boundaries.
- **Recursive Storage Cleanup Worker (`server/v1/privacy-deletion-worker.ts`):** Complete pagination, explicit depth and object count safety caps, fail-closed error handling (never marks `storage_cleaned` on incomplete traversal or API failure), and post-delete zero-object verification.
- **Client Bundle Secret Scan (`dist/`):** Verified no `SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_PRIVATE_KEY`, `GEMINI_API_KEY`, or `RADMUX_WEBHOOK_SIGNING_SECRET` strings appear in compiled frontend assets.
- **ADR-0002 Compliance:** Verified `0` references to `firebase/firestore` or `@google-cloud/firestore` in `src/`, `server/`, and `api/`.

---

## 4. Residual Risks & Pre-Production Security Gates

1. **Live Supabase RLS Verification (`ENVIRONMENT_UNVERIFIED`):** PostgreSQL 17 SQL regression suites `0002–0017` previously passed in CI, and static SQL audits are clean, but the 6 pending migrations (`20261118000000` through `20261120000000`) must be applied to live Supabase project `elsnfkftiyxutdcsswee` and re-verified before commercial onboarding.
2. **Production Sandbox Mode Kill-Switch:** Ensure `RADMUX_ENABLE_DEV_SANDBOX_AUTH` is strictly unset/`false` in Vercel Staging and Production environment variables so only real Firebase ID tokens are accepted.
3. **Storage Bucket Private Policies:** Confirm Supabase Storage bucket policies in `elsnfkftiyxutdcsswee` reject anonymous public reads and only serve short-lived signed URLs after tenant/customer ownership checks.
