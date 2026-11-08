# گزارش اصلاح قرارداد Schema و سخت‌سازی امنیت U0-2

## وضعیت نهایی تکمیلی — 2026-11-09

<badge>PASS — latest CI</badge>

Latest branch HEAD at the time of this report: `2c67bca18148d24f5c973ff25dcb745b2383d0b4`.

Two full GitHub Actions workflows passed on that exact HEAD:
- Push workflow: [42533970460](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42533970460)
- Pull request workflow: [42533975065](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42533975065)

Both runs completed with `success` for the complete job sequence: restore and hash-check canonical `bun.lock`, frozen dependency installation, TypeScript `lint`, Vite production build, browser bundle/server-boundary scan, U0-1 static test, U0-2 identity/RBAC test, Supabase REST repository contract test, Firebase App Check cryptographic test, and API health test.

The repository now tracks `bun.lock`; its Git blob identifier is not the SHA-256, but the CI `sha256sum --check` verified its exact content hash:
`3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`.
The `package.json` SHA-256 is also verified unchanged:
`1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.

The identity endpoints now call `verifyFirebaseIdToken(..., { requireAuthenticatedRoleClaim: true })`; the U0-2 test suite includes negative cases for a missing or invalid `role: "authenticated"` claim. This closes the claim-acceptance validation requirement at code level. It does **not** provision that custom claim on a Firebase user: the repository still lacks a trusted Firebase Admin `setCustomUserClaims` operation and no current server-only service-account credential has been configured. The Supabase Third-Party Auth Console configuration also remains unverified.

The current integration gates therefore remain: implement the trusted server-side custom-claim provisioning flow, configure/verify Firebase Auth and Supabase Third-Party Auth, create the first tenant-owner membership through an authorized admin provisioning process, and link the correct Vercel Vite project. The live database currently has zero app users and memberships. Do not advance to U0B-1 before these gates are resolved and explicitly authorized.

---

> **افزودهٔ وضعیت نهایی — 2026-11-09:** این بخش، وضعیت فعلی را supersede می‌کند؛ بخش‌های تاریخی پایین‌تر، وضعیت قبل از اجرای موفق CI را ثبت می‌کنند.

## وضعیت نهایی U0-2

<badge>PASS — CI و کد</badge> <badge>PASS — دیتابیس زنده</badge> <badge>OPEN — یکپارچه‌سازی خارجی</badge>

- اجرای کامل موفق GitHub Actions: [Run 42533634298](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42533634298)، روی commit `cae42b56c6ad9cc71e97482454cf345281d427e7`.
- همه مراحل CI موفق: بازیابی و hash-check کردن Lockfile canonical، `bun install --frozen-lockfile`، `bun run lint`، `bun run build`، اسکن bundle/server boundary، تست U0-1، تست Identity/RBAC، تست REST adapter، تست App Check و تست health.
- HEAD فعلی `19090805536200a76109ebfbbbda4ebc439ccdfd` فقط در `bun.lock` با commit کاملاً تست‌شده تفاوت دارد؛ مقایسهٔ Git tree نشان داد هیچ فایل برنامه‌ای تغییر نکرده است.
- SHA-256 فعلی `bun.lock`: `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` (مطابق canonical). SHA-256 `package.json` نیز unchanged و برابر `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e` است.
- یک اجرای بعدی توسط `github-actions[bot]` با وضعیت `action_required` و بدون Job متوقف شد؛ اجرای کامل موفق قبلی، همان کد برنامه را پوشش می‌دهد و تفاوت HEAD فقط افزودن Lockfile تأییدشده است.
- PR #1 همچنان Draft و Merge نشده است. هیچ U0B-1 یا Production Deployment انجام نشده است.

### گیت‌های خارجی باقی‌مانده

1. Claim مجاز `{ role: 'authenticated' }` صرفاً در کد ساخته می‌شود؛ Firebase Admin `setCustomUserClaims` و تنظیم Supabase Third-Party Auth هنوز پیاده‌سازی/تأیید نشده‌اند. مسیر مستقیم `user-client.ts` برای RLS تا آن زمان آمادهٔ Production نیست.
2. دیتابیس یک Tenant، شش Role، ۱۷ Permission و ۷۱ binding دارد، اما `app_users` و `memberships` خالی‌اند. اولین `tenant_owner` باید پس از ایجاد Firebase Auth user و با مجوز صریح از مسیر server/admin مورد اعتماد provision شود؛ bootstrap حق خودارتقایی ندارد.
3. App Check verifier پیاده‌سازی و تست شده، اما Enforcement عمداً خاموش است تا وب‌کلاینت توکن واقعی App Check ارسال کند.
4. Vercel project متصل به این Vite repository وجود ندارد؛ پروژهٔ `radmux-office` یک برنامهٔ Next.js جداست. لینک‌کردن و Preview deploy هنوز انجام نشده است.

### ترتیب ادامه

AI Studio باید branch `fix/u0-2-schema-security-remediation` و HEAD فعلی را به `/app/applet` همگام کند، Frozen Install/Typecheck/Build/Tests را محلی تأیید کند، سپس یکپارچه‌سازی Firebase/first-owner و Vercel را بر اساس منابع پروژه تکمیل کند. U0B-1 تا پایان این گیت‌ها متوقف می‌ماند.

---
**تاریخ:** 2026-11-09  
**شاخه:** `fix/u0-2-schema-security-remediation`  
**پروژه Supabase:** `radmux-platform` / `elsnfkftiyxutdcsswee` / `us-east-1`

## 1. جمع‌بندی اجرایی

در ممیزی زنده مشخص شد که U0-2 اولیه با Schema واقعی Migration شماره 0001 تطابق نداشت؛ در نتیجه استفاده از Repository و Endpointها می‌توانست به خطاهای PostgREST و شکست Bootstrap منجر شود. قرارداد برنامه اکنون بر اساس Schema واقعی U0-1 اصلاح شده است؛ Migration اصلی 0001 و داده‌های موجود تغییر نکرده‌اند.

دو Migration امنیتی جدید نیز ایجاد و روی دیتابیس واقعی اعمال شده‌اند:

- `0002_u0_2_identity_security_hardening`: انتقال Helperهای دارای `SECURITY DEFINER` به Schema غیرقابل‌دسترسی از Data API، بستن دسترسی anon به جدول‌های بنیادین، تنظیم ACLهای توابع و افزودن ایندکس `audit_logs.actor_id`.
- `0003_u0_2_service_role_rpc_lockdown`: حذف EXECUTE و USAGE غیرضروری برای `service_role` روی Helperهای خصوصی و توابع Trigger.

## 2. اصلاحات کد U0-2

| فایل | تغییر |
|---|---|
| `server/types/foundation.ts` | Row types واقعی ۹ جدول؛ حذف فیلدهای فرضی و فهرست دقیق ۱۷ Permission |
| `server/supabase/admin-client.ts` | اصلاح projectionها، فیلتر `app_user_id`، join واقعی `role_permissions → permissions.key`، Bootstrap با `display_name` اجباری |
| `server/audit/audit-logger.ts` | تطبیق با `actor_id/resource_type/resource_id/metadata_redacted` و پاریتی redaction با SQL |
| `server/auth/authorize-tenant.ts` | استفاده از `memberships.manage`، حذف hierarchy فرضی و جلوگیری از خودارتقایی و اعطای Permission ناموجود |
| `api/v1/identity/bootstrap.ts` | حذف نوشتن ستون‌های ناموجود و بازگشت دادهٔ پروفایل از Firebase claims تأییدشده |
| `api/v1/identity/me.ts` | حذف اتکا به `is_default` و فیلدهای ناموجود؛ انتخاب Membership فعال قدیمی‌تر به‌صورت قطعی |
| `server/auth/verify-app-check.ts` | اعتبارسنجی رمزنگاری‌شده RS256، JWKS گوگل، issuer، audience، iat/exp و Firebase App ID |
| `server/auth/u0_2_identity_rbac.test.ts` | بازنویسی سناریوها بر اساس Permissionها و ستون‌های واقعی U0-1 |
| `server/supabase/admin-client.test.ts` | تست قرارداد REST adapter و Payloadهای Persist شده |
| `server/auth/verify-app-check.test.ts` | تست مثبت/منفی اعتبارسنجی امضای App Check |

### نکات مدل داده

- `email_verified` در `app_users` ذخیره نمی‌شود؛ از claim تأییدشده Firebase در پاسخ API مشتق می‌شود.
- `avatar_url` و `locale` ستون `app_users` نیستند؛ `avatar_path` تنها فیلد تصویری قابل ذخیره در جدول فعلی است. Locale از `tenant_settings.locale` می‌آید.
- `roles.name` شناسهٔ نقش است؛ ستون `hierarchy_level` در Schema وجود ندارد.
- `memberships.app_user_id` ستون معتبر است؛ `is_default` و `joined_at` وجود ندارند.
- Permissionها از مسیر Foreign Key واقعی `role_permissions.permission_id → permissions.id` خوانده می‌شوند.
- Audit فقط با ستون‌های واقعی دفترکل Append-only نوشته می‌شود.

## 3. وضعیت اجرای زنده Supabase

| کنترل | نتیجه |
|---|---|
| Migration 0001 | ثبت‌شده و فعال |
| Migration 0002 | ثبت‌شده و اعمال‌شده |
| Migration 0003 | ثبت‌شده و اعمال‌شده |
| تعداد جدول بنیادین | ۹ |
| RLS و FORCE RLS | هر ۹ جدول فعال |
| دسترسی SELECT برای anon | برای هر ۹ جدول بسته |
| دسترسی Helperهای خصوصی | فقط authenticated |
| دسترسی مستقیم Triggerها | برای anon/authenticated/service_role بسته |
| تست SQL پس از سخت‌سازی | PASS؛ تراکنش تست Rollback شده |
| تست Trigger با service_role | PASS؛ عملیات آزمایشی Rollback شده |
| Supabase Security Advisor | صفر Finding |
| Supabase Health Advisor | صفر Finding |
| Supabase Performance Advisor | ۱۰ مشاهده INFO از نوع unused_index؛ ایندکس‌ها حذف نشده‌اند |

داده‌های اولیه پس از تست‌ها بدون ردیف آزمایشی باقی مانده‌اند: یک Tenant، شش Role، هفده Permission، هفتاد و یک Role-Permission Binding و صفر App User / Membership / Audit Log / Event.

## 4. آزمون‌های برنامه و CI

تست‌های جدید در شاخه قرار گرفته‌اند، اما **هنوز نتیجهٔ اجرای TypeScript، Vite Build و تست‌های Node/Bun روی نسخهٔ اصلاح‌شده دریافت نشده است**. Workflow در GitHub اجرا شد (Run ID: `42532895716`) و فقط در کنترل وجود `bun.lock` متوقف شد؛ مرحله‌های نصب، TypeScript، Build و تست‌ها به همین دلیل Skip شدند. این خطا، نتیجهٔ شکست تست برنامه نیست؛ برنامه هنوز در CI اجرا نشده است.

یک مورد حاکمیتی پیش از CI باید حل شود: فایل `bun.lock` در درخت GitHub فعلی حاضر نیست، در حالی که ADR-P0-006 هش canonical آن را ثبت کرده است. دو Snapshot ZIP در همین Repository موجودند؛ AI Studio باید فایل را از Snapshot اصلی استخراج و SHA-256 آن را با مقدار زیر تطبیق دهد:

`3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`

پس از بازیابی، CI با `bun install --frozen-lockfile` اجرا می‌شود. `package.json` باید بدون تغییر بماند و هیچ lockfile جدیدی از روی وابستگی‌های شناور تولید نشود.

## 5. وضعیت سرویس‌های بیرونی

- شناسه Firebase Project و App ID در `firebase-applet-config.json` موجود است.
- App Check در کد بر اساس دستورالعمل Firebase برای custom backend، با JWK گوگل، امضای RS256، issuer/audience، exp و App ID بررسی می‌شود؛ `iat` در صورت حضور اعتبارسنجی می‌شود. Enforcement به‌صورت پیش‌فرض خاموش است و فقط با متغیرهای سرور فعال می‌شود.
- `buildSupabaseBridgeCustomClaims()` فقط payload مجاز `{ role: 'authenticated' }` را می‌سازد؛ در کد فعلی عملیات واقعی `setCustomUserClaims` برای Firebase انجام نمی‌شود. برای استفاده از `user-client.ts` و RLS مستقیم Supabase، این Claim باید از مسیر امن Firebase Admin برای کاربران ثبت شود و Third-Party Auth در Supabase نیز تنظیم/تأیید شود.
- وضعیت Firebase Authentication providers و Supabase Third-Party Auth در Console هنوز تأیید نشده است.
- Vercel project موجودی که جست‌وجو شد `radmux-office` و از نوع Next.js بود؛ با این Repository که Vite است تطبیق نداشت. هیچ Deployment یا تغییری در آن انجام نشد.

## 6. گیت ادامه کار

U0-2 از نظر دیتابیس و ACLهای امنیتی در وضعیت PASS زنده قرار دارد؛ از نظر Application Build Gate هنوز **PARTIAL** است. ادامه به U0B-1 مجاز نیست تا زمانی که AI Studio:

1. شاخهٔ اصلاحی را دریافت کند.
2. Snapshot و `bun.lock` canonical را بازیابی و Hash را تأیید کند.
3. Typecheck، Build، تست‌های U0-1/U0-2، تست REST adapter، App Check و bundle scan را اجرا کند.
4. نتایج واقعی و هر اصلاح باقی‌مانده را گزارش کند.

هیچ Migration یا عملیات U0B-1 در این مرحله شروع نشده است.
