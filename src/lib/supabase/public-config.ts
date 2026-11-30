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
export function validateBrowserPublishableKey(key: string): void {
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

