# قرارداد معماری و مشخصات فنی فاز 0B (Phase 0B Architecture Contract v1.0)

- **شناسه سند:** `RADMUX-PHASE-0B-ARCH-CONTRACT-v1.0`
- **مأموریت مرجع:** `RADMUX — EXECUTION ENTRY 01 (Phase 0 Closure & Phase 0B Implementation Readiness)`
- **وضعیت سند:** `READY FOR OWNER APPROVAL (NO CODE OR MIGRATION EXECUTED)`
- **اسناد بالادستی مرجع:**
  1. `BATCH_7_DECISION_AND_CHANGELOG_FA.md` (تصمیم معماری `B7-01` — تفکیک الزامی چهار جدول فاز 0B)
  2. `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md` (ردیف‌های ۳ و ۵)
  3. `05_DATABASE_DATA_MODEL_FA.md` (بخش‌های ۲.۱، ۲.۶ و ۲B.1)
  4. `20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` (بخش‌های ۳ تا ۷)
  5. `18_PHASE_OPERATOR_PROMPTS_FA.md` (نسخه v1.1 — بخش Phase 0B)
  6. `DECISIONS.md` (`ADR-0001` تا `ADR-0005`)

---

## ۱. رفع تعارض و همگام‌سازی مشخصات فاز 0B (Contract Reconciliation)

### ۱.۱. تعارض شناسایی‌شده در `18_PHASE_OPERATOR_PROMPTS_FA.md`
در متن پرامپت اپراتوری فاز 0B در فایل `18_PHASE_OPERATOR_PROMPTS_FA.md` (خطوط ۵۷ تا ۶۰):
- تنها از سه جدول `outbox_events`، `cron_leases` و `idempotency_keys` نام برده شده است؛
- وضعیت‌های مربوط به صف اجرای Job (`pending`, `processing`, `completed`, `failed`, `dead_letter`) به‌صورت خلاصه به `outbox_events` نسبت داده شده و جدول `outbox_jobs` از قلم افتاده است.

### ۱.۲. حکم معماری مرجع (`B7-01` + اسناد `05` و `20`)
بر اساس تصمیم رسمی و منجمدشدهٔ `B7-01` در `BATCH_7_DECISION_AND_CHANGELOG_FA.md` و مشخصات دقیق `05_DATABASE_DATA_MODEL_FA.md` (§2.6 و §2B.1) و `20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md` (§5):
1. **چهار جدول مجزا و اجباری در فاز 0B وجود دارد:**
   - `outbox_events`: برای انتشار قابل‌اطمینان رویدادهای دامنه (Domain Event Fanout) از جدول `events` به مقاصد داخلی/خارجی.
   - `outbox_jobs`: برای صف اجرای کارهای پس‌زمینهٔ مبتنی بر Lease (Durable Leased Background Jobs) با قفل همزمانی `FOR UPDATE SKIP LOCKED`.
   - `cron_leases`: برای قفل توزیع‌شدهٔ زمان‌بند (Distributed Cron Mutual Exclusion) جهت جلوگیری از اجرای همزمان یک Cron در چند نمونهٔ Vercel Serverless.
   - `idempotency_keys`: برای حفاظت در برابر تکرار درخواست‌های HTTP و عملیات حساس (Duplicate-Request & Replay Protection).
2. **قانون طلایی تفکیک (`B7-01` Strict Invariant):**
   > **هر رویداد دامنه (`events` / `outbox_events`) الزاماً یک کار پس‌زمینه (`outbox_jobs`) ایجاد نمی‌کند.** تنها گردش‌کارهای غیرهمگام صریح (Explicit Asynchronous Workflows) رکورد در `outbox_jobs` ثبت می‌کنند. ادغام این دو جدول تحت هر شرایطی ممنوع است.

---

## ۲. پیش‌نیازهای الزامی بسته شدن فاز ۰ قبل از اجرای فاز 0B (Phase 0 Prerequisite Tables)

