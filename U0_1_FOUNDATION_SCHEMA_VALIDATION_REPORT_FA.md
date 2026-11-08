# گزارش اصلاحات، بررسی امنیتی RLS و اعتبارسنجی واحد `U0-1` (`U0_1_FOUNDATION_SCHEMA_VALIDATION_REPORT_FA.md` — نسخهٔ اصلاح‌شده v1.1)

- **پروژه:** `RADMUX AI Support & Sales OS × ARASB DIESEL`
- **مأموریت:** `RADMUX — U0-1 REMEDIATION MISSION (STRICT SCOPE: U0-1 ONLY)`
- **زمان اجرا (UTC):** `2026-11-08T18:21:31Z`
- **وضعیت اجرایی:** `REMEDIATED & LOCALLY VERIFIED — LIVE POSTGRESQL EXECUTION BLOCKED BY LOCAL ENGINE ABSENCE & NON-CLOUD BOUNDARY`

---

## ۱. خلاصهٔ اصلاحات انجام‌شده بر اساس ممیزی مستقل (Mandatory Remediation Findings A–F)

تمامی ۶ یافتهٔ ممیزی مستقل به طور کامل در فایل مایگریشن `/supabase/migrations/0001_phase0_foundation_rbac_events.sql`، اسکریپت تست یکپارچگی SQL (`/supabase/tests/0001_phase0_foundation_rls_isolation_test.sql`) و مجموعه تست TypeScript (`/supabase/tests/0001_phase0_foundation_rbac_events.test.ts`) اعمال شدند:

### ۱.۱. یافتهٔ A — محافظت نوعی (`Type Guard`) در تابع بازگشتی `public.jsonb_contains_sensitive_keys(JSONB)`
- **علت ریشه‌ای:** در PostgreSQL، فراخوانی مستقیم `FROM jsonb_each(jt.val) WHERE jsonb_typeof(jt.val) = 'object'` یا `FROM jsonb_array_elements(jt.val) WHERE jsonb_typeof(jt.val) = 'array'` مانع از ارزیابی آرگومان تابع Set-Returning پیش از شرط `WHERE` نمی‌شود و در مواجهه با مقادیر اسکالر (رشته، عدد، بولین، `null`) یا آرایه خطای زمان اجرا (`cannot call jsonb_each on a non-object` / `cannot call jsonb_array_elements on a scalar`) ایجاد می‌کند.
- **اصلاح اعمال‌شده:** ورودی‌های `jsonb_each` و `jsonb_array_elements` پیش از فراخوانی، با عبارت‌های `CASE WHEN jsonb_typeof(jt.val) = 'object' THEN jt.val ELSE '{}'::jsonb END` و `CASE WHEN jsonb_typeof(jt.val) = 'array' THEN jt.val ELSE '[]'::jsonb END` محافظت شدند.
- **نتیجه:** اشیاء خالی (`{}`)، آرایه‌های خالی (`[]`)، مقادیر اسکالر، اشیاء تودرتو، آرایه‌های تودرتو و آرایه‌های ترکیبی (`Mixed Nested Arrays`) بدون هیچ خطای SQL پیمایش می‌شوند و تمامی قواعد تشخیص کلیدهای حساس و مقادیر توکن/کلید خصوصی حفظ شده است.

### ۱.۲. یافتهٔ B — اجباری شدن ادعای عددی `exp` و بررسی سخت‌گیرانهٔ نوع `sub` در `public.is_expected_firebase_project()`
- **علت ریشه‌ای:** در نسخهٔ اولیه، وجود `exp` اختیاری بود و نوع JSON فیلدهای `exp` و `sub` پیش از استخراج متنی (`->>`) بررسی نمی‌شد.
- **اصلاح اعمال‌شده:**
  1. فیلدهای `role`، `aud`، `iss` و `sub` همگی باید در JSON دارای نوع `'string'` باشند (`jsonb_typeof(v_claims -> '...') = 'string'`)؛ بنابراین مقادیر عددی، بولین، آرایه، شیء یا `null` برای `sub` بلافاصله رد می‌شوند.
  2. رشتهٔ `sub` به‌عنوان شناسهٔ متنی کدر (`Opaque TEXT`) در بازهٔ `1..128` کاراکتر حفظ شده و هرگز به `UUID` تبدیل نمی‌شود.
  3. فیلد `exp` **اجباری** (`NOT (v_claims ? 'exp')`) و الزاماً از نوع عددی JSON (`jsonb_typeof(v_claims -> 'exp') = 'number'`) است، باید مثبت و معتبر بوده و زمان آن اکیداً بزرگ‌تر از زمان جاری سرور (`to_timestamp(v_exp_epoch) > now()`) باشد.

