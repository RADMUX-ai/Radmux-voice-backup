# ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md — ممیزی و تفکیک متغیرهای محیطی

> **اعلامیه مرجع (به‌روزرسانی V1 — 2026-11-25):** بخش‌های فاز ۰ زیر صرفاً جهت حفظ سابقه تاریخی نگهداری شده‌اند. قرارداد مرجع و به‌روز تمام متغیرهای محیطی Production در سند **`docs/operations/VERCEL_PRODUCTION_ENV_CONTRACT.md`** نگهداری می‌شود. فایل **`.env.example`** عمداً به‌صورت **AI-Studio-Preview-Safe** تنظیم شده است (تنها فلگ‌های fail-closed سندباکس فعال هستند و اسرار Production کامنت شده‌اند تا محیط Preview هرگز درخواست کلیدهای Production نکند). هیچ پروژه Staging مجزایی در Supabase ایجاد نمی‌شود و جداسازی کامل میان Preview و Vercel Production الزامی است.

---

## سابقه تاریخی — ممیزی اولیه Phase 0

**پروژه:** RADMUX AI Support & Sales OS × ARASB DIESEL  
**فاز تاریخی ثبت‌شده:** `Phase 0 — Discovery & Vercel Foundation ONLY`  
**تاریخ ممیزی اولیه (UTC):** `2026-11-04T18:27:00Z`

---

## ۱. خلاصه اجرایی و علت بروز پنجره متغیرهای محیطی در AI Studio

در بررسی فایل‌های مخزن مشخص شد که محیط Google AI Studio تمامی خطوط غیرکامنت (`KEY=`) در فایل `.env.example` را پارس کرده و برای متغیرهایی که توسط خود پلتفرم تزریق نمی‌شوند، پنجره ورود متغیرهای محیطی (Environment Variables Dialog) را به کاربر نمایش می‌دهد.

از آنجا که پروژه هم‌اکنون در **Phase 0** قرار دارد و پیاده‌سازی احراز هویت Firebase، دیتابیس Supabase، بازیابی دانش (RAG) و کارهای پس‌زمینه (Cron/Outbox) هنوز مجوز اجرا نگرفته‌اند، **هیچ متغیر محیطی خارجی برای اجرای برنامه در Phase 0 مورد نیاز نیست**.

بنابراین در فایل `.env.example`، قرارداد کامل متغیرهای معماری حفظ شد، اما تمامی متغیرهای مربوط به **Phase 1 به بعد** و **سرویس‌های اختیاری آینده** به‌صورت کامنت‌شده (`# KEY=`) و دسته‌بندی‌شده درآمدند تا:
1. محیط AI Studio در Phase 0 هیچ کلید، توکن یا متغیر غیرضروری از مالک پروژه مطالبه نکند؛
2. قرارداد کامل متغیرهای محیطی مطابق سند `14_ENVIRONMENT_AND_DEPLOYMENT_FA.md` بدون کم‌وکاست حفظ شود.

---

## ۲. ممیزی کدهای موجود، Importها و مراجع متغیرهای محیطی

بررسی خط‌به‌خط تمام فایل‌های کد مخزن (`src/main.tsx`، `src/App.tsx`، `src/index.css`، `api/health.ts`، `api/health.test.ts`، `vite.config.ts` و `index.html`) نتایج زیر را اثبات می‌کند:

1. **مراجع `import.meta.env` در کد کلاینت (`src/**`):** **صفر (`0`) مورد.** هیچ متغیر `VITE_*` در فاز ۰ خوانده نمی‌شود.
2. **مراجع `process.env` در کد سرورلس (`api/**`):** **صفر (`0`) مورد.** تابع `GET /api/health` در `api/health.ts` کاملاً Stateless است و هیچ متغیر محیطی یا Secret را نمی‌خواند و برنمی‌گرداند.
3. **مراجع `process.env` در تنظیمات ابزار بیلد (`vite.config.ts`):** فقط متغیر داخلی `process.env.DISABLE_HMR` (سطرهای ۴۳ و ۴۵ `vite.config.ts`) برای کنترل HMR توسط کانتینر AI Studio استفاده شده است.
4. **وضعیت `firebase-applet-config.json` و تفکیک ۴ وضعیت مستقل Firebase / Firestore:**
   - **الف) پیکربندی پروژه و وب‌اپلیکیشن Firebase (`Firebase Project / Web App Configuration`):** فایل `/firebase-applet-config.json` پس از اجرای درخواست مالک (`fax.ProvisionFirebase` روی پروژه `gen-lang-client-0822250250` در منطقه `us-east1`) توسط پلتفرم AI Studio ایجاد شده و شامل ۱۰ فیلد زیر است: `projectId` (`gen-lang-client-0822250250`)، `appId`، `apiKey`، `authDomain`، `firestoreDatabaseId` (`ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927`)، `storageBucket`، `messagingSenderId`، `measurementId` (`""`)، `oAuthClientId` و `recaptchaSiteKey` (`""`).
   - **ب) وضعیت فعال‌سازی سرویس Firebase Authentication (`Firebase Auth Service Activation`):** ابزار `ProvisionFirebase` در AI Studio شناسه کلاینت OAuth گوگل (`oAuthClientId`) را در پیکربندی ثبت کرده است؛ اما وضعیت دقیق فعال بودن روش‌های ورود (Email/Password و Google Sign-In) و دامنه‌های مجاز در کنسول ابری از داخل این محیط قابل استعلام مستقیم نیست (`NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`). در سطح کد برنامه نیز هیچ SDK احراز هویت در فاز ۰ راه‌اندازی نشده است.
   - **ج) وضعیت ایجاد دیتابیس Cloud Firestore در سطح پروژه ابری (`Firestore Database Provisioning`):** اجرای `fax.ProvisionFirebase` با پارامتر `firestore_region: "us-east1"` منجر به ایجاد/ثبت دیتابیس Firestore با شناسه `ai-studio-radmuxaisupports-cded4df6-b2ba-4848-abf1-aed83d7f3927` در پروژه ابری `gen-lang-client-0822250250` شده است. جزئیات تنظیمات، قوانین امنیتی (`Rules`) و سهمیه این دیتابیس در کنسول ابری از داخل محیط فعلی قابل بازرسی نیست (`NOT VERIFIED — OWNER CONSOLE CONFIRMATION REQUIRED`).
   - **د) وضعیت استفاده از Firestore در سطح برنامه (`Application-Level Firestore Usage`):** در کل کدهای مخزن (`src/**` و `api/**`) **صفر (`0`)** ایمپورت، کلاینت یا کوئری Firestore وجود دارد. مطابق تصمیمات معماری مصوب (**ADR-0002** و **ADR-0004**)، **Supabase PostgreSQL** تنها منبع حقیقت داده‌های دامنه است و دیتابیس Firestore ایجادشده توسط ابزار AI Studio نباید بدون تصمیم و مجوز صریح جدید مالک به‌عنوان محل ذخیره‌سازی داده‌های محصول RADMUX استفاده شود.

---

## ۳. جدول کامل تفکیک و دسته‌بندی متغیرهای محیطی

در جدول زیر، تمام متغیرهای معماری بر اساس ۵ معیار (**نیاز در فاز ۰**، **فاز مورد نیاز**، **اجباری/اختیاری بودن**، **محل اجرا: کلاینت یا سرور** و **وضعیت فعلی در `.env.example`**) تفکیک شده‌اند:

| نام متغیر | سطح دسترسی و امنیت | دسته‌بندی زمانی | اجباری / اختیاری | وضعیت در Phase 0 | توضیح و منبع تأمین |
|---|---|---|---|---|---|
| `DISABLE_HMR` | متغیر داخلی ابزار بیلد (`vite.config.ts`) | **Required Now (Runtime Auto)** | خودکار پلتفرم | **فعال (تزریق خودکار AI Studio)** | مدیریت خودکار توسط محیط اجرای AI Studio؛ نیازی به ورود توسط کاربر ندارد. |
| `APP_URL` | متغیر پلتفرم AI Studio | **Platform Default (Not used in Phase 0 code)** | خودکار پلتفرم | **نگهداری‌شده در قالب پیش‌فرض AI Studio** | توسط محیط AI Studio با آدرس سرویس تزریق می‌شود؛ در کد فاز ۰ استفاده نشده است. |
| `GEMINI_API_KEY` | **Server-Only Secret** (هرگز با `VITE_` تعریف نشود) | **Required in Phase 5–7** (در قالب پایه AI Studio موجود است) | اجباری در فاز ۵ به بعد (در فاز ۰ بی‌استفاده) | **غیرفعال در کد Phase 0** | کلید سرور برای فراخوانی‌های Gemini در فازهای ۵ تا ۷؛ در فاز ۰ هیچ فراخوانی به Gemini وجود ندارد و در باندل کلاینت وجود ندارد. |
| `VITE_FIREBASE_API_KEY` | **Public Client Config** (`VITE_`) | **Required in Phase 1+** | اجباری در فاز ۱ (معماری Vite/Vercel) | **Deferred (کامنت‌شده در `.env.example`)** | در AI Studio معادل آن در `firebase-applet-config.json` (`apiKey`) موجود است؛ در فاز ۰ استفاده نمی‌شود. |
| `VITE_FIREBASE_AUTH_DOMAIN` | **Public Client Config** (`VITE_`) | **Required in Phase 1+** | اجباری در فاز ۱ | **Deferred (کامنت‌شده در `.env.example`)** | در AI Studio معادل آن در `firebase-applet-config.json` (`authDomain`) موجود است؛ در فاز ۰ استفاده نمی‌شود. |
| `VITE_FIREBASE_PROJECT_ID` | **Public Client Config** (`VITE_`) | **Required in Phase 1+** | اجباری در فاز ۱ | **Deferred (کامنت‌شده در `.env.example`)** | در AI Studio معادل آن در `firebase-applet-config.json` (`projectId: gen-lang-client-0822250250`) موجود است. |
| `VITE_FIREBASE_APP_ID` | **Public Client Config** (`VITE_`) | **Required in Phase 1+** | اجباری در فاز ۱ | **Deferred (کامنت‌شده در `.env.example`)** | در AI Studio معادل آن در `firebase-applet-config.json` (`appId`) موجود است. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | **Public Client Config** (`VITE_`) | **Required in Phase 1+ / Optional FCM (Phase 9)** | اجباری در کانفیگ کلاینت فاز ۱ / FCM فاز ۹ | **Deferred (کامنت‌شده در `.env.example`)** | در AI Studio معادل آن در `firebase-applet-config.json` (`messagingSenderId`) موجود است. |
| `VITE_SUPABASE_URL` | **Public Client Config** (`VITE_`) | **Required in Phase 1+** | اجباری در فاز ۱ | **Deferred (کامنت‌شده در `.env.example`)** | آدرس پروژه Supabase؛ در فاز ۰ هیچ اتصال یا کلاینت Supabase مجاز نیست. |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | **Public Client Config** (`VITE_`) | **Required in Phase 1+** | اجباری در فاز ۱ | **Deferred (کامنت‌شده در `.env.example`)** | کلید عمومی (`anon`/`publishable`) کلاینت Supabase تحت حفاظت RLS؛ در فاز ۰ نیاز نیست. |
| `VITE_APP_CHECK_SITE_KEY` | **Public Client Config** (`VITE_`) | **Optional Future Integration (Phase 9+)** | **اختیاری (Optional)** | **Deferred & Optional (کامنت‌شده)** | کلید عمومی Firebase App Check؛ فقط در فاز ۹ پس از بررسی سهمیه و تست فعال می‌شود. |
| `VITE_FIREBASE_MEASUREMENT_ID` | **Public Client Config** (`VITE_`) | **Optional Future Integration (Phase 9+)** | **اختیاری (Optional)** | **Deferred & Optional (کامنت‌شده)** | شناسه Google Analytics for Firebase (بدون PII)؛ در فاز ۰ و MVP پایه الزامی نیست. |
| `FIREBASE_PROJECT_ID` | **Server-Only Secret / Config** | **Required in Phase 1+** | اجباری در فاز ۱ (سرور) | **Deferred (کامنت‌شده در `.env.example`)** | شناسه پروژه برای Firebase Admin SDK در توابع سرورلس Vercel جهت اعتبارسنجی توکن. |
| `FIREBASE_CLIENT_EMAIL` | **Server-Only Secret** (هرگز `VITE_` نشود) | **Required in Phase 1+** | اجباری در فاز ۱ (سرور) | **Deferred (کامنت‌شده در `.env.example`)** | ایمیل Service Account برای Firebase Admin SDK در سرور؛ در فاز ۰ نیاز نیست. |
| `FIREBASE_PRIVATE_KEY` | **Server-Only Secret** (هرگز `VITE_` نشود) | **Required in Phase 1+** | اجباری در فاز ۱ (سرور) | **Deferred (کامنت‌شده در `.env.example`)** | کلید خصوصی Firebase Admin SDK؛ هرگز نباید در کلاینت قرار گیرد و در فاز ۰ نیاز نیست. |
| `SUPABASE_URL` | **Server-Only Config** | **Required in Phase 1+** | اجباری در فاز ۱ (سرور) | **Deferred (کامنت‌شده در `.env.example`)** | آدرس پروژه Supabase برای توابع سرورلس Vercel؛ در فاز ۰ نیاز نیست. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-Only Secret** (هرگز `VITE_` نشود) | **Required in Phase 1+** | اجباری در فاز ۱ (سرور) | **Deferred (کامنت‌شده در `.env.example`)** | کلید حساس `service_role` که RLS را دور می‌زند؛ صرفاً سرورلس در فاز ۱+؛ در فاز ۰ نیاز نیست. |
| `APP_BASE_URL` | **Server-Only Config** | **Required in Phase 1+** | اجباری در فاز ۱+ | **Deferred (کامنت‌شده در `.env.example`)** | آدرس پایه برنامه در محیط Vercel Preview/Staging/Production. |
| `GEMINI_TEXT_MODEL` | **Server-Only Config** | **Required in Phase 5–6+** | اجباری در فاز ۵ و ۶ | **Deferred (کامنت‌شده در `.env.example`)** | نام مدل متنی Gemini در سمت سرور؛ در فاز ۰ نیاز نیست. |
| `GEMINI_EMBEDDING_MODEL` | **Server-Only Config** | **Required in Phase 5+** | اجباری در فاز ۵ | **Deferred (کامنت‌شده در `.env.example`)** | نام مدل Embedding در سمت سرور برای `pgvector`؛ در فاز ۰ نیاز نیست. |
| `GEMINI_LIVE_MODEL` | **Server-Only Config** | **Required in Phase 7+** | اجباری در فاز ۷ | **Deferred (کامنت‌شده در `.env.example`)** | نام مدل صوتی Gemini Live در فاز ۷؛ در فاز ۰ نیاز نیست. |
| `SESSION_ENCRYPTION_KEY` | **Server-Only Secret** (هرگز `VITE_` نشود) | **Required in Phase 1 / Phase 7+** | اجباری در فازهای نشست/تماس | **Deferred (کامنت‌شده در `.env.example`)** | کلید رمزنگاری نشست‌های سروری؛ در فاز ۰ نیاز نیست. |
| `CRON_SECRET` | **Server-Only Secret** (هرگز `VITE_` نشود) | **Required in Phase 8–10** | اجباری در فاز ۸ به بعد | **Deferred (کامنت‌شده در `.env.example`)** | کلید محافظت از مسیر `/api/internal/cron/dispatch` در Vercel Cron؛ در فاز ۰ نیاز نیست. |
| `JOB_SIGNING_SECRET` | **Server-Only Secret** (هرگز `VITE_` نشود) | **Required in Phase 8–10** | اجباری در فاز ۸ به بعد | **Deferred (کامنت‌شده در `.env.example`)** | کلید امضای کارهای پس‌زمینه و Outbox؛ در فاز ۰ نیاز نیست. |
| `RADMUX_FIRST_OWNER_TENANT_SLUG` | **Server-Only Allowlist Config** (هرگز `VITE_` نشود) | **One-Time Production Bootstrap** | فقط هنگام تخصیص اولین مالک | **کامنت‌شده؛ فقط برای راه‌اندازی کنترل‌شده** | Slug دقیق Tenant از پیش‌ساخته؛ فقط برای Claim مالک اول و پس از موفقیت باید حذف شود. |
| `RADMUX_FIRST_OWNER_EMAIL` | **Server-Only Identity Allowlist** (هرگز `VITE_` نشود) | **One-Time Production Bootstrap** | فقط هنگام تخصیص اولین مالک | **کامنت‌شده؛ فقط برای راه‌اندازی کنترل‌شده** | ایمیل دقیق Firebase تأییدشدهٔ مالک مجاز؛ با `email_verified=true` تطبیق می‌شود و پس از موفقیت حذف می‌شود. |

