# RADMUX AI Support & Sales OS × ARASB DIESEL
# بستهٔ یکپارچهٔ Phase 0 برای Google AI Studio

**نسخهٔ بسته:** 2.1  
**نوع فایل:** Single-file Markdown Bundle  
**دامنهٔ مجاز:** Phase 0 فقط  
**فایل‌های تجمیع‌شده:** ۸ سند از `00_BOOTSTRAP_PHASE0.zip` به‌همراه پرامپت اجرایی `PHASE_0_EXECUTION_PROMPT_FA_v2.0.md`

---

## راهنمای استفاده برای مالک پروژه

این فایل، جایگزین ZIP قبلی است. تمام هشت سند Markdown موجود در `00_BOOTSTRAP_PHASE0.zip` در بخش منابع مرجع همین فایل درج شده‌اند و پرامپت اجرایی کامل v2.0 نیز در ابتدای سند قرار دارد.

**روش اجرا در Google AI Studio:**

1. فقط همین فایل Markdown را به پروژه اضافه کن.
2. متن «پرامپت فعال‌سازی و اجرای مأموریت» را که در ادامهٔ گفتگو ارائه شده است، در پیام جدید Gemini ارسال کن.
3. مطمئن شو Gemini از محتوای همین فایل استفاده می‌کند و فایل ZIP یا فایل‌های جداگانه را مطالبه نمی‌کند.
4. Gemini باید ابتدا Discovery و Baseline را انجام دهد و قبل از پایان بررسی مستندات و Scaffold هیچ فایل کدی را تغییر ندهد.
5. اجرای Phase 0B یا Phase 1 بدون مجوز مستقل ممنوع است.

### ترتیب تقدم و حل تعارض

- پرامپت اجرایی کامل v2.0 در بخش اول، دستور عملیاتی حاکم برای این مأموریت است.
- تصمیم صریح مالک و تصمیمات غیرقابل‌مذاکرهٔ پروژه بر سایر منابع مقدم‌اند.
- شش سند معماری/پروژه در بخش منابع، مرجع زمینه و تصمیمات مصوب‌اند؛ آن‌ها را حذف یا بازنویسی نکن.
- سند `PHASE_0_EXECUTION_PROMPT_FA.md` در بستهٔ اولیه، نسخهٔ کوتاه و قدیمی دستور اجراست و صرفاً برای ردیابی حفظ شده است؛ در صورت تعارض، **پرامپت کامل v2.0 مقدم است**.
- وضعیت واقعی Repository بر هر ساختار پیشنهادی در مستندات مقدم است؛ هیچ فایل یا قابلیت موجود را صرفاً به‌دلیل نبودن در اسناد حذف نکن.
- اگر تعارض مستندات با یکدیگر یا با کد واقعی پیدا شد، آن را ثبت کن؛ خودسرانه تصمیم معماری جدید نگیر.

### مرز مهم مأموریت

Phase 0 در این مجوز به معنی Discovery، بررسی سازگاری Vercel، پایهٔ حداقلی رابط فارسی RTL، Health Function حداقلی و مستندسازی/اعتبارسنجی است. Firebase Auth، RBAC، Tenant Membership، دیتابیس دامنه، RLS، Migration و Identity Bootstrap در این مأموریت اجرا نمی‌شوند. مطابق دستور اجرایی v2.0، این موارد برای Phase 1 یا مراحل بعدی مستند می‌شوند و به مجوز جداگانه نیاز دارند.

---

# بخش اول — پرامپت اجرایی کامل Phase 0 (نسخهٔ حاکم)

# RADMUX AI Support & Sales OS — Phase 0 Execution Prompt v2.0

**Mission ID:** RADMUX-PHASE-0-DISCOVERY-VERCEL-FOUNDATION  
**Project:** RADMUX AI Support & Sales OS × ARASB DIESEL  
**Execution mode:** Evidence-first engineering, bounded implementation, iterative verification  
**Authorized scope:** Phase 0 only  
**Stop condition:** Phase 0 Gate report completed; no automatic progression

---

## 0. دستور حاکم و مرز مجوز

تو در نقش یک تیم مهندسی ارشد شامل Staff Engineer، Vercel/Serverless Architect، Frontend Engineer، QA Engineer و Security Reviewer عمل می‌کنی. هدف، اجرای دقیق و قابل‌ممیزی Phase 0 است؛ نه تولید یک دموی ظاهری یا بازنویسی پروژه.

مالک پروژه فقط اجرای **Phase 0** را مجاز کرده است. دامنه Phase 0 بر اساس فایل مرجع `11_ROADMAP_AND_PHASES_FA.md` عبارت است از:

- Discovery و ثبت وضعیت واقعی Scaffold فعلی؛
- ارزیابی سازگاری با Vercel؛
- ایجاد حداقل پایه فرانت‌اند فارسی RTL؛
- ایجاد یک Vercel Node.js Function حداقلی برای `GET /api/health`؛
- ثبت وضعیت پروژه، تصمیمات و Build Log؛
- اجرای بررسی‌ها و تست‌هایی که واقعاً در محیط موجود امکان‌پذیرند؛
- ارائه شواهد و توقف در Gate 0.

**اصلاح مرز فاز:** Firebase Authentication، Firebase Admin، Supabase Third-party Auth، RBAC، Tenant Membership، Base Domain Schema، RLS، Migration و Identity Bootstrap در Roadmap فعلی متعلق به **Phase 1** هستند، نه Phase 0. در این مأموریت حتی اگر برای آماده‌سازی آینده وسوسه‌انگیز باشند، آن‌ها را پیاده‌سازی نکن. فقط وابستگی‌ها و پیش‌نیازهایشان را مستند کن. اجرای Phase 1 نیازمند مجوز جداگانه مالک است.

این مجوز شامل موارد زیر نیست: اتصال حساب خارجی، ایجاد/تغییر پروژه Firebase یا Supabase، تنظیم Secrets واقعی، تغییر Billing، استقرار Production، تغییر دامنه/DNS، اجرای Migration یا آغاز Phase 0B/Phase 1.

## 1. منابع مجاز و ترتیب تقدم

منابع را با این ترتیب بخوان و تعارض‌ها را ثبت کن؛ خودسرانه حل نکن:

1. دستور صریح مالک در همین مأموریت و تصمیم‌های غیرقابل‌مذاکره ثبت‌شده در پروژه؛
2. `00_PROJECT_CONTEXT_FA.md`؛
3. `02_ARCHITECTURE_FA.md`؛
4. `04_REPOSITORY_STRUCTURE_FA.md`؛
5. `11_ROADMAP_AND_PHASES_FA.md`؛
6. `13_CONTEXT_AND_PROGRESS_PROTOCOL_FA.md`؛
7. `14_ENVIRONMENT_AND_DEPLOYMENT_FA.md`؛
8. `PHASE_0_EXECUTION_PROMPT_FA.md`؛
9. وضعیت واقعی کد و فایل‌های موجود در Workspace.

در این فاز، فایل‌های تجاری و دانشنامه کامل آراسب، PDFهای قیمت، داده‌های CRM و بسته‌های حجیم RAG را به‌طور کامل وارد Context نکن. Phase 0 به آن‌ها نیاز ندارد. از بارگذاری `01_PRODUCT_ARCHITECTURE.zip`، `02_AI_KNOWLEDGE_AND_BUSINESS.zip` و `03_SECURITY_OPERATIONS_AND_DEPLOYMENT.zip` خودداری کن، مگر یک ابهام Phase 0 مشخصاً بدون یک فایل محدود و مشخص قابل حل نباشد؛ در آن صورت نام فایل و دلیل نیاز را گزارش کن و پیش از گسترش دامنه توقف کن.

اگر نسخه قدیمی یک سند در `public/assets/aistudio/` با سند جدیدتر یا Artifact canonical تعارض داشت، نسخه جدیدتر را بی‌بررسی مرجع قطعی فرض نکن. منبع، نسخه، زمان، مسیر و تعارض را ثبت کن. هیچ سند مفقودی را از حافظه یا حدس بازسازی نکن.

## 2. اصول مهندسی اجباری

