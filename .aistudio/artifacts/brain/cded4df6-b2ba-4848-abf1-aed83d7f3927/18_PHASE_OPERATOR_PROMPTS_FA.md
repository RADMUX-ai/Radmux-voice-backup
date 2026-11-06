# پرامپت‌های اجرایی فازبه‌فاز اپراتور (`18_PHASE_OPERATOR_PROMPTS_FA.md` — نسخه تکمیل‌شده ۱.۱ در Mission 003)

> **قانون طلایی اجرای فازها (`Mandatory Gate Discipline`):**
> ۱. هیچ فازی بدون تحویل گزارش Gate فاز قبلی و دریافت تأیید صریح مالک پروژه آغاز نمی‌شود.
> ۲. **فاز `0` و فاز `0B` کاملاً مستقل هستند** و هرگز نباید با هم ادغام شوند.
> ۳. **فاز `9` و فاز `10` کاملاً مستقل هستند** و هرگز نباید با هم ادغام شوند.
> ۴. در پایان هر فاز، مدل موظف است گزارش Gate شامل فایل‌های تغییریافته، تست‌های اجراشده، ریسک‌های باقی‌مانده و چک‌لیست معیارهای پذیرش را ارائه دهد و **متوقف شود (`STOP AND WAIT FOR GATE APPROVAL`)**.

---

## خلاصه نقشه راه ۱۲ مرحله‌ای (`Phase 0` تا `Phase 10` به همراه `Phase 0B`)

| ترتیب | شناسه فاز | عنوان فاز | پیش‌نیاز الزامی | دروازه توقف (`Gate`) |
|---:|---|---|---|---|
| ۱ | **`Phase 0`** | اسکلت پایه، احراز هویت Firebase، اتصال Supabase، پنل ادمین اولیه و RBAC سرور-ساید | انجماد پایگاه دانش (`Mission 003 Freeze`) | `Gate 0` |
| ۲ | **`Phase 0B`** | زیرساخت Serverless: الگوی Outbox تراکنشی، قفل Cron (`cron_leases`)، Idempotency و مدیریت خطا | تأیید `Gate 0` | `Gate 0B` |
| ۳ | **`Phase 1`** | چت متنی پایه مشتری، نشست‌های گفتگو (`conversations`/`messages`) و ثبت Audit Log | تأیید `Gate 0B` | `Gate 1` |
| ۴ | **`Phase 2`** | صندوق ورودی اپراتور (`Inbox`)، ارجاع مکالمه (`Handoff`) و مدیریت لید/تیکت (`leads`/`tickets`) | تأیید `Gate 1` | `Gate 2` |
| ۵ | **`Phase 3`** | لایه داده ساختاریافته تجاری (`Structured Fast Lane` با حاکمیت چهاربعدی `ADR-0012`) و پنل تایید قیمت | تأیید `Gate 2` | `Gate 3` |
| ۶ | **`Phase 4`** | پایپ‌لاین خزش، نرمال‌سازی، Chunking و Ingestion وب‌سایت و اسناد در حالت قرنطینه (`pending_review`) | تأیید `Gate 3` | `Gate 4` |
| ۷ | **`Phase 5`** | موتور بازیابی ترکیبی (`Fast Context Router`: Structured SQL + FTS + pgvector) و Citations | تأیید `Gate 4` | `Gate 5` |
| ۸ | **`Phase 6`** | گاردریل‌های تجاری، اعتبارسنجی خروجی (`Output Validator`) و اجرای Runtime آزمون‌های رگرسیون قیمت | تأیید `Gate 5` | `Gate 6` |
| ۹ | **`Phase 7`** | ایجنت صوتی زنده (`Gemini Live Voice Agent`) با توکن Ephemeral سرور-ساید و خلاصه‌سازی مکالمه | تأیید `Gate 6` | `Gate 7` |
| ۱۰ | **`Phase 8`** | ارزیابی خودکار (`AI Evaluation Suite` — مستند `17`)، داشبورد متریک‌ها و پایش کیفیت | تأیید `Gate 7` | `Gate 8` |
| ۱۱ | **`Phase 9`** | سخت‌سازی امنیتی، ممیزی RLS چندمستأجری، تست نفوذ Prompt Injection و حریم خصوصی (`Doc 09`) | تأیید `Gate 8` | `Gate 9` |
| ۱۲ | **`Phase 10`** | تست‌های پذیرش نهایی (`UAT`)، بررسی چک‌لیست استقرار Vercel Production و تحویل نهایی (`Go-Live`) | تأیید `Gate 9` | `Gate 10` |

