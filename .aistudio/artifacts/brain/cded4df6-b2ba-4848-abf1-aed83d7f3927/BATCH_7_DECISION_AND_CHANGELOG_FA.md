# BATCH 7 — DECISION LOG & DOCUMENTATION CHANGELOG

تاریخ: `2026-11-03`  
وضعیت: ممیزی و یکپارچه‌سازی اسناد (بدون تغییر در کد برنامه، دیتابیس، سرویس‌های خارجی یا استقرار)

---

## 1. تصمیم‌های نهایی معماری و داده (۱۲ تصمیم الزامی بخش ۴ دستورالعمل Batch 7)

### تصمیم B7-01: تفکیک `outbox_events` و `outbox_jobs`
- **مبنای تصمیم:** جدول `outbox_events` در سند `05` برای انتشار رویدادهای دامنه (`Event Fanout`) به پروجکشن‌های تحلیلی/گراف است، در حالی که `outbox_jobs` در سند `20` برای اجرای کارهای سنگین پس‌زمینه (`Job Execution`) با مکانیزم قفل‌گذاری (`locked_until`, `locked_by` و `FOR UPDATE SKIP LOCKED`) توسط Vercel Cron طراحی شده است.
- **قانون نهایی:** هر رویداد دامنه (`events`) الزاماً یک Job پس‌زمینه نمی‌سازد. تنها Use Caseهایی که صریحاً نیازمند پردازش غیرهمگام زمان‌بر هستند (مانند استخراج سند، خلاصه‌سازی مکالمه، بازسازی گراف) رکورد در `outbox_jobs` (با فیلد اختیاری `triggering_event_id`) ثبت می‌کنند. هیچ ارتباط ضمنی یا تریگر خودکار اثبات‌نشده‌ای بین تمام رویدادها و `outbox_jobs` فرض نمی‌شود.

### تصمیم B7-02: تفکیک `sales_campaigns` و `source_facts`
- **قانون نهایی:** شرایط فروش چندمرحله‌ای، پیش‌پرداخت‌ها و چک‌های اقساطی در جدول ساختاریافته `sales_campaigns` ذخیره می‌شوند و فکت‌های اتمی (مشخصات فنی، آدرس شعب، ساعات کاری، ادعاهای مستند) در `source_facts` قرار می‌گیرند. هر دو جدول باید از طریق `source_id`, `document_version_id` / `source_asset_id` و `source_locator` به منبع اصلی قابل ردیابی باشند.

### تصمیم B7-03: تفکیک سه چرخه حیات (Three Decoupled Lifecycles)
- **قانون نهایی:** چرخه‌های حیات زیر کاملاً مستقل‌اند:
  1. `Source Capture Lifecycle` (`source_pages.crawl_status`, `source_assets.extraction_status`)
  2. `Fact Verification & Approval Lifecycle` (`source_facts.verification_status` + `approval_status`)
  3. `Commercial Campaign Publication Lifecycle` (`sales_campaigns.verification_status` + `approval_status` + `current_offer_eligibility_status`)

### تصمیم B7-04: تفکیک `verification_status` از `approval_status` و Enumهای اختصاصی هر موجودیت
- **قانون نهایی:** در هیچ جدولی وضعیت صحت استخراج (`verification_status`) با وضعیت مجوز انتشار (`approval_status`) در یک ستون ترکیب نمی‌شود. تنها رکوردهای دارای `approval_status == 'published'` در بازه اعتبار مجاز به ورود به Context مشتری هستند.

### تصمیم B7-05: مسیریاب دومرحله‌ای (`Fast Context Router`)، `Promise.allSettled` و گیت Priority 0
- **قانون نهایی:** ابتدا `Auth/Tenant/Scope Guard` اجرا می‌شود (سؤالات `out_of_scope` بدون اجرای هیچ کوئری دیتابیس/RAG رد می‌شوند). سپس فقط Laneهای موردنیاز با `Promise.allSettled` و Timeout مستقل اجرا می‌شوند. در سؤالات قیمت/موجودی/شرایط فروش، `Structured Fast Lane` گیت اجباری (`Priority 0`) است و شکست آن به `abstain`/`handoff` منجر می‌شود؛ اما شکست یک Lane اختیاری (مانند حافظه اپیزودیک مشتری در سؤال مشخصات فنی) پاسخ معتبر محصول را متوقف نمی‌کند.

### تصمیم B7-06: اعتبارسنجی قطعی ادعا به شاهد (`Claim-to-Evidence Validation`)
- **قانون نهایی:** پیش از ارسال متن یا پخش صوت، تمام مقادیر عددی، قیمت، واحد پول (`ریال`)، تاریخ و نوع وزن (`GVW` در برابر `payload`) با `EvidencePack` همان نوبت تطبیق داده می‌شوند. وضعیت `visually_verified` به‌تنهایی مجوز انتشار به مشتری نیست.

