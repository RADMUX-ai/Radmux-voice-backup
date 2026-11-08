# گزارش تحویل، بررسی امنیتی RLS و اعتبارسنجی واحد `U0-1` (`U0_1_FOUNDATION_SCHEMA_VALIDATION_REPORT_FA.md`)

- **پروژه:** `RADMUX AI Support & Sales OS × ARASB DIESEL`
- **واحد اجرایی:** `U0-1 ONLY — Phase 0 Foundation Schema, Multi-Tenant RBAC, Audit & Events`
- **زمان اجرا (UTC):** `2026-11-08T16:49:40Z`
- **وضعیت اجرایی:** `LOCAL IMPLEMENTATION & VERIFICATION COMPLETED — NO CLOUD EXECUTION OR DEPLOYMENT`

---

## ۱. فایل مایگریشن ایجادشده (Deliverable 1 — The Migration File)

- **مسیر فایل:** `/supabase/migrations/0001_phase0_foundation_rbac_events.sql`
- **هش SHA-256:** `2dda19af520bb0af4cb08cc87acdf977c98633a9a3c76172faf04e0160883a70`
- **دامنه:** ایجاد دقیق ۹ جدول مصوب پایهٔ فاز ۰ با نام‌گذاری متعارف (`tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`)، توابع کمکی مرز هویتی Firebase و RBAC، سیاست‌های دولایهٔ RLS (`AS RESTRICTIVE` + `AS PERMISSIVE`)، تریگرهای ضدِ ارتقای غیرمجاز دسترسی (Anti-Privilege-Escalation)، و قفل Append-Only به همراه فیلتر جلوگیری از ثبت کلیدها/توکن‌های محرمانه در `audit_logs` و `events`.

---

## ۲. تشریح اسکیما، روابط و ترتیب وابستگی کلیدهای خارجی (Deliverable 2 — Schema & Relationship Explanation)

### ۲.۱. ترتیب توپولوژیک ایجاد جداول (Dependency Ordering)
تمامی ۹ جدول دقیقاً به ترتیب وابستگی کلیدهای خارجی (`0` ارجاع رو به جلو یا حلقوی) ایجاد شده‌اند:

| ترتیب | نام جدول | کلید اصلی (`PK`) | کلیدهای یکتای ترکیبی و دامنه (`UNIQUE`) | کلیدهای خارجی (`FOREIGN KEY`) و رفتار حذف | نقش معماری |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **۱** | `public.tenants` | `id UUID` | `UNIQUE (slug)` | — | ریشهٔ ایزولاسیون چندمستأجری (شامل Seed اولیهٔ `arasb-diesel`) |
| **۲** | `public.tenant_settings` | `tenant_id UUID` | `PRIMARY KEY (tenant_id)` | `tenant_id -> tenants(id) ON DELETE CASCADE` | تنظیمات محلی (`fa-IR`، `Asia/Tehran`) و سیاست‌های پشتیبانی مستأجر |
| **۳** | `public.app_users` | `id UUID` | `UNIQUE (firebase_uid)` (`TEXT NOT NULL`) | — | نگاشت UUID داخلی دیتابیس به شناسهٔ متنی و کدر `firebase_uid` (`TEXT`) |
| **۴** | `public.roles` | `id UUID` | `uq_roles_tenant_id_id (tenant_id, id)`<br>`uq_roles_tenant_name (tenant_id, name)` | `tenant_id -> tenants(id) ON DELETE CASCADE` | نقش‌های سیستمی (`is_system = true`) و سفارشی هر مستأجر |
| **۵** | `public.permissions` | `id UUID` | `UNIQUE (key)` | — | کاتالوگ سراسری مجوزهای عملیات (`tenant.read`, `memberships.manage`, ...) |
| **۶** | `public.role_permissions` | `(role_id, permission_id)` | `PRIMARY KEY (role_id, permission_id)` | `role_id -> roles(id) ON DELETE CASCADE`<br>`permission_id -> permissions(id) ON DELETE RESTRICT` | جدول واسط اتصال نقش‌های مستأجر به مجوزها |
| **۷** | `public.memberships` | `id UUID` | `uq_memberships_tenant_id_id (tenant_id, id)`<br>`uq_memberships_tenant_user (tenant_id, app_user_id)` | `tenant_id -> tenants(id) ON DELETE CASCADE`<br>`app_user_id -> app_users(id) ON DELETE RESTRICT`<br>**Composite FK:** `(tenant_id, role_id) -> roles(tenant_id, id) ON DELETE RESTRICT` | عضویت کاربر در مستأجر با تضمین سطح دیتابیس که نقش تخصیص‌یافته متعلق به همان مستأجر است |
| **۸** | `public.audit_logs` | `id UUID` | `uq_audit_logs_tenant_id_id (tenant_id, id)` | `tenant_id -> tenants(id) ON DELETE RESTRICT`<br>`actor_id -> app_users(id) ON DELETE SET NULL` | دفتر کل تغییرناپذیر (Append-Only) وقایع امنیتی و مدیریتی با سانسور اجباری رازها |
| **۹** | `public.events` | `id UUID` | `uq_events_tenant_id_id (tenant_id, id)`<br>`uq_events_aggregate_sequence (tenant_id, aggregate_type, aggregate_id, sequence_no)`<br>`uq_events_tenant_idempotency (tenant_id, idempotency_key)` | `tenant_id -> tenants(id) ON DELETE RESTRICT` | دفتر کل تغییرناپذیر رویدادهای دامنه، آماده برای اتصال کلید خارجی ترکیبی جداول Outbox در فاز 0B |