از آنجا که جداول فاز 0B دارای کلید خارجی (`FOREIGN KEY`) به جداول پایهٔ فاز ۰ هستند، پیش از اجرای Migration فاز 0B، باید جداول پایهٔ فاز ۰ مطابق `05_DATABASE_DATA_MODEL_FA.md` (§2.1 و §2.6) ایجاد شده باشند:
1. `tenants (id UUID PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, default_locale TEXT NOT NULL DEFAULT 'fa-IR', timezone TEXT NOT NULL DEFAULT 'Asia/Tehran', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`
2. `tenant_settings (tenant_id UUID PRIMARY KEY REFERENCES tenants(id), ...)`
3. `app_users (id UUID PRIMARY KEY, firebase_uid TEXT UNIQUE NOT NULL, email TEXT, phone TEXT, display_name TEXT NOT NULL, avatar_url TEXT, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen_at TIMESTAMPTZ)`
4. `roles`، `permissions`، `role_permissions`، `memberships`
5. `audit_logs`
6. `events (id UUID PRIMARY KEY, tenant_id UUID NOT NULL REFERENCES tenants(id), event_type TEXT NOT NULL, aggregate_type TEXT NOT NULL, aggregate_id UUID NOT NULL, actor_type TEXT NOT NULL, actor_id UUID NULL, correlation_id UUID NOT NULL, causation_id UUID NULL, idempotency_key TEXT NOT NULL, payload_json JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(tenant_id, idempotency_key))`

---

## ۳. مشخصات دقیق اسکیمای دیتابیس فاز 0B (Canonical PostgreSQL DDL Specification)

> **توجه امنیتی و اجرایی:** کدهای SQL زیر صرفاً مشخصات قراردادی (Architecture Contract) برای مرحلهٔ بعدی هستند و در این مأموریت (`EXECUTION ENTRY 01`) هیچ فایل Migration ایجاد یا اجرا نشده است.

### ۳.۱. جدول `outbox_events` (انتشار رویدادهای دامنه — Event Fanout)

```sql
CREATE TABLE public.outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  destination TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'published', 'retry_scheduled', 'dead_letter')),
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ NULL,
  locked_by TEXT NULL,
  last_error_code TEXT NULL,
  last_error_message_redacted TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ NULL,
  CONSTRAINT uq_outbox_events_event_destination UNIQUE (tenant_id, event_id, destination)
);

CREATE INDEX idx_outbox_events_dispatch
  ON public.outbox_events (status, next_attempt_at ASC)
  WHERE status IN ('pending', 'retry_scheduled');

CREATE INDEX idx_outbox_events_tenant_created
  ON public.outbox_events (tenant_id, created_at DESC);
```

### ۳.۲. جدول `outbox_jobs` (صف کارهای پس‌زمینهٔ مبتنی بر Lease)

```sql
CREATE TABLE public.outbox_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  triggering_event_id UUID NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  job_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'leased', 'completed', 'retry_scheduled', 'dead_letter')),
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ NULL,
  locked_by TEXT NULL,
  idempotency_key TEXT NOT NULL,
  last_error_code TEXT NULL,
  last_error_message_redacted TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ NULL,
  CONSTRAINT uq_outbox_jobs_tenant_idempotency UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX idx_outbox_jobs_claimable
  ON public.outbox_jobs (available_at ASC, created_at ASC)
  WHERE status IN ('pending', 'retry_scheduled');

CREATE INDEX idx_outbox_jobs_expired_leases
  ON public.outbox_jobs (locked_until ASC)
  WHERE status = 'leased';

CREATE INDEX idx_outbox_jobs_tenant_status
  ON public.outbox_jobs (tenant_id, status, created_at DESC);
```

### ۳.۳. جدول `cron_leases` (قفل انحصاری توزیع‌شده برای Cron)

```sql
CREATE TABLE public.cron_leases (
  job_name TEXT PRIMARY KEY,
  lease_owner TEXT NOT NULL,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  leased_until TIMESTAMPTZ NOT NULL,
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT chk_cron_leases_valid_window CHECK (leased_until >= acquired_at)
);

CREATE INDEX idx_cron_leases_leased_until
  ON public.cron_leases (leased_until ASC);
```