### تصمیم B7-07: تطبیق ۴ شعبه بروشور با ۳ شعبه وب‌سایت
- **قانون نهایی:** شعب تهران (`BR-TEH-01`)، اسلامشهر ده‌عباس (`BR-ESL-01`) و بندرعباس (`BR-BND-01`) بین منابع تطبیق داده شدند (در وضعیت `pending_review`). شعبه سوم درج‌شده در صفحه ۶ بروشور (`BR-ESL-02-PROVISIONAL` — «اسلامشهر بعد از میدان نماز، نرسیده به شهرک کامیونداران») تک‌منبعی است و با وضعیت `customer_facing_use = 'blocked_pending_owner_confirmation'` مسدود می‌ماند تا مالک کسب‌وکار وضعیت آن را مشخص کند.

### تصمیم B7-08: ماهیت ۲۰ لوگوی صفحه ۵ بروشور
- **قانون نهایی:** هر ۲۰ لوگو صرفاً با معناشناسی `logo_displayed_in_company_brochure` ثبت می‌شوند و هیچ‌گونه استنتاجی مبنی بر «قرارداد عاملیت فعال»، «موجودی محصول» یا «نمایندگی انحصاری» از آن‌ها مجاز نیست.

### تصمیم B7-09: مدیریت فایل تکراری شایان دیزل و تأیید SHA-256
- **قانون نهایی:** بر اساس `BATCH_6_SOURCE_MATERIALS_SHA256_MANIFEST.json`، دو فایل `Shayan-061-2 (1).pdf` و `Shayan-061-2 (2).pdf` در محیط آماده‌سازی دارای هش باینری یکسان (`3e6e164457c2f473dc8a6ed8218ed24230761e70b43374e0be0d3d1ffa20b380`) هستند و فایل اول در Workspace نیز با اجرای `sha256sum` دقیقاً همین هش را تولید کرد (فایل دوم در Batch 6 به Workspace ارسال نشده بود). در خط لوله Ingestion، الگوریتم `SHA-256` پیش از ایجاد رکورد اجرا شده و نام فایل‌های تکراری در `source_file_aliases_json` ثبت می‌گردد.

### تصمیم B7-10: تفکیک کاتالوگ مفهومی ۵۲ جدول، ۵ جدول پیشنهادی و ۰ جدول Migrationشده
- **قانون نهایی:** عدد `52 + 5` تا پیش از بررسی وابستگی‌ها و تصویب ADR به‌عنوان «۵۷ جدول نهایی قطعی» معرفی نمی‌شود. وضعیت جداول به سه دسته تفکیک می‌شود: (الف) ۵۲ جدول کاتالوگ مفهومی در سند `05`، (ب) ۵ جدول پیشنهادی در اسناد `20`، `22` و `24`، و (ج) **۰ جدول اجراشده در `supabase/migrations/`** در وضعیت فعلی Workspace.

### تصمیم B7-11: قاعده ادعای «بیش از ۹۰ درصد تولیدکنندگان»
- **قانون نهایی:** این ادعا با `claim_type = 'company_self_reported'` و `independently_audited = false` نگهداری می‌شود و در صورت تأیید انتشار، فقط با انتساب صریح به بروشور معرفی شرکت قابل بیان است.

### تصمیم B7-12: تفکیک `gvw_tonnes`، `gcw_tonnes` و `payload_tonnes`
- **قانون نهایی:** در کامیون باری امپاور `BD300`، عدد ۱۹ تن صرفاً `gvw_tonnes = 19` (وزن ناخالص مجاز) است و `payload_tonnes` برابر `null` ثبت می‌شود.

---

## 2. جدول تغییرات اعمال‌شده در `25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.1.json`