---

## ۴. خلاصه دسته‌بندی ۵گانه مطابق دستور مأموریت

### ۴.۱ مورد نیاز همین الان در فاز ۰ (`Required Now in Phase 0`)
- **هیچ متغیری از سمت کاربر لازم نیست (`0` متغیر).**
- بیلد فرانت‌اند (`npm run build`)، بررسی تایپ (`npm run lint`)، پوسته فارسی RTL (`src/App.tsx`) و تابع سلامت (`GET /api/health`) بدون هیچ‌یک از متغیرهای Firebase، Supabase یا Gemini اجرا می‌شوند.

### ۴.۲ مورد نیاز فقط در فاز ۱ یا فازهای بعدی (`Required Only in Phase 1 or Later`)
- **فاز ۱ (Identity, Tenancy & Database):**
  - کلاینت: `VITE_FIREBASE_API_KEY`، `VITE_FIREBASE_AUTH_DOMAIN`، `VITE_FIREBASE_PROJECT_ID`، `VITE_FIREBASE_APP_ID`، `VITE_FIREBASE_MESSAGING_SENDER_ID`، `VITE_SUPABASE_URL`، `VITE_SUPABASE_PUBLISHABLE_KEY` (در محیط AI Studio مقادیر کلاینت Firebase در `firebase-applet-config.json` وجود دارند).
  - سرور: `FIREBASE_PROJECT_ID`، `FIREBASE_CLIENT_EMAIL`، `FIREBASE_PRIVATE_KEY`، `SUPABASE_URL`، `SUPABASE_SERVICE_ROLE_KEY`، `APP_BASE_URL`.