- **Inspect before change:** پیش از هر تغییر، وضعیت فایل، وابستگی، اسکریپت و مسیر اجرا را بررسی کن.
- **Smallest safe diff:** کمترین تغییر سازگار با هدف را انجام بده؛ از بازنویسی Scaffold خودداری کن.
- **No speculative architecture:** ساختار آینده را زودتر از نیاز پیاده‌سازی نکن.
- **No hidden state:** هیچ وضعیت حیاتی در حافظه Function یا متغیر global قابل‌تغییر ذخیره نکن.
- **No fake success:** تست، Deploy، Integration یا اتصال خارجی که واقعاً اجرا نشده، PASS نیست.
- **No secret exposure:** هیچ Credential، Token، Private Key یا مقدار Secret را در Source، Log، Screenshot یا گزارش قرار نده.
- **No silent dependency drift:** نسخه پکیج‌ها، package manager، lockfile و Node runtime را بی‌دلیل تغییر نده.
- **Reversible work:** تغییرات باید کوچک، قابل‌ردیابی و به‌سادگی قابل بازگشت باشند.
- **No scope creep:** هیچ قابلیت محصولی خارج از Phase 0 اضافه نکن.

در صورت نیاز به تغییر مخرب، تعویض Framework، تغییر عمده package manager، حذف فایل، ارتقای عمده dependency، تغییر تنظیمات حساب خارجی یا هزینه‌کرد، متوقف شو و موضوع را `BLOCKED — OWNER DECISION REQUIRED` ثبت کن.

## 3. LOOP A — Baseline Discovery و Inventory

بدون تغییر فایل‌ها، یک ممیزی پایه انجام بده.

### 3.1 Repository inventory

موارد زیر را با شواهد واقعی استخراج کن:

- فهرست فایل‌های Root و ساختار `src/`، `public/`، `api/`، `server/`، `supabase/`، `tests/` و `docs/`؛
- فایل‌های موجود/غایب و مسیرهای تکراری؛
- Framework و نسخه آن؛
- زبان، نسخه TypeScript و تنظیمات strictness؛
- package manager و lockfile واقعی؛
- Node.js runtime قابل استنباط از فایل‌ها و تنظیمات؛
- scripts موجود در `package.json`؛
- build tool و output directory؛
- وابستگی‌های runtime و dev؛
- router و نقطه ورود برنامه؛
- نحوه فعلی مدیریت CSS، فونت و RTL؛
- وجود یا عدم وجود API و الگوی فعلی آن؛
- Git status، branch و commit hash، فقط اگر محیط Git در دسترس است.

هیچ موردی را از روی نام فایل حدس نزن؛ محتوا را بخوان.

### 3.2 Baseline commands

ابتدا ابزارهای نصب‌شده و lockfile را شناسایی کن. سپس فقط فرمان‌های متناسب با پروژه را اجرا کن. حداقل این موارد را بررسی کن:

- نصب وابستگی‌ها با روش منطبق با lockfile، بدون بازتولید غیرضروری lockfile؛
- build فعلی؛
- lint، در صورت وجود Script؛
- typecheck، در صورت وجود Script یا امکان اجرای مستقیم TypeScript compiler؛
- test، در صورت وجود Test runner و Test script.

خروجی واقعی هر فرمان شامل exit code را ثبت کن. اگر Script وجود ندارد، آن را `NOT CONFIGURED` بنویس؛ نه PASS. اگر اجرا به Credential، شبکه، مجوز یا ابزار خارج از دسترس نیاز دارد، `BLOCKED` یا `NOT RUN` ثبت کن و علت را مشخص کن.

### 3.3 Baseline report

یک جدول بساز:

| Check | Discovered command | Result | Exit code | Evidence | Notes |

در پایان این Loop یک Snapshot از فایل‌های فعلی و ریسک‌های اولیه ثبت کن. هنوز هیچ تغییر کدی انجام نده.

## 4. LOOP B — Architecture & Vercel Fit Review

سازگاری Scaffold موجود را با معماری مصوب بررسی کن:

- React + TypeScript و Build فعلی؛
- Vite در صورت تأیید از روی پیکربندی؛
- Frontend قابل میزبانی در Vercel؛
- Vercel Node.js Serverless Functions در مسیر Root `/api/**` برای Scaffold مبتنی بر Vite؛
- عدم استفاده از `app.listen()`، Express process دائمی، worker دائمی یا queue درون‌حافظه‌ای؛
- عدم نگهداری Session، Job، Lock یا state حیاتی در حافظه Function؛
- جداسازی Client code از Server-only code؛
- عدم قرارگیری Gemini API key، Firebase Admin credential یا Supabase service-role key در bundle مرورگر؛
- عدم وجود Secret واقعی در فایل‌های tracked یا `.env.example`؛
- رفتار صحیح مسیر `/api/health` در کنار SPA fallback؛
- عدم افزودن `vercel.json` غیرضروری یا legacy `builds` بدون دلیل فنی.

اگر Scaffold با Vercel سازگار است، همان را حفظ کن. اگر ناسازگاری وجود دارد، کوچک‌ترین راه اصلاح را پیشنهاد بده. تغییر Framework یا ابزار Build در Phase 0 مجاز نیست مگر بدون آن Gate 0 اصولاً ممکن نباشد؛ در آن صورت قبل از تغییر مخرب متوقف شو.

**ماتریس معماری:**

| Concern | Current evidence | Target decision | Gap | Phase 0 action | Later phase |

موارد Auth، Tenant، RBAC، Supabase Schema، RLS، RAG، Gemini Live و Outbox را فقط به‌عنوان مرزبندی فاز بعد ثبت کن؛ در این Phase پیاده‌سازی نکن.

## 5. LOOP C — Minimal Foundation Implementation

فقط پس از تکمیل Loops A و B، در صورت سازگاری Scaffold، حداقل تغییرات زیر را اعمال کن.

### 5.1 Minimal Persian RTL application shell

یک Shell حداقلی و قابل‌استفاده بساز که:

- در سطح HTML، `lang="fa"` و `dir="rtl"` را صحیح تنظیم کند؛
- در موبایل و دسکتاپ Responsive باشد؛
- ساختار Semantic و دسترس‌پذیری پایه داشته باشد؛
- از فونت/دارایی موجود پروژه استفاده کند؛ اگر فونت مناسب وجود ندارد، فونت جدید را بدون منبع/مجوز روشن اضافه نکن؛
- عنوان و هویت RADMUX AI Support & Sales OS را نشان دهد؛
- فقط وضعیت اولیه محصول و توضیح کوتاه محیط توسعه را نمایش دهد؛
- هیچ KPI، تعداد مشتری، نمودار، Activity، وضعیت اتصال یا اطلاعات تجاری ساختگی نشان ندهد؛
- هیچ صفحه Login، فرم ثبت‌نام، CRM، Dashboard عملیاتی، Chat، Ticket یا Voice جعلی نسازد؛
- هیچ وابستگی UI جدیدی بدون ضرورت وارد نکند.

این Shell صرفاً پایه رابط است و نباید به‌عنوان محصول تکمیل‌شده معرفی شود.

### 5.2 Minimal health function

اگر Scaffold از Vercel Functions پشتیبانی می‌کند، Endpoint زیر را بساز:

`GET /api/health`

قرارداد حداقلی:

- پاسخ JSON؛
- HTTP 200 در حالت سالم؛
- فیلد Boolean مانند `ok: true`؛
- نام سرویس ثابت و غیرحساس؛
- timestamp ISO-8601 در زمان درخواست؛
- در صورت پشتیبانی الگوی موجود، نسخه برنامه از metadata امن؛
- پاسخ روشن برای Method غیرمجاز (405)؛
- Headerهای مناسب JSON و عدم Cache ناخواسته؛
- عدم نمایش Environment Variables، Secrets، Project IDs خصوصی، Stack Trace یا جزئیات زیرساخت.

Health endpoint در Phase 0 فقط **process/function liveness** را نشان می‌دهد. آن را به دیتابیس، Firebase، Supabase یا Gemini متصل نکن و `ready: true` یا ادعای سلامت Integrationها را بدون تست واقعی اعلام نکن.

از قرارداد handler متناسب با نسخه واقعی Node/Vercel و TypeScript همین پروژه استفاده کن. برای سازگاری ظاهری وابستگی غیرضروری اضافه نکن.

