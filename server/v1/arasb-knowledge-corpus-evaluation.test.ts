import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { retrieveTenantGroundedChunks, runDocumentIngestionPipeline } from './rag-pipeline';

const CORPUS_PATH = new URL(
  '../../public/assets/aistudio/ARASB_DIESEL_COMPLETE_WEBSITE_KNOWLEDGE_BASE_FA_v0.2_2e175e31.md',
  import.meta.url,
);

async function withDeterministicEmbeddings<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.RADMUX_FORCE_DETERMINISTIC_AI;
  process.env.RADMUX_FORCE_DETERMINISTIC_AI = 'true';
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.RADMUX_FORCE_DETERMINISTIC_AI;
    else process.env.RADMUX_FORCE_DETERMINISTIC_AI = previous;
  }
}

test('ARASB v0.2 corpus: Persian business questions retrieve their own source sections and evidence', async () => {
  await withDeterministicEmbeddings(async () => {
    const corpus = readFileSync(CORPUS_PATH, 'utf8');
  assert.match(corpus, /پایگاه دانش جامع کسب‌وکار آراسب دیزل/);
  assert.match(corpus, /KAM-064/);
  assert.match(corpus, /SHA-061/);
  assert.match(corpus, /SAI-081/);

  // Isolated test-only Tenant and temporary publication: this does not alter
  // the real ARASB tenant or grant customer-facing approval to the source file.
  const tenantId = 'tenant-arasb-corpus-evaluation';
  const ingested = await runDocumentIngestionPipeline({
    tenantId,
    code: 'ARASB-CORPUS-V0-2-EVAL',
    title: 'پایگاه دانش جامع آراسب دیزل — آزمون بازیابی نسخه ۰.۲',
    category: 'vehicle_catalog',
    fileType: 'MD',
    fileName: 'ARASB_DIESEL_COMPLETE_WEBSITE_KNOWLEDGE_BASE_FA_v0.2.md',
    mimeType: 'text/markdown',
    content: corpus,
    version: '0.2.0',
    publishImmediately: true,
  });

  assert.ok(ingested.chunks.length > 50, 'the actual corpus should produce a substantial searchable chunk set');
  assert.equal(ingested.embeddingProvider, 'deterministic_hybrid_64d');

  const cases = [
    {
      label: 'company services',
      query: 'آراسب دیزل چه خدماتی برای فروش خودرو، تأمین قطعات و خدمات پس از فروش ارائه می‌کند؟',
      expected: ['فروش خودروهای تجاری', 'تأمین قطعات یدکی اصلی', 'خدمات پس از فروش'],
    },
    {
      label: 'KAM-064 commercial bulletin',
      query: 'قیمت بخشنامه KAM-064 برای کمپرسی کامل P7 شش در چهار و زمان تحویل آن چقدر است؟',
      expected: ['216,000,000,000 IRR', '۳۰ روز کاری', 'Kamel-064-2.pdf'],
    },
    {
      label: 'SAI-081 KX520 financing table',
      query: 'در بخشنامه SAI-081 قیمت کشنده KX520 و مبلغ نقد مرحله اول و چک یک ماهه مرحله دوم چقدر ثبت شده؟',
      expected: ['KX520', '۲۵۵٬۰۰۰٬۰۰۰٬۰۰۰', '۵۰٬۰۰۰٬۰۰۰٬۰۰۰', '۸۵٬۰۰۰٬۰۰۰٬۰۰۰'],
    },
    {
      label: 'SHA-061 historical Q1 offer',
      query: 'بخشنامه تاریخی SHA-061 پیش پرداخت کامیونت Q1 پنج و نیم تن چقدر بوده و وضعیت طرح چیست؟',
      expected: ['Q1 5.5T', '۱۹٬۵۰۰٬۰۰۰٬۰۰۰', 'تاریخی'],
    },
  ] as const;

  for (const item of cases) {
    const matches = await retrieveTenantGroundedChunks(
      { tenantId, query: item.query, topK: 5 },
      [ingested.document],
      ingested.chunks,
    );
    assert.ok(matches.length > 0, `no RAG result for ${item.label}`);

    const evidence = matches.map((match) => match.chunk.content).join('\n');
    for (const expected of item.expected) {
      assert.ok(
        evidence.includes(expected),
        `missing expected source fact "${expected}" for ${item.label}; retrieved: ${evidence.slice(0, 1200)}`,
      );
    }

    assert.ok(
      matches.some(
        (match) =>
          match.chunk.headingContext.trim().length > 0 &&
          match.citation.excerpt.includes(match.chunk.headingContext),
      ),
      `citation lost its source heading for ${item.label}`,
    );
    }
  });
});
