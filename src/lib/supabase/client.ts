import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import type {
  FirebaseTokenProviderUser,
  IdentityTenantMembership,
} from '../../auth/identity-bootstrap.ts';
import {
  resolvePublicSupabaseBrowserConfig,
  validateBrowserPublishableKey,
  type PublicSupabaseBrowserConfig,
} from './public-config.ts';
export { resolvePublicSupabaseBrowserConfig } from './public-config.ts';
export type { PublicSupabaseBrowserConfig, PublicSupabaseConfigResolution } from './public-config.ts';

export interface SupabaseRlsProbeResult {
  status: 'PASS' | 'SKIPPED' | 'BLOCKED' | 'ERROR';
  code: string;
  messageFa: string;
  tenantsVisibleCount: number | null;
  tenantsSample: Array<{id: string; slug: string; name: string; status: string}>;
  technicalDetail: string;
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
