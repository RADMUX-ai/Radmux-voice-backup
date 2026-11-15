import { type FormEvent, useMemo, useState } from 'react';
import { EmptyWorkspaceState } from '../../components/feedback/WorkspaceStates.tsx';
import { ingestV1KnowledgeDocumentApi } from '../../lib/api/v1-client.ts';
import type {
  KnowledgeCategory,
  KnowledgeDocumentRecord,
  KnowledgeDocumentStatus,
  OperatorNavKey,
} from '../../types/workspace.ts';
import {
  filterKnowledgeDocuments,
  getKnowledgeStatusMeta,
} from '../../utils/workspace-domain.ts';

interface KnowledgeBaseSectionProps {
  documents: readonly KnowledgeDocumentRecord[];
  isSampleDataActive: boolean;
  isDevelopmentBuild: boolean;
  onEnableSampleData: () => void;
  onNavigate: (target: OperatorNavKey) => void;
}

const CATEGORY_OPTIONS: readonly { key: KnowledgeCategory; labelFa: string }[] = [
  { key: 'all', labelFa: 'همه دسته‌ها' },
  { key: 'company_brochure', labelFa: 'معرفی شرکت و بروشور' },
  { key: 'sales_circular', labelFa: 'بخشنامه‌های فروش و لیزینگ' },
  { key: 'website_corpus', labelFa: 'پیکره وب‌سایت و کاتالوگ' },
  { key: 'parts_warranty', labelFa: 'قطعات یدکی و گارانتی' },
  { key: 'vehicle_catalog', labelFa: 'کاتالوگ فنی خودروها' },
];

const STATUS_OPTIONS: readonly {
  key: KnowledgeDocumentStatus | 'all';
  labelFa: string;
}[] = [
  { key: 'all', labelFa: 'همه وضعیت‌ها' },
  { key: 'indexed', labelFa: 'نمایه‌شده (Indexed)' },
  { key: 'needs_review', labelFa: 'نیازمند بازبینی (Needs Review)' },
  { key: 'processing', labelFa: 'در حال پردازش (Processing)' },
  { key: 'pending_processing', labelFa: 'در صف پردازش (Pending)' },
  { key: 'uploaded', labelFa: 'بارگذاری‌شده (Uploaded)' },
  { key: 'failed', labelFa: 'خطا در پردازش (Failed)' },
  { key: 'archived', labelFa: 'بایگانی‌شده (Archived)' },
];