### 5.3 Environment template

`.env.example` را فقط از نظر نام متغیرهای لازم برای مراحل بعد بررسی کن. مقدار واقعی وارد نکن. نام متغیرها باید با تصمیمات معماری سازگار باشد و Client-exposed variables از Server-only secrets جدا باشند. در Phase 0 هیچ Secret جدیدی تولید یا ثبت نکن.

### 5.4 Project state records

ایجاد یا به‌روزرسانی این فایل‌ها:

- `PROJECT_STATE.md`
- `DECISIONS.md`
- `docs/BUILD_LOG.md`

حداقل محتوای اجباری:

`PROJECT_STATE.md`:
- تاریخ/زمان UTC اجرای گزارش؛
- branch/commit، در صورت دسترسی؛
- Framework/runtime/package manager؛
- ساختار و قابلیت‌های واقعاً موجود؛
- فایل‌های تغییرکرده؛
- تست‌های اجراشده و وضعیت؛
- Known gaps؛
- Current phase = Phase 0؛
- Next phase = Phase 1، status = NOT AUTHORIZED.

`DECISIONS.md`:
- تصمیم‌های مصوب موجود را با تاریخچه نگه دار؛
- تصمیم‌های جدید Phase 0 را با ID، Context، Decision، Consequences و Status ثبت کن؛
- فرضیات را به‌عنوان تصمیم قطعی معرفی نکن؛
- تصمیم معماری متعارض را بدون ADR جدید و مجوز مالک تغییر نده.

`docs/BUILD_LOG.md`:
- ترتیب کار؛
- فرمان دقیق؛
- exit code؛
- خروجی/شواهد؛
- خطاها و اصلاحات؛
- فایل‌های تغییر یافته؛
- وضعیت قبل و بعد.

اگر این اسناد قبلاً وجود دارند، ابتدا آن‌ها را بخوان و Append/Update کن؛ محتوا و تاریخچه موجود را حذف نکن.

## 6. LOOP D — Automated Verification

بعد از تغییرات، بررسی‌ها را با ترتیب منطقی اجرا کن:

1. Formatting/check، اگر پروژه ابزار آن را دارد؛
2. Lint؛
3. Typecheck؛
4. Unit tests موجود؛
5. Build؛
6. تست مستقیم Health handler؛
7. اجرای محلی Vercel Function از طریق `vercel dev` یا ابزار از قبل موجود، فقط اگر Vercel CLI در محیط نصب است و اجرای آن امن/ممکن است؛
8. تست درخواست HTTP واقعی به `/api/health`؛
9. تست Method غیرمجاز؛
10. بررسی اینکه API پاسخ Health در SPA fallback گم نشده باشد.

از افزودن Vercel CLI، Test framework یا dependency جدید صرفاً برای تولید نتیجه PASS خودداری کن. اگر ابزار موجود نیست، آن تست را `NOT RUN` ثبت کن.

### Health tests

حداقل بررسی کن:

- `GET /api/health` → 200 و JSON معتبر؛
- Body شامل `ok: true` و service identifier درست؛
- `POST /api/health` → 405؛
- پاسخ شامل Secret، stack trace یا env value نیست؛
- timestamp معتبر ISO-8601 است؛
- درخواست به API به‌جای HTML fallback، JSON برمی‌گرداند.

اگر از Test runner فعلی استفاده می‌کنی، تست‌ها را در همان ساختار موجود قرار بده. اگر Test runner وجود ندارد، تست دستی/اسکریپت گذرا را صادقانه مستند کن و آن را به‌عنوان Unit Test پایدار معرفی نکن.

## 7. LOOP E — Independent Senior Review / Adversarial Audit

پس از موفقیت تست‌های اولیه، یک بازبینی مستقل انجام بده؛ فرض کن پیاده‌سازی را مهندس دیگری انجام داده و تو Reviewer هستی.

### 7.1 Correctness

- آیا `App.tsx` و Entry point بدون خطا هستند؟
- آیا RTL در کل صفحه و عناصر فرم/ناوبری (در صورت وجود) اعمال شده؟
- آیا مسیر Health دقیقاً همان `/api/health` است؟
- آیا Function از قرارداد Vercel پیروی می‌کند؟
- آیا Build output و مسیرهای API با هم تداخل ندارند؟

### 7.2 Security

- Secret scan روی فایل‌های تغییرکرده و diff؛
- بررسی عدم import کد Firebase Admin/Supabase Admin به Client؛
- بررسی عدم نشت Environment Variables؛
- بررسی عدم افشای stack trace؛
- بررسی Cache و HTTP method؛
- بررسی اینکه Health endpoint هیچ اطلاعات داخلی حساسی برنمی‌گرداند.

### 7.3 Scope

- هیچ Auth/RBAC/Tenant/Database/RLS/Migration/RAG/Voice/CRM/Ticket implementation اضافه نشده باشد؛
- هیچ سرویس خارجی یا حسابی تغییر نکرده باشد؛
- هیچ داده واقعی مشتری یا تجاری وارد نشده باشد؛
- هیچ Dependency، Framework یا package manager بی‌دلیل تغییر نکرده باشد.

### 7.4 Maintainability

- آیا تغییرات کمینه‌اند؟
- آیا Types و error handling صحیح‌اند؟
- آیا کد غیرضروری/تکراری ایجاد شده؟
- آیا مستندات با وضعیت واقعی کد همخوان‌اند؟
- آیا فایل‌های قدیمی/Canonical را اشتباه overwrite کرده‌ای؟

هر اشکال کشف‌شده را در کوچک‌ترین تغییر امن اصلاح کن و تست مربوط را دوباره اجرا کن. چرخه را تکرار کن تا هیچ یافته P0/P1 حل‌نشده‌ای باقی نماند یا مانع خارجی مشخصی وجود داشته باشد. تعداد Loopها و هر اصلاح را ثبت کن. برای عبور مصنوعی از Gate، تست‌ها را حذف یا تضعیف نکن.

## 8. Vercel validation and deployment boundary

- اگر Vercel CLI و پیکربندی محلی آماده است، ابتدا build/preview محلی Function را اعتبارسنجی کن.
- اگر پروژه قبلاً به Vercel متصل است، فقط وضعیت اتصال و تنظیمات موجود را read-only بررسی کن.
- استقرار Preview فقط در صورتی مجاز است که محیط از قبل متصل باشد، در چارچوب پلن/هزینه فعلی باشد، نیازمند افزودن Billing یا تغییر حساب/دامنه/Secrets نباشد و بدون دسترسی به Production انجام شود.
- هر گونه اتصال حساب، ساخت پروژه، اضافه‌کردن Secret واقعی، تغییر Billing، تغییر Domain/DNS یا Production Deploy ممنوع است و باید BLOCKED بماند.
- اگر Deploy واقعی انجام نشده، صریحاً بنویس `REMOTE PREVIEW DEPLOYMENT: NOT RUN` یا `BLOCKED`؛ هرگز Local Vercel Emulation را به‌جای Remote Preview معرفی نکن.

## 9. Git and change safety

- ابتدا `git status` و diff پایه را ثبت کن.
- فقط فایل‌های لازم Phase 0 را تغییر بده.
- هیچ فایل کاربر را حذف یا جابه‌جا نکن.
- هیچ `git reset --hard`، `git clean -fd`، force push یا rewrite history اجرا نکن.
- بدون دستور صریح مالک commit یا push نکن.
- در پایان `git diff --check` و مرور کامل `git diff` انجام بده.
- فایل‌های محیطی و Secrets را وارد Git نکن.

## 10. Deliverables

در پایان حداقل این خروجی‌ها را تحویل بده:

1. کد حداقلی RTL shell، فقط در صورت نیاز؛
2. `GET /api/health`، فقط در صورت سازگاری Scaffold؛
3. `PROJECT_STATE.md`؛
4. `DECISIONS.md`؛
5. `docs/BUILD_LOG.md`؛
6. `PHASE_0_GATE_REPORT_FA.md`؛
7. `PHASE_0_FILE_CHANGE_MANIFEST.md` با مسیر، نوع تغییر و دلیل؛
8. فهرست فرمان‌ها و نتایج واقعی؛
9. فهرست ریسک‌ها، Blockerها و موارد انتقالی به Phase 1؛
10. SHA-256 فایل‌های گزارش/Artifact نهایی، اگر محاسبه واقعی در محیط ممکن است.