### ۱.۳. یافتهٔ C — تفکیک دقیق نشست‌های کلاینت (`authenticated`/`anon`) از محیط سروری `service_role` در `public.is_jwt_authenticated_context()`
- **علت ریشه‌ای:** در Supabase/PostgREST، درخواست‌های سمت سرور با کلید `service_role` نیز متغیر `request.jwt.claims` را با `{"role":"service_role",...}` پر می‌کنند. بررسی صرفِ غیرخالی بودن `request.jwt.claims` باعث می‌شد عملیات مشروع سروری با `service_role` به‌عنوان نشست عادی کلاینت تلقی شود.
- **اصلاح اعمال‌شده:**
  - اگر نقش فعلی دیتابیس (`current_user`) برابر با `'authenticated'` یا `'anon'` باشد، تابع **همواره `true`** برمی‌گرداند (حتی اگر `request.jwt.claims` خالی یا دستکاری شده باشد).
  - اگر `request.jwt.claims` مقدار داشته باشد، تابع `true` برمی‌گرداند **مگر آنکه** نقش دیتابیس غیر از `authenticated`/`anon` بوده و ادعای `role` در JSON از نوع رشته و دقیقاً برابر با `'service_role'` باشد.
  - در نتیجه، عملیات سروری `service_role` و مایگریشن‌ها (`is_jwt_authenticated_context() = false`) می‌توانند مستأجر (`tenants`)، نقش‌های سیستمی (`is_system = true`)، کاربران (`app_users`) و عضویت‌ها (`memberships`) را بدون تضعیف RLS یا تریگرهای کلاینت ایجاد کنند.

### ۱.۴. یافتهٔ D — اصلاح رفتار `DELETE` روی `app_users` و همگام‌سازی با دفتر کل Append-Only در `audit_logs`
- **علت ریشه‌ای:**
  1. در تریگر `BEFORE DELETE` در PostgreSQL، متغیر `NEW` برابر با `NULL` است؛ بنابراین `RETURN NEW` در انتهای `enforce_app_users_security()` باعث لغو بی‌صدا (`Silent Suppression`) در زمان حذف مجاز سروری می‌شد.
  2. از سوی دیگر، ستون `audit_logs.actor_id` دارای کلید خارجی `REFERENCES public.app_users(id) ON DELETE SET NULL` است که هنگام حذف رکورد والد در `app_users`، یک `UPDATE` داخلی روی `audit_logs` اجرا می‌کند و بدون استثنای کنترل‌شده با تریگر Append-Only (`trg_audit_logs_immutable`) برخورد می‌کرد.
- **اصلاح اعمال‌شده و سیاست نگهداری/ناشناس‌سازی (`Retention & Anonymization Policy`):**
  1. در `enforce_app_users_security()`، در حالت `TG_OP = 'DELETE'` عبارت `RETURN OLD;` قرار داده شد (در حالی که برای نشست‌های کلاینت `authenticated`/`anon` همچنان با خطای `42501` مسدود است).
  2. در تابع جدید `public.prevent_audit_logs_mutation()`، هرگونه `DELETE` یا `UPDATE` مستقیم روی `audit_logs` با خطای `ERR_IMMUTABLE_LEDGER` مسدود است؛ تنها استثنای مجاز، آبشار کلید خارجی `ON DELETE SET NULL` در محیط سروری (`NOT public.is_jwt_authenticated_context()`) است که در آن رکورد والد در `public.app_users` واقعاً حذف شده (`NOT EXISTS (SELECT 1 FROM public.app_users u WHERE u.id = OLD.actor_id)`)، مقدار `actor_id` از غیرتهی به `NULL` تغییر یافته و **تمامی ستون‌های دیگر `audit_logs` (`id`, `tenant_id`, `actor_type`, `action`, `resource_type`, `resource_id`, `request_id`, `metadata_redacted`, `created_at`) کاملاً بدون تغییر باقی مانده‌اند**.
  3. **سیاست استاندارد چرخهٔ حیات کاربر (`05_DATABASE_DATA_MODEL_FA.md` §7):** در عملیات عادی، غیرفعال‌سازی کاربر از طریق `status = 'deactivated'` و پاکسازی فیلدهای هویتی انجام می‌شود؛ و در صورت اجرای حذف فیزیکی (`Hard Purge`) در سطح سرور پس از حذف عضویت‌ها، رکوردهای تاریخی `audit_logs` بدون خطا و با `actor_id = NULL` حفظ می‌شوند.