| مسیر فیلد در JSON | مقدار قبلی (`v1.0.0-draft`) | مقدار جدید (`v1.1.0-draft`) | مدرک / دلیل اصلاح |
|---|---|---|---|
| `schema_version` / `file_name` | `"1.0.0-draft"` / `"25_ARASB_INITIAL_COMMERCIAL_FACTS.json"` | `"1.1.0-draft"` / `"25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.1.json"` | الزام بخش ۲ دستورالعمل Batch 7 برای نسخه‌گذاری مستقل. |
| `sources[1]` (`SRC-BROCHURE-ARASB-6P`) | فاقد هش فایل PDF رندرشده در Workspace | افزودن `"visual_review_artifact_sha256": "35c3d8095e6ad03cabfca59bceacfc950ea7cb2b07cde699d34259e3e69b0916"` | ثبت دقیق هش باینری فایل رندرشده ۶ صفحه‌ای موجود در Workspace در کنار هش DOCX از Manifest. |
| `sources[2..4]` (`SRC-KAM-064`, `SRC-SHA-061`, `SRC-SAI-081`) | `"locally_computed_from_available_original_binary"` | افزودن `workspace_file_name` و تأیید دوگانه در Manifest و Workspace (`sha256sum`) | تطبیق ۱۰۰٪ هش‌های باینری محاسبه‌شده در Workspace با `BATCH_6_SOURCE_MATERIALS_SHA256_MANIFEST.json`. |
| `organization` | فاقد `source_refs` و `verification_status` در سطح کل شیء | افزودن `source_refs` (صفحات ۱ تا ۳ بروشور و `/about/`) و `verification_status: "visually_verified_in_brochure"` | الزام اتصال تمام فکت‌ها به `source_id` و `source_locator`. |
| `branches[*]` | ناهماهنگی نوع فیلد تلفن (`phones` آرایه در تهران و `phone` رشته در سایر شعب) | یکسان‌سازی با `primary_phone` + آرایه `phones` و افزودن `customer_facing_use` به هر ۴ شعبه + اصلاح locator سرصفحه بخشنامه‌ها برای `021-49266` | اعتبارسنجی یکنواختی تایپ‌ها و ردیابی دقیق محل چاپ شماره `021-49266`. |
| `contact_and_service_facts` | فاقد رکورد مستقل برای خط کوتاه `021-49266` و فاقد `source_locator` در برخی زیرفیلدها | افزودن `short_phone_listed_in_brochure_and_bulletins` (`021-49266`) و تکمیل `source_id`/`source_locator` در تمام زیربخش‌ها | پوشش کامل شماره‌های تماس مشاهده‌شده در بروشور و سرصفحه بخشنامه‌ها. |
| `product_categories[*]` | فاقد `source_locator` در ۴ دسته وب‌سایت و عدم ثبت دسته‌بندی صفحه ۴ بروشور | افزودن `source_locator` به هر ۴ دسته + افزودن `CAT-BROCHURE-PORTFOLIO` (صفحه ۴ بروشور) | الزام اتصال تمام آیتم‌ها به `source_locator` و پوشش کامل صفحه ۴ بروشور. |
| `product_specs[*]` | عدم وجود صریح فیلدهای `gvw_tonnes: null`, `gcw_tonnes: null`, `payload_tonnes: null` در همه محصولات | تصریح هر سه فیلد `gcw_tonnes`, `gvw_tonnes`, `payload_tonnes` در محصولات باری/کشنده/کامیونت | جلوگیری کامل از اختلاط GVW/GCW با ظرفیت بار خالص. |
| `brochure_partner_logos[*]` | اشیاء فقط دارای `name_fa` و `name_en` بدون `logo_index` و `source_locator` | افزودن `logo_index` (۱ تا ۲۰)، `source_id` و `source_locator` (`page: 5, row, col`) | الزام قابلیت رهگیری دقیق هر فکت به محل آن در منبع. |
| `commercial_campaigns[*]` | فاقد `source_id` و `source_locator` صریح؛ عدم تفکیک `approved_price_irr: null` از `listed_price_irr` | افزودن `source_id`, `source_locator` و `"approved_price_irr": null` در کنار `listed_price_irr` | الزام بخش ۳ دستورالعمل Batch 7 برای تفکیک قیمت چاپ‌شده از قیمت تأییدشده. |
| `CMP-SHA-061-SHAYAN.validity` | فقط متن کلی در `assessment` | تفکیک صریح `formal_contractual_expiry_status: "not_printed_on_source"` از `current_offer_eligibility_status: "ineligible_past_scheduled_delivery_and_check_dates"` | الزام بخش ۳ دستورالعمل Batch 7 برای تفکیک عدم چاپ تاریخ انقضای قراردادی از عدم صلاحیت پیشنهاد جاری. |
| `CMP-SAI-081-SAIPA` | اختلاط مقادیر محاسبه‌شده با مقادیر چاپ‌شده در سطح ردیف؛ عدم ثبت آرتیفکت متنی مخفی عنوان در OCR | انتقال مقادیر محاسباتی به `derived_calculations` همراه با `formula` و `inputs` + ثبت آرتیفکت عنوان مخفی OCR در `rejected_ocr_artifacts` | الزام بخش ۲ و ۳ دستورالعمل Batch 7 برای تفکیک مقادیر محاسبه‌شده از چاپ‌شده و رد لایه‌های مخفی PDF. |