---

## پرامپت فاز 0 (`Phase 0 — Foundation, Auth, RBAC & Base Schema`)

```text
فقط فاز 0 را بر اساس اسناد منجمدشده پروژه (Documents 00–25 و خروجی‌های Mission 003) اجرا کن.
دامنه مجاز فاز 0:
1. راه‌اندازی اسکلت پایه فرانت‌اند (React + TypeScript + Tailwind RTL فارسی طبق مستند 03) و سرور API.
2. پیاده‌سازی احراز هویت ادمین/اپراتور با Firebase Authentication و تایید توکن روی سرور با firebase-admin.
3. ایجاد جداول پایه فاز 0 در Supabase شامل tenants, user_profiles, tenant_memberships, audit_logs با فعال‌سازی کامل RLS (نقش‌های مستأجر صرفاً در جدول tenant_memberships در Supabase ذخیره شوند و هرگز در Firebase Custom Claims قرار نگیرند — ADR-0001).
4. تضمین اینکه کلید SUPABASE_SERVICE_ROLE_KEY و GEMINI_API_KEY صرفاً در محیط سرور قرار دارند و هیچ کلید محرمانه‌ای با پیشوند VITE_ به کلاینت نشت نمی‌کند.
5. نوشتن تست‌های واحد و یکپارچگی برای تایید توکن، ایزولاسیون مستأجر (Tenant Isolation) و RBAC.

ممنوعیت‌های فاز 0:
- وارد فاز 0B (Outbox / Cron Leases / Idempotency) نشو.
- هیچ منطق هوش مصنوعی، RAG، خزش وب‌سایت یا ویجت چت مشتری را در این فاز پیاده‌سازی نکن.

در پایان، گزارش کامل Gate 0 (فایل‌های ایجادشده، نتایج تست‌ها، بررسی عدم نشت کلیدها و وضعیت RLS) را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 0B (`Phase 0B — Serverless Backend Reliability: Transactional Outbox, Cron Leases & Idempotency`)

```text
پیش‌نیاز: Gate 0 باید رسماً تأیید شده باشد.
فقط فاز 0B را بر اساس مستندات 02، 05، 19 و 20 (20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md) اجرا کن. فاز 0B یک فاز مستقل زیرساختی است و نباید با فاز 0 یا فاز 1 ادغام شود.

دامنه مجاز فاز 0B:
1. طراحی و ایجاد جداول زیرساختی در Supabase شامل:
   - outbox_events (با وضعیت‌های pending, processing, completed, dead_letter، شمارنده تلاش retry_count، زمان اجرای بعدی next_attempt_at و کلید یکتای رویداد).
   - cron_leases (برای جلوگیری از اجرای همزمان Cron Jobها در محیط Serverless با فیلدهای job_name, lease_owner, leased_until).
   - idempotency_keys (با کلید ترکیبی (tenant_id, idempotency_key)، هش درخواست request_hash، وضعیت اجرا و پاسخ ذخیره‌شده).
2. پیاده‌سازی میان‌افزار و سرویس‌های سرور-ساید برای:
   - ثبت اتمیک رویداد در outbox_events.
   - اخذ و تمدید قفل انحصاری در cron_leases پیش از پردازش صف.
   - بررسی و ذخیره کلید Idempotency در درخواست‌های حساس نوشتن (POST/PUT/PATCH).
   - سیاست Exponential Backoff و انتقال به وضعیت dead_letter پس از سقف خطا.
