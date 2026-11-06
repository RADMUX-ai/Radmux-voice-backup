# RADMUX AI — BATCH 7
## Commercial Facts JSON Validation, Batch 6 Reconciliation & Documentation Patches

### هدف این Batch
فایل `25_ARASB_INITIAL_COMMERCIAL_FACTS.json` اکنون به‌عنوان Seed اولیه داده‌های ساختاریافته آراسب دیزل ارائه شده است. آن را با اسناد 00 تا 24، گزارش Batch 5، گزارش Batch 6 و منابع اصلی Batch 6 که قبلاً در پروژه بارگذاری شده‌اند تطبیق بده. هدف فقط خواندن نیست: باید JSON را ممیزی و اصلاح کنی، تعارض‌ها را تعیین تکلیف کنی و نسخه نهایی مستندات را آماده کنی.

## 1) فایل‌ها و منابع الزامی
1. `25_ARASB_INITIAL_COMMERCIAL_FACTS.json` — فایل اصلی این Batch.
2. `BATCH_6_SOURCE_MATERIALS_SHA256_MANIFEST.json` — Hashهای باینری منابع اصلی و نتیجه تأیید Duplicate شایان.
3. اسناد 00 تا 24 — به‌عنوان مشخصات معماری و دانش اولیه.
4. گزارش Batch 5 و گزارش کامل Batch 6 — یافته‌های ممیزی و اصلاحات پیشنهادی.
5. منابع اصلی که در Batch 6 ارائه شدند:
   - `Kamel-064-2.pdf`
   - `Shayan-061-2 (1).pdf`
   - `Saipa-081-2.pdf`
   - بروشور شش‌صفحه‌ای آراسب (DOCX اصلی یا PDF رندرشده)
   - `START_HERE_FA.md`

اگر بعضی فایل‌های Batchهای قبلی در Workspace در دسترس نیستند، این محدودیت را دقیق اعلام کن؛ ادعا نکن که دوباره فایل را باز کرده‌ای.

## 2) اصل کار: JSON یک Seed است، نه حقیقت نهایی
- ساختار JSON، نام فیلدها، نوع داده‌ها، منابع و وضعیت‌ها را اعتبارسنجی کن.
- هر مقدار را به یک Source ID و Source Locator قابل رهگیری متصل کن.
- مقادیر محاسبه‌شده را از مقادیر چاپ‌شده در منبع جدا نگه دار.
- هیچ داده نامعلومی را حدس نزن؛ `null` یا وضعیت unresolved حفظ شود.
- نسخه اصلاح‌شده را به‌صورت فایل مستقل با نام `25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.1.json` تولید کن.
- JSON باید با Parser استاندارد معتبر باشد؛ هیچ کامنت، trailing comma یا متن خارج از JSON نداشته باشد.

## 3) بازبینی حساس اعداد و بخشنامه‌ها
### KAM-064
- قیمت بصری درج‌شده: 216,000,000,000 IRR.
- تحویل: 30 روز کاری.
- عدد 76,400,000,000 IRR یک Ghost/Hidden PDF text-layer artifact است و باید رد شود.
- مبلغ هر یک از دو مرحله پرداخت و مقدار تخفیف مشخص نیست.
- از `listed_price_irr` استفاده کن، نه `approved_price_irr`؛ تا قبل از تأیید مدیر فروش وضعیت approved نده.

### SHA-061
- ستون 2، پیش‌پرداخت تخفیف‌خورده هنگام ثبت‌نام است.
- ستون 3، مبلغ چک‌های مراحل اول تا سوم را نشان می‌دهد؛ معلوم نیست عدد درج‌شده مجموع سه چک است یا مبلغ هر چک.
- چهار مقدار down payment و چهار مقدار ستون چک را بدون تغییر حفظ کن.
- به دلیل گذشت برنامه تحویل شهریور/مهر 1405 و سررسیدهای درج‌شده، این سند نباید پیشنهاد جاری محسوب شود.
- چون تاریخ رسمی `validity_end` چاپ نشده، «عدم صلاحیت برای پیشنهاد جاری» را از «تاریخ انقضای رسمی قراردادی» جدا کن.

### SAI-081
- اعداد چهار محصول و سلول عمودی ادغام‌شده فوتون‌ها را حفظ کن.
- برای هر محصول، جمع چهار چک و اختلاف آن با اصل تسهیلات را به‌عنوان مقدار محاسبه‌شده ثبت کن.
- اختلاف محاسباتی را بدون تأیید منبع، «سود»، «کارمزد قطعی»، «APR» یا «نرخ مؤثر» نام‌گذاری نکن.
- `listed_price_irr` از `approved_price_irr` جدا باشد.
- وضعیت انتشار همچنان `pending_review` بماند تا تأیید مدیر فروش و validity window ثبت شود.

## 4) اصلاحات اجباری معماری و اسناد قبلی
موارد زیر را با اسناد مرجع تطبیق بده و برای هرکدام تصمیم نهایی مستدل ارائه کن:

1. `outbox_events` و `outbox_jobs`: نقش Event Fanout و Job Execution را جدا تعریف کن؛ تعیین کن آیا هر event باید job بسازد یا فقط eventهای منتخب. از ایجاد ارتباط ضمنی غیرقابل اثبات خودداری کن.
2. `sales_campaigns` و `source_facts`: کمپین ساختاریافته برای شرایط پرداخت چندمرحله‌ای؛ source_facts برای Factهای اتمی. `source_asset`/`document_version` و provenance باید قابل ردیابی باشند.
3. سه Lifecycle مجزا: Source Capture، Fact Verification/Approval و Commercial Campaign Publication.
4. Enumها را entity-specific کن. `verification_status` و `approval_status` را یک فیلد نکن. تنها `published` و در بازه اعتبار مجاز به Fast Context مشتری باشد.
5. Router: ابتدا Auth/Tenant/Scope Guard؛ سپس فقط Laneهای لازم اجرا شوند. در Intent قیمت/موجودی، Structured Fast Lane گیت اجباری پاسخ باشد. از `Promise.allSettled` با timeout مستقل برای Laneها استفاده کن؛ شکست Lane اختیاری نباید کل پاسخ معتبر را متوقف کند.
6. Claim-to-Evidence: برای هر قیمت/مبلغ/تاریخ/واحد/وزن، خروجی را به EvidencePack متصل کن. `visual_verified` به‌تنهایی مجوز انتشار نیست.
7. Branches: چهار مکان درج‌شده در بروشور را با سه ورودی وب‌سایت تطبیق بده؛ شعبه سوم اسلامشهر همچنان provisional بماند تا مالک تأیید کند.
8. 20 لوگوی صفحه 5 بروشور را فقط به‌عنوان «لوگوی درج‌شده در بروشور» ثبت کن؛ از آن‌ها قرارداد فعال یا عاملیت جاری استنتاج نکن.
9. Duplicate شایان: Manifest همراه فایل SHA-256 نشان می‌دهد دو نسخه محلی `Shayan-061-2 (1).pdf` و `Shayan-061-2 (2).pdf` Hash یکسان دارند. این را به‌عنوان تأیید باینری در محیط آماده‌سازی ثبت کن؛ اگر هر دو فایل در Workspace در دسترس‌اند، Hash را در آن محیط نیز تکرار کن. ادعا نکن Gemini هر دو را در Batch 6 دریافت کرده است.
10. عدد 52 + 5 را بدون بررسی مدل تکرار/نقش و وابستگی‌ها «57 جدول canonical قطعی» معرفی نکن. تعداد موجود در migrations صفر است، مگر Workspace شواهد دیگری نشان دهد. جدول‌های پیشنهادی، کاتالوگ مفهومی و جدول‌های migrationشده را جدا کن.
11. هر ادعای بیش از 90 درصد را `company_self_reported` نگه دار.
12. `GVW` و `payload` را جدا نگه دار؛ 19 تن BD300 فقط GVW است.

## 5) فایل‌هایی که باید تحویل بدهی
نسخه‌های اصلاح‌شده یا Patchهای کامل برای:
- `25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.1.json`
- `05_DATABASE_DATA_MODEL_FA.md`
- `16_KNOWLEDGE_IMPORT_TEMPLATE_FA.md`
- `20_VERCEL_SERVERLESS_BACKEND_PATTERN_FA.md`
- `21_ARASB_WEBSITE_SOURCE_CORPUS_FA.md`
- `22_UPLOADED_BUSINESS_DOCUMENTS_FA.md`
- `23_FAST_CONTEXT_ROUTER_FA.md`
- `24_WEBSITE_CRAWL_AND_INGESTION_SPEC_FA.md`
- `PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md`
- `BATCH_7_DECISION_AND_CHANGELOG_FA.md`

اگر فایل اصلی قابل ویرایش در Workspace وجود دارد، فقط همین مستندات را به‌روزرسانی کن و نسخه قبل را بدون ثبت تغییر حذف نکن. اگر امکان ویرایش فایل‌های بارگذاری‌شده را نداری، فایل‌های کامل جایگزین را به‌صورت Downloadable Artifacts تحویل بده؛ فقط خلاصه یا توصیه کلی کافی نیست.

## 6) مجوز و محدودیت اجرا
**مجاز:** بررسی فایل‌ها، اعتبارسنجی JSON، اصلاح فایل JSON، اصلاح مستندات، ساخت ADRهای پیشنهادی به‌صورت سند، ثبت Decision Log و Knowledge Register.

**غیرمجاز:**
- تغییر کد برنامه یا تنظیمات اجرایی.
- ساخت/اجرای Migration.
- اجرای Crawl زنده وب‌سایت یا ورود داده به Production.
- ایجاد حساب یا تغییر سرویس خارجی.
- Deploy یا Publish.
- فعال کردن سرویس پولی.
- نمایش هر قیمت تأییدنشده به مشتری.
- آغاز Phase 0 یا Phase 0B implementation.

## 7) گزارش نهایی مورد انتظار
A. لیست دقیق فایل‌هایی که واقعاً باز و خوانده شدند.
B. JSON validation report (syntax, required fields, IDs, types, provenance, duplicates, dates, currency).
C. جدول مقادیر اصلاح‌شده با old_value → new_value و evidence.
D. تصمیم نهایی برای 12 مورد بخش 4.
E. فهرست اسناد تغییرکرده یا فایل‌های جایگزین تولیدشده و لینک آن‌ها.
F. Project Knowledge Register v0.7.
G. تصمیم‌ها و موارد unresolved با owner/dependency/phase.
H. فهرست صریح داده‌هایی که همچنان ممنوع از customer-facing use هستند.
I. تأیید صفر تغییر در کد، Migration، Crawl زنده، Production ingestion و Deployment.

در پایان متوقف شو و منتظر مجوز صریح برای شروع Phase 0 باش. این Batch مجوز اجرای Phase 0 یا Phase 0B نیست.