### ۱.۵. یافتهٔ E — یکپارچگی سیاست‌های RLS و مجوزهای حداقل دسترسی (`tenant.read` و `roles.read`)
- **اصلاح اعمال‌شده:** عبارت‌های `USING` در سیاست‌های `rls_tenants_select_member`، `rls_tenant_settings_select_member`، `rls_roles_select_member` و `rls_role_permissions_select_member` با توضیحات و اصل حداقل دسترسی همگام شدند تا به جای بررسی صرفِ عضویت، صراحتاً مجوزهای `public.has_tenant_permission(id, 'tenant.read')` و `public.has_tenant_permission(tenant_id, 'roles.read')` را بررسی کنند.

### ۱.۶. یافتهٔ F — ایمن‌سازی `public.expected_firebase_project_id()` در برابر بازنویسی سطح نشست (`Session Override`)
- **علت ریشه‌ای:** خواندن `current_setting('app.expected_firebase_project_id', true)` می‌توانست در صورت امکان اجرای `SET` یا `set_config` در سطح نشست، مرز پروژهٔ Firebase را تغییر دهد.
- **اصلاح اعمال‌شده:** تابع `public.expected_firebase_project_id()` (`SECURITY DEFINER SET search_path = pg_catalog, public`) دیگر از `current_setting(...)` استفاده **نمی‌کند**؛ بلکه صرفاً تنظیمات سطح دیتابیس ثبت‌شده توسط مالک دیتابیس در کاتالوگ سیستمی `pg_catalog.pg_db_role_setting` (`WHERE d.datname = current_database() AND s.setrole = 0`) را می‌خواند و در صورت عدم تعریف، مقدار پیش‌فرض `'gen-lang-client-0822250250'` را برمی‌گرداند. به این ترتیب:
  1. هیچ نشست کلاینت یا تراکنشی با `SET LOCAL` یا `set_config('app.expected_firebase_project_id', ...)` قادر به تغییر شناسهٔ پروژهٔ Firebase نیست.
  2. امکان تنظیم مستقل محیط‌های Staging و Production در سطح دیتابیس (`ALTER DATABASE ... SET app.expected_firebase_project_id = '...'` توسط `postgres`/Owner) کاملاً حفظ شده است.

---

## ۲. مانیفست تغییرات فایل‌ها و هش‌های SHA-256 (SHA-256 File-Change Manifest)

### ۲.۱. چهار فایل مجاز اصلاح‌شده در این مأموریت (`U0-1 Remediation Scope`)
| ردیف | مسیر فایل | وضعیت | هش SHA-256 جدید |
| :---: | :--- | :---: | :--- |
| **۱** | `/supabase/migrations/0001_phase0_foundation_rbac_events.sql` | `MODIFIED` | `b037fe8c7d4686cfb50a487b7b36543e4438c54dee3326c02a3706059895a5ed` |
| **۲** | `/supabase/tests/0001_phase0_foundation_rls_isolation_test.sql` | `MODIFIED` | `ee0cac1bdbf39f70b7752902ff43ec3e22262b3d5b50f004f2d88cdd6e5e51ba` |
| **۳** | `/supabase/tests/0001_phase0_foundation_rbac_events.test.ts` | `MODIFIED` | `80ed7dfdb2cd85619e85087360b9e1cf3c04b8c05f1f6817b6d1b50d6f85c5c8` |
| **۴** | `/U0_1_FOUNDATION_SCHEMA_VALIDATION_REPORT_FA.md` | `MODIFIED` | *(ثبت‌شده در جدول نهایی تحویل)* |

### ۲.۲. گواهی عدم تغییر سایر فایل‌های مخزن (`Untouched Baseline Verification`)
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

## ۳. ماتریس تفکیک دقیق تست‌های اجراشده در برابر تست‌های مشخص‌شده (Executed-vs-Specified Test Matrix)

> **اصل شفافیت ممیزی:** مجموعه تست TypeScript (`0001_phase0_foundation_rbac_events.test.ts`) متن دقیق فایل SQL و شبیه‌ساز مرجع منطق توابع را بررسی می‌کند و جایگزین اجرای زنده روی موتور PostgreSQL نیست. به دلیل عدم وجود باینری محلی `postgres`/`psql` در کانتینر و ممنوعیت اتصال به دیتابیس ابری در این مأموریت، اجرای زندهٔ اسکریپت SQL دارای وضعیت **`BLOCKED`** است.

