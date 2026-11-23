import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import type {
  FirebaseTokenProviderUser,
  IdentityTenantMembership,
} from '../../auth/identity-bootstrap.ts';

export interface PublicSupabaseBrowserConfig {
  url: string;
  publishableKey: string;
}

export type PublicSupabaseConfigResolution =
  | {
      configured: true;
      config: PublicSupabaseBrowserConfig;
    }
  | {
      configured: false;
      code: 'MISSING_PUBLIC_ENV' | 'BLOCKED_INVALID_PUBLIC_KEY';
      missingKeys: ('VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY')[];
      reasonFa: string;
    };

export interface SupabaseRlsProbeResult {
  status: 'PASS' | 'SKIPPED' | 'BLOCKED' | 'ERROR';
  code: string;
  messageFa: string;
  tenantsVisibleCount: number | null;
  tenantsSample: Array<{id: string; slug: string; name: string; status: string}>;
  technicalDetail: string;
}

function readRuntimeViteEnv(): Record<string, string | undefined> {
  try {
    const metaEnv = (import.meta as unknown as {env?: Record<string, string | undefined>}).env;
    return metaEnv ?? {};
  } catch {
    return {};
  }
}

function decodeJwtPayload(value: string): Record<string, unknown> | null {
  const parts = value.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** Accept only publishable keys or legacy anon JWTs in browser code. */
function validateBrowserPublishableKey(key: string): void {
  if (key.startsWith('sb_secret_') || key.includes('service_role')) {
    throw new Error('SECURITY_VIOLATION: Supabase secret/service_role keys must never be used by the browser client.');
  }
  if (key.startsWith('sb_publishable_') && key.length > 'sb_publishable_'.length) return;

  const payload = decodeJwtPayload(key);
  if (payload?.role === 'anon') return;
  if (payload?.role === 'service_role') {
    throw new Error('SECURITY_VIOLATION: A legacy Supabase service_role JWT was supplied to browser code.');
  }
  throw new Error('SECURITY_VIOLATION: Browser Supabase key must be an sb_publishable_ key or a legacy anon JWT.');
}

export function resolvePublicSupabaseBrowserConfig(
  envOverride?: Record<string, string | undefined>,
): PublicSupabaseConfigResolution {
  const env = envOverride ?? readRuntimeViteEnv();
  // Vercel already stores these explicit public values as NEXT_PUBLIC_*.
  // Prefer VITE_* for standalone Vite builds, then use only the exact public
  // NEXT_PUBLIC names. Never read SUPABASE_SERVICE_ROLE_KEY or *_SECRET_KEY here.
  const url =
    env.VITE_SUPABASE_URL?.trim() ||
    env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    '';
  const publishableKey =
    env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';
  const missingKeys: ('VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY')[] = [];
  if (!url) missingKeys.push('VITE_SUPABASE_URL');
  if (!publishableKey) missingKeys.push('VITE_SUPABASE_PUBLISHABLE_KEY');

  if (missingKeys.length > 0) {
    return {
      configured: false,
      code: 'MISSING_PUBLIC_ENV',
      missingKeys,
      reasonFa: `متغیرهای عمومی کلاینت Supabase (${missingKeys.join(', ')}) در محیط فعلی تنظیم نشده‌اند. تست مستقیم RLS در وضعیت SKIPPED باقی می‌ماند.`,
    };
  }

  try {
    validateBrowserPublishableKey(publishableKey);
  } catch (error) {
    return {
      configured: false,
      code: 'BLOCKED_INVALID_PUBLIC_KEY',
      missingKeys: [],
      reasonFa: error instanceof Error ? error.message : 'کلید عمومی Supabase معتبر نیست.',
    };
  }

  return {configured:true, config:{url, publishableKey}};
}

/**
 * Creates a browser Supabase client configured for Third-Party Auth (Firebase Auth).
 * Uses the `accessToken` callback so PostgREST requests automatically carry the
 * active Firebase ID token (with custom claim `role: "authenticated"`).
 * Independent Supabase GoTrue session management is intentionally disabled.
 */
export function createFirebaseBackedSupabaseClient(
  getCurrentUser: () => FirebaseTokenProviderUser | null,
  configOverride?: PublicSupabaseBrowserConfig,
): SupabaseClient {
  let resolvedConfig = configOverride;
  if (!resolvedConfig) {
    const resolution = resolvePublicSupabaseBrowserConfig();
    if (!resolution.configured) {
      if (resolution.code === 'BLOCKED_INVALID_PUBLIC_KEY') {
        throw new Error(resolution.reasonFa);
      }
      throw new Error(
        `MISSING_SUPABASE_BROWSER_CONFIG: ${resolution.missingKeys.join(', ')} is required to initialize the browser Supabase client.`,
      );
    }
    resolvedConfig = resolution.config;
  }

  validateBrowserPublishableKey(resolvedConfig.publishableKey);

  return createClient(resolvedConfig.url, resolvedConfig.publishableKey, {
    accessToken: async () => {
      const user = getCurrentUser();
      if (!user) {
        return null;
      }
      return user.getIdToken(false);
    },
  });
}

export async function probeAuthenticatedSupabaseTenantRls(
  firebaseUser: FirebaseTokenProviderUser | null,
  options?: {
    envOverride?: Record<string, string | undefined>;
    clientOverride?: SupabaseClient;
    memberships?: readonly IdentityTenantMembership[];
  },
): Promise<SupabaseRlsProbeResult> {
  if (!firebaseUser) {
    return {
      status:'SKIPPED', code:'SKIPPED_NO_FIREBASE_USER',
      messageFa:'کاربر Firebase وارد نشده است؛ تست مستقیم RLS اجرا نشد.',
      tenantsVisibleCount:null, tenantsSample:[], technicalDetail:'No authenticated Firebase user session.',
    };
  }

  if (!options?.clientOverride) {
    const resolution=resolvePublicSupabaseBrowserConfig(options?.envOverride);
    if (!resolution.configured) {
      return {
        status:resolution.code==='BLOCKED_INVALID_PUBLIC_KEY'?'BLOCKED':'SKIPPED',
        code:resolution.code==='BLOCKED_INVALID_PUBLIC_KEY'
          ? 'BLOCKED_UNSAFE_SUPABASE_BROWSER_KEY' : 'SKIPPED_MISSING_PUBLIC_SUPABASE_ENV',
        messageFa:resolution.reasonFa, tenantsVisibleCount:null, tenantsSample:[],
        technicalDetail:resolution.code,
      };
    }
  }

  if (!options?.memberships) {
    return {
      status:'SKIPPED', code:'SKIPPED_IDENTITY_CONTEXT_REQUIRED',
      messageFa:'برای ارزیابی RLS ابتدا باید عضویت‌های تأییدشده از GET /api/v1/identity/me دریافت شوند.',
      tenantsVisibleCount:null, tenantsSample:[], technicalDetail:'Verified membership context was not supplied.',
    };
  }

  const readableTenantIds=[...new Set(options.memberships
    .filter(m=>m.membership_status==='active'&&m.tenant_status==='active'&&m.permissions.includes('tenant.read'))
    .map(m=>m.tenant_id))];

  try {
    const client=options?.clientOverride??createFirebaseBackedSupabaseClient(
      ()=>firebaseUser,
      (()=>{const r=resolvePublicSupabaseBrowserConfig(options?.envOverride);return r.configured?r.config:undefined;})(),
    );

    // Do not add a tenant-id filter: the database RLS policy must enforce isolation.
    const {data,error}=await client.from('tenants').select('id, slug, name, status').limit(101);
    if(error) {
      const detail=error.message||JSON.stringify(error);
      const jwtError=detail.includes('JWT')||detail.includes('JWK')||detail.includes('issuer')||detail.includes('role');
      return {
        status:jwtError?'BLOCKED':'ERROR',
        code:error.code||'SUPABASE_RLS_QUERY_FAILED',
        messageFa:jwtError
          ? 'Supabase نتوانست توکن Firebase را با Third-Party Auth تأیید کند؛ تنظیم Firebase project و claim نقش authenticated را بررسی کنید.'
          : `خطا در Query مستقیم جدول tenants با RLS: ${detail}`,
        tenantsVisibleCount:null,tenantsSample:[],technicalDetail:detail,
      };
    }

    const rows=Array.isArray(data)?data as Array<{id:string;slug:string;name:string;status:string}>:[];
    if(rows.length>100) {
      return {
        status:'SKIPPED',code:'SKIPPED_RLS_RESULT_LIMIT_REACHED',
        messageFa:'تعداد مستأجران قابل مشاهده از حد نمونه‌برداری بیشتر است؛ برای جلوگیری از PASS ناقص، نتیجه SKIPPED شد.',
        tenantsVisibleCount:rows.length,tenantsSample:[],
        technicalDetail:'RLS verification is inconclusive because more than 100 tenant rows were returned.',
      };
    }

    const allowedIds=new Set(readableTenantIds);
    const unexpected=rows.filter(row=>typeof row.id!=='string'||!allowedIds.has(row.id));
    if(unexpected.length>0) {
      return {
        status:'BLOCKED',code:'RLS_TENANT_ISOLATION_VIOLATION',
        messageFa:'نقض جداسازی مستأجر شناسایی شد: Supabase ردیفی خارج از عضویت‌های مجاز کاربر برگرداند.',
        tenantsVisibleCount:rows.length,tenantsSample:[],
        technicalDetail:`Unexpected tenant IDs returned by RLS: ${unexpected.map(row=>String(row.id)).join(', ')}`,
      };
    }

    const visibleIds=new Set(rows.map(row=>row.id));
    const missing=readableTenantIds.filter(id=>!visibleIds.has(id));
    if(missing.length>0) {
      return {
        status:'ERROR',code:'RLS_EXPECTED_TENANT_NOT_VISIBLE',
        messageFa:'عضویت‌های دارای مجوز tenant.read از API هویت دریافت شدند، اما همه مستأجران مورد انتظار از طریق Supabase قابل مشاهده نیستند.',
        tenantsVisibleCount:rows.length,tenantsSample:[],
        technicalDetail:`Expected readable tenant IDs not returned: ${missing.join(', ')}`,
      };
    }

    if(readableTenantIds.length===0) {
      return {
        status:'PASS',code:'SUPABASE_THIRD_PARTY_RLS_DENY_PATH_VERIFIED',
        messageFa:'توکن Firebase در Supabase پذیرفته شد؛ کاربر مجوز tenant.read ندارد و Query بدون فیلتر هیچ مستأجری برنگرداند.',
        tenantsVisibleCount:rows.length,tenantsSample:[],
        technicalDetail:'Unfiltered PostgREST query returned zero tenant rows for an identity with no active tenant.read membership.',
      };
    }

    return {
      status:'PASS',code:'SUPABASE_THIRD_PARTY_TENANT_RLS_VERIFIED',
      messageFa:`توکن Firebase در Supabase پذیرفته شد؛ تمام ${readableTenantIds.length} مستأجر دارای مجوز tenant.read قابل مشاهده بودند و هیچ مستأجر خارج از عضویت‌های مجاز برنگشت.`,
      tenantsVisibleCount:rows.length,tenantsSample:rows,
      technicalDetail:`Unfiltered PostgREST query returned ${rows.length} row(s); every row matched a verified active tenant.read membership.`,
    };
  } catch(err) {
    const detail=err instanceof Error?err.message:String(err);
    const unsafe=detail.includes('SECURITY_VIOLATION');
    return {
      status:unsafe?'BLOCKED':'ERROR',
      code:unsafe?'BLOCKED_UNSAFE_SUPABASE_BROWSER_KEY':'SUPABASE_CLIENT_EXCEPTION',
      messageFa:'اجرای آزمون مستقیم Supabase Third-Party Auth موفق نبود.',
      tenantsVisibleCount:null,tenantsSample:[],technicalDetail:detail,
    };
  }
}