### ۳.۴. جدول `idempotency_keys` (حفاظت در برابر تکرار درخواست و عملیات)

```sql
CREATE TABLE public.idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  actor_id UUID NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL,
  operation_name TEXT NOT NULL,
  request_method TEXT NOT NULL,
  request_path TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status_code INT NULL,
  response_body_json JSONB NULL,
  locked_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_idempotency_keys_tenant_key UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX idx_idempotency_keys_expires_at
  ON public.idempotency_keys (expires_at ASC);
```

### ۳.۵. سیاست‌های Row-Level Security (RLS) در فاز 0B
بر اساس `ADR-0001` و `05_DATABASE_DATA_MODEL_FA.md` (§3):
1. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` و `FORCE ROW LEVEL SECURITY` روی هر ۴ جدول (`outbox_events`, `outbox_jobs`, `cron_leases`, `idempotency_keys`) فعال می‌شود.
2. **دسترسی مستقیم از کلاینت مرورگر (`anon` / `authenticated`):** به طور کامل مسدود است (`DENY ALL` برای کلاینت‌ها؛ هیچ کلاینتی مجاز به خواندن یا نوشتن مستقیم روی جداول زیرساختی فاز 0B نیست).
3. **دسترسی خواندنی پنل ادمین/اپراتور (`tenant_admin` / `ops_admin`):** صرفاً از طریق APIهای سروری تاییدشده یا Policy محدود به `tenant_id = current_setting('app.current_tenant_id', true)::uuid` برای مشاهدهٔ وضعیت `dead_letter` در `outbox_events` و `outbox_jobs`. جدول `cron_leases` یک جدول سیستمی سراسری (Global System Table) است و صرفاً توسط Backend Worker قابل دسترسی است.

---

## ۴. ماشین وضعیت و قراردادهای پردازش (State Machines & Processing Contracts)

### ۴.۱. ماشین وضعیت `outbox_jobs`
1. **`pending`**: کار تازه ثبت شده و در انتظار زمان `available_at <= now()` است.
2. **`leased`**: توسط یک Worker از طریق `FOR UPDATE SKIP LOCKED` تصاحب شده است (`locked_by = <worker_id>`, `locked_until = now() + lease_duration`, `attempts = attempts + 1`).
3. **`completed`**: اجرای کار با موفقیت به پایان رسیده است (`completed_at = now()`, `locked_until = NULL`, `locked_by = NULL`).
4. **`retry_scheduled`**: اجرای کار با خطای قابل‌تلاش‌مجدد مواجه شده و `attempts < max_attempts` است (`available_at = now() + backoff_with_jitter`, `locked_until = NULL`, `locked_by = NULL`, `last_error_code`, `last_error_message_redacted`).
5. **`dead_letter`**: اجرای کار پس از رسیدن به `attempts >= max_attempts` یا خطای غیرقابل‌جبران (Non-Retryable Terminal Error) متوقف شده است (`locked_until = NULL`, `locked_by = NULL`).
6. **بازپس‌گیری Leaseهای منقضی‌شده (Stale Lease Recovery):** اگر یک Serverless Function در حین وضعیت `leased` دچار Timeout یا Crash شود و `locked_until < now()` گردد:
   - در صورتی که `attempts < max_attempts` باشد، کوئری Claim بعدی می‌تواند آن را مجدداً تصاحب کند؛
   - در صورتی که `attempts >= max_attempts` باشد، به وضعیت `dead_letter` منتقل می‌شود.

### ۴.۲. فرمول Backoff نمایی با Jitter (Exponential Backoff with Full/Bounded Jitter)
برای جلوگیری از Thundering Herd در زمان خطاهای موقت:
- پایهٔ تاخیر (`baseDelaySeconds`): `15` ثانیه
- سقف تاخیر (`maxDelaySeconds`): `1800` ثانیه (۳۰ دقیقه)
- فرمول محاسبه:
  $$\text{exponentialDelay} = \min(\text{maxDelaySeconds}, \text{baseDelaySeconds} \times 2^{\text{attempts} - 1})$$
  $$\text{jitterFactor} \in [0.8, 1.2]$$
  $$\text{nextAttemptDelaySeconds} = \lfloor \text{exponentialDelay} \times \text{jitterFactor} \rfloor$$

### ۴.۳. الگوریتم تصاحب دسته‌ای کارها (`FOR UPDATE SKIP LOCKED`)
```sql
WITH claimable AS (
  SELECT id
  FROM public.outbox_jobs
  WHERE (
    (status IN ('pending', 'retry_scheduled') AND available_at <= $1)
    OR
    (status = 'leased' AND locked_until < $1 AND attempts < max_attempts)
  )
  ORDER BY available_at ASC, created_at ASC
  LIMIT $2
  FOR UPDATE SKIP LOCKED
)
UPDATE public.outbox_jobs j
SET
  status = 'leased',
  attempts = j.attempts + 1,
  locked_by = $3,
  locked_until = $1::timestamptz + ($4 || ' seconds')::interval
