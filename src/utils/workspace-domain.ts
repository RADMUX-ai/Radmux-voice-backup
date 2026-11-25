import type {
  ConversationChannel,
  ConversationFolderFilter,
  ConversationPriority,
  CustomerCrmRecord,
  CustomerLifecycleStatus,
  KnowledgeCategory,
  KnowledgeDocumentRecord,
  KnowledgeDocumentStatus,
  SupportConversationRecord,
  SupportTicketRecord,
  TicketLifecycleStatus,
  VoiceConnectionState,
} from '../types/workspace.ts';

/**
 * Enforces default-off client-side demo fixtures:
 * Sample fixtures must NEVER activate automatically on startup, even in Vite Dev / Preview.
 */
export function getInitialDemoFixturesEnabled(_isDevRuntime: boolean): false {
  return false;
}

/**
 * Enforces Section 9.1 Demo Mode Governance:
 * Development sample fixtures can ONLY be activated when isDevRuntime is true.
 * In a production build (isDevRuntime === false), this function strictly returns false
 * regardless of user toggle state.
 */
export function resolveEffectiveDemoFixturesEnabled(
  isDevRuntime: boolean,
  userRequestedDemo: boolean,
): boolean {
  if (!isDevRuntime) {
    return false;
  }
  return Boolean(userRequestedDemo);
}

/**
 * Determines whether the authenticated user has a verified active tenant membership
 * from GET /api/v1/identity/me. Never infers membership from local state or demo fixtures.
 */
export function hasVerifiedActiveTenantMembership(
  input:
    | readonly {
        membership_status: string;
        tenant_status: string;
      }[]
    | {
        memberships?: readonly {
          membership_status: string;
          tenant_status: string;
        }[];
        activeTenant?: {
          membership_status: string;
          tenant_status: string;
        } | null;
      }
    | null
    | undefined,
): boolean {
  if (!input) {
    return false;
  }
  if (Array.isArray(input)) {
    return input.some(
      (m) => m.membership_status === 'active' && m.tenant_status === 'active',
    );
  }
  const obj = input as {
    memberships?: readonly {
      membership_status: string;
      tenant_status: string;
    }[];
    activeTenant?: {
      membership_status: string;
      tenant_status: string;
    } | null;
  };
  if (
    obj.activeTenant &&
    obj.activeTenant.membership_status === 'active' &&
    obj.activeTenant.tenant_status === 'active'
  ) {
    return true;
  }
  if (!Array.isArray(obj.memberships) || obj.memberships.length === 0) {
    return false;
  }
  return obj.memberships.some(
    (m) => m.membership_status === 'active' && m.tenant_status === 'active',
  );
}

export interface ConversationFilterCriteria {
  folder: ConversationFolderFilter;
  priority: ConversationPriority | 'all';
  channel: ConversationChannel | 'all';
  searchQuery: string;
}