---

## ۳. بررسی امنیتی RLS و دفاع در برابر ارتقای غیرمجاز دسترسی (Deliverable 3 — RLS Security Review)

### ۳.۱. تضمین `firebase_uid` به‌عنوان رشتهٔ کدر (`TEXT`) و عدم استفاده از `auth.uid()`
- ستون `public.app_users.firebase_uid` از نوع `TEXT NOT NULL UNIQUE` با محدودیت `CHECK (btrim(firebase_uid) <> '' AND char_length(firebase_uid) <= 128)` تعریف شده است.
- در سراسر مایگریشن **صفر (`0`)** فراخوانی به `auth.uid()` و **صفر (`0`)** تبدیل نوع `::uuid` روی `sub` یا `firebase_uid` وجود دارد.

### ۳.۲. مرز هویتی مورد اعتماد Firebase (`public.is_expected_firebase_project()`)
تابع `public.is_expected_firebase_project()` پیش از ارزیابی هرگونه دسترسی، ادعاهای توکن JWT را بررسی می‌کند:
1. `role = 'authenticated'` (الزام Supabase Third-Party Auth).
2. `aud = public.expected_firebase_project_id()` (به‌طور پیش‌فرض `'gen-lang-client-0822250250'`).
3. `iss = 'https://securetoken.google.com/' || public.expected_firebase_project_id()`.
4. `sub` یک رشتهٔ غیرخالی تا سقف ۱۲۸ کاراکتر باشد.
5. در صورت وجود ادعای عددی `exp`، زمان انقضا بزرگ‌تر از `now()` باشد.

### ۳.۳. معماری دولایهٔ RLS (`RESTRICTIVE` + `PERMISSIVE`) و `FORCE ROW LEVEL SECURITY`
- روی هر ۹ جدول، هم `ENABLE ROW LEVEL SECURITY` و هم `FORCE ROW LEVEL SECURITY` فعال شده است.
- روی هر ۹ جدول یک سیاست محدودکنندهٔ پایه (`AS RESTRICTIVE FOR ALL`) با شرط `public.is_expected_firebase_project()` تعریف شده است؛ در نتیجه حتی اگر در آینده سیاست `PERMISSIVE` جدیدی اضافه شود، هیچ توکنی با `iss` یا `aud` نامعتبر قادر به عبور از لایهٔ اول RLS نخواهد بود.
- تمامی توابع `SECURITY DEFINER` (`current_app_user_id`, `is_active_tenant_member`, `has_tenant_role`, `has_tenant_permission`, و توابع تریگر) دارای `SET search_path = pg_catalog, public` و `REVOKE ALL ON FUNCTION ... FROM PUBLIC` هستند تا در برابر حملات Search-Path Hijacking کاملاً ایمن باشند.

