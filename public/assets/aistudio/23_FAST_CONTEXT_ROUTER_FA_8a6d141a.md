# Fast Context Router — انتقال سریع و دقیق داده به Context مدل

## هدف

در هر نوبت مکالمه، به‌جای بارگذاری همه دیتای شرکت و کل تاریخچه مشتری، یک Context کوچک، تازه، مجاز و متناسب با Intent بساز. تمام داده‌ها باید در مخزن اصلی قابل جست‌وجو باشند، اما فقط داده لازم به مدل ارسال شود.

## معماری پیشنهادی

`Incoming Turn -> Auth/Tenant Guard -> Intent Router -> Parallel Context Fetch -> Evidence Pack -> Gemini -> Output Validator -> Stream/Voice -> Event Log`

### 1) Fast lane: داده ساختاریافته و قطعی

برای موارد زیر از SQL query / backend tools استفاده کن، نه semantic RAG:
- قیمت و شرایط کمپین فعال
- وضعیت موجودی و تحویل (اگر اتصال معتبر وجود دارد)
- مشخصات محصول ساختاریافته
- آدرس و تلفن شعب
- ساعات کاری
- وضعیت تیکت و سفارش
- وضعیت رضایت/اجازه ضبط

این داده‌ها از جداول normalized و فقط با tenant_id و وضعیت انتشار معتبر خوانده شوند.

### 2) Semantic lane: دانش متنی

برای سؤال‌های توضیحی/مقایسه‌ای از Hybrid Retrieval استفاده کن:
- PostgreSQL full-text search + pgvector
- فیلتر tenant_id، knowledge_base_id، document status، version و effective dates قبل از retrieval
- top-k محدود و قابل تنظیم بر اساس ارزیابی
- rerank فقط اگر بهبود اندازه‌گیری‌شده ارزش تأخیر را داشته باشد
- حذف duplicate chunks
- ذخیره source refs و scoreها

### 3) Customer lane: حافظه مشتری

به‌صورت موازی، فقط در صورت نیاز Intent:
- خلاصه کوتاه مشتری
- مکالمه/تیکت مرتبط اخیر
- facts تأییدشده و مجاز
- آخرین تعاملات مرتبط

حافظه کامل مشتری یا تمام تماس‌ها را هر بار به مدل نده. ابتدا خلاصه فشرده و سپس فقط در صورت نیاز جزئیات را fetch کن.

## Context assembly contract

ساختار داخلی پیشنهادی:

```json
{
  "tenant": {"id":"...","business_name":"...","locale":"fa-IR"},
  "customer": {"id":"...","verified_facts":[],"memory_summary":"..."},
  "conversation": {"id":"...","channel":"voice","recent_turns":[]},
  "intent": {"name":"product_price","scope":"in_scope"},
  "business_facts": [],
  "retrieved_passages": [],
  "authorized_tool_results": [],
  "policy": {"must_cite":true,"allow_out_of_scope":false},
  "context_meta": {"retrieved_at":"...","max_age_seconds":30,"source_count":0}
}
```

این JSON نمونه است؛ داده واقعی را از منابع مجاز بساز. tenant/customer IDs و PII را به مدل فقط وقتی بفرست که برای پاسخ ضروری باشد.

## 4) موازی‌سازی و latency

- بعد از Auth و Intent classification، fetchهای مستقل را با Promise.all اجرا کن: structured product facts، published knowledge retrieval و customer summary.
- از درخواست‌های تکراری جلوگیری کن؛ deduplicate retrieval calls.
- در صورت نیاز به داده قیمت/موجودی، این query را priority 0 قرار بده و تا نتیجه معتبر نیامده قیمت را حدس نزن.
- پاسخ صوتی را پس از تأیید حداقل شواهد ضروری stream کن؛ جزئیات تکمیلی را بعداً اضافه نکن مگر با حفظ سازگاری معنایی.
- retrieval و generation را با timeout مستقل کنترل کن. Timeout باید به abstain/handoff امن منجر شود، نه استفاده از context قدیمی بدون برچسب.

