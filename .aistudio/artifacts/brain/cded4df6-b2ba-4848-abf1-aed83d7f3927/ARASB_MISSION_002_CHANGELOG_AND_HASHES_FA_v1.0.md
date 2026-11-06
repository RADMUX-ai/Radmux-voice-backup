# گزارش جامع تغییرات رکوردبه‌رکورد، مانیفست هش‌های `SHA-256` و فهرست عدم قطعیت‌های باقی‌مانده (`Mission 002`)
## `ARASB_MISSION_002_CHANGELOG_AND_HASHES_FA_v1.0.md`

---

## ۱. شناسنامه گزارش

| مشخصه | مقدار ثبت‌شده |
|---|---|
| **عنوان سند** | لاگ تغییرات رکوردبه‌رکورد، جدول هش‌های `SHA-256` و فهرست عدم قطعیت‌های باز (`ARASB_MISSION_002_CHANGELOG_AND_HASHES_FA_v1.0.md`) |
| **شناسه مأموریت** | `ARASB-PRICE-GOVERNANCE-002` (`MISSION 002 — OWNER-AUTHORIZED PRICE DISCLOSURE & COMMERCIAL KNOWLEDGE UPDATE`) |
| **تاریخ و زمان اجرا** | ۱۲ آبان ۱۴۰۵ (`2026-11-03T19:40:00Z`) |
| **پوشش خروجی‌های بخش ۸ مأموریت** | تحویل کامل **خروجی ۷ (`Change Log`)**، **خروجی ۸ (`SHA-256 Hashes`)** و **خروجی ۹ (`Explicit List of Remaining Uncertainties`)** |
| **رعایت محدودیت‌های اجرایی (بخش ۷)** | ۱۰۰٪ رعایت‌شده: صرفاً مستندات و فایل‌های داده ساختاریافته به‌روز شدند؛ هیچ تغییر کد (`src/**`)، هیچ تغییر `package.json`، هیچ Migration دیتابیس و هیچ تغییر تنظیمات زیرساختی انجام نشده است. |

---

## ۲. لاگ تغییرات رکوردبه‌رکورد (`Deliverable 7 — Record-by-Record Change Log`)

### ۲.۱. تغییرات رکوردها در `ARASB_SALES_CAMPAIGNS_v1.0.csv` و `25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.1.json`

