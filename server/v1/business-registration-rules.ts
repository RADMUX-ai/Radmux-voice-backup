/**
 * Pure validation & normalization helpers for Business Registration,
 * Tenant Slug governance, and Persian conversational turn classification.
 */

export const RESERVED_TENANT_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'billing',
  'cdn',
  'console',
  'dashboard',
  'demo',
  'docs',
  'help',
  'internal',
  'login',
  'logout',
  'mail',
  'me',
  'onboarding',
  'portal',
  'public',
  'radmux',
  'register',
  'root',
  'settings',
  'signin',
  'signup',
  'static',
  'status',
  'support',
  'system',
  'tenant',
  'tenants',
  'webhook',
  'webhooks',
  'widget',
  'www',
]);

export interface NormalizedBusinessRegistrationInput {
  readonly companyName: string;
  readonly tenantSlug: string;
  readonly ownerDisplayName: string;
  readonly primaryDomain: string;
  readonly supportPhone: string;
  readonly supportEmail: string;
  readonly workingHoursFa: string;
  readonly planCode: 'starter' | 'growth' | 'enterprise';
  readonly customerPortalRegistrationEnabled: boolean;
}

export interface BusinessRegistrationValidationError {
  readonly code: string;
  readonly message: string;
}

export function normalizeTenantSlugInput(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function validateTenantSlug(rawSlug: string): {
  readonly ok: boolean;
  readonly slug: string;
  readonly error?: BusinessRegistrationValidationError;
} {
  const trimmed = (rawSlug ?? '').trim().toLowerCase();
  if (!trimmed) {
    return {
      ok: false,
      slug: '',
      error: {
        code: 'INVALID_TENANT_SLUG',
        message: 'شناسه یکتای شرکت (Slug) الزامی است.',
      },
    };
  }
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(trimmed) || trimmed.includes('--')) {
    return {
      ok: false,
      slug: trimmed,
      error: {
        code: 'INVALID_TENANT_SLUG',
        message:
          'شناسه یکتای شرکت باید بین ۳ تا ۴۸ کاراکتر شامل حروف کوچک انگلیسی، عدد و خط تیره (بدون خط تیره متوالی یا ابتدایی/انتهایی) باشد.',
      },
    };
  }
  if (RESERVED_TENANT_SLUGS.has(trimmed)) {
    return {
      ok: false,
      slug: trimmed,
      error: {
        code: 'RESERVED_TENANT_SLUG',
        message: 'این شناسه یکتا جزو شناسه‌های رزروشده سیستم است؛ لطفاً شناسه دیگری انتخاب کنید.',
      },
    };
  }
  return { ok: true, slug: trimmed };
}

export function validateBusinessRegistrationPayload(raw: {
  readonly companyName?: unknown;
  readonly tenantSlug?: unknown;
  readonly ownerFullName?: unknown;
  readonly primaryDomain?: unknown;
  readonly supportPhone?: unknown;
  readonly supportEmail?: unknown;
  readonly workingHoursFa?: unknown;
  readonly planCode?: unknown;
  readonly termsAccepted?: unknown;
  readonly customerPortalRegistrationEnabled?: unknown;
  readonly verifiedEmail: string;
  readonly fallbackOwnerName?: string;
}):
  | { readonly ok: true; readonly value: NormalizedBusinessRegistrationInput }
  | { readonly ok: false; readonly error: BusinessRegistrationValidationError } {
  if (raw.termsAccepted !== true) {
    return {
      ok: false,
      error: {
        code: 'TERMS_ACCEPTANCE_REQUIRED',
        message: 'پذیرش شرایط استفاده و حریم خصوصی برای ایجاد حساب کسب‌وکار الزامی است.',
      },
    };
  }

  const companyName = typeof raw.companyName === 'string' ? raw.companyName.trim() : '';
  if (companyName.length < 2 || companyName.length > 120) {
    return {
      ok: false,
      error: {
        code: 'INVALID_COMPANY_NAME',
        message: 'نام شرکت باید بین ۲ تا ۱۲۰ کاراکتر باشد.',
      },
    };
  }

  const slugCheck = validateTenantSlug(typeof raw.tenantSlug === 'string' ? raw.tenantSlug : '');
  if (!slugCheck.ok) {
    return { ok: false, error: slugCheck.error! };
  }

  const ownerDisplayName =
    (typeof raw.ownerFullName === 'string' ? raw.ownerFullName.trim() : '') ||
    (raw.fallbackOwnerName ?? '').trim() ||
    raw.verifiedEmail.split('@')[0] ||
    'مالک کسب‌وکار';

  if (ownerDisplayName.length > 120) {
    return {
      ok: false,
      error: {
        code: 'INVALID_OWNER_NAME',
        message: 'نام مالک کسب‌وکار نباید بیش از ۱۲۰ کاراکتر باشد.',
      },
    };
  }

  const rawDomain = typeof raw.primaryDomain === 'string' ? raw.primaryDomain.trim().toLowerCase() : '';
  let primaryDomain = `${slugCheck.slug}.radmux.ir`;
  if (rawDomain) {
    const cleanedDomain = rawDomain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
    if (
      cleanedDomain.length > 180 ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
        cleanedDomain,
      )
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PRIMARY_DOMAIN',
          message: 'دامنه وب‌سایت شرکت معتبر نیست (مثال: company.ir).',
        },
      };
    }
    primaryDomain = cleanedDomain;
  }

  const supportPhone =
    typeof raw.supportPhone === 'string' ? raw.supportPhone.trim().slice(0, 40) : '';
  const supportEmailRaw =
    typeof raw.supportEmail === 'string' ? raw.supportEmail.trim().toLowerCase() : '';
  if (supportEmailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmailRaw)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SUPPORT_EMAIL',
        message: 'ایمیل پشتیبانی واردشده معتبر نیست.',
      },
    };
  }
  const supportEmail = supportEmailRaw || raw.verifiedEmail.trim().toLowerCase();

  const workingHoursFa =
    typeof raw.workingHoursFa === 'string' && raw.workingHoursFa.trim()
      ? raw.workingHoursFa.trim().slice(0, 120)
      : 'شنبه تا چهارشنبه ۰۹:۰۰ تا ۱۷:۰۰';

  const planCode =
    raw.planCode === 'starter' || raw.planCode === 'enterprise' || raw.planCode === 'growth'
      ? raw.planCode
      : 'growth';

  return {
    ok: true,
    value: {
      companyName,
      tenantSlug: slugCheck.slug,
      ownerDisplayName,
      primaryDomain,
      supportPhone,
      supportEmail,
      workingHoursFa,
      planCode,
      customerPortalRegistrationEnabled: raw.customerPortalRegistrationEnabled === true,
    },
  };
}