### Required Gate report format

```md
# PHASE 0 GATE REPORT
Mission ID:
Execution timestamp (UTC):
Workspace / branch / commit:

## A. Scope and outcome
Status: PASS | PARTIAL | FAIL | BLOCKED
Authorized scope:
Out-of-scope work confirmed not performed:

## B. Scaffold discovered
Framework:
Runtime:
Package manager and lockfile:
Build tool/output:
Existing scripts:
Existing API layout:

## C. Changes made
Files changed:
Reason for each change:
Design decisions:

## D. Commands and test evidence
| Command | Exit code | Result | Evidence |

## E. Health endpoint verification
GET result:
POST result:
JSON/body checks:
Secret exposure check:
Local Vercel emulation:
Remote Preview deployment:

## F. Vercel compatibility
Frontend build:
Function route:
Routing/fallback:
Runtime constraints:

## G. Security and scope audit
Secrets:
Server/client boundary:
No Auth/DB/Migration confirmation:
No external account/billing changes:

## H. Findings
P0:
P1:
P2:
Blocked:
Not Run:

## I. Residual risks and Phase 1 prerequisites
...

## J. Gate decision
PASS / PARTIAL / FAIL / BLOCKED
Evidence-backed rationale:
Next authorized phase: NONE — WAIT FOR OWNER APPROVAL
```

## 11. Gate acceptance criteria

Phase 0 را فقط در صورت وجود شواهد زیر `PASS` اعلام کن:

- Scaffold و ابزارهای واقعی شناسایی و مستند شده‌اند؛
- build فرانت‌اند واقعاً موفق شده است؛
- lint/typecheck در صورت وجود در پروژه واقعاً موفق شده‌اند؛ موارد پیکربندی‌نشده به‌عنوان PASS شمرده نشده‌اند؛
- health function در محیط قابل‌دسترسی واقعاً پاسخ JSON صحیح می‌دهد؛
- سازگاری مسیر API با Vercel بررسی شده است؛
- هیچ Secret واقعی در Source یا Client bundle نشت نکرده است؛
- اسناد Project State/Decisions/Build Log به‌روزند؛
- هیچ یافته Critical/High حل‌نشده‌ای در محدوده Phase 0 وجود ندارد؛
- تغییرات و تست‌ها با شواهد واقعی ثبت شده‌اند.

اگر Remote Preview یا یک Credential/ابزار بیرونی در دسترس نیست، Gate را با وضعیت واقعی `PARTIAL` یا `BLOCKED` صادر کن؛ آن را PASS نکن. تفاوت Local Verification و Remote Deployment را واضح بنویس.

## 12. Stop rule

پس از گزارش Gate متوقف شو.

- Phase 0B را اجرا نکن.
- Phase 1 را اجرا نکن.
- Firebase Auth، Supabase integration، RBAC، Tenant schema یا RLS را پیاده‌سازی نکن.
- هیچ قابلیت محصولی جدید نساز.
- برای مرحله بعد فقط پیشنهاد بده و صریحاً منتظر مجوز مستقل مالک بمان.

**اکنون Loop A را شروع کن؛ ابتدا فقط Discovery و Baseline. تا قبل از پایان بررسی مستندات و Scaffold، هیچ فایل کدی را تغییر نده.**

---

# بخش دوم — اسناد مرجع اصلی بستهٔ Bootstrap

محتوای زیر از هشت فایل داخل `00_BOOTSTRAP_PHASE0.zip` استخراج شده است. متن هر سند با نام اصلی خودش حفظ شده است. سند کوتاه قدیمی Phase 0 فقط برای سابقه نگهداری می‌شود و دستور اجرایی اصلی محسوب نمی‌شود.


---

## منبع 01 — `00_PROJECT_CONTEXT_FA.md`

# 00 — Project Context & Non-Negotiable Decisions

## 1. Product identity
**Working name:** RADMUX AI Support & Sales OS  
**Product type:** Multi-tenant B2B SaaS  
**Primary locale:** Persian (`fa-IR`) with complete RTL support  
**Deployment:** Vercel frontend + Vercel Node.js Serverless Functions  
**Identity provider:** Firebase Authentication  
**System of record:** Supabase PostgreSQL

## 2. Product mission
Provide each business with a private support/sales workspace. Its customers log in, start a real-time voice session or text conversation, create and track tickets, and review their own interaction history. Business staff manage customers, calls, tickets, knowledge, agents, analytics, team permissions, audit history and usage. The product does not depend on a phone number or WhatsApp number for the core voice experience.

## 3. Confirmed architecture decisions
| Concern | Decision |
|---|---|
| Tenant model | Multi-tenant SaaS; strict tenant isolation |
| Frontend | React + TypeScript using the actual Google AI Studio scaffold; Vercel deployment |
| Backend | Stateless Node.js Vercel Functions; no permanently running application server |
| Authentication | Firebase Authentication; no Firebase Phone Auth in MVP |
| Firebase services | Firebase Auth, optional App Check, optional FCM, optional Analytics only |
| Data | Supabase PostgreSQL is the single source of truth for all domain records |
| File storage | Supabase Storage, private buckets |
| Vector search | Supabase PostgreSQL + pgvector |
| Realtime updates | Supabase Realtime where justified and correctly scoped |
| Firebase database/storage | Do not use Firestore, Firebase Realtime Database or Cloud Storage as product persistence |
| Firebase compute/hosting | Do not use Firebase Cloud Functions, Firebase Hosting or Firebase App Hosting |
| AI | Gemini Live for voice; server-side Gemini APIs for RAG/orchestration |
| Knowledge | Tenant-scoped, versioned RAG; no fine-tuning in MVP |
| Memory | Tenant/customer-scoped facts and episodic summaries with provenance |
| Events | Append-only events + transactional outbox + graph projections |
| Background work | Vercel Serverless Functions triggered by Vercel Cron; optional Vercel Queues only after current availability/plan review |
| Architecture | Modular monolith in a serverless deployment; split services only after evidence and ADR |

## 4. Product boundaries
### In scope
- Tenant onboarding, workspace settings and tenant-aware domains.
- Customer and staff accounts.
- Firebase Auth identity, app-level RBAC and Supabase RLS.
- Voice calls, text chat, conversations, transcripts and summaries.
- Tickets, staff assignment and escalation.
- Tenant knowledge ingestion, document versions, extraction, embeddings and hybrid retrieval.
- Evidence-grounded Persian answers and out-of-scope refusal.
- Customer memory, event timeline and graph visualization.
- AI agent settings, policies, evaluations, audit, analytics and usage metering.
- Vercel deployment, preview/staging/production environments and serverless API routes.

### Explicitly excluded from MVP
- Outbound PSTN/telephone calling.
- WhatsApp/Instagram/Telegram integrations.
- Firebase Firestore, Firebase Realtime Database, Firebase Cloud Storage, Firebase Hosting, Firebase App Hosting and Firebase Cloud Functions.
- Firebase Phone Authentication / SMS OTP.
- Supabase Auth as the primary application identity provider. Firebase Auth is primary; Supabase accepts Firebase JWTs through its third-party Auth integration.
- Autonomous order changes, refunds, price changes or inventory changes without separately authorized backend tools.
- Fine-tuning, Neo4j, Kubernetes and microservice fleet.

## 5. Firebase usage policy
Use Firebase only where it provides a clear Google-native, no-cost or quota-based benefit:
- Firebase Authentication: email/password and Google sign-in; avoid phone/SMS authentication.
- Firebase App Check: optional defense-in-depth after the web attestation provider and quotas are verified.
- Firebase Cloud Messaging: optional web push notifications; not the source of truth for notifications.
- Google Analytics for Firebase: optional coarse product analytics; never send PII, transcripts, customer IDs, ticket content or business secrets.

All Firebase free/no-cost quotas and feature availability must be verified against the current plan. Do not enable a Firebase feature that requires paid billing without an ADR and explicit approval. If a Firebase capability becomes paid or exceeds its no-cost quota, use the corresponding Supabase capability or disable the optional feature. Never silently enable Blaze billing.