export function filterConversations(
  conversations: readonly SupportConversationRecord[],
  criteria: ConversationFilterCriteria,
): SupportConversationRecord[] {
  const normalizedQuery = criteria.searchQuery.trim().toLowerCase();

  return conversations.filter((conv) => {
    if (criteria.folder === 'open' && conv.status === 'resolved') {
      return false;
    }
    if (criteria.folder === 'unread' && conv.unreadCount <= 0) {
      return false;
    }
    if (criteria.folder === 'assigned_to_me' && !conv.assignedToMe) {
      return false;
    }
    if (criteria.folder === 'unassigned' && conv.assignedOperatorFa !== null) {
      return false;
    }
    if (criteria.folder === 'resolved' && conv.status !== 'resolved') {
      return false;
    }

    if (criteria.priority !== 'all' && conv.priority !== criteria.priority) {
      return false;
    }

    if (criteria.channel !== 'all' && conv.channel !== criteria.channel) {
      return false;
    }

    if (normalizedQuery.length > 0) {
      const searchable = [
        conv.code,
        conv.customerNameFa,
        conv.customerCompanyFa,
        conv.subjectFa,
        conv.lastMessagePreviewFa,
        conv.vehicleInterestFa,
        ...conv.tagsFa,
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}

export function filterCustomers(
  customers: readonly CustomerCrmRecord[],
  options: {
    searchQuery: string;
    lifecycle: CustomerLifecycleStatus | 'all';
    tag: string | 'all';
  },
): CustomerCrmRecord[] {
  const q = options.searchQuery.trim().toLowerCase();

  return customers.filter((customer) => {
    if (options.lifecycle !== 'all' && customer.lifecycleStatus !== options.lifecycle) {
      return false;
    }
    if (options.tag !== 'all' && !customer.tagsFa.includes(options.tag)) {
      return false;
    }
    if (q.length > 0) {
      const haystack = [
        customer.code,
        customer.fullNameFa,
        customer.organizationFa,
        customer.phone,
        customer.email,
        customer.cityFa,
        ...customer.interestedProductsFa,
        ...customer.tagsFa,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function filterTickets(
  tickets: readonly SupportTicketRecord[],
  options: {
    status: TicketLifecycleStatus | 'all';
    priority: ConversationPriority | 'all';
    searchQuery: string;
  },
): SupportTicketRecord[] {
  const q = options.searchQuery.trim().toLowerCase();

  return tickets.filter((ticket) => {
    if (options.status !== 'all' && ticket.status !== options.status) {
      return false;
    }
    if (options.priority !== 'all' && ticket.priority !== options.priority) {
      return false;
    }
    if (q.length > 0) {
      const haystack = [
        ticket.code,
        ticket.titleFa,
        ticket.descriptionFa,
        ticket.customerNameFa,
        ticket.customerCompanyFa,
        ticket.relatedConversationCode,
        ticket.assignedAgentFa ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function countTicketsByStatus(
  tickets: readonly SupportTicketRecord[],
): Record<TicketLifecycleStatus | 'all', number> {
  const counts: Record<TicketLifecycleStatus | 'all', number> = {
    all: tickets.length,
    new: 0,
    open: 0,
    in_progress: 0,
    waiting_customer: 0,
    escalated: 0,
    resolved: 0,
    closed: 0,
  };

  for (const ticket of tickets) {
    counts[ticket.status] += 1;
  }

  return counts;
}

export function filterKnowledgeDocuments(
  documents: readonly KnowledgeDocumentRecord[],
  options: {
    category: KnowledgeCategory;
    status: KnowledgeDocumentStatus | 'all';
    searchQuery: string;
  },
): KnowledgeDocumentRecord[] {
  const q = options.searchQuery.trim().toLowerCase();

  return documents.filter((doc) => {
    if (options.category !== 'all' && doc.category !== options.category) {
      return false;
    }
    if (options.status !== 'all' && doc.status !== options.status) {
      return false;
    }
    if (q.length > 0) {
      const haystack = [
        doc.sourceId,
        doc.titleFa,
        doc.fileName,
        doc.categoryLabelFa,
        doc.version,
        doc.provenanceFa,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function getTicketStatusMeta(status: TicketLifecycleStatus): {
  labelFa: string;
  toneClass: string;
} {
  switch (status) {
    case 'new':
      return {
        labelFa: 'جدید (New)',
        toneClass: 'text-sky-800 bg-sky-50 border-sky-200',
      };
    case 'open':
      return {
        labelFa: 'باز (Open)',
        toneClass: 'text-blue-800 bg-blue-50 border-blue-200',
      };
    case 'in_progress':
      return {
        labelFa: 'در حال پیگیری (In Progress)',
        toneClass: 'text-indigo-800 bg-indigo-50 border-indigo-200',
      };
    case 'waiting_customer':
      return {
        labelFa: 'منتظر مشتری (Waiting)',
        toneClass: 'text-amber-800 bg-amber-50 border-amber-200',
      };
    case 'escalated':
      return {
        labelFa: 'ارجاع‌شده (Escalated)',
        toneClass: 'text-red-800 bg-red-50 border-red-200',
      };
    case 'resolved':
      return {
        labelFa: 'حل‌شده (Resolved)',
        toneClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
      };
    case 'closed':
      return {
        labelFa: 'بسته‌شده (Closed)',
        toneClass: 'text-slate-700 bg-slate-100 border-slate-300',
      };
  }
}

export function getKnowledgeStatusMeta(status: KnowledgeDocumentStatus): {
  labelFa: string;
  toneClass: string;
  badgeClass: string;
} {
  switch (status) {
    case 'uploaded': {
      const cls = 'text-slate-800 bg-slate-100 border-slate-300';
      return {
        labelFa: 'بارگذاری‌شده (Uploaded)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
    case 'pending_processing': {
      const cls = 'text-sky-800 bg-sky-50 border-sky-200';
      return {
        labelFa: 'در صف پردازش (Pending)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
    case 'processing': {
      const cls = 'text-blue-800 bg-blue-50 border-blue-200';
      return {
        labelFa: 'در حال پردازش (Processing)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
    case 'indexed': {
      const cls = 'text-emerald-800 bg-emerald-50 border-emerald-200';
      return {
        labelFa: 'نمایه‌شده در pgvector (Indexed)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
    case 'needs_review': {
      const cls = 'text-amber-800 bg-amber-50 border-amber-200';
      return {
        labelFa: 'نیازمند بازبینی انسانی (Needs Review)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
    case 'failed': {
      const cls = 'text-red-800 bg-red-50 border-red-200';
      return {
        labelFa: 'خطا در پردازش (Failed)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
    case 'archived': {
      const cls = 'text-slate-600 bg-slate-100 border-slate-200';
      return {
        labelFa: 'بایگانی‌شده (Archived)',
        toneClass: cls,
        badgeClass: cls,
      };
    }
  }
}

export function getVoiceConnectionStateMeta(state: VoiceConnectionState): {
  labelFa: string;
  descriptionFa: string;
  badgeClass: string;
} {
  switch (state) {
    case 'disconnected':
      return {
        labelFa: 'آماده اتصال (Disconnected)',
        descriptionFa: 'هیچ جلسه صوتی فعالی برقرار نیست؛ آماده شروع تماس پس از تایید رضایت‌نامه.',
        badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
      };
    case 'connecting':
      return {
        labelFa: 'در حال برقراری نشست امن (Connecting)',
        descriptionFa: 'درخواست توکن کوتاه‌مدت (Ephemeral Token) از سرور و اتصال به Gemini Live...',
        badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
      };
    case 'listening':
      return {
        labelFa: 'در حال شنیدن صدای مشتری (Listening)',
        descriptionFa: 'دریافت جریان صوتی فارسی با تشخیص خودکار مکث و امکان قطع صحبت (Barge-In).',
        badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-200',
      };
    case 'thinking':
      return {
        labelFa: 'در حال بررسی پایگاه دانش (Thinking)',
        descriptionFa: 'ارزیابی سیاست افشای قیمت و بازیابی قطعات مستند آراسب دیزل...',
        badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-200',
      };
    case 'speaking':
      return {
        labelFa: 'در حال پاسخگویی صوتی (Speaking)',
        descriptionFa: 'پخش پاسخ صوتی فارسی مستند؛ مشتری در هر لحظه می‌تواند صحبت را قطع کند.',
        badgeClass: 'bg-emerald-100 text-emerald-950 border-emerald-300',
      };
    case 'reconnecting':
      return {
        labelFa: 'تلاش برای اتصال مجدد (Reconnecting)',
        descriptionFa: 'پایدارسازی ارتباط صوتی پس از نوسان شبکه بدون از دست رفتن زمینه گفتگو.',
        badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
      };
    case 'finished':
      return {
        labelFa: 'پایان یافته (Finished)',
        descriptionFa: 'تماس صوتی به پایان رسید و خلاصه ساختاریافته در پرونده ثبت گردید.',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
      };
    case 'failed':
      return {
        labelFa: 'متوقف / نیازمند بک‌اند (Failed / Pending API)',
        descriptionFa: 'عدم برقراری جلسه زنده به دلیل فعال نبودن مسیر سرورلس /api/v1/voice/sessions.',
        badgeClass: 'bg-red-50 text-red-900 border-red-200',
      };
  }
}

export function getPriorityMeta(priority: ConversationPriority): {
  labelFa: string;
  toneClass: string;
} {
  switch (priority) {
    case 'urgent':
      return {
        labelFa: 'فوری (Urgent)',
        toneClass: 'text-red-800',
      };
    case 'high':
      return {
        labelFa: 'بالا (High)',
        toneClass: 'text-amber-800',
      };
    case 'normal':
      return {
        labelFa: 'عادی (Normal)',
        toneClass: 'text-slate-700',
      };
    case 'low':
      return {
        labelFa: 'پایین (Low)',
        toneClass: 'text-slate-500',
      };
  }
}