### ۳.۴. تحلیل سناریوهای ارتقای غیرمجاز دسترسی (Privilege-Escalation Defenses)
1. **جلوگیری از خود-تخصیصی عضویت یا ارتقای نقش خود (`Self-Escalation`):**
   - سیاست‌های RLS روی `public.memberships` شرط `app_user_id <> public.current_app_user_id()` را در `INSERT`، `UPDATE` و `DELETE` اعمال می‌کنند.
   - علاوه بر RLS، تریگر `trg_memberships_security` در سطح دیتابیس هرگونه تلاش کلاینت برای درج یا ویرایش رکورد عضویتِ خود (`NEW.app_user_id = current_app_user_id()`) را با خطای `ERR_PRIVILEGE_ESCALATION` متوقف می‌کند.
2. **جلوگیری از اعطای نقش `tenant_owner` توسط ادمین‌های غیرمالک:**
   - هم در سیاست RLS (`rls_memberships_insert_manage` / `rls_memberships_update_manage`) و هم در تریگر `trg_memberships_security`، تخصیص یا لغو نقش `tenant_owner` صرفاً زمانی مجاز است که کاربرِ عامل خود دارای نقش فعال `tenant_owner` در همان مستأجر باشد.
3. **جلوگیری از تزریق نقش بین دو مستأجر (`Cross-Tenant Role Injection`):**
   - کلید خارجی ترکیبی `fk_memberships_tenant_role FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id)` در سطح موتور PostgreSQL تضمین می‌کند که هیچ عضویتی در مستأجر الف نمی‌تواند به `role_id` متعلق به مستأجر ب اشاره کند.
4. **جلوگیری از دستکاری نقش‌های سیستمی و ساخت نقش سفارشی با مجوز بالاتر از خود:**
   - تریگر `trg_roles_security` حذف یا تغییر نام نقش‌های سیستمی (`is_system = true`) را مسدود می‌کند.
   - سیاست `rls_role_permissions_insert_manage` و تریگر `trg_role_permissions_security` تضمین می‌کنند که یک مدیر تنها می‌تواند مجوزهایی را به یک نقش سفارشی (`is_system = false`) بدهد که خودش هم‌اکنون در آن مستأجر داراست (`public.has_tenant_permission(r.tenant_id, p.key)`).
5. **جلوگیری از نشت توکن‌ها/رازها و دستکاری لاگ‌های ممیزی (`audit_logs` & `events`):**
   - تابع بازگشتی `public.jsonb_contains_sensitive_keys(JSONB)` در محدودیت `CHECK` جداول `audit_logs`، `events` و `tenant_settings` قرار گرفته و هرگونه کلید حساس (`password`, `secret`, `private_key`, `service_role_key`, `access_token`, `authorization`, ...) یا مقادیر متنی حاوی JWT خام (`eyJ...`)، هدر `Bearer ...`، کلید خصوصی PEM، کلید `AIza...` یا `sb_secret_...` را رد می‌کند.
   - تریگرهای `trg_audit_logs_immutable` و `trg_events_immutable` هرگونه عملیات `UPDATE` یا `DELETE` روی `audit_logs` و `events` را مسدود می‌کنند.

---

## ۴. مجموعه تست خودکار و اسکریپت بازتولیدپذیر PostgreSQL (Deliverable 4 — Test Suite & Reproducible Test Plan)

1. **مجموعه تست واحد و شبیه‌ساز رفتاری اجراشده (`supabase/tests/0001_phase0_foundation_rbac_events.test.ts`):**
   - شامل ۸ گروه تست خودکار (`node:test`) که ساختار نحوی SQL، توازن بلوک‌ها و پرانتزها، ترتیب توپولوژیک کلیدهای خارجی، عدم وجود `auth.uid()` یا Cast به UUID، فعال بودن `ENABLE`/`FORCE ROW LEVEL SECURITY` و سیاست‌های `AS RESTRICTIVE` روی هر ۹ جدول، سناریوهای مثبت و منفی `is_expected_firebase_project()`، ماتریس ایزولاسیون بین مستأجر الف و ب، ۱۰ سناریوی ارتقای غیرمجاز دسترسی، و سانسور کلیدهای حساس در `jsonb_contains_sensitive_keys()` را آزمایش می‌کند.