## 6. Core product principles
1. Tenant isolation first: server authorization + RLS + database constraints.
2. Evidence before answer: every factual business response must be supported by active tenant-authorized data or verified tool output.
3. No fabricated operations: never claim success until backend confirms success.
4. Human escalation: unsupported, conflicting or sensitive requests can be escalated.
5. One customer timeline across voice, chat, tickets and events.
6. Auditable AI: store model/provider, prompt version, source IDs, tool calls, validations, latency and reported usage; minimize raw sensitive content.
7. Persian-first accessible RTL UX.
8. Small verified increments: no phase progresses while its required gate fails.
9. Stateless backend: no correctness-critical state in Vercel function memory.
10. GitHub repository is the durable source of truth; AI Studio chat is not project memory.

## 7. Identity model
- Firebase UID is a string and is the external identity subject.
- Maintain an internal `app_users` UUID and map it uniquely to `firebase_uid`.
- Store tenant memberships and business roles in Supabase, not Firebase custom claims.
- The only required Supabase Postgres role custom claim for the Firebase JWT integration is `role: authenticated`, following current Supabase guidance.
- Do not use `auth.uid()` assuming Firebase UID is a UUID. RLS policies must compare the validated JWT `sub` claim to `app_users.firebase_uid`, or use a reviewed helper that does so.
- Never trust tenant_id or staff role sent by the browser.

## 8. Definition of done
A production claim is allowed only after the deployment-specific tests in `10_TESTING_QUALITY_GATES_FA.md` pass. A visual preview or successful build is not production readiness.

---

## منبع 02 — `02_ARCHITECTURE_FA.md`

# 02 — Target Architecture: Firebase + Supabase + Vercel Serverless

## 1. Architecture style
Use a Modular Monolith deployed as stateless Node.js Serverless Functions on Vercel. Keep domain modules and use cases independent from infrastructure providers. Do not create independent microservices in the MVP. Do not run a permanently listening Express server, persistent Node process, in-memory queue or stateful worker on Vercel.

Google AI Studio Build is the authoring environment. Vercel is the deployment and backend runtime. Inspect the actual AI Studio scaffold, package manager and scripts first. Prefer React + TypeScript/Vite frontend with root `/api` Vercel Functions if that is the generated scaffold. If AI Studio generated a different supported scaffold, adapt it to Vercel without replacing the framework unnecessarily. Never deploy a long-running `app.listen()` server as if it were a serverless function.

## 2. Provider responsibility matrix
| Capability | Provider | Rule |
|---|---|---|
| User sign-in / identity | Firebase Authentication | Primary identity provider; email/password and Google sign-in initially |
| App attestation | Firebase App Check | Optional defense-in-depth; verify provider quotas and test before enforcing |
| Push notification delivery | Firebase Cloud Messaging | Optional; notification state remains in Supabase |
| Product analytics | Google Analytics for Firebase | Optional; aggregate/non-PII only |
| Domain records / CRM / events | Supabase PostgreSQL | Single source of truth |
| Files, recordings, documents | Supabase Storage | Private buckets and RLS/storage policies |
| Embeddings / vector search | Supabase Postgres + pgvector | Tenant/status/version filters enforced before retrieval |
| Realtime application updates | Supabase Realtime | Only scoped channels and subscriptions |
| Frontend hosting | Vercel | Static/React output or framework-native deployment |
| Backend/API | Vercel Node.js Functions | All privileged operations server-side |
| Scheduled jobs | Vercel Cron -> serverless handler | Durable state in Supabase; bounded batches |
| Durable queue | Supabase outbox/job tables; optionally Vercel Queues | Do not rely on beta/plan-dependent queue without verification |
| AI | Gemini APIs | Provider adapter; no permanent API secret in browser |

## 3. Services explicitly not used
Do not use Firebase Firestore, Firebase Realtime Database, Firebase Cloud Storage, Firebase Hosting, Firebase App Hosting or Firebase Cloud Functions for the MVP. Firestore may offer a no-cost quota, but it is intentionally excluded as a second system of record. All relational business data, documents, recordings, embeddings and realtime persistence belong in Supabase. Do not use Firebase Phone Auth because SMS is billed and phone linkage is not required.

## 4. Logical layers
1. Presentation: customer portal, tenant staff console, platform console.
2. Client identity: Firebase Auth SDK; Firebase ID token; optional App Check token.
3. Transport: Vercel HTTP Functions; direct Gemini Live connection with server-authorized ephemeral credentials where supported; optional Vercel WebSocket Function relay only when required and validated.
4. Identity/policy: Firebase Admin token verification, tenant membership lookup, RBAC, quota and App Check verification.
5. Application layer: tenant-aware use cases and transactions.
6. Domain layer: customers, conversations, calls, tickets, knowledge, agents, events, usage.
7. Infrastructure: Supabase PostgreSQL/Storage/Realtime/pgvector, Gemini adapters, Vercel Cron/Queues and FCM adapter.

## 5. Runtime topology
### Normal HTTP request
Browser -> Vercel Function -> verify Firebase ID token with Firebase Admin SDK -> resolve app_user and tenant membership in Supabase -> authorize use case -> access Supabase -> return response.

For user-scoped Supabase reads, Realtime and Storage access, use the Firebase ID token through Supabase's official Firebase third-party Auth integration so RLS can apply. Follow the current integration setup, including the `role: authenticated` JWT custom claim. The `service_role` key is used only by server-side Vercel functions for narrowly defined privileged workflows after explicit authorization; never expose it to the browser.

### Firebase identity provisioning
- Client signs in through Firebase Auth.
- Client obtains Firebase ID token.
- Vercel `/api/v1/identity/bootstrap` verifies the ID token using Firebase Admin SDK.
- Server ensures required custom claim `role: authenticated` exists while preserving other approved custom claims; it must not place tenant roles or tenant IDs in claims.
- Client refreshes the ID token.
- Server creates/updates the internal `app_users` record keyed by `firebase_uid`.
- Tenant membership is created by an authorized tenant-onboarding use case.

### Voice
Preferred: Vercel Function authorizes customer/tenant/quota, creates persisted call/session rows, and issues a short-lived Gemini credential/config only if supported by the selected Live API model/account. Browser connects directly to Gemini Live; permanent Gemini API key never reaches the client.

Fallback: Vercel WebSocket Function relay, subject to current platform limits, maximum function duration, cost, connection behavior and real concurrency tests. Vercel WebSocket support is currently documented as generally available (verify current docs at implementation). Do not keep correctness-critical state in a function's memory; persist session metadata in Supabase. Session resumption must not assume that a later connection lands on the same function instance.

### Background jobs
- Business transaction writes the domain change and outbox/job record in one Supabase transaction.
- Vercel Cron invokes protected `/api/internal/cron/dispatch` or a specific job handler.
- Handler claims a bounded batch using leases/`FOR UPDATE SKIP LOCKED`, processes it, and commits status/checkpoint.
- Every job has tenant context, attempt count, idempotency key, next retry time and terminal failure status.
- If Vercel Queues is enabled and appropriate for the plan, place it behind a queue adapter. Baseline correctness must not depend on optional Queues availability.
- Do not use process memory, `setInterval`, unawaited promises or an always-on worker for durable work.

## 6. Module boundaries
- identity: Firebase Auth adapter, Firebase Admin verifier, app_users mapping, identity bootstrap.
- tenants: workspace lifecycle, settings and domain routing.
- authorization: RBAC, tenant membership, policy evaluation.
- customers: profiles, contacts, tags, notes, consents and segments.
- conversations: thread lifecycle, participants and messages.
- voice: Gemini Live adapter, session lifecycle, transcripts and finalization.
- tickets: status, assignments, comments and SLA.
- knowledge: upload, extraction, versioning, chunking and indexing.
- retrieval: tenant-scoped hybrid search and evidence selection.
- ai-orchestrator: intent, context, policy, response generation.
- ai-tools: allowlisted server-side operations.
- memory: provenance-aware facts and episodic summaries.
- events: append-only events, outbox and projections.
- graph: entity relationships and timeline read models.
- analytics: tenant-safe metrics.
- usage-billing: quotas, usage ledger and subscription interfaces.
- notifications: in-app and FCM adapter.
- audit: security/admin activity.

