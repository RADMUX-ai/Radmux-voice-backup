# سند سیاست افشای قیمت به مشتری و حاکمیت چهاربعدی حقایق تجاری (`ADR-0012` — نسخه منجمدشده ۱.۱)
## `ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.1.md`

---

## ۱. شناسنامه سند و مرجع مجوز مالک کسب‌وکار

| مشخصه | مقدار ثبت‌شده |
|---|---|
| **عنوان سند** | سیاست رسمی افشای قیمت به مشتری و حاکمیت چهاربعدی داده‌های تجاری آراسب دیزل (`ARASB_PRICE_DISCLOSURE_POLICY_FA_v1.1.md`) |
| **شناسه مأموریت** | `ARASB-PRICE-GOVERNANCE-002` + `ARASB-KNOWLEDGE-INTEGRITY-AND-FREEZE-003` (`MISSION 003`) |
| **شناسه تصمیم معماری** | `ADR-0012` (`Four-Dimensional Commercial Fact Governance & Owner-Authorized Circular Price Disclosure`) |
| **شناسه دستور مالک پروژه** | `AUTH-DIR-ARASB-002` (دستور صریح مالک پروژه برای ۳ بخشنامه رسمی) |
| **تاریخ تصویب و انجماد دانشی** | ۱۲ آبان ۱۴۰۵ (`2026-11-03T21:40:00Z`) |
| **وضعیت اجرا** | `FROZEN_GOVERNANCE_POLICY_V1.1` (اعمال‌شده در تمامی دیتاست‌های نسخه `v1.1`/`v1.2`؛ بدون اجرای Migration دیتابیس یا تغییر کد اپلیکیشن) |
| **دامنه شمول مجوز** | **صرفاً ۳ بخشنامه رسمی `KAM-064` (`CMP-ROW-001`)، `SHA-061` (`CMP-ROW-002..005`) و `SAI-081` (`CMP-ROW-006..009`)** |

---

## ۲. متن و مفاد دستور صریح مالک پروژه (`AUTH-DIR-ARASB-002`)

به دستور صریح مالک پروژه (`RADMUX × ARASB DIESEL`)، سه بخشنامه رسمی زیر **منابع مورد تأیید برای اعلام قیمت‌ها و ارقام مندرج در اسناد به مشتری** هستند:

1. **`KAM-064` — کامل دیزل (`Kamel Diesel P7 6x4`):** فایل `/public/assets/aistudio/Kamel-064-2_d2b9eec9.pdf` (`sha256: d2b9eec962d4bb9986215da9247f934f647367ddd6455143c242bdad83c1fadf`)، تاریخ صدور چاپ‌شده `1405/06/29`، کد نمایندگی `2103`، ردیف یکتا: **`CMP-ROW-001`** (`VEH-DUMP-006`).
2. **`SHA-061` — شایان دیزل (`Shayan Diesel`):** فایل `/public/assets/aistudio/Shayan-061-2_20_1__3e6e1644.pdf` (`sha256: 3e6e164457c2f473dc8a6ed8218ed24230761e70b43374e0be0d3d1ffa20b380`)، تاریخ صدور چاپ‌شده `1405/06/15`، ردیف‌های یکتا: **`CMP-ROW-002` تا `CMP-ROW-005`** (`VEH-LT-040` تا `VEH-LT-043`).
3. **`SAI-081` — سایپا دیزل (`Saipa Diesel`):** فایل `/public/assets/aistudio/Saipa-081-2_5ccf4962.pdf` (`sha256: 5ccf49629fc06c77690bdc10dd0a7c95327275462ffe69b471e15e0c99a8b9ed`)، تاریخ صدور چاپ‌شده `1405/08/04`، کد نمایندگی `277`، ردیف‌های یکتا: **`CMP-ROW-006` تا `CMP-ROW-009`** (`VEH-SEMI-005`, `VEH-SEMI-003`, `VEH-LT-019`, `VEH-LT-020`).

