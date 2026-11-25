import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  UserPlus,
  Building2,
  MapPin,
  Phone,
  Mail,
  Sparkles,
  Lock,
  MessageSquare,
  TicketCheck,
  Plus,
  Download,
  Upload,
  CopyCheck,
  KeyRound,
  ShieldCheck,
  Copy,
  RefreshCw,
} from 'lucide-react';
import type {
  CustomerCrmRecord,
  CustomerLifecycleStatus,
  OperatorNavKey,
} from '../../types/workspace.ts';
import { SAMPLE_CUSTOMERS } from '../fixtures/arasb-sample-data.ts';
import { filterCustomers } from '../../utils/workspace-domain.ts';
import {
  createV1CustomerApi,
  createV1CustomerClaimTokenApi,
  fetchV1Customers,
  scanV1CrmDuplicates,
  updateV1CustomerApi,
  type V1CustomerClaimInvitationDto,
  type V1CustomerServerDto,
  type V1DuplicateCustomerGroupDto,
} from '../../lib/api/v1-client.ts';
import {
  CleanEmptyState,
  InlineFeedbackBanner,
  ModalDialog,
  PageHeader,
  SearchInput,
  SegmentedControl,
  StatusDotText,
  SurfacePanel,
} from '../../design-system/components/Primitives.tsx';

function getCustomerLifecycleMeta(status: CustomerLifecycleStatus): { labelFa: string } {
  switch (status) {
    case 'fleet_account':
      return { labelFa: 'حساب ناوگانی' };
    case 'active_buyer':
      return { labelFa: 'خریدار فعال' };
    case 'after_sales':
      return { labelFa: 'خدمات پس از فروش' };
    case 'lead':
    default:
      return { labelFa: 'سرنخ فروش' };
  }
}

const LIFECYCLE_TABS: readonly {
  id: CustomerLifecycleStatus | 'all';
  label: string;
}[] = [
  { id: 'all', label: 'همه مشتریان' },
  { id: 'lead', label: 'سرنخ فروش' },
  { id: 'active_buyer', label: 'خریدار فعال' },
  { id: 'fleet_account', label: 'حساب ناوگانی' },
  { id: 'after_sales', label: 'خدمات پس از فروش' },
];

function mapServerCustomerToUiRecord(srv: V1CustomerServerDto): CustomerCrmRecord {
  const lifecycleStatus: CustomerLifecycleStatus =
    srv.segment === 'fleet_corporate'
      ? 'fleet_account'
      : srv.leadStage === 'after_sales'
        ? 'after_sales'
        : srv.leadStage === 'won_customer' || srv.leadStage === 'negotiation'
          ? 'active_buyer'
          : 'lead';

  return {
    id: srv.id,
    code: `CRM-${srv.id.slice(-4).toUpperCase()}`,
    fullNameFa: srv.fullName,
    organizationFa: srv.companyName || 'مشتری حقیقی',
    phone: srv.phone,
    email: srv.email || 'ثبت نشده',
    cityFa: srv.city || 'تهران',
    lifecycleStatus,
    assignedOwnerFa: srv.assignedOwnerName || 'واحد فروش سازمانی',
    tagsFa:
      (srv.tags ?? []).length > 0
        ? (srv.tags ?? [])
        : srv.interestedProduct
          ? [srv.interestedProduct]
          : ['پرونده CRM'],
    totalConversations: srv.totalConversationsCount ?? 0,
    openTicketsCount: srv.openTicketsCount ?? 0,
    lastInteractionFa: new Date(srv.lastContactAt || srv.createdAt).toLocaleDateString('fa-IR'),
    interestedProductsFa: srv.interestedProduct ? [srv.interestedProduct] : [],
    publicSummaryFa: srv.notesSummary || 'یادداشت عمومی برای این پرونده ثبت نشده است.',
    internalOperatorNotesFa: srv.notesSummary
      ? [
          {
            id: `note-${srv.id}`,
            authorFa: srv.assignedOwnerName || 'کارشناس CRM',
            createdAtFa: new Date(srv.lastContactAt || srv.createdAt).toLocaleDateString('fa-IR'),
            bodyFa: srv.notesSummary,
          },
        ]
      : [],
    memories: (srv.memories ?? []).map((m) => ({
      id: m.id,
      category:
        m.memoryType === 'fact'
          ? 'structured_fact'
          : m.memoryType === 'summary'
            ? 'episodic_summary'
            : 'short_term',
      labelFa:
        m.memoryType === 'purchase_intent'
          ? 'قصد خرید'
          : m.memoryType === 'preference'
            ? 'ترجیح مشتری'
            : 'واقعیت ثبت‌شده',
      valueFa: m.content,
      verificationStatus: m.confidence >= 0.8 ? 'verified' : 'unverified',
      provenance: 'پرونده واقعی CRM',
      updatedAtFa: new Date(m.updatedAt).toLocaleDateString('fa-IR'),
    })),
    timeline: [
      {
        id: `tl-${srv.id}-1`,
        type: 'conversation',
        titleFa: srv.interestedProduct
          ? `ثبت و بروزرسانی پرونده (${srv.interestedProduct})`
          : 'ثبت و بروزرسانی پرونده مشتری',
        summaryFa: srv.notesSummary || 'ثبت در سیستم مدیریت ارتباط با مشتریان',
        timestampFa: new Date(srv.lastContactAt || srv.createdAt).toLocaleDateString('fa-IR'),
        actorFa: srv.assignedOwnerName || 'سیستم CRM',
        isInternalOnly: false,
      },
    ],
  };
}