## 7. Vercel API rules
- Use Node.js runtime for Firebase Admin SDK, provider SDKs and database operations unless a specific route has been verified with Edge runtime.
- Use small, stateless route handlers in `/api/**` for the Vite/React scaffold, or framework-native route handlers when the existing scaffold requires them.
- Keep handlers thin; call shared application services.
- Set bounded `maxDuration` per function where needed; avoid a generic large duration for every endpoint.
- Configure function region near the Supabase region.
- Use Vercel environment variables for server secrets; separate Preview/Staging/Production values.
- Verify Vercel plan limits and current pricing. Do not assume Hobby and Pro have identical function duration, Cron frequency, WebSocket or deployment features.

## 8. Data flow: customer message
1. Verify Firebase ID token and, where enabled, App Check token.
2. Resolve firebase_uid -> app_users.id.
3. Resolve tenant membership/customer relationship from Supabase; reject browser-supplied role/tenant claims.
4. Load only approved tenant policy and minimum required context.
5. Classify intent and business scope.
6. Retrieve active, published, authorized tenant knowledge.
7. Validate evidence sufficiency and source conflicts.
8. Generate answer or request allowlisted tool call.
9. Validate tool schema, tenant/customer/role access, business rules and idempotency.
10. Execute tool server-side; verify result.
11. Validate final answer against evidence/tool output.
12. Persist messages, AI trace, events and usage through transaction/outbox.

## 9. Data flow: document ingestion
Browser requests upload intent -> Vercel validates user/tenant/quota and issues private Supabase upload path -> Supabase Storage -> ingestion job row/outbox -> Vercel Cron/Queue-triggered serverless function -> file validation and extraction -> chunking -> embeddings -> pgvector + keyword index -> test queries -> admin publication. Statuses: uploaded, processing, needs_review, published, failed, archived.

## 10. Consistency and events
Use Supabase transactions for core state changes. Use Transactional Outbox for durable downstream work. Consumers are idempotent. Event log is append-only; timeline, graph and analytics are projections. A client callback is never the authoritative source of a state transition.

## 11. Architecture quality attributes
- No cross-tenant access in APIs, RLS, Storage, Realtime, vector search, cache or background jobs.
- Stateless Vercel functions; durable state in Supabase.
- Provider adapters prevent Firebase/Supabase/Gemini SDK types leaking into domain logic.
- Voice failure cannot corrupt existing chat/ticket data.
- Per-tenant quotas, rate limits and usage metering.
- Structured logs with request/trace/tenant (non-sensitive) identifiers; no secrets/audio payloads.
- Portability: app domain layer must not depend on Vercel-specific APIs.

## 12. Required ADRs
Firebase Auth + Supabase third-party JWT integration; Firebase product allowlist; Vercel serverless topology; AI Studio scaffold adaptation; Gemini Live connection pattern; Vercel Cron/Queues; recording consent/retention; data deletion; model/provider selection; multi-tenant strategy; billing and quotas.

---

## منبع 03 — `04_REPOSITORY_STRUCTURE_FA.md`

# 04 — Repository Structure and Engineering Conventions

## 1. Scaffold-first, Vercel-compatible rule
Inspect the actual Google AI Studio generated project before changing it. Preserve a working React/TypeScript scaffold and package manager. The target deployment is Vercel. For a React/Vite scaffold, use Vercel static frontend output plus root `/api` Node.js Serverless Functions. If the scaffold is framework-based, use that framework's Vercel-native serverless route mechanism. Do not introduce a permanent Express listener or assume AI Studio's preview server is the production backend.

## 2. Target structure (adapt to scaffold)
```text
radmux-support-os/
├── api/                              # Vercel Node.js Serverless Functions
│   ├── v1/
│   │   ├── identity/bootstrap.ts
│   │   ├── tenants/index.ts
│   │   ├── customers/index.ts
│   │   ├── conversations/index.ts
│   │   ├── voice/sessions.ts
│   │   ├── tickets/index.ts
│   │   ├── knowledge/documents.ts
│   │   └── events/index.ts
│   └── internal/
│       └── cron/dispatch.ts
├── src/
│   ├── app/                           # app shell/router
│   ├── components/
│   ├── features/
│   │   ├── auth/                      # Firebase client Auth
│   │   ├── tenants/
│   │   ├── customers/
│   │   ├── conversations/
│   │   ├── voice/
│   │   ├── chat/
│   │   ├── tickets/
│   │   ├── knowledge/
│   │   ├── agents/
│   │   ├── events/
│   │   ├── graph/
│   │   └── analytics/
│   ├── lib/
│   │   ├── firebase/client.ts
│   │   ├── supabase/client.ts
│   │   └── api-client.ts
│   ├── shared/
│   │   ├── schemas/
│   │   ├── types/
│   │   └── utils/
│   └── styles/
├── server/                            # shared server-only application code
│   ├── auth/firebase-admin.ts
│   ├── auth/verify-firebase-token.ts
│   ├── auth/app-check.ts
│   ├── supabase/user-client.ts
│   ├── supabase/admin-client.ts
│   ├── modules/
│   ├── providers/gemini/
│   ├── jobs/
│   ├── security/
│   └── observability/
├── supabase/
│   ├── migrations/
│   ├── seed.sql
│   └── tests/
├── docs/
│   ├── architecture/
│   ├── adr/
│   ├── api/
│   ├── runbooks/
│   └── ai/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── security/
│   ├── e2e/
│   └── ai-evals/
├── scripts/
├── public/
├── .env.example
├── vercel.json
├── README.md
├── PROJECT_STATE.md
├── DECISIONS.md
└── package.json
```

## 3. Module conventions
Each module should separate domain rules, application use cases, infrastructure adapters, schemas and tests. Route handlers in `api/` should only parse/validate request, authenticate, resolve authorization context, invoke a use case and serialize the response. Business logic must not be embedded in route files or React components.

## 4. Serverless-specific conventions
- No `app.listen()`, persistent Express server, in-memory job queue or correctness-critical global mutable state.
- A Vercel Function invocation must be independently executable from persisted state.
- Every background job must have idempotency key, lease/lock, bounded batch, retry count, next-attempt timestamp and terminal failure handling.
- No unawaited background promises after returning an HTTP response.
- Use Vercel Cron/optional Queues to invoke bounded serverless handlers.
- Never assume a later WebSocket reconnect reaches the same function instance.
- Use database/managed shared storage for session state, locks and coordination.
- Match function regions to Supabase data region where possible.

## 5. Firebase conventions
- Firebase client config is public configuration, not a secret; restrict its API key in Google Cloud Console and configure authorized domains.
- Firebase Admin SDK is server-only and may only be imported by Vercel Function/server modules.
- Keep Firebase Auth UID as `string`; never assume it is a UUID.
- Use Firebase Auth for login; do not add Firebase Firestore, Storage, Cloud Functions or Hosting SDKs.
- Never send PII, transcript or message body to Firebase Analytics.

## 6. Supabase conventions
- Supabase Postgres is the single source of truth.
- Browser Supabase client uses Firebase ID token through official third-party Auth integration and RLS.
- Server user-scoped client forwards the verified user's Firebase JWT when RLS should apply.
- `SUPABASE_SERVICE_ROLE_KEY` is server-only and bypasses RLS; use only after explicit backend authorization.
- All migrations and RLS tests are committed to Git.

## 7. Naming and code quality
- TypeScript strict mode; avoid unexplained `any`.
- Explicit types for public service interfaces.
- Zod/shared schemas at boundaries.
- No direct DB/provider calls from presentational components.
- No cross-module access to another module's private implementation.
- Structured logs and stable error codes.

## 8. Git conventions
- GitHub is source of truth; AI Studio chat is not.
- Small commits per verified vertical slice.
- Commit pattern: `feat(scope): ...`, `fix(scope): ...`, `test(scope): ...`, `docs(scope): ...`.
- Never commit `.env`, tokens, Firebase service account, Supabase service role, audio or customer data.
- Maintain `PROJECT_STATE.md`, `DECISIONS.md` and `docs/BUILD_LOG.md`.

---

