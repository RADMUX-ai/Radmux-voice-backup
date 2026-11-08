# برنامهٔ ترتیبی اجرای بسته شدن فاز ۰ و پیاده‌سازی فاز 0B (Phase 0B Implementation Sequence)

- **شناسه سند:** `RADMUX-PHASE-0B-IMPL-SEQUENCE-v1.0`
- **مأموریت مرجع:** `RADMUX — EXECUTION ENTRY 01 (Phase 0 Closure & Phase 0B Implementation Readiness)`
- **وضعیت اجرا:** `PLANNING & GATE VERIFICATION ONLY — NO CODE CHANGES EXECUTED`
- **قانون حاکم:** هیچ‌یک از گام‌های اجرایی زیر تا زمان صدور مجوز صریح کارفرما (Owner Approval) اجرا نمی‌شوند.

---

## ۱. اصول حاکم بر ترتیب اجرا (Execution Ordering Principles)

1. **عدم جهش از روی پیش‌نیازها (Zero-Skip Gate Discipline):**
   از آنجا که جداول فاز 0B (`outbox_events`, `outbox_jobs`, `idempotency_keys`) دارای کلید خارجی (`FOREIGN KEY`) به جداول پایهٔ فاز ۰ (`tenants`, `app_users`, `events`) هستند، اجرای فاز 0B بدون بستن شکاف‌های باقی‌ماندهٔ فاز ۰ (`P0-REQ-07` تا `P0-REQ-11`) از نظر فنی و امنیتی غیرممکن یا ناایمن است.
2. **تفکیک به واحدهای کوچک، مستقل و قابل‌آزمون (Small Testable Units):**
   هر واحد پیاده‌سازی دارای ورودی مشخص، فایل‌های هدف، تست‌های خودکار و معیار پذیرش (Exit Criteria) مستقل است.
3. **حفظ کامل دارایی‌های دانشی منجمد ارس خودرو دیزل:**
   در هیچ‌یک از واحدهای زیر، فایل‌های دانشی موجود (`21`, `22`, `25 v1.2`, کاتالوگ‌ها و سیاست افشای قیمت) بازنویسی یا دستکاری نمی‌شوند و عملیات فاز ۴ (Website Crawl & Quarantined Ingestion) وارد فاز 0B نمی‌شود.

---

## ۲. توالی واحدهای پیاده‌سازی (Sequential Implementation Units)

### بخش الف — بسته شدن کامل فاز ۰ (Stage 0-Closure: Auth, RBAC & Base Schema)

