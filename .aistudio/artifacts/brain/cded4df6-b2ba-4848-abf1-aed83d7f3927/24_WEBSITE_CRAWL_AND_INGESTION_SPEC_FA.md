# 24 — Website Crawl & Knowledge Ingestion — آراسب دیزل (نسخه ۱.۱ — Batch 7)

## مأموریت اجباری عامل توسعه در Phase 0B
منبع وب‌سایت عمومی کسب‌وکار: `https://www.arasbdiesel.com/` (canonical observed: `https://arasbdiesel.com/`).
عامل باید محتوای عمومی قابل دسترس سایت را با رعایت `robots.txt`، نرخ درخواست معقول و محدودیت دسترسی در فاز مجاز (`Phase 0B`) جمع‌آوری کند. تا زمان تکمیل Crawl و بازبینی انسانی، وضعیت پوشش منبع وب‌سایت باید `coverage_status = 'partial'` باقی بماند.

## Crawl Procedure
1. بررسی `robots.txt` و `sitemap.xml` / Sitemap Index.
2. در صورت وجود Sitemap، پارس کردن تمام Sitemapهای صفحات، محصولات، مقالات و دسته‌بندی‌ها.
3. در صورت عدم دسترسی به Sitemap، اجرای BFS Crawl محدود به Same-Origin از صفحه اصلی (`/`).
4. پیمایش صفحه‌بندی محصولات، بلاگ، فروشگاه قطعات و آرشیوها.
5. ذخیره جداگانه صفحه محصول مادر (Parent) و هر تیپ/نسخه (Variant).
6. شناسایی تصاویر دارای مشخصات فنی، جداول تصویری، PDFها و کاتالوگ‌ها و ثبت در `source_assets` با محاسبه `SHA-256`.
7. اجرای OCR فارسی به همراه بازبینی بصری برای جداول و حذف لایه‌های متنی مخفی PDF (`rejected_hidden_pdf_layer`).
8. عدم عبور از صفحات نیازمند ورود؛ ثبت مسیرهایی مانند `/services/book/` و `/services/history/` با وضعیت `crawl_status = 'auth_required'`.
9. ثبت صفحات `404` (`not_found_404`)، تغییر مسیر (`redirected`)، مسدود (`blocked`) و وابسته به جاوااسکریپت (`js_only`).
10. ثبت `canonical_url`, `http_status`, `last_modified`, `captured_at`, `content_hash` و `extraction_warnings` برای هر صفحه.

## تفکیک سه چرخه حیات مستقل (Three Decoupled Lifecycles — Batch 7 Canonical Rule)
برای جلوگیری از اختلاط وضعیت دریافت فایل با صحت استخراج و مجوز تجاری، سه چرخه حیات کاملاً مستقل تعریف می‌شوند و در تمام جداول، فیلد `verification_status` از `approval_status` تفکیک می‌گردد:

### 1) چرخه اول: دریافت و پردازش منبع (`Source Capture Lifecycle` — روی `source_pages` و `source_assets`)
- **`source_pages.crawl_status`:**
  `discovered | crawled | redirected | not_found_404 | auth_required | blocked | js_only | failed`
- **`source_pages.review_status`:**
  `pending_review | quality_checked | published | archived`
- **`source_assets.extraction_status`:**
  `discovered | downloaded | duplicate_skipped | extracted | needs_ocr_review | visually_verified | failed`

### 2) چرخه دوم: راستی‌آزمایی و تأیید فکت‌های اتمی (`Fact Verification & Approval Lifecycle` — روی `source_facts`)
- **`source_facts.verification_status` (وضعیت صحت استخراج و تطبیق با منبع):**
  `extracted | normalized | visually_verified | needs_ocr_review | semantic_ambiguity | conflict | rejected_hidden_pdf_layer`
- **`source_facts.approval_status` (وضعیت مجوز کسب‌وکار برای نمایش به مشتری):**
  `draft | pending_review | published | expired | archived`

### 3) چرخه سوم: انتشار کمپین و بخشنامه فروش (`Commercial Campaign Lifecycle` — روی `sales_campaigns`)
- **`sales_campaigns.verification_status`:**
  `pending_visual_review | visually_verified | visually_verified_with_semantic_ambiguity | visually_verified_and_arithmetic_reconciled | conflict`
- **`sales_campaigns.approval_status`:**
  `pending_review | published | expired | archived`
- **`sales_campaigns.current_offer_eligibility_status` (متمایز از تاریخ انقضای قراردادی چاپ‌شده):**
  `eligible | ineligible_pending_manager_approval_and_validity_window | ineligible_past_scheduled_delivery_and_check_dates | ineligible_conflict_or_ambiguity`

> **قانون طلایی انتشار:** صرف داشتن `verification_status = 'visually_verified'` هرگز مجوز پاسخ‌گویی به مشتری نیست. یک رکورد تجاری فقط زمانی وارد `Fast Context Router` می‌شود که هم‌زمان دارای `approval_status = 'published'` و `current_offer_eligibility_status = 'eligible'` باشد و زمان جاری در بازه `[valid_from, valid_until]` قرار گیرد.

## قیدهای نرمال‌سازی داده‌های خودرویی و مالی
- تفکیک اجباری `gvw_tonnes` (وزن ناخالص مجاز)، `gcw_tonnes` (وزن ناخالص ترکیبی مجاز) و `payload_tonnes` (ظرفیت خالص بار).
- تفکیک اجباری `listed_price_irr` (عدد چاپ‌شده در منبع) از `approved_price_irr` (عدد تأییدشده توسط مدیر فروش).
- ذخیره مقادیر محاسبه‌شده در ساختار `derived_calculations` همراه با `formula` و `inputs` و عدم انتساب برچسب‌های حقوقی/مالی تأییدنشده (مانند «سود قطعی» یا «APR») به آن‌ها.
- ثبت ادعاهای خوداظهاری شرکت با `claim_type = 'company_self_reported'` و ثبت لوگوهای بروشور با `relationship_semantics = 'logo_displayed_in_company_brochure'`.