### حدود و مرزهای حقوقی این مجوز:
1. **رفع انسداد پاسخ‌گویی:** قیمت‌ها و ارقام استخراج‌شده از این سه سند **نباید** صرفاً به دلیل وضعیت قبلی `"pending_review"` از پاسخ‌گویی به مشتری حذف شوند.
2. **عدم تضمین موجودی روز:** این مجوز به معنای تأیید موجودی فیزیکی روز در انبار یا پارکینگ نیست (`stock_verification_status = unverified_requires_live_check`).
3. **عدم تمدید خودکار طرح فروش:** این مجوز به معنای تمدید خودکار طرح فروش، باز بودن قطعی ظرفیت ثبت‌نام در لحظه مکالمه، یا معتبر بودن همیشگی شرایط اقساط نیست (`current_offer_validity_status = requires_live_revalidation` برای `KAM-064` و `SAI-081`؛ و `requires_current_commercial_revalidation_past_scheduled_dates` برای `SHA-061`).
4. **تفکیک قیمت مستند بخشنامه از قیمت پیشنهاد فعال لحظه‌ای در کاتالوگ خودرو (`ARASB_VEHICLE_CATALOG_v1.1.csv`):** در کاتالوگ خودرو، قیمت‌های مصوب این سه بخشنامه در ستون‌های **`documented_disclosure_price_irr`** و **`documented_disclosure_price_toman`** ثبت می‌شوند و ستون **`approved_price_irr`** برای تمام ۹۵ رکورد برابر با `null` (خالی) باقی می‌ماند تا «مجوز اعلام قیمت مستند بخشنامه» با «پیشنهاد تجاری فعال و دارای موجودی لحظه‌ای امروز» خلط نشود.
5. **عدم تسری به سایر منابع:** این مجوز به هیچ عنوان شامل قیمت‌های درج‌شده در صفحات محصول وب‌سایت (مانند `18,800,000,000 تومان` برای کامل P7 در `/truck/kamel-dump/`، یا قیمت‌های امپاور، بایک X9، کاما، جک، آترا، کاویان) یا جداول ۱، ۳، ۴، ۵، ۶ و ۷ صفحه `/installment-registration/` (`CMP-ROW-010` تا `CMP-ROW-027`) و یا فروشگاه قطعات (`PART-001` تا `PART-024`) نمی‌شود؛ آن رکوردها همچنان در وضعیت `business_approval_status = pending_review` و `customer_facing_eligible = false` باقی می‌مانند.

---

## ۳. دیکشنری استاندارد و یکپارچه مقادیر حاکمیت چهاربعدی (`Canonical Enum Dictionary — ADR-0012`)

در نسخه `v1.1`، تمامی دیتاست‌های ساختاریافته (`ARASB_SALES_CAMPAIGNS_v1.1.csv`، `ARASB_VEHICLE_CATALOG_v1.1.csv`، `ARASB_PARTS_CATALOG_v1.1.csv`، `ARASB_BLOG_INVENTORY_v1.1.csv` و `25_ARASB_INITIAL_COMMERCIAL_FACTS_v1.2.json`) دقیقاً از مقادیر استاندارد زیر استفاده می‌کنند:

| ستون استاندارد | مقادیر مجاز (`Canonical Enum Values`) | کاربرد و معنا |
|---|---|---|
| **`verification_status`** | - `verified_from_primary_document_and_owner_authorized`<br>- `verified_from_primary_document_with_check_column_ambiguity`<br>- `verified_from_live_website_html`<br>- `rejected_corrupted_ocr_artifact` | صحت استخراج رکورد و تطبیق بصری آن با سند اصلی PDF یا HTML زنده وب‌سایت. |
| **`business_approval_status`** | - `authorized_for_documented_price_disclosure` (۹ ردیف سه بخشنامه مجاز)<br>- `pending_review` (سایر قیمت‌ها، جداول وب و قطعات)<br>- `approved` (رزروشده برای پیشنهادهای فعال تاییدشده در پنل ادمین؛ فعلاً ۰ رکورد)<br>- `rejected` (آرتیفکت‌های باطل) | مجوز کسب‌وکار برای افشای قیمت به مشتری. |
| **`owner_authorization_evidence`** | - `AUTH-DIR-ARASB-002`<br>- `NONE` | شناسه سند مجوز مالک پروژه. |
| **`current_offer_validity_status`** | - `requires_live_revalidation` (`KAM-064` و `SAI-081`)<br>- `requires_current_commercial_revalidation_past_scheduled_dates` (`SHA-061`)<br>- `unverified_website_snapshot`<br>- `unverified_website_snapshot_conflicts_with_circular` (`CMP-ROW-027`)<br>- `expired_deadline_requires_revalidation` (`CMP-ROW-018..020`)<br>- `not_applicable_inquiry_only`<br>- `not_applicable_editorial_content`<br>- `verified_active_today` (فعلاً ۰ رکورد) | وضعیت اعتبار زمانی و باز بودن ظرفیت طرح فروش در لحظه پاسخ‌گویی. |
| **`stock_verification_status`** | - `unverified_requires_live_check` (مقدار فعلی برای تمام ۹۵ خودرو، ۲۷ ردیف کمپین و ۲۴ قطعه)<br>- `not_applicable_editorial_content`<br>- `verified_in_stock` (فعلاً ۰ رکورد)<br>- `out_of_stock` | وضعیت موجودی فیزیکی قابل تحویل در انبار/پارکینگ. |
| **`customer_facing_eligible`** | - `true` (صرفاً برای ۹ ردیف سه بخشنامه مجاز `CMP-ROW-001..009` و ۹ رکورد متناظر خودرویی جهت اعلام قیمت مستند بخشنامه)<br>- `false` (برای تمام قیمت‌های وب‌سایت و قطعات یدکی)<br>- `true_educational_only_no_commercial_prices` (برای مقالات آموزشی وبلاگ) | مجوز نهایی موتور بازیابی برای ارائه قیمت/شرایط رکورد به مشتری. |

