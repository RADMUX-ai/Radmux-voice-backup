/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';

interface HealthApiResponse {
  ok: boolean;
  service?: string;
  status?: string;
  phase?: string;
  scope?: string;
  version?: string;
  timestamp?: string;
  error?: {
    code?: string;
    message?: string;
  };
}

interface HealthCheckState {
  loading: boolean;
  httpStatus: number | null;
  payload: HealthApiResponse | null;
  errorMessage: string | null;
  checkedAtIso: string | null;
}

interface ArchitectureBoundaryItem {
  index: string;
  layer: string;
  target: string;
  phase0StatusPrefix: string;
  phase0CodeToken?: string;
  phase0StatusSuffix: string;
  nextPhase: string;
}

const ARCHITECTURE_BOUNDARIES: readonly ArchitectureBoundaryItem[] = [
  {
    index: '۰۱',
    layer: 'میزبان فرانت‌اند و توابع سرورلس',
    target: 'Vercel Static Build (Vite) + Node.js Serverless Functions (/api/**)',
    phase0StatusPrefix: 'پیکربندی پایه و مسیر ',
    phase0CodeToken: 'GET /api/health',
    phase0StatusSuffix: ' فعال است',
    nextPhase: 'فاز ۱ به بعد (استقرار Preview پس از اتصال مخزن)',
  },
  {
    index: '۰۲',
    layer: 'احراز هویت و هویت کاربر',
    target: 'Firebase Authentication (Email/Password & Google Sign-In)',
    phase0StatusPrefix: 'فایل پیکربندی پایه ',
    phase0CodeToken: 'firebase-applet-config.json',
    phase0StatusSuffix: ' موجود است؛ احراز هویت و Admin SDK در فاز ۰ فعال نیستند',
    nextPhase: 'فاز ۱ (نیازمند مجوز مستقل مالک)',
  },
  {
    index: '۰۳',
    layer: 'منبع حقیقت داده‌های دامنه و برداری',
    target: 'Supabase PostgreSQL + Storage + pgvector + RLS',
    phase0StatusPrefix: 'در فاز ۰ متصل نشده است (بدون نیاز به متغیرهای ',
    phase0CodeToken: 'Supabase',
    phase0StatusSuffix: '، بدون Migration یا جدول دامنه)',
    nextPhase: 'فاز ۱ (نیازمند مجوز مستقل مالک)',
  },
  {
    index: '۰۴',
    layer: 'هوش مصنوعی، بازیابی دانش (RAG) و تماس صوتی',
    target: 'Server-side Gemini API + Gemini Live',
    phase0StatusPrefix: 'در فاز ۰ غیرفعال است (فراخوانی صرفاً از طریق ',
    phase0CodeToken: 'Server-Only API',
    phase0StatusSuffix: '؛ هیچ کلیدی در مرورگر قرار نمی‌گیرد)',
    nextPhase: 'فاز ۵ تا ۷ (پس از تکمیل زیرساخت داده و هویت)',
  },
];

