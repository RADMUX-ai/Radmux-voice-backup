# گزارش تغییرات، رفع مغایرت‌ها و انجماد پایگاه دانش در مأموریت `003` (`ARASB_MISSION_003_CHANGELOG_FA.md`)

---

## ۱. مشخصات مأموریت

| مشخصه | مقدار |
|---|---|
| **عنوان مأموریت** | `MISSION 003 — KNOWLEDGE INTEGRITY, DATA CONSISTENCY & FINAL KNOWLEDGE FREEZE` |
| **شناسه مأموریت** | `ARASB-KNOWLEDGE-INTEGRITY-AND-FREEZE-003` |
| **سطح اولویت و مد اجرا** | `CRITICAL` \| `Full Documentation, Dataset Audit, Reconciliation and Knowledge Governance` |
| **مرز اجرایی (`Execution Boundary`)** | **`NO APPLICATION IMPLEMENTATION`** (هیچ تغییر در `/src/**`, `package.json`, `vite.config.ts`, `tsconfig.json` یا دیتابیس انجام نشده است) |
| **تاریخ و ساعت تکمیل** | ۱۲ آبان ۱۴۰۵ (`2026-11-03T21:45:00Z`) |

---

## ۲. خلاصه مدیریتی ۷ اصلاح بحرانی انجام‌شده در `Mission 003`

1. **رفع جابه‌جایی شناسه‌های ردیف کمپین (`Critical Issue 001 — Canonical Campaign Row IDs`):**
   - در فایل مرجع `ARASB_SALES_CAMPAIGNS_v1.0.csv` (و نسخه جدید `v1.1`)، ترتیب ردیف‌ها عبارت است از:
     - `CMP-ROW-001` = بخشنامه `KAM-064` (کمپرسی کامل دیزل `P7 6x4` \| `VEH-DUMP-006`)
     - `CMP-ROW-002` تا `CMP-ROW-005` = بخشنامه `SHA-061` (کامیونت‌های شایان دیزل `Q1 5.5T`, `Q2 6T`, `L2 Auto Non-sleeper`, `L2 Auto Sleeper` \| `VEH-LT-040` تا `VEH-LT-043`)
     - `CMP-ROW-006` تا `CMP-ROW-009` = بخشنامه `SAI-081` (کشنده‌های سایپا دیزل `KX520`, `KL465` و کامیونت‌های فوتون ۶ تن بدون خواب و کمپرسی \| `VEH-SEMI-005`, `VEH-SEMI-003`, `VEH-LT-019`, `VEH-LT-020`).
   - در اسناد متنی `Mission 002`، شناسه‌های `002..005` و `006..009` جابه‌جا شده بودند. در نسخه `v1.1`/`v1.2` تمامی ارجاعات در `ARASB_DIESEL_MASTER_BUSINESS_KNOWLEDGE_BASE_FA_v1.1.md`، `ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.1.md`، `ARASB_PRICE_DATA_CONSISTENCY_TESTS_v1.1.md`، `ARASB_VEHICLE_CATALOG_v1.1.csv` و `25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.2.json` با `ARASB_SALES_CAMPAIGNS_v1.1.csv` یکپارچه شدند.
2. **یکسان‌سازی مدل حاکمیت چهاربعدی (`Critical Issue 002 — Unified Four-Dimensional Governance ADR-0012`):**
   - هر ۶ ستون استاندارد (`verification_status`, `business_approval_status`, `owner_authorization_evidence`, `current_offer_validity_status`, `stock_verification_status`, `customer_facing_eligible`) به `ARASB_VEHICLE_CATALOG_v1.1.csv`، `ARASB_PARTS_CATALOG_v1.1.csv` و `ARASB_BLOG_INVENTORY_v1.1.csv` اضافه شد.
   - در `ARASB_VEHICLE_CATALOG_v1.1.csv` ستون‌های `documented_disclosure_price_irr` و `documented_disclosure_price_toman` برای ۵ خودروی دارای قیمت کل در بخشنامه‌های `KAM-064` و `SAI-081` اضافه شد و ستون `approved_price_irr` برای تمام ۹۵ رکورد خالی (`null`) نگه داشته شد تا «قیمت مستند بخشنامه» با «پیشنهاد تجاری فعال امروز» خلط نشود.
   - همچنین خطای ساختاری کاماهای بدون کوتیشن در ستون `notes` فایل‌های `ARASB_SALES_CAMPAIGNS_v1.0.csv` (ردیف‌های ۷ تا ۱۰) و `ARASB_SOURCE_REGISTRY_v1.0.csv` (ردیف ۳) در نسخه `v1.1` طبق استاندارد RFC-4180 برطرف گردید.