---

## ۴. جدول نگاشت یکتای شناسه‌های ردیف کمپین و کاتالوگ خودرو (`Canonical Row-ID Crosswalk`)

برای جلوگیری از هرگونه جابه‌جایی شناسه بین بخشنامه‌های `SHA-061` و `SAI-081`، جدول زیر **مرجع واحد و تغییرناپذیر شناسه‌های ردیف کمپین (`CMP-ROW-001` تا `CMP-ROW-009`)** در کل پروژه است:

| شناسه یکتای ردیف کمپین (`campaign_row_id`) | شماره بخشنامه (`circular_number`) | شناسه منبع (`source_id`) | مکان در سند اصلی | شناسه یکتای خودرو (`vehicle_id`) | نام محصول | قیمت مصوب مستند (`documented_disclosure_price_irr`) | پیش‌پرداخت مرحله اول (`IRR`) | مرحله دوم / ستون چک (`IRR`) | وضعیت اعتبار اجرایی (`current_offer_validity_status`) |
|---|---|---|---|---|---|---:|---:|---:|---|
| **`CMP-ROW-001`** | `KAM-064` | `SRC-KAM-064` | `Kamel-064-2.pdf` — ص ۱ | `VEH-DUMP-006` | کامیون کمپرسی کامل دیزل `P7 6x4` | `216,000,000,000` | `null` (دو مرحله‌ای تفکیک‌نشده) | `null` | `requires_live_revalidation` |
| **`CMP-ROW-002`** | `SHA-061` | `SRC-SHA-061` | `Shayan-061-2.pdf` — ص ۱، ردیف ۱ | `VEH-LT-040` | کامیونت شایان `Q1 5.5T` مدل ۱۴۰۴ | `null` (درج نشده) | `19,500,000,000` | ستون ۳ چک: `15,000,000,000` (مبهم: هر چک یا جمع ۳ چک) | `requires_current_commercial_revalidation_past_scheduled_dates` |
| **`CMP-ROW-003`** | `SHA-061` | `SRC-SHA-061` | `Shayan-061-2.pdf` — ص ۱، ردیف ۲ | `VEH-LT-041` | کامیونت شایان `Q2 6T` | `null` (درج نشده) | `37,500,000,000` | ستون ۳ چک: `20,000,000,000` (مبهم: هر چک یا جمع ۳ چک) | `requires_current_commercial_revalidation_past_scheduled_dates` |
| **`CMP-ROW-004`** | `SHA-061` | `SRC-SHA-061` | `Shayan-061-2.pdf` — ص ۱، ردیف ۳ | `VEH-LT-042` | کامیونت شایان `L2 6T` اتوماتیک بدون خواب | `null` (درج نشده) | `30,500,000,000` | ستون ۳ چک: `18,000,000,000` (مبهم: هر چک یا جمع ۳ چک) | `requires_current_commercial_revalidation_past_scheduled_dates` |
| **`CMP-ROW-005`** | `SHA-061` | `SRC-SHA-061` | `Shayan-061-2.pdf` — ص ۱، ردیف ۴ | `VEH-LT-043` | کامیونت شایان `L2 6T` اتوماتیک خواب‌دار | `null` (درج نشده) | `31,500,000,000` | ستون ۳ چک: `18,000,000,000` (مبهم: هر چک یا جمع ۳ چک) | `requires_current_commercial_revalidation_past_scheduled_dates` |
| **`CMP-ROW-006`** | `SAI-081` | `SRC-SAI-081` | `Saipa-081-2.pdf` — ص ۱، ردیف ۱ | `VEH-SEMI-005` | کشنده دانگ‌فنگ `KX520` | `255,000,000,000` | `50,000,000,000` | مرحله ۲: `85B` \| تسهیلات: `120B` \| ۴ چک ۳ ماهه: هر کدام `36,579,000,000` | `requires_live_revalidation` |
| **`CMP-ROW-007`** | `SAI-081` | `SRC-SAI-081` | `Saipa-081-2.pdf` — ص ۱، ردیف ۲ | `VEH-SEMI-003` | کشنده دانگ‌فنگ `KL465` | `210,000,000,000` | `40,000,000,000` | مرحله ۲: `70B` \| تسهیلات: `100B` \| ۴ چک ۳ ماهه: هر کدام `30,482,000,000` | `requires_live_revalidation` |
| **`CMP-ROW-008`** | `SAI-081` | `SRC-SAI-081` | `Saipa-081-2.pdf` — ص ۱، ردیف ۳ | `VEH-LT-019` | کامیونت فوتون ۶ تن بدون خواب | `94,500,000,000` | `20,000,000,000` | مرحله ۲: `34.5B` \| تسهیلات: `40B` \| ۴ چک ۳ ماهه: هر کدام `12,193,000,000` | `requires_live_revalidation` |
| **`CMP-ROW-009`** | `SAI-081` | `SRC-SAI-081` | `Saipa-081-2.pdf` — ص ۱، ردیف ۴ | `VEH-LT-020` | کامیونت فوتون ۶ تن کمپرسی | `93,000,000,000` | `20,000,000,000` | مرحله ۲: `33B` \| تسهیلات: `40B` \| ۴ چک ۳ ماهه: هر کدام `12,193,000,000` | `requires_live_revalidation` |