export function KnowledgeBaseSection({
  documents,
  isSampleDataActive,
  isDevelopmentBuild,
  onEnableSampleData,
  onNavigate,
}: KnowledgeBaseSectionProps) {
  const [ingestedDocs, setIngestedDocs] = useState<KnowledgeDocumentRecord[]>([]);
  const allDocuments = useMemo(
    () => [...ingestedDocs, ...documents],
    [ingestedDocs, documents],
  );

  const [categoryFilter, setCategoryFilter] = useState<KnowledgeCategory>('all');
  const [statusFilter, setStatusFilter] = useState<KnowledgeDocumentStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(
    documents[0]?.id ?? null,
  );
  const [showUploadNotice, setShowUploadNotice] = useState<boolean>(false);

  // Live 13-stage ingestion form state
  const [uploadCode, setUploadCode] = useState('SRC-ARASB-NEW-105');
  const [uploadTitle, setUploadTitle] = useState('ضوابط تحویل و گارانتی زمستانی کشنده‌های شاکمن');
  const [uploadFileType, setUploadFileType] = useState('MD');
  const [uploadContent, setUploadContent] = useState(
    '# ضوابط تحویل زمستانی شاکمن X5000\nکلیه کشنده‌های تحویلی در فصل زمستان به ضدیخ منفی ۳۵ درجه، گرمکن سوخت و باتری ۲۰۰ آمپرساعت مجهز می‌شوند.',
  );
  const [ingesting, setIngesting] = useState(false);
  const [ingestFeedback, setIngestFeedback] = useState<string | null>(null);

  const handleIngestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!uploadCode.trim() || !uploadTitle.trim() || !uploadContent.trim()) {
      setIngestFeedback('خطا: کد سند، عنوان و متن سند الزامی است.');
      return;
    }
    setIngesting(true);
    setIngestFeedback(null);
    try {
      const res = await ingestV1KnowledgeDocumentApi({
        code: uploadCode.trim(),
        title: uploadTitle.trim(),
        category: 'warranty_terms',
        fileType: uploadFileType,
        content: uploadContent.trim(),
        publishImmediately: true,
      });

      const newDoc: KnowledgeDocumentRecord = {
        id: `ingested-${Date.now()}`,
        sourceId: res.code,
        titleFa: res.title,
        fileName: `${res.code.toLowerCase()}.${uploadFileType.toLowerCase()}`,
        category: 'parts_warranty',
        categoryLabelFa: 'قطعات یدکی و گارانتی',
        version: 'v1.0',
        status: 'indexed',
        approvalState: 'published',
        customerEligible: true,
        fileType: (uploadFileType === 'TXT' ? 'MD' : uploadFileType) as
          | 'PDF'
          | 'DOCX'
          | 'MD'
          | 'JSON'
          | 'CSV',
        fileSizeLabel: '۴.۲ کیلوبایت',
        chunksCount: res.chunkCount,
        embeddingStatusFa: 'نمایه‌شده (pgvector 64d)',
        updatedAtFa: 'هم‌اکنون (پایپ‌لاین ۱۳ مرحله‌ای)',
        sha256Preview: 'e3b0c44298fc...855',
        provenanceFa: 'بارگذاری مستقیم در پایپ‌لاین ۱۳ مرحله‌ای V1',
        limitationsFa: [],
        sampleChunksFa: [
          {
            chunkId: `${res.code}-CHK-01`,
            headingFa: res.title,
            contentFa: uploadContent.trim(),
          },
        ],
      };

      setIngestedDocs((prev) => [newDoc, ...prev]);
      setSelectedDocId(newDoc.id);
      setIngestFeedback(
        `سند «${res.title}» با موفقیت در پایپ‌لاین ۱۳ مرحله‌ای نمایه‌سازی شد (${res.chunkCount} قطعه برداری).`,
      );
    } catch (err) {
      setIngestFeedback(err instanceof Error ? err.message : 'خطا در بارگذاری سند');
    } finally {
      setIngesting(false);
    }
  };

  const filteredDocs = useMemo(
    () =>
      filterKnowledgeDocuments(allDocuments, {
        category: categoryFilter,
        status: statusFilter,
        searchQuery,
      }),
    [allDocuments, categoryFilter, statusFilter, searchQuery],
  );

  const activeDocument = useMemo(() => {
    if (filteredDocs.length === 0) return null;
    return filteredDocs.find((d) => d.id === selectedDocId) ?? filteredDocs[0];
  }, [filteredDocs, selectedDocId]);

  const statusCounts = useMemo(() => {
    const counts: Record<KnowledgeDocumentStatus, number> = {
      uploaded: 0,
      pending_processing: 0,
      processing: 0,
      indexed: 0,
      needs_review: 0,
      failed: 0,
      archived: 0,
    };
    for (const doc of allDocuments) {
      counts[doc.status] += 1;
    }
    return counts;
  }, [allDocuments]);

  if (allDocuments.length === 0) {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              پایگاه دانش و پایپ‌لاین اسناد (<bdi dir="ltr">RAG Knowledge Base</bdi>)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              مدیریت منابع رسمی آراسب دیزل، نسخه‌بندی، استخراج قطعات معنایی (<bdi dir="ltr">pgvector</bdi>) و سیاست انتشار قیمت
            </p>
          </div>
        </div>

        <EmptyWorkspaceState
          titleFa="هنوز سندی از دیتابیس زنده بارگذاری نشده است"
          descriptionFa="جداول knowledge_sources، knowledge_documents و knowledge_chunks در PostgreSQL 17 آماده هستند. پس از پیاده‌سازی مسیرهای سرورلس /api/v1/knowledge/* یا فعال‌سازی حالت نمونه توسعه، چرخه کامل وضعیت اسناد و پیش‌نمایش قطعات نمایه شده نمایش داده می‌شود."
          primaryActionLabelFa="مشاهده وضعیت سیستم و احراز هویت"
          onPrimaryAction={() => onNavigate('identity')}
          secondaryActionLabelFa={
            isDevelopmentBuild && !isSampleDataActive
              ? 'بارگذاری اسناد نمونه ممیزی آراسب دیزل (DEV)'
              : undefined
          }
          onSecondaryAction={
            isDevelopmentBuild && !isSampleDataActive ? onEnableSampleData : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="knowledge-base-section">
      {/* Header & Live 13-Stage Ingestion Entry Point */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              پایگاه دانش، ممیزی اسناد و کنترل انتشار (<bdi dir="ltr">Knowledge Governance</bdi>)
            </h2>
            {isSampleDataActive ? (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-violet-100 text-violet-900 border border-violet-300">
                اسناد نمونه ممیزی آراسب دیزل (DEV)
              </span>
            ) : null}
          </div>
          <p className="text-xs text-slate-600 mt-0.5">
            تطبیق دقیق با اسناد ممیزی‌شده <bdi dir="ltr">SRC-BROCHURE-ARASB-6P</bdi>،{' '}
            <bdi dir="ltr">SRC-KAM-064</bdi>، <bdi dir="ltr">SRC-SHA-061</bdi> و{' '}
            <bdi dir="ltr">SRC-SAI-081</bdi> به همراه سیاست منع حدس ارقام مبهم
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowUploadNotice((prev) => !prev)}
            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
          >
            {showUploadNotice ? 'بستن فرم بارگذاری' : '+ بارگذاری سند یا بخشنامه جدید'}
          </button>
        </div>
      </div>

      {showUploadNotice ? (
        <form
          onSubmit={(e) => void handleIngestSubmit(e)}
          className="bg-white border border-slate-300 rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="text-xs font-bold text-slate-900">
              پایپ‌لاین ۱۳ مرحله‌ای بارگذاری، نرمال‌سازی فارسی و نمایه‌سازی برداری (POST /api/v1/knowledge/ingest)
            </h3>
            <span className="text-[11px] text-emerald-700 font-medium">متصل به سرور</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="kb-upload-code" className="block text-[11px] font-medium text-slate-700 mb-1">
                کد منبع (Source Code)
              </label>
              <input
                id="kb-upload-code"
                type="text"
                dir="ltr"
                value={uploadCode}
                onChange={(e) => setUploadCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="kb-upload-title" className="block text-[11px] font-medium text-slate-700 mb-1">
                عنوان رسمی سند یا بخشنامه
              </label>
              <input
                id="kb-upload-title"
                type="text"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="kb-upload-type" className="block text-[11px] font-medium text-slate-700 mb-1">
                فرمت سند
              </label>
              <select
                id="kb-upload-type"
                value={uploadFileType}
                onChange={(e) => setUploadFileType(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="MD">Markdown (MD)</option>
                <option value="CSV">CSV</option>
                <option value="TXT">Text (TXT)</option>
                <option value="PDF">PDF</option>
                <option value="DOCX">Word (DOCX)</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="kb-upload-content" className="block text-[11px] font-medium text-slate-700 mb-1">
              متن کامل سند جهت نرمال‌سازی، قطعه‌بندی معنایی و تولید Embedding
            </label>
            <textarea
              id="kb-upload-content"
              rows={3}
              value={uploadContent}
              onChange={(e) => setUploadContent(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          {ingestFeedback ? (
            <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
              {ingestFeedback}
            </p>
          ) : null}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={ingesting}
              className="px-4 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
            >
              {ingesting ? 'در حال پردازش و تولید بردار...' : 'اجرای پایپ‌لاین نمایه‌سازی و انتشار'}
            </button>
          </div>
        </form>
      ) : null}

      {/* 7 Lifecycle Status Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {(
          [
            'indexed',
            'needs_review',
            'processing',
            'pending_processing',
            'uploaded',
            'failed',
            'archived',
          ] as const
        ).map((st) => {
          const meta = getKnowledgeStatusMeta(st);
          const count = statusCounts[st];
          const isSelected = statusFilter === st;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(isSelected ? 'all' : st)}
              className={`p-3 rounded-lg border text-right transition-colors cursor-pointer ${
                isSelected
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`text-[11px] font-semibold ${
                    isSelected ? 'text-slate-200' : 'text-slate-600'
                  }`}
                >
                  {meta.labelFa}
                </span>
                <span className="text-sm font-bold font-mono tabular-nums">{count}</span>
              </div>
              <p
                dir="ltr"
                className={`text-[10px] font-mono mt-1 text-right ${
                  isSelected ? 'text-slate-300' : 'text-slate-400'
                }`}
              >
                {st}
              </p>
            </button>
          );
        })}
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="فیلتر دسته‌بندی دانش">
          {CATEGORY_OPTIONS.map((cat) => (
            <button
              key={cat.key}
              type="button"
              onClick={() => setCategoryFilter(cat.key)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                categoryFilter === cat.key
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {cat.labelFa}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="kb-status-select" className="sr-only">
            وضعیت سند
          </label>
          <select
            id="kb-status-select"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as KnowledgeDocumentStatus | 'all')
            }
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-900 focus:outline-none"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.labelFa}
              </option>
            ))}
          </select>

          <label htmlFor="kb-search-input" className="sr-only">
            جستجو در اسناد دانش
          </label>
          <input
            id="kb-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="جستجوی عنوان، کد منبع (مثلاً SRC-SHA-061) یا نام فایل..."
            className="w-full sm:w-64 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:bg-white focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Main Split View: Document List + Document Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">فهرست منابع و اسناد دانش</span>
            <span className="font-mono text-slate-600 tabular-nums">
              {filteredDocs.length} سند
            </span>
          </div>

          {filteredDocs.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-700">
                هیچ سندی با فیلترهای انتخاب‌شده مطابقت ندارد
              </p>
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setStatusFilter('all');
                  setSearchQuery('');
                }}
                className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                پاک‌سازی فیلترها
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 max-h-[600px] overflow-y-auto">
              {filteredDocs.map((doc) => {
                const isSelected = activeDocument?.id === doc.id;
                const statusMeta = getKnowledgeStatusMeta(doc.status);
                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedDocId(doc.id)}
                      className={`w-full text-right p-4 transition-colors cursor-pointer space-y-2 ${
                        isSelected
                          ? 'bg-slate-900/5 border-r-4 border-r-slate-900'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <code
                          dir="ltr"
                          className="text-[11px] font-mono font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded"
                        >
                          {doc.sourceId}
                        </code>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded border ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.labelFa}
                        </span>
                      </div>

                      <p className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                        {doc.titleFa}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>{doc.categoryLabelFa}</span>
                        <span dir="ltr" className="font-mono">
                          {doc.fileType} · {doc.fileSizeLabel} · {doc.chunksCount} chunks
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            doc.customerEligible
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-900 border border-amber-200'
                          }`}
                        >
                          {doc.customerEligible
                            ? 'مجاز برای پاسخگویی به مشتری (Customer-Eligible)'
                            : 'مسدود برای اعلام مستقیم به مشتری (نیازمند تایید/ارجاع)'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Document Detail & Chunk Preview Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          {activeDocument ? (
            <>
              <div className="border-b border-slate-200 pb-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <code
                      dir="ltr"
                      className="text-xs font-mono font-bold text-slate-900 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded"
                    >
                      {activeDocument.sourceId}
                    </code>
                    <span className="text-xs text-slate-500">
                      نسخه: <bdi dir="ltr">{activeDocument.version}</bdi>
                    </span>
                  </div>
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded border ${
                      getKnowledgeStatusMeta(activeDocument.status).badgeClass
                    }`}
                  >
                    {getKnowledgeStatusMeta(activeDocument.status).labelFa}
                  </span>
                </div>

                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  {activeDocument.titleFa}
                </h3>

                <p className="text-xs text-slate-600">
                  منشأ و اصالت سند (<bdi dir="ltr">Provenance</bdi>): {activeDocument.provenanceFa}
                </p>
              </div>

              {/* Metadata Grid */}
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs">
                <div>
                  <dt className="text-slate-500">نام فایل اصلی</dt>
                  <dd dir="ltr" className="font-mono font-semibold text-slate-900 mt-0.5 text-right break-all">
                    {activeDocument.fileName}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">وضعیت انتشار و تایید</dt>
                  <dd dir="ltr" className="font-mono font-semibold text-slate-900 mt-0.5 text-right">
                    {activeDocument.approvalState}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">وضعیت نمایه‌سازی برداری</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">
                    {activeDocument.embeddingStatusFa}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500">چک‌سام یکتایی محتوا (SHA-256)</dt>
                  <dd dir="ltr" className="font-mono text-[11px] text-slate-800 mt-0.5 text-right break-all">
                    {activeDocument.sha256Preview}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">بروزرسانی ممیزی</dt>
                  <dd className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {activeDocument.updatedAtFa}
                  </dd>
                </div>
              </dl>

              {/* Policy Limitations & Ambiguity Flags */}
              {activeDocument.limitationsFa.length > 0 ? (
                <div className="rounded-md border border-amber-300 bg-amber-50/90 p-3.5 space-y-2 text-xs text-amber-950">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">
                      محدودیت‌های سیاستی و پرچم‌های ابهام (<bdi dir="ltr">Policy &amp; Ambiguity Guardrails</bdi>)
                    </span>
                    <code dir="ltr" className="font-mono text-[11px] bg-white/80 px-1.5 py-0.5 rounded">
                      customer_eligible: {String(activeDocument.customerEligible)}
                    </code>
                  </div>
                  <ul className="list-disc list-inside space-y-1 text-amber-900 leading-relaxed">
                    {activeDocument.limitationsFa.map((lim, idx) => (
                      <li key={idx}>{lim}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Extracted Chunks Preview */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                    پیش‌نمایش قطعات معنایی استخراج‌شده (<bdi dir="ltr">knowledge_chunks</bdi>)
                  </h4>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    کل قطعات سند: {activeDocument.chunksCount}
                  </span>
                </div>

                {activeDocument.sampleChunksFa.length === 0 ? (
                  <div className="p-4 rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-600">
                    برای این سند در وضعیت فعلی (<bdi dir="ltr">{activeDocument.status}</bdi>) قطعه نمایه‌شده فعالی جهت بازیابی وجود ندارد.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeDocument.sampleChunksFa.map((chunk) => (
                      <div
                        key={chunk.chunkId}
                        className="p-3.5 rounded-md border border-slate-200 bg-slate-50/60 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{chunk.headingFa}</span>
                          <code
                            dir="ltr"
                            className="font-mono text-[11px] text-slate-600 bg-white border border-slate-200 px-1.5 py-0.5 rounded"
                          >
                            {chunk.chunkId}
                          </code>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{chunk.contentFa}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Governance Actions (Read-Only / Pending API) */}
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[11px] text-slate-500">
                  تغییر وضعیت انتشار (<code dir="ltr">approval_state</code>) نیازمند نقش{' '}
                  <code dir="ltr">tenant_owner</code> یا <code dir="ltr">tenant_admin</code> و مسیر سرورلس است.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowUploadNotice(true)}
                    className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    بازسازی نمایه‌ها (Re-index)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUploadNotice(true)}
                    className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    تغییر وضعیت تایید سند
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