- **فاز ۵ تا ۷ (RAG, AI Orchestration & Gemini Live Voice):**
  - سرور: `GEMINI_API_KEY`، `GEMINI_TEXT_MODEL`، `GEMINI_EMBEDDING_MODEL`، `GEMINI_LIVE_MODEL`، `SESSION_ENCRYPTION_KEY`.
- **فاز ۸ تا ۱۰ (Transactional Outbox, Vercel Cron & Production Hardening):**
  - سرور: `CRON_SECRET`، `JOB_SIGNING_SECRET`.

### ۴.۳ یکپارچه‌سازی‌های اختیاری آینده (`Optional Future Integrations`)
- `VITE_APP_CHECK_SITE_KEY` (فاز ۹ — پس از بررسی سهمیه و تست App Check)
- `VITE_FIREBASE_MEASUREMENT_ID` (فاز ۹ — آنالیتیکس کلان بدون هیچ‌گونه داده شخصی یا متن گفتگو)

### ۴.۴ اسرار اختصاصی سرور (`Server-Only Secrets` — اکیداً ممنوع در `VITE_*`)
- `FIREBASE_PRIVATE_KEY`
- `FIREBASE_CLIENT_EMAIL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_API_KEY`
- `CRON_SECRET`
- `JOB_SIGNING_SECRET`
- `SESSION_ENCRYPTION_KEY`
- `RADMUX_FIRST_OWNER_PROVISIONING_SECRET` (فقط در Production و هرگز در مرورگر)
- `RADMUX_FIRST_OWNER_TENANT_SLUG` و `RADMUX_FIRST_OWNER_EMAIL` (پیکربندی allowlist موقت؛ پس از Provisioning حذف شوند)