| شناسه رکورد | بخشنامه و فایل منبع | محصول | وضعیت قبلی (`v1.0 / Batch 7`) | وضعیت جدید (`Mission 002 / ADR-0012`) | خلاصه دقیق فیلدهای اضافه‌شده / اصلاح‌شده |
|---|---|---|---|---|---|
| **`CMP-ROW-001`** | `KAM-064`<br>(`Kamel-064-2.pdf`، ص ۱) | کامیون کمپرسی کامل دیزل `P7 6x4`<br>(`VEH-DUMP-006`) | `approval_status = pending_review`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_and_owner_authorized`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_live_revalidation`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | افزودن `circular_number = KAM-064`، `source_filename = Kamel-064-2.pdf`، `page_and_table_locator = page 1, main campaign poster body`، قیمت چاپ‌شده `216,000,000,000 IRR` و نرمال‌شده `21,600,000,000 Toman`، تحویل `30 working days`، شرایط دو مرحله‌ای با تخفیف نقدی و حفظ تعارض با وب (`18.8B Toman`). |
| **`CMP-ROW-002`** | `SAI-081`<br>(`Saipa-081-2.pdf`، ص ۱، ردیف ۱) | کشنده دانگ‌فنگ `KX520`<br>(`VEH-SEMI-005`) | `approval_status = pending_review`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_and_owner_authorized`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_live_revalidation`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت کامل قیمت مصوب `255,000,000,000 IRR` (`25.5B Toman`)، مرحله اول `50B IRR` (`5B Toman`)، مرحله دوم `85B IRR` (`8.5B Toman`)، وام `120B IRR` (`12B Toman`)، ۴ چک ۳ ماهه هر یک `36,579,000,000 IRR` (`3.6579B Toman`)، جمع ۴ چک `146,316,000,000 IRR`، تفاضل ریاضی `26,316,000,000 IRR` و تحویل فوری پس از تکمیل مدارک. |
| **`CMP-ROW-003`** | `SAI-081`<br>(`Saipa-081-2.pdf`، ص ۱، ردیف ۲) | کشنده دانگ‌فنگ `KL465`<br>(`VEH-SEMI-003`) | `approval_status = pending_review`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_and_owner_authorized`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_live_revalidation`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت کامل قیمت مصوب `210,000,000,000 IRR` (`21B Toman`)، مرحله اول `40B IRR` (`4B Toman`)، مرحله دوم `70B IRR` (`7B Toman`)، وام `100B IRR` (`10B Toman`)، ۴ چک ۳ ماهه هر یک `30,482,000,000 IRR` (`3.0482B Toman`)، جمع ۴ چک `121,928,000,000 IRR`، تفاضل ریاضی `21,928,000,000 IRR` و تحویل ۳۰ روز پس از تکمیل مدارک. |
| **`CMP-ROW-004`** | `SAI-081`<br>(`Saipa-081-2.pdf`، ص ۱، ردیف ۳) | کامیونت فوتون ۶ تن بدون خواب<br>(`VEH-LT-019`) | `approval_status = pending_review`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_and_owner_authorized`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_live_revalidation`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت کامل قیمت مصوب `94,500,000,000 IRR` (`9.45B Toman`)، مرحله اول `20B IRR` (`2B Toman`)، مرحله دوم `34.5B IRR` (`3.45B Toman`)، وام `40B IRR` (`4B Toman`)، ۴ چک ۳ ماهه هر یک `12,193,000,000 IRR` (`1.2193B Toman`)، جمع ۴ چک `48,772,000,000 IRR`، تفاضل ریاضی `8,772,000,000 IRR` و تحویل ۳۰ روز پس از تکمیل مدارک. |
| **`CMP-ROW-005`** | `SAI-081`<br>(`Saipa-081-2.pdf`، ص ۱، ردیف ۴) | کامیونت فوتون ۶ تن کمپرسی<br>(`VEH-LT-020`) | `approval_status = pending_review`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_and_owner_authorized`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_live_revalidation`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت کامل قیمت مصوب `93,000,000,000 IRR` (`9.3B Toman`)، مرحله اول `20B IRR` (`2B Toman`)، مرحله دوم `33B IRR` (`3.3B Toman`)، وام `40B IRR` (`4B Toman`)، ۴ چک ۳ ماهه هر یک `12,193,000,000 IRR`، جمع ۴ چک `48,772,000,000 IRR`، تفاضل ریاضی `8,772,000,000 IRR` و ثبت هر دو روایت تحویل (فوری در پوستر PDF / ۳۰ روز کاری پس از مرحله دوم در تبصره ۲ وب). |
| **`CMP-ROW-006`** | `SHA-061`<br>(`Shayan-061-2.pdf`، ص ۱، ردیف ۱) | کامیونت شایان `Q1 5.5T` مدل ۱۴۰۴<br>(`VEH-LT-040`) | `approval_status = ineligible_historical`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_with_check_column_ambiguity`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_current_commercial_revalidation_past_scheduled_dates`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت پیش‌پرداخت `19,500,000,000 IRR` (`1.95B Toman`)، ستون سه فقره چک `15,000,000,000 IRR` (`1.5B Toman`)، تحویل `شهریور ۱۴۰۵`، تاریخ چک‌ها `1405/07/25, 1405/08/25, 1405/09/25`، حفظ ابهام ستون چک و قید گذشت تاریخ‌های زمان‌بندی. |
| **`CMP-ROW-007`** | `SHA-061`<br>(`Shayan-061-2.pdf`، ص ۱، ردیف ۲) | کامیونت شایان `Q2 6T`<br>(`VEH-LT-041`) | `approval_status = ineligible_historical`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_with_check_column_ambiguity`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_current_commercial_revalidation_past_scheduled_dates`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت پیش‌پرداخت `37,500,000,000 IRR` (`3.75B Toman`)، ستون سه فقره چک `20,000,000,000 IRR` (`2.0B Toman`)، تحویل `مهر ۱۴۰۵`، حفظ ابهام ستون چک و قید گذشت تاریخ‌های زمان‌بندی. |
| **`CMP-ROW-008`** | `SHA-061`<br>(`Shayan-061-2.pdf`، ص ۱، ردیف ۳) | کامیونت شایان `L2 6T` اتوماتیک بدون خواب<br>(`VEH-LT-042`) | `approval_status = ineligible_historical`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_with_check_column_ambiguity`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_current_commercial_revalidation_past_scheduled_dates`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت پیش‌پرداخت `30,500,000,000 IRR` (`3.05B Toman`)، ستون سه فقره چک `18,000,000,000 IRR` (`1.8B Toman`)، تحویل `مهر ۱۴۰۵`، حفظ ابهام ستون چک و قید گذشت تاریخ‌های زمان‌بندی. |
| **`CMP-ROW-009`** | `SHA-061`<br>(`Shayan-061-2.pdf`، ص ۱، ردیف ۴) | کامیونت شایان `L2 6T` اتوماتیک خواب‌دار<br>(`VEH-LT-043`) | `approval_status = ineligible_historical`<br>`customer_facing_eligible = false` | `verification_status = verified_from_primary_document_with_check_column_ambiguity`<br>`business_approval_status = authorized_for_documented_price_disclosure`<br>`owner_authorization_evidence = AUTH-DIR-ARASB-002`<br>`current_offer_validity_status = requires_current_commercial_revalidation_past_scheduled_dates`<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = true` | ثبت پیش‌پرداخت `31,500,000,000 IRR` (`3.15B Toman`)، ستون سه فقره چک `18,000,000,000 IRR` (`1.8B Toman`)، تحویل `مهر ۱۴۰۵`، حفظ ابهام ستون چک و قید گذشت تاریخ‌های زمان‌بندی. |
| **`CMP-ROW-010` تا `CMP-ROW-027`** | جداول ۱، ۳، ۴، ۵، ۶ و ۷ در `/installment-registration/` (سروش موتور، شکموتو، جک `N60-D`) | ۱۸ ردیف محصول وب‌سایت | `approval_status = pending_review`<br>`customer_facing_eligible = false` | `verification_status = verified_from_live_website_html`<br>`business_approval_status = pending_review`<br>`owner_authorization_evidence = null`<br>`current_offer_validity_status = requires_live_revalidation` (یا `expired_deadline_requires_revalidation` برای جدول ۳)<br>`stock_verification_status = unverified_requires_live_check`<br>`customer_facing_eligible = false` | ارتقا به اسکیمای چهاربعدی `ADR-0012` با حفظ کامل قرنطینه `pending_review` (عدم تسری مجوز مالک به جداول خارج از ۳ بخشنامه). |

---

### ۲.۲. تغییرات رکوردها در `ARASB_VEHICLE_CATALOG_v1.0.csv`

| شناسه خودرو | نام مدل | تغییر اعمال‌شده در `Mission 002` |
|---|---|---|
| **`VEH-SEMI-003`** | کشنده دانگ‌فنگ `KL465` | تغییر `price_approval_status` به `authorized_for_documented_price_disclosure (SAI-081: 210,000,000,000 IRR / 21B Toman; validity=requires_live_revalidation; stock=unverified_requires_live_check)` و `customer_facing_eligible = true`. |
| **`VEH-SEMI-005`** | کشنده دانگ‌فنگ `KX520` | تغییر `price_approval_status` به `authorized_for_documented_price_disclosure (SAI-081: 255,000,000,000 IRR / 25.5B Toman; validity=requires_live_revalidation; stock=unverified_requires_live_check)` و `customer_facing_eligible = true`. |
| **`VEH-DUMP-006`** | کامیون کمپرسی کامل دیزل `P7 6x4` | تغییر `price_approval_status` به `authorized_for_documented_price_disclosure (KAM-064 circular price 216,000,000,000 IRR / 21.6B Toman authorized; website 18.8B Toman remains pending_review conflict CONFLICT-PRICE-001)` و `customer_facing_eligible = true (for KAM-064 circular price only)`. |
| **`VEH-LT-019`** | کامیونت فوتون `M4` ۶ تن بدون خواب | تغییر `price_approval_status` به `authorized_for_documented_price_disclosure (SAI-081: 94,500,000,000 IRR / 9.45B Toman)` و `customer_facing_eligible = true`. |
| **`VEH-LT-020`** | کامیونت فوتون ۶ تن کمپرسی | تغییر `price_approval_status` به `authorized_for_documented_price_disclosure (SAI-081: 93,000,000,000 IRR / 9.3B Toman)` و `customer_facing_eligible = true`. |
| **`VEH-LT-040` تا `VEH-LT-043`** | کامیونت‌های شایان دیزل (`Q1 5.5T`, `Q2 6T`, `L2 6T Auto Non-sleeper`, `L2 6T Auto Sleeper`) | تغییر `price_approval_status` به `authorized_for_documented_price_disclosure (SHA-061 documented down payment & check column authorized; validity=requires_current_commercial_revalidation_past_scheduled_dates; stock=unverified_requires_live_check)` و `customer_facing_eligible = true`. |
| **سایر ۵۳ ردیف کاتالوگ** | سایر مدل‌های کشنده، کامیون، کامیونت و تریلر | حفظ وضعیت `pending_review` و `customer_facing_eligible = false`. |

---

### ۲.۳. تغییرات رکوردها در `ARASB_SOURCE_REGISTRY_v1.0.csv`

1. افزودن رکورد **`AUTH-DIR-ARASB-002`** (دستور رسمی مالک پروژه در `Mission 002`).
2. تطبیق دقیق هش‌های `SHA-256` فایل‌های اصلی با مانیفست رسمی `/public/assets/aistudio/BATCH_6_SOURCE_MATERIALS_SHA256_MANIFEST_47c4a5a2.json`:
   - `SRC-KAM-064` (`Kamel-064-2.pdf`): `d2b9eec962d4bb9986215da9247f934f647367ddd6455143c242bdad83c1fadf`
   - `SRC-SAI-081` (`Saipa-081-2.pdf`): `5ccf49629fc06c77690bdc10dd0a7c95327275462ffe69b471e15e0c99a8b9ed`
   - `SRC-SHA-061` (`Shayan-061-2.pdf`): `3e6e164457c2f473dc8a6ed8218ed24230761e70b43374e0be0d3d1ffa20b380`
   - `SRC-BROCHURE-PDF` (`downloadfile_35c3d809.pdf`): `35c3d8095e6ad03cabfca59bceacfc950ea7cb2b07cde699d34259e3e69b0916`
   - `SRC-BROCHURE-DOCX` (`brochure.docx`): `f395bcdbc9c465c1ddb42f8c826a31a5910a6633e0a998ba2642d48bd23219e8`
3. افزودن ستون‌های چهاربعدی (`verification_status`, `business_approval_status`, `owner_authorization_evidence`, `current_offer_validity_status`, `stock_verification_status`, `customer_facing_eligible`) به تمام ۳۲ ردیف رجیستری منابع.

---

### ۲.۴. تغییرات در اسناد معماری و حاکمیتی پروژه

1. **`05_DATABASE_DATA_MODEL_FA.md`:** مستندسازی تصمیم معماری `ADR-0012` برای تفکیک چهاربعدی حاکمیت تجاری در سطح اسکیمای منطقی (بدون اجرای Migration).
2. **`22_UPLOADED_BUSINESS_DOCUMENTS_FA.md`:** به‌روزرسانی وضعیت حاکمیتی اسناد `KAM-064`، `SAI-081` و `SHA-061` از `pending_review` به `authorized_for_documented_price_disclosure` با حفظ کامل شروط اعتبار و موجودی.
3. **`23_FAST_CONTEXT_ROUTER_FA.md`:** به‌روزرسانی کوئری `Priority 0 (Structured Fast Lane)` و قوانین `Stage C Validator` برای پذیرش `business_approval_status IN ('approved', 'authorized_for_documented_price_disclosure')` و اجباری کردن تزریق شروط تاریخ، اعتبار طرح و موجودی روز.
4. **`PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md`:** ثبت رسمی تصمیم معماری **`ADR-0012`** و دستور مالک **`AUTH-DIR-ARASB-002`** در رجیستری دانش پروژه.
5. **`ARASB_DIESEL_MASTER_BUSINESS_KNOWLEDGE_BASE_FA_v1.0.md`:** به‌روزرسانی فصول ۱، ۲، ۷.۲، ۹، ۱۰.۱، ۱۲، ۱۸، ۱۹.۳، ۱۹.۴، ۲۰.۱، ۲۱، ۲۲، ۲۴، ۲۵، ۲۶، ۳۳، ۳۴ و ۳۵.

---

## ۳. جدول کامل هش‌های `SHA-256` تمامی فایل‌ها (`Deliverable 8 — SHA-256 Hashes`)

### ۳.۱. هش‌های `SHA-256` فایل‌های خروجی و مستندات به‌روزشده در `/.aistudio/artifacts/brain/cded4df6-b2ba-4848-abf1-aed83d7f3927/`

| ردیف | نام فایل در دایرکتوری آرتیفکت‌ها | نقش در تحویل `Mission 002` | هش `SHA-256` محاسبه‌شده |
|---:|---|---|---|
| ۱ | **`ARASB_DIESEL_MASTER_BUSINESS_KNOWLEDGE_BASE_FA_v1.0.md`** | **خروجی ۱:** پایگاه دانش جامع کسب‌وکار (نسخه ارتقایافته `v1.1`) | `f125a007b5480a2dfcf65ae20a7f0308ee4396a7fa7a995e4f5b27d9e820169f` |
| ۲ | **`ARASB_SALES_CAMPAIGNS_v1.0.csv`** | **خروجی ۲:** جدول ۲۷ ردیفه بخشنامه‌ها و طرح‌های فروش با اسکیمای چهاربعدی `ADR-0012` | `70ca9223ecd935251d83c864e1b10c144838b15ef33aa99f19864ae0c75dbb9a` |
| ۳ | **`ARASB_SOURCE_REGISTRY_v1.0.csv`** | **خروجی ۳:** رجیستری جامع منابع با هش‌های تطبیق‌یافته و وضعیت چهاربعدی | `cc0b8f0317417ebac8b131c98144c68035c9a72af3703fd76b705051ce7f0488` |
| ۴ | **`ARASB_UNRESOLVED_DATA_GAPS_v1.0.md`** | **خروجی ۴:** گزارش به‌روزشده شکاف‌های اطلاعاتی و عدم قطعیت‌ها (`v1.1`) | `cd9c73b012d917893bc7003c9487a819f5b284601085d35a87e8264a06fcc1ea` |
| ۵ | **`ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.0.md`** | **خروجی ۵:** سند رسمی سیاست افشای قیمت به مشتری و مشخصات `ADR-0012` | `765bd0605d85cf6e84c4669b9f2d98d63b27b64fed48a1751a650b685afd1050` |
| ۶ | **`ARASB_PRICE_REGRESSION_TESTS_v1.0.md`** | **خروجی ۶:** دیتاست و نتایج اجرای هر ۹ آزمون رگرسیون اجباری قیمت | `00a272b4c53b06783ee5c7a092eceb8d233e867f5e87b17de6728279459cd3b2` |
| ۷ | **`25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.1.json`** | دیتاست ساختاریافته فکت‌های تجاری (ارتقایافته به اسکیمای `1.2.0`) | `35ba60af687ba0231df9c44405cddad2958cd417107ce28d36ee97572c8e1e68` |
| ۸ | **`ARASB_VEHICLE_CATALOG_v1.0.csv`** | کاتالوگ ۶۲ ردیفه خودروها (به‌روزشده برای ۹ خودروی مشمول ۳ بخشنامه) | `4ba38e14e76ea8b544ecbc0a655365515ec9202932c8753be093f4fcadc899cd` |
| ۹ | **`ARASB_CRAWL_COVERAGE_REPORT_v1.0.md`** | گزارش پوشش خزش و تطبیق حاکمیتی `Mission 002` | `46ba97b9c193ce3b543293d713ef07b47275ef5f847551b1a70d206bcfc06f96` |
| ۱۰ | **`05_DATABASE_DATA_MODEL_FA.md`** | مستند مدل داده دیتابیس (شامل پیوست `ADR-0012`) | `8d0927372562ecdc0e7d4a3ecc2729f39683d836de557c83fda7d7d2c203d44e` |
| ۱۱ | **`22_UPLOADED_BUSINESS_DOCUMENTS_FA.md`** | مستند استخراج اسناد تجاری آپلودشده (به‌روزشده با مجوز مالک) | `a3fb642f41fec99c22ae5276a107739abc9a6c03280c56236073950f36ea649c` |
| ۱۲ | **`23_FAST_CONTEXT_ROUTER_FA.md`** | مستند معماری `Fast Context Router` (به‌روزشده با فیلتر `ADR-0012`) | `4483b0798b2236f92bddc6ecca39de190c081b8078480eddd4eac05bc8b49e1a` |
| ۱۳ | **`PROJECT_KNOWLEDGE_REGISTER_v0.7_FA.md`** | رجیستری جامع دانش پروژه (شامل ثبت `ADR-0012` و `AUTH-DIR-ARASB-002`) | `2ebbce74c08ad3b94f4c36c723858a5ae60e73b3e963fee4d409bfd2e7831a89` |
| ۱۴ | **`ARASB_WEBSITE_URL_INVENTORY_v1.0.csv`** | فهرست ۱۹۷ آدرس یکتای وب‌سایت (بدون تغییر در `Mission 002`) | `c11b03b7cfbd4ea46614f81fce2a8fbaede8ccd582d8744269ccdba11e0c0f68` |
| ۱۵ | **`ARASB_PARTS_CATALOG_v1.0.csv`** | کاتالوگ ۲۴ صفحه قطعات یدکی (بدون تغییر در `Mission 002`) | `4695c2ef1527a63b04831b4ab18f908736ade39d917402f57440448f7ae22271` |
| ۱۶ | **`ARASB_BLOG_INVENTORY_v1.0.csv`** | فهرست ۱۰۸ مقاله وبلاگ (بدون تغییر در `Mission 002`) | `6f9717d4c1f2cb38b52e63f785863097b29acb1ce5b157d9aedd240c39cf2a88` |

### ۳.۲. هش‌های `SHA-256` فایل‌های منبع اصلی در `/public/assets/aistudio/` (تأییدشده)

| فایل منبع اصلی | هش `SHA-256` تأییدشده |
|---|---|
| `/public/assets/aistudio/Kamel-064-2_d2b9eec9.pdf` (`KAM-064`) | `d2b9eec962d4bb9986215da9247f934f647367ddd6455143c242bdad83c1fadf` |
| `/public/assets/aistudio/Saipa-081-2_5ccf4962.pdf` (`SAI-081`) | `5ccf49629fc06c77690bdc10dd0a7c95327275462ffe69b471e15e0c99a8b9ed` |
| `/public/assets/aistudio/Shayan-061-2_20_1__3e6e1644.pdf` (`SHA-061`) | `3e6e164457c2f473dc8a6ed8218ed24230761e70b43374e0be0d3d1ffa20b380` |
| `/public/assets/aistudio/downloadfile_35c3d809.pdf` (`Brochure PDF`) | `35c3d8095e6ad03cabfca59bceacfc950ea7cb2b07cde699d34259e3e69b0916` |
| `/public/assets/aistudio/BATCH_6_SOURCE_MATERIALS_SHA256_MANIFEST_47c4a5a2.json` | `47c4a5a2face28d1cb916cf09f4520525cdfae4a7d86d438c986f54b89ea55e9` |

---

## ۴. فهرست صریح عدم قطعیت‌های باقی‌مانده (`Deliverable 9 — Explicit List of Remaining Uncertainties`)

با وجود صدور مجوز صریح مالک پروژه (`AUTH-DIR-ARASB-002`) برای اعلام قیمت‌های مندرج در سه بخشنامه `KAM-064`، `SAI-081` و `SHA-061`، **۱۰ عدم قطعیت تجاری، ساختاری و فنی زیر** به طور شفاف حفظ شده‌اند و ایجنت هرگز مجاز به حدس زدن یا حل صامت آن‌ها نیست:

1. **`UNCERTAINTY-001` — وضعیت موجودی فیزیکی لحظه‌ای و ظرفیت فعال روز در هر ۳ بخشنامه مجاز:**
   - مجوز مالک (`AUTH-DIR-ARASB-002`) صرفاً مجوز اعلام ارقام مندرج در بخشنامه‌های `KAM-064`، `SAI-081` و `SHA-061` به مشتری است و به معنای تأیید موجودی فیزیکی امروز (`stock_verification_status = unverified_requires_live_check`) یا باز بودن قطعی ظرفیت طرح در لحظه مکالمه (`current_offer_validity_status = requires_live_revalidation`) نیست.
2. **`UNCERTAINTY-002` (`UF-001`) — عدم درج مبالغ تفکیکی دو مرحله پرداخت و درصد تخفیف نقدی در `KAM-064`:**
   - در پوستر `Kamel-064-2.pdf` قیمت مصوب کل (`216,000,000,000 ریال`) و عبارت «پرداخت دو مرحله‌ای همراه با تخفیف خرید نقدی» چاپ شده، اما مبلغ ریالی مرحله اول، مبلغ مرحله دوم، فاصله زمانی بین دو مرحله و درصد یا مبلغ تخفیف خرید نقدی درج نشده است.
3. **`UNCERTAINTY-003` (`CONFLICT-PRICE-001`) — تعارض قیمت بخشنامه `KAM-064` با جدول صفحه وب کامل `P7`:**
   - در بخشنامه رسمی و مجاز `KAM-064` قیمت `216,000,000,000 ریال` (`21.6 میلیارد تومان`) چاپ شده، در حالی که در جدول صفحه `/truck/kamel-dump/` وب‌سایت مبلغ `18,800,000,000 تومان` (`188 میلیارد ریال`) مشاهده شده است. تا زمان اصلاح صفحه وب، قیمت بخشنامه `KAM-064` مبنای مجاز است و عدد صفحه وب به‌عنوان مشاهده تاییدنشده (`pending_review`) باقی می‌ماند.
4. **`UNCERTAINTY-004` (`UF-003` / `ARITHMETIC-DISC-SAI-081`) — ماهیت مالی مابه‌التفاوت جمع ۴ چک با اصل تسهیلات و تفاوت متن تحویل در `SAI-081`:**
   - در بخشنامه `SAI-081`، جمع ۴ فقره چک سه‌ماهه نسبت به ستون «تسهیلات ۱۲ ماهه» دارای مابه‌التفاوت مثبت است (`26,316,000,000 ریال` در `KX520`، `21,928,000,000 ریال` در `KL465`، و `8,772,000,000 ریال` در هر دو مدل فوتون ۶ تن). فرمول یا عنوان رسمی این مابه‌التفاوت در پوستر درج نشده است. همچنین برای فوتون ۶ تن کمپرسی، در پوستر PDF عبارت «تحویل فوری پس از تکمیل مدارک و دریافت چک‌ها» و در تبصره ۲ صفحه وب عبارت «تحویل ۳۰ روز کاری پس از واریز مرحله دوم» درج شده است.
5. **`UNCERTAINTY-005` (`UF-004`) — ابهام ستون چک، عدم درج قیمت کل و گذشت تاریخ‌های زمان‌بندی در `SHA-061`:**
   - در جدول پوستر `Shayan-061-2.pdf` مشخص نیست ارقام ستون سوم (`15,000,000,000`، `20,000,000,000`، `18,000,000,000` و `18,000,000,000 ریال`) مبلغ **هر فقره چک** است یا **مجموع سه فقره چک**؛ قیمت کل نقدی خودروها نیز در پوستر چاپ نشده است. علاوه بر این، تاریخ‌های تحویل (شهریور و مهر ۱۴۰۵) و سررسید چک اول (`1405/07/25`) سپری شده است (`requires_current_commercial_revalidation_past_scheduled_dates`).
6. **`UNCERTAINTY-006` — وضعیت تاییدنشده (`pending_review`) برای سایر قیمت‌های وب‌سایت:**
   - تمامی قیمت‌های درج‌شده در صفحات محصول وب‌سایت (امپاور، بایک X9، دانگ‌فنگ GX560، سی‌اندسی، شکموتو باری، کاویان، آترا، جک، کاما، فوتون خواب‌دار) و جداول ۱، ۳، ۴، ۵، ۶ و ۷ صفحه `/installment-registration/` (سروش موتور، لیزینگ شکموتو، کمپرسی جک `N60-D`) خارج از مجوز `AUTH-DIR-ARASB-002` بوده و در وضعیت `pending_review` هستند.
7. **`UNCERTAINTY-007` (`UF-005`, `UF-006`, `UF-007`) — ناهماهنگی‌های جزئی آدرس شعب و خط کوتاه ۵ رقمی:**
   - تفاوت طبقه دفتر مرکزی تهران در سایت (طبقه اول جنوبی، واحد ۱۱۲) و بروشور (طبقه اول و دوم جنوبی)، وضعیت فعال بودن خط `021-49266`، ماهیت موقعیت دوم اسلامشهر در بروشور (`provisional`)، و تفاوت نشانی متنی شعبه بندرعباس در سایت و بروشور.
8. **`UNCERTAINTY-008` (`UF-009`) — وضعیت قراردادی جاری ۲۰ برند لوگوی بروشور در برابر ۸ کد نمایندگی صفحه اصلی:**
   - در صفحه اصلی سایت ۸ کد نمایندگی درج شده اما در صفحه ۵ بروشور ۲۰ لوگوی برند نمایش داده شده است؛ وضعیت قرارداد عاملیت رسمی فعال برای ۱۲ برند دیگر نیازمند تایید مدیریت است.
9. **`UNCERTAINTY-009` (`GAP-VEH-001` تا `003`) — وزن خالص شاسی (`Curb Weight`) و کاتالوگ فنی/قیمتی تریلرها:**
   - در جداول صفحات محصول وب‌سایت، وزن ناخالص (`GVW`/`GCW`) درج شده اما وزن خالص شاسی بدون اتاق (`Curb Weight`) برای محاسبه دقیق `Payload` بسیاری از مدل‌ها درج نشده است؛ همچنین برای ۶ نوع تریلر صفحه `/trailer/` مدل، برند سازنده و قیمت درج نشده است.
10. **`UNCERTAINTY-010` (`GAP-PARTS-001` و `002`) — کدهای فنی OEM/SKU، موجودی زنده انبار قطعات و ۲ اسلاگ تکراری ووکامرس:**
    - در ۲۴ صفحه محصول فروشگاه قطعات (`/parts/...`)، کد فنی حک‌شده سازنده (`OEM Part Number`) و تعداد موجودی انبار درج نشده، در قطعه `PART-003` بین عنوان فارسی (`دیسک کلاچ ISM450`) و متن انگلیسی (`Clutch cover assembly`) تعارض وجود دارد، و دو قطعه دارای URL تکراری با پسوند `-2` هستند.