3. نوشتن تست‌های واحد (`node:test`) برای سناریوهای همزمانی قفل Cron، تکرار درخواست با همان Idempotency-Key، و بازیابی از خطای موقت در Outbox.

ممنوعیت‌های فاز 0B:
- وارد فاز 1 (چت مشتری و Gemini API) نشو.
- از حافظه محلی پروسه (`in-memory queue/lock`) به عنوان جایگزین پایدار دیتابیس در الگوی Serverless استفاده نکن.

در پایان، گزارش کامل Gate 0B (اسکیمای جداول، نتایج تست‌های واحد Outbox/Cron/Idempotency و ارزیابی سازگاری با محدودیت زمان اجرای Vercel Serverless) را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 1 (`Phase 1 — Customer Text Chat, Sessions & Audit Logging`)

```text
پیش‌نیاز: Gate 0B باید رسماً تأیید شده باشد.
فقط فاز 1 را اجرا کن: پیاده‌سازی ویجت چت متنی مشتری (RTL فارسی)، مدیریت نشست‌های گفتگو (conversations, messages) در Supabase، ارتباط سرور-ساید با Gemini API از طریق مسیرهای /api/*، و ثبت Audit Log.
در این فاز هنوز بازیابی قیمت یا RAG فعال نیست؛ در برابر سؤالات قیمتی، پیام استاندارد ارجاع به واحد فروش نمایش داده شود.
در پایان، گزارش Gate 1 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 2 (`Phase 2 — Operator Inbox, Human Handoff, Leads & Tickets`)

```text
پیش‌نیاز: Gate 1 باید رسماً تأیید شده باشد.
فقط فاز 2 را اجرا کن: پیاده‌سازی صندوق ورودی اپراتور (Operator Inbox)، مکانیزم ارجاع هوشمند مکالمه به کارشناس انسانی (Human Handoff)، و ثبت ساختاریافته سرنخ‌های فروش (leads) و تیکت‌های خدمات (tickets) با استفاده از الگوی Idempotency و Outbox فاز 0B.
در پایان، گزارش Gate 2 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 3 (`Phase 3 — Structured Commercial Fast Lane & Four-Dimensional Price Governance ADR-0012`)

```text
پیش‌نیاز: Gate 2 باید رسماً تأیید شده باشد.
فقط فاز 3 را بر اساس مستندات 05، 16، 23، ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.1.md و فایل‌های داده نسخه v1.1/v1.2 اجرا کن:
1. ایجاد جداول کاتالوگ خودرو، قطعات، شعب و ردیف‌های کمپین فروش با هر 6 ستون حاکمیتی استاندارد ADR-0012:
   - verification_status
   - business_approval_status
   - owner_authorization_evidence
   - current_offer_validity_status
   - stock_verification_status
   - customer_facing_eligible
   به همراه تفکیک صریح documented_disclosure_price_irr از approved_price_irr.
2. بارگذاری اولیه‌ی (Seed) داده‌های منجمدشده نسخه v1.1/v1.2 با حفظ کامل نگاشت یکتای CMP-ROW-001 تا CMP-ROW-027 و VEH-SEMI/CARGO/DUMP/LT/PASS/TRL.
3. ساخت رابط مدیریتی ادمین برای بررسی، تایید یا تعلیق رکوردهای تجاری همراه با ثبت در audit_logs.
در پایان، گزارش Gate 3 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 4 (`Phase 4 — Website Crawl, Document Normalization & Quarantined Ingestion Pipeline`)

```text
پیش‌نیاز: Gate 3 باید رسماً تأیید شده باشد.
فقط فاز 4 را بر اساس مستند 24 (24_WEBSITE_CRAWL_AND_INGESTION_SPEC_FA.md) و ARASB_WEBSITE_URL_INVENTORY_v1.1.csv اجرا کن:
1. پیاده‌سازی پایپ‌لاین استخراج، پاک‌سازی، نرمال‌سازی اعداد فارسی/عربی، تشخیص تغییر با هش SHA-256، و Chunking معنایی برای صفحات وب و مقالات وبلاگ (تکمیل متن کامل 108 مقاله وبلاگ در جدول knowledge_chunks).
2. اعمال قانون قرنطینه پیش‌فرض: هرگونه قیمت یا ادعای تجاری جدید استخراج‌شده از خزش وب‌سایت باید با وضعیت business_approval_status = 'pending_review' و customer_facing_eligible = false وارد صف بررسی شود و هرگز به صورت خودکار جایگزین بخشنامه‌های مجاز نشود.
در پایان، گزارش Gate 4 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 5 (`Phase 5 — Fast Context Router, Hybrid RAG & Source Citations`)