### ۴.۵ پیکربندی عمومی کلاینت (`Public Client Configuration` — مجاز با پیشوند `VITE_`)
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_MEASUREMENT_ID` *(اختیاری)*
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_APP_CHECK_SITE_KEY` *(اختیاری)*

---

## ۵. نتایج راستی‌آزمایی امنیتی و فنی (Verification Evidence)

1. **بیلد بدون متغیرهای آینده:** فرمان `npm run build` (`vite build`) با کد خروجی `0` و بدون هیچ اخطاری اجرا شد.
2. **تایپ‌چک (`lint`):** فرمان `npm run lint` (`tsc --noEmit`) با کد خروجی `0` اجرا شد.
3. **عملیاتی بودن `/api/health`:**
   - `GET /api/health` پاسخ `HTTP 200 OK` با بدنه JSON و `"scope": "liveness-only"` برمی‌گرداند.
   - `POST /api/health` پاسخ `HTTP 405 Method Not Allowed` با هدر `Allow: GET` برمی‌گرداند.
4. **عدم نشت Secret در باندل کلاینت:** اسکن فایل‌های تولیدشده در `dist/assets/*.js` تأیید کرد که هیچ‌یک از اسرار سروری در باندل مرورگر وجود ندارند (`SECRET_SCAN=PASS`).
5. **عدم ادعای اتصال کاذب:** نه در `/api/health` و نه در رابط کاربری `src/App.tsx` هیچ ادعایی مبنی بر اتصال یا آماده بودن (`ready: true`) سرویس‌های Firebase Auth، Supabase، Firestore یا Gemini وجود ندارد.

## Firebase Supabase Bridge Claim Provisioning

The first authenticated bootstrap request may receive `409 AUTH_CLAIMS_REFRESH_REQUIRED` when the Firebase ID token does not yet contain the single required custom claim `role: "authenticated"`. The server provisions this claim using a Google service-account JWT OAuth exchange and the Identity Toolkit Admin REST API, then the client must force-refresh its Firebase ID token and retry bootstrap.

Required server-only variables: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`. The service account needs both `firebaseauth.users.get` and `firebaseauth.users.update` IAM permissions on the Firebase project. The provisioner first calls the project-scoped `accounts:lookup` endpoint, preserves existing unrelated developer custom claims, rejects a conflicting `role` claim, then calls `accounts:update` only when the generic bridge claim is missing. The Identity Toolkit API must be enabled. Keep the private key in Vercel server environment only; never use a `VITE_` prefix or expose it to browser code. The provisioning code adds only `{ "role": "authenticated" }` to the existing custom-claim object; it does not discard unrelated claims. Tenant roles and permissions remain exclusively in Supabase RBAC. Because Identity Toolkit has no compare-and-swap claim update in this flow, ensure no independent service writes custom claims concurrently for the same user; centralize claim writers.