| ردیف | عنوان بررسی / سناریوی تست | دستهٔ اعتبارسنجی | وضعیت اجرا | نتیجه |
| :---: | :--- | :--- | :---: | :---: |
| **۱** | توازن نحوی SQL، بلوک‌های `$$`، پرانتزها، تراکنش `BEGIN/COMMIT` و دامنهٔ دقیق ۹ جدول در فایل مایگریشن و فایل تست SQL | **Static SQL Source Check** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۲** | ترتیب توپولوژیک کلیدهای خارجی و محدودیت‌های یکتایی ترکیبی `(tenant_id, id)` و `(tenant_id, role_id)` | **Static SQL Source Check** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۳** | محافظت نوعی (`CASE WHEN jsonb_typeof ...`) پیش از `jsonb_each` و `jsonb_array_elements` و پیمایش ایمن اسکالرها، اشیاء خالی، آرایه‌های تودرتو و آرایه‌های ترکیبی (یافتهٔ A) | **Static SQL Check + Simulated Logic Test** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۴** | الزام وجود `exp` عددی معتبر (`jsonb_typeof = 'number'`)، رد `exp` مفقود/رشته‌ای/منقضی، و الزام نوع رشته‌ای برای `sub` کدر غیر UUID (یافتهٔ B) | **Static SQL Check + Simulated Logic Test** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۵** | تفکیک `service_role` از نشست‌های `authenticated`/`anon` در `is_jwt_authenticated_context()` (یافتهٔ C) | **Static SQL Check + Simulated Logic Test** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۶** | بازگرداندن `OLD` در حذف مجاز سروری `app_users` و همگام‌سازی آبشار `ON DELETE SET NULL` در `prevent_audit_logs_mutation()` (یافتهٔ D) | **Static SQL Check** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۷** | تطابق کامل سیاست‌های RLS جداول `tenants`, `tenant_settings`, `roles`, `role_permissions` با مجوزهای حداقل دسترسی `tenant.read` و `roles.read` (یافتهٔ E) | **Static SQL Check** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۸** | خواندن `expected_firebase_project_id()` صرفاً از `pg_catalog.pg_db_role_setting` و حذف `current_setting()` جهت جلوگیری از Session Override (یافتهٔ F) | **Static SQL Check** (`tsx --test`) | `EXECUTED LOCALLY` | **`PASS`** |
| **۹** | تایپ‌چک TypeScript (`tsc --noEmit`)، بیلد برنامه (`compile_applet`) و تست واحد `/api/health` | **Local Build & Contract Check** | `EXECUTED LOCALLY` | **`PASS`** |
| **۱۰** | اجرای زندهٔ `0001_phase0_foundation_rbac_events.sql` و ۱۲ سناریوی `0001_phase0_foundation_rls_isolation_test.sql` روی موتور دیتابیس PostgreSQL (`psql`) | **Live PostgreSQL Engine Execution** | `SPECIFIED ONLY (NOT RUN)` | **`BLOCKED`** *(No local `psql`/`postgres` binary in container; cloud DB connection prohibited)* |

---

## ۴. ریسک‌های باقی‌مانده و تصمیمات باز (Remaining Risks & Unresolved Decisions)

1. **عدم اجرای زنده روی موتور PostgreSQL در داخل کانتینر فعلی (`BLOCKED`):**
   - با وجود بررسی کامل ساختار کد SQL و شبیه‌سازی منطق توابع در TypeScript، تایید نهایی اجرای موتور PostgreSQL نیازمند اجرای دستورات زیر روی یک نمونهٔ محلی یا Staging مجاز PostgreSQL/Supabase پس از تایید کارفرما است:
     ```bash
     psql -v ON_ERROR_STOP=1 -f supabase/migrations/0001_phase0_foundation_rbac_events.sql
     psql -v ON_ERROR_STOP=1 -f supabase/tests/0001_phase0_foundation_rls_isolation_test.sql
     ```
2. **نحوهٔ پیکربندی شناسهٔ پروژهٔ Firebase در محیط‌های غیرپیش‌فرض:**
   - در صورتی که در محیط Staging یا Production از پروژهٔ Firebase متفاوتی نسبت به `'gen-lang-client-0822250250'` استفاده شود، مالک دیتابیس باید یک بار دستور سطح دیتابیس زیر را اجرا کند:
     ```sql
     ALTER DATABASE postgres SET app.expected_firebase_project_id = '<target-firebase-project-id>';
     ```

---

STOP — WAITING FOR EXPLICIT OWNER REVIEW & APPROVAL BEFORE PROCEEDING TO U0-2 OR PHASE 0B.