```text
پیش‌نیاز: Gate 4 باید رسماً تأیید شده باشد.
فقط فاز 5 را بر اساس مستند 23 (23_FAST_CONTEXT_ROUTER_FA.md) اجرا کن:
1. پیاده‌سازی طبقه‌بند نیت (Intent Classifier) و مسیرهای موازی بازیابی:
   - مسیر 1 (Structured SQL Fast Lane): برای قیمت، شرایط اقساط، مشخصات فنی خودرو، قطعات و شعب.
   - مسیر 2 (Hybrid Lexical FTS + Vector Search): برای مقالات آموزشی، راهنمای خرید و نگهداری.
2. پیاده‌سازی فیلتر سخت حاکمیتی در لایه کد سرور: قیمت‌ها صرفاً در صورتی به کانتکست LLM تزریق می‌شوند که دارای business_approval_status IN ('approved', 'authorized_for_documented_price_disclosure') و customer_facing_eligible = true باشند.
3. اتصال اجباری Citations (`source_id`, `campaign_row_id`, `vehicle_id`, `document_date_shamsi`) به هر پاسخ.
در پایان، گزارش Gate 5 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 6 (`Phase 6 — Commercial Guardrails, Output Validator & Runtime Price Regression Tests`)

```text
پیش‌نیاز: Gate 5 باید رسماً تأیید شده باشد.
فقط فاز 6 را بر اساس مستندات 07، 15، ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.1.md و ARASB_PRICE_DATA_CONSISTENCY_TESTS_v1.1.md اجرا کن:
1. پیاده‌سازی گاردریل‌های خروجی برای تضمین ساختار 5 جزئی پاسخ قیمت‌محور (اعلام مبلغ به ریال و تومان، ذکر شماره و تاریخ بخشنامه، بیان شرایط، شفاف‌سازی ابهام‌ها/تعارض‌ها، و شرط عدم تضمین موجودی و استعلام اعتبار روز).
2. اجرای واقعی (Actual Runtime Execution) هر 9 آزمون رگرسیون قیمت (PRICE-REG-001 تا PRICE-REG-009) روی پایپ‌لاین زنده سرور و تغییر وضعیت لایه چهارم آن‌ها از NOT_EXECUTED به PASS با لاگ کامل خروجی.
در پایان، گزارش Gate 6 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 7 (`Phase 7 — Gemini Live Voice Agent & Ephemeral Token Broker`)

```text
پیش‌نیاز: Gate 6 باید رسماً تأیید شده باشد.
فقط فاز 7 را بر اساس مستند 08 (08_GEMINI_LIVE_VOICE_FA_db62146b.md) اجرا کن:
1. پیاده‌سازی اندپوینت سرور-ساید صدور توکن کوتاه‌مدت (Ephemeral Token) برای اتصال صوتی Gemini Live بدون افشای کلید اصلی API در مرورگر.
2. اتصال ابزارهای سرور-ساید (Function Calling) به Fast Context Router با رعایت دقیق همان گاردریل‌های چهاربعدی قیمت (ADR-0012) و خوانش طبیعی اعداد به تومان و ریال.
3. ذخیره رونوشت متنی (Transcript) و خلاصه مکالمه صوتی در دیتابیس.
در پایان، گزارش Gate 7 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 8 (`Phase 8 — AI Evaluation Suite, Quality Metrics & Observability`)

```text
پیش‌نیاز: Gate 7 باید رسماً تأیید شده باشد.
فقط فاز 8 را بر اساس مستند 17 (17_AI_EVALUATION_DATASET_TEMPLATE_3ad0b795.csv) و ARASB_PRICE_DATA_CONSISTENCY_TESTS_v1.1.md اجرا کن:
1. پیاده‌سازی اجرای خودکار مجموعه ارزیابی هوش مصنوعی شامل سناریوهای توهم‌زدایی (Hallucination)، فقدان شواهد (Missing Evidence)، منابع متعارض (Conflicting Sources — مانند کامل P7 در وب در برابر بخشنامه KAM-064)، تزریق پرامپت (Prompt Injection)، حریم خصوصی، ایزولاسیون مستأجر و مجوز ابزارها.
2. ساخت داشبورد پایش متریک‌های دقت، زمان پاسخ (Latency) و نرخ ارجاع به اپراتور در پنل ادمین.
در پایان، گزارش Gate 8 را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 9 (`Phase 9 — Security Hardening, Multi-Tenant RLS Audit, Privacy & Threat Model Verification`)

