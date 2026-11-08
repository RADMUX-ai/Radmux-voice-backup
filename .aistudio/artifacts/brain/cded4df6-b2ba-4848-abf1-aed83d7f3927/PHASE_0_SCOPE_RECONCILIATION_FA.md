# گزارش تطبیق دامنه فاز ۰ و حل تعارض اسناد مرجع (`PHASE_0_SCOPE_RECONCILIATION_FA.md`)

- **پروژه:** `RADMUX AI Support & Sales OS × ARASB DIESEL`
- **مأموریت:** `RADMUX — EXECUTION ENTRY 01 (Phase 0 Closure & Phase 0B Implementation Readiness)`
- **زمان اجرا (UTC):** `2026-11-08T15:35:00Z`
- **وضعیت فعلی گیت فاز ۰:** `PARTIAL` (بدون اعلام `PASS` بدون شواهد اجرایی کامل)
- **وضعیت اجرایی این مأموریت:** `READ-ONLY RECONCILIATION & ARCHITECTURE CONTRACT DESIGN` (بدون تغییر کد، وابستگی، دیتابیس یا منابع ابری)

---

## ۱. خلاصه مدیریتی و هدف تطبیق (Executive Summary)

این سند وضعیت واقعی مخزن کد (`/app/applet`) را با اسناد مرجع منجمدشده پروژه (`18_PHASE_OPERATOR_PROMPTS_FA.md` نسخه ۱.۱، `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md`، `BATCH_7_DECISION_AND_CHANGELOG_FA.md`، اسناد `05`، `19`، `20` و بسته اجرایی `RADMUX_PHASE0_SINGLE_FILE_KIT_FA_v2.1.md`) مقایسه و تطبیق می‌دهد.

بررسی شواهد واقعی فایل‌های مخزن نشان می‌دهد که یک **تعارض ساختاری در تعریف مرز فاز ۰ و فاز ۱** میان دو دسته از اسناد مرجع پروژه وجود داشته است:
1. **تعریف اول (`PHASE_0_EXECUTION_PROMPT_FA_v2.0.md` در بسته `RADMUX_PHASE0_SINGLE_FILE_KIT_FA_v2.1.md` و سند `11_ROADMAP_AND_PHASES_FA.md`):**
   - فاز ۰ را صرفاً **«Discovery & Vercel-Compatible Foundation»** (پوسته پایه فارسی RTL + تابع سرورلس `GET /api/health` + مستندات وضعیت/تصمیمات) تعریف کرده و صراحتاً دستور داده بود که *«Firebase Authentication، Firebase Admin، Supabase Third-party Auth، RBAC، Tenant Membership، Base Domain Schema، RLS، Migration و Identity Bootstrap متعلق به Phase 1 هستند و در Phase 0 پیاده‌سازی نشوند.»*
2. **تعریف دوم (`18_PHASE_OPERATOR_PROMPTS_FA.md` نسخه ۱.۱ تکمیل‌شده در Mission 003):**
   - در نقشه راه ۱۲ مرحله‌ای (`Phase 0`, `Phase 0B`, `Phase 1`..`Phase 10`)، **فاز ۰ (`Phase 0 — Foundation, Auth, RBAC & Base Schema`)** را شامل اسکلت فرانت‌اند/API، احراز هویت Firebase + `firebase-admin`، جداول پایه Supabase (`tenants`, `app_users`/`user_profiles`, `memberships`/`tenant_memberships`, `audit_logs`) با RLS کامل، و تست‌های واحد/یکپارچگی ایزولاسیون مستأجر و RBAC تعریف کرده است تا **`Phase 0B`** بتواند بر پایه آن، جداول تراکنشی Outbox، قفل Cron و Idempotency را پیاده‌سازی کند و **`Phase 1`** به چت متنی مشتری (`conversations`/`messages`) اختصاص یابد.

**نتیجه بررسی مخزن واقعی:**
مخزن فعلی در مأموریت‌های قبلی دقیقاً بر اساس **تعریف اول (`PHASE_0_EXECUTION_PROMPT_FA_v2.0.md`)** پیاده‌سازی شده است؛ بنابراین بخش **Foundation (پوسته RTL + `/api/health` + جداسازی متغیرهای محیطی + مستندات حاکمیتی)** به صورت کامل پیاده‌سازی و تست شده است (`PASS` محلی)، اما بخش **Auth, RBAC & Base Supabase Schema** هنوز در مخزن کد پیاده‌سازی نشده است (`NOT IMPLEMENTED`).