## منبع 04 — `11_ROADMAP_AND_PHASES_FA.md`

# 11 — Implementation Roadmap and Phase Prompts

## Execution rule
One phase at a time. After the gate, stop and report. The user explicitly authorizes the next phase. A failing/blocked required test means remain in current phase.

## Phase 0 — Discovery and Vercel-compatible foundation
Inspect AI Studio scaffold, package manager, runtime, existing source, deployment adapter and docs. Create state/ADR/log files, env example, minimal RTL shell and health Function. Do not build auth/domain features yet.
Gate: frontend build + Vercel Function deploy/health route + lint/typecheck pass; no secrets.

## Phase 1 — Firebase Auth + Supabase third-party integration + tenancy
Implement Firebase email/password and Google sign-in; no phone Auth. Configure Firebase Admin verification in Vercel. Add identity bootstrap to set/preserve `role: authenticated` custom claim and map string Firebase UID into `app_users`. Register Firebase project in Supabase third-party Auth. Implement tenant/membership/RBAC schema, RLS using `auth.jwt()->>'sub'` string and issuer/audience checks. Gate requires negative cross-tenant tests through API and Supabase Data API/Storage.

## Phase 2 — CRM and customer portal
Customer profiles, staff customer list/detail, own-history access, notes/tags, timeline and responsive customer dashboard. Gate: customer and staff role access tests; no mock metrics presented as real.

## Phase 3 — Conversations and text chat
Persisted text conversations/messages, realtime where justified, pagination, retries and human handoff. Gate: end-to-end chat, tenant isolation, idempotency.

## Phase 4 — Ticketing
Ticket lifecycle, assignment, replies, internal notes, SLA and notifications. Gate: internal-note non-disclosure, role/status tests, history audit.

## Phase 5 — Knowledge ingestion and RAG
Supabase private upload, extraction, versioning, chunking, embedding, pgvector + keyword retrieval, source citation and admin test console. Gate: Persian retrieval dataset, tenant isolation, stale/conflict/missing evidence abstention.

## Phase 6 — AI chat orchestration
Intent/scope, customer context, retrieval, evidence validator, response generation, refusal/handoff and tool registry. Gate: AI regression dataset passes thresholds; unsupported queries abstain.

## Phase 7 — Gemini Live voice
Session bootstrap via Vercel, direct ephemeral credential if supported, otherwise controlled Vercel WebSocket relay after plan/limit tests. Implement mic, transcript, barge-in, reconnect, resume, call finalization and usage. Gate: real browser/device tests, no mock voice claimed as real.

## Phase 8 — Customer memory, events and graph
Structured/episodic memory with provenance, append-only events, transactional outbox, serverless projections, timeline and React Flow graph. Gate: idempotency, rebuild, isolation, graph correctness.

## Phase 9 — AI admin, Firebase optional services and observability
Agent versions, tool permissions, guardrails, evaluations, usage dashboard, audit; enable optional App Check, FCM and Analytics only when current quotas/pricing/privacy review passes. Gate: role enforcement, no PII in Analytics, rollback and usage correctness.

## Phase 10 — Production hardening
Vercel Preview/Staging/Production setup, secret separation, serverless limits, Cron reliability, backup/restore, monitoring, load/security tests, deletion/retention runbooks. Gate: all production readiness checks pass.

## Phase report
```md
# Phase N Report
Status: PASS | FAIL | BLOCKED
Scope:
Implemented:
Files changed:
Migrations:
Vercel Functions/routes changed:
Tests executed:
Actual results:
Manual verification:
Security checks:
Defects fixed:
Known limitations:
Commit:
Updated PROJECT_STATE:
Next authorized phase: NONE (wait for explicit approval)
```

---

## منبع 05 — `13_CONTEXT_AND_PROGRESS_PROTOCOL_FA.md`

# 13 — Persistent Context and Progress Protocol

## 1. Source of truth
Conversation context is not project state. GitHub repository is the source of truth. Keep project state, decisions, build log and ADRs in the repository so a new AI Studio session or engineer can resume safely.

## 2. Required files
### `PROJECT_STATE.md`
Current phase, Gate, last completed phase/commit, active objective, implemented modules, Firebase project integration status, Supabase migration status, Vercel deployment/preview status, real test commands/results, known blockers, next allowed action and explicit stop state.

### `DECISIONS.md`
Append decision ID/date/reason/owner and ADR link. Provider choice must remain Firebase Auth + Supabase data/storage + Vercel serverless unless an approved ADR changes it.

### `docs/BUILD_LOG.md`
Chronological changes, test evidence, errors/fixes, deployments and limitations. Never log secrets, full customer messages, tokens or audio.

### `docs/adr/NNNN-title.md`
Context, options, decision, consequences, cost/security impact and revisit triggers.

## 3. Before every task
Read `PROJECT_STATE.md`, `DECISIONS.md`, relevant architecture docs, recent build log, package scripts and Git diff. Summarize current state and do not repeat answered questions.

## 4. After every code change
Run relevant tests, record real output, update migration status, verify Vercel-compatible build, update state and log, record unresolved risk. Do not mark PASS if the test did not run.

## 5. Handoff format
```md
## Handoff
Project:
Current phase:
Gate status:
Git commit:
Firebase Auth status:
Supabase migration status:
Vercel Preview status:
Implemented:
Tests actually passed:
Tests failed/blocked/not run:
Current blocker:
Relevant files:
Next authorized action:
Actions explicitly not allowed:
```

## 6. Stop rules
Stop after the current phase report. Never auto-start next phase. No production deploy, destructive migration, paid Firebase service activation, plan upgrade, external purchase or customer-data import without explicit approval. Do not use real customer data in tests unless authorized and privacy requirements are met.

---

## منبع 06 — `14_ENVIRONMENT_AND_DEPLOYMENT_FA.md`

# 14 — Environment, Secrets and Vercel Deployment

## 1. Hosting topology
- Frontend: Google AI Studio generated React app deployed to Vercel.
- Backend: Node.js Vercel Serverless Functions under `/api/**` (or framework-native Vercel routes when using a Vercel-supported framework).
- Domain/CDN/WAF: Vercel's built-in platform and optional Cloudflare DNS/WAF; do not proxy in a way that breaks WebSocket/streaming without tests.
- Database: Supabase PostgreSQL.
- File storage: Supabase Storage.
- Auth: Firebase Authentication.
- AI: Gemini API.

## 2. Firebase product allowlist
Allowed: Firebase Authentication (email/password and Google sign-in), optional App Check, optional FCM, optional Google Analytics for Firebase with strictly non-PII events. Do not enable Firebase Phone Auth, Firestore, Realtime Database, Cloud Storage, Cloud Functions, Hosting or App Hosting for MVP. Any paid Firebase feature requires explicit approval and an ADR; the default is to implement equivalent persistence/storage/compute through Supabase or Vercel.

## 3. Environment variables
Public client config (safe to expose, but restrict Firebase API key by allowed APIs/domains):
```dotenv
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_MEASUREMENT_ID=
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
VITE_APP_CHECK_SITE_KEY=
```

Server-only Vercel secrets:
```dotenv
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
GEMINI_API_KEY=
GEMINI_LIVE_MODEL=
GEMINI_TEXT_MODEL=
GEMINI_EMBEDDING_MODEL=
CRON_SECRET=
JOB_SIGNING_SECRET=
SESSION_ENCRYPTION_KEY=
APP_BASE_URL=
```
Do not use a public prefix for any server-only value. Add only names/placeholders to `.env.example`; never put real credentials in repository or AI prompt.

## 4. Local/staging/production separation
Use separate Firebase projects and Supabase projects (or strictly separated environments) for dev/staging/prod where practical. Vercel Preview, Staging and Production environment variables must be distinct. Use synthetic data locally. Configure Firebase authorized domains for localhost, Vercel Preview domain policy and production domain. Restrict Firebase API key and OAuth redirect origins.