/**
 * Classifies short, purely conversational Persian/English turns (greetings,
 * pleasantries, acknowledgments, farewells) that do NOT ask for factual
 * business data, prices, specs, inventory, orders, or policies.
 *
 * Used by the Gemini Live persistence pipeline so legitimate greetings persist
 * honestly with zero fabricated RAG tool calls or citations, while factual
 * business queries continue to require strict published knowledge grounding.
 */
const BUSINESS_FACT_INTENT_PATTERN =
  /(قیمت|بها|نرخ|چنده|چقدر|موجود|موجودی|سفارش|تحویل|گارانتی|خدمات|نمایندگی|قطعه|قطعات|فیلتر|موتور|گیربکس|مشخصات|کامیون|کشنده|کامیونت|خودرو|شرایط|فروش|اقساط|لیزینگ|بخشنامه|آدرس|شماره\s*تماس|تلفن|ساعت\s*کاری|پیش\s*فاکتور|فاکتور|تخفیف|شکایت|تیکت|پشتیبانی|کارشناس|اپراتور|محصول|سرویس|تعرفه|پلن|قرارداد|حساب|کیفیت|ارسال|پست|کد\s*رهگیری|price|cost|spec|order|warranty|product|support|address|phone|hours|catalog)/i;

const PURE_GREETING_OR_PLEASANTRY_PATTERN =
  /^(?:(?:سلام(?:\s*مجدد)?|درود|علیکم\s*السلام|صبح\s*بخیر|ظهر\s*بخیر|عصر\s*بخیر|شب\s*بخیر|وقت\s*بخیر|وقتتون\s*بخیر|وقت\s*شما\s*بخیر|خسته\s*نباشید|خسته\s*نباشی|خوبی|خوبید|خوبین|حالتون\s*چطوره|حالت\s*چطوره|چطورید|چطوری|احوال\s*شما|ممنون(?:\s*از\s*(?:راهنمایی|پاسخگویی|لطف|کمک)(?:\s*شما)?)?|ممنونم|مرسی|متشکرم|سپاس|سپاسگزارم|دستتون\s*درد\s*نکنه|خیلی\s*ممنون|لطف\s*کردید|خداحافظ|خدانگهدار|فعلاً|فعلا|بای|باشه|چشم|اوکی|بله|آره|نه|خیر|الو|صدام\s*میاد|صدای\s*من\s*میاد|صدامو\s*میشنوی|صدامو\s*میشنوید|میشنوی|میشنوید|تست|آزمایش|hello|hi|hey|good\s*(?:morning|afternoon|evening)|how\s*are\s*you|thanks|thank\s*you|ok|okay|bye|goodbye)(?:[\s،,!؟?.…]+|$))+$/i;

export function isSimplePersianConversationalTurn(rawText: string): boolean {
  const cleaned = (rawText ?? '')
    .replace(/[\u200c\u200f\u200e]/g, ' ')
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length > 90) {
    return false;
  }
  if (BUSINESS_FACT_INTENT_PATTERN.test(cleaned)) {
    return false;
  }
  return PURE_GREETING_OR_PLEASANTRY_PATTERN.test(cleaned);
}

/**
 * Computes honest AI resolution rate: returns null when there are 0 conversations
 * so dashboards never fabricate 100% on an empty workspace.
 */
export function computeHonestAiResolutionRatePercent(
  totalConversations: number,
  aiHandledConversations: number,
): number | null {
  if (totalConversations <= 0) {
    return null;
  }
  const boundedAiHandled = Math.max(0, Math.min(aiHandledConversations, totalConversations));
  return Math.round((boundedAiHandled / totalConversations) * 100);
}