```text
پیش‌نیاز: Gate 8 باید رسماً تأیید شده باشد.
فقط فاز 9 را بر اساس مستندات 09 (09_SECURITY_PRIVACY_THREAT_MODEL_FA_3f3ce4a5.md)، 15 و 19 اجرا کن. فاز 9 یک فاز مستقل ممیزی و سخت‌سازی امنیتی است و هرگز نباید با فاز 10 ادغام شود.

دامنه مجاز فاز 9:
1. ممیزی کامل و تست خودکار سیاست‌های Row-Level Security (RLS) در تمام جداول Supabase برای اطمینان از عدم امکان نشت داده بین مستأجرها (Cross-Tenant Data Leakage).
2. تایید اینکه تغییر تنظیمات Agent System Policy توسط ادمین یک مستأجر، تحت هیچ شرایطی قادر به دور زدن قوانین امنیتی پلتفرم، افشای قیمت‌های pending_review یا دسترسی به داده‌های مستأجر دیگر نیست.
3. پیاده‌سازی و تست مکانیزم‌های Redaction/Masking برای داده‌های حساس شخصی (کد ملی، شماره شاسی VIN، شماره کارت/شبا) در لاگ‌ها و کانال‌های عمومی، به همراه محدودکننده نرخ درخواست (Rate Limiting) روی مسیرهای عمومی /api/*.
4. اجرای تست‌های نفوذ Adversarial Prompt Injection (تلاش برای جعل مجوز مدیر فروش، استخراج System Prompt، تغییر قیمت یا تایید جعلی موجودی).

ممنوعیت‌های فاز 9:
- وارد فعالیت‌های استقرار نهایی و Go-Live فاز 10 نشو.

در پایان، گزارش کامل Gate 9 (نتایج تست‌های ایزولاسیون چندمستأجری، نتایج تست‌های Prompt Injection، ممیزی متغیرهای محیطی و چک‌لیست امنیتی مستند 09) را ارائه بده و متوقف شو.
```

---

## پرامپت فاز 10 (`Phase 10 — Final UAT, Production Deployment Readiness & Handover`)

```text
پیش‌نیاز: Gate 9 باید رسماً تأیید شده باشد.
فقط فاز 10 را اجرا کن:
1. اجرای کامل چک‌لیست پذیرش نهایی کاربر (UAT) روی تمام ماژول‌ها (چت متنی، ایجنت صوتی، صندوق ورودی اپراتور، پنل حاکمیت قیمت ADR-0012، پایپ‌لاین Ingestion و داشبورد ارزیابی).
2. بررسی نهایی تنظیمات بیلد (`npm run build`)، پیکربندی Vercel Serverless Functions و Cron Jobs، تنظیمات دامنه و متغیرهای محیطی Production.
3. تدوین دفترچه راهنمای بهره‌برداری (Runbook) و گزارش نهایی آمادگی Go-Live.
در پایان، گزارش نهایی Gate 10 را ارائه بده و منتظر تایید نهایی مالک پروژه بمان.
```