---

## ۲. فهرست تعارض‌های شناسایی‌شده میان اسناد مرجع و راه‌حل ایمن پیشنهادی (Document Conflicts & Safe Resolutions)

مطابق بند ۱ دستور مأموریت (*«When documents conflict, do not silently choose, overwrite, or invent a resolution. Identify the conflict, its sources, and the safest proposed resolution»*)، کلیه تعارض‌های شناسایی‌شده در جدول زیر ثبت شده‌اند:

| کد تعارض | موضوع تعارض | منبع الف (Source A) | منبع ب (Source B) | وضعیت واقعی در مخزن (`Actual Repo State`) | ایمن‌ترین راه‌حل پیشنهادی (`Safest Proposed Resolution`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CONF-ARCH-01`** | **مرز دامنه `Phase 0` و `Phase 1`** | `18_PHASE_OPERATOR_PROMPTS_FA.md` (v1.1، خطوط ۱۵ و ۳۰–۴۶):<br>`Phase 0` = Foundation + Firebase Auth + `firebase-admin` + Supabase Base Schema + RLS + RBAC.<br>`Phase 0B` = Outbox + Cron Leases + Idempotency.<br>`Phase 1` = Customer Text Chat (`conversations`/`messages`). | `11_ROADMAP_AND_PHASES_FA.md` (خطوط ۸۱۱–۸۱۶) و `PHASE_0_EXECUTION_PROMPT_FA_v2.0.md` (خطوط ۵۴–۶۵) و `ADR-P0-003`:<br>`Phase 0` = Discovery + RTL Shell + `/api/health` ONLY.<br>`Phase 1` = Firebase Auth + Supabase Third-Party Auth + Tenancy + RBAC + RLS. | مخزن طبق **منبع ب** اجرا شده است: پوسته RTL و `/api/health` کامل است؛ اما هیچ کد یا پکیج Firebase Auth/Admin یا Supabase یا فایل SQL در `supabase/migrations/` وجود ندارد. | **همگام‌سازی با نقشه راه ۱۲ مرحله‌ای `18_PHASE_OPERATOR_PROMPTS_FA.md` (v1.1) در قالب بسته تکمیلی `Phase 0 Closure (Stage 0-Auth & Base Schema)` پیش از اجرای `Phase 0B`:**<br>زیرا جداول `Phase 0B` (`outbox_events`, `outbox_jobs`, `idempotency_keys`) دارای کلید خارجی `tenant_id REFERENCES tenants(id)` و نیازمند توابع کمکی RLS هستند و نمی‌توانند بدون جداول پایه `tenants`, `app_users`, `memberships`, `events` به صورت ایمن در دیتابیس ایجاد شوند. |
| **`CONF-ARCH-02`** | **نام جداول هویت و عضویت مستأجر در فاز ۰** | `18_PHASE_OPERATOR_PROMPTS_FA.md` (خط ۳۷):<br>نام جداول پایه فاز ۰ را `tenants, user_profiles, tenant_memberships, audit_logs` ذکر کرده است. | `05_DATABASE_DATA_MODEL_FA.md` (§2.1 خطوط ۲۴–۳۰)، `00_PROJECT_CONTEXT_FA.md` (§7)، `02_ARCHITECTURE_FA.md` (§5)، `20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` (§3)، `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md` (ردیف ۳) و `ADR-0001`/`ADR-0005`:<br>نام جداول رسمی را `tenants`, `tenant_settings`, `app_users(id UUID, firebase_uid TEXT UNIQUE)`, `roles`, `permissions`, `role_permissions`, `memberships` و `audit_logs` تعیین کرده‌اند. | هنوز هیچ جدولی در `supabase/migrations/` ایجاد نشده است (`0 tables`). | **استفاده از نام‌های استاندارد و مصوب سند `05`، `20` و `ADR-0001` (`tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`):**<br>زیرا کل معماری پل ارتباطی Firebase UID (`auth.jwt()->>'sub'`) به `app_users.firebase_uid` و جدول `memberships` در `ADR-0001`، `ADR-0005` و سند `05` بر این نام‌ها قفل شده است. در صورت نیاز، می‌توان دو View فقط-خواندنی (`user_profiles` و `tenant_memberships`) برای سازگاری نام‌گذاری ایجاد کرد. |
| **`CONF-ARCH-03`** | **تفکیک `outbox_events` و `outbox_jobs` در فاز 0B** | `18_PHASE_OPERATOR_PROMPTS_FA.md` (خطوط ۵۷–۶۰):<br>در پرامپت فاز 0B تنها ۳ جدول (`outbox_events`, `cron_leases`, `idempotency_keys`) را نام برده و وضعیت‌های اجرای Job (`pending, processing, completed, dead_letter, retry_count`) را داخل `outbox_events` قرار داده است. | `BATCH_7_DECISION_AND_CHANGELOG_FA.md` (تصمیم `B7-01`)، `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md` (ردیف ۵)، `05_DATABASE_DATA_MODEL_FA.md` (§2.6 و §2B.1) و `20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` (§5):<br>مسئولیت `outbox_events` (انتشار رویداد دامنه `events` برای Fanout پروجکشن‌ها) را از `outbox_jobs` (صف اجرای کارهای پس‌زمینه زمان‌بر با قفل `locked_until`, `locked_by` و `FOR UPDATE SKIP LOCKED`) کاملاً تفکیک کرده و ادغام آن‌ها را ممنوع کرده‌اند. | هنوز هیچ‌یک از این جداول در کد یا دیتابیس ایجاد نشده است. | **پیاده‌سازی هر ۴ جدول متمایز در فاز 0B (`outbox_events`, `outbox_jobs`, `cron_leases`, `idempotency_keys`) طبق تصمیم `B7-01` و سند `20`:**<br>عدم ادغام `outbox_events` و `outbox_jobs` و عدم ایجاد تریگر خودکار برای تبدیل هر رویداد به Job. قرارداد اصلاح‌شده دقیق در `PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md` تدوین شده است. |
| **`CONF-ARCH-04`** | **جایگاه خزش وب‌سایت و Ingestion اسناد (`Phase 0B` در برابر `Phase 4`)** | سرصفحه قدیمی در `24_WEBSITE_CRAWL_AND_INGESTION_SPEC_FA.md` (خطوط ۳–۵):<br>عبارت *«مأموریت اجباری عامل توسعه در Phase 0B: جمع‌آوری محتوای عمومی وب‌سایت آراسب دیزل»* و اشاره در `START_HERE_FA.md` (خط ۱۰۲۲). | `18_PHASE_OPERATOR_PROMPTS_FA.md` (v1.1، خطوط ۱۶، ۲۰، ۵۰–۷۳ و ۱۱۸–۱۲۶) و بندهای ۴ و ۵ دستور مأموریت جاری (`EXECUTION ENTRY 01`):<br>فاز `0B` صرفاً به پایداری بک‌اند سرورلس (Outbox, Cron Leases, Idempotency, Retry) محدود است و پایپ‌لاین خزش و Ingestion وب‌سایت/اسناد متعلق به **`Phase 4`** است. همچنین دارایی‌های دانش آراسب دیزل (`Mission 001–003`) منجمد (`Frozen Inputs`) هستند. | خروجی‌های استخراج دانش آراسب دیزل در `/.aistudio/artifacts/brain/...` منجمد و دارای مانیفست SHA-256 هستند و هیچ کد خزش یا Ingestion در فاز ۰/0B وجود ندارد. | **حفظ کامل انجماد دانش آراسب دیزل و نگه داشتن پایپ‌لاین Ingestion در `Phase 4`:**<br>در فاز 0B صرفاً زیرساخت عمومی صف `outbox_jobs`، قفل `cron_leases` و `idempotency_keys` ساخته می‌شود و هیچ‌گونه خزش مجدد وب‌سایت، استخراج مجدد PDF یا Seed کردن قیمت‌های تجاری انجام نمی‌شود. |
| **`CONF-ARCH-05`** | **وضعیت دیتابیس ابری Firestore ایجادشده توسط ابزار AI Studio در برابر `ADR-0002`** | متادیتای محیط AI Studio و `/firebase-applet-config.json` (ایجادشده در Stage 2 به درخواست مالک):<br>ابزار `fax.ProvisionFirebase` هنگام اتصال پروژه Firebase `gen-lang-client-0822250250` یک دیتابیس ابری Firestore (`ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927`) نیز در پروژه ابری ایجاد کرده است. | `00_PROJECT_CONTEXT_FA.md` (§3 و §4)، `02_ARCHITECTURE_FA.md` (§3)، `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md` (ردیف ۲) و تصمیمات `ADR-0002`, `ADR-0004`, `ADR-P0-004`:<br>استفاده از Firestore به عنوان دیتابیس محصول اکیداً ممنوع است و **Supabase PostgreSQL** تنها منبع حقیقت داده‌های دامنه است. | در کد مخزن (`src/**`, `api/**`) **صفر (`0`)** ایمپورت یا استفاده از Firestore وجود دارد و طبق `ADR-P0-004` وضعیت چهارگانه تفکیک شده است. | **حفظ ممنوعیت کامل استفاده از Firestore در کد محصول (`ADR-0002` و `ADR-P0-004`):**<br>عدم حذف یا دستکاری منابع ابری از داخل کانتینر، عدم ایمپورت `firebase/firestore` در کد برنامه، و استفاده انحصاری از **Supabase PostgreSQL** برای تمامی جداول فاز ۰ و فاز 0B. |

---

## ۳. بازرسی جامع وضعیت فعلی مخزن بر اساس شواهد واقعی (Mandatory Repository Inspection Evidence)

بازرسی مستقیم فایل‌های مخزن و اجرای دستورات غیرمخرب در تاریخ `2026-11-08T15:33:25Z` نتایج زیر را به اثبات رساند:

### ۳.۱ وضعیت فرانت‌اند و API فعلی
- **فرانت‌اند (`index.html`, `src/main.tsx`, `src/index.css`, `src/App.tsx`):**
  - برنامه React `^19.0.1` + TypeScript `^7.0.2` + Vite `^8.3.0` + Tailwind CSS v4 (`@tailwindcss/vite` `^4.3.3`) با جهت پایه راست‌به‌چپ (`<html lang="fa" dir="rtl">`) و ایزولاسیون دوجانبه (`<bdi dir="ltr">` / `<code dir="ltr">`).
  - کامپوننت `src/App.tsx` (۳۴۶ خط) صرفاً پوسته پایه فاز ۰، بررسی زنده `GET /api/health`، و جدول صادقانه مرزبندی معماری فاز ۰ را نمایش می‌دهد (بدون KPI جعلی، بدون فرم ورود نمایشی و بدون نشت نام متغیرهای محرمانه در باندل کلاینت).
- **تابع سرورلس سلامت (`api/health.ts`, `api/health.test.ts`, `vite.config.ts`):**
  - مسیر `GET /api/health` یک تابع Node.js بدون حالت (Stateless) مطابق استاندارد Vercel است که در درخواست `GET` کد `200 OK` با بدنه JSON (`{"ok":true,"service":"radmux-support-os","status":"healthy","phase":"phase-0","scope":"liveness-only","version":"0.0.0","timestamp":"..."}`) و در متدهای غیرمجاز (`POST`, `PUT`, `DELETE`, `PATCH`) کد `405 Method Not Allowed` با هدر `Allow: GET` برمی‌گرداند.
  - پلاگین محلی `radmuxLocalApiHealthPlugin` در `vite.config.ts` تضمین می‌کند که در سرور توسعه و پیش‌نمایش Vite، مسیر `/api/health` به جای بازگشت HTML صفحه SPA، مستقیماً به هندلر `api/health.ts` هدایت شود.

### ۳.۲ وضعیت پیاده‌سازی و پیکربندی Firebase Auth
- **پیکربندی موجود:** فایل `/firebase-applet-config.json` (۵۶۴ بایت، هش `77e576013c50b1efa4aee913d9a37be95d372a70ea48d1fd7140954a2729ada8`) حاوی شناسه‌های پروژه `gen-lang-client-0822250250` (`appId`, `apiKey`, `authDomain`, `oAuthClientId`) در ریشه پروژه موجود است.
- **کد و پکیج‌ها:** پکیج‌های `firebase` و `firebase-admin` هنوز در `package.json` نصب نشده‌اند؛ پوشه `server/auth/` و مسیرهای `/api/v1/identity/bootstrap` و `/api/v1/identity/me` هنوز ایجاد نشده‌اند (`NOT IMPLEMENTED`).
- **وضعیت کنسول ابری:** فعال بودن Sign-In Providers (ایمیل/رمز عبور و گوگل) و دامنه‌های مجاز در کنسول Firebase پروژه `gen-lang-client-0822250250` از داخل کانتینر قابل رویت نیست (`NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`).

### ۳.۳ وضعیت یکپارچه‌سازی کلاینت و سرور Supabase
- پکیج `@supabase/supabase-js` هنوز در `package.json` نصب نشده است.
- فایل‌های `src/lib/supabase/client.ts`، `server/supabase/user-client.ts` و `server/supabase/admin-client.ts` هنوز وجود ندارند (`NOT IMPLEMENTED`).
- متغیرهای محیطی `VITE_SUPABASE_URL`، `VITE_SUPABASE_PUBLISHABLE_KEY`، `SUPABASE_URL` و `SUPABASE_SERVICE_ROLE_KEY` در `.env.example` مستند و کامنت شده‌اند و هنوز پروژه Supabase به محیط متصل نگردیده است (`BLOCKED ON EXTERNAL SUPABASE PROJECT & CREDENTIALS`).

### ۳.۴ وضعیت `supabase/migrations/`، اسکیمای دیتابیس، RLS و نگاشت هویت مستأجر
- دایرکتوری `supabase/` و `supabase/migrations/` در مخزن وجود ندارد (`supabase_exists= False`).
- تعداد جداول ایجادشده یا مستقرشده در دیتابیس: **`0` جدول**.
- توابع کمکی RLS (`public.is_expected_firebase_project()`, `public.current_app_user_id()`, `public.has_tenant_role()`) و سیاست‌های RLS مبتنی بر `auth.jwt()->>'sub'` هنوز ایجاد نشده‌اند (`NOT IMPLEMENTED`).

### ۳.۵ وضعیت متغیرهای محیطی (`.env.example` و `ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md`)
- فایل `.env.example` (۷۶ خط، هش `6cdca9c39f48af6462b755028a04a29e3e258a8c9f7932ceae343bb89b6ce85b`) تمام متغیرهای کلاینت (`VITE_FIREBASE_*`, `VITE_SUPABASE_*`, `VITE_APP_CHECK_SITE_KEY`) و متغیرهای محرمانه سرور (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, `GEMINI_TEXT_MODEL`, `GEMINI_EMBEDDING_MODEL`, `CRON_SECRET`, `JOB_SIGNING_SECRET`, `SESSION_ENCRYPTION_KEY`, `APP_BASE_URL`) را با تفکیک دقیق امنیتی مستند کرده است.
- هیچ کلید محرمانه سروری دارای پیشوند `VITE_` نیست و اسکن باندل تولیدی (`dist/assets/*.js`) عدم وجود هرگونه شناسه کلید محرمانه در باندل مرورگر را تأیید کرده است (`PASS`).

### ۳.۶ شواهد اجرایی بیلد، تایپ‌چک، تست و وضعیت استقرار (`2026-11-08T15:33:25Z`)
| بررسی | دستور اجراشده | کد خروج | نتیجه واقعی |
| :--- | :--- | :---: | :--- |
| تایپ‌چک TypeScript (`lint`) | `npm run lint` (`tsc --noEmit`) | `0` | **PASS** (بدون خطا) |
| تست واحد و قرارداد `/api/health` | `./node_modules/.bin/tsx api/health.test.ts` | `0` | **PASS** (`all 5 contract & security test groups passed`) |
| تست زنده HTTP `GET /api/health` | `curl -i -s http://localhost:3000/api/health` | `0` | **PASS** (`HTTP/1.1 200 OK`, JSON, `Cache-Control: no-store...`) |
| تست زنده HTTP `POST /api/health` | `curl -i -s -X POST http://localhost:3000/api/health` | `0` | **PASS** (`HTTP/1.1 405 Method Not Allowed`, `Allow: GET`, JSON) |
| استقرار پیش‌نمایش Vercel | — | N/A | **NOT RUN** (عدم اتصال پروژه خارجی Vercel در کانتینر) |

### ۳.۷ وضعیت حاکمیت `package.json` و `bun.lock` (`ADR-P0-006`)
- **`package.json`:** بدون تغییر (`1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e`).
- **Canonical `bun.lock` (`ADR-P0-006`):** هش مصوب مالک `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` به صورت بایت‌به‌بایت داخل `/RADMUX_PHASE0_FINAL_AUDIT.zip` محفوظ و تأیید شده است (هش تاریخی `2026-11-04`: `b68bdcc6120e10afbd142154b5232245d50cb05419612c990889364255d8be83`).

---

## ۴. نقشه راه پیشنهادی برای بستن کامل `Gate 0` و ورود ایمن به `Phase 0B`

برای اینکه پروژه بدون دور زدن هیچ پیش‌نیاز امنیتی یا معماری از وضعیت فعلی به `Gate 0 PASS` و سپس `Gate 0B PASS` برسد، ترتیب منطقی زیر پیشنهاد می‌شود:

1. **گام الف — تکمیل شکاف‌های کدی و اسکیمای پایه `Phase 0` (همگام با `18_PHASE_OPERATOR_PROMPTS_FA.md` نسخه ۱.۱):**
   - ایجاد مایگریشن پایه `supabase/migrations/0001_phase0_foundation_identity_rbac_audit.sql` شامل جداول `tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events` به همراه توابع کمکی RLS (`public.is_expected_firebase_project()`, `public.current_app_user_id()`, `public.has_tenant_permission()`) و سیاست‌های RLS مبتنی بر `auth.jwt()->>'sub'`.
   - پیاده‌سازی ماژول‌های سرور-ساید تایید توکن Firebase (`server/auth/`)، کلاینت‌های Supabase (`server/supabase/`), اندپوینت `/api/v1/identity/bootstrap` و `/api/v1/identity/me`، و تست‌های واحد/یکپارچگی ایزولاسیون مستأجر و RBAC.
2. **گام ب — اجرای `Phase 0B` (`Serverless Backend Reliability` طبق قرارداد اصلاح‌شده `PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md`):**
   - ایجاد مایگریشن `supabase/migrations/0002_phase0b_outbox_cron_leases_idempotency.sql` شامل هر ۴ جدول زیرساختی متمایز:
     1. `outbox_events` (انتشار رویدادهای دامنه — Event Fanout)
     2. `outbox_jobs` (اجرای کارهای پس‌زمینه زمان‌بر با قفل — Durable Leased Job Execution)
     3. `cron_leases` (قفل توزیع‌شده اجرای Cron — Distributed Execution Leases)
     4. `idempotency_keys` (حفاظت در برابر تکرار درخواست — Duplicate-Request Protection)
   - پیاده‌سازی سرویس‌های سرور-ساید Outbox، مدیریت قفل Cron، میان‌افزار Idempotency، اندپوینت محافظت‌شده `/api/internal/cron/dispatch` (با بررسی زمان‌ثابت `CRON_SECRET`) و تست‌های واحد کامل همزمانی، Backoff و Dead-Letter.
3. **گام ج — اقدامات بیرونی مالک پروژه برای بسته شدن نهایی Gate 0 / Gate 0B در محیط ابری:**
   - تأیید فعال بودن Email/Password و Google Sign-In در کنسول Firebase (`gen-lang-client-0822250250`).
   - ایجاد/اتصال پروژه Supabase، فعال‌سازی Third-Party Auth برای پروژه Firebase `gen-lang-client-0822250250`، و تأمین متغیرهای محیطی برای اجرای مایگریشن‌ها و تست‌های زنده دیتابیس.
   - اتصال مخزن Git به Vercel (با `bun install --frozen-lockfile`) برای اجرای `Remote Vercel Preview Deployment`.

---

STOP — WAIT FOR EXPLICIT OWNER APPROVAL BEFORE MODIFYING ANY CODE OR CREATING MIGRATIONS.
