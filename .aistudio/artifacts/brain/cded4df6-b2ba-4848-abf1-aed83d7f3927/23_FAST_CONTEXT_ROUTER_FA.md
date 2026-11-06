# 23 — Fast Context Router — انتقال سریع و دقیق داده به Context مدل (نسخه ۱.۱ — Batch 7)

## هدف
در هر نوبت مکالمه، به‌جای بارگذاری همه دیتای شرکت و کل تاریخچه مشتری، یک Context کوچک، تازه، مجاز و متناسب با Intent بساز. تمام داده‌ها باید در مخزن اصلی قابل جست‌وجو باشند، اما فقط داده لازم و دارای مجوز انتشار (`approval_status = 'published'`) به مدل ارسال شود.

## معماری اجرایی دومرحله‌ای (Two-Stage Router)
`Incoming Turn -> Stage A: Auth/Tenant/Scope Guard -> Stage B: Selective Concurrent Lane Fetch (Promise.allSettled) -> Evidence Pack -> Gemini -> Stage C: Deterministic Claim-to-Evidence Validator -> Stream/Voice -> Event Log`

### Stage A — Synchronous Auth, Tenant & Scope Guard
1. احراز هویت توکن Firebase و استخراج `tenant_id` معتبر از دیتابیس.
2. تشخیص سریع `intent` و `scope` (`in_scope | out_of_scope | uncertain`).
3. **قاعده Short-Circuit:** اگر `scope === 'out_of_scope'` باشد، بلافاصله پاسخ کوتاه استاندارد رد درخواست برگردانده می‌شود و **هیچ یک از مسیرهای بازیابی دیتابیس یا برداری اجرا نمی‌شوند**.
4. تنها Laneهایی که برای `intent` فعلی ضرورت دارند انتخاب و فعال می‌شوند.

### Stage B — Selective Concurrent Retrieval via `Promise.allSettled`
مسیرهای انتخاب‌شده با **`Promise.allSettled`** و `AbortController` دارای Timeout مستقل برای هر Lane اجرا می‌شوند:

#### 1) Fast Lane (Priority 0): داده ساختاریافته و قطعی (`sales_campaigns`, `source_facts`, Tools)
- موارد کاربرد: قیمت و شرایط بخشنامه‌های مجاز و کمپین‌ها، وضعیت موجودی و تحویل، مشخصات فنی ساختاریافته (`gvw_tonnes`, `gcw_tonnes`, `payload_tonnes`)، آدرس و تلفن شعب، ساعات کاری، وضعیت تیکت/سفارش و وضعیت رضایت ضبط مکالمه.
- فیلتر اجباری پیش از بازیابی (بر اساس مدل چهاربُعدی `ADR-0012` در `Mission 002`):
  - `tenant_id = current_tenant_id`
  - `business_approval_status IN ('published', 'authorized_for_documented_price_disclosure')`
  - به همراه واکشی اجباری متادیتای:
    - `owner_authorization_evidence_json`
    - `current_offer_validity_status` (`active_verified | requires_live_revalidation | requires_current_commercial_revalidation_past_scheduled_dates | expired`)
    - `stock_verification_status` (`in_stock_verified | unverified_requires_live_check | out_of_stock`)
- **قاعده گیت اجباری Priority 0 و افشای مشروط بخشنامه‌های مجاز (`Mission 002`):**
  1. در هر Intent مرتبط با قیمت، پیش‌پرداخت، اقساط، موجودی یا تحویل، `Structured Fast Lane` گیت اجباری تولید پاسخ است.
  2. اگر رکورد بازیابی‌شده دارای `business_approval_status = 'authorized_for_documented_price_disclosure'` باشد (مانند سه بخشنامه رسمی `KAM-064`، `SAI-081` و `SHA-061`)، ایجنت **مجاز و موظف است** قیمت و شرایط چاپ‌شده در بخشنامه را همراه با تاریخ بخشنامه و تفکیک ریال/تومان به مشتری اعلام کند و **نباید** صرفاً به دلیل `current_offer_validity_status = 'requires_live_revalidation'` یا `stock_verification_status = 'unverified_requires_live_check'` از اعلام قیمت مندرج در سند خودداری نماید.
  3. در این حالت، ایجنت موظف است قیدهای اعتبار اجرایی روز و عدم تأیید خودکار موجودی را طبق وضعیت‌های `current_offer_validity_status` و `stock_verification_status` در پاسخ خود ذکر کند.

