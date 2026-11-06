# Website Crawl & Knowledge Ingestion — آراسب دیزل

## مأموریت اجباری عامل توسعه

منبع وب‌سایت عمومی کسب‌وکار:
`https://www.arasbdiesel.com/` (canonical observed: `https://arasbdiesel.com/`)

عامل باید محتوای عمومی قابل دسترس سایت را با رعایت robots.txt، نرخ درخواست معقول و محدودیت دسترسی جمع‌آوری کند. این کار باید در محیط توسعه/اسکریپت ingestion انجام شود، نه با کپی‌کردن دستی چند صفحه در Prompt.

## Crawl procedure

1. درخواست robots.txt و sitemap index را امتحان کن.
2. اگر sitemap موجود است، همه sitemapهای page/product/post/category را parse کن.
3. اگر sitemap unavailable بود، از صفحه اصلی شروع کن و لینک‌های داخلی same-origin را BFS crawl کن.
4. صفحه‌بندی محصولات، بلاگ، فروشگاه قطعات و آرشیوها را دنبال کن.
5. صفحه محصول parent و هر variant/product detail را جداگانه ذخیره کن.
6. تصاویر دارای مشخصات، جداول تصویری، PDF و فایل‌های قابل دانلود را شناسایی کن.
7. OCR فارسی را اجرا کن و جدول را با تصویر بازبینی کن.
8. فرم‌های پشت login را دور نزن؛ فقط صفحه login و مسیر نیازمند auth را ثبت کن.
9. صفحات 404، redirect، blocked و JS-only را با status ثبت کن.
10. برای هر صفحه canonical URL، HTTP status، last-modified اگر موجود، crawl timestamp، content hash و extraction warnings ثبت کن.

## URL seed list

- `/`
- `/about/`
- `/contact/`
- `/agencies/`
- `/services/`
- `/shop/`
- `/blog/`
- `/semi-truck/empower/`
- `/truck/empower-cargo/`
- `/truck/kamel-dump/`
- `/light-truck/atra/`
- `/light-truck/force/`
- `/trailer/`

از صفحه اصلی، همه صفحات محصول منو استخراج شوند؛ صرفاً به seedها محدود نشو.

## Data model for crawled pages

`source_pages`:
- id, tenant_id, canonical_url, title, page_type
- http_status, crawl_status, captured_at, content_hash
- raw_text_path, extracted_text, language
- published_at, updated_at, last_modified
- robots_allowed, extraction_warnings, review_status

`source_facts`:
- id, tenant_id, source_page_id, fact_type, subject, predicate, value_json
- unit, currency, valid_from, valid_until
- source_locator, confidence, approval_status

`source_assets`:
- id, tenant_id, source_page_id, asset_url, storage_path, mime_type
- ocr_text, page_number, image_alt, extraction_status

## Normalization rules

- اعداد فارسی، عربی و لاتین را به canonical numeric تبدیل کن؛ رشته خام را نیز نگه دار.
- ریال و تومان هرگز بدون field مجزا و تبدیل مشخص مخلوط نشوند.
- تاریخ شمسی و میلادی هر دو نگهداری شوند و timezone/تقویم مشخص باشد.
- مدل خودرو، برند، تیپ، تناژ، کاربری، سال ساخت، موتور، قدرت، گشتاور، گیربکس، قیمت و شرایط فروش فیلدهای مستقل داشته باشند.
- قیمت از متن تبلیغاتی به‌عنوان fact قطعی استخراج نشود؛ ابتدا جدول و بخشنامه ساختاریافته را شناسایی کن.
- برای قیمت و موجودی، freshness policy تعریف کن؛ داده قدیمی از پاسخ مستقیم مشتری حذف شود.

## Publication workflow

`discovered -> crawled -> extracted -> normalized -> quality_checked -> human_review -> published`

خطا/ابهام:
`failed | blocked | needs_ocr_review | conflict | expired`

فقط `published` facts مجازند در Answer Context استفاده شوند. محتواهای فنی بلاگ می‌توانند با انتساب منبع و تاریخ به‌عنوان محتوای آموزشی retrieval شوند؛ مقالات زمان‌مند مانند اخبار مرزی باید stale detection داشته باشند.

## Crawl completion report

عامل باید گزارش کند:
- تعداد URLهای کشف‌شده
- تعداد صفحات موفق، redirect، 404، blocked، JS-only
- تعداد محصول/variant استخراج‌شده
- تعداد مقاله‌ها و قطعات استخراج‌شده
- تعداد فایل PDF/کاتالوگ و تصاویر OCR شده
- درصد صفحات با extraction موفق
- duplicate count
- price facts pending review
- conflicts و unknown fields
- صفحات نیازمند login

تا زمانی که این گزارش و بررسی انسانی تکمیل نشده، source corpus باید `partial` باقی بماند و به مشتری به‌عنوان «تمام اطلاعات سایت» معرفی نشود.