3. **بازمحاسبه و رفع مغایرت آمار URLهای وب‌سایت (`Issue 003 — 198 vs 197 & 47 vs 50`):**
   - شمارش مستقیم برنامه‌نویسی از `ARASB_WEBSITE_URL_INVENTORY_v1.1.csv` نشان داد فایل دارای **۱۹۸ ردیف آدرس یکتا** (`۶` فایل سیستمی/نقشه سایت XML + `۱۹۲` صفحه وب؛ شامل `۱۹۵` آدرس `COMPLETE`، `۲` آدرس `AUTH_GATED_FORM` و `۱` آدرس `AUTH_WALL_RESPECTED`) است.
   - با اصلاح `discovery_source` سه صفحه `/blog/` (`URL-PAGE-011`)، `/cart/` (`URL-PAGE-012`) و `/checkout/` (`URL-PAGE-013`) از `page_sitemap` به `internal_link`، تعداد صفحات منشأ گرفته از `page-sitemap.xml` دقیقاً برابر با **۴۷ آدرس** (`8 + 4 + 35 = 47`) شد.
4. **بازمحاسبه و رفع مغایرت آمار کاتالوگ خودرو (`Issue 004 — 95 vs 62`):**
   - شمارش مستقیم از `ARASB_VEHICLE_CATALOG_v1.1.csv` تایید کرد که کاتالوگ دارای **۹۵ رکورد یکتا** (`۲۰ کشنده + ۹ کامیون باری + ۹ کامیون کمپرسی + ۴۷ کامیونت + ۴ مسافری + ۶ تریلر = ۹۵`) در ۳۸ مقدار متمایز `page_url` (۳۵ صفحه خانواده محصول + صفحه تریلر + صفحه اقساط + `none`) است و عدد قدیمی ۶۲ در تمام متون به ۹۵ اصلاح شد.
5. **شفاف‌سازی صادقانه پوشش مقالات وبلاگ (`Issue 005 — Blog Content Scope`):**
   - مطابق گزینه B دستورالعمل، تصریح شد که در فایل‌های فعلی Workspace برای هر ۱۰۸ مقاله متادیتا، تاریخ‌ها، دسته‌بندی، برندها و سیاست استفاده (`ARASB_BLOG_INVENTORY_v1.1.csv`) و برای ۱۸ مقاله کلیدی سنتز تحلیلی در پایگاه دانش ذخیره شده، اما متن کامل کلمه‌به‌کلمه (`Verbatim Full Body`) در Workspace فعلی ذخیره نشده است (`0` متن کامل، `18` سنتز تحلیلی + متادیتا، `90` متادیتا و ایندکس موضوعی، `0` مسدود).
6. **تدوین مانیفست رسمی نسخه‌ها، رفع تکرار اسناد و ثبت وضعیت اسناد ۱۰ تا ۱۴ و `brochure.docx` (`Issue 006`):**
   - فایل‌های نسخه `v1.0` دست‌نخورده به‌عنوان اسنپ‌شات تاریخی حفظ شدند و تمامی نسخه‌های اصلاح‌شده با پسوند `v1.1` / `v1.2` تولید و در `ARASB_CANONICAL_ARTIFACT_MANIFEST_v1.0.json` ثبت گردیدند.
   - وضعیت اسناد `10` تا `14` (بررسی‌شده در تاریخچه Batch 3، فاقد فایل فیزیکی در `/public/assets/aistudio/` فعلی) و فایل `brochure.docx` (ثبت هش در مانیفست Batch 6، حضور باینری رندرشده PDF `downloadfile_35c3d809.pdf` در Workspace) به صورت شفاف مستند شد.
7. **بازطبقه‌بندی آزمون‌های قیمت و تکمیل پرامپت‌های فاز `0B` و `9` (`Issue 007 & Section 10`):**
   - در `ARASB_PRICE_DATA_CONSISTENCY_TESTS_v1.1.md`، آزمون‌های ایستای سندی (`9/9 PASS`)، یکپارچگی دیتاست (`9/9 PASS`) و پاسخ شبیه‌سازی‌شده (`9/9 PASS`) از آزمون‌های اجرایی Runtime روی کد (`0/9 NOT_EXECUTED`) تفکیک شدند.
   - در `18_PHASE_OPERATOR_PROMPTS_FA.md`، پرامپت‌های مستقل فاز `0B` و فاز `9` با حفظ مرزهای Gate اضافه شدند.