export default function App() {
  const [healthState, setHealthState] = useState<HealthCheckState>({
    loading: true,
    httpStatus: null,
    payload: null,
    errorMessage: null,
    checkedAtIso: null,
  });

  const checkHealthEndpoint = useCallback(async () => {
    setHealthState((prev) => ({
      ...prev,
      loading: true,
      errorMessage: null,
    }));

    try {
      const response = await fetch('/api/health', {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        cache: 'no-store',
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          `پاسخ دریافتی از نوع JSON نیست (Content-Type: ${contentType || 'نامشخص'}).`,
        );
      }

      const data = (await response.json()) as HealthApiResponse;
      setHealthState({
        loading: false,
        httpStatus: response.status,
        payload: data,
        errorMessage: null,
        checkedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'خطا در فراخوانی مسیر /api/health';
      setHealthState({
        loading: false,
        httpStatus: null,
        payload: null,
        errorMessage: message,
        checkedAtIso: new Date().toISOString(),
      });
    }
  }, []);

  useEffect(() => {
    void checkHealthEndpoint();
  }, [checkHealthEndpoint]);

  return (
    <div
      dir="rtl"
      lang="fa"
      className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between"
    >
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">
              محیط توسعه و ممیزی پایه · معماری چندمستأجری فارسی (RTL)
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight mt-0.5">
              <bdi dir="ltr">RADMUX AI Support &amp; Sales OS</bdi>
            </h1>
          </div>
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 tabular-nums">
            <span>
              مرحله فعلی: فاز ۰ (<bdi dir="ltr">Discovery &amp; Vercel Foundation</bdi>)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              نسخه: <bdi dir="ltr">0.0.0</bdi>
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8 flex-1">
        <section aria-labelledby="foundation-overview-heading" className="space-y-2.5">
          <h2
            id="foundation-overview-heading"
            className="text-lg sm:text-xl font-semibold text-slate-900"
          >
            پوسته پایه فارسی (<bdi dir="ltr">Phase 0 Foundation Shell</bdi>)
          </h2>
          <p className="text-sm sm:text-base text-slate-700 max-w-3xl leading-relaxed">
            این رابط صرفاً پوسته حداقلی فاز ۰ برای تایید صحت چیدمان راست‌به‌چپ (RTL)، بیلد
            استاتیک <bdi dir="ltr">Vite</bdi> و عملکرد تابع سرورلس{' '}
            <code
              dir="ltr"
              className="font-mono text-xs sm:text-sm text-slate-900 bg-slate-200/60 px-1.5 py-0.5 rounded"
            >
              /api/health
            </code>{' '}
            است. مطابق دستور اجرایی فاز ۰، هیچ داده تجاری، شاخص ساختگی (<bdi dir="ltr">Fake KPI</bdi>
            )، فرم ورود، پایگاه داده یا سرویس هوش مصنوعی در این مرحله فعال نشده است.
          </p>
        </section>

        <section
          aria-labelledby="liveness-heading"
          className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2
                id="liveness-heading"
                className="text-base sm:text-lg font-semibold text-slate-900"
              >
                بررسی زنده بودن تابع سرورلس (<bdi dir="ltr">Process Liveness Check</bdi>)
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                فراخوانی مستقیم مسیر{' '}
                <code dir="ltr" className="font-mono text-slate-800">
                  GET /api/health
                </code>{' '}
                (صرفاً بررسی سرورلس بدون اتصال به دیتابیس، <bdi dir="ltr">Firebase</bdi> یا{' '}
                <bdi dir="ltr">Gemini</bdi>)
              </p>
            </div>
            <button
              type="button"
              onClick={() => void checkHealthEndpoint()}
              disabled={healthState.loading}
              className="px-4 py-2 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 cursor-pointer shrink-0"
            >
              {healthState.loading ? (
                'در حال بررسی...'
              ) : (
                <span>
                  بررسی مجدد <bdi dir="ltr">/api/health</bdi>
                </span>
              )}
            </button>
          </div>

          {healthState.errorMessage ? (
            <div
              role="alert"
              className="pt-4 border-t border-red-200 text-red-800 text-sm space-y-1"
            >
              <p className="font-semibold">خطا در دریافت پاسخ سلامت سرویس</p>
              <p>{healthState.errorMessage}</p>
            </div>
          ) : (
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-5 border-t border-slate-200 text-sm">
              <div>
                <dt className="text-xs text-slate-500">وضعیت پاسخ HTTP</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono font-semibold text-slate-900 tabular-nums text-right"
                >
                  {healthState.loading && healthState.httpStatus === null
                    ? '...'
                    : `${healthState.httpStatus ?? '—'} (${
                        healthState.payload?.ok ? 'ok: true' : 'ok: false'
                      })`}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">شناسه سرویس (Service)</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono font-semibold text-slate-900 tabular-nums text-right"
                >
                  {healthState.payload?.service ?? '—'}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">دامنه بررسی (Scope &amp; Phase)</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono font-semibold text-slate-900 tabular-nums text-right whitespace-nowrap"
                >
                  {healthState.payload
                    ? `${healthState.payload.phase ?? '—'} · ${
                        healthState.payload.scope ?? '—'
                      }`
                    : '—'}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">زمان سرور (ISO-8601 Timestamp)</dt>
                <dd
                  dir="ltr"
                  className="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums text-right break-all"
                >
                  {healthState.payload?.timestamp ?? '—'}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section aria-labelledby="boundaries-heading" className="space-y-4">
          <div className="space-y-1">
            <h2
              id="boundaries-heading"
              className="text-base sm:text-lg font-semibold text-slate-900"
            >
              مرزبندی معماری و وضعیت واقعی مولفه‌ها در فاز ۰
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              وضعیت صادقانه زیرساخت‌ها در پایان فاز ۰ (بدون پیاده‌سازی زودهنگام قابلیت‌های فاز ۱
              به بعد)
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {ARCHITECTURE_BOUNDARIES.map((item) => (
              <div
                key={item.index}
                className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span className="text-slate-400 tabular-nums">{item.index}.</span>
                    <span>{item.layer}</span>
                  </div>
                  <p dir="ltr" className="text-xs font-mono text-slate-600 text-right">
                    {item.target}
                  </p>
                </div>

                <div className="text-xs text-slate-600 md:text-left space-y-1 shrink-0">
                  <p className="font-medium text-slate-800">
                    {item.phase0StatusPrefix}
                    {item.phase0CodeToken ? (
                      <code dir="ltr" className="font-mono text-slate-900">
                        {item.phase0CodeToken}
                      </code>
                    ) : null}
                    {item.phase0StatusSuffix}
                  </p>
                  <p className="text-slate-500">برنامه بعدی: {item.nextPhase}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>
            <bdi dir="ltr">RADMUX AI Support &amp; Sales OS</bdi> — پوسته پایه فاز ۰
          </span>
          <span>
            وضعیت فاز بعدی (<bdi dir="ltr">Phase 1</bdi>):{' '}
            <bdi dir="ltr">NOT AUTHORIZED</bdi> — منتظر مجوز مالک پروژه
          </span>
        </div>
      </footer>
    </div>
  );
}
