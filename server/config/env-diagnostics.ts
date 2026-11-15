/**
 * RADMUX Environment & Operational Diagnostics Service
 * Evaluates server-side configuration readiness without ever exposing raw secrets.
 */

export interface ProviderDiagnosticStatus {
  readonly configured: boolean;
  readonly operationalMode: 'live' | 'sandbox_fallback' | 'unconfigured';
  readonly requiredVariables: readonly {
    readonly name: string;
    readonly present: boolean;
    readonly scope: 'server_only' | 'client_public';
  }[];
  readonly summaryFa: string;
}

export interface EnvironmentDiagnosticsReport {
  readonly timestamp: string;
  readonly nodeEnv: string;
  readonly allowDevSandbox: boolean;
  readonly firebaseAuth: ProviderDiagnosticStatus;
  readonly supabaseDatabase: ProviderDiagnosticStatus;
  readonly geminiAi: ProviderDiagnosticStatus;
}

function isRealEnvValue(val: string | undefined): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (
    trimmed === 'MY_GEMINI_API_KEY' ||
    trimmed === 'MY_APP_URL' ||
    trimmed.startsWith('YOUR_') ||
    trimmed.startsWith('<')
  ) {
    return false;
  }
  return true;
}

export function evaluateEnvironmentDiagnostics(
  env: Record<string, string | undefined> = process.env,
): EnvironmentDiagnosticsReport {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const allowDevSandbox = nodeEnv !== 'production';

  const hasFirebaseProjectId = isRealEnvValue(env.FIREBASE_PROJECT_ID) || true; // defaults to gen-lang-client-0822250250
  const hasFirebaseClientEmail = isRealEnvValue(env.FIREBASE_CLIENT_EMAIL);
  const hasFirebasePrivateKey = isRealEnvValue(env.FIREBASE_PRIVATE_KEY);
  const firebaseConfigured = hasFirebaseProjectId && hasFirebaseClientEmail && hasFirebasePrivateKey;

  const hasSupabaseUrl = isRealEnvValue(env.SUPABASE_URL);
  const hasSupabaseServiceRole = isRealEnvValue(env.SUPABASE_SERVICE_ROLE_KEY);
  const supabaseConfigured = hasSupabaseUrl && hasSupabaseServiceRole;

  const hasGeminiKey = isRealEnvValue(env.GEMINI_API_KEY);

  return {
    timestamp: new Date().toISOString(),
    nodeEnv,
    allowDevSandbox,
    firebaseAuth: {
      configured: firebaseConfigured,
      operationalMode: firebaseConfigured
        ? 'live'
        : allowDevSandbox
          ? 'sandbox_fallback'
          : 'unconfigured',
      requiredVariables: [
        { name: 'FIREBASE_PROJECT_ID', present: hasFirebaseProjectId, scope: 'server_only' },
        { name: 'FIREBASE_CLIENT_EMAIL', present: hasFirebaseClientEmail, scope: 'server_only' },
        { name: 'FIREBASE_PRIVATE_KEY', present: hasFirebasePrivateKey, scope: 'server_only' },
      ],
      summaryFa: firebaseConfigured
        ? 'احراز هویت سرور Firebase و صدور Custom Claims فعال است.'
        : 'کلاینت Firebase متصل است؛ کلید خصوصی سرور برای Custom Claims در این محیط تنظیم نشده است.',
    },
    supabaseDatabase: {
      configured: supabaseConfigured,
      operationalMode: supabaseConfigured
        ? 'live'
        : allowDevSandbox
          ? 'sandbox_fallback'
          : 'unconfigured',
      requiredVariables: [
        { name: 'SUPABASE_URL', present: hasSupabaseUrl, scope: 'server_only' },
        { name: 'SUPABASE_SERVICE_ROLE_KEY', present: hasSupabaseServiceRole, scope: 'server_only' },
      ],
      summaryFa: supabaseConfigured
        ? 'پایگاه داده PostgreSQL/Supabase در حالت عملیاتی مستقیم قرار دارد.'
        : 'متغیرهای سرور Supabase در این محیط تنظیم نشده‌اند؛ مخزن ایزولهٔ درون‌حافظه‌ای (Sandbox) برای تست کامل جریان‌های V1 فعال است.',
    },
    geminiAi: {
      configured: hasGeminiKey,
      operationalMode: hasGeminiKey ? 'live' : 'sandbox_fallback',
      requiredVariables: [
        { name: 'GEMINI_API_KEY', present: hasGeminiKey, scope: 'server_only' },
      ],
      summaryFa: hasGeminiKey
        ? 'موتور Gemini API (مدل‌های gemini-4-hydrogen و gemini-embedding-2) در سمت سرور فعال است.'
        : 'کلید GEMINI_API_KEY تنظیم نشده است؛ موتور استنتاج مستند و سیاست‌پذیر محلی (Deterministic Grounded Policy Engine) فعال است.',
    },
  };
}