2. **اسکریپت تست یکپارچگی PostgreSQL (`supabase/tests/0001_phase0_foundation_rls_isolation_test.sql`):**
   - اسکریپت تراکنشی (`BEGIN;` ... `ROLLBACK;`) آمادهٔ اجرا با `psql -v ON_ERROR_STOP=1` روی موتور PostgreSQL/Supabase برای تست زندهٔ تغییر نقش (`SET LOCAL ROLE authenticated`) و `request.jwt.claims`.

---

## ۵. مانیفست تغییرات فایل‌ها (Deliverable 5 — File-Change Manifest)

### ۵.۱. فایل‌های ایجادشده در واحد `U0-1`
| ردیف | مسیر فایل | وضعیت | هش SHA-256 |
| :---: | :--- | :---: | :--- |
| ۱ | `/supabase/migrations/0001_phase0_foundation_rbac_events.sql` | `CREATED` | `2dda19af520bb0af4cb08cc87acdf977c98633a9a3c76172faf04e0160883a70` |
| ۲ | `/supabase/tests/0001_phase0_foundation_rls_isolation_test.sql` | `CREATED` | `21d74fc92b262d7bd04358cabe6302d2dee94ad331ed3312c6d5153d20072889` |
| ۳ | `/supabase/tests/0001_phase0_foundation_rbac_events.test.ts` | `CREATED` | `0cb63d0854e56663f75d760a96e0019fc199cb9f669abefc67cc3e09d1478c2c` |
| ۴ | `/U0_1_FOUNDATION_SCHEMA_VALIDATION_REPORT_FA.md` | `CREATED` | *(گزارش حاضر)* |

### ۵.۲. گواهی عدم تغییر فایل‌های موجود مخزن (Untouched Baseline Files)
| مسیر فایل | هش SHA-256 (تغییرنکرده) | وضعیت |
| :--- | :--- | :---: |
| `/package.json` | `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e` | `UNCHANGED` |
| `Canonical bun.lock (in RADMUX_PHASE0_FINAL_AUDIT.zip)` | `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` | `UNCHANGED` |
| `/src/App.tsx` | `1f0ee1f7cb54a707ccfc13e4fa8b4ec8e445cdf6195e1effb782ab1ee59cae51` | `UNCHANGED` |
| `/api/health.ts` | `00e7a1633577ffa63afc1a6d46ae385698132cc88df192aa16cfd08ca2033567` | `UNCHANGED` |
| `/api/health.test.ts` | `77abb7eb983fd80abab15093bcec2647f0044b270c66f77c7e6829ea8a1ac111` | `UNCHANGED` |
| `/vite.config.ts` | `d707cb2743b93b41ab1ca21be996d9d01f1871c1431f3b142d9577c62aadec8e` | `UNCHANGED` |
| `/.env.example` | `6cdca9c39f48af6462b755028a04a29e3e258a8c9f7932ceae343bb89b6ce85b` | `UNCHANGED` |
| `/firebase-applet-config.json` | `77e576013c50b1efa4aee913d9a37be95d372a70ea48d1fd7140954a2729ada8` | `UNCHANGED` |

---

## ۶. گزارش اعتبارسنجی با تفکیک دقیق تست‌های اجراشده و مشخص‌شده (Deliverable 6 — Validation Report)

