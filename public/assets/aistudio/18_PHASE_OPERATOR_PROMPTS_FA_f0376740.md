# 18 — Phase Operator Prompts

Send one prompt at a time in Google AI Studio. Never ask it to implement all phases at once.

## Start Phase 0
«اسناد تصمیم معماری Firebase + Supabase + Vercel را بخوان. فقط Phase 0 را اجرا کن. Scaffold و package scripts را بررسی کن، Vercel-compatible health function و RTL shell کوچک بساز، تست واقعی اجرا کن و Gate report بده. هیچ Auth یا feature دامنه‌ای اضافه نکن. متوقف شو.»

## Start Phase 1 — Firebase Auth + Supabase RLS
«فقط Phase 1 را اجرا کن. Firebase email/password و Google sign-in را پیاده کن؛ Phone Auth ممنوع است. Firebase Admin verification را در Vercel Function بساز. identity bootstrap باید role=authenticated را بدون overwrite کردن claims مجاز set کند و firebase UID string را به app_users وصل کند. Supabase Third-party Auth integration را طبق مستندات جاری پیکربندی/مستند کن. RLS باید auth.jwt()->>'sub' را استفاده کند و هرگز UID را UUID cast نکند. تست wrong project/issuer/audience، missing claim، cross-tenant API و direct Supabase RLS را اجرا کن. هر مورد credential-blocked را BLOCKED ثبت کن و متوقف شو.»

## Start CRM / customer portal
«فقط CRM/customer portal را بساز. تمام APIها Vercel serverless باشند و همه داده‌ها Supabase. نقش مشتری فقط داده خودش را ببیند. E2E و RLS negative tests اجرا کن؛ سپس توقف.»

## Start chat and ticketing
«فقط فاز مشخص‌شده را پیاده کن. Persisted conversation/message/ticket، idempotency، internal note privacy و operator assignment. از FCM فقط در صورت پیکربندی و consent استفاده کن؛ notification record در Supabase بماند. تست و گزارش Gate؛ توقف.»

## Start knowledge/RAG
«فقط Knowledge ingestion/RAG را اجرا کن. فایل‌ها در Supabase private Storage، job state در Supabase outbox، پردازش در Vercel serverless batch. مدل embedding/dimensions/SDK را از مستندات فعلی بررسی کن. Hybrid retrieval، citations، versioning و abstention بساز. Dataset فارسی را اجرا کن؛ توقف.»

## Start AI orchestration
«فقط AI chat orchestration. پاسخ تجاری فقط با منبع مجاز Tenant یا ابزار Backend. Tool call در سمت server authorize شود. Prompt injection، tenant leakage، stale/conflicting knowledge و خارج از محدوده را تست کن. Gate report و توقف.»

## Start voice
«فقط Voice phase. مدل و قابلیت ephemeral token را در مستندات جاری Gemini Live بررسی کن. ابتدا direct browser-to-Gemini با credential کوتاه‌عمر صادرشده از Vercel را ارزیابی کن. اگر relay لازم شد Vercel WebSocket Function را با plan duration/concurrency/cost واقعی تست کن. state در Supabase ذخیره شود؛ هیچ permanent Gemini key در browser نباشد. Persian audio, barge-in, reconnect, resumption, transcript و failure recovery را تست کن. توقف.»

## Start event graph and memory
«فقط events/memory/graph. Outbox و jobهای serverless idempotent، provenance حافظه، projections قابل بازسازی و timeline/graph بساز. تست duplicate/rebuild/tenant isolation. توقف.»

## Start production hardening
«feature جدید نساز. Firebase paid-service audit، Supabase RLS/storage/realtime/vector isolation، Vercel env/cron/function limits، security scan، secret scan، dependency audit، load/E2E، backup/restore، privacy/retention و smoke tests را اجرا کن. production deploy/upgrade/billing را بدون approval انجام نده. گزارش severity و evidence بده و متوقف شو.»

## Debug current phase
«فقط blockerها و Failهای فاز فعلی را بررسی کن. خروجی واقعی تست/log را بخوان، root cause را مشخص کن، کوچک‌ترین fix امن را انجام بده، تست شکست‌خورده و regression tests را دوباره اجرا کن. scope را گسترش نده. سپس Gate report و توقف.»