FROM claimable c
WHERE j.id = c.id
RETURNING j.*;
```
- پیش از اجرای Claim، یک گام پاکسازی (`sweepExhaustedStaleLeases`) رکوردهایی را که در وضعیت `leased` مانده‌اند، `locked_until < now()` دارند و `attempts >= max_attempts` هستند، به `dead_letter` منتقل و در `audit_logs` / لاگ ساختاریافته ثبت می‌کند.

---

## ۵. قرارداد قفل توزیع‌شدهٔ Cron (`cron_leases`)

### ۵.۱. تصاحب اتمی قفل (Atomic Lease Acquisition)
```sql
INSERT INTO public.cron_leases (
  job_name,
  lease_owner,
  acquired_at,
  leased_until,
  heartbeat_at,
  metadata_json
)
VALUES ($1, $2, $3, $4, $3, $5)
ON CONFLICT (job_name) DO UPDATE
SET
  lease_owner = EXCLUDED.lease_owner,
  acquired_at = EXCLUDED.acquired_at,
  leased_until = EXCLUDED.leased_until,
  heartbeat_at = EXCLUDED.heartbeat_at,
  metadata_json = EXCLUDED.metadata_json
WHERE public.cron_leases.leased_until < $3
RETURNING *;
```
- اگر کوئری فوق رکوردی برنگرداند (`rowCount === 0`)، یعنی نمونهٔ دیگری از Cron هم‌اکنون قفل معتبر دارد؛ Endpoint باید بدون خطا وضعیت `200 OK` با بدنهٔ `{ "ok": true, "dispatched": false, "reason": "lease_held_by_another_worker" }` برگرداند تا سیستم زمان‌بند دچار خطای کاذب نشود.

### ۵.۲. تمدید ضربان (`heartbeatLease`) و آزادسازی امن (`releaseLease`)
- آزادسازی قفل در بلوک `finally` صرفاً زمانی انجام می‌شود که `lease_owner = $currentWorkerId` باشد:
```sql
UPDATE public.cron_leases
SET leased_until = $3, heartbeat_at = $3
WHERE job_name = $1 AND lease_owner = $2;
```

---

## ۶. قرارداد امنیتی و اجرایی `/api/internal/cron/dispatch`

### ۶.۱. احراز هویت `CRON_SECRET` با مقایسهٔ زمان‌ثابت (Constant-Time Verification)
1. مقدار `CRON_SECRET` صرفاً از `process.env.CRON_SECRET` در سمت سرور خوانده می‌شود (هرگز دارای پیشوند `VITE_` نیست).
2. هدر ورودی مجاز: `Authorization: Bearer <secret>` یا `x-cron-secret: <secret>`.
3. اعتبارسنجی باید با استفاده از `crypto.timingSafeEqual` روی هش SHA-256 یا بافر هم‌طول انجام شود تا در برابر حملات Timing Side-Channel مقاوم باشد:
   - اگر `CRON_SECRET` در محیط سرور تنظیم نشده باشد -> `503 Service Unavailable` (Fail-Closed).
   - اگر توکن ارسال نشده یا نامعتبر باشد -> `401 Unauthorized`.
   - اگر متد درخواست غیر از `POST` (یا `GET` در صورت فراخوانی استاندارد Vercel Cron همراه با هدر `Authorization: Bearer`) باشد -> `405 Method Not Allowed`.
     *(نکتهٔ مهم Vercel Cron: سرویس Vercel Cron در فراخوانی‌های زمان‌بندی‌شده درخواست `GET` با هدر `Authorization: Bearer <CRON_SECRET>` ارسال می‌کند، در حالی که فراخوانی دستی/تستی ممکن است `POST` باشد. بنابراین `/api/internal/cron/dispatch` باید `GET` و `POST` احراز هویت‌شده با `CRON_SECRET` را بپذیرد و سایر متدها را با `405` رد کند).*

### ۶.۲. بودجهٔ زمانی اجرا (Bounded Execution Time Budget)
در محیط Vercel Serverless، اجرای یک بارِ `/api/internal/cron/dispatch` نباید تا بی‌نهایت ادامه یابد:
- `MAX_BATCH_SIZE`: حداکثر `10` کار در هر نوبت
- `MAX_EXECUTION_BUDGET_MS`: حداکثر `8000` میلی‌ثانیه (۸ ثانیه)
- `LEASE_DURATION_SECONDS`: `30` ثانیه
- حلقهٔ پردازش پیش از شروع هر آیتم بررسی می‌کند که آیا `Date.now() - startedAtMs < MAX_EXECUTION_BUDGET_MS` برقرار است یا خیر؛ در صورت نزدیک شدن به سقف بودجهٔ زمانی، حلقه به شکل Graceful متوقف شده، قفل Cron آزاد می‌شود و مابقی صف در نوبت بعدی Cron پردازش می‌گردد.

---

## ۷. قرارداد Idempotency (`idempotency_keys`)

### ۷.۱. محاسبهٔ `request_hash`
هش SHA-256 روی رشتهٔ متعارف‌شده (Canonical JSON) شامل `(request_method, request_path, canonicalized_body)` محاسبه می‌شود.

### ۷.۲. رفتار در برابر درخواست‌های تکراری و متعارض
1. **ثبت اولیه (First Execution):** درج رکورد با `status = 'in_progress'`، `locked_until = now() + 30s`، `expires_at = now() + 24h`.
2. **تکرار با همان کلید و همان `request_hash`:**
   - اگر `status = 'completed'` و `expires_at > now()`: بازگرداندن همان `response_status_code` و `response_body_json` ذخیره‌شده به همراه هدر `X-Idempotent-Replay: true` بدون اجرای مجدد منطق دامنه.
   - اگر `status = 'in_progress'` و `locked_until > now()`: بازگرداندن `409 Conflict` با کد خطای `IDEMPOTENCY_KEY_IN_PROGRESS`.
   - اگر `status = 'failed'` یا (`status = 'in_progress'` و `locked_until <= now()`): اجازهٔ تلاش مجدد با به‌روزرسانی قفل.
3. **تکرار با همان کلید اما `request_hash` متفاوت (Payload Mismatch):**
   - بازگرداندن فوری `409 Conflict` (یا `422 Unprocessable Entity`) با کد خطای `IDEMPOTENCY_KEY_PAYLOAD_MISMATCH` و جلوگیری کامل از اجرا.

---

## ۸. سانسور اطلاعات حساس در خطاها (PII & Secret Redaction in Error Logs)

هرگونه پیام خطایی که در ستون‌های `last_error_message_redacted` در جداول `outbox_events` و `outbox_jobs` ذخیره می‌شود باید پیش از ذخیره از فیلتر Redaction عبور کند تا:
- توکن‌های `Bearer ...`، کلیدهای API، رشته‌های اتصال دیتابیس (`postgresql://...`)، شماره موبایل و کد ملی در متن خطا ماسک شوند (`[REDACTED]`).
- طول رشته به حداکثر `500` کاراکتر محدود شود.