---

## ۵. ساختار اجباری ۵ جزئی پاسخ قیمت‌محور ایجنت (`Mandatory 5-Part Response Template`)

هر زمان مشتری درباره قیمت یا شرایط فروش یکی از محصولات پوشش‌داده‌شده در سه بخشنامه مجاز (`KAM-064`، `SHA-061` یا `SAI-081`) پرسش مطرح کند، پاسخ ایجنت متنی و صوتی باید شامل هر **۵ جزء الزامی** زیر باشد:

1. **جزء ۱ — اعلام صریح مبلغ به ریال و تومان:** بیان دقیق مبلغ چاپ‌شده در بخشنامه به هر دو واحد **ریال (`IRR`)** و **تومان (`IRT`)**.
2. **جزء ۲ — استناد دقیق به منبع، شناسه ردیف و تاریخ:** ذکر شماره بخشنامه (`KAM-064`، `SHA-061` یا `SAI-081`)، تاریخ صدور چاپ‌شده روی سند (`1405/06/29`، `1405/06/15` یا `1405/08/04`) و کد نمایندگی (`2103` یا `277`).
3. **جزء ۳ — بیان شرایط پرداخت و تحویل مندرج در سند:** بیان مراحل پیش‌پرداخت، تعداد و مبلغ چک‌ها، اصل تسهیلات و موعد تحویل چاپ‌شده در بخشنامه.
4. **جزء ۴ — شفاف‌سازی ابهام‌ها، تعارض‌ها یا تفاضل‌های محاسباتی:**
   - در `KAM-064` (`CMP-ROW-001`): ذکر عدم درج مبلغ تفکیکی دو مرحله در پوستر + اشاره به اینکه عدد `18.8B` تومان در جدول صفحه وب (`/truck/kamel-dump/`، `CMP-ROW-027`) تاییدنشده (`pending_review`) است.
   - در `SHA-061` (`CMP-ROW-002..005`): ذکر گذشتن تاریخ‌های تحویل شهریور/مهر ۱۴۰۵ و چک اول (`1405/07/25`) + ذکر ابهام ستون چک (هر چک یا جمع سه چک) و عدم درج قیمت کل نقدی.
   - در `SAI-081` (`CMP-ROW-006..009`): تفکیک عدد چاپ‌شده هر چک از جمع محاسباتی ۴ چک و مابه‌التفاوت با اصل وام (`26.316B`, `21.928B`, `8.772B` ریال) بدون نامیدن آن به عنوان سود، بهره، کارمزد یا `APR`.
5. **جزء ۵ — شرط عدم تضمین موجودی و لزوم استعلام اعتبار روز:** تصریح اینکه اعلام قیمت مندرج در بخشنامه به معنای تأیید موجودی فیزیکی لحظه‌ای در انبار یا باز بودن خودکار ظرفیت طرح در امروز نیست و برای ثبت سفارش یا دریافت پیش‌فاکتور روز باید با واحد فروش آراسب دیزل (`021-48000990`) استعلام شود.