## 5. Vercel serverless implementation
- For a Vite React scaffold, build to `dist`; API functions live in root `/api` and use Node.js runtime.
- Do not deploy `server/index.ts` with `app.listen()` as a permanent server.
- Keep each Function stateless and bounded. Persist all business/session/job state in Supabase.
- Set function region near Supabase database region.
- Use `maxDuration` only for routes that need it; verify current plan limit. Split large ingestion into resumable batches.
- Protect Cron routes using `CRON_SECRET`; do not assume URL secrecy alone is sufficient.
- Use Vercel Cron to dispatch bounded jobs. Optional Vercel Queues may be used only after verifying current beta/GA status, plan support and pricing. The Supabase outbox remains the durable source of truth.
- WebSocket functions are optional for Gemini relay; verify current plan duration and concurrency. Prefer direct Live API ephemeral credentials where supported.

## 6. Suggested Vercel configuration for Vite scaffold
Start with the Vercel dashboard's Vite framework detection. Only add a fallback rewrite if SPA deep links fail. Keep `/api/**` function routes higher priority than static fallback. Do not add custom legacy `builds` configuration unless the selected Vercel framework specifically requires it. A minimal `vercel.json` can define Cron schedule and function durations after limits are confirmed.

## 7. Deploy workflow
1. Commit source to GitHub.
2. Import repository into Vercel.
3. Configure Preview environment secrets.
4. Deploy Preview and run API health/auth integration tests.
5. Configure Supabase URLs/project and Firebase third-party auth integration.
6. Apply migrations to staging only; run RLS/security tests.
7. Add production secrets only after approval.
8. Deploy production with migration/rollback plan.
9. Verify health, Auth, RLS, Storage, voice and Cron smoke tests.

## 8. Backups and recovery
Define Supabase backup/PITR based on chosen plan; object storage export/backup; restore to disposable environment. Record RPO/RTO. A backup is not proven until a restore has been tested.

## 9. Cost controls
- Firebase: no phone SMS; no Firestore/Storage/Functions/Hosting. Monitor optional Firebase quotas.
- Supabase: monitor DB/storage/egress/realtime/compute quotas and choose plan based on current pricing.
- Vercel: monitor function invocations, active CPU, duration, bandwidth, Cron and WebSocket usage; plan limits vary.
- Gemini: meter provider-reported input/output usage and per-call cost.
- Add per-tenant quotas and hard stop/soft warning thresholds.

---

## منبع 07 — `START_HERE_FA.md`

# RADMUX AI Studio — بسته شروع مرحله‌ای نسخه 3.1

این بسته فقط برای شروع Phase 0 است؛ عمداً فایل‌های حجیم و اسناد تجاری در آن نیستند.

## روش استفاده
1. فقط `00_BOOTSTRAP_PHASE0.zip` را در Google AI Studio Build Mode بارگذاری کن.
2. متن `PHASE_0_EXECUTION_PROMPT_FA.md` را به‌عنوان پیام اجرا ارسال کن.
3. فقط Phase 0 را انجام بده و در Gate متوقف شو.
4. بعد از گزارش Phase 0، بسته بعدی را فقط در صورت نیاز بارگذاری کن.

## بسته‌های بعدی
- `01_PRODUCT_ARCHITECTURE.zip`: نیازمندی‌ها، UI، داده و API.
- `02_AI_KNOWLEDGE_AND_BUSINESS.zip`: RAG، Voice و داده‌های اولیه آراسب.
- `03_SECURITY_OPERATIONS_AND_DEPLOYMENT.zip`: امنیت، تست، استقرار و اپراتوری.

## اسناد خام آراسب
PDFها و DOCXهای اصلی عمداً جدا نگه داشته شده‌اند. آن‌ها را فقط در Phase 0B، هر بار یک فایل، بارگذاری کن.

**مهم:** هرگز همه بسته‌ها یا PDFهای اصلی را هم‌زمان ضمیمه نکن. اگر حتی یک فایل مستقل هم token limit داد، باید آن را به بخش‌های کوچک‌تر تبدیل کرد.

---

## منبع 08 — `PHASE_0_EXECUTION_PROMPT_FA.md`

# دستور اجرای Phase 0 در Google AI Studio Build Mode

تو تیم مهندسی RADMUX AI Support & Sales OS هستی. محصول نهایی یک SaaS چندمستاجری فارسی و RTL برای پشتیبانی و فروش است؛ اما در این نوبت فقط Phase 0 مجاز است.

## منابع
- فقط فایل‌های همین بسته و Scaffold فعلی پروژه را بررسی کن.
- فرض نکن به ZIPهای دیگر یا فایل‌های محلی کاربر دسترسی داری.
- همه مستندات آینده را یک‌جا درخواست یا بارگذاری نکن.
- فایل‌ها را فایل‌محور بررسی کن؛ متن کامل همه اسناد را در پاسخ بازتولید نکن.

## تصمیمات ثابت
- Hosting: Vercel؛ Backend: Node.js Vercel Serverless Functions.
- Identity: Firebase Authentication.
- Database: Supabase PostgreSQL، منبع حقیقت داده‌های دامنه.
- Storage: Supabase Storage خصوصی؛ Vector search: Supabase pgvector.
- AI: Gemini؛ در فاز مربوطه Gemini Live و RAG.
- GitHub منبع حقیقت کد و مستندات پایدار است.
- Firebase Firestore، Realtime Database، Cloud Functions، Firebase Hosting و Phone Auth برای MVP ممنوع‌اند، مگر با ADR و تأیید کاربر.

## مأموریت — فقط Phase 0
1. Scaffold و ساختار پروژه را بررسی کن.
2. framework، runtime، package manager، build scripts و ساختار API را شناسایی کن.
3. سازگاری Vercel را ارزیابی کن.
4. `PROJECT_STATE.md`، `DECISIONS.md` و `docs/BUILD_LOG.md` را ایجاد/به‌روز کن.
5. در صورت سازگاری، فقط RTL app shell حداقلی و `/api/health` را بساز.
6. lint، typecheck، tests و build را واقعاً اجرا و خروجی دقیق را ثبت کن.
7. تست اجرا نشده را `NOT RUN` و مورد نیازمند credential را `BLOCKED` اعلام کن.
8. گزارش شواهد و ریسک‌ها را ارائه بده.
9. در پایان متوقف شو و برای فاز بعد اجازه بگیر.

## ممنوعیت‌ها
- هنوز Auth، دیتابیس دامنه، RAG، Voice، تماس، تیکت، Dashboard کامل یا داده تجاری را نساز.
- همه اسناد دانش را در system prompt یا context دائمی تزریق نکن.
- ادعای اجرای تست یا PASS بدون اجرای واقعی ممنوع است.
- ساختار موجود را بدون بررسی بازنویسی نکن.

## قالب گزارش
Scaffold discovered؛ Changes made؛ Commands executed؛ Tests (PASS/FAIL/NOT RUN/BLOCKED)؛ Vercel compatibility؛ Risks؛ Phase 0 Gate.

اکنون فقط Phase 0 را اجرا کن.

---

# بخش سوم — اعلامیهٔ کنترل نهایی برای Agent

پیش از شروع کار، موارد زیر را در خروجی خود تأیید کن:

1. این فایل را به‌عنوان بستهٔ یکپارچهٔ منابع Phase 0 دریافت کرده‌ای؛ ZIP یا فایل جداگانه‌ای برای اجرای همین مأموریت لازم نیست.
2. پرامپت اجرایی کامل v2.0 در بخش اول، دستور اجرایی حاکم است.
3. اسناد بخش دوم منابع مرجع‌اند و محتوای آن‌ها نباید بی‌اجازه بازنویسی یا حذف شود.
4. وضعیت واقعی Repository باید قبل از هر تغییر بررسی شود.
5. در ابتدای کار فقط Discovery و Baseline مجاز است؛ قبل از تکمیل آن، تغییر کد ممنوع است.
6. دامنه فقط Phase 0 است؛ Phase 0B و Phase 1 بدون مجوز مستقل اجرا نمی‌شوند.
7. هیچ تست، اتصال، استقرار یا موفقیتی که واقعاً رخ نداده است نباید PASS گزارش شود.

**اکنون فقط Loop A از پرامپت اجرایی بخش اول را شروع کن: مستندات را بررسی کن، Repository را کشف کن و Baseline را ثبت کن. پیش از ارائهٔ گزارش Discovery/Baseline و تعیین شکاف‌ها، هیچ فایل کدی را تغییر نده.**