export function CustomersCrmSection(props: {
  demoFixturesEnabled: boolean;
  isDevRuntime: boolean;
  onEnableSampleFixtures: () => void;
  onNavigate: (target: OperatorNavKey) => void;
  idToken?: string | null;
}) {
  const { demoFixturesEnabled, onEnableSampleFixtures, onNavigate, idToken } = props;

  const [lifecycleFilter, setLifecycleFilter] = useState<CustomerLifecycleStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [liveCustomers, setLiveCustomers] = useState<readonly CustomerCrmRecord[]>([]);
  const [rawCustomerById, setRawCustomerById] = useState<Record<string, V1CustomerServerDto>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [issuingClaimToken, setIssuingClaimToken] = useState<boolean>(false);
  const [issuedClaimToken, setIssuedClaimToken] = useState<V1CustomerClaimInvitationDto | null>(
    null,
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [profileTab, setProfileTab] = useState<'overview' | 'memory' | 'timeline'>('overview');
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'danger' | 'info';
  } | null>(null);

  // Create customer modal state
  const [createModalOpen, setCreateModalOpen] = useState<boolean>(false);
  const [newFullName, setNewFullName] = useState<string>('');
  const [newCompany, setNewCompany] = useState<string>('');
  const [newPhone, setNewPhone] = useState<string>('');
  const [newEmail, setNewEmail] = useState<string>('');
  const [newCity, setNewCity] = useState<string>('');
  const [newProduct, setNewProduct] = useState<string>('');
  const [newNotes, setNewNotes] = useState<string>('');

  // Add memory / note state
  const [newMemoryText, setNewMemoryText] = useState<string>('');
  const [duplicateGroups, setDuplicateGroups] = useState<readonly V1DuplicateCustomerGroupDto[] | null>(
    null,
  );
  const [scanningDuplicates, setScanningDuplicates] = useState<boolean>(false);

  // CSV Import modal state
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [csvRawText, setCsvRawText] = useState<string>('');
  const [importingCsv, setImportingCsv] = useState<boolean>(false);

  const refreshCustomers = useCallback(async () => {
    setLoadError(null);
    try {
      const rows = await fetchV1Customers(idToken);
      const rawMap: Record<string, V1CustomerServerDto> = {};
      for (const r of rows) {
        rawMap[r.id] = r;
      }
      setRawCustomerById(rawMap);
      const mapped = rows.map(mapServerCustomerToUiRecord);
      setLiveCustomers(mapped);
      if (mapped.length > 0) {
        setSelectedCustomerId((prev) =>
          prev && mapped.some((c) => c.id === prev) ? prev : mapped[0].id,
        );
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'خطا در دریافت فهرست مشتریان از سرور.',
      );
    }
  }, [idToken]);

  useEffect(() => {
    void refreshCustomers();
  }, [refreshCustomers]);

  const combinedCustomers = useMemo(() => {
    if (liveCustomers.length > 0 && !demoFixturesEnabled) {
      return liveCustomers;
    }
    if (demoFixturesEnabled) {
      const liveIds = new Set(liveCustomers.map((c) => c.id));
      return [
        ...liveCustomers,
        ...SAMPLE_CUSTOMERS.filter((c) => !liveIds.has(c.id)),
      ];
    }
    return [];
  }, [liveCustomers, demoFixturesEnabled]);

  const filteredCustomers = useMemo(
    () =>
      filterCustomers(combinedCustomers, {
        lifecycle: lifecycleFilter,
        tag: 'all',
        searchQuery,
      }),
    [combinedCustomers, lifecycleFilter, searchQuery],
  );

  const activeCustomer = useMemo(
    () =>
      filteredCustomers.find((c) => c.id === selectedCustomerId) ??
      filteredCustomers[0] ??
      null,
    [filteredCustomers, selectedCustomerId],
  );

  const handleCreateCustomer = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFullName.trim() || !newPhone.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const created = await createV1CustomerApi(
        {
          fullName: newFullName.trim(),
          companyName: newCompany.trim() || undefined,
          phone: newPhone.trim(),
          email: newEmail.trim() || undefined,
          city: newCity.trim() || undefined,
          interestedProduct: newProduct.trim() || undefined,
          notesSummary: newNotes.trim() || undefined,
        },
        idToken,
      );
      setCreateModalOpen(false);
      setNewFullName('');
      setNewCompany('');
      setNewPhone('');
      setNewEmail('');
      setNewNotes('');
      await refreshCustomers();
      setSelectedCustomerId(created.id);
      setFeedback({
        tone: 'success',
        message: `پرونده مشتری «${created.fullName}» با موفقیت در CRM ثبت شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در ایجاد پرونده مشتری',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomerMemory = async () => {
    if (!activeCustomer || !newMemoryText.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateV1CustomerApi(
        {
          id: activeCustomer.id,
          addMemory: {
            memoryType: 'fact',
            content: newMemoryText.trim(),
            confidence: 0.95,
          },
        },
        idToken,
      );
      setNewMemoryText('');
      await refreshCustomers();
      setFeedback({
        tone: 'success',
        message: 'نکته کلیدی در حافظه پرونده مشتری ثبت گردید.',
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در بروزرسانی پرونده مشتری',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleScanDuplicates = async () => {
    if (scanningDuplicates) return;
    setScanningDuplicates(true);
    setFeedback(null);
    try {
      const res = await scanV1CrmDuplicates(idToken);
      setDuplicateGroups(res.groups);
      setFeedback({
        tone: res.groups.length > 0 ? 'warning' : 'success',
        message:
          res.groups.length > 0
            ? `${res.groups.length} گروه مشتری تکراری بر اساس تلفن یا ایمیل شناسایی شد.`
            : `اسکن تکمیل شد: در میان ${res.scannedCount} پرونده، مورد تکراری یافت نشد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در اسکن مشتریان تکراری',
      });
    } finally {
      setScanningDuplicates(false);
    }
  };

  const handleIssueClaimToken = async () => {
    if (!activeCustomer || issuingClaimToken) return;
    setIssuingClaimToken(true);
    setFeedback(null);
    setIssuedClaimToken(null);
    try {
      const invitedEmail =
        activeCustomer.email && activeCustomer.email.includes('@')
          ? activeCustomer.email.trim().toLowerCase()
          : undefined;
      const result = await createV1CustomerClaimTokenApi(
        {
          customerId: activeCustomer.id,
          invitedEmail,
          expiresInHours: 48,
        },
        idToken,
      );
      setIssuedClaimToken(result);
      setFeedback({
        tone: 'success',
        message: `کد دعوت یک‌بارمصرف درگاه مشتریان برای «${activeCustomer.fullNameFa}» صادر شد.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'خطا در صدور کد دعوت اختصاصی مشتری',
      });
    } finally {
      setIssuingClaimToken(false);
    }
  };

  const handleExportCsv = () => {
    const header = ['کد', 'نام و نام خانوادگی', 'شرکت', 'تلفن', 'ایمیل', 'شهر', 'وضعیت', 'محصول'];
    const rows = filteredCustomers.map((c) => [
      c.code,
      c.fullNameFa,
      c.organizationFa,
      c.phone,
      c.email,
      c.cityFa,
      getCustomerLifecycleMeta(c.lifecycleStatus).labelFa,
      c.interestedProductsFa.join(' | '),
    ]);
    const escapeCell = (val: string) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csvContent =
      '\uFEFF' + [header, ...rows].map((row) => row.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `radmux-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const parsedCsvPreview = useMemo(() => {
    const raw = csvRawText.replace(/^\uFEFF/, '').trim();
    if (!raw) return [];
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];

    const parseLine = (line: string): string[] => {
      const cells: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i += 1;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          cells.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
      cells.push(current.trim());
      return cells;
    };

    const headers = parseLine(lines[0]).map((h) => h.toLowerCase().trim());
    const findCol = (aliases: readonly string[]) =>
      headers.findIndex((h) => aliases.some((a) => h.includes(a)));

    const nameIdx = findCol(['نام', 'name', 'fullname']);
    const companyIdx = findCol(['شرکت', 'سازمان', 'company']);
    const phoneIdx = findCol(['تلفن', 'موبایل', 'phone', 'mobile']);
    const emailIdx = findCol(['ایمیل', 'پست', 'email']);
    const cityIdx = findCol(['شهر', 'city']);
    const productIdx = findCol(['محصول', 'خودرو', 'product']);

    const existingPhones = new Set(
      combinedCustomers.map((c) => c.phone.replace(/\s+/g, '').toLowerCase()).filter(Boolean),
    );
    const existingEmails = new Set(
      combinedCustomers.map((c) => c.email.trim().toLowerCase()).filter((e) => e && e !== 'ثبت نشده'),
    );

    return lines.slice(1, 201).map((line, idx) => {
      const cols = parseLine(line);
      const fullName = nameIdx >= 0 ? cols[nameIdx] ?? '' : cols[0] ?? '';
      const companyName = companyIdx >= 0 ? cols[companyIdx] ?? '' : cols[1] ?? '';
      const phone = phoneIdx >= 0 ? cols[phoneIdx] ?? '' : cols[2] ?? '';
      const email = emailIdx >= 0 ? cols[emailIdx] ?? '' : cols[3] ?? '';
      const city = cityIdx >= 0 ? cols[cityIdx] ?? '' : cols[4] ?? 'تهران';
      const interestedProduct = productIdx >= 0 ? cols[productIdx] ?? '' : cols[5] ?? '';

      const normalizedPhone = phone.replace(/\s+/g, '').toLowerCase();
      const normalizedEmail = email.trim().toLowerCase();
      const isDuplicate =
        (normalizedPhone.length > 4 && existingPhones.has(normalizedPhone)) ||
        (normalizedEmail.includes('@') && existingEmails.has(normalizedEmail));
      const isValid = fullName.trim().length >= 2 && phone.trim().length >= 5;

      return {
        rowNumber: idx + 2,
        fullName: fullName.trim(),
        companyName: companyName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        city: city.trim() || '',
        interestedProduct: interestedProduct.trim() || '',
        isDuplicate,
        isValid,
      };
    });
  }, [csvRawText, combinedCustomers]);

  const handleConfirmCsvImport = async () => {
    const validRows = parsedCsvPreview.filter((r) => r.isValid && !r.isDuplicate);
    if (validRows.length === 0 || importingCsv) return;
    setImportingCsv(true);
    setFeedback(null);
    let createdCount = 0;
    let failedCount = 0;
    try {
      for (const row of validRows) {
        try {
          await createV1CustomerApi(
            {
              fullName: row.fullName,
              companyName: row.companyName || 'مشتری تجاری',
              phone: row.phone,
              email: row.email || undefined,
              city: row.city,
              interestedProduct: row.interestedProduct,
            },
            idToken,
          );
          createdCount += 1;
        } catch {
          failedCount += 1;
        }
      }
      await refreshCustomers();
      setImportModalOpen(false);
      setCsvRawText('');
      setFeedback({
        tone: failedCount > 0 ? 'warning' : 'success',
        message: `ورود CSV تکمیل شد: ${createdCount} مشتری جدید ثبت شد${
          failedCount > 0 ? ` (${failedCount} ردیف با خطا مواجه شد)` : ''
        }.`,
      });
    } finally {
      setImportingCsv(false);
    }
  };

  if (!demoFixturesEnabled && liveCustomers.length === 0) {
    return (
      <div className="space-y-6" data-testid="customers-crm-section">
        <PageHeader
          title="مشتریان"
          subtitle="مدیریت حساب‌های تجاری، خریداران ناوگانی، سوابق تعاملات و حافظه هوشمند مشتری"
          actions={
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>افزودن مشتری جدید</span>
            </button>
          }
        />
        <CleanEmptyState
          title="پرونده‌ای در فهرست مشتریان یافت نشد"
          description="می‌توانید اولین پرونده مشتری را ثبت کنید یا داده‌های نمونه را بارگذاری نمایید."
          actionLabel="بارگذاری داده‌های نمونه"
          onAction={onEnableSampleFixtures}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="customers-crm-section">
      <PageHeader
        title="مشتریان"
        subtitle="فهرست یکپارچه مشتریان سازمانی و حقیقی، سوابق گفتگوها، تیکت‌های فعال و حافظه تاییدشده"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              ariaLabel="فیلتر چرخه عمر مشتریان"
              value={lifecycleFilter}
              onChange={setLifecycleFilter}
              options={LIFECYCLE_TABS}
              size="sm"
            />
            <button
              type="button"
              data-testid="crm-scan-duplicates-btn"
              disabled={scanningDuplicates}
              onClick={() => void handleScanDuplicates()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] bg-[#171A20] hover:bg-[#1D2128] text-[#F5F6F8] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <CopyCheck className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>{scanningDuplicates ? 'در حال اسکن...' : 'اسکن تکراری‌ها'}</span>
            </button>
            <button
              type="button"
              data-testid="crm-import-csv-btn"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] bg-[#171A20] hover:bg-[#1D2128] text-[#F5F6F8] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>ورود CSV</span>
            </button>
            <button
              type="button"
              data-testid="crm-export-csv-btn"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.10] bg-[#171A20] hover:bg-[#1D2128] text-[#F5F6F8] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>خروجی CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>افزودن مشتری</span>
            </button>
          </div>
        }
      />

      {loadError ? (
        <div
          role="alert"
          data-testid="crm-load-error-banner"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-3"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void refreshCustomers()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تلاش مجدد</span>
          </button>
        </div>
      ) : null}

      {feedback ? (
        <InlineFeedbackBanner
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {duplicateGroups !== null ? (
        <SurfacePanel
          title="نتایج بررسی مشتریان تکراری"
          subtitle="گروه‌های دارای شماره تماس یا ایمیل مشترک"
          actions={
            <button
              type="button"
              onClick={() => setDuplicateGroups(null)}
              className="text-xs text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
            >
              بستن گزارش
            </button>
          }
        >
          {duplicateGroups.length === 0 ? (
            <p className="text-xs text-[#A2A7B2]">
              هیچ مشتری تکراری در این سازمان شناسایی نشد.
            </p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {duplicateGroups.map((grp, idx) => (
                <div
                  key={`${grp.matchReason}-${grp.key}-${idx}`}
                  className="p-3 rounded-lg bg-[#101216] border border-white/[0.09] space-y-2"
                >
                  <div className="flex items-center justify-between text-[#A2A7B2]">
                    <span>
                      تشابه بر اساس {grp.matchReason === 'phone' ? 'شماره تماس' : 'ایمیل'}
                    </span>
                    <code dir="ltr" className="font-mono text-[#F5F6F8]">
                      {grp.key}
                    </code>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {grp.customers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCustomerId(c.id)}
                        className="px-2.5 py-1 rounded bg-[#1D2128] hover:bg-[#232831] border border-white/[0.08] text-[#F5F6F8] cursor-pointer"
                      >
                        {c.fullName} ({c.companyName || c.phone})
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SurfacePanel>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Customer Data Table */}
        <section
          aria-label="فهرست مشتریان"
          className="lg:col-span-6 rmx-surface rounded-xl overflow-hidden"
        >
          <div className="p-3.5 border-b border-slate-200/80 bg-slate-50/50 flex items-center justify-between gap-3">
            <SearchInput
              id="crm-search-input"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="جستجوی نام مشتری، شرکت، شهر، شماره تماس یا خودرو..."
              className="flex-1"
            />
            <span className="text-xs text-slate-400 tabular-nums shrink-0">
              {filteredCustomers.length} پرونده
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-200/80">
                <tr>
                  <th className="py-3 px-4 font-medium">مشتری و سازمان</th>
                  <th className="py-3 px-3 font-medium">وضعیت</th>
                  <th className="py-3 px-3 font-medium">محصول مورد تقاضا</th>
                  <th className="py-3 px-4 font-medium text-left">تعاملات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/75">
                {filteredCustomers.map((cust) => {
                  const isSelected = activeCustomer?.id === cust.id;
                  const meta = getCustomerLifecycleMeta(cust.lifecycleStatus);
                  const tone =
                    cust.lifecycleStatus === 'fleet_account'
                      ? 'brand'
                      : cust.lifecycleStatus === 'active_buyer'
                        ? 'success'
                        : cust.lifecycleStatus === 'lead'
                          ? 'warning'
                          : 'neutral';
                  return (
                    <tr
                      key={cust.id}
                      onClick={() => setSelectedCustomerId(cust.id)}
                      className={`transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#0066CC]/[0.06]' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{cust.fullNameFa}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {cust.organizationFa} · {cust.cityFa}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <StatusDotText label={meta.labelFa} tone={tone} />
                      </td>
                      <td className="py-3.5 px-3 text-slate-700">
                        {cust.interestedProductsFa[0] ?? '—'}
                      </td>
                      <td className="py-3.5 px-4 text-left tabular-nums text-slate-500 whitespace-nowrap">
                        <span>{cust.totalConversations} گفتگو</span>
                        {cust.openTicketsCount > 0 ? (
                          <span className="text-amber-600 font-medium mr-1.5">
                            · {cust.openTicketsCount} تیکت
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Customer Detail Profile Workspace */}
        <section
          aria-label="پرونده جامع مشتری"
          className="lg:col-span-6 rmx-surface rounded-xl overflow-hidden"
        >
          {activeCustomer ? (
            <>
              {/* Profile Header */}
              <div className="p-5 border-b border-slate-200/80 bg-white space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <code dir="ltr" className="font-mono text-slate-600">
                        {activeCustomer.code}
                      </code>
                      <span aria-hidden="true">·</span>
                      <span>آخرین تعامل: {activeCustomer.lastInteractionFa}</span>
                    </div>
                    <h2 className="text-lg font-semibold text-slate-900">
                      {activeCustomer.fullNameFa}
                    </h2>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="w-3.5 h-3.5 text-slate-400" />
                        <span>{activeCustomer.organizationFa}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        <span>{activeCustomer.cityFa}</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="crm-generate-claim-token-btn"
                      disabled={issuingClaimToken}
                      onClick={() => void handleIssueClaimToken()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-xs font-medium text-sky-800 cursor-pointer disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-sky-700" />
                      <span>
                        {issuingClaimToken ? 'در حال صدور...' : 'صدور کد دعوت پورتال (Claim Token)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('conversations')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
                      <span>گفتگوها</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('tickets')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      <TicketCheck className="w-3.5 h-3.5 text-slate-500" />
                      <span>تیکت‌ها</span>
                    </button>
                  </div>
                </div>

                {issuedClaimToken && issuedClaimToken.customerId === activeCustomer.id ? (
                  <div
                    data-testid="crm-claim-token-result"
                    className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-emerald-300 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                        <span>کد دعوت یک‌بارمصرف درگاه مشتریان صادر شد</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof navigator !== 'undefined' && navigator.clipboard) {
                            void navigator.clipboard.writeText(issuedClaimToken.claimToken);
                          }
                          setFeedback({
                            tone: 'info',
                            message: 'کد دعوت یک‌بارمصرف در حافظه کپی شد.',
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#171A20] border border-emerald-500/40 text-emerald-200 hover:bg-[#1E222B] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>کپی کد</span>
                      </button>
                    </div>
                    <code
                      dir="ltr"
                      data-testid="crm-claim-token-value"
                      className="block w-full rounded-lg bg-[#090A0D] border border-white/15 px-3 py-2 font-mono text-[11px] text-[#F5F6F8] break-all"
                    >
                      {issuedClaimToken.claimToken}
                    </code>
                    <p className="text-[11px] text-emerald-200/85">
                      این کد فقط یک‌بار قابل استفاده است{issuedClaimToken.invitedEmail ? ` و مخصوص ایمیل ${issuedClaimToken.invitedEmail} صادر شده است` : ''}.
                    </p>
                  </div>
                ) : null}

                {/* Contact & Metadata Grid */}
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200/75 text-xs">
                  <div>
                    <dt className="text-slate-400 flex items-center gap-1">
                      <Phone className="w-3 h-3" />
                      <span>تلفن تماس</span>
                    </dt>
                    <dd dir="ltr" className="font-mono text-slate-900 text-right mt-0.5 tabular-nums">
                      {activeCustomer.phone}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400 flex items-center gap-1">
                      <Mail className="w-3 h-3" />
                      <span>پست الکترونیک</span>
                    </dt>
                    <dd dir="ltr" className="font-mono text-slate-700 text-right mt-0.5 truncate">
                      {activeCustomer.email}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">کارشناس مسئول</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {activeCustomer.assignedOwnerFa}
                    </dd>
                  </div>
                </dl>

                {/* Sub-navigation Tabs */}
                <div className="pt-1">
                  <SegmentedControl
                    ariaLabel="بخش‌های پرونده مشتری"
                    value={profileTab}
                    onChange={setProfileTab}
                    options={[
                      { id: 'overview', label: 'خلاصه و یادداشت‌ها' },
                      {
                        id: 'memory',
                        label: 'حافظه دستیار هوشمند',
                        count: activeCustomer.memories.length,
                      },
                      {
                        id: 'timeline',
                        label: 'تاریخچه تعاملات',
                        count: activeCustomer.timeline.length,
                      },
                    ]}
                    size="sm"
                  />
                </div>
              </div>

              {/* Profile Tab Body */}
              <div className="p-5 space-y-5">
                {profileTab === 'overview' ? (
                  <>
                    {(() => {
                      const rawCust = rawCustomerById[activeCustomer.id];
                      const portalAcc = rawCust?.portalAccount ?? null;
                      return (
                        <div
                          data-testid="crm-portal-account-summary"
                          className="rounded-xl border border-white/[0.10] bg-[#101216] p-3.5 space-y-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5F6F8]">
                              <ShieldCheck className="w-3.5 h-3.5 text-teal-400" />
                              <span>وضعیت حساب درگاه مشتریان (Customer Portal)</span>
                            </span>
                            <StatusDotText
                              label={
                                !portalAcc
                                  ? 'بدون حساب پورتال'
                                  : portalAcc.status === 'active'
                                    ? 'حساب پورتال فعال'
                                    : portalAcc.status === 'suspended'
                                      ? 'حساب معلق'
                                      : 'در انتظار تأیید'
                              }
                              tone={
                                !portalAcc
                                  ? 'neutral'
                                  : portalAcc.status === 'active'
                                    ? 'success'
                                    : 'warning'
                              }
                            />
                          </div>
                          {portalAcc ? (
                            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px] pt-2 border-t border-white/[0.08]">
                              <div>
                                <dt className="text-[#8E95A3]">تأیید ایمیل</dt>
                                <dd className="font-medium text-[#F5F6F8] mt-0.5">
                                  {portalAcc.emailVerified ? 'تأییدشده' : 'تأییدنشده'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[#8E95A3]">آخرین ورود</dt>
                                <dd className="font-medium text-[#F5F6F8] mt-0.5 tabular-nums">
                                  {new Date(portalAcc.lastLoginAt).toLocaleDateString('fa-IR')}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[#8E95A3]">نشست‌های صوتی</dt>
                                <dd className="font-medium text-[#F5F6F8] mt-0.5 tabular-nums">
                                  {rawCust?.voiceSessionsCount ?? 0} تماس
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[#8E95A3]">رضایت حریم خصوصی</dt>
                                <dd className="font-medium text-[#F5F6F8] mt-0.5">
                                  {portalAcc.privacyConsent ? 'تأییدشده' : 'ثبت نشده'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[#8E95A3]">ذخیره گفتگوی AI</dt>
                                <dd className="font-medium text-[#F5F6F8] mt-0.5">
                                  {portalAcc.aiConversationStorage ? 'مجاز' : 'غیرفعال'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[#8E95A3]">ذخیره رونوشت صوتی</dt>
                                <dd className="font-medium text-[#F5F6F8] mt-0.5">
                                  {portalAcc.voiceTranscriptStorage || portalAcc.recordingConsent
                                    ? 'مجاز'
                                    : 'غیرفعال (فقط فراداده)'}
                                </dd>
                              </div>
                            </dl>
                          ) : (
                            <p className="text-[11px] text-[#A2A7B2] leading-relaxed">
                              این مشتری هنوز به حساب کاربری درگاه آنلاین متصل نشده است. برای اتصال امن این پرونده، از دکمه «صدور کد دعوت پورتال (Claim Token)» استفاده کنید.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-slate-900">خلاصه پرونده تجاری</h3>
                      <p className="text-xs text-slate-600 leading-relaxed bg-slate-50/80 border border-slate-200/80 rounded-xl p-3.5">
                        {activeCustomer.publicSummaryFa}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-slate-900">
                        محصولات مورد تقاضا و برچسب‌ها
                      </h3>
                      <p className="text-xs text-slate-600">
                        {activeCustomer.interestedProductsFa.length > 0
                          ? activeCustomer.interestedProductsFa.join(' · ')
                          : 'محصولی ثبت نشده'}{' '}
                        —{' '}
                        <span className="text-slate-500">
                          {activeCustomer.tagsFa.join(' · ')}
                        </span>
                      </p>
                    </div>

                    <div className="space-y-2.5 pt-2 border-t border-slate-200/75">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                        <Lock className="w-3.5 h-3.5 text-amber-600" />
                        <span>یادداشت‌های داخلی کارشناسان (غیرقابل مشاهده برای مشتری)</span>
                      </div>
                      {activeCustomer.internalOperatorNotesFa.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          هنوز یادداشت داخلی برای این پرونده ثبت نشده است.
                        </p>
                      ) : (
                        activeCustomer.internalOperatorNotesFa.map((note) => (
                          <div
                            key={note.id}
                            className="rounded-xl bg-amber-50/75 border border-amber-200/80 p-3.5 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between text-[11px] text-amber-800 tabular-nums">
                              <span className="font-semibold">{note.authorFa}</span>
                              <span>{note.createdAtFa}</span>
                            </div>
                            <p className="text-amber-950 leading-relaxed">{note.bodyFa}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                ) : profileTab === 'memory' ? (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <Sparkles className="w-3.5 h-3.5 text-[#0066CC]" />
                        <span>حقایق و ترجیحات استخراج‌شده برای شخصی‌سازی پاسخ‌ها</span>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newMemoryText}
                        onChange={(e) => setNewMemoryText(e.target.value)}
                        placeholder="ثبت واقعیت جدید (مثال: متقاضی خرید ۵ دستگاه کاما با تسهیلات لیزینگ)..."
                        className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-[#0066CC] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy || !newMemoryText.trim()}
                        onClick={() => void handleAddCustomerMemory()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0066CC] hover:bg-[#0052A3] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>افزودن</span>
                      </button>
                    </div>

                    <ul className="divide-y divide-slate-200/75 border border-slate-200/80 rounded-xl overflow-hidden">
                      {activeCustomer.memories.map((mem) => (
                        <li key={mem.id} className="p-3.5 bg-white space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900">{mem.labelFa}</span>
                            <StatusDotText
                              label={
                                mem.verificationStatus === 'verified'
                                  ? 'تاییدشده'
                                  : 'نیازمند بررسی'
                              }
                              tone={
                                mem.verificationStatus === 'verified' ? 'success' : 'warning'
                              }
                            />
                          </div>
                          <p className="text-slate-700 leading-relaxed">{mem.valueFa}</p>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            منبع: {mem.provenance} · بروزرسانی: {mem.updatedAtFa}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-200/75 text-xs">
                    {activeCustomer.timeline.map((ev) => (
                      <li key={ev.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900">{ev.titleFa}</span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {ev.timestampFa}
                          </span>
                        </div>
                        <p className="text-slate-600 leading-relaxed">{ev.summaryFa}</p>
                        <div className="text-[11px] text-slate-400">
                          ثبت توسط: {ev.actorFa}
                          {ev.isInternalOnly ? ' · یادداشت داخلی' : ''}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>

      {/* Modal: Create Customer */}
      <ModalDialog
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="افزودن پرونده مشتری جدید"
        subtitle="ثبت مشخصات مشتری حقیقی یا حقوقی در سیستم CRM سازمان"
      >
        <form onSubmit={(e) => void handleCreateCustomer(e)} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">نام و نام خانوادگی</label>
              <input
                type="text"
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="مثال: علی محمدی"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">نام شرکت یا سازمان</label>
              <input
                type="text"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder="مثال: حمل و نقل سپهر"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">شماره همراه یا تلفن</label>
              <input
                type="tel"
                required
                dir="ltr"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="0912..."
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] font-mono text-right focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">پست الکترونیک</label>
              <input
                type="email"
                dir="ltr"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="client@company.ir"
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] font-mono text-right focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">شهر / استان</label>
              <input
                type="text"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-[#A2A7B2] mb-1">محصول یا خدمت مورد تقاضا</label>
              <input
                type="text"
                value={newProduct}
                onChange={(e) => setNewProduct(e.target.value)}
                className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-[#A2A7B2] mb-1">یادداشت اولیه پرونده</label>
            <textarea
              rows={2}
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="توضیحات تکمیلی در خصوص نیاز مشتری..."
              className="w-full rounded-lg border border-white/[0.12] bg-[#101216] px-3 py-2 text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-white/[0.10] bg-[#1D2128] text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'در حال ثبت...' : 'ذخیره پرونده مشتری'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Modal: Import Customers CSV */}
      <ModalDialog
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="ورود دسته‌ای مشتریان از فایل CSV"
        subtitle="فایل CSV را بارگذاری یا متن آن را جای‌گذاری کنید؛ موارد تکراری قبل از ثبت شناسایی می‌شوند."
      >
        <div className="space-y-4 text-xs" data-testid="crm-import-csv-modal">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#101216] hover:bg-[#1D2128] text-[#F5F6F8] cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>انتخاب فایل .csv</span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => setCsvRawText(String(reader.result ?? ''));
                  reader.readAsText(file, 'utf-8');
                }}
              />
            </label>
            <button
              type="button"
              onClick={() =>
                setCsvRawText(
                  'نام,شرکت,تلفن,ایمیل,شهر,محصول\nرضا نادری,لجستیک کارون,09125550199,r.naderi@karoon.ir,اهواز,کشنده شاکمن X5000',
                )
              }
              className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
            >
              درج نمونه CSV استاندارد
            </button>
          </div>

          <textarea
            rows={4}
            data-testid="crm-import-csv-textarea"
            value={csvRawText}
            onChange={(e) => setCsvRawText(e.target.value)}
            placeholder="نام,شرکت,تلفن,ایمیل,شهر,محصول"
            className="w-full rounded-lg border border-white/[0.12] bg-[#101216] p-3 font-mono text-[11px] text-[#F5F6F8] placeholder:text-[#737A87]"
          />

          {parsedCsvPreview.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#A2A7B2]">
                <span>پیش‌نمایش ({parsedCsvPreview.length} ردیف)</span>
                <span>
                  قابل ثبت: {parsedCsvPreview.filter((r) => r.isValid && !r.isDuplicate).length} ·
                  تکراری: {parsedCsvPreview.filter((r) => r.isDuplicate).length} · نامعتبر:{' '}
                  {parsedCsvPreview.filter((r) => !r.isValid).length}
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto rounded-lg border border-white/[0.08]">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-[#101216] text-[#8B92A0]">
                    <tr>
                      <th className="px-2.5 py-2">ردیف</th>
                      <th className="px-2.5 py-2">نام</th>
                      <th className="px-2.5 py-2">تلفن</th>
                      <th className="px-2.5 py-2">وضعیت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.07]">
                    {parsedCsvPreview.map((row) => (
                      <tr key={row.rowNumber}>
                        <td className="px-2.5 py-1.5 font-mono text-[#737A87]">{row.rowNumber}</td>
                        <td className="px-2.5 py-1.5 text-[#F5F6F8]">{row.fullName || '—'}</td>
                        <td className="px-2.5 py-1.5 font-mono text-[#A2A7B2]" dir="ltr">
                          {row.phone || '—'}
                        </td>
                        <td className="px-2.5 py-1.5">
                          {!row.isValid ? (
                            <span className="text-rose-400">نامعتبر</span>
                          ) : row.isDuplicate ? (
                            <span className="text-amber-300">تکراری (رد می‌شود)</span>
                          ) : (
                            <span className="text-emerald-400">آماده ثبت</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-white/[0.10] bg-[#1D2128] text-[#A2A7B2] hover:text-[#F5F6F8] cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="button"
              data-testid="crm-confirm-import-csv-btn"
              disabled={
                importingCsv ||
                parsedCsvPreview.filter((r) => r.isValid && !r.isDuplicate).length === 0
              }
              onClick={() => void handleConfirmCsvImport()}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {importingCsv
                ? 'در حال ثبت در سرور...'
                : `ثبت ${parsedCsvPreview.filter((r) => r.isValid && !r.isDuplicate).length} مشتری جدید`}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