#### 2) Semantic Lane: دانش متنی (Hybrid RAG)
- موارد کاربرد: سؤالات توضیحی، آموزشی، مقایسه‌ای و راهنمای نگهداری.
- جست‌وجوی ترکیبی: PostgreSQL Full-Text Search + `pgvector` با اعمال فیلترهای `tenant_id`, `knowledge_base_id`, `document_versions.approval_status = 'published'` و تاریخ اعتبار پیش از بازگشت نتایج.
- حذف قطعات تکراری (Deduplication) و ثبت `document_id`, `version_id`, `chunk_id` و امتیاز در `ai_run_sources`.

#### 3) Customer Lane: حافظه مشتری
- فقط در صورت نیاز Intent اجرا می‌شود: خلاصه کوتاه مشتری، مکالمه/تیکت مرتبط اخیر و Facts تأییدشده (`customer_confirmed` یا `staff_verified`).
- رکوردهای `ai_inferred` هرگز به‌عنوان واقعیت قطعی به مدل تزریق نمی‌شوند.
- **مدیریت شکست جزئی (`Partial Failure Rule`):** از آنجا که اجرای موازی با `Promise.allSettled` انجام می‌شود، اگر یک Lane اختیاری (مانند `Customer Lane` در یک پرسش عمومی درباره مشخصات فنی کامیون) دچار Timeout یا خطا شود، کل پاسخ متوقف نمی‌شود؛ رخداد Degraded در تله‌متری ثبت شده و پاسخ معتبر بر اساس شواهد محصول ارائه می‌گردد.

## Context Assembly & EvidencePack Contract
قبل از فراخوانی Gemini، یک `EvidencePack` ساخته می‌شود که برای هر آیتم شامل موارد زیر است:
- `evidence_id` (`fact_id` / `campaign_id` / `chunk_id`)
- `source_id`، `source_filename`، `circular_number`، `document_date` و `source_locator` (URL، شماره صفحه، ردیف جدول)
- `document_version_id` و `content_hash`
- `printed_values` (`original_amount_and_currency` و `normalized_amounts` در `IRR` و `IRT`) در برابر `derived_calculations` (با فرمول صریح)
- `unit` (`gvw_tonnes` در برابر `payload_tonnes`)
- چهار بُعد حاکمیتی (`ADR-0012`):
  1. `verification_status`
  2. `business_approval_status` + `owner_authorization_evidence`
  3. `current_offer_validity_status`
  4. `stock_verification_status`
- `last_observed_or_verified_timestamp`

## Stage C — Deterministic Claim-to-Evidence Validator (پیش از پخش صوت یا ارسال متن)
- پیش از استریم نهایی پاسخ یا پخش صوت درباره قیمت/شرایط تجاری، یک اعتبارسنج قطعی (Deterministic Validator) خروجی را بررسی می‌کند:
  1. هر عدد قیمت، پیش‌پرداخت، مبلغ چک، مانده تسهیلات، تاریخ و تناژ در متن پاسخ باید دقیقاً به یک آیتم مجاز داخل `EvidencePack` همان نوبت متصل باشد.
  2. واحد پول (`ریال` و `تومان`) باید صریح و بدون اختلاط بیان شود (`1 تومان = 10 ریال`).
  3. هنگامی که `current_offer_validity_status` برابر `requires_live_revalidation` یا `requires_current_commercial_revalidation_past_scheduled_dates` است، پاسخ باید تصریح کند که قیمت از بخشنامه مورخ مربوطه است و شرایط اجرایی روز پیش از ثبت‌نام یا پرداخت باید تأیید شود.
  4. هنگامی که `stock_verification_status = 'unverified_requires_live_check'` است، پاسخ نباید ادعای موجود بودن لحظه‌ای خودرو را مطرح کند.
  5. وزن ناخالص (`GVW` مانند ۱۹ تن در امپاور BD300) نباید به‌جای ظرفیت خالص بار (`payload`) معرفی شود.
  6. مقادیر محاسبه‌شده (`derived_calculations`) نباید با برچسب‌های حقوقی/مالی تأییدنشده (مانند «سود»، «بهره»، «کارمزد» یا «APR» در بخشنامه SAI-081) بیان شوند و ابهام ستون چک‌ها در `SHA-061` نباید به نفع یکی از دو حالت حدس زده شود.

## Cache Policy & Observability
- کلید Cache باید شامل `tenant_id + resource_id + version_id + approval_status` باشد؛ کش کردن داده‌های تجاری منقضی یا `pending_review` ممنوع است.
- ثبت متریک‌های Latency به تفکیک هر مرحله (`guard_ms`, `fast_lane_ms`, `semantic_lane_ms`, `customer_lane_ms`, `validator_ms`, `first_audio_ms`, `total_ms`) بدون لاگ کردن متن خام پیام مشتری یا صوت.
