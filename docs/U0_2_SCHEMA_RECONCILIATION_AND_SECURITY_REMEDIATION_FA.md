# گزارش نهایی اصلاح قرارداد Schema، امنیت دیتابیس و آماده‌سازی U0-2

**تاریخ:** 2026-11-09  
**Repository:** `radmehrk1380-rgb/Radmux-voice-backup`  
**Branch:** `fix/u0-2-schema-security-remediation`  
**Latest fully CI-verified implementation/handoff baseline before this documentation-only reconciliation:** `160a77f157b2621beda1e1766884877f5d7c3b7b` (Push `42537178114` and PR `42537182826` both passed on this exact SHA). Read the live branch ref before syncing; do not use a stale snapshot.  
**Pull Request:** [#1 — U0-2 schema/security remediation](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/pull/1) — OPEN / DRAFT / NOT MERGED

## 1. نتیجهٔ اجرایی

گیت پیاده‌سازی و تست‌های U0-2 بسته شده است: کد با Schema واقعی U0-1 منطبق شده، Migrationهای امنیتی روی Supabase واقعی اعمال شده‌اند، تست‌های SQL زنده موفق بوده‌اند و CI روی آخرین HEAD هم برای Push و هم Pull Request موفق است.

اما گیت اتصال واقعی سرویس‌های خارجی هنوز باز است. Provisioning Claim در کد پیاده‌سازی شده؛ اکنون Claims قبلی را با `accounts:lookup` می‌خواند و حفظ می‌کند، و به‌صورت رمزنگاری‌شده/Mocked تست شده، ولی هنوز با Service Account واقعی Firebase اجرا نشده؛ Supabase Third-Party Auth در Dashboard تأیید نشده؛ اولین مالک واقعی آراسب دیزل هنوز UID ندارد؛ و Vercel Vite project متصل نشده است. به همین علت PR عمداً Draft و U0B-1 متوقف باقی می‌ماند.

## 2. اصلاح قرارداد داده و کد U0-2

کد بر اساس Migration مستقرشدهٔ `0001_phase0_foundation_rbac_events.sql` بازنویسی شد؛ نه بر اساس مدل دادهٔ فرضی قبلی.

| فایل | اصلاح اصلی |
|---|---|
| `server/types/foundation.ts` | Row typeهای دقیق ۹ جدول و کاتالوگ دقیق ۱۷ Permission |
| `server/supabase/admin-client.ts` | فیلتر `memberships.app_user_id`، نقش از `roles.name`، Join واقعی `role_permissions → permissions.key`، Bootstrap فقط با ستون‌های واقعی |
| `server/audit/audit-logger.ts` | انطباق با `actor_id`, `resource_type`, `resource_id`, `metadata_redacted` و قواعد حساسیت SQL |
| `server/auth/authorize-tenant.ts` | RBAC مبتنی بر `memberships.manage` و subset مجوزهای واقعی؛ بدون `hierarchy_level` و `is_default` |
| `api/v1/identity/bootstrap.ts` و `me.ts` | DTOها و Queryها مطابق Schema؛ کنترل Claim و جریان اولین ورود |
| `server/auth/verify-token.ts` | اعتبارسنجی رمزنگاری‌شدهٔ Firebase SecureToken RS256؛ رد هر Developer Claim غیرمجاز، ازجمله `tenant_id` سطح‌بالا؛ تنها Claim مجاز `role: authenticated` |
| `server/auth/verify-app-check.ts` | اعتبارسنجی امضای Firebase App Check با Google JWKS، issuer، audience، زمان و Firebase App ID |
| `server/auth/firebase-custom-claims.ts` | خواندن Claims موجود از `accounts:lookup`، حفظ Claimهای غیرمرتبط، افزودن فقط `role=authenticated`، رد Role متعارض/JSON خراب/بیش از ۱۰۰۰ بایت، سپس Update و تطبیق `localId`؛ IAM لازم: `firebaseauth.users.get` و `firebaseauth.users.update` |
| `server/auth/u0_2_identity_rbac.test.ts` | تست Identity/RBAC، اولین ورود، عدم خودارتقایی و الزام Refresh توکن |
| `server/supabase/admin-client.test.ts` | تست قرارداد Query/REST و نام ستون‌های معتبر |
| `server/auth/firebase-custom-claims.test.ts` | تست Service Account JWT، OAuth، `accounts:lookup`، حفظ Claims موجود، idempotency، رد Role متعارض، JSON خراب/بزرگ، Endpoint Update و UID پاسخ |
| `src/auth/identity-bootstrap.ts` و `.test.ts` | Helper کلاینت مستقل از SDK برای Bootstrap و Refresh اجباری Token در 409 مشخص؛ Retry حداکثر یک‌بار و بدون ارسال Role/Tenant از Browser |
| `server/auth/verify-app-check.test.ts` | تست رمزنگاری و سناریوهای نامعتبر App Check |

### نکات قطعی Schema

- `email_verified` در جدول `app_users` ذخیره نمی‌شود؛ از claim تأییدشده Firebase در پاسخ API مشتق می‌شود.
- `avatar_url` و `locale` ستون‌های `app_users` نیستند.
- `memberships.app_user_id` ستون درست است؛ `is_default` و `joined_at` در Schema وجود ندارند.
- `roles.name` شناسهٔ نقش است؛ ستون `hierarchy_level` وجود ندارد.
- Permissionها از Foreign Key واقعی `role_permissions.permission_id → permissions.id` به `permissions.key` خوانده می‌شوند.
- نقش‌ها و مجوزها در Firebase custom claim قرار نمی‌گیرند؛ تنها Claim عمومی Supabase bridge برابر `{ role: "authenticated" }` است.

## 3. سخت‌سازی و آزمون زنده Supabase

پروژهٔ واقعی:

- Name: `radmux-platform`
- Project ref: `elsnfkftiyxutdcsswee`
- Region: `us-east-1`
- URL: `https://elsnfkftiyxutdcsswee.supabase.co`

Migrationهای ثبت‌شده و فعال:

1. `0001_phase0_foundation_rbac_events`
2. `0002_u0_2_identity_security_hardening`
3. `0003_u0_2_service_role_rpc_lockdown`

| کنترل زنده | نتیجه |
|---|---|
| جداول بنیادین | ۹ جدول |
| RLS و FORCE RLS | فعال روی هر ۹ جدول |
| SELECT برای anon | مسدود روی هر ۹ جدول |
| Helperهای SECURITY DEFINER وابسته به RLS | در Schema خصوصی `private` |
| اجرای Helperهای خصوصی | فقط برای `authenticated` |
| دسترسی مستقیم Triggerهای امنیتی | برای anon، authenticated و service_role مسدود |
| USAGE روی Schema خصوصی | برای anon و service_role مسدود |
| تست SQL RLS/ACL پس از سخت‌سازی | PASS؛ تراکنش Rollback شد |
| تست Trigger تحت SET ROLE service_role | PASS؛ تراکنش Rollback شد |
| Supabase Security Advisor | صفر Finding |
| Supabase Health Advisor | صفر Finding |
| Performance Advisor | ۱۰ مشاهدهٔ INFO از نوع `unused_index`؛ بدون هشدار unindexed FK |

دادهٔ واقعی پس از Rollback تست‌ها: یک Tenant، شش Role، هفده Permission، هفتاد و یک Role-Permission Binding؛ صفر `app_users`، صفر `memberships`، صفر Audit Log و صفر Event. هیچ کاربر یا عضویت آزمایشی در دیتابیس باقی نمانده است.

## 4. جریان واقعی First Login و Firebase Bridge

کد اکنون مسیر زیر را پیاده می‌کند:

1. Firebase ID Token از نظر امضای RS256، issuer، audience، UID و زمان اعتبارسنجی می‌شود.
2. اگر claim مجاز `role: "authenticated"` وجود نداشته باشد، Provisioner سمت سرور با Service Account OAuth JWT به Endpoint رسمی پروژه‌محور Identity Toolkit درخواست می‌فرستد:
   `POST /v1/projects/{projectId}/accounts:update`
3. ابتدا با `accounts:lookup` و `localId: [firebaseUid]` Claims فعلی خوانده می‌شوند؛ سپس `accounts:update` فقط در صورت نبود Claim bridge، JSON ادغام‌شدهٔ حفظ‌کنندهٔ Claimهای قبلی را می‌فرستد.
4. پاسخ Firebase باید همان UID مورد انتظار را تأیید کند.
5. Bootstrap با `409 AUTH_CLAIMS_REFRESH_REQUIRED` خاتمه می‌یابد.
6. کلاینت باید `currentUser.getIdToken(true)` را اجرا و درخواست Bootstrap را دقیقاً یک‌بار دیگر تکرار کند.
7. Helper کلاینت `src/auth/identity-bootstrap.ts` تنها برای همین 409، `getIdToken(true)` را فراخوانی و درخواست را دقیقاً یک‌بار Retry می‌کند؛ تست‌های آن در CI اجرا می‌شوند.
8. با توکن تازه و claim معتبر، Bootstrap کاربر را در `app_users` upsert می‌کند، عضویت‌ها را می‌خواند و Audit ثبت می‌کند.

این Helper هنوز به صفحهٔ ورود واقعی یا Firebase Web SDK متصل نشده است؛ `src/App.tsx` همچنان پوستهٔ Phase 0 است و هیچ Dependency جدیدی به `package.json` یا `bun.lock` اضافه نشده است.

**محدودیت شواهد:** تست Provisioner از RSA key تولیدشده در تست و Mock Google OAuth/Identity Toolkit استفاده می‌کند. این تست ثابت می‌کند JWT و payload مطابق قرارداد کد ساخته می‌شوند؛ اما جایگزین اجرای واقعی با Service Account پروژهٔ Firebase نیست.

نکتهٔ حساس: فیلد Identity Toolkit به نام `customAttributes` کل مجموعهٔ Developer Custom Claims کاربر را جایگزین می‌کند. برای جلوگیری از حذف Claimهای سرویس‌های دیگر، Provisioner اکنون ابتدا `accounts:lookup` را اجرا می‌کند، شیء موجود را Parse و با `{ role: authenticated }` Merge می‌کند، Claimهای دیگر را حفظ می‌کند و در صورت وجود `role` متعارض، JSON خراب، حساب نامنطبق یا عبور از سقف ۱۰۰۰ بایت، بدون Update متوقف می‌شود. چون این مسیر read/modify/write اتمیک یا compare-and-swap نیست، برای هر Firebase UID باید تنها یک نویسندهٔ هماهنگ Custom Claim وجود داشته باشد.

برای اجرای واقعی نیاز است:

- در Firebase، Identity Toolkit API فعال باشد.
- Service Account دارای مجوز IAM `firebaseauth.users.get` و `firebaseauth.users.update` روی پروژهٔ `gen-lang-client-0822250250` باشد.
- متغیرهای `FIREBASE_CLIENT_EMAIL` و `FIREBASE_PRIVATE_KEY` فقط در Server Environment پروژهٔ Vercel قرار گیرند.
- در Supabase Dashboard → Authentication → Third-Party Auth، پروژهٔ Firebase با Project ID `gen-lang-client-0822250250` اضافه و فعال شود.

هیچ‌کدام از این مقادیر خصوصی نباید در کد مرورگر، `VITE_*`، GitHub یا متن چت قرار گیرند.

## 5. First Owner آراسب دیزل

Runbook کنترل‌شده و idempotent در مسیر زیر ثبت شده است:

`docs/FIRST_TENANT_OWNER_PROVISIONING_FA.md`

Runbook فقط پس از ایجاد حساب واقعی Firebase، تأیید UID و ایمیل و ایجاد `app_users` فعال قابل اجراست. با دسترسی مدیر دیتابیس، ردیف Tenant را قفل می‌کند، شمار مالک‌های فعال را بررسی می‌کند، فقط در صورت نبود مالک قبلی عضویت `tenant_owner` را ایجاد می‌کند، Audit را idempotent ثبت می‌کند، در صورت عضویت متعارض متوقف می‌شود و Membership لغوشده را خودکار احیا نمی‌کند.

این Runbook با UID و ایمیل ساختگی فقط برای آزمون منطق، دو بار در یک تراکنش Rollback-only روی PostgreSQL زنده اجرا شد. اجرای اول دقیقاً یک Membership فعال مالک و یک Audit ساخت؛ اجرای دوم بدون ساخت Membership یا Audit تکراری موفق شد. پس از Rollback شمارش‌های `app_users`، `memberships` و `audit_logs` همچنان صفر بود. Runbook با UID و ایمیل واقعی هنوز اجرا نشده است؛ Bootstrap هرگز نباید خودش نقش مالک را به کاربر اعطا کند.

## 6. Lockfile و CI

- فایل canonical `bun.lock` از Snapshot مالک‌تأییدشده بازیابی و در شاخه ثبت شده است.
- SHA-256 آن: `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90`.
- `package.json` بدون تغییر مانده و SHA-256 آن: `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`.
- CI از `bun install --frozen-lockfile` استفاده می‌کند و GitHub token مجوز فقط‌خواندنی `contents: read` دارد.
- اسکن Secret به JavaScript اجرایی مرورگر محدود است؛ مستندات static knowledge که در `dist/assets` کپی می‌شوند False Positive ایجاد نمی‌کنند.

آخرین اجرای کامل CI روی HEAD `160a77f157b2621beda1e1766884877f5d7c3b7b`:

- Push: [42537178114](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537178114) — PASS
- Pull Request: [42537182826](https://github.com/radmehrk1380-rgb/Radmux-voice-backup/actions/runs/42537182826) — PASS

هر دو شامل Restore/Hash Lockfile، frozen install، TypeScript، Vite Build، اسکن Bundle، تست U0-1، تست Identity/RBAC، REST Adapter، Firebase claim provisioning شامل lookup/merge/preserve/conflict/size/idempotency، تست Client Bootstrap Refresh، App Check و API Health بوده‌اند و همهٔ مراحل PASS شده‌اند. این CI موفقیت Helper را ثابت می‌کند، نه اتصال واقعی به Firebase SDK/Console یا تست توکن زنده.

## 7. وضعیت Vercel و گیت بعدی

تنها پروژهٔ کشف‌شده در Vercel با نام `radmux-office` یک Next.js project مستقل است و به Repository فعلی Vite متصل نیست؛ هیچ Deployment یا تغییری در آن انجام نشده است.

<badge>U0-2 database and code CI: PASS</badge>  
<badge>Firebase/Supabase/Vercel integration: OPEN</badge>

برای ادامه در AI Studio:
1. شاخهٔ زندهٔ `fix/u0-2-schema-security-remediation` را Sync کنید و SHA فعلی remote را در گزارش AI Studio ثبت کنید؛ از Snapshot یا SHA قدیمی استفاده نکنید.
2. Helper کلاینت `src/auth/identity-bootstrap.ts` آماده و CI-tested است؛ در فاز ورود، آن را به Firebase User واقعی متصل کنید. صفحهٔ ورود و Firebase SDK هنوز در Phase 0 اضافه نشده‌اند.
3. Firebase Auth و Supabase Third-Party Auth را در Console تنظیم و با کاربر واقعی تست کنید.
4. Service Account و IAM را در Vercel server environment تنظیم کنید؛ Secretها را به Browser یا GitHub اضافه نکنید.
5. بعد از ایجاد اولین User واقعی، Runbook First Owner را با UID و ایمیل تأییدشده اجرا و Membership را از مسیر `/me` بررسی کنید.
6. Vercel Vite project مستقل را بسازید/متصل کنید و ابتدا Preview را تست کنید.
7. فقط پس از این گیت‌ها، با مجوز جداگانه، به U0B-1 بروید.

**توقف:** PR #1 Draft و Merge نشده باقی بماند؛ U0B-1 شروع نشود؛ App Check Enforcement روشن نشود؛ Production deploy انجام نشود تا گیت‌های بیرونی واقعاً PASS شوند.