## 5) Cache policy

- Cache فقط برای داده عمومی/منشورهای published و غيرشخصی مجاز است.
- Cache key حتماً شامل tenant_id + resource_id + version/status باشد.
- قیمت، موجودی، شرایط طرح، تاریخ تحویل و سایر facts حساس به زمان را با TTL بسیار کوتاه یا بدون cache بخوان؛ برای هر query پاسخ قیمت، منبع و زمان اعتبار را validate کن.
- Customer memory را در cache مشترک یا بدون customer_id ذخیره نکن.
- داده یک Tenant هرگز در cache قابل دسترسی Tenant دیگر نباشد.
- invalidation هنگام publish/unpublish، تغییر نسخه و انقضای سند اجباری است.

## 6) Context budget و اولویت‌بندی

اولویت تزریق به مدل:
1. System/tenant policy و scope (ثابت، کوتاه)
2. intent و درخواست فعلی
3. حقایق ساختاریافته ضروری
4. حداکثر چند passage مرتبط با citation
5. customer memory summary فقط در صورت ارتباط
6. چند turn اخیر مکالمه برای پیوستگی

- کل دانش شرکت را در system prompt نریز.
- اسناد خام کامل را به مدل نده؛ passageهای مرتبط را بده.
- تاریخچه مکالمه را خلاصه و truncate هدفمند کن.
- برای صوت، Context کوچک‌تر و latency مهم‌تر است.
- token budget را بر اساس مدل انتخابی و آزمون واقعی تنظیم کن؛ عدد ثابت فرضی در کد hardcode نکن.

## 7) Evidence Pack و پاسخ

قبل از فراخوانی Gemini یک `EvidencePack` بساز:
- fact_id / chunk_id
- متن/مقدار
- source type و URL یا document_id
- document_version
- captured_at / valid_from / valid_until
- approval status
- confidence/quality metadata

قیمت، مالیات، اقساط و موجودی فقط از Structured Approved Fact یا tool result معتبر باشند. اگر هیچ منبع معتبر موجود نیست، مدل abstain کند.

## 8) Streaming بدون قربانی‌کردن صحت

- ابتدا scope و intent را سریع تعیین کن.
- اگر سؤال out-of-scope است، فوراً پاسخ کوتاه رد بده؛ retrieval سنگین اجرا نکن.
- اگر پاسخ به داده ساختاریافته وابسته است، ابتدا آن داده را تأیید کن و بعد stream کن.
- برای سؤال‌های توضیحی می‌توان پس از دریافت evidence کافی پاسخ را stream کرد.
- هنگام دریافت tool call، خروجی صوتی را تا تکمیل tool متوقف کن.
- بعد از generation یک validator سبک برای citation، واحدها، عددها و policy اجرا کن.
- اگر validator رد کرد، پاسخ را اصلاح یا abstain کن؛ صدای تأییدنشده را به مشتری پخش نکن.

## 9) Observability و بهینه‌سازی

برای هر turn ثبت کن:
- intent latency
- structured query latency
- vector/keyword retrieval latency
- context assembly latency
- model first-token/audio latency
- total response latency
- token/audio usage
- source IDs
- cache hit/miss
- abstain/handoff reason

داشبورد P50/P95 و نرخ پاسخ مستند را بر اساس tenant و channel نمایش بده. transcript و متن اسناد را در logهای عمومی چاپ نکن.

## 10) Acceptance tests

- سؤال قیمت: از structured current campaign fetch شود، نه از پاراگراف قدیمی RAG.
- سند expired: بازیابی نشود.
- دو سند متعارض: conflict و handoff.
- درخواست مشتری از Tenant دیگر: صفر داده بازیابی شود.
- سؤال نامرتبط: بدون retrieval غیرضروری رد شود.
- context بیش‌ازحد: فشرده‌سازی انجام شود و شواهد مهم باقی بمانند.
- cache: تغییر نسخه سند فوراً cache را invalid کند.
- voice: اولین پاسخ سریع باشد اما قبل از تأیید fact حساس پخش نشود.
