import { type ChangeEvent, type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Upload,
  FileText,
  CheckCircle2,
  Archive,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Sparkles,
  BookOpen,
  Search,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import type {
  KnowledgeCategory,
  KnowledgeDocumentRecord,
  KnowledgeDocumentStatus,
  OperatorNavKey,
} from '../../types/workspace.ts';
import { SAMPLE_KNOWLEDGE_DOCUMENTS } from '../fixtures/arasb-sample-data.ts';
import {
  filterKnowledgeDocuments,
  getKnowledgeStatusMeta,
} from '../../utils/workspace-domain.ts';
import {
  archiveOrDeleteV1KnowledgeDocumentApi,
  fetchV1KnowledgeDocuments,
  ingestV1KnowledgeDocumentApi,
  retrieveV1KnowledgeApi,
  updateV1KnowledgeDocumentStateApi,
  reindexV1KnowledgeDocumentEmbeddingsApi,
  type V1KnowledgeChunkSummaryDto,
  type V1KnowledgeDocumentServerDto,
  type V1KnowledgeIngestionResultDto,
} from '../../lib/api/v1-client.ts';
import {
  CleanEmptyState,
  InlineFeedbackBanner,
  PageHeader,
  SearchInput,
  SegmentedControl,
  SlideOverDrawer,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

const CATEGORY_TABS: readonly { id: KnowledgeCategory; labelFa: string }[] = [
  { id: 'all', labelFa: 'همه اسناد' },
  { id: 'vehicle_catalog', labelFa: 'کاتالوگ خودرو' },
  { id: 'sales_circular', labelFa: 'بخشنامه فروش' },
  { id: 'parts_warranty', labelFa: 'قطعات و گارانتی' },
  { id: 'company_brochure', labelFa: 'بروشور سازمانی' },
  { id: 'website_corpus', labelFa: 'محتوای وب‌سایت' },
];

function mapServerDocToUiRecord(srv: V1KnowledgeDocumentServerDto): KnowledgeDocumentRecord {
  const categoryMap: Record<string, Exclude<KnowledgeCategory, 'all'>> = {
    catalog: 'vehicle_catalog',
    sales_circular: 'sales_circular',
    warranty: 'parts_warranty',
    parts: 'parts_warranty',
    faq: 'company_brochure',
    policy: 'website_corpus',
  };
  const labelMap: Record<Exclude<KnowledgeCategory, 'all'>, string> = {
    vehicle_catalog: 'کاتالوگ مشخصات فنی',
    sales_circular: 'بخشنامه فروش و لیزینگ',
    parts_warranty: 'گارانتی و قطعات یدکی',
    company_brochure: 'بروشور معرفی شرکت',
    website_corpus: 'سیاست‌ها و محتوای وب‌سایت',
  };
  const mappedCat = categoryMap[srv.category] ?? 'vehicle_catalog';
  const mappedStatus: KnowledgeDocumentStatus =
    srv.status === 'published'
      ? 'indexed'
      : srv.status === 'draft'
        ? 'needs_review'
        : srv.status === 'processing'
          ? 'processing'
          : srv.status === 'archived'
            ? 'archived'
            : 'failed';

  return {
    id: srv.id,
    sourceId: srv.code,
    titleFa: srv.title,
    fileName: `${srv.code.toLowerCase()}.${srv.fileType.toLowerCase()}`,
    category: mappedCat,
    categoryLabelFa: labelMap[mappedCat],
    version: srv.version,
    status: mappedStatus,
    approvalState:
      srv.approvalState === 'published' || srv.approvalState === 'approved'
        ? 'published'
        : srv.approvalState === 'archived'
          ? 'archived'
          : srv.approvalState === 'rejected'
            ? 'rejected'
            : 'pending_human_review',
    customerEligible: srv.status === 'published' && srv.approvalState === 'published',
    fileType: srv.fileType === 'TXT' ? 'MD' : srv.fileType,
    fileSizeLabel: `${Math.max(1, Math.round(srv.fileSizeBytes / 1024))} KB`,
    chunksCount: srv.chunkCount,
    semanticEmbeddingModel: srv.semanticEmbeddingModel ?? null,
    semanticEmbeddingCount: srv.semanticEmbeddingCount ?? 0,
    embeddingStatusFa: srv.semanticEmbeddingModel
      ? `${srv.semanticEmbeddingModel} · ${srv.semanticEmbeddingDimension ?? 1536}d (${srv.semanticEmbeddingCount ?? 0}/${srv.chunkCount} قطعه)`
      : `${srv.embeddingProvider} · ${srv.embeddingDimension}d (بردار معنایی هنوز کامل نشده)`,
    updatedAtFa: new Date(srv.updatedAt).toLocaleDateString('fa-IR'),
    sha256Preview: `${srv.checksumSha256.slice(0, 16)}...`,
    provenanceFa: srv.storagePath
      ? `ذخیره در فضای ابری (${srv.storagePath})`
      : 'ثبت‌شده در پایگاه دانش سرور',
    limitationsFa:
      srv.status !== 'published' || srv.approvalState !== 'published'
        ? ['این سند منتشرشده و تأییدشده نیست و در پاسخ‌های مشتری استفاده نمی‌شود.']
        : [],
    sampleChunksFa: [
      {
        chunkId: `${srv.code}-CHK-01`,
        headingFa: srv.title,
        contentFa: srv.summary,
      },
    ],
  };
}

export function KnowledgeBaseSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, onEnableSampleFixtures, onNavigate, idToken } = props;

  const [categoryFilter, setCategoryFilter] = useState<KnowledgeCategory>('all');
  const [statusFilter, setStatusFilter] = useState<KnowledgeDocumentStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [liveServerDocs, setLiveServerDocs] = useState<readonly KnowledgeDocumentRecord[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>(
    SAMPLE_KNOWLEDGE_DOCUMENTS[0]?.id ?? '',
  );
  const [showTechnicalDetails, setShowTechnicalDetails] = useState<boolean>(false);

  // Slide-over drawer for ingestion
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState<boolean>(false);
  const [newCode, setNewCode] = useState<string>('SRC-DOC-109');
  const [newTitle, setNewTitle] = useState<string>('');
  const [newCategory, setNewCategory] = useState<string>('catalog');
  const [newFileType, setNewFileType] = useState<'MD' | 'TXT' | 'CSV' | 'PDF' | 'DOCX'>('MD');
  const [newContent, setNewContent] = useState<string>('');
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [selectedFileMime, setSelectedFileMime] = useState<string>('');
  const [selectedFileBase64, setSelectedFileBase64] = useState<string>('');
  const [publishImmediately, setPublishImmediately] = useState<boolean>(false);
  const [ingesting, setIngesting] = useState<boolean>(false);
  const [stateUpdating, setStateUpdating] = useState<boolean>(false);
  const [reindexingDocId, setReindexingDocId] = useState<string | null>(null);
  const [reindexingAll, setReindexingAll] = useState<boolean>(false);
  const [reindexProgress, setReindexProgress] = useState<{ documentId: string; processed: number; remaining: number } | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
  const [ragQuery, setRagQuery] = useState<string>('');
  const [ragSearching, setRagSearching] = useState<boolean>(false);
  const [ragMatches, setRagMatches] = useState<
    readonly {
      readonly chunk: V1KnowledgeChunkSummaryDto & {
        documentCode?: string;
        documentTitle?: string;
        documentVersion?: string;
      };
      readonly score: number;
    }[]
  >([]);
  const [ragSearchedOnce, setRagSearchedOnce] = useState<boolean>(false);
  const [lastIngestedResult, setLastIngestedResult] =
    useState<V1KnowledgeIngestionResultDto | null>(null);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  const refreshLiveDocuments = useCallback(async () => {
    try {
      const serverList = await fetchV1KnowledgeDocuments(idToken);
      const mapped = serverList.map(mapServerDocToUiRecord);
      setLiveServerDocs(mapped);
      if (mapped.length > 0) {
        setSelectedDocId((prev) =>
          prev && mapped.some((d) => d.id === prev) ? prev : mapped[0].id,
        );
      }
    } catch {
      // Keep fallback
    }
  }, [idToken]);

  useEffect(() => {
    void refreshLiveDocuments();
  }, [refreshLiveDocuments]);

  const handleBinaryFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setSelectedFileName('');
      setSelectedFileMime('');
      setSelectedFileBase64('');
      return;
    }
    setSelectedFileName(file.name);
    setSelectedFileMime(file.type || 'application/octet-stream');
    const ext = file.name.split('.').pop()?.toUpperCase();
    if (ext === 'PDF' || ext === 'DOCX' || ext === 'CSV' || ext === 'TXT' || ext === 'MD') {
      setNewFileType(ext);
    }
    if (!newTitle.trim()) {
      setNewTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64Part = result.includes(',') ? result.split(',')[1] : result;
      setSelectedFileBase64(base64Part || '');
    };
    reader.readAsDataURL(file);
  };

  const handleIngestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || (!newContent.trim() && !selectedFileBase64)) return;
    setIngesting(true);
    setFeedback(null);
    try {
      const result = await ingestV1KnowledgeDocumentApi(
        {
          code: newCode.trim() || `SRC-DOC-${Date.now().toString().slice(-3)}`,
          title: newTitle.trim(),
          category: newCategory,
          fileType: newFileType,
          content: newContent.trim() || undefined,
          fileBytesBase64: selectedFileBase64 || undefined,
          fileName: selectedFileName || undefined,
          mimeType: selectedFileMime || undefined,
          version: '1.0',
          publishImmediately,
        },
        idToken,
      );
      setLastIngestedResult(result);
      await refreshLiveDocuments();
      setSelectedDocId(result.document.id);
      setNewTitle('');
      setNewContent('');
      setSelectedFileName('');
      setSelectedFileBase64('');
      setUploadDrawerOpen(false);
      setFeedback({
        tone: 'success',
        message: `سند «${result.document.title}» با موفقیت به ${result.chunks.length} قطعه تقسیم و در پایگاه دانش نمایه‌سازی شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در پردازش و نمایه‌سازی سند',
      });
    } finally {
      setIngesting(false);
    }
  };

  const handleToggleDocumentState = async (
    docId: string,
    nextStatus: 'published' | 'draft' | 'archived',
  ) => {
    setStateUpdating(true);
    setFeedback(null);
    setConfirmDeleteDocId(null);
    try {
      if (nextStatus === 'archived') {
        await archiveOrDeleteV1KnowledgeDocumentApi(docId, 'archive', idToken);
      } else {
        await updateV1KnowledgeDocumentStateApi(
          {
            id: docId,
            status: nextStatus,
            approvalState: nextStatus === 'published' ? 'published' : nextStatus,
          },
          idToken,
        );
      }
      await refreshLiveDocuments();
      setFeedback({
        tone: 'success',
        message:
          nextStatus === 'published'
            ? 'سند تایید شد و در پاسخ‌های دستیار هوشمند فعال گردید.'
            : 'سند با موفقیت به بایگانی منتقل و از چرخه بازیابی خارج شد.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در تغییر وضعیت سند',
      });
    } finally {
      setStateUpdating(false);
    }
  };

  const handleSemanticReindex = async (docId: string) => {
    setReindexingDocId(docId);
    setReindexProgress({ documentId: docId, processed: 0, remaining: 0 });
    setFeedback(null);
    try {
      let offset = 0;
      let processedTotal = 0;
      let complete = false;
      let iterations = 0;
      while (!complete && iterations < 100) {
        const progress = await reindexV1KnowledgeDocumentEmbeddingsApi(docId, offset, 16, idToken);
        processedTotal += progress.processed;
        complete = progress.complete;
        setReindexProgress({
          documentId: docId,
          processed: processedTotal,
          remaining: progress.remaining,
        });
        if (complete) break;
        if (progress.processed === 0 || progress.nextOffset <= offset) {
          throw new Error('پیشرفت بازسازی متوقف شد؛ وضعیت قطعات باقی‌مانده را بررسی کنید.');
        }
        offset = progress.nextOffset;
        iterations += 1;
      }
      if (!complete) {
        throw new Error('بازسازی در سقف تعداد دسته‌ها کامل نشد؛ عملیات را دوباره اجرا کنید تا ادامه یابد.');
      }
      setFeedback({
        tone: 'success',
        message: `بازسازی Embedding معنایی ۱۵۳۶‌بُعدی کامل شد؛ ${processedTotal} قطعه پردازش شد. انتشار سند همچنان نیازمند تأیید جداگانه مدیر است.`,
      });
      await refreshLiveDocuments();
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بازسازی Embedding معنایی',
      });
    } finally {
      setReindexingDocId(null);
    }
  };

  const handleSemanticReindexAllDocuments = async () => {
    if (!idToken) {
      setFeedback({
        tone: 'danger',
        message: 'برای بازسازی Embedding اسناد، نشست معتبر مدیر لازم است.',
      });
      return;
    }
    if (reindexableDocuments.length === 0 || reindexingAll || reindexingDocId !== null) return;

    setReindexingAll(true);
    setFeedback(null);
    let totalProcessed = 0;
    let completedDocuments = 0;
    try {
      for (const doc of reindexableDocuments) {
        setReindexingDocId(doc.id);
        setReindexProgress({
          documentId: doc.id,
          processed: 0,
          remaining: doc.chunksCount,
        });
        let offset = 0;
        let processedForDocument = 0;
        let complete = false;
        let iterations = 0;

        while (!complete && iterations < 100) {
          const progress = await reindexV1KnowledgeDocumentEmbeddingsApi(
            doc.id,
            offset,
            16,
            idToken,
          );
          processedForDocument += progress.processed;
          totalProcessed += progress.processed;
          complete = progress.complete;
          setReindexProgress({
            documentId: doc.id,
            processed: processedForDocument,
            remaining: progress.remaining,
          });
          if (complete) break;
          if (progress.processed === 0 || progress.nextOffset <= offset) {
            throw new Error(`بازسازی سند «${doc.titleFa}» متوقف شد؛ ${progress.remaining} قطعه باقی مانده است.`);
          }
          offset = progress.nextOffset;
          iterations += 1;
        }

        if (!complete) {
          throw new Error(`بازسازی سند «${doc.titleFa}» به سقف دسته‌ها رسید؛ عملیات را دوباره اجرا کنید تا ادامه یابد.`);
        }
        completedDocuments += 1;
      }

      await refreshLiveDocuments();
      setFeedback({
        tone: 'success',
        message: `بازسازی ${completedDocuments} سند کامل شد؛ ${totalProcessed} قطعه Embedding معنایی تولید شد. وضعیت انتشار اسناد تغییر نکرد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'بازسازی دسته‌ای Embedding اسناد پیش‌نویس ناموفق بود.',
      });
    } finally {
      setReindexingDocId(null);
      setReindexingAll(false);
    }
  };

  const handleSoftDeleteDocument = async (docId: string) => {
    setStateUpdating(true);
    setFeedback(null);
    try {
      const res = await archiveOrDeleteV1KnowledgeDocumentApi(docId, 'soft_delete', idToken);
      setConfirmDeleteDocId(null);
      await refreshLiveDocuments();
      setFeedback({
        tone: 'info',
        message: `سند به‌صورت نرم حذف شد و ${res.removedChunks} قطعه برداری از شاخص جستجو پاک گردید.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در حذف نرم سند دانش',
      });
    } finally {
      setStateUpdating(false);
    }
  };

  const handleRunRagRetrievalTest = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = ragQuery.trim();
    if (!trimmed || ragSearching) return;
    setRagSearching(true);
    setFeedback(null);
    try {
      const matches = await retrieveV1KnowledgeApi(trimmed, 4, idToken);
      setRagMatches(matches);
      setRagSearchedOnce(true);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در اجرای جستجوی معنایی پایگاه دانش',
      });
    } finally {
      setRagSearching(false);
    }
  };

  const combinedDocs = useMemo(() => {
    if (liveServerDocs.length > 0 && !demoFixturesEnabled) {
      return liveServerDocs;
    }
    if (demoFixturesEnabled) {
      const liveIds = new Set(liveServerDocs.map((d) => d.sourceId));
      return [
        ...liveServerDocs,
        ...SAMPLE_KNOWLEDGE_DOCUMENTS.filter((d) => !liveIds.has(d.sourceId)),
      ];
    }
    return [];
  }, [liveServerDocs, demoFixturesEnabled]);

  const filteredDocs = useMemo(
    () =>
      filterKnowledgeDocuments(combinedDocs, {
        category: categoryFilter,
        status: statusFilter,
        searchQuery,
      }),
    [combinedDocs, categoryFilter, statusFilter, searchQuery],
  );

  const activeDoc = useMemo(
    () =>
      filteredDocs.find((d) => d.id === selectedDocId) ??
      filteredDocs[0] ??
      null,
    [filteredDocs, selectedDocId],
  );

  const reindexableDocuments = useMemo(
    () =>
      liveServerDocs.filter(
        (doc) =>
          doc.status !== 'archived' &&
          doc.approvalState !== 'archived' &&
          doc.approvalState !== 'rejected' &&
          doc.chunksCount > 0 &&
          (!doc.semanticEmbeddingModel ||
            (doc.semanticEmbeddingCount ?? 0) < doc.chunksCount),
      ),
    [liveServerDocs],
  );

  if (!demoFixturesEnabled && liveServerDocs.length === 0) {
    return (
      <div className="space-y-6" data-testid="knowledge-base-section">
        <PageHeader
          title="پایگاه دانش"
          subtitle="مدیریت اسناد رسمی، کاتالوگ محصولات، بخشنامه‌های فروش و منابع پاسخگویی دستیار هوشمند"
          actions={
            <button
              type="button"
              onClick={() => setUploadDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>بارگذاری سند جدید</span>
            </button>
          }
        />
        <CleanEmptyState
          title="هیچ سندی در پایگاه دانش ثبت نشده است"
          description="برای فعال‌سازی پاسخگویی مستند دستیار هوشمند، اولین سند یا کاتالوگ را بارگذاری کنید."
          actionLabel="بارگذاری داده‌های نمونه"
          onAction={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="knowledge-base-section">
      <PageHeader
        title="پایگاه دانش"
        subtitle="کتابخانه اسناد، کاتالوگ خودروها، بخشنامه‌های فروش و کنترل منابع مورد استفاده دستیار هوشمند"
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="kb-semantic-reindex-all-btn"
              disabled={
                reindexableDocuments.length === 0 ||
                reindexingAll ||
                reindexingDocId !== null ||
                stateUpdating
              }
              onClick={() => void handleSemanticReindexAllDocuments()}
              title="Embedding اسناد Published و Draft مجاز را به‌روزرسانی می‌کند؛ اسناد بایگانی یا ردشده پردازش نمی‌شوند."
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-medium cursor-pointer disabled:opacity-45"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reindexingAll ? 'animate-spin' : ''}`} />
              <span>
                {reindexingAll
                  ? 'در حال بازسازی Embedding...'
                  : `بازسازی Embedding اسناد مجاز (${reindexableDocuments.length})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#0066CC]" />
              <span>تست بازیابی در دستیار هوشمند</span>
            </button>
            <button
              type="button"
              data-testid="toggle-ingest-form-btn"
              onClick={() => setUploadDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>بارگذاری سند جدید</span>
            </button>
          </div>
        }
      />

      {reindexingAll && reindexProgress ? (
        <div
          data-testid="kb-semantic-reindex-all-progress"
          role="status"
          className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-800"
        >
          <div className="font-medium">
            {reindexableDocuments.find((doc) => doc.id === reindexProgress.documentId)?.titleFa ?? 'سند پیش‌نویس'}
          </div>
          <div className="mt-1 tabular-nums">
            {reindexProgress.processed} قطعه پردازش شده · {reindexProgress.remaining} قطعه باقی‌مانده
          </div>
          <div className="mt-1 text-[11px] text-blue-700">
            وضعیت انتشار تغییر نمی‌کند؛ فقط اسناد Published برای پاسخ مشتری قابل بازیابی‌اند.
          </div>
        </div>
      ) : null}

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {/* Category Filter Tabs */}
      <div className="overflow-x-auto pb-1">
        <SegmentedControl
          ariaLabel="فیلتر دسته‌بندی اسناد"
          value={categoryFilter}
          onChange={setCategoryFilter}
          options={CATEGORY_TABS.map((t) => ({ id: t.id, label: t.labelFa }))}
          size="sm"
        />
      </div>

      {/* Main Split View: Document Library Table & Document Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Document Library List */}
        <section
          aria-label="فهرست اسناد پایگاه دانش"
          className="lg:col-span-7 rmx-surface rounded-xl overflow-hidden"
        >
          <div className="p-3.5 border-b border-slate-200/80 bg-slate-50/50 flex flex-col sm:flex-row gap-2.5">
            <SearchInput
              id="kb-search-input"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="جستجوی عنوان سند، کد مرجع یا نام فایل..."
              className="flex-1"
            />
            <select
              aria-label="فیلتر وضعیت پردازش سند"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as KnowledgeDocumentStatus | 'all')
              }
              className="sm:w-44 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0066CC] focus:outline-none"
            >
              <option value="all">همه وضعیت‌ها</option>
              <option value="indexed">منتشرشده و فعال</option>
              <option value="needs_review">نیازمند بازبینی</option>
              <option value="processing">در حال پردازش</option>
              <option value="archived">بایگانی‌شده</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-200/80">
                <tr>
                  <th className="py-3 px-4 font-medium">عنوان سند</th>
                  <th className="py-3 px-3 font-medium">دسته‌بندی</th>
                  <th className="py-3 px-3 font-medium">وضعیت</th>
                  <th className="py-3 px-4 font-medium text-left">قطعات / بروزرسانی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/75">
                {filteredDocs.map((doc) => {
                  const isSelected = activeDoc?.id === doc.id;
                  const statusMeta = getKnowledgeStatusMeta(doc.status);
                  const tone =
                    doc.status === 'indexed'
                      ? 'success'
                      : doc.status === 'needs_review'
                        ? 'warning'
                        : doc.status === 'failed'
                          ? 'danger'
                          : 'neutral';

                  return (
                    <tr
                      key={doc.id}
                      onClick={() => setSelectedDocId(doc.id)}
                      className={`transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#0066CC]/[0.06]' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <FileText
                            className={`w-4 h-4 shrink-0 ${
                              isSelected ? 'text-[#0066CC]' : 'text-slate-400'
                            }`}
                          />
                          <div>
                            <div className="font-semibold text-slate-900">{doc.titleFa}</div>
                            <div className="text-[11px] text-slate-400 font-mono mt-0.5" dir="ltr">
                              {doc.sourceId} · {doc.fileType} ({doc.fileSizeLabel})
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-slate-600">{doc.categoryLabelFa}</td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <StatusDotText label={statusMeta.labelFa} tone={tone} />
                      </td>
                      <td className="py-3.5 px-4 text-left tabular-nums text-slate-500 whitespace-nowrap">
                        <div>{doc.chunksCount} قطعه</div>
                        <div className="text-[11px] text-slate-400">{doc.updatedAtFa}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Document Detail & Chunk Preview Inspector */}
        <section
          aria-label="جزئیات سند و قطعات متن"
          className="lg:col-span-5 rmx-surface rounded-xl overflow-hidden flex flex-col"
        >
          {activeDoc ? (
            <>
              <div className="p-5 border-b border-slate-200/80 bg-white space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <code dir="ltr" className="font-mono font-semibold text-slate-800">
                        {activeDoc.sourceId}
                      </code>
                      <span aria-hidden="true">·</span>
                      <span>نسخه {activeDoc.version}</span>
                    </div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {activeDoc.titleFa}
                    </h2>
                    <p className="text-xs text-slate-500">{activeDoc.categoryLabelFa}</p>
                  </div>

                  <StatusDotText
                    label={
                      activeDoc.customerEligible
                        ? 'مجاز برای پاسخ به مشتری'
                        : 'محدود به بازبینی داخلی'
                    }
                    tone={activeDoc.customerEligible ? 'success' : 'warning'}
                  />
                </div>

                {/* Approval & Lifecycle Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.08]">
                  <button
                    type="button"
                    disabled={stateUpdating || activeDoc.status === 'indexed'}
                    onClick={() => void handleToggleDocumentState(activeDoc.id, 'published')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>تایید و انتشار برای دستیار هوشمند</span>
                  </button>
                  <button
                    type="button"
                    data-testid="kb-semantic-reindex-btn"
                    disabled={stateUpdating || reindexingDocId !== null || activeDoc.chunksCount <= 0}
                    onClick={() => void handleSemanticReindex(activeDoc.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${reindexingDocId === activeDoc.id ? 'animate-spin' : ''}`} />
                    <span>{reindexingDocId === activeDoc.id ? 'در حال بازسازی معنایی...' : 'بازسازی Embedding معنایی'}</span>
                  </button>
                  {reindexProgress?.documentId === activeDoc.id && reindexingDocId === activeDoc.id ? (
                    <span className="text-[11px] text-blue-700">
                      {reindexProgress.processed} قطعه پردازش شده · {reindexProgress.remaining} باقی‌مانده
                    </span>
                  ) : null}
                  <button
                    type="button"
                    data-testid="kb-archive-doc-btn"
                    disabled={stateUpdating || activeDoc.status === 'archived'}
                    onClick={() => void handleToggleDocumentState(activeDoc.id, 'archived')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#1D2128] hover:bg-[#262B35] text-[#F5F6F8] text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Archive className="w-3.5 h-3.5 text-[#A2A7B2]" />
                    <span>انتقال به بایگانی</span>
                  </button>
                  {confirmDeleteDocId === activeDoc.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="kb-confirm-soft-delete-btn"
                        disabled={stateUpdating}
                        onClick={() => void handleSoftDeleteDocument(activeDoc.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>تایید حذف نرم</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDocId(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-white/[0.12] bg-[#101216] text-[#A2A7B2] hover:text-[#F5F6F8] text-xs cursor-pointer"
                      >
                        انصراف
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="kb-soft-delete-doc-btn"
                      disabled={stateUpdating}
                      onClick={() => setConfirmDeleteDocId(activeDoc.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف نرم</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Limitations Warning if any */}
              {activeDoc.limitationsFa.length > 0 ? (
                <div className="mx-5 mt-4 rounded-xl bg-amber-50/90 border border-amber-200 p-3.5 text-xs text-amber-950 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>محدودیت‌های سیاست افشای اطلاعات روی این سند:</span>
                  </div>
                  <ul className="list-disc pr-4 space-y-1 text-amber-900">
                    {activeDoc.limitationsFa.map((lim) => (
                      <li key={lim}>{lim}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Sample Chunks Preview */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#0066CC]" />
                    <span>پیش‌نمایش قطعات نمایه‌سازی‌شده ({activeDoc.chunksCount} قطعه)</span>
                  </h3>
                </div>

                <div className="space-y-2.5">
                  {activeDoc.sampleChunksFa.map((chunk) => (
                    <div
                      key={chunk.chunkId}
                      className="rounded-xl bg-slate-50/80 border border-slate-200/80 p-3.5 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">{chunk.headingFa}</span>
                        <code dir="ltr" className="font-mono text-[11px] text-slate-400">
                          {chunk.chunkId}
                        </code>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{chunk.contentFa}</p>
                    </div>
                  ))}
                </div>

                {/* Progressive Disclosure for Technical Metadata */}
                <div className="pt-3 border-t border-slate-200/75">
                  <button
                    type="button"
                    onClick={() => setShowTechnicalDetails((v) => !v)}
                    className="w-full flex items-center justify-between py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <span>مشخصات فنی نمایه‌سازی و یکتایی سند</span>
                    {showTechnicalDetails ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>

                  {showTechnicalDetails ? (
                    <dl className="mt-2.5 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3.5 text-xs border border-slate-200/70 tabular-nums">
                      <div>
                        <dt className="text-slate-400">مدل برداری (Embedding)</dt>
                        <dd dir="ltr" className="font-mono text-slate-800 text-right mt-0.5">
                          {activeDoc.embeddingStatusFa}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">شناسه یکتایی (SHA-256)</dt>
                        <dd dir="ltr" className="font-mono text-slate-800 text-right mt-0.5">
                          {activeDoc.sha256Preview}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-slate-400">محل نگهداری</dt>
                        <dd className="text-slate-700 mt-0.5">{activeDoc.provenanceFa}</dd>
                      </div>
                    </dl>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {/* Interactive RAG Semantic Retrieval Sandbox */}
      <SurfacePanel
        title="آزمون بازیابی معنایی پایگاه دانش (RAG Retrieval)"
        subtitle="بررسی رتبه‌بندی قطعات دانش و امتیاز شباهت برداری پیش از پاسخگویی به مشتری"
        actions={<Search className="w-4 h-4 text-[#737A87]" />}
      >
        <div className="space-y-4 text-xs">
          <form onSubmit={(e) => void handleRunRagRetrievalTest(e)} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              data-testid="kb-rag-query-input"
              value={ragQuery}
              onChange={(e) => setRagQuery(e.target.value)}
              placeholder="عبارت یا پرسش نمونه برای بررسی قطعات بازیابی‌شده..."
              className="flex-1 rounded-xl border border-white/[0.12] bg-[#101216] px-3.5 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
            <button
              type="submit"
              data-testid="kb-rag-search-btn"
              disabled={ragSearching || !ragQuery.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{ragSearching ? 'در حال جستجو...' : 'آزمایش بازیابی RAG'}</span>
            </button>
          </form>

          {ragSearchedOnce && ragMatches.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#101216] p-4 text-center text-[#737A87]">
              قطعه منطبقی با آستانه شباهت برای این پرسش یافت نشد.
            </div>
          ) : null}

          {ragMatches.length > 0 ? (
            <div data-testid="kb-rag-results" className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {ragMatches.map((m, idx) => (
                <div
                  key={`${m.chunk.id || m.chunk.chunkIndex}-${idx}`}
                  className="rounded-xl border border-white/[0.09] bg-[#101216] p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#F5F6F8] truncate">
                      {m.chunk.documentTitle || m.chunk.headingContext || 'سند سازمانی'}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-400 tabular-nums shrink-0" dir="ltr">
                      score {(m.score * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[#60A5FA]" dir="ltr">
                    {m.chunk.documentCode ? `${m.chunk.documentCode} · ` : ''}
                    {m.chunk.headingContext || `Chunk #${m.chunk.chunkIndex + 1}`}
                  </div>
                  <p className="text-[#A2A7B2] leading-relaxed line-clamp-3">
                    {m.chunk.content}
                  </p>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </SurfacePanel>

      {/* Slide-Over Drawer: Upload & Ingest Document */}
      <SlideOverDrawer
        open={uploadDrawerOpen}
        onClose={() => setUploadDrawerOpen(false)}
        title="بارگذاری و نمایه‌سازی سند جدید"
        subtitle="افزودن فایل یا متن رسمی به پایگاه دانش جهت استفاده در پاسخ‌های دستیار هوشمند"
      >
        <form
          onSubmit={(e) => void handleIngestSubmit(e)}
          className="space-y-4 text-xs"
          data-testid="live-knowledge-ingest-form"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">کد مرجع سند</label>
              <input
                type="text"
                dir="ltr"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                required
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 font-mono text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">دسته‌بندی</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="catalog">کاتالوگ مشخصات فنی خودرو</option>
                <option value="sales_circular">بخشنامه فروش و لیزینگ</option>
                <option value="warranty">شرایط گارانتی و خدمات</option>
                <option value="parts">قطعات یدکی</option>
                <option value="faq">پرسش‌های متداول</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">عنوان رسمی سند</label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="مثال: کاتالوگ فنی و راهنمای خدمات محصول"
              required
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-dashed border-white/[0.16] bg-[#101216] p-4 space-y-2">
            <label className="block font-medium text-[#F5F6F8]">
              انتخاب فایل سند (PDF, DOCX, TXT, MD, CSV)
            </label>
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md,.csv"
              onChange={handleBinaryFileChange}
              className="block w-full text-xs text-[#A2A7B2] file:ml-3 file:rounded-lg file:border-0 file:bg-[#2563EB] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-[#1D4ED8] cursor-pointer"
            />
            {selectedFileName ? (
              <p className="text-[11px] font-medium text-emerald-400">
                فایل انتخاب‌شده: <span dir="ltr">{selectedFileName}</span>
              </p>
            ) : (
              <p className="text-[11px] text-[#737A87]">
                می‌توانید فایل باینری انتخاب کنید یا متن سند را مستقیماً در کادر زیر وارد نمایید.
              </p>
            )}
          </div>

          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">
              محتوای متنی سند (برای قطعه‌بندی و استخراج بردارهای معنایی)
            </label>
            <textarea
              rows={6}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="متن کامل بخشنامه، مشخصات فنی یا شرایط گارانتی را وارد کنید..."
              required={!selectedFileBase64}
              className="w-full rounded-xl border border-white/[0.12] bg-[#101216] p-3 text-[#F5F6F8] leading-relaxed focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[#A2A7B2] cursor-pointer">
            <input
              type="checkbox"
              checked={publishImmediately}
              onChange={(e) => setPublishImmediately(e.target.checked)}
              className="rounded border-white/20 text-[#2563EB]"
            />
            <span>انتشار فوری پس از بررسی و تأیید مدیر (در غیر این صورت سند در Draft می‌ماند)</span>
          </label>

          {lastIngestedResult ? (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-xs text-emerald-300">
              آخرین سند پردازش‌شده: {lastIngestedResult.document.title} (
              {lastIngestedResult.chunks.length} قطعه)
            </div>
          ) : null}

          <div className="pt-3 border-t border-white/[0.08] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setUploadDrawerOpen(false)}
              className="px-4 py-2 rounded-lg border border-white/[0.12] bg-[#1D2128] text-[#F5F6F8] hover:bg-[#262B35] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={ingesting}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {ingesting ? 'در حال قطعه‌بندی و نمایه‌سازی...' : 'پردازش و ذخیره سند'}
            </button>
          </div>
        </form>
      </SlideOverDrawer>
    </div>
  );
}
