import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import type {FirebaseTokenProviderUser} from '../../auth/identity-bootstrap.ts';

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

export function resolvePublicSupabaseBrowserConfig(
  envOverride?: Record<string, string | undefined>,
): PublicSupabaseConfigResolution {
  const env = envOverride ?? readRuntimeViteEnv();
  const url = env.VITE_SUPABASE_URL?.trim() ?? '';
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';

  const missingKeys: ('VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY')[] = [];
  if (!url) {
    missingKeys.push('VITE_SUPABASE_URL');
  }
  if (!publishableKey) {
    missingKeys.push('VITE_SUPABASE_PUBLISHABLE_KEY');
  }

  if (missingKeys.length > 0) {
    return {
      configured: false,
      missingKeys,
      reasonFa: `متغیرهای عمومی کلاینت Supabase (${missingKeys.join(', ')}) در محیط فعلی تنظیم نشده‌اند. دسترسی مستقیم مرورگر به Data API در وضعیت SKIPPED قرار دارد و ارتباط دیتابیس از مسیر امن سرور (/api/v1/identity/*) انجام می‌شود.`,
    };
  }

  if (publishableKey.startsWith('sb_secret_') || publishableKey.includes('service_role')) {
    throw new Error(
      'SECURITY_VIOLATION: کلید سری سرور (service_role / sb_secret_) هرگز نباید در متغیر عمومی VITE_SUPABASE_PUBLISHABLE_KEY قرار گیرد.',
    );
  }

  return {
    configured: true,
    config: {
      url,
      publishableKey,
    },
  };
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
      throw new Error(
        `MISSING_SUPABASE_BROWSER_CONFIG: ${resolution.missingKeys.join(', ')} is required to initialize the browser Supabase client.`,
      );
    }
    resolvedConfig = resolution.config;
  }

  if (
    resolvedConfig.publishableKey.startsWith('sb_secret_') ||
    resolvedConfig.publishableKey.includes('service_role')
  ) {
    throw new Error(
      'SECURITY_VIOLATION: Refusing to initialize browser Supabase client with a secret/service_role key.',
    );
  }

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
  },
): Promise<SupabaseRlsProbeResult> {
  if (!firebaseUser) {
    return {
      status: 'SKIPPED',
      code: 'SKIPPED_NO_FIREBASE_USER',
      messageFa: 'کاربر Firebase هنوز وارد نشده است؛ تست RLS مستقیم کلاینت اجرا نشد (SKIPPED).',
      tenantsVisibleCount: null,
      tenantsSample: [],
      technicalDetail: 'No authenticated Firebase user session.',
    };
  }

  if (!options?.clientOverride) {
    const resolution = resolvePublicSupabaseBrowserConfig(options?.envOverride);
    if (!resolution.configured) {
      return {
        status: 'SKIPPED',
        code: 'SKIPPED_MISSING_PUBLIC_SUPABASE_ENV',
        messageFa: resolution.reasonFa,
        tenantsVisibleCount: null,
        tenantsSample: [],
        technicalDetail: `Missing public browser env vars: ${resolution.missingKeys.join(', ')}`,
      };
    }
  }

  try {
    const client =
      options?.clientOverride ??
      createFirebaseBackedSupabaseClient(
        () => firebaseUser,
        (() => {
          const res = resolvePublicSupabaseBrowserConfig(options?.envOverride);
          return res.configured ? res.config : undefined;
        })(),
      );

    const {data, error} = await client
      .from('tenants')
      .select('id, slug, name, status')
      .limit(5);

    if (error) {
      const errMsg = error.message || JSON.stringify(error);
      const isThirdPartyProviderUnconfigured =
        errMsg.includes('JWT') ||
        errMsg.includes('JWK') ||
        errMsg.includes('issuer') ||
        errMsg.includes('role');

      return {
        status: isThirdPartyProviderUnconfigured ? 'BLOCKED' : 'ERROR',
        code: error.code || 'SUPABASE_RLS_QUERY_FAILED',
        messageFa: isThirdPartyProviderUnconfigured
          ? 'خطای تأیید توکن Firebase در Supabase Third-Party Auth: بررسی کنید که پروژه Firebase (gen-lang-client-0822250250) در بخش Authentication -> Third-Party Auth پنل Supabase ثبت شده باشد و توکن دارای claim نقش authenticated باشد.'
          : `خطا در فراخوانی مستقیم جدول tenants با RLS: ${errMsg}`,
        tenantsVisibleCount: null,
        tenantsSample: [],
        technicalDetail: errMsg,
      };
    }

    const rows = Array.isArray(data)
      ? (data as Array<{id: string; slug: string; name: string; status: string}>)
      : [];

    return {
      status: 'PASS',
      code: 'SUPABASE_THIRD_PARTY_RLS_VERIFIED',
      messageFa: `کوئری مستقیم Supabase Data API با توکن Firebase و سیاست RLS با موفقیت اجرا شد (${rows.length} مستأجر مجاز قابل‌مشاهده).`,
      tenantsVisibleCount: rows.length,
      tenantsSample: rows,
      technicalDetail: `PostgREST RLS returned ${rows.length} tenant row(s).`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: 'ERROR',
      code: 'SUPABASE_CLIENT_EXCEPTION',
      messageFa: 'استثنا در اجرای تست مستقیم Supabase Third-Party Auth.',
      tenantsVisibleCount: null,
      tenantsSample: [],
      technicalDetail: detail,
    };
  }
}