#### واحد `U0-1`: اسکیمای پایهٔ چندمستأجری، RBAC، لاگ ممیزی و جدول `events`
- **پیش‌نیاز:** مجوز کارفرما + دسترسی به پروژهٔ Supabase/PostgreSQL یا محیط تست اسکیمای SQL.
- **دامنهٔ کار:**
  - ایجاد اولین فایل Migration در `supabase/migrations/0001_phase0_foundation_rbac_events.sql` منطبق با `05_DATABASE_DATA_MODEL_FA.md` (§2.1 و §2.6):
    - جداول `tenants`, `tenant_settings`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`
    - فعال‌سازی `ENABLE ROW LEVEL SECURITY` و `FORCE ROW LEVEL SECURITY` روی تمام جداول tenant-scoped
    - تعریف توابع کمکی Context و سیاست‌های RLS مبتنی بر `tenant_id` و عضویت فعال در `memberships`
    - ایجاد Seed پایهٔ سیستم برای نقش‌های استاندارد (`tenant_owner`, `tenant_admin`, `support_agent`, `sales_agent`, `ai_supervisor`, `viewer`) و مستأجر اولیهٔ `arasb-diesel` (بدون هیچ‌گونه Seed قیمت یا کاتالوگ فاز ۴).
- **فایل‌های هدف:**
  - `supabase/migrations/0001_phase0_foundation_rbac_events.sql`
  - `src/server/db/types.ts` (تعاریف TypeScript منطبق با جداول پایه)
- **تست‌های الزامی:**
  - تست صحت نحو و محدودیت‌های اسکیما (کلیدهای یکتا، Foreign Keyها و ایندکس‌های ترکیبی `tenant_id`)
  - تست ایزولاسیون RLS بین دو مستأجر فرضی (`Tenant A` و `Tenant B`).

#### واحد `U0-2`: ماژول سروری اعتبارسنجی Firebase ID Token و Context چندمستأجری + RBAC
- **پیش‌نیاز:** تکمیل `U0-1` و نصب بسته‌های مجاز سرور در صورت تایید کارفرما (`firebase-admin`، `@supabase/supabase-js` یا درایور Postgres).
- **دامنهٔ کار:**
  - پیاده‌سازی تایید توکن Firebase در سمت سرور (`src/server/auth/verifyFirebaseToken.ts`) با پشتیبانی از حالت تست/Mock تزریق‌پذیر (Dependency Injection) برای تست‌های واحد بدون وابستگی به شبکهٔ خارجی.
  - پیاده‌سازی بارگذاری پروفایل کاربر (`app_users`) و عضویت فعال مستأجر (`memberships` + `roles` + `role_permissions`) در `src/server/auth/tenantContext.ts`.
  - پیاده‌سازی گارد مجوزها (`requireTenantPermission`) و ثبت خودکار رویدادهای امنیتی در `audit_logs`.
- **فایل‌های هدف:**
  - `src/server/auth/verifyFirebaseToken.ts`
  - `src/server/auth/tenantContext.ts`
  - `src/server/rbac/guard.ts`
  - `src/server/audit/auditLogger.ts`
- **تست‌های الزامی:**
  - رد درخواست فاقد توکن یا دارای توکن منقضی/نامعتبر (`401 Unauthorized`)
  - رد دسترسی کاربر معتبر به مستأجری که در آن عضویت فعال ندارد (`403 Forbidden`)
  - رد عملیات در صورت نداشتن Permission لازم در نقش کاربر (`403 Forbidden`)
  - ثبت رکورد در `audit_logs` با `correlation_id`.

---

### بخش ب — پیاده‌سازی فاز 0B (Stage 0B: Serverless Backend Reliability)

#### واحد `U0B-1`: اسکیمای دیتابیس فاز 0B (چهار جدول استاندارد `B7-01`)
- **پیش‌نیاز:** تکمیل `U0-1`.
- **دامنهٔ کار:**
  - ایجاد Migration دوم در `supabase/migrations/0002_phase0b_reliability_primitives.sql` منطبق با `PHASE_0B_ARCHITECTURE_CONTRACT_v1.0.md`:
    1. `outbox_events` (انتشار رویدادهای دامنه از `events`)
    2. `outbox_jobs` (صف کارهای پس‌زمینهٔ مبتنی بر Lease با وضعیت‌های `pending | leased | completed | retry_scheduled | dead_letter`)
    3. `cron_leases` (قفل توزیع‌شدهٔ Cron بر اساس `job_name`)
    4. `idempotency_keys` (کلیدهای عدم تکرار به ازای `(tenant_id, idempotency_key)`)
  - اعمال کامل RLS (`ENABLE` + `FORCE`) با مسدودسازی دسترسی مستقیم کلاینت مرورگر.
- **فایل‌های هدف:**
  - `supabase/migrations/0002_phase0b_reliability_primitives.sql`
  - `src/server/reliability/types.ts`
- **تست‌های الزامی:**
  - تست محدودیت‌های `CHECK` روی ستون `status` در هر سه جدول وضعیت‌دار
  - تست یکتایی `(tenant_id, idempotency_key)` در `outbox_jobs` و `idempotency_keys`
  - تست یکتایی `(tenant_id, event_id, destination)` در `outbox_events`.

#### واحد `U0B-2`: سرویس Idempotency و ثبت اتمی Domain Event + Outbox
- **پیش‌نیاز:** تکمیل `U0B-1`.
- **دامنهٔ کار:**
  - پیاده‌سازی ماژول `src/server/reliability/idempotency.ts`:
    - محاسبهٔ `request_hash` متعارف با SHA-256
    - مدیریت چرخهٔ `in_progress` -> `completed` / `failed`
    - بازگرداندن پاسخ ذخیره‌شده در صورت تکرار درخواست یکسان و بازگرداندن `409 Conflict` در صورت مغایرت `request_hash` یا اجرای همزمان.
  - پیاده‌سازی ماژول `src/server/reliability/outboxPublisher.ts`:
    - ثبت اتمی رکورد در `events` + `outbox_events`
    - ثبت اختیاری و صریح در `outbox_jobs` صرفاً زمانی که گردش‌کار نیازمند پردازش پس‌زمینه باشد (رعایت کامل قانون `B7-01`: عدم ایجاد خودکار Job برای هر رویداد).
  - پیاده‌سازی ماژول سانسور خطاها (`src/server/reliability/redactError.ts`) برای ستون `last_error_message_redacted`.
- **فایل‌های هدف:**
  - `src/server/reliability/idempotency.ts`
  - `src/server/reliability/outboxPublisher.ts`
  - `src/server/reliability/redactError.ts`
- **تست‌های الزامی:**
  - تست Replay درخواست با کلید و بدنهٔ یکسان (اجرای تنها یک بار منطق اصلی)
  - تست رد درخواست با کلید یکسان و بدنهٔ متفاوت (`409 Conflict`)
  - تست ثبت رویداد دامنه بدون ایجاد `outbox_jobs` در حالت عادی و ایجاد `outbox_jobs` صرفاً در حالت درخواست صریح.

#### واحد `U0B-3`: مدیریت قفل توزیع‌شدهٔ Cron (`cron_leases`) و موتور پردازشگر Outbox (`FOR UPDATE SKIP LOCKED`)
- **پیش‌نیاز:** تکمیل `U0B-2`.
- **دامنهٔ کار:**
  - پیاده‌سازی ماژول `src/server/reliability/cronLeaseManager.ts`:
    - `acquireCronLease(jobName, leaseOwner, ttlSeconds)`
    - `heartbeatCronLease(jobName, leaseOwner, ttlSeconds)`
    - `releaseCronLease(jobName, leaseOwner)`
  - پیاده‌سازی ماژول `src/server/reliability/outboxWorker.ts`:
    - پاکسازی Leaseهای منقضی‌شده‌ای که به سقف `max_attempts` رسیده‌اند (`dead_letter`)
    - تصاحب دسته‌ای کارها با الگوی `FOR UPDATE SKIP LOCKED`
    - اجرای Handlerهای ثبت‌شده با رعایت بودجهٔ زمانی (`MAX_EXECUTION_BUDGET_MS = 8000`)
    - محاسبهٔ Exponential Backoff + Jitter و انتقال به `retry_scheduled` یا `dead_letter` در صورت بروز خطا.
- **فایل‌های هدف:**
  - `src/server/reliability/cronLeaseManager.ts`
  - `src/server/reliability/outboxWorker.ts`
  - `src/server/reliability/backoff.ts`
- **تست‌های الزامی:**
  - تست عدم تصاحب همزمان یک قفل Cron توسط دو Worker (`Worker B` تا زمان انقضای قفل `Worker A` رد می‌شود و پس از انقضا موفق به تصاحب می‌گردد)
  - تست عدم تصاحب همزمان یک Job توسط دو Worker موازی (`SKIP LOCKED`)
  - تست انتقال Job به `retry_scheduled` در تلاش‌های ۱ تا ۴ و انتقال به `dead_letter` در تلاش ۵ام.

#### واحد `U0B-4`: Endpoint سروری `/api/internal/cron/dispatch` و پیکربندی `vercel.json`
- **پیش‌نیاز:** تکمیل `U0B-3`.
- **دامنهٔ کار:**
  - پیاده‌سازی `api/internal/cron/dispatch.ts`:
    - بررسی متد درخواست (`GET` و `POST` مجاز؛ سایر متدها `405 Method Not Allowed`)
    - اعتبارسنجی زمان‌ثابت (`crypto.timingSafeEqual`) برای `CRON_SECRET` (`401 Unauthorized` در صورت عدم تطابق، `503 Service Unavailable` در صورت عدم تعریف متغیر در سرور)
    - تصاحب قفل `cron_leases` با نام `'outbox_dispatch'`
    - اجرای یک نوبت زمان‌محدود از `outboxWorker` و `outboxEventsDispatcher`
    - آزادسازی قفل در بلوک `finally` و بازگرداندن گزارش ساختاریافتهٔ JSON (`claimed`, `completed`, `retried`, `deadLettered`, `durationMs`).
  - به‌روزرسانی `.env.example` (صرفاً افزودن مستندات متغیرهای سرور در صورت مجوز کارفرما) و پیکربندی `vercel.json` برای Cron.
- **فایل‌های هدف:**
  - `api/internal/cron/dispatch.ts`
  - `api/internal/cron/dispatch.test.ts`
  - `vercel.json`
- **تست‌های الزامی:**
  - تست رد درخواست بدون هدر یا با توکن نامعتبر (`401`)
  - تست رد متدهای غیرمجاز مانند `DELETE` یا `PUT` (`405`)
  - تست اجرای کامل چرخهٔ Dispatch با ریپازیتوری درون‌حافظه‌ای/تستی (تصاحب قفل -> پردازش Batch -> ثبت نتیجه -> آزادسازی قفل)
  - تست برگشت امن (`200 OK` با `dispatched: false`) زمانی که قفل Cron در دست Worker دیگری است.

---

## ۳. برش عمودی قابل‌تحویل در یک روز (One-Day Delivery Vertical Slice)

در صورتی که کارفرما بخواهد در یک روز کاری به یک **برش عمودی واقعاً عملیاتی، ایمن و بدون دور زدن پیش‌نیازها** برسد، بهترین و کم‌ریسک‌ترین بستهٔ تحویلی عبارت است از:

### بستهٔ تحویل یک‌روزه (`Vertical Slice 0 + 0B Core`)
1. **اسکیمای کامل SQL (`0001` + `0002`):** شامل جداول پایهٔ فاز ۰ (`tenants`, `app_users`, `roles`, `permissions`, `role_permissions`, `memberships`, `audit_logs`, `events`) + چهار جدول فاز 0B (`outbox_events`, `outbox_jobs`, `cron_leases`, `idempotency_keys`) همراه با تمامی محدودیت‌ها و سیاست‌های RLS.
2. **هستهٔ سروری TypeScript با معماری Port/Repository:** پیاده‌سازی کامل منطق Auth/RBAC Guard + Idempotency + Cron Lease + Outbox Worker + `/api/internal/cron/dispatch` به‌گونه‌ای که هم با دیتابیس واقعی PostgreSQL/Supabase کار کند و هم دارای پیاده‌سازی دقیق In-Memory/Transactional Fake برای اجرای فوری تمامی تست‌های واحد و یکپارچگی در CI/CD بدون نیاز به افشای کلیدهای محیط پروداکشن باشد.
3. **مجموعه تست خودکار Gate 0 & Gate 0B:** پوشش ۱۰۰٪ سناریوهای پذیرش (Auth/RBAC، ایزولاسیون مستأجر، قفل Cron، پردازش Outbox، Backoff، انتقال به Dead-Letter و حفاظت Idempotency).

---

## ۴. ماتریس ریسک‌ها و کنترل‌های کاهنده (Risk Register)

| کد ریسک | شرح ریسک | سطح ریسک | کنترل مهندسی در طراحی فاز 0B |
| :--- | :--- | :---: | :--- |
| **RSK-0B-01** | اجرای همزمان دو نمونه از Cron در Vercel و پردازش مضاعف یک کار | بالا | ترکیب دولایهٔ قفل سراسری در `cron_leases` + قفل سطری `FOR UPDATE SKIP LOCKED` در `outbox_jobs` + کلید یکتای `(tenant_id, idempotency_key)` |
| **RSK-0B-02** | زمان‌بر شدن پردازش صف و کشته شدن تابع Serverless توسط Timeout پلتفرم | بالا | اعمال بودجهٔ زمانی سخت‌گیرانه (`MAX_EXECUTION_BUDGET_MS = 8000`) و `MAX_BATCH_SIZE = 10` به همراه بازیابی خودکار Leaseهای منقضی‌شده (`locked_until < now()`) |
| **RSK-0B-03** | نشت اطلاعات حساس یا توکن‌ها در ستون خطای جداول Outbox | متوسط | عبور اجباری تمامی پیام‌های خطا از تابع `redactError` پیش از ذخیره در `last_error_message_redacted` |
| **RSK-0B-04** | مسدود شدن کل صف به دلیل یک کار خراب (Poison Pill / Infinite Retry Loop) | بالا | افزایش اتمی `attempts` در لحظهٔ Claim و انتقال قطعی به وضعیت `dead_letter` به محض رسیدن به `max_attempts` |
| **RSK-0B-05** | افشای `CRON_SECRET` یا آسیب‌پذیری Timing Attack در Endpoint داخلی Cron | متوسط | خواندن صرفاً از `process.env.CRON_SECRET` و مقایسهٔ زمان‌ثابت با `crypto.timingSafeEqual` |
| **RSK-0B-06** | آلودگی فاز 0B با منطق خزش وب‌سایت یا واردسازی کاتالوگ (فاز ۴) | متوسط | تفکیک صریح مرز فازها در قرارداد معماری و حفظ دارایی‌های دانشی ارس خودرو دیزل به‌عنوان ورودی‌های منجمد (Frozen Assets) |