| ردیف | بررسی / آزمون | نوع اجرا (`Executed` vs. `Specified`) | دستور / ابزار | نتیجه |
| :---: | :--- | :---: | :--- | :---: |
| **۱** | اعتبارسنجی ساختار نحوی SQL، توازن بلوک‌ها و دامنهٔ دقیق ۹ جدول پایه | **EXECUTED LOCALLY** | `./node_modules/.bin/tsx --test supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (Subtest 1) | **`PASS`** |
| **۲** | بررسی ترتیب توپولوژیک کلیدهای خارجی و محدودیت‌های ترکیبی `(tenant_id, id)` و `(tenant_id, role_id)` | **EXECUTED LOCALLY** | `./node_modules/.bin/tsx --test supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (Subtest 2) | **`PASS`** |
| **۳** | بررسی عدم استفاده از `auth.uid()`، عدم Cast `firebase_uid`/`sub` به UUID و بررسی مرز `iss`/`aud`/`role` | **EXECUTED LOCALLY** | `./node_modules/.bin/tsx --test supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (Subtests 3 & 5) | **`PASS`** |
| **۴** | بررسی فعال بودن `ENABLE` + `FORCE ROW LEVEL SECURITY`، سیاست‌های `AS RESTRICTIVE` و قفل `search_path` روی تمام توابع `SECURITY DEFINER` | **EXECUTED LOCALLY** | `./node_modules/.bin/tsx --test supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (Subtest 4) | **`PASS`** |
| **۵** | شبیه‌سازی ماتریس ایزولاسیون مثبت و منفی بین دو مستأجر و ۱۰ سناریوی ضدِ ارتقای غیرمجاز دسترسی + سانسور رازها در JSONB | **EXECUTED LOCALLY** | `./node_modules/.bin/tsx --test supabase/tests/0001_phase0_foundation_rbac_events.test.ts` (Subtests 6, 7 & 8) | **`PASS`** (`8/8 passed`) |
| **۶** | تایپ‌چک سراسری TypeScript و تست واحد `/api/health` و بیلد پروژه | **EXECUTED LOCALLY** | `npm run lint` + `./node_modules/.bin/tsx api/health.test.ts` + `compile_applet` | **`PASS`** |
| **۷** | اجرای زندهٔ DDL و اسکریپت `0001_phase0_foundation_rls_isolation_test.sql` روی موتور دیتابیس PostgreSQL / Supabase | **SPECIFIED ONLY (`NOT EXECUTED`)** | نیازمند باینری محلی `psql`/`postgres` (موجود نیست در کانتینر) یا اتصال به دیتابیس ابری Supabase (ممنوع در مجوز فعلی `U0-1 ONLY`) | **`BLOCKED`** *(By Environment & Non-Cloud Boundary)* |

---

## ۷. فهرست تصمیمات معماری باز یا نیازمند تایید در گام‌های بعدی (Deliverable 7 — Unresolved Architectural Decisions)

هیچ ابهام مسدودکننده‌ای برای واحد `U0-1` وجود ندارد. تنها دو نکتهٔ حاکمیتی برای واحدهای بعدی (`U0-2` و `Phase 0B`) ثبت می‌شود:
1. **نحوهٔ پیکربندی شناسهٔ پروژهٔ Firebase در محیط‌های چندگانه (`Staging` در برابر `Production`):**
   - در تابع `public.expected_firebase_project_id()`، مقدار پیش‌فرض روی پروژهٔ فعلی کارفرما (`'gen-lang-client-0822250250'`) قفل شده و در عین حال امکان بازنویسی امن در سطح دیتابیس از طریق `ALTER DATABASE ... SET app.expected_firebase_project_id = '...'` فراهم شده است تا در صورت تفکیک پروژهٔ Firebase پروداکشن نیازی به بازنویسی سیاست‌های RLS نباشد.
2. **مجوز نصب بسته‌های سروری برای واحد `U0-2`:**
   - برای اجرای واحد بعدی (`U0-2: Server-Side Firebase Token Verification & Tenant RBAC Context`)، تصمیم کارفرما دربارهٔ مجوز نصب بسته‌های سروری (`firebase-admin` و `@supabase/supabase-js`) یا پیاده‌سازی مبتنی بر Web Crypto / JWK استاندارد و آداپتور تزریق‌پذیر پیش از شروع `U0-2` دریافت خواهد شد.

---

STOP — WAITING FOR EXPLICIT OWNER REVIEW & APPROVAL BEFORE PROCEEDING TO U0-2 OR PHASE 0B.
